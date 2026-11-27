// «Дейли»: планёрка офиса. По журналам каждого сотрудника (вчера и сегодня), его плану (TodoWrite)
// и делам из календаря модель пишет короткий отчёт: что делал вчера, что делает сегодня, планы, что мешает.
// Состав — схема офиса (office.json → layout.depts[].seats): и работающие, и спящие.
// Выпуск — ~/.agent-office/daily-ГГГГ-ММ-ДД.json; собирается по кнопке (POST /daily), GET /daily — последний.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
const DIR = path.join(HOME, '.agent-office');
const PROJECTS = path.join(HOME, '.claude', 'projects');
const pad = (n) => String(n).padStart(2, '0');
const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fileFor = (d = new Date()) => path.join(DIR, `daily-${dkey(d)}.json`);
const clip = (s, n) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
};
let busy = false;

function readDaily() {
  for (let i = 0; i < 4; i++) {
    const d = new Date(Date.now() - i * 864e5);
    try {
      return JSON.parse(fs.readFileSync(fileFor(d), 'utf8'));
    } catch {}
  }
  return null;
}

// журнал сессии по id: ищем <id>.jsonl во всех папках проектов
function findLog(id) {
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJECTS);
  } catch {}
  for (const d of dirs) {
    const f = path.join(PROJECTS, d, id + '.jsonl');
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// хвост журнала с момента since: читаем с конца кусками, пока не дойдём до более ранних записей (журналы бывают по 150 МБ)
function tailSince(file, since) {
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    return [];
  }
  let n = Math.min(size, 2 << 20);
  for (;;) {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    if (n < size) lines.shift(); // первая строка обрезана
    const out = [];
    let oldest = Infinity;
    for (const l of lines) {
      if (!l || l.length > 400000) continue;
      let o;
      try {
        o = JSON.parse(l);
      } catch {
        continue;
      }
      const t = Date.parse(o.timestamp || '');
      if (!t) continue;
      oldest = Math.min(oldest, t);
      if (t >= since) out.push(o);
    }
    if (oldest <= since || n >= size || n >= 96 << 20) return out;
    n = Math.min(size, n * 4);
  }
}

const NOISE = /^(<|\[Request interrupted|Caveat:|This session is being continued)/;
// выжимка дня: сообщения сотруднику (владелец, коллеги, поручения), его ответы, правленые файлы, план
function digestOf(entries, from, to) {
  const d = { asks: [], replies: [], files: new Map(), tools: 0, plan: null };
  for (const o of entries) {
    const t = Date.parse(o.timestamp);
    if (t < from || t >= to || o.isSidechain) continue;
    const c = o.message && o.message.content;
    if (o.type === 'user' && !o.isMeta && !o.isCompactSummary) {
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join(' ') : '';
      if (text.trim() && !NOISE.test(text.trim())) d.asks.push(clip(text, 260));
    } else if (o.type === 'assistant' && Array.isArray(c)) {
      for (const x of c) {
        if (x.type === 'text' && x.text && x.text.trim().length > 30) d.replies.push(clip(x.text, 600));
        if (x.type !== 'tool_use') continue;
        d.tools++;
        if (['Edit', 'Write', 'NotebookEdit'].includes(x.name) && x.input && x.input.file_path) {
          const f = String(x.input.file_path).replace(HOME, '~');
          d.files.set(f, (d.files.get(f) || 0) + 1);
        }
        if (x.name === 'TodoWrite' && x.input && Array.isArray(x.input.todos)) d.plan = x.input.todos.slice(0, 20).map((y) => ({ s: y.status, t: clip(y.content, 140) }));
      }
    }
  }
  return d;
}
const empty = (d) => !d.asks.length && !d.replies.length && !d.tools;

function block(title, d) {
  if (empty(d)) return `${title}: не работал`;
  return [
    `${title} (действий: ${d.tools}):`,
    'Поручения и сообщения: ' + (d.asks.slice(-6).map((x) => '«' + x + '»').join('; ') || '—'),
    'Его ответы: ' + (d.replies.slice(-3).map((x) => '«' + x + '»').join('; ') || '—'),
    'Правил файлы: ' + ([...d.files.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0]).join(', ') || '—'),
  ].join('\n');
}

