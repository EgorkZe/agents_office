#!/usr/bin/env node
// Офис в браузере, без VS Code: node preview.js [порт] → http://127.0.0.1:48917
// Данные живые (те же сессии и группы), файлы media/ и lib/ читаются при каждом
// запросе — правка видна после обновления страницы, перезагружать VS Code не нужно.
// Чего здесь нет: «спящих» вкладок (их список знает только VS Code) и клика по человечку.
const http = require('http');
const fs = require('fs');
const path = require('path');

// node preview.js [порт] [папка] [--lan] — с --lan офис открывается и с телефона в домашней сети (по ключу)
const POS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const LAN = process.argv.includes('--lan');
const PORT = Number(POS[0]) || 48917;
const ROOT = POS[1] || path.dirname(__dirname);
function lanAddress() {
  for (const list of Object.values(require('os').networkInterfaces()))
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) return n.address;
  return null;
}
const libTimes = new Map();
const lib = (name) => {
  const file = require.resolve('./lib/' + name);
  {
    // сбрасываем модуль только когда файл изменился, иначе теряются его кеши
    const m = fs.statSync(file).mtimeMs;
    if (libTimes.get(file) !== m) delete require.cache[file];
    libTimes.set(file, m);
  }
  return require(file);
};

let groupOf = new Map();
const loadGroups = () => lib('groups').readGroups(null, ROOT, (m) => (groupOf = m));
loadGroups();
setInterval(loadGroups, 5000);

