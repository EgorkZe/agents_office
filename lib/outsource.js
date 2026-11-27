// Аутсорсеры: сотрудники офиса на Codex (не Claude).
// Каждое поручение — отдельный `codex exec --json` (дальше `codex exec resume <id>`), состояние на диске:
// ~/.agent-office/runtimes/<id>/{state.json,history.jsonl}. Всё за флагом (outsourcers.json: enabled).
// Интерфейс адаптера: list / chat / submit / stop. Runtime 'codex' — Codex CLI, runtime 'kimi' — Kimi Code CLI (только чтение, песочница sandbox-exec как у MCP «kimi»).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');

const HOME = os.homedir();
const REAL_ROOT = path.join(HOME, '.agent-office');
const ROOT = process.env.AO_ROOT || REAL_ROOT; // AO_ROOT — только для проверок на копии данных
const RT = path.join(ROOT, 'runtimes');
const CONF = path.join(ROOT, 'outsourcers.json');
const PEOPLE = path.join(ROOT, 'people.json');
const OUT_ROOT = process.env.AO_OUTSOURCE || path.join(ROOT, 'outsource'); // белый список: рабочие папки аутсорсеров
const HIST_MAX = 256 * 1024; // ротация history.jsonl
const CODEX_VERSION = '0.170.0'; // проверенная версия CLI; другая — предупреждение, не отказ
const RULES = [
  'Ты аутсорсер офиса: работаешь в своей рабочей папке, без сети и без ключей.',
  'Тебе ЗАПРЕЩЕНО: деплой, git push, ssh на сервера, запись в рабочие базы, отправка чего-либо наружу, правки вне рабочей папки.',
  'Владельца в твоём чате нет и «да» он дать не может. Нужно разрешение — напиши в ответе, что именно нужно, и остановись.',
  'Результат твоей работы проверяет и вливает Claude-сотрудник. Отвечай по-русски, коротко: что сделано, где лежит, что не проверено.',
].join('\n');
const KIMI_HOME = path.join(HOME, '.kimi-code');
const KIMI_BIN = path.join(KIMI_HOME, 'bin/kimi'); // версия закреплена (2.5.3), автообновление выключено env
const KIMI_PROFILES = { code: path.join(REAL_ROOT, 'kimi', 'scout-code.md'), web: path.join(REAL_ROOT, 'kimi', 'scout-web.md') };
const KIMI_RULES = [
  'Ты Kimi, сотрудник-аутсорсер офиса: разведчик ТОЛЬКО для чтения. Файлы не меняешь, команды не запускаешь.',
  'Твои данные уходят во внешний сервис (Moonshot, Китай): никаких персональных данных клиентов, секретов, ключей и прод-логов; если они попались в задании или файлах — не повторяй их, напиши, что нашёл, и остановись.',
  'Владельца в твоём чате нет. Результат проверяет Claude-сотрудник. Отвечай по-русски, коротко: выводы, ссылки file:line, что не проверено.',
].join('\n');
const KIMI_REMIND = 'Напоминание: ты Kimi, только чтение; ПД, секреты и прод-логи не повторяй.';
const REMIND = 'Напоминание: ты аутсорсер, работаешь только в своей папке; деплой, push, ssh, прод-базы и отправка наружу запрещены; разрешения у владельца спросить нельзя.';

function conf() {
  let c = {};
  try {
    c = JSON.parse(fs.readFileSync(CONF, 'utf8'));
  } catch {}
  return { fullAccess: Array.isArray(c.fullAccess) ? c.fullAccess.filter((x) => typeof x === 'string') : [], kimiWeb: Array.isArray(c.kimiWeb) ? c.kimiWeb.filter((x) => typeof x === 'string') : [], netAllowed: Array.isArray(c.netAllowed) ? c.netAllowed.filter((x) => typeof x === 'string') : [], enabled: c.enabled === true, kimiEnabled: c.kimiEnabled === true, kimiDailyRuns: c.kimiDailyRuns > 0 ? c.kimiDailyRuns | 0 : 30, maxParallel: c.maxParallel > 0 ? c.maxParallel | 0 : 2, dailyRuns: c.dailyRuns > 0 ? c.dailyRuns | 0 : 30, timeoutMin: c.timeoutMin > 0 ? c.timeoutMin : 30 };
}
const enabled = () => conf().enabled || conf().kimiEnabled;

