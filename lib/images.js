// Картинки в чате офиса: вставленные в VS Code лежат в журнале как base64 — сохраняем их файлом
// в ~/.agent-office/chat-img; отдаём наружу только картинки и только из домашней и временных папок.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(os.homedir(), '.agent-office', 'chat-img');
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX = 25 * 1024 * 1024;

function saveInline(data, mediaType) {
  const ext = EXT[mediaType] || '.png';
  if (typeof data !== 'string' || !data || data.length > MAX * 1.4) return null;
  const name = crypto.createHash('sha1').update(data).digest('hex').slice(0, 20) + ext;
  const file = path.join(DIR, name);
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    }
    return file;
  } catch {
    return null;
  }
}

// путь можно показать, только если это картинка внутри домашней или временной папки
function safe(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
  const type = TYPES[path.extname(p).toLowerCase()];
  if (!type) return null;
  let real;
  try {
    real = fs.realpathSync(p);
    const st = fs.statSync(real);
    if (!st.isFile() || st.size > MAX) return null;
  } catch {
    return null;
  }
  const roots = [os.homedir(), '/private/tmp', '/tmp', '/private/var/folders', '/var/folders'];
  if (!roots.some((r) => real === r || real.startsWith(r + path.sep))) return null;
  return { file: real, type };
}

function dataUrl(p) {
  const s = safe(p);
  if (!s) return null;
  return 'data:' + s.type + ';base64,' + fs.readFileSync(s.file).toString('base64');
}

// уменьшенная копия для чата и листалки (рендеры бывают 3600×2800 и по 5 МБ — по мобильной сети это чёрные квадраты).
// Готовим один раз через встроенный в macOS sips и кладём в ~/.agent-office/thumbs; cb({ file, type } | null)
function thumb(p, w, cb) {
  const s = safe(p);
  if (!s) return cb(null);
  w = Math.max(64, Math.min(2400, Number(w) || 480));
  if (/gif$/i.test(s.type)) return cb(s); // анимацию не трогаем
  let st;
  try {
    st = fs.statSync(s.file);
  } catch {
    return cb(null);
  }
  const dir = path.join(os.homedir(), '.agent-office', 'thumbs');
  const key = require('crypto').createHash('sha1').update(s.file + '|' + st.mtimeMs + '|' + st.size + '|' + w).digest('hex');
  const out = path.join(dir, key + '.jpg');
  if (fs.existsSync(out)) return cb({ file: out, type: 'image/jpeg' });
  fs.mkdirSync(dir, { recursive: true });
  // миниатюры жмём сильнее (их много в ленте), среднюю копию для просмотра — мягче
  const q = w <= 480 ? '72' : '80';
  run(['-Z', String(w), '-s', 'format', 'jpeg', '-s', 'formatOptions', q, s.file, '--out', out], (err) => {
    if (err || !fs.existsSync(out)) return cb(s); // не вышло — отдаём оригинал
    cb({ file: out, type: 'image/jpeg' });
  });
}
// sips — по два за раз: лента с десятком рендеров не должна класть процессор
const jobs = [];
let running = 0;
function run(args, cb) {
  jobs.push({ args, cb });
  pump();
}
function pump() {
  while (running < 2 && jobs.length) {
    const { args, cb } = jobs.shift();
    running++;
    require('child_process').execFile('sips', args, { timeout: 30000 }, (err) => {
      running--;
      cb(err);
      pump();
    });
  }
}
// средняя копия для просмотра готовится заранее, пока чат грузит миниатюру: открыл — уже готово
const MED = 1280;
function warm(p) {
  thumb(p, MED, () => {});
}

module.exports = { thumb, warm, saveInline, safe, dataUrl, MED };
