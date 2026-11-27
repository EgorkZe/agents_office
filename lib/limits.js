// Лимиты подписки: Claude Code сообщает их в событии rate_limit_event (окна five_hour, seven_day, …).
// Берём из ответов Директора бесплатно, а если давно не обновлялись — делаем крошечный запрос к Haiku.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(os.homedir(), '.agent-office', 'limits.json');
const STALE_MS = 10 * 60 * 1000;
let probing = false;

function readLimits() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return null;
  }
}

// info — rate_limit_info из события
function saveFromEvent(info) {
  if (!info || typeof info !== 'object') return;
  const windows = [];
  const uw = info.unifiedWindows && typeof info.unifiedWindows === 'object' ? info.unifiedWindows : {};
  for (const [key, w] of Object.entries(uw))
    if (w && typeof w.utilization === 'number')
      windows.push({ key, utilization: w.utilization, resetsAt: Number(w.resetsAt) || null, status: String(w.status || '') });
  if (!windows.length && info.rateLimitType) windows.push({ key: info.rateLimitType, utilization: null, resetsAt: Number(info.resetsAt) || null, status: String(info.status || '') });
  const data = { at: Date.now(), status: String(info.status || ''), windows };
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  } catch {}
}

// из потока stream-json (например, ответа Директора)
function scanOutput(text) {
  for (const line of String(text).split('\n')) {
    if (!line.includes('rate_limit_event')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type === 'rate_limit_event') saveFromEvent(o.rate_limit_info);
    } catch {}
  }
}

function claudeBin() {
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'])
    if (fs.existsSync(p)) return p;
  return 'claude';
}

// обновить, если данные старше 10 минут
function refreshIfStale() {
  const cur = readLimits();
  if (probing || (cur && Date.now() - cur.at < STALE_MS)) return;
  probing = true;
  const args = ['-p', '--model', 'claude-haiku-5-5', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--output-format', 'stream-json', '--verbose', 'Ответь одним словом: ок'];
  let out = '';
  const child = spawn(claudeBin(), args, { cwd: os.homedir(), stdio: ['ignore', 'pipe', 'ignore'] });
  require('./director').markService(child);
  const timer = setTimeout(() => child.kill('SIGTERM'), 60000);
  child.stdout.on('data', (d) => (out += d));
  const done = () => {
    clearTimeout(timer);
    probing = false;
    scanOutput(out);
  };
  child.on('close', done);
  child.on('error', done);
}

module.exports = { readLimits, refreshIfStale, scanOutput };
