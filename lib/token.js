// Секрет для ссылок vscode://agent-office.agent-office/send — чтобы вставлять текст во вкладки агентов
// мог только наш офис, а не любой сайт. Лежит в ~/.agent-office/token, читать может только владелец.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(os.homedir(), '.agent-office', 'token');

function readToken() {
  try {
    const t = fs.readFileSync(FILE, 'utf8').trim();
    return /^[0-9a-f]{32}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

function ensureToken() {
  const t = readToken();
  if (t) return t;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const fresh = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(FILE, fresh, { mode: 0o600 });
  return fresh;
}

module.exports = { readToken, ensureToken };