const PAGE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#1c1e2c"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Офис"><link rel="icon" type="image/png" sizes="512x512" href="/icons/icon-512.png"><link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png"><link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="apple-touch-icon-precomposed" href="/apple-touch-icon-precomposed.png"><meta property="og:image" content="/icons/icon-512.png"><meta property="og:title" content="Офис агентов"><link rel="manifest" href="/manifest.webmanifest"><meta name="application-name" content="Офис"><meta name="description" content="Офис ИИ-агентов"><title>Офис агентов</title>
<link rel="stylesheet" href="office.css">__SPLASH__</head><body>__BOOT__
<div id="stats"></div><div id="wrap"><canvas id="cv"></canvas><div id="tip"></div></div>
<script>
// вне VS Code вкладку агента открывает ссылка vscode:// — её обрабатывает расширение Claude Code
const AO_TOKEN = '__TOKEN__';
// с телефона ключ доступа идёт с каждым запросом
const AO_KEY = new URLSearchParams(location.search).get('key') || '';
if (AO_KEY) {
  const f0 = window.fetch.bind(window);
  window.fetch = (u, o = {}) => f0(u, { ...o, headers: { ...(o.headers || {}), 'X-Agent-Office-Key': AO_KEY } });
}
window.acquireVsCodeApi = () => ({
  postMessage(m) {
    if (m.type === 'upload') {
      const bin = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0));
      fetch('upload?name=' + encodeURIComponent(m.name), { method: 'POST', headers: { 'X-Agent-Office': '1' }, body: bin })
        .then((r) => r.json())
        .then((j) => window.postMessage({ type: 'uploaded', reqId: m.reqId, ...j }, '*'))
        .catch((e) => window.postMessage({ type: 'uploaded', reqId: m.reqId, error: String(e) }, '*'));
      return;
    }
    const post = (path, body, back) =>
      fetch(path, { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then((r) => r.json())
        .then((j) => window.postMessage({ ...back, ...j }, '*'))
        .catch((e) => window.postMessage({ ...back, ok: false, error: String(e) }, '*'));
    const get = (path, back) =>
      fetch(path)
        .then((r) => r.json())
        .then((j) => window.postMessage({ ...back, data: j }, '*'))
        .catch(() => {});
    if (m.type === 'chat') return get('chat?id=' + encodeURIComponent(m.id), { type: 'chat', id: m.id });
    if (m.type === 'files') return get('files?id=' + encodeURIComponent(m.id), { type: 'files', id: m.id });
    if (m.type === 'history') return get('history', { type: 'history' });
    if (m.type === 'newspaper') return m.make ? post('newspaper', {}, { type: 'newspaper' }) : get('newspaper', { type: 'newspaper' });
    if (m.type === 'hire') return post('hire', m.data, { type: 'hired' });
    if (m.type === 'departments') return get('departments', { type: 'departments' });
    if (m.type === 'fire') return post('fire', { id: m.id }, { type: 'fired', id: m.id });
    if (m.type === 'lan') return get('lan', { type: 'lan' });
    if (m.type === 'hr') return post('hr', m, { type: 'hr', reqId: m.reqId, op: m.op });
    if (m.type === 'handoff') return get('handoff' + (m.file ? '?file=' + encodeURIComponent(m.file) : ''), { type: 'handoff', file: m.file });
    if (m.type === 'weather') return get('weather', { type: 'weather' });
    if (m.type === 'talks') return m.op ? post('talks', m, { type: 'talks', op: m.op }) : get('talks', { type: 'talks' });
    if (m.type === 'queue') return m.op ? post('queue', m, { type: 'queue' }) : get('queue', { type: 'queue' });
    // сжатие памяти: открыть вкладку агента с набранной командой /compact — Enter жмёт владелец
    if (m.type === 'compact' && !window.AO_EXT_OK) {
      navigator.clipboard.writeText('/compact').catch(() => {});
      location.href = 'vscode://anthropic.claude-code/open?session=' + encodeURIComponent(m.id) + '&prompt=' + encodeURIComponent('/compact');
      return;
    }
    if (m.type === 'compact') m = { type: 'prompt', id: m.id, text: '/compact' };
    if (m.type === 'saveOffice') {
      fetch('office', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(m.office) })
        .then((r) => r.json())
        .then((j) => !j.error && window.postMessage({ type: 'office', data: j }, '*'))
        .catch(() => {});
      return;
    }
    if (m.type === 'savePerson') {
      fetch('people', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, custom: m.custom }) })
        .then((r) => r.json())
        .then((j) => !j.error && window.postMessage({ type: 'people', data: j }, '*'))
        .catch(() => {});
      return;
    }
    if (m.type === 'attach') {
      fetch('attach', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id }) })
        .then((r) => r.json())
        .then((j) => window.postMessage({ type: 'attached', id: m.id, ...j }, '*'))
        .catch((e) => window.postMessage({ type: 'attached', id: m.id, ok: false, error: String(e) }, '*'));
      return;
    }
    if (m.type === 'stop') {
      fetch('stop', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, mode: m.mode }) })
        .then((r) => r.json())
        .then((j) => window.postMessage({ type: 'stopped', id: m.id, mode: m.mode, ...j }, '*'))
        .catch((e) => window.postMessage({ type: 'stopped', id: m.id, mode: m.mode, ok: false, error: String(e) }, '*'));
      return;
    }
    if (m.type === 'relay') {
      fetch('relay', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, text: m.text }) })
        .then((r) => r.json())
        .then((j) => window.postMessage({ type: 'relayed', reqId: m.reqId, id: m.id, ...j }, '*'))
        .catch((e) => window.postMessage({ type: 'relayed', reqId: m.reqId, id: m.id, ok: false, error: String(e) }, '*'));
      return;
    }
    if ((m.type !== 'open' && m.type !== 'prompt') || String(m.id).startsWith('tab:')) return;
    // в уже открытую вкладку Claude Code текст из ссылки не вставляет — кладём его в буфер, вставишь Cmd+V
    const go = () => (location.href = 'vscode://anthropic.claude-code/open?session=' + encodeURIComponent(m.id));
    // свежее расширение (есть ключ) само вставит текст в открытую вкладку
    // своё расширение — только если в окне VS Code уже работает версия, которая это умеет (0.10+)
    if (AO_TOKEN && window.AO_EXT_OK) {
      const q = 'session=' + encodeURIComponent(m.id) + '&token=' + AO_TOKEN + (m.text ? '&text=' + encodeURIComponent(m.text) : '');
      if (m.text) navigator.clipboard.writeText(m.text).catch(() => {});
      location.href = 'vscode://agent-office.agent-office/' + (m.text ? 'send' : 'open') + '?' + q;
      if (m.text) window.postMessage({ type: 'sent', id: m.id, how: 'routed' }, '*');
      return;
    }
    if (!m.text) return go();
    navigator.clipboard.writeText(m.text).then(
      () => (window.postMessage({ type: 'sent', id: m.id, how: 'copied' }, '*'), go()),
      () => window.postMessage({ type: 'sent', id: m.id, how: 'failed' }, '*')
    );
  },
});
async function pull() {
  try {
    const text = await (await fetch('agents')).text();
    if (text === window.lastText) return;
    window.lastText = text;
    window.postMessage({ type: 'agents', agents: demo(JSON.parse(text)), now: Date.now() }, '*');
  } catch {}
}
// ?demo — подмешать встречу, субагентов и ожидание, чтобы посмотреть всё сразу
function demo(list) {
  if (!/demo/.test(location.search) || list.length < 4) return list;
  const [a, b, c, d] = list;
  a.status = b.status = 'busy';
  a.meet = { with: [b.name], note: 'Демо: как выкатить вместе' };
  b.meet = { with: [a.name], note: 'Демо: как выкатить вместе' };
  c.status = 'busy'; c.tool = c.tool || 'Bash';
  c.subs = [{ id: '1', desc: 'Исследовать кодовую базу' }, { id: '2', desc: 'Проверить тесты' }, { id: '3', desc: 'Собрать отчёт' }];
  c.tool = 'codex'; c.mcp = 'codex'; c.guests = ['codex', 'kimi'];
  if (list[4]) { list[4].status = 'busy'; list[4].tool = list[4].mcp = 'tracker'; }
  if (list[5]) { list[5].status = 'busy'; list[5].tool = list[5].mcp = 'claude-in-chrome'; }
  if (list[6]) { list[6].status = 'idle'; list[6].asleep = true; }
  if (list[7]) { list[7].status = 'idle'; list[7].since = Date.now() - 60000; }
  d.status = 'waiting'; d.waitingFor = 'permission prompt';
  return list;
}
setInterval(pull, 1500); setTimeout(pull, 100);
async function pullVersion() {
  try {
    const v = await (await fetch('version')).json();
    const n = String(v.running || '0').split('.').map(Number);
    window.AO_EXT_OK = n[0] > 0 || n[1] >= 10;
    window.postMessage({ type: 'version', ...v }, '*');
  } catch {}
}
setInterval(pullVersion, 5000); setTimeout(pullVersion, 300);
async function pullPeople() {
  try {
    window.postMessage({ type: 'people', data: await (await fetch('people')).json() }, '*');
  } catch {}
}
setInterval(pullPeople, 5000); setTimeout(pullPeople, 150);
async function pullOffice() {
  try {
    window.postMessage({ type: 'office', data: await (await fetch('office')).json() }, '*');
  } catch {}
}
setInterval(pullOffice, 5000); setTimeout(pullOffice, 100);
async function pullLimits() {
  try {
    const d = await (await fetch('limits')).json();
    if (d) window.postMessage({ type: 'limits', data: d }, '*');
  } catch {}
}
setInterval(pullLimits, 60000); setTimeout(pullLimits, 400);
</script><script src="office.js"></script></body></html>`;

http
  .createServer((req, res) => {
    // только свои: другой сайт не должен читать журналы агентов или писать файлы (в т.ч. через DNS rebinding)
    // «свой» — только запрос с самого Mac: адрес 127.0.0.1/localhost и не пришедший через прокси (Tailscale Funnel/Serve и т.п.)
    const proxied = !!(req.headers['x-forwarded-for'] || req.headers['tailscale-funnel-request'] || req.headers['x-forwarded-host']);
    const local = !proxied && (req.headers.host === '127.0.0.1:' + PORT || req.headers.host === 'localhost:' + PORT);
    const key = new URL(req.url, 'http://x').searchParams.get('key') || req.headers['x-agent-office-key'] || '';
    const token = lib('token').readToken() || lib('token').ensureToken();
    const keyOk = key.length === token.length && require('crypto').timingSafeEqual(Buffer.from(key), Buffer.from(token));
    const url = req.url.split('?')[0];
    // иконки и manifest — без входа: их запрашивает телефон при «На экран Домой» и для значка вкладки (секретов нет)
    // iPhone ищет иконку и по стандартным адресам в корне сайта
    const ROOT_ICONS = { '/favicon.ico': 'icons/favicon-32.png', '/apple-touch-icon.png': 'icons/apple-touch-icon.png', '/apple-touch-icon-precomposed.png': 'icons/apple-touch-icon.png', '/apple-touch-icon-180x180.png': 'icons/apple-touch-icon.png' };
    if (req.method === 'GET' && (/^\/icons\/[a-z0-9-]+\.png$/.test(url) || url === '/manifest.webmanifest' || ROOT_ICONS[url])) {
      const f = ROOT_ICONS[url] || url.slice(1);
      try {
        const buf = fs.readFileSync(path.join(__dirname, 'media', f));
        return res.writeHead(200, { 'Content-Type': f.endsWith('.png') ? 'image/png' : 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }).end(buf);
      } catch {
        return res.writeHead(404).end();
      }
    }
    // service worker пушей — без входа (секретов нет; телефон регистрирует его со своей страницы)
    if (req.method === 'GET' && url === '/sw.js') {
      return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }).end(fs.readFileSync(path.join(__dirname, 'media', 'sw.js')));
    }
    // вход извне по паролю (cookie на 30 дней); ключ в ссылке — для домашней сети (--lan)
    const auth = lib('auth');
    const sessOk = !local && auth.valid(auth.cookieOf(req));
    if (!local && !(LAN && keyOk) && !sessOk) {
      const html = (code, body, extra) => res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(extra || {}) }).end(body);
      if (url === '/login' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
        req.on('end', () => {
          const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
          const r = auth.login(new URLSearchParams(body).get('pw') || '', ip);
          if (!r.ok) return html(401, auth.LOGIN_PAGE(r.error));
          res.writeHead(303, { Location: '/', 'Set-Cookie': `ao_s=${r.token}; Path=/; Max-Age=${r.maxAge}; HttpOnly; Secure; SameSite=Strict`, 'Cache-Control': 'no-store' }).end();
        });
        return;
      }
      if (url === '/' && req.method === 'GET') return html(200, auth.LOGIN_PAGE(auth.hasPassword() ? '' : 'Вход извне ещё не настроен: задай пароль на самом Mac.'));
      return res.writeHead(403).end();
    }
    // задать пароль входа извне — только с самого Mac
    if (url === '/setpass' && req.method === 'POST') {
      if (!local || req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        let m = {};
        try {
          m = JSON.parse(body);
        } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(auth.setPassword(m.pw)));
      });
      return;
    }
    // открыть фонового агента в Терминале этого Mac: { id } -> claude attach <jobId>. Только с самого Mac, не по сети.
    if (url === '/attach' && req.method === 'POST') {
      const ra = req.socket.remoteAddress || '';
      if (req.headers['x-agent-office'] !== '1' || !local || !/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ra)) return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => (res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }), res.end(JSON.stringify(o)));
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (!a || a.kind !== 'bg' || !/^[A-Za-z0-9-]{4,64}$/.test(String(a.jobId || ''))) return reply({ ok: false, error: 'это не фоновый агент или он не запущен' });
        // Без AppleScript: macOS не даёт фоновому серверу слать Apple Events в Терминал (нужно ручное разрешение в настройках).
        // Вместо этого кладём файл .command и открываем его через `open -a Terminal` — разрешений не требуется.
        try {
          const dir = path.join(require('os').homedir(), '.agent-office', 'attach');
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, a.jobId + '.command');
          fs.writeFileSync(file, '#!/bin/zsh -l\nexec ' + JSON.stringify(require('./lib/director').claudeBinPath()) + ' attach ' + a.jobId + '\n', { mode: 0o755 });
          require('child_process').execFile('open', ['-a', 'Terminal', file], { timeout: 15000 }, (err) => reply(err ? { ok: false, error: String(err.message || err).slice(0, 200) } : { ok: true }));
        } catch (e) {
          reply({ ok: false, error: String(e.message || e).slice(0, 200) });
        }
      });
      return;
    }
    // перевести фонового агента в обычную сессию в Терминале: { id } -> остановить фоновое задание, claude --resume в его папке.
    // Нужно, когда фоновой сессии что-то запрещено (например, пуш в main/master): в обычной это подтверждается в окне разрешений.
    if (url === '/interactive' && req.method === 'POST') {
      const ra = req.socket.remoteAddress || '';
      if (req.headers['x-agent-office'] !== '1' || !local || !/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ra)) return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => (res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }), res.end(JSON.stringify(o)));
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (!a || a.kind !== 'bg' || !/^[A-Za-z0-9-]{4,64}$/.test(String(a.jobId || ''))) return reply({ ok: false, error: 'это не фоновый агент или он не запущен' });
        if (a.status === 'busy' && !m.force) return reply({ ok: false, busy: true, error: 'агент сейчас работает — дождись, пока закончит' });
        if (!/^[0-9a-f-]{36}$/.test(String(a.id)) || !a.cwd || !fs.existsSync(a.cwd)) return reply({ ok: false, error: 'нет id сессии или папки агента' });
        const cp = require('child_process');
        const bin = require('./lib/director').claudeBinPath();
        const person = (lib('people').readPeople() || {})[a.id] || {};
        const nm = String(person.name || a.name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 40);
        const model = { sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', haiku: 'claude-haiku-5-5' }[person.model] || '';
        const sh = (x) => "'" + String(x).replace(/'/g, "'\\''") + "'";
        cp.execFile(bin, ['stop', a.jobId], { timeout: 30000 }, () => {
          cp.execFile(bin, ['rm', a.jobId], { timeout: 30000 }, () => {
            try {
              const dir = path.join(require('os').homedir(), '.agent-office', 'attach');
              fs.mkdirSync(dir, { recursive: true });
              const file = path.join(dir, 'i-' + a.id + '.command');
              fs.writeFileSync(file, '#!/bin/zsh -l\ncd ' + sh(a.cwd) + '\nexec ' + sh(bin) + ' --resume ' + a.id + (nm ? ' --name ' + sh(nm) : '') + (model ? ' --model ' + model : '') + '\n', { mode: 0o755 });
              cp.execFile('open', ['-a', 'Terminal', file], { timeout: 15000 }, (err) => reply(err ? { ok: false, error: String(err.message || err).slice(0, 200) } : { ok: true }));
            } catch (e) {
              reply({ ok: false, error: String(e.message || e).slice(0, 200) });
            }
          });
        });
      });
      return;
    }
    // вернуть агента из обычной сессии (открытой кнопкой «В обычную сессию») обратно в фон: { id } -> закрыть сессию в Терминале, разбудить claude --bg --resume
    if (url === '/background' && req.method === 'POST') {
      const ra = req.socket.remoteAddress || '';
      if (req.headers['x-agent-office'] !== '1' || !local || !/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ra)) return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => (res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }), res.end(JSON.stringify(o)));
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        if (!/^[0-9a-f-]{36}$/.test(String(m.id))) return reply({ ok: false, error: 'плохой id' });
        const file = path.join(require('os').homedir(), '.agent-office', 'attach', 'i-' + m.id + '.command');
        // только сессии, которые открыл сам офис кнопкой «В обычную сессию»: чужие терминалы и вкладки VS Code не трогаем
        if (!fs.existsSync(file)) return reply({ ok: false, error: 'эта сессия открыта не из офиса — закрой её сам' });
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        const alive = (pid) => {
          try {
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        };
        const wake = () =>
          lib('wake').wakeOne(m.id, (r) => {
            if (r && r.ok) try { fs.unlinkSync(file); } catch {}
            reply(r && r.ok ? { ok: true } : { ok: false, error: (r && r.error) || 'не удалось разбудить' });
          });
        if (!a || a.kind === 'bg' || !a.pid) return wake(); // сессии в Терминале уже нет — просто поднять в фоне
        if (a.status === 'busy' && !m.force) return reply({ ok: false, busy: true, error: 'агент сейчас работает — дождись, пока закончит' });
        try {
          process.kill(a.pid, 'SIGTERM');
        } catch {}
        let k = 0;
        const t = setInterval(() => {
          if (alive(a.pid) && ++k < 30) return;
          clearInterval(t);
          if (alive(a.pid)) return reply({ ok: false, error: 'сессия в Терминале не закрылась — закрой её сам и нажми ещё раз' });
          setTimeout(wake, 1500);
        }, 500);
      });
      return;
    }
    // ответ в окне подтверждения/вопроса агента: { id, key: '1'..'9' | 'esc' } — как нажатие клавиши в его терминале
    if (url === '/answer' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
        let m = {};
        try {
          m = JSON.parse(body);
        } catch {}
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (!a || a.kind !== 'bg') return reply({ ok: false, error: 'отвечать из офиса можно только фоновому агенту' });
        lib('inject').answer({ jobId: a.jobId, status: a.status, key: m.key }, reply);
      });
      return;
    }
    // варианты ответа из окна подтверждения агента (с его экрана)
    if (url === '/promptopts' && req.method === 'GET') {
      const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
      const a = lib('sessions').scan([], ROOT).find((x) => x.id === id);
      const reply = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(o));
      if (!a || a.kind !== 'bg' || a.status !== 'waiting') return reply({ ok: false, options: [] });
      return lib('inject').promptOptions(a.jobId, reply);
    }
    // остановить агента: { id, mode: 'soft' | 'hard' }
    if (url === '/stop' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 2000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(o));
        };
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (a && a.runtime) return reply({ ok: lib('outsource').stop(a.id, 'остановлен владельцем') });
        if (!a || !a.pid) return reply({ ok: false, error: 'агент сейчас не запущен' });
        if (m.mode === 'hard') return lib('stopper').hardStop(a.pid, reply);
        lib('director').relay({ to: a.peer, sock: a.sock, cwd: a.cwd, text: lib('stopper').STOP_TEXT }, reply);
      });
      return;
    }
    // задача агенту через Директора: { id, text } -> { ok, error, exact }
    if (url === '/relay' && req.method === 'POST') {
      if (keyOk || (local && req.headers['sec-fetch-site'] === 'same-origin')) try { lib('decisions').touchOwner(); } catch {}
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 200000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(o));
        };
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (!a) return reply({ ok: false, error: 'агент сейчас не запущен — открой его вкладку' });
        if (a.runtime) return lib('outsource').submit(a.id, m.text, { from: 'владелец' }, reply);
        lib('director').relay({ to: a.peer, sock: a.sock, cwd: a.cwd, text: m.text, jobId: a.kind === 'bg' ? a.jobId : null, status: a.status }, reply);
      });
      return;
    }
    if (['/newspaper', '/hire', '/fire', '/daily'].includes(url) && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 50000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(o));
        };
        let m = {};
        try {
          m = JSON.parse(body || '{}');
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        // «Дейли»: состав — схема офиса (работающие и спящие), отчёт собирает модель по журналам
        if (url === '/daily') {
          const people = lib('people').readPeople();
          const live = new Map(lib('sessions').scan([], ROOT).map((a) => [a.id, a]));
          let lay = {};
          try {
            lay = JSON.parse(fs.readFileSync(path.join(require('os').homedir(), '.agent-office', 'office.json'), 'utf8')).layout || {};
          } catch {}
          const members = [];
          for (const d of lay.depts || [])
            for (const st of d.seats || []) {
              const p = people[st.id] || {}, a = live.get(st.id);
              if (!p.name || p.fired || p.archived) continue;
              members.push({ id: st.id, nick: p.name, role: (a && a.name) || lib('names').roleOf(st.id, people) || '', dept: d.name, status: a ? a.status : 'idle', asleep: !a });
            }
          return lib('daily').makeDaily(members, lib('calendar').list().items || [], require('./lib/director').claudeBinPath(), reply);
        }
        if (url === '/newspaper') {
          const people = lib('people').readPeople();
          const list = lib('sessions').scan([], ROOT).map((a) => ({ name: a.name, nick: (people[a.id] || {}).name, thanks: (people[a.id] || {}).thanks, digest: lib('stats').digest(a.id) }));
          return lib('newspaper').makePaper(list, require('./lib/director').claudeBinPath(), reply);
        }
        // найм (и стажёры): отдел, имя, внешность и срок — в настройки офиса, когда агент появится в реестре
        if (url === '/hire' && (m.runtime === 'codex' || m.runtime === 'kimi')) {
          if (!lib('outsource').enabled()) return reply({ ok: false, error: 'аутсорсеры выключены (outsourcers.json)' });
          const h = lib('outsource').hire({ name: m.nick || m.name, dept: m.dept, runtime: m.runtime });
          if (!h.ok || !String(m.task || '').trim()) return reply(h);
          return lib('outsource').submit(h.id, m.task, { from: 'владелец' }, (r) => reply({ ...h, ok: r.ok, error: r.error }));
        }
        if (url === '/hire') return lib('hr').hire(m, () => lib('sessions').scan([], ROOT), reply);
        const a = lib('sessions').scan([], ROOT).find((x) => x.id === m.id);
        if (!a || a.kind !== 'bg' || !a.jobId) return reply({ ok: false, error: 'уволить можно только фонового агента, нанятого из офиса' });
        lib('hire').fire(a.jobId, reply);
      });
      return;
    }
    // оформление офиса
    if (url === '/office' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 20000 ? (body += c) : null));
      req.on('end', () => {
        let out;
        try {
          out = lib('office').saveOffice(JSON.parse(body));
        } catch (e) {
          out = { error: String((e && e.message) || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    // имена и внешность сотрудников
    // отдел кадров: уволить / отдел целиком / вернуть / перевести / продлить стажёра
    if (url === '/hr' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 4000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ ...o, people: lib('people').readPeople() }));
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return reply({ ok: false, error: 'плохой запрос' });
        }
        try {
          lib('hr').act(m, lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, lib('people').readPeople()), reply);
        } catch (e) {
          reply({ ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    // разговоры на кухне: { op: 'make', ids } — написать разговор; { op: 'idea', at, idx, state } — идея в очередь/отклонить
    if (url === '/talks' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 4000 ? (body += c) : null));
      req.on('end', () => {
        const reply = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
        let m;
        try {
          m = JSON.parse(body);
          if (m.op === 'idea') return reply({ data: lib('talks').idea(m.at, m.idx, m.state) });
          if (m.op !== 'make' || !Array.isArray(m.ids)) return reply({ error: 'плохой запрос' });
          if (!lib('office').readOffice().talks) return reply({ error: 'разговоры выключены' });
          const list = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, lib('people').readPeople());
          const people = lib('people').readPeople();
          const ppl = m.ids.slice(0, 6).map((id) => list.find((a) => a.id === id)).filter(Boolean)
            .map((a) => ({ id: a.id, name: (people[a.id] && people[a.id].name) || a.name, dept: a.group, digest: lib('stats').digest(a.id), events: (a.stats && a.stats.events) || [] }));
          lib('talks').make(ppl, require('./lib/director').claudeBinPath(), (r) => reply({ made: r.error ? null : r, error: r.error, data: lib('talks').read() }));
        } catch (e) {
          reply({ error: String(e.message || e) });
        }
      });
      return;
    }
    // пуш-уведомления: подписка устройства, что присылать, проверка
    if (url.startsWith('/push/') && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 20000 ? (body += c) : null));
      req.on('end', async () => {
        const done = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
        try {
          const m = JSON.parse(body || '{}');
          const push = lib('push');
          const origin = (req.headers['x-forwarded-proto'] || (local ? 'http' : 'https')) + '://' + String(req.headers['x-forwarded-host'] || req.headers.host || '');
          if (url === '/push/sub') return done({ ok: true, n: push.subscribe(m.sub, m.prefs, origin, m.name) });
          if (url === '/push/unsub') return done({ ok: true, removed: push.unsubscribe(m.endpoint) });
          if (url === '/push/prefs') return done({ ok: push.setPrefs(m.endpoint, m.prefs) });
          if (url === '/push/state') return done({ ok: true, sub: push.find(m.endpoint) });
          if (url === '/push/test') return done({ ok: true, ...(await push.send({ kind: 'test', title: '🔔 Офис на связи', body: 'Так будут приходить уведомления: агент ждёт ответа, дело календаря и т.п.', url: '/' }, m.endpoint)) });
          done({ ok: false, error: 'неизвестная команда' });
        } catch (e) {
          done({ ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    // диктовка: WAV из браузера → текст (OpenRouter)
    if (url === '/transcribe' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      const bufs = [];
      let size = 0;
      req.on('data', (c) => ((size += c.length), size < 9 << 20 && bufs.push(c)));
      req.on('end', () => {
        const done = (o) => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
        if (size >= 9 << 20) return done({ ok: false, error: 'запись слишком длинная' });
        let m;
        try {
          m = JSON.parse(Buffer.concat(bufs).toString('utf8'));
        } catch {
          return done({ ok: false, error: 'плохой запрос' });
        }
        lib('transcribe').transcribe(m, done);
      });
      return;
    }
    // голосовое управление: WAV 16 кГц из браузера → локальный whisper. Только с этого компьютера, звук не храним.
    if (url === '/voice/transcribe' && req.method === 'POST') {
      const done = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
      if (req.headers['x-agent-office'] !== '1' || !local) return done(403, { ok: false, error: 'только с этого компьютера' });
      const bufs = [];
      let size = 0;
      const MAXV = lib('whisper').MAX_BYTES;
      req.on('data', (c) => ((size += c.length), size <= MAXV && bufs.push(c)));
      req.on('end', () => {
        if (size > MAXV) return done(413, { ok: false, error: 'запись слишком длинная' });
        lib('whisper').transcribe(Buffer.concat(bufs), (o) => done(200, o));
      });
      return;
    }
    // голосовые ответы: {text, plan:true} -> {chunks, more}; {text} -> wav одной фразы. Только с этого компьютера, ничего не пишем на диск
    if (url === '/voice/speak' && req.method === 'POST') {
      const done = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
      if (req.headers['x-agent-office'] !== '1' || !local) return done(403, { ok: false, error: 'только с этого компьютера' });
      let body = '';
      req.on('data', (c) => (body.length < 20000 ? (body += c) : null));
      req.on('end', () => {
        let m;
        try {
          m = JSON.parse(body);
        } catch {
          return done(200, { ok: false, error: 'плохой запрос' });
        }
        const vs = lib('voicestudio');
        if (m.plan) return done(200, { ok: true, ...vs.plan(m.text) });
        vs.speak(m.text, (code, o) => (o.wav ? res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }).end(o.wav) : done(code, o)));
      });
      return;
    }
    // журнал решений: вопросы с вариантами, «сам и уведомить», дайджест; отвечает и отменяет только владелец (по ключу)
    if (url === '/decisions' && req.method === 'POST') {
      const done = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(o));
      // агент (curl, localhost) — любые команды, кроме answer/cancel; владелец с ключом (в т.ч. с телефона и по сети) — answer/cancel
      if (req.headers['x-agent-office'] !== '1' || !(local || keyOk)) return done(403, { ok: false, error: 'нужен вход владельца' });
      // браузер владельца на этом же Mac ключа не шлёт (он в ссылке только на телефоне): его отличает заголовок Sec-Fetch-Site, который ставит браузер; curl агента его не ставит (границу доверия см. DECISIONS.md)
      const ownerHere = keyOk || (local && req.headers['sec-fetch-site'] === 'same-origin');
      if (ownerHere) try { lib('decisions').touchOwner(); } catch {}
      let body = '';
      req.on('data', (c) => (body.length < 20000 ? (body += c) : null));
      req.on('end', () => {
        try {
          done(200, lib('decisions').op(JSON.parse(body), { owner: ownerHere, via: keyOk ? 'key' : 'browser', ua: String(req.headers['user-agent'] || '') }));
        } catch (e) {
          done(200, { ok: false, error: String(e.message || e) });
        }
      });
      return;
    }
    // календарь офиса: дела агентам на дату и время (пишут владелец, агенты, проджект менеджер)
    if (url === '/calendar' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 40000 ? (body += c) : null));
      req.on('end', () => {
        let out;
        try {
          const m = JSON.parse(body);
          if (m && m.op === 'add') m.by = keyOk ? 'владелец' : String(m.by || '').trim().slice(0, 60) || 'агент'; // без подписи агент — не владелец
          const ppl = lib('people').readPeople();
          const agents = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, ppl);
          if (m && m.op === 'ack' && !keyOk) return res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ ok: false, error: 'отметку «напомнил» ставит только владелец' }));
          out = lib('calendar').op(m, agents, ppl, { owner: keyOk });
          if (out.ok) out.data = lib('calendar').list();
        } catch (e) {
          out = { ok: false, error: String(e.message || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(out));
      });
      return;
    }
    if (url === '/portrait' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 600000 ? (body += c) : null));
      req.on('end', () => {
        let out;
        try {
          out = lib('portraits').request(JSON.parse(body));
        } catch (e) {
          out = { error: String(e.message || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      });
      return;
    }
    if (url === '/queue' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 40000 ? (body += c) : null));
      req.on('end', () => {
        let out;
        try {
          const m = JSON.parse(body);
          if (m && m.op === 'add') m.by = keyOk ? 'владелец' : String(m.by || '').slice(0, 40); // владелец — только по ключу офиса
          out = { data: lib('queue').op(m) };
        } catch (e) {
          out = { error: String(e.message || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      });
      return;
    }
    if (url === '/people' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      let body = '';
      req.on('data', (c) => (body.length < 20000 ? (body += c) : null));
      req.on('end', () => {
        let out;
        try {
          const m = JSON.parse(body);
          out = lib('people').savePerson(m.id, m.custom);
        } catch (e) {
          out = { error: String((e && e.message) || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    if (url === '/upload' && req.method === 'POST') {
      if (req.headers['x-agent-office'] !== '1') return res.writeHead(403).end();
      const name = new URL(req.url, 'http://x').searchParams.get('name') || 'file';
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= lib('drops').MAX_BYTES) chunks.push(c);
      });
      req.on('end', () => {
        let out;
        try {
          if (size > lib('drops').MAX_BYTES) throw new Error('файл больше 25 МБ');
          out = { path: lib('drops').saveDrop(name, Buffer.concat(chunks)) };
        } catch (e) {
          out = { error: String((e && e.message) || e) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    const send = (type, body) => {
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
    };
    try {
      // ключ для ссылок в расширение; страницу видим только мы сами (проверка Host выше)
      if (url === '/') {
        const sp = lib('splash');
        let page = PAGE.replace('__TOKEN__', local ? lib('token').readToken() || '' : '').replace('__SPLASH__', sp.TAGS + sp.BOOT_CSS).replace('__BOOT__', sp.BOOT_HTML);
        if (!local) page = page.replace('href="office.css"', 'href="office.css?key=' + key + '"').replace('src="office.js"', 'src="office.js?key=' + key + '"');
        return send('text/html', page);
      }
      if (url === '/agents') {
        const ppl = lib('people').readPeople();
        const list = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, ppl);
        // уникальные адреса: свободных фоновых агентов переименовываем в личные имена (lib/names) — не чаще раза в 30 с
        if (!global.__aoNamesAt || Date.now() - global.__aoNamesAt > 30000) {
          global.__aoNamesAt = Date.now();
          try {
            lib('names').ensure(list, ppl, { inject: lib('inject').inject, patch: lib('people').patchPerson });
          } catch {}
        }
        // «кто есть кто» в CLAUDE.md отделов — не чаще раза в минуту
        if (!global.__aoRosterAt || Date.now() - global.__aoRosterAt > 60000) {
          global.__aoRosterAt = Date.now();
          try {
            lib('deptdirs').syncRoster([...list, ...lib('names').sleepersForRoster(ppl).filter((x) => !list.some((a) => a.id === x.id))], ppl);
          } catch {}
        }
        return send('application/json', JSON.stringify(list));
      }
      const q = new URL(req.url, 'http://x').searchParams;
      // картинка для чата: только картинки из домашней и временных папок
      if (url === '/img') {
        const send = (ok) => {
          if (!ok) return res.writeHead(404).end();
          res.writeHead(200, { 'Content-Type': ok.type, 'Cache-Control': 'private, max-age=86400' });
          fs.createReadStream(ok.file).pipe(res);
        };
        // w — уменьшенная копия (миниатюра/просмотр); без w — оригинал; dl=1 — оригинал файлом на скачивание
        if (q.get('w')) {
          if (Number(q.get('w')) <= 480) setTimeout(() => lib('images').warm(q.get('path') || ''), 300);
          return lib('images').thumb(q.get('path') || '', q.get('w'), send);
        }
        if (q.get('dl')) {
          const ok = lib('images').safe(q.get('path') || '');
          if (!ok) return res.writeHead(404).end();
          const name = path.basename(ok.file);
          res.writeHead(200, { 'Content-Type': ok.type, 'Content-Length': fs.statSync(ok.file).size, 'Content-Disposition': "attachment; filename=\"" + name.replace(/[^\w.-]+/g, '_') + "\"; filename*=UTF-8''" + encodeURIComponent(name), 'Cache-Control': 'private, max-age=86400' });
          return fs.createReadStream(ok.file).pipe(res);
        }
        return send(lib('images').safe(q.get('path') || ''));
      }
      if (url === '/chat') {
        const cid = q.get('id') || '';
        const oc = lib('outsource').enabled() && lib('outsource').people().some((x) => x.id === cid) ? lib('outsource').chat(cid) : null;
        return send('application/json', JSON.stringify(oc || lib('stats').chat(cid)));
      }
      if (url === '/files') return send('application/json', JSON.stringify(lib('stats').files(q.get('id') || '')));
      if (url === '/history') {
        const list = lib('sessions').scan([], ROOT);
        return send('application/json', JSON.stringify({ dayStart: lib('stats').dayStart(), agents: list.map((a) => ({ id: a.id, spans: lib('stats').spans(a.id) })) }));
      }
      if (url === '/newspaper') return send('application/json', JSON.stringify(lib('newspaper').readPaper()));
      if (url === '/daily') return send('application/json', JSON.stringify(lib('daily').readDaily()));
      if (url === '/lan') return send('application/json', JSON.stringify(LAN ? { url: 'http://' + lanAddress() + ':' + PORT + '/?key=' + token } : null));
      if (url === '/limits') {
        lib('limits').refreshIfStale();
        return send('application/json', JSON.stringify(lib('limits').readLimits()));
      }
      if (url === '/office') return send('application/json', JSON.stringify(lib('office').readOffice()));
      if (url === '/departments') return send('application/json', JSON.stringify(lib('deptdirs').catalog()));
      // версия интерфейса — по времени правки файлов страницы: изменилась → открытые вкладки/телефоны подгрузят новую
      if (url === '/ver') {
        let v = 0;
        for (const f of ['media/office.js', 'media/office.css']) {
          try {
            v = Math.max(v, fs.statSync(path.join(__dirname, f)).mtimeMs);
          } catch {}
        }
        return send('application/json', JSON.stringify({ v: Math.round(v) }));
      }
      if (url === '/people') return send('application/json', JSON.stringify(lib('people').readPeople()));
      if (url === '/queue') return send('application/json', JSON.stringify(lib('queue').list()));
      if (url === '/precheck') return send('application/json', JSON.stringify(lib('precheck').status()));
      // Нейтральные диалоги сценок на сегодня (lib/dialogs).
      if (url === '/dialogs') return send('application/json', JSON.stringify(lib('dialogs').todaySet()));
      // портреты для резюме (lib/portraits)
      if (url === '/portraits') return send('application/json', JSON.stringify(lib('portraits').list()));
      if (url === '/portrait') {
        const f = lib('portraits').file(new URL(req.url, 'http://x').searchParams.get('name') || '');
        if (!f) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000' });
        return fs.createReadStream(f).pipe(res);
      }
      // резюме сотрудников (выдуманные биографии): ~/.agent-office/bios.json, ключ — имя в офисе
      if (url === '/bios') {
        let bios = {};
        try {
          bios = JSON.parse(fs.readFileSync(path.join(require('os').homedir(), '.agent-office', 'bios.json'), 'utf8'));
        } catch {}
        return send('application/json', JSON.stringify(bios));
      }
      if (url === '/push/key') return send('application/json', JSON.stringify({ key: lib('push').keys().publicKey }));
      if (url === '/transcribe') return send('application/json', JSON.stringify({ server: lib('transcribe').ready() }));
      if (url === '/meetings') return send('application/json', JSON.stringify(lib('meetings').list(Math.min(30, Number(q.get('days')) || 7))));
      if (url === '/calendar') return send('application/json', JSON.stringify(lib('calendar').list()));
      if (url === '/decisions') return send('application/json', JSON.stringify(lib('decisions').digest()));
      if (url === '/voice/status') return send('application/json', JSON.stringify(lib('whisper').status()));
      if (url === '/handoff') {
        if (q.get('file')) return send('application/json', JSON.stringify({ text: lib('handoff').read(q.get('file')) }));
        const list = lib('sessions').scan([], ROOT);
        return send('application/json', JSON.stringify({ files: lib('handoff').list(), prompts: Object.fromEntries(list.map((a) => [a.id, lib('handoff').prompt(a.name, a.id)])) }));
      }
      if (url === '/talks') return send('application/json', JSON.stringify(lib('talks').read()));
      if (url === '/weather') {
        const city = lib('office').readOffice().city;
        if (!city) return send('application/json', '{}');
        lib('weather').get(city).then((d) => send('application/json', JSON.stringify(d || {})), (e) => send('application/json', JSON.stringify({ error: String(e.message || e) })));
        return;
      }
      if (url === '/version') {
        let running = null, latest = null;
        try {
          latest = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
        } catch {}
        try {
          running = JSON.parse(fs.readFileSync(path.join(require('os').homedir(), '.agent-office', 'running.json'), 'utf8')).version;
        } catch {}
        return send('application/json', JSON.stringify({ running, latest, browser: true }));
      }
      if (url === '/office.js') return send('text/javascript', fs.readFileSync(path.join(__dirname, 'media', 'office.js')));
      if (url === '/office.css') return send('text/css', fs.readFileSync(path.join(__dirname, 'media', 'office.css')));
      res.writeHead(404).end();
    } catch (e) {
      res.writeHead(500).end(String(e));
    }
  })
  .listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Офис агентов: http://127.0.0.1:${PORT}`);
    try {
      lib('outsource').recover(); // осиротевшие запуски аутсорсеров после перезапуска офиса
    } catch {}
    if (LAN) console.log('С телефона (та же сеть): http://' + lanAddress() + ':' + PORT + '/?key=' + (lib('token').readToken() || lib('token').ensureToken()));
  });

