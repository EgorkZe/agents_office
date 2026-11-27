// Голосовые ответы: озвучка текста локальным VoiceStudio (OmniVoice), 127.0.0.1:3900.
// Текст не выходит с машины; wav и текст мы не пишем ни на диск, ни в логи.
// Бэкенд поднимаем по первому запросу, если порт свободен; гасим только тот процесс, который подняли сами (простой 10 мин, выход офиса).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PORT = 3900;
const BASE = `http://127.0.0.1:${PORT}`;
const PROJECT = path.join(os.homedir(), 'Library', 'Application Support', 'VoiceStudio', 'runtime', 'project');
const PY = path.join(PROJECT, '.venv', 'bin', 'python');
const IDLE_MS = 10 * 60 * 1000;
const START_TIMEOUT_MS = 120000;
const GEN_TIMEOUT_MS = 60000;
const CHUNK_MAX = 300; // знаков на один запрос синтеза
const TOTAL_MAX = 1500; // знаков на весь ответ
const QUEUE_MAX = 6;

// состояние общее для всех копий модуля (сервер перезагружает lib по mtime) — иначе потеряем свой процесс
const G = globalThis.__agentOfficeVoiceStudio || (globalThis.__agentOfficeVoiceStudio = { proc: null, hooked: false, idleTimer: null, starting: null, tail: Promise.resolve(), queued: 0 });
// дозаполняем поля: в globalThis может лежать G от прошлой копии модуля без новых полей
G.proc ??= null;
G.hooked ??= false;
G.idleTimer ??= null;
G.starting ??= null;
G.tail ??= Promise.resolve();
G.queued ??= 0;

const busy = (m) => Object.assign(new Error(m), { code: 503 });

function heavyRunning() {
  const r = spawnSync('pgrep', ['-ix', 'godot|blender'], { encoding: 'utf8' });
  return r.status === 0 && !!(r.stdout || '').trim();
}

