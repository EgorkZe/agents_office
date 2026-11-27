// Группы вкладок Claude Code лежат в его globalState — общей базе состояния VS Code.
// Своего API для них нет, поэтому читаем базу только на чтение через sqlite3.
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');

const DEFAULT_DB = path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'User', 'globalStorage', 'state.vscdb');

// cb(Map: sessionId -> { name, order }); группы папки root идут первыми.
function readGroups(stateDb, root, cb) {
  const sql = "select value from ItemTable where key='Anthropic.claude-code'";
  execFile('sqlite3', ['-readonly', stateDb || DEFAULT_DB, sql], { timeout: 4000, maxBuffer: 8 << 20 }, (err, out) => {
    if (err) return;
    try {
      const state = JSON.parse(out);
      const mine = 'sessionGroups:' + (root || '');
      const keys = Object.keys(state).filter((k) => k.startsWith('sessionGroups:'));
      keys.sort((a, b) => (b === mine) - (a === mine));
      const map = new Map();
      let order = 0;
      for (const k of keys)
        for (const g of state[k] || []) {
          order++;
          for (const id of g.sessionIds || []) if (!map.has(id)) map.set(id, { name: g.name, order });
        }
      // «закончил, а ты ещё не смотрел»: Claude Code хранит такие вкладки в sessionUnread:<папка>
      map.unread = new Set();
      for (const k of Object.keys(state)) if (k.startsWith('sessionUnread:')) for (const id of state[k] || []) map.unread.add(id);
      cb(map);
    } catch {}
  });
}

// people — настройки из офиса: отдел, выбранный при найме, важнее группы вкладок
function applyGroups(agents, groupOf, people) {
  // уволенных в офисе не показываем (их вкладка может ещё работать — вернуть можно в «Кадрах»)
  if (people) agents = agents.filter((a) => !(people[a.id] && people[a.id].fired));
  const orderOf = new Map();
  for (const v of groupOf.values()) if (!orderOf.has(v.name)) orderOf.set(v.name, v.order);
  for (const a of agents) {
    a.unread = !!(groupOf.unread && groupOf.unread.has(a.id));
    const g = groupOf.get(a.id);
    const own = people && people[a.id] && people[a.id].dept;
    a.group = own || (g ? g.name : null);
    a.groupOrder = own ? (orderOf.has(own) ? orderOf.get(own) : 5e8) : g ? g.order : 1e9;
  }
  agents.sort((a, b) => a.groupOrder - b.groupOrder);
  return agents;
}

module.exports = { readGroups, applyGroups };