const safeId = (id) => typeof id === 'string' && /^[\w.-]{1,80}$/.test(id);
const dirOf = (id) => path.join(RT, id);
const day = () => new Date().toISOString().slice(0, 10);

function readJson(f, d) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
}
function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
  fs.renameSync(tmp, f);
}
const state = (id) => readJson(path.join(dirOf(id), 'state.json'), {});
const saveState = (id, s) => writeJson(path.join(dirOf(id), 'state.json'), s);

function hist(id, rec) {
  const f = path.join(dirOf(id), 'history.jsonl');
  try {
    fs.mkdirSync(dirOf(id), { recursive: true });
    if (fs.existsSync(f) && fs.statSync(f).size > HIST_MAX) {
      const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(f, lines.slice(-Math.floor(lines.length / 2)).join('\n') + '\n');
    }
    fs.appendFileSync(f, JSON.stringify(rec) + '\n');
  } catch {}
}

// cwd аутсорсера — только внутри ~/.agent-office/outsource/<папка> (чужие worktree не пускаем)
function cwdProblem(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return 'cwd не задан';
  let real, outReal;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    return 'папки cwd нет';
  }
  try {
    outReal = fs.realpathSync(OUT_ROOT);
  } catch {
    outReal = OUT_ROOT;
  }
  if (real.startsWith(outReal + path.sep)) return null;
  return 'cwd недопустим (только папки внутри ' + OUT_ROOT + '; worktree создавай там же): ' + real;
}

