// Повторяющиеся задачи агента: CronCreate/CronDelete в журнале сессии и ближайшее пробуждение ScheduleWakeup (/loop).
// Задачи живут только пока жив процесс агента — показываем созданные после его запуска и не отменённые.
// Журнал читаем по кусочку: первый раз — хвост до 40 МБ, дальше только новое.
const fs = require('fs');

const INIT_BYTES = 40 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;
const cache = new Map(); // sessionId -> состояние

function fresh(file) {
  return { file, offset: 0, partial: '', jobs: new Map(), pend: new Map(), wake: null, checked: 0 };
}
const clip = (s, n) => {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
};
const resultText = (c) => (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('\n') : '');

function onLine(st, line) {
  if (!line || line.charCodeAt(0) !== 123) return;
  // результат вызова («Scheduled…», «Cancelled job …») слова Cron не содержит — смотрим и его, пока ждём ответа на вызов
  const cron = line.includes('Cron') || line.includes('ScheduleWakeup') || (st.pend.size > 0 && line.includes('"tool_result"'));
  // срабатывание задачи — обычное сообщение с её текстом
  let fired = null;
  if (!cron && st.jobs.size && line.includes('"type":"user"')) for (const j of st.jobs.values()) if (j.key && line.includes(j.key)) fired = j;
  if (!cron && !fired) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const ts = Date.parse(o.timestamp) || 0;
  if (fired) {
    if (o.type === 'user' && typeof (o.message || {}).content === 'string') (fired.lastRun = ts), (fired.runs = (fired.runs || 0) + 1);
    return;
  }
  const content = (o.message && Array.isArray(o.message.content) && o.message.content) || [];
  for (const c of content) {
    if (o.type === 'assistant' && c.type === 'tool_use') {
      if (c.name === 'CronCreate' || c.name === 'CronDelete') st.pend.set(c.id, { name: c.name, input: c.input || {}, at: ts });
      if (c.name === 'ScheduleWakeup' && c.input) {
        if (c.input.stop) st.wake = null;
        else st.wake = { at: ts, until: ts + (Number(c.input.delaySeconds) || 0) * 1000, reason: clip(c.input.reason, 140), prompt: clip(c.input.prompt, 200) };
      }
    }
    if (c.type === 'tool_result' && st.pend.has(c.tool_use_id)) {
      const p = st.pend.get(c.tool_use_id);
      st.pend.delete(c.tool_use_id);
      const text = resultText(c);
      if (c.is_error) continue;
      if (p.name === 'CronCreate') {
        const m = /job ([0-9a-f]{6,})\s*\(([^)]*)\)/i.exec(text);
        if (!m) continue;
        const prompt = String(p.input.prompt || '');
        // ключ для поиска срабатываний: начало текста, как оно лежит в JSON
        const key = JSON.stringify(prompt.slice(0, 60)).slice(1, -1);
        st.jobs.set(m[1], {
          id: m[1],
          cron: String(p.input.cron || ''),
          human: m[2],
          recurring: p.input.recurring !== false && !/one-?shot|once/i.test(text),
          prompt: clip(prompt, 4000),
          key: key.length > 12 ? key : null,
          createdAt: p.at,
          lastRun: 0,
          runs: 0,
        });
      } else if (p.name === 'CronDelete') {
        const id = String(p.input.id || '');
        if (st.jobs.has(id)) st.jobs.get(id).deleted = true;
      }
    }
  }
}

function update(id, file) {
  let st = cache.get(id);
  if (!st || st.file !== file) cache.set(id, (st = fresh(file)));
  st.checked = Date.now();
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return st;
  }
  if (size < st.offset) cache.set(id, (st = fresh(file)));
  if (size === st.offset) return st;
  let pos = st.offset, skipFirst = false;
  if (pos === 0 && size > INIT_BYTES) (pos = size - INIT_BYTES), (skipFirst = true);
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(CHUNK);
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      pos += n;
      const lines = (st.partial + (st.dec || (st.dec = new (require('string_decoder').StringDecoder)('utf8'))).write(buf.subarray(0, n))).split('\n');
      st.partial = lines.pop();
      if (skipFirst) lines.shift(), (skipFirst = false);
      for (const line of lines) onLine(st, line);
    }
  } catch {
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  st.offset = pos;
  return st;
}

// живые задачи сессии: созданы после запуска процесса, не отменены, не старше 7 дней; разовые — пока не сработали
function list(id, file, startedAt) {
  if (!file) return null;
  let st = cache.get(id);
  if (!st || Date.now() - st.checked > 15000) st = update(id, file);
  const now = Date.now(), from = (startedAt || 0) - 5000;
  const jobs = [...st.jobs.values()]
    .filter((j) => !j.deleted && j.createdAt >= from && now - j.createdAt < 7 * 86400000 && (j.recurring || !j.lastRun))
    .map(({ key, ...j }) => j);
  const wake = st.wake && st.wake.until > now && st.wake.at >= from ? st.wake : null;
  return jobs.length || wake ? { jobs, wake } : null;
}

module.exports = { list };