// история собраний: сообщения агентов друг другу — в журнал (раз в 30 с; сообщения видны 3 минуты)
setInterval(() => {
  try {
    const ppl = lib('people').readPeople();
    lib('meetings').record(lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, ppl), ppl);
  } catch {}
}, 30000);

// пуши: раз в 5 с — кто начал ждать ответа, кто закончил, что в календаре требует решения (работает и при закрытой странице)
setInterval(() => {
  try {
    const push = lib('push');
    const ppl = lib('people').readPeople();
    push.watch(lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, ppl), ppl, lib('calendar').list().items);
  } catch {}
}, 5000);

// календарь: подошёл срок дела — разбудить агента и положить дело ему в очередь (и при закрытой странице)
setInterval(() => {
  try {
    const cal = lib('calendar');
    const items = cal.list().items;
    const t = Date.now();
    if (!items.some((i) => ((i.state === 'plan' || i.state === 'missed') && i.at <= t) || i.state === 'given')) return;
    const list = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, lib('people').readPeople());
    cal.tick(withDormant(list), { untrusted: lib('wake').dormant().filter((d) => d.untrusted), wake: (id, cb) => lib('wake').wakeOne(id, cb), queueAdd: (m) => lib('queue').op(m), qItems: () => lib('queue').list().items });
  } catch {}
}, 20000);

