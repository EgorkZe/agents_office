// Читает живые сессии Claude Code из ~/.claude/sessions/<pid>.json.
// Каждая сессия сама пишет туда имя и статус (busy / idle / waiting).
const fs = require('fs');
const os = require('os');
const path = require('path');

// скиллы папки отдела: только для агентов, запущенных в ~/.agent-office/workspace/departments/<slug>; кеш на 30 с
const deptSkillsCache = new Map();
function deptSkills(cwd) {
  if (!cwd || path.resolve(path.dirname(cwd)) !== require('./deptdirs').BASE) return null;
  const c = deptSkillsCache.get(cwd);
  if (c && Date.now() - c.at < 30000) return c.list;
  let list = [];
  try {
    list = require('fs').readdirSync(require('path').join(cwd, '.claude', 'skills')).filter((n) => n !== 'references' && !n.endsWith('.md'));
  } catch {}
  deptSkillsCache.set(cwd, { at: Date.now(), list });
  return list;
}

const CLAUDE = path.join(os.homedir(), '.claude');
const SESSIONS = path.join(CLAUDE, 'sessions');
const PROJECTS = path.join(CLAUDE, 'projects');

const TAIL = 512 * 1024;
const BIG_TAIL = 6 * 1024 * 1024;
const RECHECK_MS = 4000;
const MEET_MS = 90 * 1000; // сколько длится «встреча» после сообщения другому агенту
const SUB_STALE_MS = 15 * 60 * 1000; // незавершённый субагент без записей дольше этого считается брошенным

// sessionId -> { file, mtimeMs, checkedAt, title, tool }
const cache = new Map();

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function findLog(sessionId, cwd) {
  const guess = path.join(PROJECTS, String(cwd || '').replace(/[^a-zA-Z0-9]/g, '-'), sessionId + '.jsonl');
  if (fs.existsSync(guess)) return guess;
  try {
    for (const dir of fs.readdirSync(PROJECTS)) {
      const f = path.join(PROJECTS, dir, sessionId + '.jsonl');
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return null;
}

function readTail(file, size, bytes) {
  const len = Math.min(size, bytes);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, len, size - len);
  } finally {
    fs.closeSync(fd);
  }
  return buf.toString('utf8');
}

function lastMatch(text, re) {
  let m, last = null;
  while ((m = re.exec(text))) last = m[1];
  if (last == null) return null;
  try {
    return JSON.parse('"' + last + '"');
  } catch {
    return last;
  }
}

