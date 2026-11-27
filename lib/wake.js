// «Всех на работу»: будит агентов, которых демон Claude Code выключил после часа простоя.
// Кто должен быть в офисе: у кого есть место в схеме офиса (office.json → layout) и кто не уволен.
// Будим так же, как руками: в папке агента `claude --bg --resume <id>` — сессия та же, ждёт задач.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const HOME = os.homedir();
const OFFICE_ROOT = process.env.AO_ROOT || path.join(HOME, '.agent-office');
const PROJ = path.join(HOME, '.claude', 'projects');

function claudeBin() {
  for (const p of [path.join(HOME, '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) if (fs.existsSync(p)) return p;
  return 'claude';
}

// живые сессии: ~/.claude/sessions/<pid>.json с живым процессом
function liveIds() {
  const out = new Set();
  const dir = path.join(HOME, '.claude', 'sessions');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {}
  for (const f of files) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      process.kill(Number(s.pid), 0);
      if (s.sessionId) out.add(s.sessionId);
    } catch {}
  }
  return out;
}

// журнал сессии и папка, где она работала (поле cwd в первых строках журнала)
function findSession(id) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJ);
  } catch {}
  for (const d of dirs) {
    const file = path.join(PROJ, d, id + '.jsonl');
    if (!fs.existsSync(file)) continue;
    let cwd = null;
    try {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(256 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      for (const line of buf.slice(0, n).toString('utf8').split('\n')) {
        const m = line.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
        if (m) {
          cwd = JSON.parse('"' + m[1] + '"');
          break;
        }
      }
    } catch {}
    return { file, cwd };
  }
  return null;
}

// модель сотрудника из people.json (model: sonnet|opus|haiku) — запуск с --model; время запуска запоминаем в modelSince,
// чтобы lib/models видел: процесс уже поднят с нужной моделью
const MODELS = /^(sonnet|opus|haiku|fable)$/;
function resumeArgs(id) {
  const p = require('./people').readPeople()[id] || {};
  const args = ['--bg', '--resume', id];
  // имя — адрес для сообщений (lib/names); без -n после rm сессия получает автоматическое имя по теме
  if (p.name && /^[\p{L}\p{N}][\p{L}\p{N} .-]{0,23}$/u.test(p.name)) args.push('-n', p.name);
  if (MODELS.test(p.model || '')) {
    args.push('--model', p.model);
    try {
      require('./people').patchPerson(id, { modelSince: Date.now() });
    } catch {}
  }
  return args;
}

// кого будить: место в офисе есть, не уволен, процесса нет
function sleepers(dept) {
  const people = require('./people').readPeople();
  let office = {};
  try {
    office = JSON.parse(fs.readFileSync(path.join(OFFICE_ROOT, 'office.json'), 'utf8'));
  } catch {}
  const live = liveIds();
  const out = [];
  for (const d of (office.layout && office.layout.depts) || []) {
    if (dept && d.name !== dept) continue;
    for (const s of d.seats || []) {
      const p = people[s.id] || {};
      if (live.has(s.id) || p.fired || p.archived || !/^[0-9a-f-]{36}$/.test(s.id)) continue;
      if (s.kind === 'tab') continue; // закрытую вкладку VS Code не поднимаем фоновым агентом
      out.push({ id: s.id, name: p.name || s.id.slice(0, 8), dept: d.name });
    }
  }
  return out;
}

// Замок на подъём одного агента: mkdir атомарен. Без него календарь, precheck и автозапуск могли одновременно
// вызвать wakeOne на одного агента, и между `claude rm` и resume (секунды) получался форк с новым id.
const LOCKS = path.join(OFFICE_ROOT, 'waking');
const LOCK_TTL = 120 * 1000; // resume ждём до 60 с, rm до 30 с — 120 с с запасом
function takeLock(id) {
  try {
    fs.mkdirSync(LOCKS, { recursive: true });
  } catch {}
  const dir = path.join(LOCKS, id);
  for (let k = 0; k < 2; k++) {
    try {
      fs.mkdirSync(dir);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return true; // замок недоступен (диск) — не блокируем подъём
      let age = 0;
      try {
        age = Date.now() - fs.statSync(dir).mtimeMs;
      } catch {
        continue; // только что сняли — пробуем ещё раз
      }
      if (age < LOCK_TTL) return false;
      // протух — забираем; rename атомарен, поэтому снести замок может только один из конкурентов
      const stale = dir + '.stale.' + process.pid + '.' + Date.now();
      try {
        fs.renameSync(dir, stale);
        fs.rmdirSync(stale);
      } catch {}
    }
  }
  return false;
}
function dropLock(id) {
  try {
    fs.rmdirSync(path.join(LOCKS, id));
  } catch {}
}

