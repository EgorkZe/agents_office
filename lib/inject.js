// Доставка задачи фоновому агенту как ввода владельца, а не сообщения от другой сессии
// Офис вписывает ДОСЛОВНЫЙ текст владельца в сессию агента через
// `claude attach` — как если бы владелец набрал его в терминале агента. Директор только ходит по офису.
// Только для фоновых агентов (есть jobId). Агента, который ждёт ответа на вопрос/разрешение, не трогаем:
// вписанный текст ушёл бы в окно подтверждения.
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const busy = new Set(); // jobId, в которые сейчас вписываем
function claudeBin() {
  for (const p of [path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) if (fs.existsSync(p)) return p;
  return 'claude';
}

// cb({ ok, error, exact, how: 'typed' })
function inject({ jobId, status, text }, cb) {
  text = String(text || '').trim();
  if (!/^[A-Za-z0-9-]{4,64}$/.test(String(jobId || ''))) return cb({ ok: false, error: 'это не фоновый агент' });
  if (!text) return cb({ ok: false, error: 'пустая задача' });
  if (text.length > 100000) return cb({ ok: false, error: 'слишком длинный текст' });
  if (status === 'waiting') return cb({ ok: false, error: 'агент ждёт твоего ответа на вопрос — открой его в Терминале (↗ Терминал), ответь, потом поручай' });
  if (busy.has(jobId)) return cb({ ok: false, error: 'в этого агента уже вписываю задачу — попробуй через пару секунд' });
  busy.add(jobId);
  const child = execFile('python3', ['-I', path.join(__dirname, 'inject_pty.py'), claudeBin(), jobId], { timeout: 30000 }, (err, out, errOut) => {
    busy.delete(jobId);
    if (err) return cb({ ok: false, error: 'не получилось вписать: ' + String(errOut || err.message || '').trim().slice(0, 160) });
    cb({ ok: true, exact: true, how: 'typed' });
  });
  child.stdin.end(text);
}

// Ответ в окне подтверждения/вопроса агента — как нажатие клавиши в его терминале.
// key: '1'..'9' (вариант по номеру) или 'esc' (отмена = «нет»). Только агенту, который ждёт ответа.
function answer({ jobId, status, key }, cb) {
  if (!/^[A-Za-z0-9-]{4,64}$/.test(String(jobId || ''))) return cb({ ok: false, error: 'это не фоновый агент' });
  if (status !== 'waiting') return cb({ ok: false, error: 'агент сейчас ничего не спрашивает' });
  const bytes = key === 'esc' ? '\x1b' : /^[1-9]$/.test(String(key)) ? String(key) : null;
  if (!bytes) return cb({ ok: false, error: 'неизвестный ответ' });
  if (busy.has(jobId)) return cb({ ok: false, error: 'уже отвечаю — секунду' });
  busy.add(jobId);
  const child = execFile('python3', ['-I', path.join(__dirname, 'inject_pty.py'), claudeBin(), jobId, 'raw'], { timeout: 30000 }, (err, out, errOut) => {
    busy.delete(jobId);
    if (err) return cb({ ok: false, error: 'не получилось ответить: ' + String(errOut || err.message || '').trim().slice(0, 160) });
    cb({ ok: true });
  });
  child.stdin.end(bytes);
}

// Что спрашивает агент — читаем с его экрана (claude logs): окно разрешения («1. Yes … N. No»)
// или вопрос с вариантами (AskUserQuestion: «Вопрос?», «1. Вариант / описание», «Enter to select»).
// Нужен экран, а не журнал: вопрос AskUserQuestion попадает в журнал только после ответа.
function promptOptions(jobId, cb) {
  if (!/^[A-Za-z0-9-]{4,64}$/.test(String(jobId || ''))) return cb({ ok: false, options: [] });
  execFile(claudeBin(), ['logs', jobId], { timeout: 15000, maxBuffer: 8 << 20 }, (err, out) => {
    if (err) return cb({ ok: false, options: [] });
    const txt = String(out)
      .replace(/\x1b\[\d+G/g, ' ')
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '\n')
      .replace(/\x1b[()][A-Z0-9]/g, '')
      .replace(/[ \t]+/g, ' ');
    // последнее окно: разрешение («Esc to cancel · Tab to amend») или вопрос («Enter to select»)
    const endQ = txt.lastIndexOf('Enter to select'), endP = txt.lastIndexOf('Esc to cancel');
    const end = Math.max(endQ, endP);
    if (end < 0) return cb({ ok: true, options: [] });
    const kind = endQ >= 0 && endQ >= endP - 200 ? 'question' : 'permission';
    const lines = txt.slice(Math.max(0, end - 5000), end).split('\n').map((l) => l.replace(/^[\s❯│]+|[\s│]+$/g, '')).filter(Boolean);
    // варианты с конца окна вверх: «N.» и подпись (на той же строке или следующей), описание — строка после подписи
    const opts = [];
    let firstIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const m = /^([1-9])\.\s*(.*)$/.exec(lines[i]);
      if (!m) continue;
      if (m[1] === '1') (opts.length = 0), (firstIdx = i); // новое окно — начинаем заново
      let label = m[2].trim(), desc = '';
      if (!label && lines[i + 1] && !/^[1-9]\./.test(lines[i + 1])) label = lines[++i];
      if (kind === 'question' && lines[i + 1] && !/^[1-9]\./.test(lines[i + 1]) && !/^[─—-]{3,}/.test(lines[i + 1])) desc = lines[i + 1];
      opts.push({ n: m[1], label: label.slice(0, 160), desc: desc.slice(0, 200) });
    }
    // служебные пункты вопроса Claude Code — не показываем
    const clean = opts.filter((o) => !/^(Type something|Chat about this)/i.test(o.label));
    let question = '';
    if (firstIdx > 0) for (let j = firstIdx - 1; j >= Math.max(0, firstIdx - 4); j--) if (/\?\s*$/.test(lines[j])) { question = lines[j]; break; }
    // окно разрешения: что именно просит — строки между верхней чертой окна и первым вариантом
    // («Tool use / Creates an isolated worktree…», «Bash command / <команда> / <описание> / Do you want to proceed?»)
    let ask = [];
    if (kind === 'permission' && firstIdx > 0) {
      let top = Math.max(0, firstIdx - 14);
      for (let j = firstIdx - 1; j >= top; j--) if (/^[─━]{8,}/.test(lines[j])) { top = j + 1; break; }
      ask = lines.slice(top, firstIdx).filter((l) => !/^[╌┄─━]{8,}/.test(l)).slice(-10).map((l) => l.slice(0, 300));
    }
    cb({ ok: true, kind, question: question.slice(0, 400), ask, options: clean.slice(0, 9) });
  });
}

module.exports = { inject, answer, promptOptions };
