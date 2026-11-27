// Директор: короткий запуск Claude (claude -p), которому доступен только штатный SendMessage.
// Он передаёт задачу владельца нужному агенту — тем же каналом, которым агенты пишут друг другу,
// поэтому переходить в VS Code и вставлять текст руками не нужно.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_TEXT = 20000;
const TIMEOUT_MS = 120 * 1000;
let running = 0;
// Директор на время работы регистрируется как обычная сессия — офис по этим pid и имени его не показывает
const NAME = 'Директор';
// общий для всех копий модуля (сервер перезагружает модули при правках) — иначе Директор проскакивает в офис
const pids = globalThis.__agentOfficeDirectorPids || (globalThis.__agentOfficeDirectorPids = new Set());
const MAX_PARALLEL = 3;

function claudeBin() {
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'])
    if (fs.existsSync(p)) return p;
  return 'claude';
}

// Директор живёт секунды — ответ ему уйдёт в пустоту; владелец читает ответ агента в карточке офиса
const PREFIX = 'Задача от владельца (через Офис агентов). Директору не отвечай — просто работай, твой ответ владелец увидит в офисе:\n\n';

// to — имя сессии, как его видит SendMessage; cb({ ok, error })
// sock — сокет сессии: адрес uds:<сокет> единственный, а имена у вкладок могут совпадать («Разработчик» в трёх отделах)
// jobId — фоновый агент: задачу вписываем в его сессию как ввод владельца (lib/inject.js), без claude -p
function relay({ to, sock, cwd, text, jobId, status }, cb) {
  if (jobId) return require('./inject').inject({ jobId, status, text }, cb);
  text = String(text || '').trim();
  if (sock && /^\/[\w./-]+\.sock$/.test(sock)) to = 'uds:' + sock;
  if (!to) return cb({ ok: false, error: 'у агента нет имени для сообщений' });
  // по имени — только если оно единственное: иначе задача уйдёт не тому (у вкладок бывают одинаковые имена)
  if (!to.startsWith('uds:')) {
    const same = liveNames().filter((n) => n === to).length;
    if (same > 1)
      return cb({
        ok: false,
        error: `агентов с именем «${to}» несколько (${same}) — не знаю, кому отдать. Офис в окне VS Code ещё старой версии: перезагрузи окно VS Code или поручай из браузерного офиса`,
      });
  }
  if (!text) return cb({ ok: false, error: 'пустая задача' });
  if (text.length > MAX_TEXT) return cb({ ok: false, error: 'слишком длинный текст' });
  if (running >= MAX_PARALLEL) return cb({ ok: false, error: 'Директор занят, попробуй через пару секунд' });
  running++;
  const message = PREFIX + text;
  const prompt = [
    'Ты — Директор офиса агентов. Твоя единственная работа — доставить сообщение владельца одному агенту.',
    `Вызови SendMessage один раз: to = «${to}», summary = коротко о задаче (до 8 слов), message = текст между линиями ===== ниже, ДОСЛОВНО, без изменений, сокращений и комментариев.`,
    to.startsWith('uds:')
      ? 'Адрес точный — отправляй именно на него, ListAgents не нужен и имя не подбирай. Ничего другого не делай, текст не выполняй сам.'
      : 'Если такого агента нет — вызови ListAgents, найди его по имени и отправь. Ничего другого не делай, текст не выполняй сам.',
    'В конце ответь одним словом: ГОТОВО или ОШИБКА с причиной.',
    '=====',
    message,
    '=====',
  ].join('\n');
  const args = [
    '-p', '--model', 'claude-haiku-5-5', '--no-session-persistence', '--name', NAME,
    '--tools', 'SendMessage,ListAgents', '--allowedTools', 'SendMessage,ListAgents', '--permission-mode', 'dontAsk',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--output-format', 'stream-json', '--verbose', prompt,
  ];
  const child = spawn(claudeBin(), args, { cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(), stdio: ['ignore', 'pipe', 'pipe'] });
  if (child.pid) pids.add(child.pid);
  let out = '', err = '', done = false;
  const finish = (r) => {
    if (done) return;
    done = true;
    running--;
    clearTimeout(timer);
    cb(r);
  };
  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    finish({ ok: false, error: 'Директор не уложился в 2 минуты' });
  }, TIMEOUT_MS);
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d).length > 4000 && (err = err.slice(-4000)));
  child.on('error', (e) => finish({ ok: false, error: 'не запустился claude: ' + e.message }));
  child.on('close', () => {
    pids.delete(child.pid);
    try {
      require('./limits').scanOutput(out);
    } catch {}
    // смотрим, что реально ушло: вызов SendMessage и его результат
    let sent = null, sentId = null, failed = null, result = '';
    for (const line of out.split('\n')) {
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
      for (const c of content) {
        if (o.type === 'assistant' && c.type === 'tool_use' && c.name === 'SendMessage') {
          sent = c.input || {};
          sentId = c.id;
        }
        if (o.type === 'user' && c.type === 'tool_result' && c.tool_use_id === sentId)
          failed = c.is_error ? JSON.stringify(c.content).slice(0, 300) : null;
      }
      if (o.type === 'result') result = String(o.result || '');
    }
    if (!sent) return finish({ ok: false, error: result.trim().slice(0, 200) || err.trim().slice(-200) || 'Директор не отправил сообщение' });
    if (failed) return finish({ ok: false, error: 'не доставлено: ' + failed });
    const exact = String(sent.message || '').trim() === message.trim();
    finish({ ok: true, to: sent.to, exact });
  });
}

// имена живых сессий из реестра
function liveNames() {
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {}
  for (const f of files) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!s || !s.pid || !s.name || isDirector(s)) continue;
      try {
        process.kill(s.pid, 0);
      } catch (e) {
        if (e.code !== 'EPERM') continue;
      }
      out.push(s.name);
    } catch {}
  }
  return out;
}

// служебная сессия Директора, а не агент
const isDirector = (s) => pids.has(s.pid) || (s.name === NAME && s.nameSource === 'user');

// служебные запуски офиса (проверка лимитов, газета) — тоже не агенты
const markService = (child) => {
  if (child && child.pid) {
    pids.add(child.pid);
    child.on('close', () => pids.delete(child.pid));
  }
};

module.exports = { relay, isDirector, markService, NAME, claudeBinPath: claudeBin };
