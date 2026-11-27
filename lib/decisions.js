// Журнал решений: вопросы агентов к владельцу с вариантами, «молчание — согласие» для безопасного,
// решения «сам и уведомить», дайджест. Хранит и меняет только сервер офиса; файл ~/.agent-office/decisions.jsonl — только дописывание.
// Одна строка — одно событие: ask / note / answer / default / cancel / ack. Состояние вычисляется из журнала.
// Молчание НЕ срабатывает на деньгах, проде, публикациях, клиентах, подрядчиках, базах, необратимом, доступах, выборе направления —
// это проверяет сервер по тексту вопроса (agent сам себе уровень не ставит), а не со слов агента.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = process.env.AO_ROOT || path.join(os.homedir(), '.agent-office');
const FILE = path.join(DIR, 'decisions.jsonl');
const SEEN = path.join(DIR, 'owner-seen.json');
const DAY = 24 * 3600 * 1000;
const DEFAULT_HOURS = 8;
const DAY_LIMIT = 10; // решений молчанием в сутки
const ACK_MS = 30 * 60 * 1000;
const ABSENT_MS = DAY; // владельца не было больше суток — молчание выключено

// корни слов, при которых молчание запрещено (с запасом: лишнее срабатывание = просто спросим)
const DANGER = new RegExp(
  [
    'деньг', 'оплат', 'платеж', 'платёж', 'платн', 'подписк', 'тариф', 'бюджет', 'счёт', 'счет ', '₽', 'руб', 'usd', '\\$', 'цен[аыуе]', 'скидк', 'промокод', 'акци',
    '(^|[^а-яёa-z])прод([^а-яёa-z]|$)', 'продакшн', 'production', 'деплой', 'deploy', 'выкат', 'релиз', 'публик', 'опублик', 'запост', 'рассылк', 'отправ', 'письм', 'email', 'e-mail',
    'клиент', 'покупател', 'заказ', 'подрядчик', 'фрилан', 'найм', 'наним', 'внешн',
    'удал', 'сотр', 'стер', 'drop ', 'force', 'reset --hard', 'необратим', 'миграци', 'баз[аыуе] данных', 'рабоч\\w+ баз', 'production db',
    'парол', 'доступ', 'токен', 'ключ', 'secret', 'регистрац', 'аккаунт', 'учётн', 'учетн',
    'возврат', 'refund', 'ozon', 'озон', 'маркетплейс', 'отзыв', 'реклам', 'соцсет', 'telegram', 'телеграм', 'пост[аыуе ]', 'push', 'merge', 'влить', 'влей', '(^|[^a-z])main([^a-z]|$)', 'сервер', 'печат', 'закуп', 'контракт', 'payment', 'price', 'publish', 'delete', 'password', 'customer', 'order',
    'направлен', 'стратеги', 'партн[её]р', 'договор', 'юридич', 'налог',
  ].join('|'),
  'i'
);