// Недавние сообщения другим агентам (для обхода проджект менеджера): кому и когда, по порядку, за 3 минуты
function recentMessages(text) {
  const out = [], from = Date.now() - 180000;
  for (const line of text.split('\n')) {
    if (!line.includes('"name":"SendMessage"') || !line.includes('"timestamp"')) continue;
    try {
      const o = JSON.parse(line);
      const at = Date.parse(o.timestamp);
      if (!(at > from)) continue;
      for (const c of (o.message && o.message.content) || [])
        if (c && c.type === 'tool_use' && c.name === 'SendMessage' && c.input && c.input.to)
          out.push({ to: String(c.input.to), note: String(c.input.summary || ''), text: String(c.input.message || '').slice(0, 700), at }); // text — для «Повестки» в переговорке
    } catch {}
  }
  return out.slice(-8);
}
// Кого агент ещё ждёт: коллеги, которым он написал (SendMessage) после последнего поручения человека
// и которые пока не ответили (входящее <cross-session-message from-name=…>). Пока ждёт — ответ промежуточный,
// «проверь» не зажигаем: владелец хочет одно итоговое сообщение.
const PM_KEYS = new Set(['менеджер', 'проджект менеджер']);
const HOLD_MS = 30 * 60 * 1000; // дольше не держим — вдруг коллега так и не ответит
const peerKey = (x) => String(x || '').toLowerCase().replace(/\s*\[[^\]]*\]\s*$/, '').trim();
function awaitingPeers(text) {
  const lines = text.split('\n');
  const sends = [], replies = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const isSend = line.includes('"name":"SendMessage"');
    const isUser = line.includes('"type":"user"') && !line.includes('"tool_result"');
    if (!isSend && !isUser) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.isSidechain) continue;
    const at = Date.parse(o.timestamp) || 0;
    const c = o.message && o.message.content;
    if (o.type === 'assistant' && Array.isArray(c)) {
      for (const x of c) if (x && x.type === 'tool_use' && x.name === 'SendMessage' && x.input && x.input.to) sends.push({ to: peerKey(x.input.to), at });
      continue;
    }
    if (o.type !== 'user') continue;
    const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join(' ') : '';
    if (!t.trim()) continue;
    const m = /<cross-session-message from="([^"]*)"(?: from-name="([^"]*)")?/.exec(t);
    if (m) {
      replies.push({ keys: [peerKey(m[1]), peerKey(m[2])].filter(Boolean), at });
      continue;
    }
    // поручение человека (не служебная вставка) — дальше в прошлое не смотрим
    if (!o.isMeta && o.promptSource !== 'system' && !o.isCompactSummary && !/^This session is being continued/.test(t.trim())) break;
  }
  // ответ на чужое сообщение (коллега написал раньше) — не ожидание; ждём только тех, кому написал первым
  // (любое входящее от этого коллеги в окне: до отправки — это был ответ ему, после — он уже ответил)
  // отчёт проджект менеджеру (Менеджер) — не ожидание: ответа от него не ждут
  const open = sends.filter((s) => !PM_KEYS.has(s.to) && !replies.some((r) => r.keys.includes(s.to)));
  const names = [...new Set(open.map((s) => s.to))];
  return names.length ? { names, at: Math.max(...open.map((s) => s.at)) } : null;
}

// Последнее сообщение другому агенту (инструмент SendMessage): кому, о чём, когда.
function lastMessage(text) {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"name":"SendMessage"') || !line.includes('"timestamp"')) continue;
    try {
      const o = JSON.parse(line);
      const content = o && o.message && o.message.content;
      if (!Array.isArray(content) || !o.timestamp) continue;
      for (let k = content.length - 1; k >= 0; k--) {
        const c = content[k];
        if (c && c.type === "tool_use" && c.name === "SendMessage" && c.input && c.input.to)
          return { to: String(c.input.to), note: String(c.input.summary || ""), at: Date.parse(o.timestamp) };
      }
    } catch {}
  }
  return null;
}

// Работающие субагенты сессии: <журнал сессии без .jsonl>/subagents/agent-*.meta.json
const subCache = new Map(); // sessionId -> { checkedAt, done:Set, list }
function subagents(sessionId, logFile, now) {
  let c = subCache.get(sessionId);
  if (!c) subCache.set(sessionId, (c = { checkedAt: 0, done: new Set(), list: [] }));
  if (!logFile || now - c.checkedAt < 3000) return c.list;
  c.checkedAt = now;
  const dir = path.join(logFile.slice(0, -6), "subagents");
  const list = [];
  let files = [];
  try {
    files = fs.readdirSync(dir);
  } catch {}
  for (const f of files) {
    if (!f.endsWith(".meta.json") || c.done.has(f)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (meta.finished) {
        c.done.add(f);
        continue;
      }
      const st = fs.statSync(path.join(dir, f.replace(".meta.json", ".jsonl")));
      if (now - st.mtimeMs > SUB_STALE_MS) continue;
      list.push({ id: f.slice(6, -10), desc: meta.description || meta.agentType || "субагент", type: meta.agentType || "" });
    } catch {}
  }
  c.list = list;
  return list;
}

