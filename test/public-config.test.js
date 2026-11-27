// Изолированные проверки публичных настроек, без CLI моделей и сети.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-office-test-'));
const originalHome = os.homedir;
const originalExec = childProcess.execFile;
const originalRoot = process.env.AO_ROOT;
process.env.AO_ROOT = path.join(home, '.agent-office');
os.homedir = () => home;
childProcess.execFile = (...args) => {
  args.at(-1)(new Error('CLI отключён в тесте'), '');
  return { stdin: { end() {} } };
};

try {
  const configDir = path.join(home, '.agent-office');
  const configFile = path.join(configDir, 'departments.json');
  let dirs = require('../lib/deptdirs');
  assert.deepStrictEqual(Object.keys(dirs.sets()), ['Разработка', 'Дизайн', 'Маркетинг']);
  dirs.ensureAll();
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const workspace = path.join(home, 'projects');
  const library = path.join(home, 'skills');
  fs.mkdirSync(path.join(library, 'example'), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify({
    ...config, root: workspace, skillsLibrary: library, rules: 'Общее правило.',
    departments: { Команда: { slug: 'team', skills: ['example'], rules: 'Правило отдела.' } },
  }));
  delete require.cache[require.resolve('../lib/deptdirs')];
  dirs = require('../lib/deptdirs');
  const result = dirs.ensure('Команда');
  assert.strictEqual(result.dir, path.join(workspace, 'departments', 'team'));
  assert.strictEqual(result.memCopied, 0);
  assert.deepStrictEqual(result.skills, ['example']);
  assert.strictEqual(fs.readlinkSync(path.join(result.dir, '.claude', 'skills', 'example')), path.join(library, 'example'));
  dirs.syncRoster([{ id: 'test', name: 'Разработчик', group: 'Команда' }], { test: { name: 'Агент 1' } });
  const instructions = fs.readFileSync(path.join(result.dir, 'CLAUDE.md'), 'utf8');
  for (const text of ['Агент 1', 'Общее правило.', 'Правило отдела.']) assert(instructions.includes(text));
  assert.strictEqual(dirs.setShared(true), 1);
  assert.strictEqual(dirs.setShared(false), 0);
  assert.strictEqual(dirs.renameDept('Команда', 'Новая команда'), result.dir);
  assert.deepStrictEqual(Object.keys(dirs.sets()), ['Новая команда']);
  assert(fs.readFileSync(path.join(result.dir, 'CLAUDE.md'), 'utf8').includes('«Новая команда»'));

  const office = require('../lib/office');
  const saved = office.saveOffice({ name: 'Пример', unknownFeature: true, layout: { depts: [] } });
  assert.strictEqual(saved.unknownFeature, undefined);
  assert.deepStrictEqual(office.readOffice(), saved);
  const precheck = require('../lib/precheck');
  assert.deepStrictEqual(precheck.status().conf, []);
  assert.deepStrictEqual(Object.keys(precheck.CHECKS), []);
  const dialogs = require('../lib/dialogs');
  const day = dialogs.todaySet();
  assert(day.duo.length && day.trio.length);
  assert(day.duo.every((dialog) => dialogs.okDialog(dialog, ['E', 'N'])));
  assert(day.trio.every((dialog) => dialogs.okDialog(dialog, ['E', 'N', 'D'])));
  console.log('ok: конфиг отделов, правила, скиллы, переименование, оформление, диалоги');
} finally {
  os.homedir = originalHome;
  childProcess.execFile = originalExec;
  if (originalRoot === undefined) delete process.env.AO_ROOT;
  else process.env.AO_ROOT = originalRoot;
  fs.rmSync(home, { recursive: true, force: true });
}
