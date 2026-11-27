// Автозапуск офиса (launchd local.agent-office): офис стартует сразу, агентов из ~/.agent-office/autostart-agents.json
// будят в фоне по 3 одновременно через lib/wake.wakeOne. Гонку с автоматикой офиса (календарь, precheck) закрывает
// замок на агента в wakeOne; живого агента wakeOne пропускает. Ждать демона Claude должны только воркеры.
const fs = require('fs'), os = require('os'), path = require('path'), { spawn, execFileSync } = require('child_process');
const OFFICE = __dirname;
const PROJ = path.join(os.homedir(), '.claude', 'projects');
const wake = require(path.join(OFFICE, 'lib', 'wake'));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const full = (short) => {
  for (const d of fs.readdirSync(PROJ)) {
    try { const f = fs.readdirSync(path.join(PROJ, d)).find((n) => n.startsWith(short) && n.endsWith('.jsonl')); if (f) return f.slice(0, -6); } catch {}
  }
};
(async () => {
  // офис стартует сразу, демон ему не нужен
  const child = spawn(process.execPath, ['preview.js', '--lan'], { cwd: OFFICE, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code == null ? 1 : code));
  log('офис запущен');
  // демон Claude и сеть поднимаются не сразу после входа
  for (let i = 0; i < 30; i++) {
    try { execFileSync(path.join(os.homedir(), '.local', 'bin', 'claude'), ['agents', '--json'], { timeout: 15000, stdio: 'ignore' }); break; } catch { await sleep(2000); }
  }
  const ids = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.agent-office', 'autostart-agents.json'), 'utf8'));
  const queue = ids.slice();
  const worker = async () => {
    for (let s; (s = queue.shift()); ) {
      const id = full(s);
      if (!id) { log(s, 'журнал не найден'); continue; }
      const r = await new Promise((res) => wake.wakeOne(id, res));
      log(s, JSON.stringify(r));
      if (!r.already) await sleep(500); // демону — передышка после реального подъёма; живых пропускаем без пауз
    }
  };
  await Promise.all([worker(), worker(), worker()]); // по 3 одновременно
  log('агенты подняты');
})();