// Последний ответ агента: текст последней записи ассистента в основной ветке.
const REPLY_MAX = 60000; // ответ целиком — карточка сама режет на части и сворачивает
function lastReply(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.startsWith('{"parentUuid"') || !line.includes('"type":"assistant"') || !line.includes('"type":"text"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type !== 'assistant' || o.isSidechain || !o.message || !Array.isArray(o.message.content)) continue;
      const t = o.message.content.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('\n\n').trim();
      if (t) return { text: t.length > REPLY_MAX ? t.slice(0, REPLY_MAX) + '…' : t, at: Date.parse(o.timestamp) || 0 };
    } catch {}
  }
  return null;
}

// Чего агент ждёт: последний вызов инструмента без результата — вопрос (AskUserQuestion) или запрос разрешения
function lastPending(text) {
  const uses = new Map(), done = new Set();
  for (const line of text.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.isSidechain) continue;
      const c = o.message && Array.isArray(o.message.content) ? o.message.content : [];
      for (const x of c) {
        if (x.type === 'tool_use') uses.set(x.id, x);
        if (x.type === 'tool_result') done.add(x.tool_use_id);
      }
    } catch {}
  }
  let last = null;
  for (const [id, u] of uses) if (!done.has(id)) last = u;
  if (!last) return null;
  const inp = last.input || {};
  if (last.name === 'AskUserQuestion' && Array.isArray(inp.questions))
    return {
      kind: 'question',
      items: inp.questions.slice(0, 4).map((q) => ({
        question: String(q.question || '').slice(0, 600),
        multi: !!q.multiSelect,
        options: (q.options || []).slice(0, 6).map((o) => ({ label: String(o.label || '').slice(0, 80), description: String(o.description || '').slice(0, 240) })),
      })),
    };
  const detail = inp.command || inp.file_path || inp.notebook_path || inp.url || inp.plan || inp.description || inp.prompt || '';
  return { kind: 'permission', tool: String(last.name || '').replace(/^mcp__([^_]+(?:_[^_]+)*)__/, '$1 · '), detail: String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) };
}

