// Очередь задач с автораздачей: владелец кладёт задачи в лоток с пометкой «отдел» или «конкретный агент»,
// а как только подходящий агент освободился, Директор отдаёт ему следующую задачу.
// Задачи отдела получают только сотрудники этого отдела.
// Раздачу могут крутить и расширение, и браузерный сервер — файл меняем только под замком.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = process.env.AO_ROOT || path.join(os.homedir(), '.agent-office');
const FILE = path.join(DIR, 'queue.json');
const LOCK = path.join(DIR, 'queue.lock');
const IDLE_MS = 20 * 1000; // свободен хотя бы 20 секунд — не ловим паузу между шагами
const RETRY_MS = 10 * 60 * 1000; // задачу отдали, а агент так и не взялся — через 10 минут он снова свободен
const SENDING_MS = 3 * 60 * 1000; // «отправляется» дольше 3 минут — процесс упал, вернуть в очередь
const MAX_TRIES = 3;
const KEEP_DONE = 30;

function read() {
  try {
    const q = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (q && Array.isArray(q.items)) return { items: q.items, assigned: q.assigned || {}, paused: !!q.paused };
  } catch {}
  return { items: [], assigned: {}, paused: false };
}
function write(q) {
  fs.mkdirSync(DIR, { recursive: true });
  const done = q.items.filter((i) => i.state === 'sent' || i.state === 'fail');
  if (done.length > KEEP_DONE) {
    const drop = new Set(done.slice(0, done.length - KEEP_DONE).map((i) => i.id));
    q.items = q.items.filter((i) => !drop.has(i.id));
  }
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(q, null, 1));
  fs.renameSync(tmp, FILE);
}
// замок на чтение-изменение-запись; висящий дольше 30 секунд считаем брошенным
function locked(fn) {
  fs.mkdirSync(DIR, { recursive: true });
  let fd;
  try {
    fd = fs.openSync(LOCK, 'wx');
  } catch {
    try {
      if (Date.now() - fs.statSync(LOCK).mtimeMs > 30000) fs.unlinkSync(LOCK);
    } catch {}
    return null;
  }
  try {
    const q = read();
    const r = fn(q);
    write(q);
    return r === undefined ? q : r;
  } finally {
    fs.closeSync(fd);
    try {
      fs.unlinkSync(LOCK);
    } catch {}
  }
}
function retryLocked(fn, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const r = locked(fn);
    if (r !== null) return r;
    const until = Date.now() + 25;
    while (Date.now() < until);
  }
  throw new Error('очередь занята, попробуй ещё раз');
}

const clean = (s, n) => String(s || '').replace(/\r/g, '').trim().slice(0, n);

function list() {
  return read();
}
function op(m) {
  return retryLocked((q) => {
    if (m.op === 'add') {
      const text = clean(m.text, 20000);
      if (!text) throw new Error('пустая задача');
      q.items.push({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        text,
        dept: m.agent ? null : clean(m.dept, 40) || null,
        agent: clean(m.agent, 120) || null,
        agentName: clean(m.agentName, 60) || null,
        by: clean(m.by, 40) || null, // кто поставил (владелец — по ключу офиса; Kimi принимает только владельца и менеджеров)
        cal: clean(m.cal, 40) || null, // дело из календаря офиса
        precheck: clean(m.precheck, 40) || null, // поручение от проверки без модели (lib/precheck)
        createdAt: Date.now(),
        state: 'wait',
        tries: 0,
      });
    } else if (m.op === 'remove') q.items = q.items.filter((i) => i.id !== m.id);
    else if (m.op === 'retry') {
      const it = q.items.find((i) => i.id === m.id);
      if (it) Object.assign(it, { state: 'wait', tries: 0, error: null });
    } else if (m.op === 'up') {
      const k = q.items.findIndex((i) => i.id === m.id);
      const prev = q.items.slice(0, k).map((x, j) => [x, j]).filter(([x]) => x.state === 'wait').pop();
      if (k > 0 && prev) [q.items[prev[1]], q.items[k]] = [q.items[k], q.items[prev[1]]];
    } else if (m.op === 'pause') q.paused = !!m.paused;
    else if (m.op === 'clear') q.items = q.items.filter((i) => i.state === 'wait' || i.state === 'sending');
    return q;
  });
}

