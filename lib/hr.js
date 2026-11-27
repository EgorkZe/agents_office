// Отдел кадров: уволить сотрудника или отдел целиком, вернуть, перевести, взять стажёра на время.
// Пометки — в people.json: fired (когда), firedHow ('hide' — убран из офиса, вкладка работает; 'stop' — выключен),
// intern { until, untilDone, hiredAt } — стажёр; result — итог стажёра, когда он ушёл.
const people = require('./people');

function patch(id, fields) {
  const cur = people.readPeople()[id] || {};
  const next = { ...cur, ...fields };
  for (const k of Object.keys(fields)) if (fields[k] === undefined) next[k] = null; // null — «снять пометку»
  return people.savePerson(id, next);
}

// выключить процесс: фоновый — claude stop + rm, обычный — SIGINT (разговор остаётся на диске)
function switchOff(a, cb) {
  if (!a || !a.pid) return cb({ ok: true, note: 'уже не запущен' });
  if (a.kind === 'bg' && a.jobId) return require('./hire').fire(a.jobId, cb);
  require('./stopper').hardStop(a.pid, cb);
}

function fireOne(a, id, how, why, cb) {
  patch(id, {
    fired: Date.now(),
    firedHow: how === 'stop' ? 'stop' : 'hide',
    firedWhy: why || undefined,
    title: (a && a.name) || undefined,
    firedDept: (a && a.group) || undefined,
  });
  if (how === 'stop') switchOff(a, (r) => cb({ ok: r.ok !== false, error: r.error }));
  else cb({ ok: true });
}

