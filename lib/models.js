// Модель сотрудника хранится в people.json (model).
// Фонового агента офис перезапускает с выбранной моделью, пока он свободен.
const { execFile } = require('child_process');
const fs = require('fs');
const tried = new Map(); // id -> когда пробовали

const family = (m) => (/sonnet/.test(m || '') ? 'sonnet' : /haiku/.test(m || '') ? 'haiku' : /fable/.test(m || '') ? 'fable' : /opus/.test(m || '') ? 'opus' : '');

// list — агенты офиса (scan); вызывать раз в минуту. Возвращает, скольких начали перезапускать.
function ensure(list, people) {
  const w = require('./wake');
  let n = 0;
  const now = Date.now();
  for (const a of list) {
    const p = people[a.id] || {};
    if (!w.MODELS.test(p.model || '') || a.kind !== 'bg' || !a.jobId || a.status !== 'idle' || a.asleep) continue;
    if (p.modelSince && (a.startedAt || 0) >= p.modelSince - 5000) continue; // этот процесс уже запущен с --model
    const cur = family(a.stats && a.stats.model);
    if (cur === p.model) continue;
    if (now - (a.since || 0) < 2 * 60e3) continue; // только что закончил — дать дописать журнал
    if (now - (tried.get(a.id) || 0) < 15 * 60e3) continue;
    tried.set(a.id, now);
    const s = w.findSession(a.id);
    if (!s || !s.cwd || !fs.existsSync(s.cwd)) continue;
    n++;
    // stop + rm (разговор остаётся), потом resume: если сессия ещё числится в списке фоновых, resume делает
    // её копию с новым id (--fork-session), и офис теряет внешность, стол и модель сотрудника (проверено 15.11)
    const bin = w.claudeBin();
    execFile(bin, ['stop', a.jobId], { timeout: 30000 }, () =>
      execFile(bin, ['rm', a.jobId], { timeout: 30000 }, () =>
        setTimeout(() => execFile(bin, w.resumeArgs(a.id), { cwd: s.cwd, timeout: 60000, maxBuffer: 1 << 20 }, () => {}), 1500)
      )
    );
  }
  return n;
}

module.exports = { ensure, family };
