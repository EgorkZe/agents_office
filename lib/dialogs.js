// Сценки с вымышленными персонажами: E — Босс, N — Тимлид, D — Разработчик.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const DIR = path.join(os.homedir(), '.agent-office', 'dialogs-public');
const GEN = { duo: 12, trio: 10 }; // сгенерированных на день
// то, чего в офисе не должно быть: политика, война, оскорбления, пошлятина, адреса
const W = '(?<![а-яёa-z])'; // начало слова: «мент» не ловит «момент», «наци» — «информацию»
const BAD = new RegExp(
  [
    'хох', 'хохл', 'кацап', 'укроп', W + 'хач', 'пид[оа]?р', 'пидр', 'чурк', W + 'ниг', W + 'негр', W + 'жид', 'армян', W + 'азер', 'какл', W + 'ватн', W + 'сво' + '(?![а-яё])', W + 'всу', 'окоп', 'ракет', W + 'убит', W + 'убив', W + 'труп', W + 'смерт', 'мобилиз', 'фронт', W + 'войн', W + 'бомб', 'теракт', W + 'педо', 'насил', 'суицид', W + 'даун', 'аутист', 'шлюх', 'чечен', 'таджик', 'узбек', 'цыган', 'еврей', 'аллах', 'путин', W + 'пын', 'зеленск', 'навальн', 'рашк', 'русня', 'украин',
    'https?:\\/\\/', 'www\\.', '@', 'секс', W + 'сись', 'мамк', 'мамаш', W + 'мать', W + 'матер', 'минет', 'отсос', W + 'сос[аи]', 'дроч', 'порн', W + 'член', 'выеб', W + 'очко', W + 'анал', 'бутылк', 'иисус', W + 'голуб', W + 'шкур', 'паскуд', 'чушк', W + 'жоп', 'ретард', 'долбо', 'протест', W + 'выбор', 'военкомат', 'патриот', W + 'наци', 'лесб', W + 'ге[йия]', 'гомо', W + 'мент', 'полиц', W + 'майор', W + 'бомж', 'инвалид', W + 'живу',
  ].join('|'),
  'i'
);

const today = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const rj = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  } catch {
    return d;
  }
};
const wj = (f, o) => {
  fs.mkdirSync(DIR, { recursive: true });
  const p = path.join(DIR, f), tmp = p + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(tmp, p);
};
const okDialog = (d, who, max = 8) =>
  Array.isArray(d) && d.length >= 3 && d.length <= max && d.every((l) => Array.isArray(l) && who.includes(l[0]) && typeof l[1] === 'string' && l[1].trim().length >= 2 && l[1].length <= 90 && !BAD.test(l[1])) && new Set(d.map((l) => l[0])).size === who.length;

// Встроенные диалоги написаны для публичного примера; внешние корпуса не читаются.
function pick(kind) {
  return kind === 'duo'
    ? [[['E', 'Как продвигается задача?'], ['N', 'Осталось проверить результат.'], ['E', 'Хорошо, обсудим после проверки.']]]
    : [[['E', 'Что на сегодня?'], ['N', 'Проверка сборки.'], ['D', 'Подготовлю тестовый пример.']]];
}

// темы — любые, чтобы болтовня была разной (айтишные — лишь малая часть)
const TOPICS = ['кофе', 'погода', 'настольные игры', 'книги', 'выходные', 'офисные растения', 'новая задача', 'проверка сборки', 'обед', 'дизайн интерфейса', 'музыка', 'путешествия'];
const pickN = (arr, n) => {
  const a = arr.slice(), out = [];
  while (out.length < n && a.length) out.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]);
  return out;
};
const CHARACTERS = () => [
  'E — Босс, вымышленный руководитель команды.',
  'N — Тимлид, вымышленный руководитель разработки.',
  'D — Разработчик, вымышленный участник команды.',
];
const RULES = 'Каждая реплика до 80 знаков. Дружелюбный разговор с лёгким юмором. Не используй реальных людей, личные истории, цитаты из переписок, адреса или названия компаний.';
// один вызов Haiku без инструментов и MCP; cb(stdout)
function haiku(prompt, timeout, cb) {
  const bin = require('./wake').claudeBin();
  // текст запроса — сразу после -p: --mcp-config и --tools принимают несколько значений и иначе съедают его
  const child = execFile(bin, ['-p', prompt, '--model', 'claude-haiku-5-5', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'], { timeout, maxBuffer: 4 << 20, cwd: os.homedir() }, (err, out) => cb(err ? '' : String(out || '')));
  child.stdin && child.stdin.end(); // иначе claude ждёт ввода 3 секунды
}
const parseJson = (out, re) => {
  try {
    return JSON.parse(String(out).match(re)[0]);
  } catch {
    return null;
  }
};

let genRunning = false;
// набор дня: два вызова Haiku — диалоги вдвоём и втроём на случайные темы
function generate(date) {
  if (genRunning) return;
  genRunning = true;
  const ask = (kind, n, cb) => {
    const topics = pickN(TOPICS, n);
    const who = kind === 'duo' ? 'E и N (только они двое, 3–6 реплик)' : 'E, N и D (говорят все трое, 4–7 реплик; встречаются в офисе)';
    const prompt = [
      'Ты пишешь короткие смешные диалоги для пиксельного «офиса агентов». Персонажи полностью вымышлены:',
      ...CHARACTERS(),
      `Напиши ${n} разных диалогов: ${who}. Каждый диалог — на свою тему из списка, по порядку: ${topics.join('; ')}.`,
      'Темы — жизненные, разговор живой и каждый раз по-разному начинается.',
      RULES,
      'Ответь ТОЛЬКО JSON-массивом диалогов: [[["E","..."],["N","..."]], ...]',
    ].join('\n');
    haiku(prompt, 180000, (out) => {
      const a = parseJson(out, /\[[\s\S]*\]/);
      cb(Array.isArray(a) ? a.filter((d) => okDialog(d, kind === 'duo' ? ['E', 'N'] : ['E', 'N', 'D'], 8)).slice(0, n) : []);
    });
  };
  ask('duo', GEN.duo, (duo) =>
    ask('trio', GEN.trio, (trio) => {
      genRunning = false;
      const day = rj('day-' + date + '.json', null);
      if (!day) return;
      day.gen = { duo, trio };
      day.genAt = Date.now();
      day.genError = duo.length + trio.length ? null : 'генерация не вышла';
      wj('day-' + date + '.json', day);
    })
  );
}

// набор на сегодня: при первом обращении за день собирается и запускается генерация
function todaySet() {
  const date = today();
  let day = rj('day-' + date + '.json', null);
  if (!day) {
    day = { date, duo: pick('duo'), trio: pick('trio'), gen: { duo: [], trio: [] } };
    wj('day-' + date + '.json', day);
    generate(date);
    // старые дни не копим: оставляем последние 14
    try {
      const old = fs.readdirSync(DIR).filter((f) => /^day-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -14);
      for (const f of old) fs.unlinkSync(path.join(DIR, f));
    } catch {}
  }
  const shuf = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  // Сгенерированные диалоги или нейтральный встроенный пример.
  const g = day.gen || {};
  const duo = g.duo && g.duo.length >= 3 ? g.duo : day.duo, trio = g.trio && g.trio.length >= 3 ? g.trio : day.trio;
  return { date, duo: shuf(duo), trio: shuf(trio), gen: { duo: (g.duo || []).length, trio: (g.trio || []).length, error: day.genError || null } };
}

module.exports = { todaySet, okDialog, generate, today };
