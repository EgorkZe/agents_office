// Отделы, пути, скиллы и правила задаются в ~/.agent-office/departments.json.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Пользовательский конфиг: { root?, skillsLibrary?, memorySource?, rules?, departments? }.
// departments: { "Разработка": { slug: "development", skills: [], rules: "..." } }.
const CONFIG_DIR = process.env.AO_ROOT || path.join(os.homedir(), '.agent-office');
const CONFIG_FILE = path.join(CONFIG_DIR, 'departments.json');
const config = () => {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {}; } catch { return {}; }
};
const initial = config();
const ROOT = path.resolve(initial.root || path.join(CONFIG_DIR, 'workspace'));
const LIB = path.resolve(initial.skillsLibrary || path.join(ROOT, '.claude', 'skills-library'));
const BASE = path.join(ROOT, 'departments');
const MEM_SRC = initial.memorySource ? path.resolve(initial.memorySource) : null;
const DEFAULTS = {
  Разработка: { slug: 'development', skills: [] },
  Дизайн: { slug: 'design', skills: [] },
  Маркетинг: { slug: 'marketing', skills: [] },
};

function sets() {
  return Object.fromEntries(Object.entries(config().departments || DEFAULTS).filter(([, v]) => v && typeof v === 'object'));
}
function saveDefaultsOnce() {
  if (fs.existsSync(CONFIG_FILE)) return;
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ rules: '', departments: DEFAULTS }, null, 2));
}
// Справочник для формы найма: не создаёт папок, комнат или сотрудников.
function catalog() {
  saveDefaultsOnce();
  return Object.keys(sets());
}
const slugOf = (dept) => {
  const s = sets()[dept];
  if (s && s.slug) return s.slug;
  const t = String(dept || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return t || 'dept-' + Buffer.from(String(dept)).toString('hex').slice(0, 10);
};
const dirOf = (dept) => path.join(BASE, slugOf(dept));
// так Claude называет папку проекта: всё, кроме латиницы и цифр, — дефис
const projKey = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

function expand(list) {
  const all = fs.existsSync(LIB) ? fs.readdirSync(LIB) : [];
  const out = new Set();
  for (const s of list || []) {
    if (s.startsWith('*')) all.filter((n) => n.startsWith(s.slice(1))).forEach((n) => out.add(n));
    else if (all.includes(s)) out.add(s);
  }
  return [...out].sort();
}

function link(target, at) {
  try {
    if (fs.readlinkSync(at) === target) return;
    fs.unlinkSync(at);
  } catch {}
  if (fs.existsSync(at)) return; // настоящий файл — не трогаем
  fs.symlinkSync(target, at);
}

function copyMissing(src, dst) {
  if (!src || !fs.existsSync(src)) return 0;
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const f of fs.readdirSync(src)) {
    const to = path.join(dst, f);
    if (fs.existsSync(to)) continue;
    fs.copyFileSync(path.join(src, f), to);
    n++;
  }
  return n;
}

// создать/обновить папку отдела; вернуть { dir, skills, memCopied }
function ensure(dept) {
  saveDefaultsOnce();
  const dir = dirOf(dept);
  const cl = path.join(dir, '.claude');
  const sk = path.join(cl, 'skills');
  fs.mkdirSync(sk, { recursive: true });
  const md = path.join(dir, 'CLAUDE.md');
  if (!fs.existsSync(md))
    fs.writeFileSync(
      md,
      [
        `# Отдел «${dept}»`,
        '',
        `Ты сотрудник отдела «${dept}» в «Офисе агентов». Следуй инструкциям рабочего проекта.`,
        'Рабочую папку и правила проекта задаёт пользователь.',
        'Скиллы в этой папке подобраны под отдел. Нужен скилл, которого нет, — скажи владельцу, он добавит.',
        'Записки «передачи дел» предшественников: ~/.agent-office/handoff/.',
        '',
      ].join('\n')
    );
  if (fs.existsSync(path.join(ROOT, '.mcp.json'))) link(path.join(ROOT, '.mcp.json'), path.join(dir, '.mcp.json'));
  for (const f of ['settings.json', 'settings.local.json', 'agents']) if (fs.existsSync(path.join(ROOT, '.claude', f))) link(path.join(ROOT, '.claude', f), path.join(cl, f));
  const want = expand((sets()[dept] || {}).skills);
  for (const n of want) link(path.join(LIB, n), path.join(sk, n));
  for (const n of fs.readdirSync(sk)) {
    const at = path.join(sk, n);
    let isLink = false;
    try {
      isLink = fs.lstatSync(at).isSymbolicLink();
    } catch {}
    if (isLink && !want.includes(n) && fs.readlinkSync(at).startsWith(LIB)) fs.unlinkSync(at);
  }
  const memCopied = copyMissing(MEM_SRC, path.join(os.homedir(), '.claude', 'projects', projKey(dir), 'memory'));
  return { dir, skills: want, memCopied };
}

function ensureAll(depts) {
  const names = depts && depts.length ? depts : Object.keys(sets());
  return names.map((d) => ({ dept: d, ...ensure(d) }));
}