// кто может взять задачу прямо сейчас
function freeAgents(agents, q, now) {
  return agents.filter((a) => {
    if (a.runtime) {
      if (a.status !== 'idle' || a.problem) return false;
    } else if (!a.pid || a.asleep || a.status !== 'idle' || !a.peer || a.meet) return false;
    if (now - (a.since || 0) < IDLE_MS) return false;
    const was = q.assigned[a.id];
    // отдали задачу, а агент ещё не брался за работу (статус не менялся) — ждём
    if (was && (a.since || 0) <= was.at && now - was.at < RETRY_MS) return false;
    return true;
  });
}
const fits = (it, a) => (it.agent ? a.id === it.agent : it.dept ? a.group === it.dept : true);

let busy = false;
// agents — уже с отделами (applyGroups). Раздаёт не больше одной задачи за вызов.
function tick(agents) {
  if (busy) return;
  let q0;
  try {
    q0 = read();
  } catch {
    return;
  }
  if (q0.paused || !q0.items.some((i) => i.state === 'wait' || i.state === 'sending')) return;
  const now = Date.now();
  let job = null;
  try {
    locked((q) => {
      for (const it of q.items) if (it.state === 'sending' && now - (it.sendingAt || 0) > SENDING_MS) it.state = 'wait';
      for (const [id, v] of Object.entries(q.assigned)) if (now - v.at > 24 * 3600 * 1000) delete q.assigned[id];
      if (q.paused) return;
      const free = freeAgents(agents, q, now);
      for (const it of q.items) {
        if (it.state !== 'wait') continue;
        const cand = free.filter((a) => fits(it, a)).sort((x, y) => (x.unread ? 1 : 0) - (y.unread ? 1 : 0) || (x.since || 0) - (y.since || 0));
        if (!cand.length) continue;
        const a = cand[0];
        Object.assign(it, { state: 'sending', sendingAt: now, to: a.id, toName: a.name });
        q.assigned[a.id] = { at: now, item: it.id };
        job = { it: { ...it }, a };
        return;
      }
    });
  } catch {
    return;
  }
  if (!job) return;
  busy = true;
  const { it, a } = job;
  const where = it.agent ? 'лично тебе' : it.dept ? `отдел «${it.dept}»` : 'любому свободному';
  const text = it.cal || it.precheck ? it.text : `Задача из очереди офиса (${where}):\n\n${it.text}`;
  const text0 = a.runtime && it.cal ? text.split('\n').filter((l) => !/TodoWrite|curl -s|Не получилось — то же/.test(l)).join('\n') : text; // аутсорсеру не нужны план и curl: итог отметит офис
  const deliver = a.runtime ? (cb) => require('./outsource').submit(a.id, text0, { from: it.cal ? 'календарь офиса' : 'очередь офиса', by: it.by || null, onDone: it.cal ? (r) => require('./calendar').op({ op: r.ok ? 'done' : 'fail', id: it.cal, note: r.text || r.error || '' }) : null }, cb) : (cb) => require('./director').relay({ to: a.peer, sock: a.sock, cwd: a.cwd, text, jobId: a.kind === 'bg' ? a.jobId : null, status: a.status }, cb);
  deliver((r) => {
    busy = false;
    try {
      retryLocked((q) => {
        const x = q.items.find((i) => i.id === it.id);
        if (!x) return;
        if (r.ok) Object.assign(x, { state: 'sent', sentAt: Date.now(), error: null });
        else {
          x.tries = (x.tries || 0) + 1;
          x.error = String(r.error || 'не доставлено').slice(0, 200);
          x.state = x.tries >= MAX_TRIES ? 'fail' : 'wait';
          delete q.assigned[a.id];
        }
      });
    } catch {}
  });
}

// переименование отдела: поручения отделу в очереди переезжают на новое название
function renameDept(from, to) {
  return retryLocked((q) => {
    let n = 0;
    for (const it of q.items) if (it.dept === from) (it.dept = to), n++;
    return n;
  });
}

module.exports = { list, op, tick, renameDept };
