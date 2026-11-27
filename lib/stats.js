// Статистика за сегодня из журналов сессий: токены, заполнение контекста, правленые файлы,
// когда агент работал (для перемотки дня), последние запросы и ответы (для газеты).
// Журналы читаются по кусочку: первый раз — хвост до 40 МБ, дальше — только новое.
const fs = require('fs');

const INIT_BYTES = 40 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const GAP_MS = 2 * 60 * 1000; // перерыв дольше двух минут — агент не работал
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const cache = new Map(); // sessionId -> состояние

const today = () => new Date().toDateString();
function dayStart() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function fresh(file) {
  return {
    file, offset: 0, day: today(), checked: 0, tokens: 0, out: 0, ctx: 0, model: '', tools: 0, skills: new Map(), files: new Map(), spans: [], prompts: [], replies: [], seen: [], partial: '',
    // для «застрял»: ошибки подряд, повторы одного и того же действия, когда было последнее движение
    errStreak: 0, lastErr: '', sigs: [], lastAt: 0, openTool: null, lastEditAt: 0,
    // коммиты, пуши, выкатки и сборки за сегодня; ждущие результата — по id вызова
    events: [], pend: new Map(),
    compacts: [], // [{at, ms}] — сжатия контекста
    acts: [], turnTools: 0, turnAt: 0,
    cost: 0, steps: 0, ctxSum: 0, errs: [], // оценка трат за день (доллары по API-ценам — только для долей), шаги и контекст на шаг; последние ошибки // ход работы: последние шаги и сколько действий с последнего ответа агента
  };
}
// цены за миллион токенов: ввод, запись кэша, чтение кэша, вывод (как в скилле claude-usage-analytics)
const PRICES = { opus: [5, 6.25, 0.5, 25], sonnet: [3, 3.75, 0.3, 15], haiku: [1, 1.25, 0.1, 5], fable: [5, 6.25, 0.5, 25] };
const priceOf = (model) => PRICES[Object.keys(PRICES).find((k) => (model || '').includes(k)) || 'opus'];
const clip = (t, n) => (t.length > n ? t.slice(0, n) + '…' : t);

