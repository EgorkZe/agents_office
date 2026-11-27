// «Нанять сотрудника»: новый агент Claude в фоне (claude --bg) в папке проекта.
// «Уволить»: claude stop + claude rm — только для фоновых агентов, которых нанял офис.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function claudeBin() {
  if (process.env.AO_CLAUDE_BIN) return process.env.AO_CLAUDE_BIN;
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'])
    if (fs.existsSync(p)) return p;
  return 'claude';
}
const MODELS = { default: null, opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

// cb({ ok, jobId, error })
function hire({ name, folder, task, model, mode }, cb) {
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  task = String(task || '').trim().slice(0, 8000);
  folder = String(folder || '').trim().replace(/^~(?=\/|$)/, os.homedir());
  if (!name) return cb({ ok: false, error: 'нужно имя' });
  if (!task) return cb({ ok: false, error: 'нужна первая задача' });
  let real;
  try {
    real = fs.realpathSync(folder);
    if (!fs.statSync(real).isDirectory()) throw new Error();
  } catch {
    return cb({ ok: false, error: 'папка не найдена' });
  }
  // Конфиг отделов может размещать рабочее пространство вне домашней папки.
  // Сравниваем реальные пути: домашняя папка тоже может быть символической ссылкой.
  const roots = [os.homedir(), require('./deptdirs').BASE].flatMap((root) => {
    try { return [fs.realpathSync(root)]; } catch { return []; }
  });
  if (!roots.some((root) => real === root || real.startsWith(root + path.sep)))
    return cb({ ok: false, error: 'папка должна быть внутри домашней или папки отделов' });
  const args = ['--bg', '-n', name];
  if (MODELS[model]) args.push('--model', MODELS[model]);
  if (mode === 'auto') args.push('--permission-mode', 'auto');
  args.push(task);
  execFile(claudeBin(), args, { cwd: real, timeout: 60000, maxBuffer: 1 << 20 }, (err, out, errOut) => {
    const text = String(out || '') + String(errOut || '');
    const m = /backgrounded\s*·\s*([0-9a-f]{6,})/i.exec(text);
    if (m) return cb({ ok: true, jobId: m[1] });
    if (/not trusted/i.test(text)) return cb({ ok: false, error: 'Claude ещё не доверяет этой папке. Один раз запусти claude в ней и прими запрос доверия.' });
    cb({ ok: false, error: (text.trim().split('\n').pop() || (err && err.message) || 'не запустился').slice(0, 200) });
  });
}

function fire(jobId, cb) {
  if (!/^[0-9a-f]{6,40}$/i.test(String(jobId || ''))) return cb({ ok: false, error: 'плохой id' });
  execFile(claudeBin(), ['stop', jobId], { timeout: 30000 }, () => {
    execFile(claudeBin(), ['rm', jobId], { timeout: 30000 }, (err, out, e2) => {
      cb(err ? { ok: false, error: String(e2 || err.message).slice(0, 200) } : { ok: true });
    });
  });
}

module.exports = { hire, fire };