// С чего начался последний ход: поручение от человека (typed) или автоматическое — расписание CronCreate,
// /loop (promptSource: system, isMeta). Нужно для «тихих» прогонов: пустая проверка по расписанию не просит «проверь».
function lastTrigger(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"type":"user"') || line.includes('"tool_result"') || line.includes('"isSidechain":true')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type !== 'user' || o.isSidechain) continue;
      if (o.isMeta && o.promptSource !== 'system') continue; // служебные вставки (напр. «The user named this session…» после /rename) — не поручение
      const c = o.message && o.message.content;
      const hasText = typeof c === 'string' ? !!c.trim() : Array.isArray(c) && c.some((x) => x.type === 'text');
      if (!hasText) continue;
      return { at: Date.parse(o.timestamp) || 0, auto: o.promptSource === 'system' && !!o.isMeta };
    } catch {}
  }
  return null;
}
const QUIET = /^\s*\[тихо\]/i;
// Ответ ждёт владельца: пометка «[нужен ты]» в начале или вопрос в последних абзацах (не считая строки «Скиллы: …»).
// Только такие ответы офис помечает «проверь» — промежуточные отчёты владельца не дёргают.
const NEED = /^\s*\[нужен ты\]/i;
// просьба к владельцу без «?»: «Нужно от тебя: …», «жду от тебя …», «[нужен ты]» в конце
const ASK_STRONG = /\[нужен ты\]|(нужн[оаы]?|нужен|жду|требуется|прошу)\s+(от\s+)?(тебя|вас|твоё|твое|твоего|твой|твою|твои)|(нужно|нужен|нужна)\s+(твоё|твое|твой|твоя)/i;
const ASK = /\[нужен ты\]|(нужн[оаы]?|нужен|жду|требуется|прошу)\s+(от\s+)?(тебя|твоё|твое|твоего|твой|твою|твои)|(нужно|нужен|нужна)\s+(твоё|твое|твой|твоя)|^(подтверди|пришли|дай|реши|скажи|положи|согласуй|проверь)(?=[\s,.:!]|$)/i;
function needsOwner(text) {
  const t = String(text || '');
  if (NEED.test(t)) return true;
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean).filter((l) => !/^(скиллы|skills|скилл)(?=[\s:*_]|$)/i.test(l.replace(/^[*_]+/, '')));
  // вопрос в одном из трёх последних абзацев (цитаты «…» не в счёт): агенты часто спрашивают, а потом дописывают «Остальное: …»
  const clean = (l) => l.replace(/«[^»]*»/g, '').replace(/"[^"]*"/g, '').replace(/^[\s*_>#-]+/, '');
  // явная просьба («Нужно от тебя:», «[нужен ты]») часто стоит перед списком пунктов — ищем её в последних 10 строках
  if (lines.slice(-10).some((l) => ASK_STRONG.test(clean(l)))) return true;
  // заголовок «Вопросы:» (так агенты оформляют вопросы владельцу) в последних 20 строках — ответ ждёт владельца, даже если пункты не кончаются на «?»
  if (lines.slice(-20).some((l) => /^[*_#>\s]*вопросы(\s+(к|для)\s+(тебе|вам|владельцу))?[*_\s]*:?[*_\s]*$/i.test(l))) return true;
  return lines.slice(-3).map(clean).some((l) => /\?/.test(l) || ASK.test(l));
}

// ответ промежуточный: агент ждёт коллег (недавно им писал, ответа нет) или у него работают помощники
function holdOf(info, sessionId, now) {
  const w = info.awaiting;
  const names = w && now - w.at < HOLD_MS ? w.names : [];
  const subs = subagents(sessionId, info.file, now).map((x) => 'помощник: ' + x.desc);
  const all = names.concat(subs);
  return all.length ? all.slice(0, 8) : null;
}

function parseTail(text) {
  return {
    pending: lastPending(text),
    prompt: lastMatch(text, /"type":"last-prompt","lastPrompt":"((?:[^"\\]|\\.)*)"/g),
    reply: lastReply(text),
    trigger: lastTrigger(text),
    msg: lastMessage(text),
    awaiting: awaitingPeers(text),
    msgs: recentMessages(text),
    custom: lastMatch(text, /"type":"custom-title","customTitle":"((?:[^"\\]|\\.)*)"/g),
    ai: lastMatch(text, /"type":"ai-title","aiTitle":"((?:[^"\\]|\\.)*)"/g),
    tool: lastMatch(text, /"type":"tool_use","id":"[^"]*","name":"((?:[^"\\]|\\.)*)"/g),
  };
}

// Название вкладки и последний инструмент — из хвоста журнала сессии.
function logInfo(sessionId, cwd, now) {
  let c = cache.get(sessionId);
  if (!c) {
    c = { file: findLog(sessionId, cwd), mtimeMs: 0, checkedAt: 0, title: null, tool: null };
    cache.set(sessionId, c);
  }
  if (now - c.checkedAt < RECHECK_MS) return c;
  // журнала ещё нет (свежая вкладка) — ищем снова при следующей проверке
  if (!c.file) {
    c.checkedAt = now;
    c.file = findLog(sessionId, cwd);
    if (!c.file) return c;
  }
  c.checkedAt = now;
  try {
    const st = fs.statSync(c.file);
    if (st.mtimeMs === c.mtimeMs) return c;
    const firstRead = c.mtimeMs === 0;
    c.mtimeMs = st.mtimeMs;
    let info = parseTail(readTail(c.file, st.size, TAIL));
    if (firstRead && st.size > TAIL && (!(info.custom || info.ai) || !info.reply || !info.prompt)) {
      const big = parseTail(readTail(c.file, st.size, BIG_TAIL));
      for (const k of Object.keys(big)) if (!info[k]) info[k] = big[k];
    }
    c.pending = info.pending;
    if (info.prompt) c.prompt = info.prompt;
    if (info.reply) c.reply = info.reply;
    if (info.trigger) c.trigger = info.trigger; // с чего начался ход — для «[тихо]» (без этого quiet всегда был false)
    const title = info.custom || info.ai;
    if (title) c.title = title;
    if (info.tool) c.tool = info.tool;
    if (info.msg) c.msg = info.msg;
    c.awaiting = info.awaiting;
    c.msgs = info.msgs || [];
  } catch {}
  return c;
}