// что за команда: коммит, пуш, выкатка или сборка/тесты (по тексту команды Bash)
const RE_COMMIT = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+commit\b/;
const RE_PUSH = /\bgit\b(?:\s+-[cC]\s+\S+)*\s+push\b/;
const RE_DEPLOY = /build-[\w-]*isolated\.sh|\bdeploy[\w.-]*\.sh\b|\b(?:npm|pnpm|yarn) run deploy\b|\bvsce publish\b|\bfly deploy\b|\bvercel\b[^|;&]*--prod\b|\bkubectl (?:apply|rollout)\b/;
const RE_BUILD = /\b(?:npm|pnpm|yarn) (?:run )?(?:build|test)\b|\btsc\b|\bgo (?:build|test|vet)\b|\bcargo (?:build|test)\b|\bxcodebuild\b|\bgradlew?\b|\bflutter (?:build|test|analyze)\b|\bpytest\b|\bswiftc\b/;
// выкатка — только если скрипт запускают, а не копируют/читают/ищут
const NOT_RUN = /^(?:scp|cat|grep|rg|sed|awk|head|tail|ls|cp|mv|chmod|rsync|less|vi|vim|nano|echo|printf|wc|diff|stat|file|find|git\s+(?:add|diff|log|show))\b/;
function runsDeploy(cmd) {
  for (let seg of cmd.split(/&&|\|\||;|\n|\|/)) {
    seg = seg.trim().replace(/^(?:sudo|time|nohup|env\s+\S+=\S+)\s+/, '');
    if (!RE_DEPLOY.test(seg)) continue;
    if (NOT_RUN.test(seg)) continue;
    return true;
  }
  return false;
}
function cmdKind(cmd) {
  if (/--dry-run|\bgit\s+(?:log|show|status|diff)\b.*commit/.test(cmd)) return null;
  if (runsDeploy(cmd)) return 'deploy';
  if (RE_PUSH.test(cmd)) return 'push';
  if (RE_COMMIT.test(cmd)) return 'commit';
  if (RE_BUILD.test(cmd)) return 'build';
  return null;
}
function cmdLabel(kind, cmd) {
  if (kind === 'commit') {
    const m = cmd.match(/-m\s+(?:"([^"]{1,120})|'([^']{1,120})|\$\(cat <<'?EOF'?\n([^\n]{1,120}))/);
    return m ? (m[1] || m[2] || m[3] || '').split('\n')[0].trim() : 'коммит';
  }
  if (kind === 'deploy') {
    const m = cmd.match(/(build-[\w-]*isolated\.sh|deploy[\w.-]*\.sh|run deploy|vsce publish|fly deploy|vercel|kubectl \w+)\s*([^|;&\n'"]{0,40})/);
    return m ? (m[1] + ' ' + m[2]).trim() : 'выкатка';
  }
  if (kind === 'push') {
    const m = cmd.match(/push\s+([^|;&\n]{0,40})/);
    return m ? ('push ' + m[1].replace(/(^|\s)2>.*$/, '').replace(/(^|\s)-[qu]\b/g, ' ')).replace(/\s+/g, ' ').trim() : 'push';
  }
  const m = cmd.match(RE_BUILD);
  return m ? m[0] : 'сборка';
}
const resultText = (c) => (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('\n') : '');
function pushEvent(st, ev) {
  st.events.push(ev);
  if (st.events.length > 30) st.events.shift();
}
const isNoise = (t) => !t || /^\s*</.test(t) || /^Caveat:/.test(t) || /^\[Request interrupted/.test(t) || /^This session is being continued from a previous conversation/.test(t);
// сообщение другой сессии, пришедшее агенту в простое: от Директора — это задача владельца из офиса
const PEER_RE = /<cross-session-message[^>]*from-name="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/;

const DIRECTOR_PREFIX = /^Задача от владельца \(через Офис агентов\)[^\n]*\n+/;
// картинки из сообщения (base64) — файлами, чтобы показать их в чате офиса
function inlineImages(parts) {
  const out = [];
  for (const c of parts || [])
    if (c && c.type === 'image' && c.source && c.source.type === 'base64' && out.length < 6) {
      const f = require('./images').saveInline(c.source.data, c.source.media_type);
      if (f) out.push(f);
    }
  return out;
}
// шаг агента для ленты «что происходит» — коротко, по-человечески
const base = (p) => String(p || '').split('/').pop();
function actLabel(c) {
  const i = c.input || {};
  const n = c.name || '';
  if (n === 'Bash') return (i.description ? i.description : 'команда: ' + String(i.command || '').split('\n')[0]).slice(0, 110);
  if (n === 'Edit' || n === 'MultiEdit') return 'правит ' + base(i.file_path);
  if (n === 'Write') return 'пишет ' + base(i.file_path);
  if (n === 'Read') return 'читает ' + base(i.file_path);
  if (n === 'Grep') return 'ищет «' + String(i.pattern || '').slice(0, 50) + '»';
  if (n === 'Glob') return 'ищет файлы ' + String(i.pattern || '').slice(0, 50);
  if (n === 'Skill') return 'скилл ' + String(i.skill || '');
  if (n === 'Agent' || n === 'Task') return 'помощник: ' + String(i.description || '').slice(0, 80);
  if (n === 'WebSearch') return 'ищет в интернете: ' + String(i.query || '').slice(0, 70);
  if (n === 'WebFetch') return 'читает страницу ' + String(i.url || '').slice(0, 70);
  if (n === 'TodoWrite') return 'обновил план';
  if (n === 'SendMessage') return 'пишет коллеге';
  if (n.startsWith('mcp__')) {
    const [, srv, tool] = n.split('__');
    return (srv === 'codex' ? 'Codex: ' : srv === 'kimi' ? 'Kimi: ' : srv + ': ') + String(tool || '').replace(/_/g, ' ');
  }
  return n;
}
function pushPrompt(st, ts, text, via, images) {
  text = String(text || '').trim();
  if (!text && !(images && images.length)) return;
  const last = st.prompts[st.prompts.length - 1];
  if (last && last.text === clip(text, 20000) && Math.abs(last.at - ts) < 120000) return;
  st.prompts.push({ at: ts, text: clip(text, 20000), via, images: images && images.length ? images : undefined });
  if (st.prompts.length > 30) st.prompts.shift();
}
function onQueued(st, o, t0) {
  const a = o.attachment;
  if (!a || a.type !== 'queued_command') return;
  const ts = Date.parse(o.timestamp || a.timestamp);
  if (!ts || ts < t0) return;
  const origin = a.origin || {};
  if (origin.kind === 'human' || a.humanTurn) {
    const parts = Array.isArray(a.prompt) ? a.prompt : [{ type: 'text', text: String(a.prompt || '') }];
    const imgs = inlineImages(parts);
    const text = parts.filter((c) => c.type === 'text' && !isNoise(c.text)).map((c) => c.text.trim()).join('\n');
    if (text || imgs.length) pushPrompt(st, ts, text, 'vscode', imgs);
  } else if (origin.kind === 'peer' && origin.name === 'Директор' && origin.body) {
    pushPrompt(st, ts, String(origin.body).replace(DIRECTOR_PREFIX, ''), 'office');
  }
}

function onLine(st, line, t0) {
  if (!line || line.charCodeAt(0) !== 123) return;
  const isA = line.includes('"type":"assistant"'), isU = line.includes('"type":"user"'), isQ = line.includes('"queued_command"'), isC = line.includes('"compact_boundary"');
  if (!isA && !isU && !isQ && !isC) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  if (o.isSidechain) return;
  // сообщения, отправленные, пока агент занят (в VS Code или через Директора), лежат в очереди — отдельной записью
  if (o.type === 'attachment') return onQueued(st, o, t0);
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    const at = Date.parse(o.timestamp);
    if (at >= t0) st.compacts.push({ at, ms: (o.compactMetadata && o.compactMetadata.durationMs) || 0, auto: !!(o.compactMetadata && o.compactMetadata.trigger === 'auto') });
    if (st.compacts.length > 10) st.compacts.shift();
    st.ctx = (o.compactMetadata && o.compactMetadata.postTokens) || st.ctx;
    return;
  }
  if (o.type !== 'assistant' && o.type !== 'user') return;
  const ts = Date.parse(o.timestamp);
  if (!ts || ts < t0) return;
  st.lastAt = Math.max(st.lastAt, ts);
  const last = st.spans[st.spans.length - 1];
  if (last && ts - last[1] < GAP_MS) last[1] = Math.max(last[1], ts);
  else st.spans.push([ts, ts]);
  const msg = o.message || {};
  const content = Array.isArray(msg.content) ? msg.content : typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : [];
  if (o.type === 'assistant') {
    if (msg.model && msg.model !== '<synthetic>') st.model = msg.model;
    const id = msg.id || o.requestId;
    if (msg.usage && id && !st.seen.includes(id)) {
      st.seen.push(id);
      if (st.seen.length > 300) st.seen.shift();
      const u = msg.usage;
      st.tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      st.out += u.output_tokens || 0;
      st.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      const p = priceOf(msg.model);
      st.cost = (st.cost || 0) + ((u.input_tokens || 0) * p[0] + (u.cache_creation_input_tokens || 0) * p[1] + (u.cache_read_input_tokens || 0) * p[2] + (u.output_tokens || 0) * p[3]) / 1e6;
      st.steps = (st.steps || 0) + 1;
      st.ctxSum = (st.ctxSum || 0) + st.ctx;
    }
    for (const c of content) {
      if (c.type === 'tool_use') {
        st.tools++;
        if (c.name === 'Skill' && c.input && typeof c.input.skill === 'string') {
          if (!st.skills) st.skills = new Map();
          const k = c.input.skill.slice(0, 60), v = st.skills.get(k) || { n: 0, at: 0 };
          st.skills.set(k, { n: v.n + 1, at: ts });
        }
        const p = c.input && (c.input.file_path || c.input.notebook_path);
        if (EDIT_TOOLS.has(c.name) && typeof p === 'string') st.files.set(p, (st.files.get(p) || 0) + 1), (st.lastEditAt = ts);
        st.openTool = { id: c.id, name: c.name, at: ts };
        if (/^mcp__codex__/.test(c.name || '')) (st.codexCalls = st.codexCalls || new Set()).add(c.id);
        if (/^mcp__kimi__/.test(c.name || '')) (st.kimiCalls = st.kimiCalls || new Set()).add(c.id);
        // агент сам остановил фоновую задачу (TaskStop/KillShell) — уведомления о конце не будет, ждать нечего
        if ((c.name === 'TaskStop' || c.name === 'KillShell') && st.bg && c.input) st.bg.delete(String(c.input.task_id || c.input.shell_id || ''));
        // картинки, которые агент открыл сам (рендеры, скриншоты) — покажем владельцу со следующим ответом:
        // Read показывает картинку только агенту, а агенты часто думают, что «скинули в чат»
        if (c.name === 'Read' && c.input && /\.(png|jpe?g|gif|webp)$/i.test(String(c.input.file_path || '')) && !/\/\.agent-office\//.test(String(c.input.file_path))) {
          const im = (st.turnImgs = st.turnImgs || []);
          const fp = String(c.input.file_path);
          if (!im.includes(fp)) im.push(fp);
          if (im.length > 12) im.shift();
        }
        // план работы агента: встроенный список задач Claude Code (TodoWrite) — последняя версия целиком
        if (c.name === 'TodoWrite' && c.input && Array.isArray(c.input.todos)) {
          const prev = st.plan ? st.plan.since || {} : {};
          const since = {};
          const items = c.input.todos.slice(0, 40).map((x) => {
            const content = clip(String((x && x.content) || ''), 200), status = ['completed', 'in_progress'].includes(x && x.status) ? x.status : 'pending';
            if (status === 'in_progress') since[content] = prev[content] || ts; // с какого времени шаг «в работе»
            return { content, status, active: clip(String((x && x.activeForm) || ''), 120) };
          });
          st.plan = { at: ts, items, since };
        }
        st.turnTools = (st.turnTools || 0) + 1;
        if (st.turnTools === 1) st.turnStart = ts; // первое действие после последнего ответа агента
        (st.acts = st.acts || []).push({ at: ts, text: actLabel(c) });
        (st.toolLabels = st.toolLabels || new Map()).set(c.id, actLabel(c));
        if (st.toolLabels.size > 60) st.toolLabels.delete(st.toolLabels.keys().next().value);
        if (st.acts.length > 15) st.acts.shift();
        // подпись действия: одно и то же много раз подряд — похоже на петлю
        let sig = c.name;
        try {
          sig += ':' + JSON.stringify(c.input).slice(0, 300);
        } catch {}
        st.sigs.push({ s: sig, at: ts });
        if (st.sigs.length > 10) st.sigs.shift();
        const cmd = c.name === 'Bash' && c.input && !c.input.run_in_background ? String(c.input.command || '') : '';
        const kind = cmd && cmdKind(cmd);
        if (kind) {
          st.pend.set(c.id, { kind, label: clip(cmdLabel(kind, cmd), 70) });
          if (kind === 'deploy') pushEvent(st, { id: c.id, kind, at: ts, ok: null, label: st.pend.get(c.id).label });
        }
      } else if (c.type === 'text' && c.text && c.text.trim()) {
        st.replies.push({ at: ts, text: clip(c.text.trim(), 60000), images: st.turnImgs && st.turnImgs.length ? st.turnImgs.slice(-8) : undefined });
        st.turnImgs = [];
        st.turnTools = 0;
        st.turnAt = ts;
        if (st.replies.length > 40) st.replies.shift();
      }
    }
  } else if (content.some((c) => c.type === 'tool_result')) {
    for (const c of content) {
      if (c.type !== 'tool_result') continue;
      if (st.openTool && st.openTool.id === c.tool_use_id) st.openTool = null;
      const text = resultText(c);
      const err = !!c.is_error;
      if (err) {
        st.errStreak++;
        st.lastErr = clip(text.trim().split('\n')[0] || 'ошибка', 140);
        // для «одна и та же ошибка»: суть ошибки без голого «Exit code N» (так кончаются и пустой grep, и тесты) и без чисел
        const why = text.split('\n').map((l) => l.trim()).find((l) => l && !/^(?:exit code \d+|error)$/i.test(l));
        if (why) (st.errs = st.errs || []).push({ at: ts, s: clip(why, 140).replace(/\d+/g, '#').slice(0, 100) });
        if (st.errs.length > 12) st.errs.shift();
      }
      else st.errStreak = 0;
      const p = st.pend.get(c.tool_use_id);
      if (!p) continue;
      st.pend.delete(c.tool_use_id);
      let ok = !err;
      if (p.kind === 'commit' && /nothing to commit|no changes added/i.test(text)) continue;
      if (p.kind === 'push' && /rejected|failed to push/i.test(text)) ok = false;
      if (p.kind === 'deploy' && /DEPLOY_FAILED|FAILED|Traceback|npm ERR!/.test(text) && !/DEPLOY_FINISHED/.test(text)) ok = false;
      if (p.kind === 'build' && ok) continue; // успешные сборки не показываем — только поломки
      const ev = st.events.find((e) => e.id === c.tool_use_id);
      if (ev) (ev.ok = ok), (ev.end = ts);
      else {
        // причина поломки: строка с error/failed, иначе последняя строка вывода
        const lines = text.trim().split('\n').filter((l) => l.trim());
        const why = lines.find((l) => /error|fail|fatal|exception/i.test(l) && !/^hint:/i.test(l)) || lines.slice(-1)[0] || '';
        pushEvent(st, { id: c.tool_use_id, kind: p.kind, at: ts, end: ts, ok, label: p.label, err: ok ? undefined : clip(why.trim(), 120) });
      }
    }
  } else if (o.origin && o.origin.kind === 'peer') {
    if (o.origin.name === 'Директор' && o.origin.body) pushPrompt(st, ts, String(o.origin.body).replace(DIRECTOR_PREFIX, ''), 'office');
  } else if (!o.isMeta) {
    // только картинка, без текста
    if (content.some((c) => c.type === 'image') && !content.some((c) => c.type === 'text' && c.text && !isNoise(c.text))) pushPrompt(st, ts, '', undefined, inlineImages(content));
    for (const c of content)
      if (c.type !== 'text' || !c.text) continue;
      else if (/^Another Claude session sent a message:/.test(c.text)) {
        const m = c.text.match(PEER_RE);
        if (m && m[1] === 'Директор') pushPrompt(st, ts, m[2].replace(DIRECTOR_PREFIX, ''), 'office');
      } else if (!isNoise(c.text)) pushPrompt(st, ts, c.text, undefined, inlineImages(content));
  }
}

function update(sessionId, file) {
  let st = cache.get(sessionId);
  if (!st || st.file !== file || st.day !== today()) cache.set(sessionId, (st = fresh(file)));
  st.checked = Date.now();
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return st;
  }
  if (size < st.offset) cache.set(sessionId, (st = fresh(file)));
  if (size === st.offset) return st;
  let pos = st.offset, skipFirst = false;
  if (pos === 0 && size > INIT_BYTES) (pos = size - INIT_BYTES), (skipFirst = true);
  const t0 = dayStart();
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(CHUNK);
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const text = st.partial + (st.dec || (st.dec = new (require('string_decoder').StringDecoder)('utf8'))).write(buf.subarray(0, n));
      const lines = text.split('\n');
      st.partial = lines.pop();
      if (skipFirst) lines.shift(), (skipFirst = false);
      for (const line of lines) {
        onLine(st, line, t0);
        if (line.includes('thread_id')) codexScan(st, line);
        if (line.includes('job_id')) kimiScan(st, line);
        if (line.includes('background') || line.includes('<task-id>')) bgScan(st, line);
      }
    }
  } catch {
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  st.offset = pos;
  return st;
}