// m: { op, id?, dept?, how? }; agents — текущий список (с отделами); cb({ ok, error, n })
function act(m, agents, cb) {
  // уволенные (убранные из офиса) в списке agents уже отфильтрованы — ищем и среди всех сессий
  const find = (id) => agents.find((x) => x.id === id) || require('./sessions').scan([], '').find((x) => x.id === id);
  if (m.op === 'fire') {
    if (!m.id || typeof m.id !== 'string') return cb({ ok: false, error: 'кого увольняем?' });
    return fireOne(find(m.id), m.id, m.how, null, cb);
  }
  if (m.op === 'fireDept') {
    const list = agents.filter((a) => a.pid && (a.group || 'Без отдела') === m.dept);
    if (!list.length) return cb({ ok: false, error: 'в отделе никого нет' });
    let left = list.length, errors = [];
    for (const a of list)
      fireOne(a, a.id, m.how, 'весь отдел «' + m.dept + '»', (r) => {
        if (!r.ok) errors.push((a.name || '') + ': ' + r.error);
        if (--left === 0) cb({ ok: !errors.length, n: list.length, error: errors.join('; ') || undefined });
      });
    return;
  }
  if (m.op === 'restore') return patch(m.id, { fired: undefined, firedHow: undefined, firedWhy: undefined, archived: undefined }), cb({ ok: true });
  if (m.op === 'archive') return patch(m.id, { archived: true }), cb({ ok: true });
  if (m.op === 'move') {
    const dept = String(m.dept || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    return patch(m.id, { dept: dept || undefined }), cb({ ok: true });
  }
  if (m.op === 'renameDept') {
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    const from = clean(m.from), to = clean(m.to);
    if (!from || !to) return cb({ ok: false, error: 'нужно новое название' });
    if (from === 'Без отдела') return cb({ ok: false, error: '«Без отдела» не переименовать — создай отдел и переведи туда' });
    if (from === to) return cb({ ok: true, n: 0 });
    const all = people.readPeople();
    const dd = require('./deptdirs');
    const taken = new Set([...agents.map((a) => a.group), ...Object.values(all).map((p) => p && p.dept), ...Object.keys(dd.sets())].filter(Boolean).map((x) => x.toLowerCase()));
    if (taken.has(to.toLowerCase()) && to.toLowerCase() !== from.toLowerCase()) return cb({ ok: false, error: 'отдел «' + to + '» уже есть' });
    // кто в отделе: запущенные (в том числе попавшие туда по группе вкладок), спящие на своих местах (ids из схемы), записанные в people
    const ids = new Set([...agents.filter((a) => a.group === from).map((a) => a.id), ...(Array.isArray(m.ids) ? m.ids.filter((x) => typeof x === 'string' && x.length < 120) : []), ...Object.keys(all).filter((id) => all[id] && all[id].dept === from)]);
    for (const id of ids) patch(id, { dept: to });
    for (const id of Object.keys(all)) if (all[id] && all[id].firedDept === from) patch(id, { firedDept: to });
    let dir = null, queued = 0;
    try {
      dir = dd.renameDept(from, to);
    } catch (e) {
      return cb({ ok: false, error: 'люди переведены, но папку отдела обновить не вышло: ' + e.message });
    }
    try {
      queued = require('./queue').renameDept(from, to);
    } catch {}
    return cb({ ok: true, n: ids.size, dir, queued });
  }
  if (m.op === 'thanks') {
    const text = String(m.text || 'Спасибо!').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Спасибо!';
    const p = people.readPeople()[m.id] || {};
    return patch(m.id, { thanks: [...(p.thanks || []), { text, at: Date.now() }].slice(-10) }), cb({ ok: true });
  }
  if (m.op === 'extend') {
    // продлить стажёра на час
    const p = people.readPeople()[m.id];
    if (!p || !p.intern) return cb({ ok: false, error: 'это не стажёр' });
    const base = Math.max(Date.now(), p.intern.until || 0);
    return patch(m.id, { intern: { ...p.intern, until: base + 3600 * 1000, untilDone: false } }), cb({ ok: true });
  }
  if (m.op === 'hireForever') {
    const p = people.readPeople()[m.id];
    if (!p || !p.intern) return cb({ ok: false, error: 'это не стажёр' });
    return patch(m.id, { intern: undefined }), cb({ ok: true });
  }
  // разбудить всех, кого демон выключил за час простоя
  if (m.op === 'wakeAll') return require('./wake').wakeAll(cb, typeof m.dept === 'string' ? m.dept.slice(0, 40) : null);
  if (m.op === 'sendHome') {
    // домой = выключить процесс; разговор остаётся на диске, из дома его зовёт wakeOne (в people.json ничего не помечаем)
    const a = find(String(m.id || ''));
    if (!a || !a.pid) return cb({ ok: false, error: 'не запущен' });
    return switchOff(a, (r) => cb({ ok: r.ok !== false, error: r.error }));
  }
  if (m.op === 'wakeOne') return require('./wake').wakeOne(String(m.id || ''), cb);
  // переезд по папкам отделов
  if (m.op === 'successor') return require('./handoff').successor(find(m.id), cb);
  if (m.op === 'deptDirs' || m.op === 'shared') {
    const dd = require('./deptdirs');
    if (m.op === 'shared') dd.setShared(!!m.on);
    let trust = {};
    try {
      trust = JSON.parse(require('fs').readFileSync(require('path').join(require('os').homedir(), '.claude.json'), 'utf8')).projects || {};
    } catch {}
    const depts = [...new Set([...Object.keys(dd.sets()), ...agents.map((a) => a.group).filter((g) => g && g !== 'Без отдела')])];
    const dirs = depts.map((d) => {
      const r = dd.ensure(d);
      return { dept: d, dir: r.dir, skills: r.skills.length, trusted: !!(trust[r.dir] && trust[r.dir].hasTrustDialogAccepted) };
    });
    return cb({ ok: true, dirs, shared: dd.sharedState() });
  }
  cb({ ok: false, error: 'неизвестная команда' });
}

// срок стажировки: 'done' — до конца задачи, '1h' / '3h', 'day' — до конца дня
function internTerms(term, now = Date.now()) {
  if (term === 'done') return { untilDone: true, until: now + 8 * 3600 * 1000, hiredAt: now };
  if (term === '1h') return { until: now + 3600 * 1000, hiredAt: now };
  if (term === '3h') return { until: now + 3 * 3600 * 1000, hiredAt: now };
  const d = new Date(now);
  d.setHours(23, 59, 0, 0);
  return { until: d.getTime(), hiredAt: now };
}

// найм (в том числе стажёра) с донастройкой, когда агент появится в реестре; scan() — свежий список агентов
function hire(m, scan, cb) {
  require('./hire').hire(m, (r) => {
    if (!r.ok) return cb(r);
    const t0 = Date.now();
    const look = () => {
      const a = scan().find((x) => x.jobId === r.jobId);
      if (a) {
        const custom = { ...(people.readPeople()[a.id] || {}) };
        if (m.dept) custom.dept = m.dept;
        if (m.nick) custom.name = m.nick;
        if (m.look && typeof m.look === 'object') Object.assign(custom, m.look);
        if (m.intern) custom.intern = internTerms(m.intern);
        if (m.dept || m.nick || m.look || m.intern) people.savePerson(a.id, custom);
        return cb({ ...r, id: a.id });
      }
      if (Date.now() - t0 > 15000) return cb(r);
      setTimeout(look, 700);
    };
    look();
  });
}

// стажёры уходят сами: по сроку или когда закончили задачу (и ты посмотрел результат, либо прошёл час)
const leaving = new Set();
function tick(agents) {
  const all = people.readPeople(), now = Date.now();
  for (const a of agents) {
    const p = all[a.id];
    if (!p || !p.intern || p.fired || leaving.has(a.id) || !a.pid) continue;
    const it = p.intern;
    let why = null;
    if (it.until && now > it.until) why = 'срок стажировки вышел';
    else if (it.untilDone && a.status === 'idle' && a.since > (it.hiredAt || 0) + 20000) {
      const idle = now - a.since;
      if ((idle > 2 * 60 * 1000 && !a.unread) || idle > 60 * 60 * 1000) why = 'задача выполнена';
    }
    if (!why) continue;
    leaving.add(a.id);
    const reply = a.reply && a.reply.text ? { text: String(a.reply.text).slice(0, 8000), at: a.reply.at } : undefined;
    patch(a.id, { result: reply });
    fireOne(a, a.id, 'stop', why, () => leaving.delete(a.id));
  }
}

module.exports = { act, hire, tick, internTerms };
