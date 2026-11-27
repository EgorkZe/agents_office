// Пуш-уведомления на телефон (Web Push). iOS: только для офиса, добавленного на домашний экран (iOS 16.4+), и только по https
// (ссылка Tailscale). Без сторонних пакетов: шифрование тела — RFC 8291 (aes128gcm), подпись — VAPID (RFC 8292, ES256).
// Файлы: ~/.agent-office/vapid.json (ключи офиса, создаются сами), ~/.agent-office/push.json (подписки устройств и что им слать).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(os.homedir(), '.agent-office');
const KEYS = path.join(DIR, 'vapid.json');
const SUBS = path.join(DIR, 'push.json');
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
// что слать по умолчанию: всё, где нужен владелец — ждёт разрешения, ответ с вопросом к нему, сбой календаря
const PREFS = { waiting: true, done: true, calendar: true };

function writeSecret(file, obj) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 1), { mode: 0o600 });
}
// ключи VAPID офиса: создаются один раз
function keys() {
  try {
    const k = JSON.parse(fs.readFileSync(KEYS, 'utf8'));
    if (k.publicKey && k.privateJwk) return k;
  } catch {}
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const k = { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), privateJwk: jwk };
  writeSecret(KEYS, k);
  return k;
}
function readSubs() {
  try {
    const o = JSON.parse(fs.readFileSync(SUBS, 'utf8'));
    if (o && Array.isArray(o.subs)) return o;
  } catch {}
  return { subs: [] };
}
const saveSubs = (o) => writeSecret(SUBS, o);

// подписка устройства: { endpoint, keys: { p256dh, auth } }; origin — адрес офиса (для VAPID sub); name — что за устройство
function subscribe(sub, prefs, origin, name) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('плохая подписка');
  const o = readSubs();
  o.subs = o.subs.filter((s) => s.endpoint !== sub.endpoint);
  o.subs.push({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, prefs: { ...PREFS, ...clean(prefs) }, origin: String(origin || '').slice(0, 200), name: String(name || '').slice(0, 80), at: Date.now() });
  saveSubs(o);
  return o.subs.length;
}
function clean(p) {
  const out = {};
  for (const k of Object.keys(PREFS)) if (p && typeof p[k] === 'boolean') out[k] = p[k];
  return out;
}
function unsubscribe(endpoint) {
  const o = readSubs();
  const n = o.subs.length;
  o.subs = o.subs.filter((s) => s.endpoint !== endpoint);
  saveSubs(o);
  return n - o.subs.length;
}
function setPrefs(endpoint, prefs) {
  const o = readSubs();
  const s = o.subs.find((x) => x.endpoint === endpoint);
  if (!s) return false;
  s.prefs = { ...PREFS, ...s.prefs, ...clean(prefs) };
  saveSubs(o);
  return true;
}
function find(endpoint) {
  const s = readSubs().subs.find((x) => x.endpoint === endpoint);
  return s ? { prefs: s.prefs, name: s.name } : null;
}