function shortTool(name) {
  if (!name) return null;
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? m[1] : name;
}

// Названия недавних сессий из журналов: название -> { id, mtimeMs }.
// Нужно, чтобы узнать вкладку, у которой сейчас нет процесса.
const titleCache = new Map(); // file -> { mtimeMs, title }
function titleIndex() {
  const index = new Map();
  const fresh = Date.now() - 14 * 24 * 3600 * 1000;
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJECTS);
  } catch {}
  for (const dir of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(PROJECTS, dir)).filter((f) => f.endsWith(".jsonl"));
    } catch {}
    for (const f of files) {
      const file = path.join(PROJECTS, dir, f);
      try {
        const st = fs.statSync(file);
        if (st.mtimeMs < fresh) continue;
        let c = titleCache.get(file);
        if (!c || c.mtimeMs !== st.mtimeMs) {
          let info = parseTail(readTail(file, st.size, TAIL));
          if (!info.custom && !info.ai && !(c && c.title) && st.size > TAIL) info = parseTail(readTail(file, st.size, BIG_TAIL));
          c = { mtimeMs: st.mtimeMs, title: info.custom || info.ai || (c && c.title) || null };
          titleCache.set(file, c);
        }
        if (!c.title) continue;
        const prev = index.get(c.title);
        if (!prev || prev.mtimeMs < st.mtimeMs) index.set(c.title, { id: f.slice(0, -6), mtimeMs: st.mtimeMs });
      } catch {}
    }
  }
  return index;
}