// сотрудники-аутсорсеры из people.json
function people() {
  const all = readJson(PEOPLE, {});
  const out = [];
  for (const [id, p] of Object.entries(all)) {
    if (!p || (p.runtime !== 'codex' && p.runtime !== 'kimi') || !safeId(id) || p.fired || p.archived) continue;
    out.push({ id, p });
  }
  return out;
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// процесс — действительно наш codex этого запуска? (pid мог достаться чужому после перезагрузки)
function isOurs(pid, startedAt) {
  try {
    const out = execFileSync('ps', ['-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 }).trim();
    if (!out) return false;
    const m = out.match(/^(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/);
    if (!m) return false;
    const t = Date.parse(m[1]);
    return /codex|\.kimi-code\/bin\/kimi/i.test(m[2]) && Number.isFinite(t) && Math.abs(t - startedAt) < 15000;
  } catch {
    return false;
  }
}

// потомки процесса (команды Codex живут в своих группах — kill(-pgid) их не достаёт)
function descendants(pid) {
  try {
    const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 3000 }).split('\n');
    const kids = new Map();
    for (const r of rows) {
      const m = r.trim().match(/^(\d+)\s+(\d+)$/);
      if (m) (kids.get(+m[2]) || kids.set(+m[2], []).get(+m[2])).push(+m[1]);
    }
    const out = [];
    const walk = (p) => (kids.get(p) || []).forEach((k) => (out.push(k), walk(k)));
    walk(pid);
    return out;
  } catch {
    return [];
  }
}
function killTree(pgid, kids, sig) {
  for (const k of kids) {
    try {
      process.kill(k, sig);
    } catch {}
  }
  try {
    process.kill(-pgid, sig);
  } catch {}
}

const live = new Map(); // id → { child, timer }
const running = () => [...live.keys()].length;

function usageOf(s) {
  const u = s.usage || {};
  return u.day === day() ? u : { day: day(), runs: 0, ms: 0 };
}

// отдельный CODEX_HOME: свой пустой config.toml (без MCP владельца). Вход (auth.json) делает владелец руками: CODEX_HOME=<этот путь> codex login — ссылок на ~/.codex нет
function codexHome() {
  const d = path.join(ROOT, 'codex-home');
  try {
    fs.mkdirSync(d, { recursive: true });
    const cfg = path.join(d, 'config.toml');
    if (!fs.existsSync(cfg)) fs.writeFileSync(cfg, '# конфиг аутсорсеров офиса: без MCP-серверов\n');
  } catch {}
  return d;
}

// допустимые поля env — белый список (никаких токенов и SSH_AUTH_SOCK)
const hasLogin = (rt) => (rt === 'kimi' ? fs.existsSync(path.join(KIMI_HOME, 'credentials')) && fs.existsSync(KIMI_BIN) : fs.existsSync(path.join(ROOT, 'codex-home', 'auth.json')));
const NO_KIMI = 'у Kimi нет входа (владелец: kimi login)';
const q = (x) => '"' + String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
// песочница как в ~/.agent-office/kimi/server.mjs: чтение — Kimi, его tmp и (режим code) cwd; запись — только Kimi и tmp; сеть 80/443
function kimiSandbox(mode, cwd, tmp) {
  const readable = [KIMI_HOME, tmp, ...(mode === 'code' ? [cwd] : [])];
  return `(version 1)
(allow default)
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/home") (subpath "/System/Volumes/Data") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/Library/Keychains") (subpath "/opt/homebrew/etc"))
(allow file-read-data ${readable.map((r) => '(subpath ' + q(r) + ')').join(' ')})
(deny file-read-data (regex #"/\\.env[^/]*$") (regex #"production\\.env") (regex #"\\.(pem|key|p12|pfx|keystore|jks)$") (regex #"/id_[^/]*$") (regex #"/\\.ssh(/|$)") (regex #"/\\.claude(/|$)") (regex #"/\\.config(/|$)") (regex #"\\.(sql|dump|sqlite|db|csv|xlsx|xls)(\\.gz)?$") (regex #"/\\.git/config$") (regex #"/\\.(npmrc|netrc|pypirc)$") (regex #"/\\.mcp\\.json$") (regex #"/credentials[^/]*\\.json$") (regex #"/secrets[^/]*$") (regex #"/(service-account|serviceAccount)[^/]*\\.json$") (regex #"\\.(tfvars|kubeconfig)$") (regex #"/\\.aws(/|$)") (regex #"/\\.docker/config\\.json$"))
(allow file-read-data (subpath ${q(KIMI_HOME)}) (subpath "/private/etc/ssl") (literal "/etc/ssl/cert.pem"))
(deny file-write* (subpath "/"))
(allow file-write* (subpath ${q(KIMI_HOME)}) (subpath ${q(tmp)}) (literal "/dev/null") (literal "/dev/zero") (regex #"^/dev/(tty|fd/|ptmx|pts/)"))
(deny network-outbound)
(allow network-outbound (remote tcp "*:443") (remote tcp "*:80") (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))
`;
}
const NO_LOGIN = 'у аутсорсеров нет входа в Codex (владелец: CODEX_HOME=~/.agent-office/codex-home codex login)';
function cleanEnv() {
  const e = { CODEX_HOME: codexHome(), PATH: process.env.PATH || '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', HOME, LANG: process.env.LANG || 'en_US.UTF-8' };
  return e;
}

// терпимый разбор строки --json: неизвестное и битое пропускаем
function parseLine(line) {
  const t = line.trim();
  if (!t || t[0] !== '{') return null;
  try {
    const o = JSON.parse(t);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

// что нельзя отправлять в Moonshot: грубо, лишний отказ лучше утечки. ORD-… пропускаем
function piiKind(text) {
  const t = String(text).replace(/\bORD-[\w-]+/gi, ' ');
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) return 'e-mail';
  if (/(?:\+7|\b8)[\s\-()]*(?:\d[\s\-()]*){10}/.test(t) || /\b\d{10,11}\b/.test(t)) return 'телефон';
  if (/\b(?:\d[ -]?){13,19}\b/.test(t)) return 'номер карты';
  if (/\bsk-[\w-]{12,}/i.test(t) || /\b(?:ghp|gho|xox[bp]|AKIA|AIza)[\w-]{10,}/.test(t) || /\b[0-9a-f]{32,}\b/i.test(t) || /(?=[A-Za-z0-9+_=-]*\d)(?=[A-Za-z0-9+_=-]*[A-Z])(?=[A-Za-z0-9+_=-]*[a-z])[A-Za-z0-9+_=-]{32,}/.test(t)) return 'ключ или токен';
  return null;
}
// ответ Kimi перед сохранением: точные access/refresh-токены из ~/.kimi-code/credentials и всё, похожее на ключ, — в [скрыто]
function maskKimi(text) {
  let t = String(text || '');
  try {
    const dir = path.join(KIMI_HOME, 'credentials');
    for (const f of fs.readdirSync(dir)) {
      const j = readJson(path.join(dir, f), {});
      for (const [k, v] of Object.entries(j)) if (/token/i.test(k) && typeof v === 'string' && v.length >= 12) t = t.split(v).join('[скрыто]');
    }
  } catch {}
  return t
    .replace(/\bsk-[\w-]{12,}/gi, '[скрыто]')
    .replace(/\b(?:ghp|gho|xox[bp]|AKIA|AIza)[\w-]{10,}/g, '[скрыто]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[скрыто]')
    .replace(/(?=[A-Za-z0-9+_=-]*\d)(?=[A-Za-z0-9+_=-]*[A-Z])(?=[A-Za-z0-9+_=-]*[a-z])[A-Za-z0-9+_=-]{32,}/g, '[скрыто]');
}
const kimiSenders = () => ['владелец', ...(Array.isArray(readJson(CONF, {}).kimiSenders) ? readJson(CONF, {}).kimiSenders : [])]; // поручать Kimi могут только владелец и менеджеры
function refuseLog(id, kind, from) {
  try {
    fs.mkdirSync(dirOf(id), { recursive: true });
    fs.appendFileSync(path.join(dirOf(id), 'refusals.log'), new Date().toISOString() + ' ' + kind + ' от ' + (from || '?') + '\n'); // без текста поручения
  } catch {}
}

function finish(id, patch) {
  const s = state(id);
  const u = usageOf(s);
  u.ms += Date.now() - (s.startedAt || Date.now());
  saveState(id, { ...s, ...patch, usage: u, status: 'idle', pid: null, pgid: null, since: Date.now() });
  const l = live.get(id);
  if (l) clearTimeout(l.timer);
  live.delete(id);
}

// поручение аутсорсеру. cb({ok,error})
function submit(id, text, opts = {}, cb = () => {}) {
  const c = conf();
  const rec = people().find((x) => x.id === id);
  if (!rec) return cb({ ok: false, error: 'нет такого аутсорсера' });
  const kimi = rec.p.runtime === 'kimi';
  if (!(kimi ? c.kimiEnabled : c.enabled)) return cb({ ok: false, error: kimi ? 'Kimi-сотрудники выключены' : 'аутсорсеры выключены' });
  if (live.has(id) || state(id).status === 'busy') return cb({ ok: false, error: 'занят' });
  if (running() >= c.maxParallel) return cb({ ok: false, error: 'общий потолок запусков' });
  const bad = cwdProblem(rec.p.cwd);
  if (bad) return cb({ ok: false, error: bad });
  if (!hasLogin(rec.p.runtime)) return cb({ ok: false, error: kimi ? NO_KIMI : NO_LOGIN });
  const s = state(id);
  const u = usageOf(s);
  if (u.runs >= (kimi ? c.kimiDailyRuns : c.dailyRuns)) return cb({ ok: false, error: 'дневной потолок запусков' });
  const prompt = String(text || '').trim().slice(0, 20000);
  if (!prompt) return cb({ ok: false, error: 'пустое поручение' });
  if (kimi) {
    const who = opts.by || opts.from;
    if (!kimiSenders().includes(who)) return cb({ ok: false, error: 'Kimi-сотруднику поручают только владелец и менеджеры (список kimiSenders в конфиге)' });
    if (/kimi-code|credentials/i.test(prompt)) {
      refuseLog(id, 'доступ к входу Kimi', who);
      return cb({ ok: false, error: 'в поручении упомянут вход Kimi (kimi-code / credentials) — так нельзя' });
    }
    const bad = piiKind(prompt);
    if (bad) {
      refuseLog(id, bad, who);
      return cb({ ok: false, error: 'в поручении личные данные (' + bad + ') — Kimi нельзя: данные уходят в Moonshot (Китай)' });
    }
  }

  let tmp = null;
  let kimiArgs = null;
  let kimiCwd = null;
  let kimiEnv = null;
  if (kimi) {
    // песочница как у MCP «kimi»: web — без файлов (пустая папка), code — только чтение cwd (она в outsource/<slug>)
    const mode = c.kimiWeb.includes(id) ? 'web' : 'code';
    fs.mkdirSync(path.join(ROOT, 'kimi', 'tmp'), { recursive: true });
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, 'kimi', 'tmp', 'job-')));
    kimiCwd = mode === 'web' ? tmp : fs.realpathSync(rec.p.cwd);
    fs.writeFileSync(path.join(tmp, 'scout.md'), fs.readFileSync(KIMI_PROFILES[mode])); // профиль в tmp: песочница не пускает в ~/.agent-office
    fs.writeFileSync(path.join(tmp, '.sandbox.sb'), kimiSandbox(mode, kimiCwd, tmp));
    const body = (s.threadId ? KIMI_REMIND : KIMI_RULES) + '\n\n' + (opts.from ? `Поручение от: ${opts.from}\n\n` : '') + prompt;
    kimiArgs = s.threadId ? ['-S', s.threadId, '-p', body, '--output-format', 'stream-json'] : ['-p', body, '--output-format', 'stream-json', '--agent-file', path.join(tmp, 'scout.md')];
    kimiEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: tmp, KIMI_CODE_HOME: KIMI_HOME, USER: process.env.USER || '', LANG: 'en_US.UTF-8', TMPDIR: tmp, NO_COLOR: '1', KIMI_CODE_NO_AUTO_UPDATE: '1', KIMI_DISABLE_TELEMETRY: '1' };
  }
  const cfg = ['-c', 'approval_policy=never', ...(c.fullAccess.includes(id) ? ['-c', 'sandbox_mode="danger-full-access"'] : ['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=' + (c.netAllowed.includes(id) ? 'true' : 'false')])];
  if (rec.p.codexModel && /^[\w.:-]{1,40}$/.test(rec.p.codexModel)) cfg.push('-m', rec.p.codexModel);
  const base = ['exec'];
  if (s.threadId) base.push('resume');
  const args = [...base, '--json', '--skip-git-repo-check', ...cfg, '-o', path.join(dirOf(id), 'last.txt')];
  if (s.threadId) args.push(s.threadId);
  args.push('-');
  const input = (s.threadId ? REMIND : RULES) + '\n\n' + (opts.from ? `Поручение от: ${opts.from}\n\n` : '') + prompt;

  fs.mkdirSync(dirOf(id), { recursive: true });
  try {
    fs.rmSync(path.join(dirOf(id), 'last.txt'), { force: true });
  } catch {}
  const errLog = path.join(dirOf(id), 'stderr.log');
  let errFd = 'ignore';
  try {
    if (fs.existsSync(errLog) && fs.statSync(errLog).size > 256 * 1024) fs.renameSync(errLog, errLog + '.1');
    errFd = fs.openSync(errLog, 'a');
  } catch {}
  const child = kimi
    ? spawn('/usr/bin/sandbox-exec', ['-f', path.join(tmp, '.sandbox.sb'), KIMI_BIN, ...kimiArgs], { cwd: kimiCwd, env: kimiEnv, detached: true, stdio: ['ignore', 'pipe', errFd] })
    : spawn('codex', args, { cwd: rec.p.cwd, env: cleanEnv(), detached: true, stdio: ['pipe', 'pipe', errFd] });
  const startedAt = Date.now();
  saveState(id, { ...s, status: 'busy', pid: child.pid, pgid: child.pid, startedAt, since: startedAt, prompt: prompt.slice(0, 500), error: null, usage: { ...u, runs: u.runs + 1 } });
  hist(id, { who: 'you', at: startedAt, text: prompt.slice(0, 4000), from: opts.from || null });
  const timer = setTimeout(() => stop(id, 'таймаут'), c.timeoutMin * 60 * 1000);
  live.set(id, { child, timer });
  let buf = '';
  let threadId = s.threadId || null;
  let lastMsg = '';
  let failed = null;
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const o = parseLine(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (!o) continue;
      if (kimi) {
        // stream-json Kimi: id сессии и последний текст ассистента, терпимо к схеме
        const sid = o.session_id || o.sessionId || (o.session && (o.session.id || o.session)) || null;
        if (sid && typeof sid === 'string' && sid !== threadId) {
          threadId = sid;
          saveState(id, { ...state(id), threadId });
        }
        const role = o.role || (o.message && o.message.role);
        const content = o.content ?? (o.message && o.message.content);
        if (role === 'assistant' || o.type === 'assistant' || o.type === 'text' || o.type === 'result') {
          const txt = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((x) => x && typeof x.text === 'string').map((x) => x.text).join('') : typeof o.text === 'string' ? o.text : typeof o.result === 'string' ? o.result : '';
          if (txt) lastMsg = txt;
        }
        continue;
      }
      if (o.type === 'thread.started' && o.thread_id) {
        threadId = o.thread_id;
        saveState(id, { ...state(id), threadId });
      } else if (o.type === 'item.completed' && o.item && o.item.type === 'agent_message' && typeof o.item.text === 'string') lastMsg = o.item.text;
      else if (o.type === 'turn.failed' || o.type === 'error') failed = String((o.error && o.error.message) || o.message || 'ошибка Codex').slice(0, 300);
    }
  });
  if (!kimi) {
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  }
  let done = false;
  let answered = false;
  const answer = (r) => {
    if (answered) return;
    answered = true;
    cb(r);
  };
  const rmTmp = () => {
    if (tmp) {
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch {}
    }
  };
  const closeFd = () => {
    rmTmp();
    if (typeof errFd === 'number') {
      try {
        fs.closeSync(errFd);
      } catch {}
      errFd = 'ignore';
    }
  };
  child.on('spawn', () => answer({ ok: true }));
  child.on('error', (e) => {
    if (done) return;
    done = true;
    closeFd();
    hist(id, { who: 'agent', at: Date.now(), text: '⚠ не запустился: ' + e.message });
    finish(id, { error: 'не запустился: ' + e.message });
    answer({ ok: false, error: e.message });
  });
  child.on('close', (code) => {
    if (done) return;
    done = true;
    closeFd();
    let reply = lastMsg;
    try {
      reply = fs.readFileSync(path.join(dirOf(id), 'last.txt'), 'utf8').trim() || lastMsg;
    } catch {}
    if (kimi) reply = maskKimi(reply);
    const st = state(id);
    const killed = st.stopped;
    const err = killed ? st.stopped : failed || (code ? 'код выхода ' + code : null);
    if (reply) hist(id, { who: 'agent', at: Date.now(), text: reply.slice(0, 8000) });
    else if (err) hist(id, { who: 'agent', at: Date.now(), text: '⚠ ' + err });
    finish(id, { threadId, reply: reply ? { text: reply.slice(0, 8000), at: Date.now() } : null, error: err, stopped: null });
    if (opts.onDone) {
      try {
        opts.onDone(err ? { ok: false, error: err } : { ok: true, text: (reply || '').split('\n')[0].slice(0, 300) });
      } catch {}
    }
  });
}

