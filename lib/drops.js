// Файлы, брошенные на агента: сохраняем в ~/.agent-office/drops/<дата>/ и отдаём путь —
// путь дописывается к команде, агент сам откроет файл.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office', 'drops');
const MAX_BYTES = 25 * 1024 * 1024;

function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^[.\s]+/, '').slice(-80);
  return base || 'file';
}

// buf — Buffer; возвращает абсолютный путь сохранённого файла
function saveDrop(name, buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('пустой файл');
  if (buf.length > MAX_BYTES) throw new Error('файл больше 25 МБ');
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const day = path.join(DIR, `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  fs.mkdirSync(day, { recursive: true });
  const stamp = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
  const file = path.join(day, `${stamp}-${safeName(name)}`);
  fs.writeFileSync(file, buf, { flag: 'wx' });
  return file;
}

module.exports = { saveDrop, MAX_BYTES };
