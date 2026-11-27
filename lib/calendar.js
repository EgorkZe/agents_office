// Календарь офиса: дела агентам на дату и время («опубликовать пост в 15:00», «проверить индексацию в пн»).
// Владелец, агенты и менеджер добавляют дела через POST /calendar.
// В срок офис будит агента, если его выключили за простой, и отдаёт дело через очередь (lib/queue, поле cal).
// Файл ~/.agent-office/calendar.json: { items: [...] }.
// Дело: { id, at, agent, agentName, title, text, repeat, ask, by, createdAt, state, givenAt, doneAt, note, late, error }
//   remind — дело-напоминание владельцу (поле remind:true или заголовок «Напомнить владельцу…»);
//   reminded — null | 'yes' | 'no' (отметка владельца), remindedAt.
//   state: plan — ждёт срока; given — отдано агенту; await_owner — агент отметил done по напоминанию, ждёт отметки
//          владельца «напомнил / не напомнил» (op ack); done — сделано; fail — не вышло;
//          missed — старое состояние (до 16.11 так помечали опоздание больше 6 ч); теперь просроченное выполняется
//          всегда, а missed при следующем круге возвращается в план; cancel — отменено.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = process.env.AO_ROOT || path.join(os.homedir(), '.agent-office');
const FILE = path.join(DIR, 'calendar.json');
const LATE_OK = 6 * 3600 * 1000; // опоздали больше чем на 6 часов — в поручении просим подстроить дело под сегодня
const KEEP = 60 * 24 * 3600 * 1000; // закрытые дела храним 60 дней
const REPEATS = ['daily', 'weekdays', 'weekly', 'monthly'];
const REPEAT_RU = { daily: 'каждый день', weekdays: 'по будням', weekly: 'каждую неделю', monthly: 'каждый месяц' };

function read() {
  try {
    const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (o && Array.isArray(o.items)) return o;
  } catch {}
  return { items: [] };
}
function write(o) {
  fs.mkdirSync(DIR, { recursive: true });
  const t = Date.now();
  o.items = o.items.filter((i) => ['plan', 'given', 'missed', 'await_owner'].includes(i.state) || t - (i.doneAt || i.at || 0) < KEEP);
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 1));
  fs.renameSync(tmp, FILE);
}
const clean = (s, n) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, n);

// время: число (мс), ISO, «2026-11-15 15:00», «2026-11-15T15:00», «15.11.2026 15:00» — по часам этого Mac
function parseAt(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})[ ,]+(\d{1,2}):(\d{2})$/.exec(s);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).getTime();
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
}
function nextAt(at, rep) {
  const d = new Date(at);
  if (rep === 'daily') d.setDate(d.getDate() + 1);
  else if (rep === 'weekly') d.setDate(d.getDate() + 7);
  else if (rep === 'monthly') d.setMonth(d.getMonth() + 1);
  else if (rep === 'weekdays') do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6);
  return d.getTime();
}
const fmt = (t) => {
  const d = new Date(t);
  return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};

// агент по id, имени в офисе (Эксперт) или роли (Бренд-менеджер); agents — список офиса, people — имена
function resolveAgent(who, agents, people) {
  const w = clean(who, 120);
  if (!w) return null;
  const nick = (a) => (people[a.id] && people[a.id].name) || '';
  const lo = w.toLowerCase();
  const a = agents.find((x) => x.id === w) || agents.find((x) => nick(x).toLowerCase() === lo) || agents.find((x) => String(x.name || '').toLowerCase() === lo);
  if (a) return { id: a.id, name: nick(a) || a.name };
  // спящий (выключен за простой): ищем по people
  for (const [id, p] of Object.entries(people)) if (p && !p.fired && (id === w || String(p.name || '').toLowerCase() === lo)) return { id, name: p.name || id.slice(0, 8) };
  return null;
}

const REMIND_RE = /^\s*напомни(ть|те)?\s+владельцу/i;
const isRemind = (it) => (it.remind === true || it.remind === false ? it.remind : REMIND_RE.test(it.title || ''));
function list() {
  const o = read();
  return { ...o, items: o.items.map((i) => ({ ...i, remind: isRemind(i) })) };
}

