// История собраний: сообщения агентов друг другу (SendMessage) пишутся в ~/.agent-office/meetings/<ГГГГ-ММ-ДД>.jsonl,
// по строке на сообщение. При чтении склеиваются в собрания: те же люди, перерыв меньше 15 минут. Храним 30 дней.
// Источник — поле msgs агентов из lib/sessions (сообщения за последние 3 минуты), поэтому писать нужно чаще, чем раз в 3 минуты.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office', 'meetings');
const GAP = 15 * 60 * 1000;
const KEEP_DAYS = 30;
const day = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

const seen = new Set(); // ключи уже записанных сообщений (на время работы сервера)
let primed = false;
function loadSeen() {
  if (primed) return;
  primed = true;
  for (const d of [day(Date.now()), day(Date.now() - 864e5)])
    try {
      for (const l of fs.readFileSync(path.join(DIR, d + '.jsonl'), 'utf8').split('\n')) if (l) seen.add(JSON.parse(l).k);
    } catch {}
}

// agents — список офиса; people — имена; записывает новые сообщения, возвращает сколько записано
function record(agents, people) {
  loadSeen();
  const nameOf = (a) => (people[a.id] && people[a.id].name) || a.name;
  // адрес получателя: имя роли, имя в офисе или uds:<sock>
  const findTo = (to) => agents.find((x) => x.name === to || (people[x.id] && people[x.id].name === to) || (x.sock && to.includes(x.sock)) || x.id === to);
  let n = 0;
  for (const a of agents)
    for (const m of a.msgs || []) {
      const k = a.id + '|' + m.at + '|' + m.to;
      if (seen.has(k)) continue;
      seen.add(k);
      const t = findTo(m.to);
      const row = { k, at: m.at, from: { id: a.id, name: nameOf(a), role: a.name, dept: a.group || '' }, to: t ? { id: t.id, name: nameOf(t), role: t.name, dept: t.group || '' } : { id: null, name: /^uds:/.test(m.to) ? 'коллеге' : m.to }, note: m.note || '', text: m.text || '' };
      try {
        fs.mkdirSync(DIR, { recursive: true });
        fs.appendFileSync(path.join(DIR, day(m.at) + '.jsonl'), JSON.stringify(row) + '\n');
        n++;
      } catch {}
    }
  if (n) cleanup();
  return n;
}
let cleanedAt = 0;
function cleanup() {
  if (Date.now() - cleanedAt < 3600e3) return;
  cleanedAt = Date.now();
  const edge = day(Date.now() - KEEP_DAYS * 864e5);
  try {
    for (const f of fs.readdirSync(DIR)) if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < edge) fs.unlinkSync(path.join(DIR, f));
  } catch {}
}

// собрания за последние days дней, свежие первыми
function list(days = 7, limit = 60) {
  const rows = [];
  for (let i = days - 1; i >= 0; i--)
    try {
      for (const l of fs.readFileSync(path.join(DIR, day(Date.now() - i * 864e5) + '.jsonl'), 'utf8').split('\n')) if (l) rows.push(JSON.parse(l));
    } catch {}
  rows.sort((a, b) => a.at - b.at);
  const meets = [];
  const key = (p) => p.id || p.name;
  for (const r of rows) {
    const ids = [key(r.from), key(r.to)];
    // продолжение собрания: кто-то из пары уже в нём и перерыв меньше 15 минут
    let mt = null;
    for (let j = meets.length - 1; j >= 0; j--) {
      const m = meets[j];
      if (r.at - m.end > GAP) continue;
      if (ids.some((x) => m.who.has(x))) {
        mt = m;
        break;
      }
    }
    if (!mt) meets.push((mt = { start: r.at, end: r.at, who: new Set(), people: [], topic: r.note || '', msgs: [] }));
    for (const p of [r.from, r.to])
      if (!mt.who.has(key(p))) (mt.who.add(key(p)), mt.people.push({ id: p.id, name: p.name, dept: p.dept || '' }));
    mt.end = r.at;
    if (!mt.topic && r.note) mt.topic = r.note;
    mt.msgs.push({ at: r.at, from: r.from.name, to: r.to.name, note: r.note, text: r.text });
  }
  return meets
    .reverse()
    .slice(0, limit)
    .map((m) => ({ start: m.start, end: m.end, people: m.people, topic: m.topic, count: m.msgs.length, msgs: m.msgs }));
}

// Разово: сообщения агентов за последние days дней из их журналов (~/.claude/projects/*/<id>.jsonl) — чтобы история не была пустой.
// Читает построчно, берёт только строки с SendMessage. cb(число записанных)
function backfill(agents, people, days, cb) {
  loadSeen();
  const readline = require('readline');
  const proj = path.join(os.homedir(), '.claude', 'projects');
  let dirs = [];
  try {
    dirs = fs.readdirSync(proj);
  } catch {}
  const from = Date.now() - days * 864e5;
  const nameOf = (a) => (people[a.id] && people[a.id].name) || a.name;
  const findTo = (to) => agents.find((x) => x.name === to || (people[x.id] && people[x.id].name === to) || (x.sock && to.includes(x.sock)) || x.id === to);
  let left = agents.length, total = 0;
  if (!left) return cb(0);
  const done = () => --left === 0 && cb(total);
  for (const a of agents) {
    const file = dirs.map((d) => path.join(proj, d, a.id + '.jsonl')).find((f) => fs.existsSync(f));
    if (!file) {
      done();
      continue;
    }
    const rows = [];
    const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
    rl.on('line', (line) => {
      if (!line.includes('"name":"SendMessage"') || !line.includes('"timestamp"')) return;
      try {
        const o = JSON.parse(line);
        const at = Date.parse(o.timestamp);
        if (!(at > from) || o.isSidechain) return;
        for (const c of (o.message && o.message.content) || [])
          if (c && c.type === 'tool_use' && c.name === 'SendMessage' && c.input && c.input.to) rows.push({ to: String(c.input.to), note: String(c.input.summary || ''), text: String(c.input.message || '').slice(0, 700), at });
      } catch {}
    });
    rl.on('close', () => {
      for (const m of rows) {
        const k = a.id + '|' + m.at + '|' + m.to;
        if (seen.has(k)) continue;
        seen.add(k);
        const t = findTo(m.to);
        const row = { k, at: m.at, from: { id: a.id, name: nameOf(a), role: a.name, dept: a.group || '' }, to: t ? { id: t.id, name: nameOf(t), role: t.name, dept: t.group || '' } : { id: null, name: /^uds:/.test(m.to) ? 'коллеге' : m.to }, note: m.note, text: m.text };
        try {
          fs.mkdirSync(DIR, { recursive: true });
          fs.appendFileSync(path.join(DIR, day(m.at) + '.jsonl'), JSON.stringify(row) + '\n');
          total++;
        } catch {}
      }
      done();
    });
    rl.on('error', done);
  }
}

module.exports = { record, list, backfill };
