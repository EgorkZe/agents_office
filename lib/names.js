// Уникальные адреса агентов. Должности в отделах повторяются (два «Разработчика»), и агенты путали, кому писать.
// Поэтому сессия фонового агента называется его личным именем из people.json («Агент»): это адрес для SendMessage
// и строка в ListAgents. Должность офис хранит в people.json (title) и показывает как раньше.
// Переименование — командой /rename, которую офис вписывает в сессию так же, как поручения владельца (lib/inject).
const tried = new Map(); // id -> когда последний раз пробовали переименовать

// должность для показа: сессия уже названа личным именем — берём title из people.json
function applyRoles(list, people) {
  for (const a of list) {
    const p = people[a.id];
    if (p && p.title && p.name && a.peer === p.name) a.name = p.title;
  }
  return list;
}

// переименовать свободных фоновых агентов, у которых сессия ещё называется должностью; возвращает, скольких начали
function ensure(list, people, { inject, patch }) {
  let n = 0;
  const now = Date.now();
  for (const a of list) {
    const p = people[a.id];
    if (!p || !p.name || a.kind !== 'bg' || !a.jobId || a.status !== 'idle') continue;
    const name = String(p.name).trim();
    if (a.peer === name || !/^[\p{L}\p{N}][\p{L}\p{N} .-]{0,23}$/u.test(name)) continue;
    if (list.some((x) => x.id !== a.id && (x.peer === name || x.name === name))) continue; // имя занято — не трогаем
    if (now - (tried.get(a.id) || 0) < 10 * 60e3) continue;
    tried.set(a.id, now);
    if (!p.title && a.name && a.name !== name) patch(a.id, { title: a.name });
    inject({ jobId: a.jobId, status: 'idle', text: '/rename ' + name }, () => {});
    n++;
  }
  return n;
}

// должность спящего агента: title из people.json, иначе последнее имя сессии из журнала (agent-name — до переименования это должность)
const fs = require('fs');
const os = require('os');
const path = require('path');
const roleCache = new Map(); // id -> { mtimeMs, role }
function roleOf(id, people) {
  const p = people[id] || {};
  if (p.title) return p.title;
  const proj = path.join(os.homedir(), '.claude', 'projects');
  let dirs = [];
  try {
    dirs = fs.readdirSync(proj);
  } catch {}
  for (const d of dirs) {
    const file = path.join(proj, d, id + '.jsonl');
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      continue;
    }
    const c = roleCache.get(id);
    if (c && c.mtimeMs === st.mtimeMs) return c.role;
    let role = null;
    try {
      const len = Math.min(st.size, 4 << 20);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, buf, 0, len, st.size - len);
      fs.closeSync(fd);
      const re = /"type":"agent-name","agentName":"((?:[^"\\]|\\.)*)"/g;
      let m;
      while ((m = re.exec(buf.toString('utf8')))) {
        const n = JSON.parse('"' + m[1] + '"');
        if (n !== p.name) role = n; // последнее имя, которое не личное — это должность
      }
    } catch {}
    roleCache.set(id, { mtimeMs: st.mtimeMs, role });
    return role;
  }
  return null;
}

// спящие сотрудники (место в офисе есть, процесса нет) — для «Кто есть кто»: { id, name: должность, group, asleep }
function sleepersForRoster(people) {
  const out = [];
  for (const s of require('./wake').sleepers()) {
    const role = roleOf(s.id, people);
    if (role && people[s.id] && people[s.id].name) out.push({ id: s.id, name: role, group: s.dept, asleep: true });
  }
  return out;
}

module.exports = { applyRoles, ensure, roleOf, sleepersForRoster };