// «молчание — согласие»: подошёл срок безопасного вопроса → принят рекомендованный вариант, агенту дело через календарь
setInterval(() => {
  try {
    lib('decisions').tick((agent, title, text) => {
      const ppl = lib('people').readPeople();
      const list = withDormant(lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, ppl));
      return lib('calendar').op({ op: 'add', agent, at: Date.now() + 1000, title, text, by: 'решения' }, list, ppl, {});
    });
  } catch {}
}, 20000);

// агенты для календаря и очереди: живые + «полуживые» (проснулись, ждут первого сообщения — lib/wake.dormant).
// Полуживым поручение вписывается через claude attach, процесс Claude от этого и запускается.
function withDormant(list) {
  try {
    const have = new Set(list.map((a) => a.id));
    const extra = lib('wake').dormant().filter((d) => !have.has(d.id) && !d.untrusted).map((d) => ({ id: d.id, pid: -1, dormant: true, name: d.name, peer: d.name, kind: 'bg', jobId: d.jobId, status: 'idle', since: 0, cwd: d.cwd, group: null }));
    return extra.length ? [...list, ...extra] : list;
  } catch {
    return list;
  }
}

// проверки без модели (lib/precheck): раз в минуту смотрим, кому пора; новое нашлось — поручение агенту
setInterval(() => {
  try {
    const people = lib('people').readPeople();
    const list = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, people);
    lib('models').ensure(list, people); // модель сотрудника: свободного на чужой модели — перезапуск с --model
    lib('precheck').tick({ agents: list, people, queueAdd: (m) => lib('queue').op(m), qItems: () => lib('queue').list().items, wake: (id, cb) => lib('wake').wakeOne(id, cb), sleepers: () => lib('wake').sleepers() });
  } catch {}
}, 60000);

// очередь задач раздаётся и при закрытой странице: раз в 5 секунд смотрим, кто освободился
// и стажёры уходят по сроку, даже если страница офиса закрыта
setInterval(() => {
  try {
    const q = lib('queue').list();
    const people = lib('people').readPeople();
    const queueBusy = !q.paused && q.items.some((i) => i.state === 'wait' || i.state === 'sending');
    const interns = Object.values(people).some((p) => p.intern && !p.fired);
    if (!queueBusy && !interns) return;
    const list = lib('groups').applyGroups(lib('sessions').scan([], ROOT), groupOf, people);
    if (queueBusy) lib('queue').tick(withDormant(list));
    if (interns) lib('hr').tick(list);
  } catch {}
}, 5000);
