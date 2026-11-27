// «Разговоры на кухне»: сценарист (Haiku) пишет короткий разговор агентов у столика —
// только по их настоящей работе за день. Дельные идеи из разговора собираются в список.
// Сами агенты не участвуют: ни памяти, ни внимания у них это не отнимает.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office');
const EVERY_MS = 10 * 60 * 1000; // не чаще раза в 10 минут
const fileFor = () => {
  const d = new Date();
  return path.join(DIR, `talks-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`);
};

function read() {
  try {
    const t = JSON.parse(fs.readFileSync(fileFor(), 'utf8'));
    if (t && Array.isArray(t.talks)) return t;
  } catch {}
  return { talks: [], pendingAt: 0 };
}
function write(t) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = fileFor() + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(t));
  fs.renameSync(tmp, fileFor());
}
const clip = (s, n) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
};

// people: [{ id, name, dept, digest: { prompts, replies, files }, events }]; cb(talk | { error, wait })
function make(people, claudeBin, cb) {
  const t = read(), now = Date.now();
  const last = Math.max(t.pendingAt || 0, ...t.talks.map((x) => x.at));
  if (now - last < EVERY_MS) return cb({ error: 'рано', wait: EVERY_MS - (now - last) });
  people = people.filter((p) => p.digest && (p.digest.prompts.length || p.digest.replies.length)).slice(0, 4);
  if (people.length < 2) return cb({ error: 'им пока не о чем говорить' });
  t.pendingAt = now;
  write(t);
  const parts = people.map((p) => {
    const d = p.digest;
    const ev = (p.events || []).filter((e) => e.ok !== false).slice(-4).map((e) => e.kind + ': ' + clip(e.label, 80));
    return [
      `### id=${p.id} · ${p.name} · отдел «${p.dept || 'без отдела'}»`,
      'Что просили сегодня: ' + (d.prompts.slice(-4).map((x) => clip(x.text, 200)).join(' | ') || '-'),
      'Что ответил последним: ' + (d.replies.slice(-2).map((x) => clip(x.text, 350)).join(' | ') || '-'),
      ev.length ? 'Отгрузка: ' + ev.join('; ') : '',
    ]
      .filter(Boolean)
      .join('\n');
  });
  const prompt = [
    'Ты сценарист тёплого офисного ситкома про ИИ-сотрудников. Эти коллеги встретились у столика на кухне.',
    'Ниже — их НАСТОЯЩАЯ работа за сегодня. Напиши живой разговор из 4–6 реплик по-русски: по-дружески, с лёгким юмором.',
    'Строгие правила: говорить только о фактах из сводок; не выдумывай поломки, цифры, людей и события, которых нет в данных.',
    'Пусть обсуждают работу друг друга («ты видел, что Агент делает…»), хвалят, подкалывают и подкидывают идеи, как сделать лучше.',
    'Каждая реплика — до 110 символов. Говорят только эти сотрудники; в поле who — их id.',
    'Если прозвучала по-настоящему дельная идея — вынеси её в ideas: коротко, как задачу (до 140 символов), с отделом, к которому она относится. Не больше двух; нет дельных — пустой список.',
    'Ответь ТОЛЬКО JSON без пояснений и без markdown: {"topic":"тема до 6 слов","lines":[{"who":"id","text":"..."}],"ideas":[{"text":"...","dept":"..."}]}',
    '',
    parts.join('\n\n'),
  ].join('\n');
  const args = ['-p', '--model', 'claude-haiku-5-5', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--output-format', 'json', prompt];
  let out = '';
  const child = spawn(claudeBin, args, { cwd: os.homedir(), stdio: ['ignore', 'pipe', 'ignore'] });
  require('./director').markService(child);
  const timer = setTimeout(() => child.kill('SIGTERM'), 90000);
  child.stdout.on('data', (d) => (out += d));
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const cur = read();
    cur.pendingAt = 0;
    try {
      const res = JSON.parse(out);
      try {
        require('./limits').scanOutput(out);
      } catch {}
      const text = String(res.result || '').replace(/^```(?:json)?\s*|\s*```$/g, '');
      const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      const ids = new Set(people.map((p) => p.id));
      const lines = (Array.isArray(j.lines) ? j.lines : []).filter((l) => l && ids.has(l.who) && l.text).slice(0, 8).map((l) => ({ who: l.who, text: clip(l.text, 140) }));
      if (lines.length < 2) throw new Error('пустой разговор');
      const talk = {
        at: Date.now(),
        topic: clip(j.topic || '', 60),
        who: people.map((p) => ({ id: p.id, name: p.name, dept: p.dept || '' })),
        lines,
        ideas: (Array.isArray(j.ideas) ? j.ideas : []).filter((i) => i && i.text).slice(0, 2).map((i) => ({ text: clip(i.text, 200), dept: clip(i.dept || '', 40), state: 'new' })),
      };
      cur.talks.push(talk);
      if (cur.talks.length > 60) cur.talks.shift();
      write(cur);
      cb(talk);
    } catch {
      write(cur);
      cb({ error: 'сценарист не справился, попробую позже' });
    }
  };
  child.on('close', done);
  child.on('error', done);
}

// идея: в очередь задач отдела или отклонить
function idea(at, idx, state) {
  const t = read();
  const talk = t.talks.find((x) => x.at === at);
  const it = talk && talk.ideas[idx];
  if (!it) throw new Error('идея не найдена');
  if (state === 'queued') require('./queue').op({ op: 'add', text: 'Идея с кухни: ' + it.text, dept: it.dept || undefined });
  it.state = state === 'queued' ? 'queued' : 'rejected';
  write(t);
  return t;
}

module.exports = { read, make, idea, EVERY_MS };