// members: [{ id, nick, role, dept, status, asleep }]; cb(выпуск | { error })
function makeDaily(members, calendar, claudeBin, cb) {
  if (busy) return cb({ error: 'Дейли уже собирается' });
  busy = true;
  const now = new Date();
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yest0 = today0 - 864e5;
  const people = [], quiet = [];
  for (const m of members) {
    const f = findLog(m.id);
    const entries = f ? tailSince(f, yest0) : [];
    const y = digestOf(entries, yest0, today0), t = digestOf(entries, today0, Infinity);
    const plan = t.plan || y.plan;
    const cal = calendar.filter((i) => (i.agent === m.nick || i.agentName === m.nick) && ['plan', 'given'].includes(i.state) && i.at < now.getTime() + 7 * 864e5).slice(0, 5);
    if (empty(y) && empty(t) && !cal.length) {
      quiet.push(m);
      continue;
    }
    people.push({ m, text: [
      `### ${m.nick} — ${m.role}, отдел «${m.dept}»${m.asleep ? ' (сейчас спит)' : m.status === 'busy' ? ' (сейчас работает)' : m.status === 'waiting' ? ' (сейчас ждёт владельца)' : ''}`,
      block('ВЧЕРА', y),
      block('СЕГОДНЯ', t),
      'Текущий план: ' + (plan ? plan.map((p) => (p.s === 'completed' ? '[x] ' : p.s === 'in_progress' ? '[>] ' : '[ ] ') + p.t).join('; ') : '—'),
      'Дела в календаре: ' + (cal.map((i) => new Date(i.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' ' + i.title).join('; ') || '—'),
    ].join('\n') });
  }
  if (!people.length) {
    busy = false;
    return cb({ error: 'вчера и сегодня никто не работал' });
  }
  const prompt = [
    'Ты ведёшь утреннюю планёрку (дейли) в офисе ИИ-агентов. Ниже — выжимки из рабочих журналов сотрудников за вчера и сегодня.',
    'Для каждого сотрудника напиши его отчёт, как он сказал бы на дейли: что сделал вчера, что делает сегодня, какие планы дальше, что мешает (блокеры: ждёт решения владельца, доступа, коллегу, ошибка).',
    'Правила: только то, что видно из данных, ничего не выдумывай. По-русски, просто, конкретно (называй проекты, фичи, файлы по смыслу, не пути). Каждый пункт — до 15 слов.',
    'Пунктов: вчера и сегодня — до 4, планы — до 3. Блокеры — строго только то, из-за чего его работа СЕЙЧАС стоит (ждёт решения или доступа от владельца, ждёт коллегу, упала ошибка и он остановился); непроверенное, риски, будущие дела и то, что уже решено, — НЕ блокеры; у большинства сотрудников блокеров нет — пустой список. Не работал вчера — пустой список. Планы бери из «Текущий план» (незакрытые пункты) и календаря.',
    'Ответь ТОЛЬКО JSON без markdown, по схеме:',
    '{"summary":"итог планёрки для владельца: 2-3 предложения — главное за вчера, фокус сегодня, что ждёт его решения","people":[{"agent":"имя как в заголовке ###","yesterday":["..."],"today":["..."],"plans":["..."],"blockers":["..."]}]}',
    '',
    people.map((p) => p.text).join('\n\n'),
  ].join('\n');
  const args = ['-p', '--model', 'claude-sonnet-5-5', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--output-format', 'json'];
  let out = '';
  const child = spawn(claudeBin, args, { cwd: HOME, stdio: ['pipe', 'pipe', 'ignore'] });
  require('./director').markService(child);
  child.stdin.end(prompt);
  const timer = setTimeout(() => child.kill('SIGTERM'), 240000);
  child.stdout.on('data', (d) => (out += d));
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    busy = false;
    try {
      const res = JSON.parse(out);
      const text = String(res.result || '').replace(/^```(?:json)?\s*|\s*```$/g, '');
      const r = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      const byNick = new Map((r.people || []).map((x) => [String(x.agent || '').trim(), x]));
      const arr = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 6) : []);
      const daily = {
        at: Date.now(),
        summary: String(r.summary || ''),
        people: people.map(({ m }) => {
          const x = byNick.get(m.nick) || {};
          return { id: m.id, nick: m.nick, role: m.role, dept: m.dept, asleep: !!m.asleep, yesterday: arr(x.yesterday), today: arr(x.today), plans: arr(x.plans), blockers: arr(x.blockers) };
        }),
        quiet: quiet.map((m) => ({ id: m.id, nick: m.nick, role: m.role, dept: m.dept })),
      };
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(fileFor(), JSON.stringify(daily));
      cb(daily);
    } catch {
      cb({ error: 'Не удалось собрать отчёт, попробуй ещё раз' });
    }
  };
  child.on('close', done);
  child.on('error', done);
}

module.exports = { readDaily, makeDaily };