// RFC 8291: тело уведомления шифруется ключами устройства
function encrypt(payload, p256dh, authSecret) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const prkKey = hmac(auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])])).subarray(0, 32);
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}
// RFC 8292: подпись офиса для сервиса пушей (Apple, Google, Mozilla)
function vapidHeader(endpoint, sub) {
  const k = keys();
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
  const key = crypto.createPrivateKey({ key: k.privateJwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${k.publicKey}`;
}

// msg: { title, body, url, tag, kind: 'waiting'|'done'|'calendar'|'test' }; cb({ sent, failed, removed })
async function send(msg, onlyEndpoint) {
  const o = readSubs();
  const list = o.subs.filter((s) => (onlyEndpoint ? s.endpoint === onlyEndpoint : msg.kind === 'test' || (s.prefs || PREFS)[msg.kind]));
  const payload = JSON.stringify({ title: String(msg.title || 'Офис').slice(0, 120), body: String(msg.body || '').slice(0, 400), url: msg.url || '/', tag: msg.tag || undefined, badge: typeof msg.badge === 'number' ? msg.badge : undefined });
  let sent = 0, failed = 0;
  const dead = [];
  await Promise.all(
    list.map(async (s) => {
      try {
        const r = await fetch(s.endpoint, {
          method: 'POST',
          headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: msg.kind === 'waiting' ? 'high' : 'normal', Authorization: vapidHeader(s.endpoint, s.origin && /^https:\/\//.test(s.origin) ? s.origin : 'mailto:agent-office@localhost') },
          body: encrypt(payload, s.keys.p256dh, s.keys.auth),
        });
        if (r.status === 404 || r.status === 410) dead.push(s.endpoint); // устройство отписалось — забываем
        else if (r.ok) sent++;
        else (failed++), (s.lastError = r.status + ' ' + (await r.text().catch(() => '')).slice(0, 200));
      } catch (e) {
        failed++;
        s.lastError = String(e.message || e).slice(0, 200);
      }
    })
  );
  if (dead.length || failed) {
    o.subs = o.subs.filter((s) => !dead.includes(s.endpoint));
    saveSubs(o);
  }
  return { sent, failed, removed: dead.length };
}

// Слежка: кто начал ждать ответа, кто закончил; дела календаря, где нужен владелец. Вызывается раз в 5 с с текущим списком агентов.
const prev = new Map();
let primed = false;
const calSeen = new Set();
const awaitSent = new Map(); // id дела → когда последний раз просили отметку
const prevNeed = new Map();
function watch(agents, people, calItems) {
  if (!readSubs().subs.length) return (primed = false), prev.clear();
  const nick = (a) => (people[a.id] && people[a.id].name) || a.name || 'агент';
  const out = [];
  for (const a of agents) {
    const was = prev.get(a.id);
    prev.set(a.id, a.status);
    const wasNeed = prevNeed.get(a.id);
    prevNeed.set(a.id, !!a.needsYou);
    // ответ держали, пока агент ждал коллег, — теперь он итоговый: пуш, как будто только что закончил
    const released = primed && was === 'idle' && a.status === 'idle' && wasNeed === false && a.needsYou && a.kind === 'bg' && !a.quiet;
    if (released) {
      const reply = String(a.reply.text).replace(/^\s*\[нужен ты\]\s*/i, '').replace(/\s+/g, ' ').slice(-180);
      out.push({ kind: 'done', title: '🙋 ' + nick(a) + ': нужен ты', body: reply, url: '/?open=' + encodeURIComponent(a.id), tag: 'done-' + a.id });
      continue;
    }
    if (!primed || !was || was === a.status) continue;
    if (a.status === 'waiting') {
      const ask = a.pending || {};
      const what = ask.kind === 'question' ? (ask.items && ask.items[0] && ask.items[0].question) || 'задаёт вопрос' : ask.tool ? 'просит разрешение: ' + ask.tool + (ask.detail ? ' — ' + ask.detail : '') : 'ждёт твоего ответа';
      out.push({ kind: 'waiting', title: '✋ ' + nick(a) + ' ждёт тебя', body: String(what).slice(0, 200), url: '/?open=' + encodeURIComponent(a.id), tag: 'wait-' + a.id });
    } else if (a.status === 'idle' && was === 'busy' && a.kind === 'bg' && !a.quiet && a.needsYou) {
      // только ответы, где нужен владелец («[нужен ты]» или вопрос к нему в конце); отчёты «сделал» на телефон не идут
      const reply = String(a.reply.text).replace(/^\s*\[нужен ты\]\s*/i, '').replace(/\s+/g, ' ').slice(-180);
      out.push({ kind: 'done', title: '🙋 ' + nick(a) + ': нужен ты', body: reply, url: '/?open=' + encodeURIComponent(a.id), tag: 'done-' + a.id });
    }
  }
  // календарь: пропущено, не вышло, публикация с подтверждением отдана агенту
  for (const i of calItems || []) {
    // напоминание сделано агентом, владелец не отметил — повторяем раз в 3 часа
    if (i.state === 'await_owner') {
      if (primed && Date.now() - (awaitSent.get(i.id) || 0) > 3 * 3600 * 1000) {
        awaitSent.set(i.id, Date.now());
        out.push({ kind: 'calendar', title: '🔔 Напоминание ждёт отметки', body: (i.agentName || '') + ': ' + i.title + ' — напомнил или нет?', url: '/?cal=' + i.id, tag: 'cal-' + i.id });
      }
      continue;
    }
    const key = i.id + ':' + i.state;
    if (calSeen.has(key)) continue;
    calSeen.add(key);
    if (!primed) continue;
    if (i.state === 'missed') out.push({ kind: 'calendar', title: '⚠ Пропущено: ' + i.title, body: (i.agentName || '') + ' — Mac спал, дело ждёт твоего решения', url: '/?cal=' + i.id, tag: 'cal-' + i.id });
    else if (i.state === 'fail') out.push({ kind: 'calendar', title: '✗ Не вышло: ' + i.title, body: (i.agentName || '') + (i.error ? ' — ' + i.error : ''), url: '/?cal=' + i.id, tag: 'cal-' + i.id });
    // «дело отдано агенту» не шлём: когда он подготовит и спросит «публикую?», придёт пуш «нужен ты»
  }
  primed = true;
  const badge = agents.filter((a) => a.status === 'waiting').length;
  for (const m of out) send({ ...m, badge }).catch(() => {});
  return out.length;
}

module.exports = { keys, subscribe, unsubscribe, setPrefs, find, send, watch, encrypt, PREFS };
