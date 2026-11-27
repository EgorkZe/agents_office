// Голосовое управление: локальная расшифровка речи через whisper.cpp (whisper-server).
// Сервер whisper поднимается по требованию на 127.0.0.1 и гасится после 5 минут простоя.
// Звук не хранится и не логируется. Модель — ~/.agent-office/whisper/ggml-large-v3-turbo-q5_0.bin (ставит владелец).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const DIR = path.join(os.homedir(), '.agent-office', 'whisper');
const MODEL = process.env.OFFICE_WHISPER_MODEL || path.join(DIR, 'ggml-large-v3-turbo-q5_0.bin');
const PORT = 48918;
const IDLE_MS = 5 * 60 * 1000;
const MAX_BYTES = 2 << 20; // ~1 мин WAV 16 кГц моно
const MAX_QUEUE = 3;
const TIMEOUT_MS = 15000;
const PROMPT = process.env.OFFICE_WHISPER_PROMPT || 'Поручение агенту офиса: задача, проект, проверка, результат.';

let proc = null;
let starting = null;
let idleTimer = null;
let inflight = 0;

function bin() {
  if (process.env.OFFICE_WHISPER_BIN) return process.env.OFFICE_WHISPER_BIN;
  for (const p of ['/opt/homebrew/bin/whisper-server', '/usr/local/bin/whisper-server', path.join(DIR, 'whisper-server')]) if (fs.existsSync(p)) return p;
  const w = spawnSync('which', ['whisper-server'], { encoding: 'utf8' });
  return (w.stdout || '').trim() || '';
}
const status = () => ({ binary: !!bin(), model: fs.existsSync(MODEL), running: !!proc, queue: inflight });
const ready = () => !!bin() && fs.existsSync(MODEL);

function stop() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (proc) {
    try {
      proc.kill();
    } catch {}
    proc = null;
  }
}
const touch = () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => inflight === 0 && stop(), IDLE_MS);
  if (idleTimer.unref) idleTimer.unref();
};

async function alive() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1500) });
    return r.status < 500;
  } catch {
    return false;
  }
}

async function ensure() {
  if (proc && (await alive())) return;
  if (starting) return starting;
  starting = (async () => {
    stop();
    proc = spawn(bin(), ['-m', MODEL, '--host', '127.0.0.1', '--port', String(PORT), '-l', 'ru', '--prompt', PROMPT, '-nt'], { stdio: 'ignore' });
    const mine = proc;
    mine.on('exit', () => proc === mine && (proc = null));
    for (let i = 0; i < 60; i++) {
      if (await alive()) return;
      if (proc !== mine) throw new Error('whisper-server не запустился');
      await new Promise((r) => setTimeout(r, 500));
    }
    stop();
    throw new Error('whisper-server не поднялся за 30 секунд');
  })().finally(() => (starting = null));
  return starting;
}

// Модель на тишине и шуме выдаёт «субтитры» из обучающих данных — отбрасываем.
const HALLU = [
  /продолжение следует/i, /субтитры (сделал|создавал|подогнал|добавил)/i, /редактор субтитров/i, /корректор\s+[а-я]\.[а-я]/i,
  /спасибо за (просмотр|внимание)/i, /подписывайтесь на (канал|мой)/i, /ставьте лайк/i, /\bdimatorzok\b/i, /^\s*(\[[^\]]*\]|\([^)]*\)|♪+)\s*$/,
];
function clean(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (HALLU.some((re) => re.test(t))) return '';
  if (/^(.{1,12}?)(\s*\1){3,}$/i.test(t)) return ''; // зацикливание «да да да да»
  return t;
}

// wav — Buffer; cb({ ok, text?, error? })
async function transcribe(wav, cb) {
  if (!ready()) return cb({ ok: false, error: !bin() ? 'не установлен whisper-server (brew install whisper-cpp)' : 'нет модели ' + path.basename(MODEL), setup: true });
  if (!wav || wav.length < 1000) return cb({ ok: false, error: 'пустая запись' });
  if (wav.length > MAX_BYTES) return cb({ ok: false, error: 'запись слишком длинная' });
  if (inflight >= MAX_QUEUE) return cb({ ok: false, error: 'очередь расшифровки занята' });
  inflight++;
  try {
    await ensure();
    const fd = new FormData();
    fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'a.wav');
    fd.append('response_format', 'json');
    fd.append('temperature', '0');
    fd.append('language', 'ru');
    const r = await fetch(`http://127.0.0.1:${PORT}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return cb({ ok: false, error: 'whisper: ' + String(j.error || r.status).slice(0, 120) });
    cb({ ok: true, text: clean(j.text) });
  } catch (e) {
    cb({ ok: false, error: e.name === 'TimeoutError' ? 'расшифровка не успела за 15 с' : String((e && e.message) || e).slice(0, 160) });
  } finally {
    inflight--;
    touch();
  }
}

process.on('exit', stop);
module.exports = { transcribe, status, ready, stop, MAX_BYTES, clean };
