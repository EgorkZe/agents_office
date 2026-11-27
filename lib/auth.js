// Вход в офис извне (Tailscale Funnel и т.п.): пароль владельца → сессия в cookie на 30 дней.
// Пароль задаёт владелец сам, только с этого Mac; храним соль и scrypt-хэш, не сам пароль.
// Файл ~/.agent-office/remote-auth.json (права 600): { salt, hash, sessions: { <sha256 токена>: истекает } }.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(os.homedir(), '.agent-office', 'remote-auth.json');
const DAYS = 30;

function read() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}
function write(o) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(o), { mode: 0o600 });
}
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const derive = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');

function hasPassword() {
  const o = read();
  return !!(o.salt && o.hash);
}
// новый пароль — все старые входы сбрасываются
function setPassword(pw) {
  pw = String(pw || '');
  if (pw.length < 8) return { ok: false, error: 'пароль — не короче 8 символов' };
  const salt = crypto.randomBytes(16).toString('hex');
  write({ salt, hash: derive(pw, salt), sessions: {} });
  return { ok: true };
}

// защита от перебора: не больше 5 неверных попыток за 15 минут с одного адреса и 30 — всего
const fails = new Map();
let failsAll = [];
function limited(ip) {
  const now = Date.now(), win = 15 * 60 * 1000;
  failsAll = failsAll.filter((t) => now - t < win);
  const mine = (fails.get(ip) || []).filter((t) => now - t < win);
  fails.set(ip, mine);
  return mine.length >= 5 || failsAll.length >= 30;
}
// пароль верный → токен сессии (в cookie), иначе { ok:false }
function login(pw, ip) {
  if (limited(ip)) return { ok: false, error: 'слишком много попыток — подожди 15 минут' };
  const o = read();
  if (!o.salt || !o.hash) return { ok: false, error: 'пароль ещё не задан — задай его на самом Mac' };
  const got = Buffer.from(derive(pw, o.salt), 'hex'), want = Buffer.from(o.hash, 'hex');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    fails.get(ip).push(Date.now());
    failsAll.push(Date.now());
    return { ok: false, error: 'неверный пароль' };
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  o.sessions = Object.fromEntries(Object.entries(o.sessions || {}).filter(([, exp]) => exp > now));
  o.sessions[sha(token)] = now + DAYS * 86400 * 1000;
  write(o);
  return { ok: true, token, maxAge: DAYS * 86400 };
}
function valid(token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false;
  const exp = (read().sessions || {})[sha(token)];
  return !!exp && exp > Date.now();
}
function cookieOf(req) {
  const m = /(?:^|;\s*)ao_s=([0-9a-f]{64})/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}

const LOGIN_PAGE = (err) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#1c1e2c"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Офис"><link rel="icon" type="image/png" sizes="512x512" href="/icons/icon-512.png"><link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png"><link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="apple-touch-icon-precomposed" href="/apple-touch-icon-precomposed.png"><meta property="og:image" content="/icons/icon-512.png"><meta property="og:title" content="Офис агентов"><link rel="manifest" href="/manifest.webmanifest"><meta name="application-name" content="Офис"><meta name="description" content="Офис ИИ-агентов"><title>Офис агентов — вход</title>${require('./splash').TAGS}
<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#1c1e2c;color:#e6e8ef;font-family:system-ui,sans-serif}
form{display:flex;flex-direction:column;gap:12px;width:min(320px,calc(100% - 32px))}h1{font-size:20px;margin:0 0 4px}
input,button{font:inherit;font-size:16px;padding:12px 14px;border-radius:10px;border:1px solid #ffffff30;background:#10121b;color:inherit}
button{background:#3a6fd8;border:0;color:#fff;font-weight:600;cursor:pointer}.e{color:#ff8a7a;font-size:14px}</style></head>
<body><form method="post" action="/login"><h1>🏢 Офис агентов</h1>${err ? `<div class="e">${err}</div>` : ''}
<input type="password" name="pw" placeholder="Пароль" autocomplete="current-password" autofocus required>
<button type="submit">Войти</button></form></body></html>`;

module.exports = { hasPassword, setPassword, login, valid, cookieOf, LOGIN_PAGE };
