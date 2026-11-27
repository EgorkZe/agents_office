// Диктовка поручений: браузер пишет WAV (16 кГц, моно) → здесь расшифровка мультимодальной моделью через OpenRouter.
// Модель принимает звук частью input_audio.
// google/gemini-2.5-flash-lite, звук частью input_audio, просим ровно текст, числа — цифрами.
// Ключ: переменная окружения OPENROUTER_API_KEY или ~/.agent-office/openrouter.json { "key": "...", "model": "..." }.
// Ключ заводит владелец сам; без ключа офис распознаёт речь средствами браузера.
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(os.homedir(), '.agent-office', 'openrouter.json');
const MAX_BYTES = 6 << 20; // ~3 минуты WAV 16 кГц — длиннее поручение не диктуют
const DEFAULT_MODEL = 'google/gemini-2.5-flash-lite';

function conf() {
  let o = {};
  try {
    o = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
  } catch {}
  return { key: process.env.OPENROUTER_API_KEY || o.key || '', model: process.env.OFFICE_TRANSCRIBE_MODEL || o.model || DEFAULT_MODEL };
}
const ready = () => !!conf().key;

const SYSTEM =
  'Ты расшифровываешь надиктованное поручение сотруднику. Верни ТОЛЬКО текст сказанного, без кавычек, пояснений и заголовков. ' +
  'Числа, время, даты и суммы пиши цифрами (15:40, 790, 25.11). Названия продуктов, сервисов и имена пиши как принято (Git, JavaScript, Telegram). ' +
  'Расставь знаки препинания. Не переводи на другой язык, не исправляй смысл и ничего не добавляй. Если речи нет — верни пустую строку.';

// cb({ ok, text?, error? })
async function transcribe({ base64, format }, cb) {
  const { key, model } = conf();
  if (!key) return cb({ ok: false, error: 'нет ключа OpenRouter', nokey: true });
  if (typeof base64 !== 'string' || !base64) return cb({ ok: false, error: 'пустая запись' });
  if ((base64.length * 3) / 4 > MAX_BYTES) return cb({ ok: false, error: 'запись слишком длинная' });
  const fmt = ['wav', 'mp3', 'm4a', 'ogg', 'flac', 'aac'].includes(format) ? format : 'wav';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-Title': 'Agent Office' },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 2000,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: [{ type: 'text', text: 'Расшифруй запись.' }, { type: 'input_audio', input_audio: { data: base64, format: fmt } }] },
        ],
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return cb({ ok: false, error: 'OpenRouter: ' + String((j.error && j.error.message) || r.status).slice(0, 200) });
    const text = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '')
      .trim()
      .replace(/^["«»]+|["«»]+$/g, '')
      .trim();
    cb({ ok: true, text });
  } catch (e) {
    cb({ ok: false, error: e.name === 'AbortError' ? 'расшифровка не успела за минуту' : 'не достучался до OpenRouter: ' + String(e.message || e).slice(0, 160) });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { transcribe, ready };
