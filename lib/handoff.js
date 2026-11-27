// «Передача дел»: каждый агент сам пишет записку о своём контексте в ~/.agent-office/handoff,
// чтобы после переезда в папку отдела новый агент прочитал её и продолжил с того же места.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office', 'handoff');
const safe = (s) => String(s || 'агент').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 40) || 'агент';
const fileFor = (name, id) => path.join(DIR, `${safe(name)}-${String(id).slice(0, 8)}.md`);

function prompt(name, id, dept) {
  const file = fileFor(name, id);
  return [
    'Передача дел: владелец готовит переезд агентов по папкам отделов. Сохрани свой контекст в файл, чтобы новый агент (или ты после перезапуска) прочитал его и продолжил ровно с того же места.',
    `Запиши файл ${file} (папку создай, если нет; если файл уже есть — перепиши целиком). Пиши по-русски, конкретно, без воды:`,
    '1. Кто ты: имя/роль, отдел' + (dept ? ` («${dept}»)` : '') + ', рабочая папка, над каким проектом работаешь.',
    '2. Текущая задача и её состояние: что сделано, что в процессе, на чём остановился прямо сейчас.',
    '3. Принятые решения и почему (архитектура, подходы, отвергнутые варианты).',
    '4. Важные файлы, ветки, коммиты, команды запуска/проверки/выкатки, адреса серверов.',
    '5. Что осталось сделать — список следующих шагов по порядку.',
    '6. Грабли и неочевидные находки; договорённости и запреты от владельца.',
    '7. Где лежит твоя память (memory-файлы) и задачи в трекере — пути и id.',
    'Текущую работу не бросай: запиши файл и продолжай. В конце ответь одной строкой: «Записка готова: <путь>».',
  ].join('\n');
}

function list() {
  let files = [];
  try {
    files = fs.readdirSync(DIR).filter((f) => f.endsWith('.md'));
  } catch {}
  return files.map((f) => {
    const st = fs.statSync(path.join(DIR, f));
    const m = /-([0-9a-f]{8})\.md$/.exec(f);
    return { file: path.join(DIR, f), id8: m ? m[1] : null, at: st.mtimeMs, size: st.size };
  });
}
function read(file) {
  const real = path.resolve(String(file || ''));
  if (!real.startsWith(DIR + path.sep) || !real.endsWith('.md')) throw new Error('не та папка');
  return fs.readFileSync(real, 'utf8').slice(0, 200000);
}

// последняя записка агента
function latest(id) {
  return list().filter((f) => f.id8 === String(id).slice(0, 8)).sort((x, y) => y.at - x.at)[0] || null;
}

// преемник: новый фоновый агент в папке отдела читает записку и продолжает.
// Имя вкладки, внешность, отдел и «спасибо» переходят к нему; предшественник убирается из офиса (вкладка не выключается).
const NOT_LOOK = ['fired', 'firedHow', 'firedWhy', 'firedDept', 'title', 'intern', 'result', 'archived', 'prev', 'next'];
function successor(a, cb) {
  if (!a) return cb({ ok: false, error: 'агент не найден' });
  const f = latest(a.id);
  if (!f) return cb({ ok: false, error: 'у агента нет записки — сначала «Попросить сохранить контекст»' });
  const people = require('./people');
  const p = people.readPeople()[a.id] || {};
  const dept = a.group || p.dept || '';
  if (!dept || dept === 'Без отдела') return cb({ ok: false, error: 'сначала переведи агента в отдел' });
  let dd;
  try {
    dd = require('./deptdirs').ensure(dept);
  } catch (e) {
    return cb({ ok: false, error: 'папка отдела: ' + (e.message || e) });
  }
  const look = {};
  for (const [k, v] of Object.entries(p)) if (!NOT_LOOK.includes(k) && k !== 'dept') look[k] = v;
  const who = (p.name ? p.name + ' (' + a.name + ')' : a.name) || 'коллега';
  const task = [
    `Ты преемник сотрудника «${who}», отдел «${dept}». Он записал передачу дел: ${f.file}`,
    'Прочитай записку целиком и продолжай работу с того места, где он остановился: те же договорённости, те же правила и проекты.',
    'Пути к проектам в записке — абсолютные, работай по ним. Свою память и скиллы отдела ты уже получил.',
    'Первым сообщением коротко отчитайся владельцу: что понял, что в работе и с чего начнёшь. Ничего не выкатывай и не пушь без явной команды владельца.',
  ];
  // повторяющиеся задачи живут только в процессе агента — преемник заводит их заново, а предшественника выключаем, чтобы не было дублей
  const jobs = ((a.crons && a.crons.jobs) || []).filter((j) => j.recurring);
  if (jobs.length) {
    task.push('', `У предшественника были повторяющиеся задачи (${jobs.length}). Сразу заведи их у себя через CronCreate с тем же расписанием и тем же текстом, recurring: true:`);
    jobs.forEach((j, i) => task.push(`${i + 1}. cron "${j.cron}" — текст:\n${j.prompt}`));
  }
  const text = task.join('\n');
  require('./hr').hire({ name: a.name, folder: dd.dir, task: text, mode: 'auto', dept, nick: p.name, look }, () => require('./sessions').scan([], ''), (r) => {
    if (!r.ok) return cb(r);
    const now = Date.now();
    const how = jobs.length ? 'stop' : 'hide';
    people.savePerson(a.id, { ...(people.readPeople()[a.id] || {}), fired: now, firedHow: how, firedWhy: 'передал дела преемнику', title: a.name, firedDept: dept, next: r.id || null });
    if (r.id) people.savePerson(r.id, { ...(people.readPeople()[r.id] || {}), prev: a.id });
    const done = (x) => cb({ ...r, dir: dd.dir, skills: dd.skills.length, crons: jobs.length, stopped: how === 'stop' && x.ok !== false });
    if (how !== 'stop' || !a.pid) return done({});
    // выключаем предшественника, только когда преемник появился в реестре, — дела не повиснут
    if (!r.id) return done({ ok: false });
    if (a.kind === 'bg' && a.jobId) return require('./hire').fire(a.jobId, done);
    require('./stopper').hardStop(a.pid, done);
  });
}

module.exports = { prompt, list, read, fileFor, latest, successor, DIR };
