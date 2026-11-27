// Проверки по пользовательскому конфигу ~/.agent-office/prechecks.json (по умолчанию []).
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office');
const CONF = path.join(DIR, 'prechecks.json');
const STATE = path.join(DIR, 'precheck-state.json');
const FAIL_ALERT = 6; // столько падений подряд — отдаём агенту, пусть разберётся и скажет владельцу

const readJson = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const conf = () => {
  const c = readJson(CONF, []);
  return Array.isArray(c) ? c : [];
};
function saveState(s) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = STATE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
  fs.renameSync(tmp, STATE);
}
// Пользовательские проверки подключаются явно; встроенных аккаунтов нет.
const CHECKS = {};
let running = false;
// раз в минуту: кому пора — проверить; нашлось новое — поручение агенту
// deps: { agents, people, queueAdd(m), qItems(), wake(id, cb), sleepers() }
async function tick(deps) {
  if (running) return;
  running = true;
  try {
    const state = readJson(STATE, {});
    const now = new Date();
    for (const c of conf()) {
      if (!c || !c.id || !c.agent || !c.prompt) continue;
      const st = (state[c.id] = state[c.id] || { seen: [], fails: 0, at: 0 });
      if (Date.now() - st.at < (c.every || 10) * 60e3) continue;
      const [from, to] = c.night || [0, 8];
      if (now.getHours() >= from && now.getHours() < to) continue;
      st.at = Date.now();
      const found = [], keys = [], errors = [];
      for (const name of c.checks || []) {
        if (!CHECKS[name]) continue;
        try {
          const r = await CHECKS[name](st);
          const fresh = r.keys.map((k, i) => [k, r.lines[i]]).filter(([k]) => !st.seen.includes(k));
          for (const [k, l] of fresh) keys.push(k), found.push(l);
        } catch (e) {
          errors.push(String(e.message || e).slice(0, 200));
        }
      }
      st.fails = errors.length ? st.fails + 1 : 0;
      st.lastErrors = errors;
      st.lastFound = found.slice(0, 20);
      // первый запуск: что уже висит, агент видел на своей прошлой проверке — только запоминаем
      if (!st.primed) {
        st.primed = true;
        st.seen = [...st.seen, ...keys].slice(-500);
        continue;
      }
      const alert = st.fails === FAIL_ALERT;
      if (!found.length && !alert) continue;
      // отдать агенту: найти его (живого или спящего) по имени в офисе
      const nameOf = (a) => (deps.people[a.id] && deps.people[a.id].name) || a.name;
      const live = deps.agents.find((a) => nameOf(a) === c.agent || a.peer === c.agent);
      const sleeper = live ? null : (deps.sleepers() || []).find((s) => s.name === c.agent);
      const id = live ? live.id : sleeper && sleeper.id;
      if (!id) {
        st.lastErrors = [...errors, 'агент «' + c.agent + '» не найден в офисе'];
        continue;
      }
      // уже стоит в очереди такое же поручение — не дублируем, новое увидит при выполнении
      if ((deps.qItems() || []).some((i) => i.precheck === c.id && (i.state === 'wait' || i.state === 'sending'))) continue;
      st.seen = [...st.seen, ...keys].slice(-500);
      const note = found.length
        ? '\n\nОфис заметил новое (проверка скриптом, без тебя):\n- ' + found.slice(0, 15).join('\n- ')
        : '\n\nОфис не смог проверить скриптами ' + FAIL_ALERT + ' раз подряд: ' + errors.join('; ') + '. Проверь сам и, если сломано, скажи владельцу.';
      const give = () => deps.queueAdd({ op: 'add', agent: id, agentName: c.agent, precheck: c.id, text: c.prompt + note });
      if (live) give();
      else deps.wake(id, () => give());
    }
    saveState(state);
  } catch {
  } finally {
    running = false;
  }
}

function status() {
  return { conf: conf(), state: readJson(STATE, {}) };
}

module.exports = { tick, status, CHECKS };