// stop убивает всю группу процессов
function stop(id, why) {
  const s = state(id);
  const pgid = s.pgid;
  if (!pgid) return false;
  if (!live.has(id) && !isOurs(pgid, s.startedAt || 0)) return false;
  saveState(id, { ...s, stopped: why || 'остановлен' });
  const kids = descendants(pgid);
  killTree(pgid, kids, 'SIGTERM');
  setTimeout(() => {
    if (!live.has(id) || state(id).pgid !== pgid) return; // уже закрылся — SIGKILL не шлём (pid мог уйти чужому)
    killTree(pgid, kids, 'SIGKILL');
  }, 4000).unref();
  return true;
}

// при старте офиса: живые осиротевшие — дочистить, мёртвые — пометить fail
function recover() {
  for (const { id } of people()) {
    const s = state(id);
    if (s.status !== 'busy' || live.has(id)) continue;
    if (s.pgid && alive(s.pgid) && isOurs(s.pgid, s.startedAt || 0)) killTree(s.pgid, descendants(s.pgid), 'SIGKILL');
    saveState(id, { ...s, status: 'idle', pid: null, pgid: null, since: Date.now(), error: 'офис перезапускался во время запуска', stopped: null });
    hist(id, { who: 'agent', at: Date.now(), text: '⚠ запуск прерван перезапуском офиса' });
  }
}