// 'vs' — на порту VoiceStudio, 'other' — что-то чужое, 'none' — пусто
async function probe() {
  try {
    const r = await fetch(`${BASE}/v1/audio/voices`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return 'other';
    const j = await r.json().catch(() => null);
    return j && (Array.isArray(j.voices) || Array.isArray(j.data)) ? 'vs' : 'other';
  } catch (e) {
    return e && e.cause && e.cause.code === 'ECONNREFUSED' ? 'none' : e && e.name === 'TimeoutError' ? 'other' : 'none';
  }
}

function killOurs() {
  clearTimeout(G.idleTimer);
  G.idleTimer = null;
  const p = G.proc;
  G.proc = null;
  if (!p || !p.pid) return;
  try {
    process.kill(-p.pid, 'SIGTERM');
  } catch {}
  const t = setTimeout(() => {
    try {
      process.kill(-p.pid, 'SIGKILL');
    } catch {}
  }, 5000);
  if (t.unref) t.unref();
}
const touch = () => {
  clearTimeout(G.idleTimer);
  if (!G.proc) return;
  G.idleTimer = setTimeout(killOurs, IDLE_MS);
  if (G.idleTimer.unref) G.idleTimer.unref();
};

async function ensure() {
  const st = await probe();
  if (st === 'vs') return;
  if (st === 'other') throw busy('порт 3900 занят не VoiceStudio');
  if (G.starting) return G.starting;
  G.starting = (async () => {
    if (!fs.existsSync(PY)) throw busy('VoiceStudio не установлен');
    if (heavyRunning()) throw busy('озвучка занята: идёт Godot или Blender');
    G.proc = spawn(PY, ['-m', 'uvicorn', 'main:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', String(PORT)], {
      cwd: PROJECT,
      stdio: 'ignore',
      detached: true, // своя группа процессов — гасим её целиком
    });
    const mine = G.proc;
    mine.on('exit', () => G.proc === mine && (G.proc = null));
    mine.on('error', () => G.proc === mine && (G.proc = null));
    const t0 = Date.now();
    while (Date.now() - t0 < START_TIMEOUT_MS) {
      if ((await probe()) === 'vs') return touch();
      if (G.proc !== mine) throw busy('VoiceStudio не запустился');
      await new Promise((r) => setTimeout(r, 1000));
    }
    killOurs();
    throw busy('VoiceStudio не поднялся за 2 минуты');
  })().finally(() => (G.starting = null));
  return G.starting;
}

// Чистка «для слуха»: убираем то, что нельзя прочитать вслух, и всё похожее на секреты, адреса и ссылки.
function clean(text) {
  let t = String(text || '');
  t = t.replace(/(^|\n)[ \t]*(\*\*)?Вопросы:[\s\S]*$/i, ' '); // хвост «Вопросы:» — для чата
  t = t.replace(/```[\s\S]*?```/g, ' ');
  t = t.replace(/`[^`]*`/g, ' ');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  t = t.replace(/https?:\/\/\S+/gi, ' ');
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ' ');
  t = t.replace(/(?:~|\.{0,2})?\/(?:[\w.@-]+\/)+[\w.@-]*/g, ' '); // пути
  t = t.replace(/\b[0-9a-f]{16,}\b/gi, ' ');
  t = t.replace(/[A-Za-z0-9_-]{24,}/g, ' ');
  t = t.replace(/^\s*\|.*\|\s*$/gm, ' '); // таблицы
  t = t.replace(/^\s{0,3}#{1,6}\s*/gm, '').replace(/^\s*[-*•]\s+/gm, '').replace(/^\s*\d+[.)]\s+/gm, '');
  t = t.replace(/[*_~>#|]+/g, ' ').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}️]/gu, ' ');
  return t.replace(/\s+/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
}

// -> { chunks: [...], more: bool } — фразы до CHUNK_MAX знаков, всего до TOTAL_MAX; more — часть осталась только в чате
function plan(text) {
  const t = clean(text);
  const sentences = t.match(/[^.!?…]+[.!?…]*\s*/g) || (t ? [t] : []);
  const chunks = [];
  let total = 0;
  let more = false;
  let cur = '';
  const push = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = '';
  };
  for (let s of sentences) {
    s = s.trim();
    if (!s) continue;
    while (s.length > CHUNK_MAX) {
      const cut = s.lastIndexOf(' ', CHUNK_MAX);
      const head = s.slice(0, cut > 40 ? cut : CHUNK_MAX);
      s = s.slice(head.length).trim();
      if (total + head.length > TOTAL_MAX) return push(), { chunks, more: true };
      push();
      chunks.push(head);
      total += head.length;
    }
    if (total + s.length > TOTAL_MAX) {
      more = true;
      break;
    }
    if ((cur + ' ' + s).length > CHUNK_MAX) push();
    cur += (cur ? ' ' : '') + s;
    total += s.length;
  }
  push();
  return { chunks, more };
}

// text — один кусок (после plan); cb(code, { ok, wav?, error? })
function speak(text, cb) {
  const t = clean(text).slice(0, CHUNK_MAX + 100);
  if (t.length < 2) return cb(200, { ok: false, error: 'нечего озвучивать' });
  if (G.queued >= QUEUE_MAX) return cb(503, { ok: false, error: 'очередь озвучки занята' });
  G.queued++;
  G.tail = G.tail
    .then(async () => {
      if (heavyRunning()) {
        killOurs();
        throw busy('озвучка занята: идёт Godot или Blender');
      }
      await ensure();
      const r = await fetch(`${BASE}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'omnivoice', input: t, language: 'ru', voice: 'default', response_format: 'wav', speed: 1.0 }),
        signal: AbortSignal.timeout(GEN_TIMEOUT_MS),
      });
      if (!r.ok) throw busy('VoiceStudio: ' + r.status);
      cb(200, { ok: true, wav: Buffer.from(await r.arrayBuffer()) });
    })
    .catch((e) => cb(e && e.code === 503 ? 503 : 200, { ok: false, error: e && e.name === 'TimeoutError' ? 'озвучка не успела за 60 с' : String((e && e.message) || e).slice(0, 160) }))
    .finally(() => {
      G.queued--;
      touch();
    });
}

const status = () => ({ installed: fs.existsSync(PY), ours: !!G.proc, queue: G.queued });

if (!G.hooked) {
  G.hooked = true;
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => (G.kill && G.kill(), setTimeout(() => process.exit(0), 6000).unref()));
  process.on('exit', () => {
    const p = G.proc;
    if (p && p.pid)
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {}
  });
}
G.kill = killOurs;
module.exports = { speak, plan, clean, status, killOurs };