// m: { op, ... }; agents/people — чтобы понять, кому дело. Возвращает { ok, item?, error? }
// ctx.owner — запрос от владельца (по ключу офиса); отметку «напомнил» ставит только он
function op(m, agents, people, ctx) {
  ctx = ctx || {};
  const o = read();
  const find = () => o.items.find((i) => i.id === m.id);
  if (m.op === 'add') {
    const at = parseAt(m.at);
    if (!Number.isFinite(at)) return { ok: false, error: 'не понял время: нужно «ГГГГ-ММ-ДД ЧЧ:ММ»' };
    const ag = resolveAgent(m.agent, agents, people);
    if (!ag) return { ok: false, error: 'не нашёл агента «' + clean(m.agent, 60) + '» — укажи имя в офисе или id' };
    const title = clean(m.title, 120) || clean(m.text, 120).split('\n')[0];
    if (!title) return { ok: false, error: 'нужно название дела' };
    if (at < Date.now() - 5 * 60 * 1000) return { ok: false, error: 'это время уже прошло' };
    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at,
      agent: ag.id,
      agentName: ag.name,
      title,
      text: clean(m.text, 8000),
      repeat: REPEATS.includes(m.repeat) ? m.repeat : null,
      ask: m.ask !== false, // по умолчанию: всё, что видно снаружи, — сначала спросить владельца
      remind: m.remind === true || (m.remind == null && REMIND_RE.test(title)),
      reminded: null,
      by: clean(m.by, 60) || 'владелец',
      createdAt: Date.now(),
      state: 'plan',
    };
    o.items.push(item);
    write(o);
    return { ok: true, item };
  }
  const it = find();
  if (!it) return { ok: false, error: 'нет такого дела' };
  if (m.op === 'update') {
    if (m.at !== undefined) {
      const at = parseAt(m.at);
      if (!Number.isFinite(at)) return { ok: false, error: 'не понял время' };
      it.at = at;
      // перенесли пропущенное/неудачное на будущее — снова ждёт срока
      if (['missed', 'fail'].includes(it.state) || (it.state === 'plan' && it.late)) Object.assign(it, { state: 'plan', error: null, late: null });
    }
    if (m.agent !== undefined) {
      const ag = resolveAgent(m.agent, agents, people);
      if (!ag) return { ok: false, error: 'не нашёл агента' };
      Object.assign(it, { agent: ag.id, agentName: ag.name });
    }
    if (m.title !== undefined) it.title = clean(m.title, 120) || it.title;
    if (m.text !== undefined) it.text = clean(m.text, 8000);
    if (m.repeat !== undefined) it.repeat = REPEATS.includes(m.repeat) ? m.repeat : null;
    if (m.ask !== undefined) it.ask = !!m.ask;
    if (m.remind !== undefined) it.remind = !!m.remind;
  } else if (m.op === 'cancel') it.state = 'cancel';
  else if (m.op === 'remove') o.items = o.items.filter((x) => x !== it);
  else if (m.op === 'done' || m.op === 'fail') {
    // срок не наступил — дело ещё не отдано агенту; закрывать его нельзя (19.11 напоминание закрыли в 19:25, а срок был 21:00)
    if (it.state === 'plan' && !ctx.owner) return { ok: false, error: 'срок не наступил — дело ещё в плане; если оно не нужно, используй op cancel' };
    if (m.op === 'done') {
      // напоминание: «сделано» от агента — ещё не итог, ждём отметки владельца
      const rem = isRemind(it) && !ctx.owner;
      Object.assign(it, { state: rem ? 'await_owner' : 'done', doneAt: Date.now(), note: clean(m.note, 2000) || it.note || null });
      if (rem) Object.assign(it, { reminded: null, remindedAt: null, error: null });
    } else Object.assign(it, { state: 'fail', doneAt: Date.now(), error: clean(m.note || m.error, 400) || 'агент не смог' });
  } else if (m.op === 'ack') {
    // «напомнил / не напомнил» — только владелец (в preview.js агенту 403)
    // Ограничение v1: агенты работают под тем же пользователем macOS и технически могут прочитать ~/.agent-office/token.
    // Отметку отделяет от них правило, а не настоящая защита.
    if (!ctx.owner) return { ok: false, error: 'отметку ставит только владелец' };
    if (!isRemind(it)) return { ok: false, error: 'это не напоминание' };
    if (m.value === 'yes' || m.value === true) Object.assign(it, { state: 'done', reminded: 'yes', remindedAt: Date.now(), doneAt: Date.now(), error: null });
    else if (m.value === 'no' || m.value === false) Object.assign(it, { state: 'fail', reminded: 'no', remindedAt: Date.now(), doneAt: Date.now(), error: 'не напомнил (отметка владельца)' });
    else return { ok: false, error: 'value: yes или no' };
  } else if (m.op === 'run') Object.assign(it, { at: Date.now(), state: 'plan', error: null, late: null, reminded: null, remindedAt: null }); // «выполнить сейчас»
  else return { ok: false, error: 'неизвестная команда' };
  write(o);
  return { ok: true, item: it };
}

function lateText(late) {
  const min = Math.round(late / 60000);
  const how = min < 120 ? min + ' мин' : min < 48 * 60 ? Math.round(min / 60) + ' ч' : Math.round(min / 1440) + ' дн';
  if (late <= LATE_OK) return `Офис опоздал на ${how} (Mac спал) — учти это.`;
  return `Офис опоздал на ${how} (Mac спал или был выключен). Всё равно выполни дело сейчас. Если от срока что-то зависело (дата в тексте, «до …», событие уже прошло), подстрой дело под сегодня и скажи владельцу, что поменял.`;
}