function chat(id) {
  if (!safeId(id)) return [];
  try {
    return fs
      .readFileSync(path.join(dirOf(id), 'history.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-200)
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

// объекты «сотрудников» для /agents — без pid-зависимостей Claude
function list() {
  const c = conf();
  return people().filter(({ p }) => (p.runtime === 'kimi' ? c.kimiEnabled : c.enabled)).map(({ id, p }) => {
    const kimi = p.runtime === 'kimi';
    const s = state(id);
    const u = usageOf(s);
    const busy = s.status === 'busy' && (live.has(id) || (s.pgid && alive(s.pgid) && isOurs(s.pgid, s.startedAt || 0)));
    return {
      id,
      runtime: p.runtime,
      outsourcer: true,
      pid: busy ? s.pid : null,
      name: kimi ? 'Kimi' : 'Codex', // вторая строка плашки на столе: на каком агенте работает (имя — из people)
      peer: null,
      kind: 'outsource',
      cwd: p.cwd || '',
      status: busy ? 'busy' : 'idle',
      tool: busy ? (kimi ? 'Kimi работает' : 'Codex работает') : null,
      since: s.since || s.startedAt || Date.now(),
      startedAt: s.startedAt || 0,
      prompt: s.prompt ? { text: s.prompt, at: s.startedAt || 0 } : null,
      reply: s.reply || null,
      error: s.error || null,
      needsYou: false,
      holding: false,
      quiet: false,
      msgs: [],
      subs: [],
      crons: null,
      guests: [],
      stats: null,
      usage: { runs: u.runs, ms: u.ms, limit: kimi ? c.kimiDailyRuns : c.dailyRuns },
      problem: cwdProblem(p.cwd) || (hasLogin(p.runtime) ? null : kimi ? NO_KIMI : NO_LOGIN),
      net: kimi ? c.kimiWeb.includes(id) : c.netAllowed.includes(id), // решение владельца (outsourcers.json: netAllowed / kimiWeb), переключателя нет
      version: kimi ? '2.5.3' : CODEX_VERSION,
    };
  });
}

// найм: запись в people.json + своя папка ~/.agent-office/outsource/<slug>
function hire({ name, dept, runtime }) {
  const kimi = runtime === 'kimi';
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!name) return { ok: false, error: 'нужно имя' };
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  const slug = (ascii ? ascii + '-' : '') + crypto.randomBytes(3).toString('hex'); // id только латиницей, имя храним отдельно
  const id = (kimi ? 'kimi-' : 'codex-') + slug;
  if (kimi && !conf().kimiEnabled) return { ok: false, error: 'Kimi-сотрудники выключены (outsourcers.json: kimiEnabled)' };
  if (people().some((x) => x.id === id) || readJson(PEOPLE, {})[id]) return { ok: false, error: 'такой аутсорсер уже есть' };
  const cwd = path.join(OUT_ROOT, slug);
  fs.mkdirSync(cwd, { recursive: true });
  require('./people').savePerson(id, { name, title: kimi ? 'Аутсорсер · Kimi' : 'Аутсорсер · Codex', dept: dept || 'Аутсорсеры', runtime: kimi ? 'kimi' : 'codex', category: 'outsourcer', cwd });
  return { ok: true, id, cwd };
}

module.exports = { maskKimi, piiKind, hire, enabled, conf, list, chat, submit, stop, recover, people, cwdProblem, parseLine, CODEX_VERSION };