// tabLabels — названия открытых вкладок Claude Code в этом окне.
// Вкладка без живого процесса показывается как спящий агент.
function scan(tabLabels, cwd) {
  const now = Date.now();
  let files = [];
  try {
    files = fs.readdirSync(SESSIONS).filter((f) => /^\d+\.json$/.test(f));
  } catch {}
  const out = [];
  const seen = new Set();
  for (const f of files) {
    let s;
    try {
      s = JSON.parse(fs.readFileSync(path.join(SESSIONS, f), 'utf8'));
    } catch {
      continue;
    }
    if (!s || !s.sessionId || !s.pid || !alive(s.pid)) continue;
    if (require('./director').isDirector(s)) continue;
    // разовые запуски «claude <текст>» из скриптов и терминала (entrypoint sdk-cli, например опечатка «claude ps») — не сотрудники
    if (s.kind !== 'bg' && s.entrypoint === 'sdk-cli') continue;
    seen.add(s.sessionId);
    const info = logInfo(s.sessionId, s.cwd, now);
    // запуски без журнала (claude -p --no-session-persistence: проверки, газета, чужие скрипты) — не сотрудники
    if (!info.file && s.kind !== 'bg') continue;
    const status = s.status === 'busy' || s.status === 'waiting' ? s.status : 'idle';
    const named = s.name && s.nameSource !== 'derived';
    out.push({
      id: s.sessionId,
      pid: s.pid,
      name: (named ? s.name : info.title) || s.name || s.sessionId.slice(0, 8),
      peer: s.name || null, // имя для SendMessage — так сессию видят другие агенты
      formerNames: Array.isArray(s.formerNames) ? s.formerNames.map((x) => x && x.name).filter(Boolean).slice(-5) : [], // как вкладка называлась раньше
      sock: s.messagingSocketPath || null, // ответы агенты шлют на адрес uds:<сокет>
      kind: s.kind || 'interactive', // bg — фоновый агент (claude --bg), его можно «уволить»
      jobId: s.jobId || null,
      stats: require('./stats').summary(s.sessionId),
      crons: require('./crons').list(s.sessionId, info.file, s.startedAt), // повторяющиеся задачи и ближайшее пробуждение
      deptSkills: deptSkills(s.cwd), // скиллы папки отдела (~/.agent-office/workspace/departments/<slug>)
      status,
      waitingFor: status === 'waiting' ? s.waitingFor || null : null,
      since: s.statusUpdatedAt || s.updatedAt || s.startedAt || now,
      startedAt: s.startedAt || 0,
      cwd: s.cwd || '',
      tool: status === 'busy' ? shortTool(info.tool) : null,
      mcp: status === 'busy' && /^mcp__/.test(info.tool || '') ? shortTool(info.tool) : null,
      subs: subagents(s.sessionId, info.file, now),
      prompt: info.prompt || null,
      pending: status === 'waiting' ? info.pending || null : null,
      reply: info.reply || null,
      // пустой прогон по расписанию: начат автоматически, ответ — «[тихо] …» (договорённость в правилах отделов)
      needsYou: !!(info.reply && needsOwner(info.reply.text)) && !holdOf(info, s.sessionId, now),
      holding: holdOf(info, s.sessionId, now), // ещё ждёт ответов коллег или помощников — ответ промежуточный
      quiet: !!(info.trigger && info.trigger.auto && info.reply && info.reply.at >= info.trigger.at && QUIET.test(info.reply.text)),
      msg: info.msg && now - info.msg.at < MEET_MS ? info.msg : null,
      msgs: info.msgs || [],
    });
  }
  require('./stats').tick(out.map((a) => ({ id: a.id, file: (cache.get(a.id) || {}).file })));
  // агент закончил ход, а его Codex-напарник ещё работает — агент не отдыхает, а сидит за столом и ждёт Codex
  for (const a of out)
    if (a.status === 'idle' && a.stats && a.stats.codexBusy) Object.assign(a, { status: 'busy', mcp: 'codex', codexWait: a.stats.codexBusy, tool: a.tool || 'ждёт Codex' });
  for (const a of out)
    if (a.status === 'idle' && a.stats && a.stats.kimiBusy) Object.assign(a, { status: 'busy', mcp: 'kimi', kimiWait: a.stats.kimiBusy, tool: a.tool || 'ждёт Kimi' });
  // гости у стола: Codex и Kimi — каждый, кто сейчас работает на агента (вызов идёт или задача в фоне), одновременно оба
  for (const a of out) {
    const g = [];
    if (a.status === 'busy' && (a.mcp === 'codex' || (a.stats && a.stats.codexBusy))) g.push('codex');
    if (a.status === 'busy' && (a.mcp === 'kimi' || (a.stats && a.stats.kimiBusy))) g.push('kimi');
    a.guests = g;
  }
  // закончил ход, но ждёт свою фоновую задачу (тесты, сборка, долгая команда) — тоже не отдыхает, а ждёт за столом
  for (const a of out) {
    const w = a.stats && a.stats.bgWait;
    if (a.status === 'idle' && w && w.length) Object.assign(a, { status: 'busy', bgWait: w, tool: '⏳ ' + (w[w.length - 1].label.startsWith('команда: ') ? 'фоновая команда' : w[w.length - 1].label) + (w.length > 1 ? ' (+' + (w.length - 1) + ')' : '') });
  }
  for (const id of cache.keys()) if (!seen.has(id)) cache.delete(id);
  for (const id of subCache.keys()) if (!seen.has(id)) subCache.delete(id);
  // встречи: отправитель и получатель недавнего сообщения идут в переговорку
  for (const a of out) {
    const m = a.msg;
    delete a.msg;
    if (!m) continue;
    const to = m.to.toLowerCase();
    // адресат — по имени вкладки, имени для сообщений или по сокету (ответы агенты шлют на uds:<сокет>)
    const peer = out.find(
      (b) =>
        b !== a &&
        (b.name.toLowerCase() === to ||
          (b.peer && b.peer.toLowerCase() === to) ||
          to.startsWith(b.name.toLowerCase() + ' [') ||
          b.id === m.to ||
          (b.sock && to === 'uds:' + b.sock.toLowerCase()))
    );
    if (!peer) continue;
    // проджект менеджер не зовёт на совещание, а сам идёт к столу агента ставить задачу (~30 с);
    // ответы агентов проджекту — без похода в переговорку
    const isPM = (x) => /проджект/i.test(x.name || '');
    if (isPM(a)) continue; // его обход считаем ниже — по всем недавним сообщениям
    if (isPM(peer)) continue;
    for (const [x, y] of [[a, peer], [peer, a]]) {
      x.meet = x.meet || { with: [], note: m.note };
      if (!x.meet.with.includes(y.name)) x.meet.with.push(y.name);
    }
  }
  // на совещании — переписка ещё идёт (ему пишут или он пишет), ответ промежуточный: «проверь» не зажигаем
  for (const a of out)
    if (a.meet) {
      a.holding = (a.holding || []).concat('совещание: ' + a.meet.with.join(', '));
      a.needsYou = false;
    }
  // обход проджект менеджера: к каждому, кому он поставил задачу, по очереди — по 20 с у стола
  for (const a of out) {
    delete a.visit;
    if (!/проджект/i.test(a.name || '') || !a.msgs || !a.msgs.length) {
      delete a.msgs;
      continue;
    }
    const find = (to) => {
      to = to.toLowerCase();
      return out.find((b) => b !== a && ((b.sock && to === 'uds:' + b.sock.toLowerCase()) || b.name.toLowerCase() === to || (b.peer && b.peer.toLowerCase() === to) || to.startsWith(b.name.toLowerCase() + ' [') || b.id === to));
    };
    const seq = [];
    for (const m of a.msgs) {
      const p = find(m.to);
      if (p && !seq.some((x) => x.to === p.id)) seq.push({ to: p.id, note: m.note, at: m.at });
    }
    const k = seq.length ? Math.floor((Date.now() - seq[0].at) / 20000) : -1;
    if (k >= 0 && k < seq.length) a.visit = seq[k];
    delete a.msgs;
  }
  for (const a of out) delete a.msgs;
  out.sort((a, b) => a.startedAt - b.startedAt || a.pid - b.pid);
  const labels = (tabLabels || []).filter((l) => !out.some((a) => a.name === l));
  if (labels.length) {
    const index = titleIndex();
    const used = new Set();
    for (const label of labels) {
      const hit = index.get(label);
      if (hit && (seen.has(hit.id) || used.has(hit.id))) continue;
      const id = hit ? hit.id : "tab:" + label;
      if (used.has(id)) continue;
      used.add(id);
      out.push({ id, pid: 0, name: label, status: "idle", asleep: true, mcp: null, subs: [], waitingFor: null, since: hit ? hit.mtimeMs : 0, startedAt: 0, cwd: cwd || "", tool: null });
    }
  }
  // спящие фоновые агенты (место в офисе есть, процесса нет, например Менеджер после часа простоя): показать «дома»
  try {
    const ppl0 = require('./people').readPeople();
    const names = require('./names');
    for (const s of require('./wake').sleepers()) {
      if (out.some((a) => a.id === s.id)) continue;
      const p = ppl0[s.id] || {};
      out.push({ id: s.id, pid: 0, name: names.roleOf(s.id, ppl0) || p.title || s.name, peer: p.name || s.name, kind: "bg", status: "idle", asleep: true, mcp: null, subs: [], waitingFor: null, since: p.seenAt || 0, startedAt: 0, cwd: cwd || "", tool: null });
    }
  } catch {}
  // сессия названа личным именем (адрес для сообщений) — должность для показа берём из people.json
  try {
    require('./names').applyRoles(out, require('./people').readPeople());
  } catch {}
  // аутсорсеры на Codex (lib/outsource.js, за флагом): без pid/peer Claude
  try {
    out.push(...require('./outsource').list());
  } catch {}
  return out;
}

module.exports = { _lastTrigger: lastTrigger, _QUIET: QUIET, _needsOwner: needsOwner, scan };
