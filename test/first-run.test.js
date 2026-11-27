// HOME и AO_ROOT изолированы до загрузки модулей: реальные данные и CLI не используются.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

if (!process.argv.includes('--isolated')) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-first-run-'));
  try {
    const home = path.join(tmp, 'home');
    fs.mkdirSync(home);
    const r = spawnSync(process.execPath, [__filename, '--isolated'], {
      env: { ...process.env, HOME: home, AO_ROOT: path.join(tmp, 'office'), AO_CLAUDE_BIN: '', AO_HIRE_LOG: path.join(tmp, 'cli.jsonl') },
      encoding: 'utf8', timeout: 20000,
    });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout || String(r.error));
    process.stdout.write(r.stdout);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
} else {
  (async () => {
    assert.strictEqual(os.homedir(), process.env.HOME);
    const root = process.env.AO_ROOT;
    const people = require('../lib/people');
    const office = require('../lib/office');
    const sessions = require('../lib/sessions');
    const dirs = require('../lib/deptdirs');
    assert.deepStrictEqual(people.readPeople(), {});
    assert.deepStrictEqual(sessions.scan([], ''), []);
    assert.deepStrictEqual(require('../lib/wake').sleepers(), []);
    assert.strictEqual(office.readOffice().layout, undefined);
    assert(!fs.existsSync(root));

    assert.deepStrictEqual(dirs.catalog(), ['Разработка', 'Дизайн', 'Маркетинг']);
    assert.deepStrictEqual(fs.readdirSync(root), ['departments.json']);
    assert(!fs.existsSync(dirs.BASE));
    assert.deepStrictEqual(sessions.scan([], ''), []);
    fs.writeFileSync(path.join(root, 'departments.json'), JSON.stringify({ departments: { Команда: { slug: 'team', skills: [] } } }));
    assert.deepStrictEqual(dirs.catalog(), ['Команда']);
    const department = dirs.ensure('Команда').dir; // AO_ROOT намеренно вне HOME
    const bin = path.join(os.homedir(), '.local', 'bin', 'claude');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, '#!' + process.execPath + '\n' + [
      "const fs = require('fs');",
      "fs.appendFileSync(process.env.AO_HIRE_LOG, JSON.stringify({ bin: process.argv[1], args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');",
      "console.log('backgrounded · abc123');",
    ].join('\n'), { mode: 0o755 });
    const hire = require('../lib/hire');
    const call = (data) => new Promise((resolve) => hire.hire(data, resolve));
    const project = path.join(os.homedir(), 'project');
    fs.mkdirSync(project);
    const data = { name: '  Проверка  проекта ', folder: '~/project', task: 'Проверить проект', model: 'default', mode: 'ask' };
    assert.deepStrictEqual(await call(data), { ok: true, jobId: 'abc123' });
    let log = fs.readFileSync(process.env.AO_HIRE_LOG, 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(log[0].bin, bin);
    assert.strictEqual(log[0].cwd, fs.realpathSync(project));
    assert.deepStrictEqual(log[0].args, ['--bg', '-n', 'Проверка проекта', 'Проверить проект']);
    assert.strictEqual((await call({ ...data, task: '' })).ok, false);
    assert.strictEqual((await call({ ...data, folder: '~/missing' })).ok, false);
    const unrelated = path.join(path.dirname(root), 'other-project');
    fs.mkdirSync(unrelated);
    assert.strictEqual((await call({ ...data, folder: unrelated })).ok, false);

    process.env.AO_CLAUDE_BIN = path.join(root, 'test-claude');
    fs.copyFileSync(bin, process.env.AO_CLAUDE_BIN);
    const hr = require('../lib/hr');
    const id = '11111111-1111-1111-1111-111111111111';
    const hired = await new Promise((resolve) => hr.hire({
      ...data, folder: department, dept: 'Команда', nick: 'Сотрудник', model: 'sonnet', mode: 'auto',
    }, () => [{ id, jobId: 'abc123' }], resolve));
    assert.strictEqual(hired.ok, true);
    assert.deepStrictEqual(people.readPeople(), { [id]: { name: 'Сотрудник', dept: 'Команда' } });
    log = fs.readFileSync(process.env.AO_HIRE_LOG, 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(log.length, 2); // невалидный ввод не запускает CLI
    assert.strictEqual(log[1].bin, process.env.AO_CLAUDE_BIN);
    assert.strictEqual(log[1].cwd, fs.realpathSync(department));
    assert.deepStrictEqual(log[1].args, ['--bg', '-n', 'Проверка проекта', '--model', 'claude-sonnet-5-5', '--permission-mode', 'auto', 'Проверить проект']);
    office.saveOffice({ layout: { depts: [] } });
    assert(fs.existsSync(path.join(root, 'office.json')));
    assert(!fs.existsSync(path.join(os.homedir(), '.agent-office')));
    console.log('ok: первый запуск, каталог отделов без комнат, изолированный найм и кадровая запись');
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