function taskText(it) {
  const lines = [
    `Дело из календаря офиса на ${fmt(it.at)} (записал: ${it.by}${it.repeat ? ', повтор: ' + REPEAT_RU[it.repeat] : ''}).`,
    it.late ? lateText(it.late) : '',
    '',
    it.title,
    it.text && it.text !== it.title ? it.text : '',
    '',
    it.ask
      ? 'Если дело выкладывает что-то наружу (пост, статья, письмо, публикация, выкатка) — подготовь всё, покажи владельцу итог и спроси «публикую?»; делай только после его «да». Внутренние шаги делай сам.'
      : 'Владелец разрешил выполнить это дело без его подтверждения.',
    isRemind(it) ? 'Это напоминание: напиши владельцу в чат именно сейчас, в срок. Отметка «напомнил» — за владельцем: твой done переведёт дело в «ждёт отметки», в note напиши «напомнил в ЧЧ:ММ».' : '',
    'Веди план (TodoWrite). Когда закончишь — отметь в календаре одной командой:',
    `curl -s -X POST -H 'X-Agent-Office: 1' -H 'Content-Type: application/json' -d '{"op":"done","id":"${it.id}","note":"<итог одной строкой>"}' http://127.0.0.1:48917/calendar`,
    `Не получилось — то же с "op":"fail" и причиной в "note".`,
  ];
  return lines.filter((x, i) => x || lines[i - 1]).join('\n');
}

// Раз в 20 секунд: подошёл срок → разбудить агента (если спит) → положить дело ему в очередь.
// wake(id, cb) — lib/wake.wakeOne; queueAdd(m) — lib/queue.op; qItems() — элементы очереди.
const waking = new Map(); // id агента → когда начали будить
function tick(agents, { wake, queueAdd, qItems, untrusted }) {
  const o = read();
  const now = Date.now();
  let changed = false;
  const live = new Map(agents.filter((a) => a.pid || a.runtime).map((a) => [a.id, a]));
  const qi = qItems();
  for (const it of o.items) {
    // отданное: смотрим, что с ним в очереди
    if (it.state === 'given' && it.qid) {
      const q = qi.find((x) => x.id === it.qid);
      if (q && q.state === 'fail') Object.assign(it, { state: 'fail', error: 'не доставлено: ' + (q.error || ''), doneAt: now }), (changed = true);
      if (q && q.state === 'sent' && !it.sentAt) (it.sentAt = q.sentAt || now), (changed = true);
      continue;
    }
    // Пропущенные дела из старого формата — тоже выполняем.
    if (it.state === 'missed' && !it.givenAt) (it.state = 'plan'), (changed = true);
    if (it.state !== 'plan' || it.at > now) continue;
    // просроченное выполняем всегда, сколько бы ни опоздали; сильное опоздание агент видит в тексте поручения
    const late = now - it.at;
    if (!live.has(it.agent)) {
      // проснулся, но висит на окне подтверждения папки в Claude Code — будить бесполезно, решать владельцу
      const stuck = (untrusted || []).find((d) => d.id === it.agent);
      if (stuck) {
        Object.assign(it, { state: 'fail', error: 'сессия ждёт подтверждения папки ' + stuck.cwd + ' в Claude Code (окно «доверять папке / включить MCP-серверы»). Открой: claude attach ' + stuck.jobId + ' и ответь; потом верни дело в план', doneAt: now });
        changed = true;
        continue;
      }
      // спит — будим (не чаще раза в 3 минуты), дело отдадим, когда появится
      const w = waking.get(it.agent);
      if (!w || now - w > 3 * 60 * 1000) {
        waking.set(it.agent, now);
        wake(it.agent, (r) => {
          if (r && r.ok === false) {
            const o2 = read();
            const x = o2.items.find((y) => y.id === it.id);
            if (x && x.state === 'plan') Object.assign(x, { state: 'fail', error: 'не смог разбудить агента: ' + (r.error || ''), doneAt: Date.now() }), write(o2);
          }
        });
      }
      continue;
    }
    waking.delete(it.agent);
    if (late > 2 * 60 * 1000) it.late = late;
    let qid = null;
    try {
      const q = queueAdd({ op: 'add', agent: it.agent, agentName: it.agentName, cal: it.id, by: it.by, text: taskText(it) });
      const mine = q.items.filter((x) => x.cal === it.id);
      qid = mine.length ? mine[mine.length - 1].id : null;
    } catch (e) {
      it.error = String(e.message || e).slice(0, 200);
      continue; // очередь занята — попробуем на следующем круге
    }
    Object.assign(it, { state: 'given', givenAt: now, qid, error: null });
    // повтор: следующее такое же дело
    if (it.repeat) {
      let at = nextAt(it.at, it.repeat);
      while (at <= now) at = nextAt(at, it.repeat);
      o.items.push({ ...it, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at, state: 'plan', givenAt: null, qid: null, late: null, sentAt: null, createdAt: now, reminded: null, remindedAt: null, note: null, error: null, doneAt: null });
    }
    changed = true;
  }
  if (changed) write(o);
}

module.exports = { list, op, tick, parseAt, taskText };