// за один вызов обновляем одну, самую давно проверенную сессию — чтобы не тормозить
const logFiles = new Map(); // id -> журнал, чтобы открытую карточку прочитать без очереди
function tick(list) {
  for (const it of list) if (it.file) logFiles.set(it.id, it.file);
  let pick = null;
  for (const it of list) {
    if (!it.file) continue;
    const st = cache.get(it.id);
    const age = st ? Date.now() - st.checked : Infinity;
    if (age > 5000 && (!pick || age > pick.age)) pick = { ...it, age };
  }
  if (pick) update(pick.id, pick.file);
}

function ctxMax(st) {
  if (st.ctx > 200000 || /-5-\d|fable|mythos/i.test(st.model)) return 1000000;
  return 200000;
}
// Codex-напарник: агент отдал задачу Codex (MCP codex_run/codex_wait) и мог закончить свой ход раньше,
// чем Codex доделал. Следим за статусами тредов Codex в журнале: inProgress — ещё работает.
const CODEX_RE = /\\?"thread_id\\?":\s*\\?"([0-9a-f-]{16,})\\?"[\s\S]{0,600}?\\?"status\\?":\s*\\?"(\w+)/g;
function codexScan(st, line) {
  // только ответы на СОБСТВЕННЫЕ вызовы Codex этого агента и уведомления о его фоновых задачах:
  // иначе чужой журнал, прочитанный агентом командой, выглядел бы как его Codex
  const ids = st.codexCalls;
  const ownResult = ids && ids.size && /"tool_use_id":"([^"]+)"/.test(line) && [...line.matchAll(/"tool_use_id":"([^"]+)"/g)].some((m) => ids.has(m[1]));
  const notice = line.includes('task-notification') && line.includes('codex') && !line.includes('"tool_use_id"');
  if (!ownResult && !notice) return;
  const tm = /"timestamp":"([^"]+)"/.exec(line);
  const at = tm && Date.parse(tm[1]);
  if (!at) return; // служебные строки журнала без времени (копии запросов) — пропускаем
  if (!st.codex) st.codex = new Map();
  CODEX_RE.lastIndex = 0;
  let m;
  while ((m = CODEX_RE.exec(line))) {
    const prev = st.codex.get(m[1]);
    if (!prev || prev.at <= at) st.codex.set(m[1], { status: m[2], at });
  }
  if (st.codex.size > 30) st.codex.delete(st.codex.keys().next().value);
}
// Фоновые задачи агента (Bash в фоне, долгая команда, ушедшая в фон, ожидание Codex в фоне): агент закончил ход
// и ждёт уведомления. Запуск — в ответе на его вызов, конец — <task-notification> со статусом.
function bgScan(st, line) {
  const tm = /"timestamp":"([^"]+)"/.exec(line);
  const at = tm && Date.parse(tm[1]);
  if (!at) return;
  if (!st.bg) st.bg = new Map();
  // конец: уведомление о задаче (completed / failed / killed / stopped)
  const ends = [...line.matchAll(/<task-id>([a-z0-9]+)<\/task-id>/g)];
  if (ends.length && /<status>(completed|failed|killed|stopped|cancelled)<\/status>/.test(line)) {
    for (const m of ends) st.bg.delete(m[1]);
    return;
  }
  // запуск: ответ на собственный вызов агента, который САМ начинается служебной фразой Claude Code
  // (не вывод команды, где эта фраза просто встретилась)
  if (!/"type":"user"/.test(line) || !line.includes('"tool_result"')) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const parts = (o.message && Array.isArray(o.message.content) && o.message.content) || [];
  for (const c of parts) {
    if (!c || c.type !== 'tool_result') continue;
    const txt = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => (x && x.text) || '').join('') : '';
    const m = /^(?:Command running in background with ID: |Command did not complete within [^\n]{0,40}? moved to the background \(ID: |MCP tool "[^"\n]{1,80}" is still running after [^\n]{0,30}? moved to the background as task )([a-z0-9]{6,})/.exec(txt);
    if (m && !st.bg.has(m[1])) st.bg.set(m[1], { at, label: (st.toolLabels && st.toolLabels.get(c.tool_use_id)) || 'фоновая задача' });
  }
  if (st.bg.size > 20) st.bg.delete(st.bg.keys().next().value);
}
// чего агент ждёт в фоне сейчас (свежее 3 часов)
function bgWaits(st) {
  if (!st || !st.bg) return [];
  const fresh = Date.now() - 3 * 3600 * 1000;
  return [...st.bg.values()].filter((v) => v.at > fresh).slice(-5);
}
// Kimi-напарник (MCP kimi: kimi_run / kimi_wait, ~/.agent-office/kimi/server.mjs): задачи k1, k2… со статусом running —
// агент может закончить ход раньше, чем Kimi доделал (kimi_run с wait_seconds: 0). Смотрим только ответы на свои вызовы Kimi.
const KIMI_RE = /\\?"job_id\\?":\s*\\?"(k\d+)\\?"[\s\S]{0,300}?\\?"status\\?":\s*\\?"(\w+)/g;
function kimiScan(st, line) {
  const ids = st.kimiCalls;
  if (!ids || !ids.size || ![...line.matchAll(/"tool_use_id":"([^"]+)"/g)].some((m) => ids.has(m[1]))) return;
  const tm = /"timestamp":"([^"]+)"/.exec(line);
  const at = tm && Date.parse(tm[1]);
  if (!at) return;
  if (!st.kimi) st.kimi = new Map();
  KIMI_RE.lastIndex = 0;
  let m;
  while ((m = KIMI_RE.exec(line))) {
    const prev = st.kimi.get(m[1]);
    if (!prev || prev.at <= at) st.kimi.set(m[1], { status: m[2], at });
  }
  if (st.kimi.size > 30) st.kimi.delete(st.kimi.keys().next().value);
}
function kimiBusy(st) {
  if (!st || !st.kimi) return 0;
  const fresh = Date.now() - 35 * 60 * 1000; // задача Kimi живёт не дольше 30 минут (таймаут обёртки)
  let n = 0;
  for (const v of st.kimi.values()) if (v.at > fresh && v.status === 'running') n++;
  return n;
}
// сколько тредов Codex сейчас работает на агента (свежие, не старше 45 минут без вестей)
function codexBusy(st) {
  if (!st || !st.codex) return 0;
  const fresh = Date.now() - 45 * 60 * 1000;
  let n = 0;
  for (const v of st.codex.values()) if (v.at > fresh && /^(inProgress|running|queued|starting)$/i.test(v.status)) n++;
  return n;
}
// план для офиса: сколько шагов сделано, текущий шаг и с какого времени он идёт
function planOf(st) {
  const p = st && st.plan;
  if (!p || !p.items.length) return null;
  const done = p.items.filter((x) => x.status === 'completed').length;
  const cur = p.items.find((x) => x.status === 'in_progress');
  return { at: p.at, total: p.items.length, done, current: cur ? cur.active || cur.content : null, curSince: cur ? (p.since || {})[cur.content] || p.at : null, items: p.items };
}
function summary(id) {
  const st = cache.get(id);
  if (!st) return null;
  // петля: одно и то же действие 4+ раза среди последних 8
  const cnt = new Map(), fresh = Date.now() - 10 * 60 * 1000;
  for (const x of st.sigs.slice(-8)) if (x.at > fresh) cnt.set(x.s, (cnt.get(x.s) || 0) + 1);
  const loop = Math.max(0, ...cnt.values()) >= 4;
  // одна и та же ошибка 3+ раза за 15 минут, даже вперемешку с удачными шагами
  const ecnt = new Map(), efresh = Date.now() - 15 * 60 * 1000;
  for (const x of st.errs || []) if (x.at > efresh) ecnt.set(x.s, (ecnt.get(x.s) || 0) + 1);
  const errTop = [...ecnt.entries()].sort((a, b) => b[1] - a[1])[0];
  const sameErr = errTop && errTop[1] >= 3 ? { n: errTop[1], text: errTop[0] } : null;
  return {
    codexBusy: codexBusy(st),
    kimiBusy: kimiBusy(st),
    plan: planOf(st),
    bgWait: bgWaits(st),
    tokens: st.tokens, out: st.out, ctx: st.ctx, ctxMax: ctxMax(st), model: st.model, files: st.files.size, edits: [...st.files.values()].reduce((a, b) => a + b, 0), tools: st.tools,
    errStreak: st.errStreak, lastErr: st.lastErr, loop, sameErr, turnTools: st.turnTools || 0, turnStart: st.turnTools ? st.turnStart || 0 : 0,
    cost: Math.round((st.cost || 0) * 100) / 100, steps: st.steps || 0, ctxAvg: st.steps ? Math.round(st.ctxSum / st.steps) : 0, lastAt: st.lastAt, lastEditAt: st.lastEditAt,
    openTool: st.openTool ? { name: st.openTool.name, at: st.openTool.at } : null,
    events: st.events.slice(-12), compacts: st.compacts.slice(-3),
    skills: [...(st.skills || new Map()).entries()].map(([name, v]) => ({ name, n: v.n, at: v.at })).sort((a, b) => b.at - a.at).slice(0, 12),
  };
}
function files(id) {
  const st = cache.get(id);
  if (!st) return [];
  return [...st.files.entries()].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count);
}
function spans(id) {
  const st = cache.get(id);
  return st ? st.spans.map((s) => [s[0], s[1]]) : [];
}
function digest(id) {
  const st = cache.get(id);
  return st ? { prompts: st.prompts.slice(), replies: st.replies.slice(), files: files(id).slice(0, 8), tokens: st.tokens } : null;
}

// диалог за сегодня: твои сообщения и ответы агента по времени, последние 40
function chat(id) {
  // открытую карточку — дочитываем журнал сразу, не дожидаясь своей очереди
  const st0 = cache.get(id), file = (st0 && st0.file) || logFiles.get(id);
  if (file) update(id, file);
  const st = cache.get(id);
  if (!st) return [];
  return [...st.prompts.map((p) => ({ who: 'you', at: p.at, text: p.text, via: p.via, images: p.images })), ...st.replies.map((r) => ({ who: 'agent', at: r.at, text: r.text, images: r.images }))]
    .sort((a, b) => a.at - b.at)
    .slice(-40)
    .concat(
      // ход работы после последнего сообщения: сколько действий и последние шаги
      st.turnTools && st.acts ? [{ who: 'work', at: (st.acts[st.acts.length - 1] || {}).at || Date.now(), n: st.turnTools, since: st.turnAt || 0, acts: st.acts.filter((x) => x.at >= (st.turnAt || 0)).slice(-12) }] : []
    );
}

module.exports = { chat, tick, summary, files, spans, digest, dayStart };