// общие скиллы рабочего пространства: включены ли (ссылки в .claude/skills) и выключить/включить
const SHARED = path.join(ROOT, '.claude', 'skills');
function sharedLinks() {
  try {
    return fs.readdirSync(SHARED).filter((n) => {
      try { return path.dirname(path.resolve(SHARED, fs.readlinkSync(path.join(SHARED, n)))) === LIB; } catch { return false; }
    });
  } catch { return []; }
}
function sharedState() {
  return sharedLinks().length;
}
function setShared(on) {
  fs.mkdirSync(SHARED, { recursive: true });
  if (on) for (const n of (fs.existsSync(LIB) ? fs.readdirSync(LIB) : [])) link(path.join(LIB, n), path.join(SHARED, n));
  else for (const n of sharedLinks()) fs.unlinkSync(path.join(SHARED, n));
  return sharedState();
}

// Список «кто есть кто» в CLAUDE.md каждого отдела: агент узнаёт себя по роли (имени сессии) и знает,
// как его зовут в офисе, — к нему можно обращаться по имени. agents — текущий список офиса (с отделами и именами).
// Пишем между пометками и только если что-то поменялось. Возвращает число обновлённых файлов.
const R_START = '<!-- office-roster -->', R_END = '<!-- /office-roster -->';
let lastRoster = ''; // ключ последней записи — при правке правил блока сбрасывается перезапуском
function syncRoster(agents, people) {
  const list = (agents || []).filter((a) => a && a.id && !String(a.id).startsWith('tab:') && a.group && people && people[a.id] && people[a.id].name);
  const key = JSON.stringify([list.map((a) => [a.id, a.name, a.group, people[a.id].name, !!a.asleep]).sort(), config()]);
  if (key === lastRoster) return 0;
  lastRoster = key;
  const byDept = new Map();
  for (const a of list) {
    if (!byDept.has(a.group)) byDept.set(a.group, []);
    byDept.get(a.group).push({ role: a.name, nick: people[a.id].name, asleep: !!a.asleep });
  }
  let n = 0;
  // во все отделы со своей папкой — даже где сейчас никого нет (общие правила должны быть у всех)
  // плюс отделы, у которых есть папка, но нет записи в наборах и сейчас никого (имя — из «# Отдел «…»» в CLAUDE.md)
  const onDisk = [];
  try {
    for (const d of fs.readdirSync(BASE)) {
      const m = /^# Отдел «(.+)»/m.exec(fs.readFileSync(path.join(BASE, d, 'CLAUDE.md'), 'utf8').slice(0, 400));
      if (m && dirOf(m[1]) === path.join(BASE, d)) onDisk.push(m[1]);
    }
  } catch {}
  for (const dept of new Set([...Object.keys(sets()), ...byDept.keys(), ...onDisk])) {
    const mine = byDept.get(dept) || [];
    const md = path.join(dirOf(dept), 'CLAUDE.md'); // только отделы со своей папкой
    if (!fs.existsSync(md)) continue;
    const others = [...byDept].filter(([d]) => d !== dept).map(([d, xs]) => d + ': ' + xs.map((x) => x.nick + ' (' + x.role + (x.asleep ? ', спит' : '') + ')').join(', '));
    const block = [
      R_START,
      '## Сотрудники отдела',
      'Обращайся к коллегам по имени сессии из актуального списка офиса.',
      ...(mine.length ? mine.map((x) => `- **${x.nick}** — ${x.role}${x.asleep ? ' (спит)' : ''}`) : ['- В отделе пока никого нет.']),
      others.length ? 'Другие отделы: ' + others.join('; ') + '.' : '',
      '## Рабочие правила',
      'Уточни цель задачи, выполни работу и проверь результат. Соблюдай инструкции проекта.',
      String(config().rules || ''),
      String((sets()[dept] || {}).rules || ''),
      R_END,
    ].filter(Boolean).join('\n');
    let txt = fs.readFileSync(md, 'utf8');
    const i = txt.indexOf(R_START), j = txt.indexOf(R_END);
    const next = i >= 0 && j > i ? txt.slice(0, i) + block + txt.slice(j + R_END.length) : txt.replace(/\s*$/, '') + '\n\n' + block + '\n';
    if (next !== txt) fs.writeFileSync(md, next), n++;
  }
  return n;
}

// Переименовать отдел: папка та же (в ней работают агенты), набор скиллов и slug переезжают на новое имя,
// в CLAUDE.md отдела «старое» → «новое». Возвращает папку или null, если у отдела своей папки нет.
function renameDept(from, to) {
  saveDefaultsOnce();
  const cur = sets()[from];
  if (!cur) return null;
  const cfg = config();
  const custom = { ...sets() };
  custom[to] = { ...cur, slug: slugOf(from) };
  delete custom[from];
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...cfg, departments: custom }, null, 2));
  const md = path.join(dirOf(to), 'CLAUDE.md');
  try {
    const txt = fs.readFileSync(md, 'utf8');
    const next = txt.split('«' + from + '»').join('«' + to + '»');
    if (next !== txt) fs.writeFileSync(md, next);
  } catch {}
  lastRoster = ''; // «Кто есть кто» перепишется с новым названием
  return dirOf(to);
}

module.exports = { catalog, renameDept, ensure, ensureAll, dirOf, slugOf, sets, sharedState, setShared, syncRoster, LIB, BASE };
