// Имена и внешность сотрудников: ~/.agent-office/people.json, ключ — id сессии.
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(process.env.AO_ROOT || path.join(os.homedir(), '.agent-office'), 'people.json');
const COLOR = /^#[0-9a-f]{6}$/i;
const LIMITS = { role: 9, style: 16, acc: 22, desk: 15, decor: 20, eyes: 14, brows: 12, mouth: 14, cheeks: 12, dye: 9, face: 7, top: 18, bottom: 14, smoke: 1 };

const fin = (v) => Number.isFinite(v) && v > 0;
const str = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
// own=true — из присланного объекта: поле есть, но undefined/null — значит «снять пометку»
function hrFields(src, own) {
  const out = {};
  const put = (k, v) => v !== undefined && (out[k] = v);
  if (own) for (const k of ['fired', 'firedHow', 'firedWhy', 'title', 'firedDept', 'intern', 'result', 'archived', 'thanks', 'prev', 'next', 'category', 'cwd', 'codexModel']) if (k in src && (src[k] === undefined || src[k] === null)) out[k] = undefined;
  if (fin(src.fired)) out.fired = Math.floor(src.fired);
  put('firedHow', src.firedHow === 'stop' || src.firedHow === 'hide' ? src.firedHow : undefined);
  put('firedWhy', str(src.firedWhy, 120));
  put('title', str(src.title, 80));
  put('firedDept', str(src.firedDept, 40));
  put('model', /^(sonnet|opus|haiku|fable)$/.test(src.model || '') ? src.model : undefined); // модель сотрудника (lib/models)
  // аутсорсеры (lib/outsource.js): без этих полей в whitelist человек тихо станет Claude-сотрудником
  if (src.runtime === 'codex' || src.runtime === 'kimi') out.runtime = src.runtime;
  put('category', src.category === 'outsourcer' ? 'outsourcer' : undefined);
  put('cwd', typeof src.cwd === 'string' && src.cwd.startsWith('/') && src.cwd.length < 300 ? src.cwd : undefined);
  put('codexModel', typeof src.codexModel === 'string' && /^[\w.:-]{1,40}$/.test(src.codexModel) ? src.codexModel : undefined);
  if (fin(src.modelSince)) out.modelSince = Math.floor(src.modelSince);
  if (src.archived === true) out.archived = true;
  // передача дел: предшественник / преемник (id сессий)
  put('prev', typeof src.prev === 'string' && src.prev.length < 120 ? src.prev : undefined);
  put('next', typeof src.next === 'string' && src.next.length < 120 ? src.next : undefined);
  if (src.intern && typeof src.intern === 'object') {
    const it = {};
    if (fin(src.intern.until)) it.until = Math.floor(src.intern.until);
    if (fin(src.intern.hiredAt)) it.hiredAt = Math.floor(src.intern.hiredAt);
    if (src.intern.untilDone === true) it.untilDone = true;
    out.intern = it;
  }
  // «спасибо» от владельца: последние 10
  if (Array.isArray(src.thanks)) out.thanks = src.thanks.filter((x) => x && typeof x.text === 'string' && fin(x.at)).slice(-10).map((x) => ({ text: x.text.slice(0, 80), at: Math.floor(x.at) }));
  if (src.result && typeof src.result === 'object' && typeof src.result.text === 'string') out.result = { text: src.result.text.slice(0, 8000), at: fin(src.result.at) ? src.result.at : 0 };
  return out;
}

function readPeople() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

// custom = null — сбросить к виду по умолчанию
function savePerson(id, custom) {
  if (typeof id !== 'string' || !id || id.length > 120) throw new Error('плохой id');
  const all = readPeople();
  // кадровые пометки (уволен, стажёр, итог) не теряются ни при «Сбросить», ни при правке внешности
  const hr = hrFields(all[id] || {});
  if (!custom) {
    if (Object.keys(hr).length) all[id] = hr;
    else delete all[id];
  } else {
    const c = { ...hr, ...hrFields(custom, true) };
    if (typeof custom.name === 'string' && custom.name.trim()) c.name = custom.name.trim().slice(0, 24);
    if (Number.isFinite(custom.seenAt) && custom.seenAt > 0) c.seenAt = Math.floor(custom.seenAt); // когда смотрел агента в офисе
    if (typeof custom.dept === 'string' && custom.dept.trim()) c.dept = custom.dept.replace(/\s+/g, ' ').trim().slice(0, 30);
    for (const k of ['skin', 'hair', 'hair2', 'shirt', 'pants', 'shoes', 'eyeColor']) if (COLOR.test(custom[k] || '')) c[k] = custom[k];
    for (const [k, max] of Object.entries(LIMITS))
      if (Number.isInteger(custom[k]) && custom[k] >= 0 && custom[k] <= max) c[k] = custom[k];
    for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
    if (Object.keys(c).length) all[id] = c;
    else delete all[id];
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, FILE);
  return all;
}

// дописать служебные поля (должность title) без пересборки внешности
function patchPerson(id, fields) {
  if (typeof id !== 'string' || !id || id.length > 120) return;
  const all = readPeople();
  all[id] = { ...(all[id] || {}), ...fields };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
  fs.renameSync(tmp, FILE);
}

module.exports = { readPeople, savePerson, patchPerson };