const clean = (s, n) => String(s == null ? '' : s).replace(/\r/g, '').trim().slice(0, n);
const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function readAll() {
  try {
    return fs
      .readFileSync(FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}
function append(ev) {
  fs.mkdirSync(DIR, { recursive: true });
  ev.t = ev.t || Date.now();
  fs.appendFileSync(FILE, JSON.stringify(ev) + '\n');
  return ev;
}

// состояние по id
function fold(evs) {
  const m = new Map();
  for (const e of evs) {
    if (e.e === 'ask' || e.e === 'note') m.set(e.id, { ...e, kind: e.e, state: e.e === 'ask' ? 'open' : 'noted', acks: [] });
    const it = m.get(e.id);
    if (!it) continue;
    if (e.e === 'answer') Object.assign(it, { state: 'answered', answer: { n: e.n || null, text: e.text || '', by: e.by, via: e.via || '' }, answeredAt: e.t });
    else if (e.e === 'default') Object.assign(it, { state: 'defaulted', answer: { n: e.n, text: 'принято молчанием', by: 'молчание' }, answeredAt: e.t, deliveredAt: e.t });
    else if (e.e === 'cancel') Object.assign(it, { state: 'cancelled', cancelledAt: e.t, cancelNote: e.note || '', cancelVia: e.via || '' });
    else if (e.e === 'ack') (it.ackedAt = e.t);
  }
  return [...m.values()];
}

// владелец на месте: страница открыта (запросы с ключом). Пишем не чаще раза в минуту.
let seenMem = 0;
function touchOwner() {
  const t = Date.now();
  if (t - seenMem < 60000) return;
  seenMem = t;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(SEEN, JSON.stringify({ at: t }));
  } catch {}
}
function ownerSeen() {
  if (seenMem) return seenMem;
  try {
    return (JSON.parse(fs.readFileSync(SEEN, 'utf8')).at) || 0;
  } catch {
    return 0;
  }
}

const dangerous = (text) => DANGER.test(text);

// карточка обращения клиента (поддержка, Агент): кто, где, суть, чего хочет; варианты — в opts (у варианта может быть reply — черновик ответа клиенту)
function normCard(c) {
  if (!c || typeof c !== 'object') return null;
  const f = { client: clean(c.client, 120), channel: clean(c.channel, 60), ref: clean(c.ref, 80), summary: clean(c.summary, 500), wants: clean(c.wants, 300), context: clean(c.context, 800), urgency: clean(c.urgency, 40) };
  return f.summary || f.wants ? f : null;
}

function normOpts(opts) {
  const out = [];
  for (const o of Array.isArray(opts) ? opts : []) {
    let text = clean(typeof o === 'string' ? o : o && o.text, 300);
    let rec = !!(o && o.rec);
    if (/\(рекомендую\)/i.test(text)) (rec = true), (text = text.replace(/\s*\(рекомендую\)\s*/i, ' ').trim());
    const reply = clean(o && typeof o === 'object' ? o.reply : '', 1500);
    if (text) out.push({ n: out.length + 1, text, rec, ...(reply ? { reply } : {}) });
    if (out.length >= 6) break;
  }
  return out;
}

// m.op: ask | note | answer | cancel | ack | list | search; ctx.owner — запрос от владельца (по ключу офиса)
function op(m, ctx) {
  ctx = ctx || {};
  const all = fold(readAll());
  const byId = (id) => all.find((x) => x.id === id);
  if (m.op === 'ask') {
    const agent = clean(m.agent || m.by, 60);
    const q = clean(m.q || m.question, 1500);
    const opts = normOpts(m.opts || m.options);
    if (!agent || !q) return { ok: false, error: 'нужны agent и q' };
    if (opts.length < 2) return { ok: false, error: 'нужно минимум 2 варианта (opts); рекомендованный пометь «(рекомендую)»' };
    const recs = opts.filter((o) => o.rec);
    const hours = Math.max(1, Math.min(24, Number(m.hours) || DEFAULT_HOURS));
    let silentOk = false;
    let why = '';
    const hay = [q, m.topic, ...opts.map((o) => o.text)].join(' \n ');
    const danger = !!normCard(m.card) || dangerous(hay); // опасная тема: молчание нельзя, голосом отвечать нельзя — только кнопкой
    if (m.silent === true) {
      if (recs.length !== 1) why = 'молчание только при ровно одном варианте «(рекомендую)»';
      else if (danger) why = 'тема из запретных для молчания (деньги/прод/публикации/клиенты/базы/доступы…) — ждём ответа владельца';
      else silentOk = true;
    }
    const card = normCard(m.card);
    const ev = append({ e: 'ask', id: nid(), agent, agentId: clean(m.agentId, 80), q, ...(card ? { card } : {}), opts, silentOk, danger, silentWhy: why, dueAt: silentOk ? Date.now() + hours * 3600 * 1000 : 0, hours });
    return { ok: true, id: ev.id, silent: silentOk, dueAt: ev.dueAt || null, note: silentOk ? `если владелец не ответит за ${hours} ч, будет принят вариант ${recs[0].n}; тебе придёт дело — подтверди ack` : why || 'ждём ответа владельца' };
  }
  if (m.op === 'note') {
    // уровень 2: «сам и уведомить» — решение принято, попадает в дайджест «решено без вас»; владелец может отменить
    const agent = clean(m.agent || m.by, 60);
    const text = clean(m.text, 1200);
    if (!agent || !text) return { ok: false, error: 'нужны agent и text' };
    const ev = append({ e: 'note', id: nid(), agent, agentId: clean(m.agentId, 80), text, why: clean(m.why, 600), with: clean(m.with, 120), undo: clean(m.undo, 400) });
    return { ok: true, id: ev.id };
  }
  if (m.op === 'ack') {
    const it = byId(m.id);
    if (!it) return { ok: false, error: 'нет такого решения' };
    append({ e: 'ack', id: it.id });
    return { ok: true };
  }
  if (m.op === 'answer' || m.op === 'cancel') {
    if (!ctx.owner) return { ok: false, error: 'отвечает на вопросы и отменяет решения только владелец' };
    const it = byId(m.id);
    if (!it) return { ok: false, error: 'нет такого вопроса' };
    if (m.op === 'cancel') {
      append({ e: 'cancel', id: it.id, note: clean(m.note, 300), via: ctx.via || '', ua: clean(ctx.ua, 120) });
      return { ok: true, item: byId(it.id) };
    }
    if (it.kind !== 'ask') return { ok: false, error: 'это не вопрос' };
    if (it.state !== 'open' && it.state !== 'defaulted') return { ok: false, error: 'вопрос уже закрыт' };
    const n = Number(m.n) || null;
    const opt = n && it.opts.find((o) => o.n === n);
    if (n && !opt) return { ok: false, error: 'нет варианта ' + n };
    const text = clean(m.text, 600) || (opt ? opt.text : '');
    if (!text) return { ok: false, error: 'нужен n или text' };
    append({ e: 'answer', id: it.id, n, text, by: 'владелец', via: ctx.via || '', ua: clean(ctx.ua, 120) });
    return { ok: true, item: byId(it.id) };
  }
  if (m.op === 'search') {
    const q = clean(m.q, 100).toLowerCase();
    if (!q) return { ok: false, error: 'нужен q' };
    const hit = all.filter((x) => (x.state === 'answered' || x.state === 'noted' || x.state === 'defaulted') && JSON.stringify([x.q, x.text, x.why, x.answer]).toLowerCase().includes(q));
    return { ok: true, items: hit.slice(-10).map(view) };
  }
  if (m.op === 'list') return { ok: true, ...digest(all) };
  return { ok: false, error: 'неизвестная команда' };
}

const view = (x) => ({ id: x.id, kind: x.kind, agent: x.agent, q: x.q || null, card: x.card || null, opts: x.opts || null, text: x.text || null, why: x.why || null, with: x.with || null, state: x.state, answer: x.answer || null, silentOk: !!x.silentOk, danger: !!x.danger, cancelled: x.state === 'cancelled', dueAt: x.dueAt || null, t: x.t, ackedAt: x.ackedAt || null, deliveredAt: x.deliveredAt || null });

// дайджест: ждёт владельца / решено без владельца (можно отменить) / не доставлено агенту
function digest(all) {
  all = all || fold(readAll());
  const now = Date.now();
  const since = now - 36 * 3600 * 1000;
  return {
    waiting: all.filter((x) => x.kind === 'ask' && x.state === 'open').map(view),
    auto: all.filter((x) => (x.state === 'defaulted' || x.state === 'noted') && (x.deliveredAt || x.t) > since).map(view),
    undelivered: all.filter((x) => x.state === 'defaulted' && !x.ackedAt && now - x.deliveredAt > ACK_MS).map(view),
    answered: all.filter((x) => x.state === 'answered' && x.answeredAt > since).length,
    recent: all.filter((x) => x.state === 'answered' && x.answeredAt > since).slice(-5).map(view),
    ownerSeen: ownerSeen(),
  };
}

// раз в 20 с (из preview.js): подошёл срок молчания → принять рекомендованный вариант и отдать агенту через календарь
function tick(deliver) {
  const all = fold(readAll());
  const now = Date.now();
  const due = all.filter((x) => x.kind === 'ask' && x.state === 'open' && x.silentOk && x.dueAt && x.dueAt <= now);
  if (!due.length) return;
  if (now - ownerSeen() > ABSENT_MS) return; // владельца не было больше суток — вопросы просто ждут
  let used = all.filter((x) => x.state === 'defaulted' && (x.deliveredAt || 0) > now - DAY).length;
  for (const x of due) {
    if (used >= DAY_LIMIT) return; // суточный лимит исчерпан — сверх него вопрос ждёт ответа
    const rec = x.opts.find((o) => o.rec);
    if (!rec) continue;
    const text =
      `Владелец не ответил на вопрос «${x.q.slice(0, 200)}» за ${x.hours} ч, поэтому по правилам «молчание — согласие» принят твой рекомендованный вариант ${rec.n}: «${rec.text}».\n` +
      'Это НЕ слова владельца и не разрешение на деньги, прод, публикации и всё, что видят клиенты. Перед исполнением перепроверь, что ситуация не изменилась; изменилась — задай новый вопрос. Владелец может отменить решение в дайджесте.\n' +
      `Подтверди получение: curl -s -X POST -H 'X-Agent-Office: 1' -H 'Content-Type: application/json' -d '{"op":"ack","id":"${x.id}"}' http://127.0.0.1:48917/decisions`;
    const r = deliver(x.agent, 'Принято молчанием: ' + x.q.slice(0, 80), text);
    if (!r || r.ok === false) continue; // не вышло отдать — попробуем на следующем круге, не засчитываем
    append({ e: 'default', id: x.id, n: rec.n });
    used++;
  }
}

module.exports = { op, tick, digest, touchOwner, ownerSeen, dangerous, DAY_LIMIT };