// разбудить одного агента (дело из календаря подошло, а его выключили за простой)
// ответ: { ok:true, already:true } — жив; { ok:true, already:'waking' } — его уже будит другой вызов (не ошибка, повторить позже)
function wakeOne(id, cb) {
  if (!/^[0-9a-f-]{36}$/.test(String(id))) return cb({ ok: false, error: 'плохой id' });
  if (liveIds().has(id)) return cb({ ok: true, already: true });
  if (!takeLock(id)) return cb({ ok: true, already: 'waking' });
  let done = false;
  const finish = (r) => {
    if (done) return;
    done = true;
    dropLock(id);
    cb(r);
  };
  // пока ждали замок, агент мог проснуться
  if (liveIds().has(id)) return finish({ ok: true, already: true });
  const s = findSession(id);
  if (!s || !s.cwd || !fs.existsSync(s.cwd)) return finish({ ok: false, error: 'не нашёл журнал или папку агента' });
  // сначала убрать выключенную сессию из списка фоновых (разговор остаётся): иначе resume может сделать копию с новым id
  execFile(claudeBin(), ['rm', id.slice(0, 8)], { timeout: 30000 }, () =>
    execFile(claudeBin(), resumeArgs(id), { cwd: s.cwd, timeout: 60000, maxBuffer: 1 << 20 }, (err, out, errOut) =>
      finish(err ? { ok: false, error: String((errOut || err.message || '').trim()).slice(0, 160) } : { ok: true })
    )
  );
}

// cb({ ok, woke: [имена], failed: [{name, error}], already })
// dept — только этот отдел (пусто — все). Идёт через wakeOne, по одному
function wakeAll(cb, dept) {
  const list = sleepers(dept);
  const woke = [], failed = [];
  let i = 0;
  const next = () => {
    if (i >= list.length) return cb({ ok: !failed.length, woke, failed, error: failed.map((f) => f.name + ': ' + f.error).join('; ') || undefined });
    const a = list[i++];
    wakeOne(a.id, (r) => {
      if (r.ok === false) failed.push({ name: a.name, error: r.error });
      else if (!r.already) woke.push(a.name);
      setTimeout(next, 500); // демону — передышка между запусками
    });
  };
  next();
}

// Проснулись, но ждут первого сообщения: после `claude --bg --resume` демон заводит задачу, а сам процесс Claude
// запускает только на первом сообщении (~/.claude/jobs/<short>/state.json: needs «send a prompt to start»).
// Такого агента нет среди живых сессий, поэтому календарь и очередь ждали бы его вечно (15.11: дело Роме не ушло).
// Возвращает «полуживых» агентов для календаря и очереди: им можно вписать поручение через claude attach (lib/inject).
// подтверждена ли папка в Claude Code (~/.claude.json → projects[папка].hasTrustDialogAccepted)
function trusted(cwd) {
  let p = {};
  try {
    p = JSON.parse(fs.readFileSync(path.join(HOME, '.claude.json'), 'utf8')).projects || {};
  } catch {
    return true; // не смогли прочитать — не мешаем
  }
  // по точной папке: окно MCP-серверов Claude Code показывает для каждой папки отдельно, даже если родительская подтверждена
  const e = p[String(cwd || '')];
  return !!(e && e.hasTrustDialogAccepted);
}
function dormant() {
  const dir = path.join(HOME, '.claude', 'jobs');
  const live = liveIds();
  const out = [];
  let ds = [];
  try {
    ds = fs.readdirSync(dir);
  } catch {}
  for (const d of ds) {
    let st;
    try {
      st = JSON.parse(fs.readFileSync(path.join(dir, d, 'state.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!st || !st.sessionId || live.has(st.sessionId) || !/send a prompt to start/i.test(String(st.needs || st.detail || ''))) continue;
    if (!/^[0-9a-f-]{36}$/.test(st.sessionId)) continue;
    // папка не подтверждена в Claude Code — сессия висит на окне «доверять папке / включить MCP-серверы».
    // Туда ничего не вписываем (текст мог бы нажать что-то в окне), а сообщаем владельцу: подтверждать — ему
    out.push({ id: st.sessionId, jobId: st.daemonShort || d, name: st.name || '', cwd: st.cwd || '', untrusted: !trusted(st.cwd) });
  }
  return out;
}

module.exports = { wakeAll, wakeOne, sleepers, resumeArgs, claudeBin, findSession, MODELS, dormant, trusted };
