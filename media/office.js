(function () {
  const vscode = acquireVsCodeApi();
  const cv = document.getElementById('cv');
  let ctx = cv.getContext('2d'); // let: портрет в карточке рисуется той же функцией на другом холсте
  const wrap = document.getElementById('wrap');
  const tip = document.getElementById('tip');
  const stats = document.getElementById('stats');

  // Всё рисуется в «арт-пикселях», один арт-пиксель = S экранных.
  // CW×CH — место за столом, LW×LH — место на кресле-мешке, MH — высота переговорки,
  // BAR — полоса кофе-поинта над креслами.
  const CW = 56, CH = 60, LW = 48, LH = 50, WALL = 30, SPEED = 60, HEAD = 12, MH = 70, BAR = 42, ZH = 52;
  const DEPT = ['#6fa8dc', '#e9c46a', '#57c4a9', '#f08a6b', '#b48cf0', '#9bc46a'];
  const COL = { busy: '#5ad67d', waiting: '#ffb020', idle: '#8a93a6' };
  const SKIN = ['#f2c9a0', '#e0a878', '#c68958', '#8d5a3b', '#f7d9bd'];
  const HAIR = ['#2b2118', '#5a3a22', '#b5651d', '#e0c068', '#8a8f9c', '#c0392b', '#1f2a44'];
  const SHIRT = ['#e76f51', '#2a9d8f', '#e9c46a', '#4f86c6', '#b56576', '#6a994e', '#9b5de5', '#f28482'];
  const PANTS = ['#2f3650', '#3d3a4b', '#4a4238', '#27404d'];
  const DARK = '#2a2230';

  let agents = [];
  let clockSkew = 0;
  const actors = new Map(); // id -> {x, y, look}
  let S = 3, artW = 0, artH = 0, lay = null, snap = true;
  let hover = null, mouse = null, gotData = false, last = 0;
  let hits = []; // области для наведения/клика, в арт-пикселях
  let curT = 0, isNight = false;
  // быстрая настройка по профессии: одежда, аксессуар и рабочее место (лицо и волосы не трогаем)
  const PROFESSIONS = [
    { name: 'Программист', icon: '💻', look: { top: 2, shirt: '#2b2f45', bottom: 1, pants: '#3d5a80', shoes: '#f4f1ea', acc: 3, desk: 2, decor: 5 } },
    { name: 'Дизайнер', icon: '🎨', look: { top: 3, shirt: '#e9c46a', bottom: 0, pants: '#2b2f45', shoes: '#f4f1ea', acc: 1, desk: 1, decor: 6 } },
    { name: 'Маркетолог', icon: '📣', look: { top: 4, shirt: '#e76f51', bottom: 1, pants: '#1f2a44', shoes: '#7a4a2a', acc: 0, desk: 0, decor: 8 } },
    { name: 'Видеомонтажёр', icon: '🎬', look: { top: 0, shirt: '#1f2230', bottom: 0, pants: '#2f3650', shoes: '#1c1c22', acc: 4, desk: 2, decor: 7 } },
    { name: 'Аналитик', icon: '📊', look: { top: 1, shirt: '#4f86c6', bottom: 0, pants: '#2b2f45', shoes: '#1c1c22', acc: 1, desk: 1, decor: 9 } },
    { name: 'Менеджер', icon: '👔', look: { top: 5, shirt: '#2b2f45', bottom: 0, pants: '#2b2f45', shoes: '#1c1c22', acc: 0, desk: 5, decor: 2 } },
    { name: 'Тестировщик', icon: '🐞', look: { top: 8, shirt: '#6a994e', bottom: 4, pants: '#2f3650', shoes: '#f4f1ea', acc: 1, desk: 3, decor: 10 } },
    { name: 'Исследователь', icon: '🔬', look: { top: 3, shirt: '#b56576', bottom: 0, pants: '#4a4238', shoes: '#7a4a2a', acc: 1, desk: 4, decor: 2 } },
    { name: 'Копирайтер', icon: '✍️', look: { top: 1, shirt: '#f4f1ea', bottom: 1, pants: '#3d5a80', shoes: '#7a4a2a', acc: 0, desk: 0, decor: 3 } },
    { name: 'Поддержка', icon: '🎧', look: { top: 0, shirt: '#2a9d8f', bottom: 0, pants: '#2f3650', shoes: '#f4f1ea', acc: 3, desk: 1, decor: 1 } },
  ];
  const roleName = (L) => (L && Number.isInteger(L.role) && PROFESSIONS[L.role] ? PROFESSIONS[L.role].icon + ' ' + PROFESSIONS[L.role].name : '');
  const HEAVY_CTX = 300000; // память агента больше этого — каждый шаг дорогой
  const fmtTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0));
  const lsGet = (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const lsSet = (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  };
  // ---------- звуки офиса (синтез, без файлов) ----------
  let soundOn = lsGet('agentOffice.sound') === '1';
  let actx = null;
  function audio() {
    if (!actx) {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return null;
      actx = new A();
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, d, o = {}) {
    if (!soundOn) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime + (o.at || 0);
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(f * o.slide, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.v || 0.05, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    osc.connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + d + 0.05);
  }
  function noise(d, o = {}) {
    if (!soundOn) return;
    const a = audio();
    if (!a) return;
    const n = Math.max(1, Math.floor(a.sampleRate * d));
    const buf = a.createBuffer(1, n, a.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf;
    fl.type = o.type || 'highpass';
    fl.frequency.value = o.freq || 2000;
    g.gain.value = o.v || 0.02;
    src.connect(fl).connect(g).connect(a.destination);
    src.start(a.currentTime + (o.at || 0));
  }
  const SFX = {
    key: () => noise(0.018, { v: 0.03, freq: 3200 }),
    done: () => (tone(1046, 0.18, { v: 0.05 }), tone(1568, 0.32, { v: 0.05, at: 0.12 })),
    wait: () => (tone(660, 0.15, { v: 0.06, type: 'triangle' }), tone(880, 0.15, { v: 0.06, type: 'triangle', at: 0.16 }), tone(990, 0.28, { v: 0.06, type: 'triangle', at: 0.32 })),
    meow: () => (tone(760, 0.32, { type: 'sawtooth', v: 0.018, slide: 0.62 }), tone(900, 0.2, { type: 'triangle', v: 0.02, slide: 0.7, at: 0.05 })),
    coffee: () => noise(1.1, { v: 0.022, freq: 900, type: 'lowpass' }),
    paper: () => noise(0.14, { v: 0.03, freq: 1600, type: 'bandpass' }),
  };
  // уведомления браузера, когда агент ждёт тебя
  let notifyOn = lsGet('agentOffice.notify') === '1';
  let replayT = null; // перемотка дня: момент в прошлом или null — «сейчас»
  let history = null; // { dayStart, agents: [{ id, spans }] }
  let paper = null; // газета за сегодня
  let limits = null; // { at, status, windows: [{ key, utilization, resetsAt, status }] }
  const LIMIT_NAMES = { five_hour: '5 часов', seven_day: 'Неделя' };
  const LIMIT_TITLES = { five_hour: 'Текущая сессия — окно 5 часов', seven_day: 'Неделя — все модели вместе' };
  const LIMIT_HINTS = {
    five_hour: 'Сколько можно сделать за ближайшие 5 часов. Окно начинается с первого запроса и сбрасывается целиком.',
    seven_day: 'Общий запас на 7 дней. Тратится всеми агентами и всеми моделями сразу.',
  };
  function limitName(key) {
    if (LIMIT_NAMES[key]) return LIMIT_NAMES[key];
    const m = /(fable|opus|sonnet|haiku|mythos)/i.exec(key);
    return m ? 'Неделя · ' + m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : key.replace(/_/g, ' ');
  }
  function limitWindows() {
    const order = (k) => (k === 'five_hour' ? 0 : k === 'seven_day' ? 1 : 2);
    return ((limits && limits.windows) || []).slice().sort((a, b) => order(a.key) - order(b.key));
  }
  const sessionLeft = () => {
    const w = limitWindows().find((x) => x.key === 'five_hour');
    return w && typeof w.utilization === 'number' ? Math.max(0, 1 - w.utilization) : 1;
  };
  const forceNight = /night/.test(location.search); // ?night — посмотреть ночной офис днём
  let people = {}; // id сессии -> { name, skin, hair, shirt, style, acc, desk, decor }
  // оформление офиса
  let office = { name: '', wall: 0, floor: 0, rug: 0, deco: ['plants', 'cat'] };
  const officeName = () => office.name || 'Офис агентов';
  const has = (k) => office.deco.includes(k);
  const WALLS = [
    { name: 'Синие', c: '#3b4263', b: '#2c3150' },
    { name: 'Кирпич', c: '#9a4a3a', b: '#6e3328', pat: 'brick' },
    { name: 'Белые', c: '#e8e6e1', b: '#c9c5bb', light: true },
    { name: 'Мятные', c: '#7fb8a4', b: '#5e9682', light: true },
    { name: 'Графит', c: '#2a2b33', b: '#1c1d23' },
    { name: 'Дерево', c: '#7a5536', b: '#5a3d25', pat: 'planks' },
    { name: 'Обои', c: '#c97b84', b: '#a85f68', pat: 'dots' },
    { name: 'Неон', c: '#1b1530', b: '#ff3ea5', pat: 'neon' },
  ];
  const FLOORS = ['Паркет', 'Тёмное дерево', 'Ёлочка', 'Плитка', 'Бетон', 'Ковролин', 'Неон-сетка'];
  const RUGS = [['#4f7a6b', '#5b8a79'], ['#6b5a4a', '#7d6a58'], ['#c9b79c', '#d8c8ae'], ['#3b1f5c', '#4b2a72'], ['#a0522d', '#b8653b'], ['#7a2e2e', '#8f3a3a'], ['#4a5a7a', '#56688a'], ['#556b2f', '#66803a']];
  const DECOS = [['plants', 'Растения'], ['posters', 'Картины'], ['neon', 'Неоновая вывеска'], ['garland', 'Гирлянда'], ['fish', 'Аквариум'], ['snow', 'Снег за окном'], ['cat', 'Кот Пиксель']];
  const PRESETS = [
    ['Классика', { wall: 0, floor: 0, rug: 0, deco: ['plants', 'cat'] }],
    ['Лофт', { wall: 1, floor: 4, rug: 1, deco: ['neon', 'posters', 'plants', 'cat'] }],
    ['Скандинавия', { wall: 2, floor: 2, rug: 2, deco: ['plants', 'posters', 'cat'] }],
    ['Киберпанк', { wall: 7, floor: 6, rug: 3, deco: ['neon', 'fish', 'garland', 'cat'] }],
    ['Уютный', { wall: 6, floor: 5, rug: 4, deco: ['garland', 'plants', 'posters', 'fish', 'cat'] }],
    ['Зима', { wall: 2, floor: 1, rug: 5, deco: ['garland', 'snow', 'plants', 'cat'] }],
  ];
  // стены и пол рисуются один раз в отдельный холст и потом просто копируются в каждый кадр
  let bg = null, bgKey = '';
  const prevStatus = new Map();
  const cheers = new Map(); // id -> { until, burst } — салют, когда агент закончил работу
  const parts = []; // конфетти и всплывающие символы кода
  const cat = { x: null, y: null, tx: 0, ty: 0, dir: 1, until: 0, pet: 0, heartsAt: -99, target: null, walking: false, mode: 'sit' };
  if (new URLSearchParams(location.search).has('demo')) window.__aoCat = cat; // для проверки глубины кота в демо
  let selPos = null; // где сейчас выбранный агент (экранные пиксели холста) — к нему привязана карточка
  let freeze = null; // пока открыто окно агента, он стоит на месте: { id, place }
  // Директор живёт в переговорке у доски; с задачей идёт к столу агента и возвращается
  const relays = new Map(); // agentId -> { phase: 'go'|'done'|'fail', reqId, at }
  const boss = { x: null, y: null, look: null }; // внешность — BOSS_LOOK или настройка из people
  // станции MCP на стене: имя сервера -> { first, used }; живут 15 минут после последнего вызова
  const stations = new Map();
  const mcpLabel = (n) => n.replace(/^claude_ai_/, '').replace(/^claude-in-/, '').replace(/[_-]+/g, ' ');
  const mcpColor = (n) => DEPT[hash(n) % DEPT.length];
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  const BOSS_LOOK = { skin: '#e8b98f', hair: '#9aa3b8', shirt: '#2b2f45', pants: '#2b2f45', top: 5, bottom: 0, shoes: '#1c1c22', eyeColor: '#5a3a22', style: 0, decor: 3, acc: 1, desk: 5, eyes: 0, brows: 1, mouth: 2, cheeks: 0, phase: 0.2 };
  const BOSS = { id: '__boss', name: 'Директор', status: 'idle', since: 0, cwd: '', group: null };
  boss.look = { ...BOSS_LOOK };
  function lookFor(id) {
    if (id === '__boss') return { ...BOSS_LOOK };
    const h = hash(id);
    return {
      skin: SKIN[h % SKIN.length],
      hair: HAIR[(h >>> 4) % HAIR.length],
      shirt: SHIRT[(h >>> 8) % SHIRT.length],
      pants: PANTS[(h >>> 12) % PANTS.length],
      top: [0, 0, 1, 2, 3, 4, 8, 0][(h >>> 21) % 8],
      bottom: [0, 0, 1, 1, 4][(h >>> 23) % 5],
      shoes: ['#1c1c22', '#1c1c22', '#f4f1ea', '#7a4a2a'][(h >>> 30) % 4],
      eyeColor: ['#2a2230', '#2a2230', '#5a3a22', '#5a3a22', '#3d7ab8', '#3e8e41', '#8a8f9c'][hash(id + ':eyes') % 7],
      smoke: hash(id + ':smoke') % 10 < 3 ? 1 : 0, // примерно каждый третий курит
      style: (h >>> 16) % 3,
      decor: (h >>> 18) % 4,
      acc: [0, 0, 0, 0, 0, 0, 1, 3, 7, 1][(h >>> 24) % 10],
      desk: 0,
      eyes: [0, 0, 0, 1, 2, 3][(h >>> 25) % 6],
      brows: [0, 1, 1][(h >>> 27) % 3],
      mouth: [0, 0, 1, 1, 2][(h >>> 28) % 5],
      cheeks: [0, 0, 0, 1, 2][(h >>> 29) % 5],
      phase: ((h >>> 20) % 100) / 100,
    };
  }
  const now = () => Date.now() + clockSkew;
  function lookOf(a) {
    // преемник выглядит как предшественник: недостающие в people.json черты считаются от id самого первого
    // в цепочке передачи дел (иначе они случайно пересчитываются от нового id сессии)
    let root = a.id;
    for (let i = 0; i < 20 && people[root] && people[root].prev && people[people[root].prev]; i++) root = people[root].prev;
    const L = lookFor(root), p = people[a.id];
    L.tired = a.stats && a.stats.ctxMax ? Math.min(1, a.stats.ctx / a.stats.ctxMax) : 0;
    if (p) for (const k of ['skin', 'hair', 'shirt', 'pants', 'shoes', 'eyeColor', 'hair2', 'dye', 'face', 'intern', 'top', 'bottom', 'style', 'acc', 'desk', 'decor', 'eyes', 'brows', 'mouth', 'cheeks', 'smoke', 'role']) if (p[k] !== undefined && p[k] !== null) L[k] = p[k];
    return L;
  }
  const nick = (a) => (people[a.id] && people[a.id].name) || '';

  function dur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + ' с';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' мин';
    return Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин';
  }
  function statusText(a) {
    if (a.id === '__boss') return 'относит твои задачи агентам';
    const d = dur(now() - a.since);
    if (a.status === 'busy') return 'работает ' + d + (a.tool ? ' · ' + a.tool : '');
    if (a.status === 'waiting') return 'ждёт тебя ' + d + (a.waitingFor ? ' · ' + a.waitingFor : '');
    if (a.asleep) return 'вышел из офиса — вкладка открыта, но агент не запущен. Открой вкладку, чтобы вернуть' + (a.since ? ' · был активен ' + d + ' назад' : '');
    return 'отдыхает ' + d;
  }

  // ---------- кто куда идёт ----------
  const inMeeting = (a) => !!(a.meet && a.status !== 'waiting');
  // медитация: нажали «Сжать память» (ждём сжатия до 6 минут) или память только что сжалась сама
  const meditate = new Map(); // id -> когда нажали
  if (new URLSearchParams(location.search).has('demo')) window.__aoZen = meditate; // проверка медитации в демо
  function zenOf(a) {
    const c = a.stats && a.stats.compacts && a.stats.compacts[a.stats.compacts.length - 1];
    const t = now(), click = meditate.get(a.id);
    if (click && c && c.at > click) meditate.delete(a.id);
    else if (click && t - click > 6 * 60 * 1000) meditate.delete(a.id);
    if (meditate.has(a.id)) return true;
    return !!(c && t - c.at < 45 * 1000);
  }
  // только что закоммитил или запушил — несёт коробку на почту
  const MAIL_MS = 12 * 1000;
  function mailOf(a) {
    const ev = a.stats && a.stats.events;
    return !!(ev && ev.some((e) => (e.kind === 'commit' || e.kind === 'push') && e.ok && now() - e.at < MAIL_MS));
  }
  // застрял: ошибка за ошибкой, одно и то же по кругу, долго молчит
  function stuckOf(a) {
    const st = a.stats;
    if (!st || a.status !== 'busy') return null;
    const t = now();
    if (st.errStreak >= 4) return 'ошибка за ошибкой (' + st.errStreak + ' подряд)' + (st.lastErr ? ': ' + st.lastErr : '');
    if (st.loop) return 'повторяет одно и то же действие по кругу';
    if (st.sameErr) return 'одна и та же ошибка ' + st.sameErr.n + ' раза за 15 мин: ' + st.sameErr.text;
    if (st.turnStart && st.turnTools >= 80 && t - st.turnStart > 45 * 60 * 1000) return 'работает ' + dur(t - st.turnStart) + ' без единого ответа, ' + st.turnTools + ' действий подряд';
    if (st.openTool && t - st.openTool.at > 20 * 60 * 1000) return 'команда ' + st.openTool.name + ' идёт уже ' + dur(t - st.openTool.at);
    if (!st.openTool && st.lastAt && t - st.lastAt > 6 * 60 * 1000 && !(a.subs && a.subs.length)) return 'молчит ' + dur(t - st.lastAt) + ' — ни ответа, ни действий';
    return null;
  }
  // свежие события отгрузки по всем: выкатки, поломки сборки
  function shipEvents() {
    const out = [];
    for (const a of agents) for (const e of (a.stats && a.stats.events) || []) if (e.kind === 'deploy' || (e.kind === 'build' && e.ok === false)) out.push({ ...e, a });
    return out.sort((x, y) => x.at - y.at);
  }
  // планёрка: идёт до этого времени
  let standupUntil = 0;
  // Закончил работу — сначала за кофе; дальше отдыхающие изредка подходят к кофемашине сами.
  function wantsCoffee(a, t) {
    if (a.status !== 'idle' || a.asleep || inMeeting(a)) return false;
    if (now() - a.since < 15000) return true;
    const P = 60, look = actors.get(a.id).look;
    return (t + look.phase * P) % P < 12;
  }

  // ---------- раскладка ----------
  // Отделы = группы вкладок Claude Code. Каждый отдел — свой блок столов с вывеской.
  // Схема офиса запоминается: порядок отделов, места в отделе и цвета вывесок не скачут.
  // Новый отдел — в конец, новый агент — на новое место; стол ушедшего агента остаётся пустым.
  const deptOf = (a) => a.group || 'Без отдела';
  const SEAT_TTL = 2 * 24 * 3600 * 1000; // через двое суток отсутствия место освобождается
  let officeLoaded = false;
  function syncLayout(list) {
    if (!officeLoaded) return;
    const lt = office.layout && Array.isArray(office.layout.depts) ? JSON.parse(JSON.stringify(office.layout)) : { depts: [] };
    const t = Date.now();
    let changed = false;
    for (const a of list) {
      // короткоживущим сессиям (служебные запуски) постоянное место не даём
      if (a.startedAt && Date.now() - a.startedAt < 15000) continue;
      const name = deptOf(a);
      let d = lt.depts.find((x) => x.name === name);
      // новый отдел — со своим цветом, следующим после занятых
      if (!d) lt.depts.push((d = { name, seats: [], c: lt.depts.reduce((m, x, i) => Math.max(m, (Number.isInteger(x.c) ? x.c : i) + 1), 0) })), (changed = true);
      for (const o of lt.depts)
        if (o !== d) {
          const k = o.seats.findIndex((x) => x.id === a.id);
          if (k >= 0) o.seats.splice(k, 1), (changed = true);
        }
      const seat = d.seats.find((x) => x.id === a.id);
      const kind = a.kind === 'bg' ? 'bg' : 'tab'; // фоновый агент (вернётся после сна) или вкладка VS Code / терминал
      if (!seat) d.seats.push({ id: a.id, seen: t, kind }), (changed = true);
      else {
        if (t - seat.seen > 10 * 60 * 1000) (seat.seen = t), (changed = true);
        if (seat.kind !== kind) (seat.kind = kind), (changed = true);
      }
    }
    const live = new Set(list.map((a) => a.id));
    for (const d of lt.depts) {
      const n = d.seats.length;
      // «Без отдела» место не держим: ушёл агент — через 10 минут стол убираем
      // место держим двое суток только фоновому агенту: его выключают за простой, и он возвращается («Всех на работу»).
      // Закрытая вкладка VS Code сама не вернётся — её стол освобождаем через 30 минут (старые места без пометки — через 2 часа)
      const ttlOf = (x) => (d.name === 'Без отдела' ? 10 * 60 * 1000 : x.kind === 'bg' ? SEAT_TTL : x.kind === 'tab' ? 30 * 60 * 1000 : 2 * 3600 * 1000);
      // уволенный / передавший дела (его вкладки нет) — стол освобождаем сразу, не ждём двое суток
      d.seats = d.seats.filter((x) => live.has(x.id) || (!(people[x.id] && people[x.id].fired) && t - x.seen < ttlOf(x)));
      if (d.seats.length !== n) changed = true;
    }
    const kept = lt.depts.filter((d) => d.name !== 'Без отдела' && (d.seats.length || d.own));
    if (kept.length !== lt.depts.length) changed = true;
    lt.depts = kept;
    if (changed) saveLayout(lt);
  }
  let layoutTimer = null;
  // отделы, созданные владельцем вручную
  const ownDepts = () => ((office.layout && office.layout.depts) || []).filter((d) => d.own).map((d) => d.name);
  function createDept(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!name) return 'нужно название';
    const lt = office.layout && Array.isArray(office.layout.depts) ? JSON.parse(JSON.stringify(office.layout)) : { depts: [] };
    if (lt.depts.some((d) => d.name.toLowerCase() === name.toLowerCase()) || agents.some((a) => (a.group || '').toLowerCase() === name.toLowerCase())) return 'такой отдел уже есть';
    lt.depts.forEach((x, i) => Number.isInteger(x.c) || (x.c = i));
    lt.depts.push({ name, seats: [], c: lt.depts.reduce((m, x) => Math.max(m, x.c + 1), 0), own: true });
    saveLayout(lt);
    layout();
    return null;
  }
  function deleteDept(name) {
    const lt = JSON.parse(JSON.stringify(office.layout || { depts: [] }));
    const d = lt.depts.find((x) => x.name === name);
    if (!d || d.seats.length || agents.some((a) => a.group === name)) return 'в отделе есть сотрудники — сначала переведи их';
    lt.depts = lt.depts.filter((x) => x !== d);
    saveLayout(lt);
    layout();
    return null;
  }
  function saveLayout(lt) {
    office = { ...office, layout: lt };
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      layoutTimer = null;
      vscode.postMessage({ type: 'saveOffice', office });
    }, 800);
  }
  function placeDepts(L, x0, y0, workW, padRow = 0) {
    const idxOf = new Map(agents.map((a, i) => [a.id, i]));
    const lt = office.layout && Array.isArray(office.layout.depts) ? office.layout.depts : [];
    L.depts = lt.map((d, gi) => ({ name: d.name, seats: d.seats.map((x) => x.id), idx: [], color: DEPT[(Number.isInteger(d.c) ? d.c : gi) % DEPT.length] }));
    // на всякий случай: агент, которого ещё нет в схеме, — в свой отдел в конец
    for (const a of agents) {
      if (L.depts.some((g) => g.seats.includes(a.id))) continue;
      let g = L.depts.find((x) => x.name === deptOf(a));
      if (!g) L.depts.push((g = { name: deptOf(a), seats: [], idx: [], color: DEPT[L.depts.length % DEPT.length] }));
      g.seats.push(a.id);
    }
    // Пустые отделы остаются вариантами для найма; комната появится вместе с сотрудником.
    L.depts = L.depts.filter((g) => g.seats.length);
    L.emptyDesks = [];
    // Ровная сетка: блоки (кабинет + отделы) делим на ряды так, чтобы ряды были заполнены поровну,
    // потом каждый ряд растягиваем на всю ширину, а блоки в ряду — на одну высоту. Дыр не остаётся.
    const GAP = 6;
    const maxC = Math.max(1, Math.floor((workW - 8) / CW));
    // кабинет директора: в раскладке занимает место одного стола (чтобы не уезжать в отдельный ряд),
    // а при расстановке забирает из запаса ряда ширину до двух с лишним столов
    const cw = CW * 2 + 24, chh = HEAD + CH + 2; // кабинету — место под стол, диванчик и подпись директора
    // отдел — в один ряд столов или, если в нём 4+ человек, в два ряда (что ровнее ляжет)
    const shape = (g, n, c) => ({ g, n, c, w: c * CW + 8, h: HEAD + Math.ceil(n / c) * CH + 2 });
    const variants = L.depts.map((g) => {
      const n = Math.max(1, g.seats.length);
      const one = shape(g, n, Math.min(maxC, n));
      const c2 = Math.ceil(n / 2);
      return n >= 4 && c2 < one.c ? [one, shape(g, n, c2)] : [one];
    });
    // разбивка на ряды: минимум суммы квадратов «недобора» по рядам (как выключка строк в тексте)
    function split(items) {
      const N = items.length, best = new Array(N + 1).fill(Infinity), cut = new Array(N + 1).fill(0);
      best[0] = 0;
      for (let j = 1; j <= N; j++) {
        let wsum = -GAP;
        for (let i = j - 1; i >= 0; i--) {
          wsum += items[i].w + GAP;
          if (wsum > workW && i < j - 1) break;
          const slack = Math.max(0, workW - wsum) / workW;
          // ряды с очень разной высотой блоков — чуть дороже: пустоты внутри низких блоков
          let hmin = Infinity, hmax = 0;
          for (let k = i; k < j; k++) (hmin = Math.min(hmin, items[k].h)), (hmax = Math.max(hmax, items[k].h));
          // кабинет директора один в ряду растянулся бы на весь экран — так нельзя
          const lonelyCab = j - i === 1 && items[i].cab ? 10 : 0;
          const cost = best[i] + slack * slack + ((hmax - hmin) / CH) * 0.08 + lonelyCab;
          if (cost < best[j]) (best[j] = cost), (cut[j] = i);
        }
      }
      const rows = [];
      for (let j = N; j > 0; j = cut[j]) rows.unshift(items.slice(cut[j], j));
      return { rows, cost: best[N] };
    }
    // кабинет — первым в своём ряду, но сам ряд выбираем: рядом с тем отделом, где раскладка ровнее
    // Большой отдел может занимать целый ряд — тогда кабинет встаёт к следующим отделам.
    let pickRows = null;
    // перебираем: какие отделы в два ряда (лишний ряд столов чуть дороже — офис выше) и куда встаёт кабинет
    const combos = [[]];
    for (const v of variants) {
      const next = [];
      for (const c of combos) for (const x of v) next.push([...c, x]);
      combos.splice(0, combos.length, ...next.slice(0, 512));
    }
    for (const deptItems of combos) {
      const extraRows = deptItems.reduce((s2, it) => s2 + (Math.ceil(it.n / it.c) - 1), 0);
      for (let k = 0; k <= deptItems.length; k++) {
        const r = split([...deptItems.slice(0, k), { cab: true, w: cw, h: chh }, ...deptItems.slice(k)]);
        r.cost += extraRows * 0.06;
        if (!pickRows || r.cost < pickRows.cost - 1e-9) pickRows = r;
      }
    }
    // в ряду кабинет всегда слева
    const rows = pickRows.rows.map((row) => [...row.filter((it) => it.cab), ...row.filter((it) => !it.cab)]);
    let y = y0;
    for (const row of rows) {
      const used = row.reduce((a, it) => a + it.w, 0) + GAP * (row.length - 1);
      let extra = Math.max(0, workW - used);
      // кабинету — ширина минимум в два с лишним стола (диванчик, ковёр, лежанка кота), если в ряду есть запас;
      // остальной запас делят отделы пропорционально ширине
      const cabIt = row.find((it) => it.cab);
      const cabW = cabIt ? Math.min(cabIt.w + extra, Math.max(CW * 2 + 38, cabIt.w)) : 0;
      if (cabIt) extra -= cabW - cabIt.w;
      const sumW = row.reduce((a, it) => a + (it.cab ? 0 : it.w), 0) || 1;
      // padRow — добавка к высоте каждого ряда, чтобы офис заполнил экран по высоте
      const rowH = Math.max(...row.map((it) => it.h)) + padRow;
      let x = x0;
      row.forEach((it, k) => {
        // последний блок добирает округление, чтобы ряд кончался ровно у края
        const w = k === row.length - 1 ? x0 + workW - x : it.cab ? Math.round(cabW + (row.length === 1 ? extra : 0)) : Math.round(it.w + (extra * it.w) / sumW);
        const dy = Math.floor((rowH - it.h) / 2); // столы — по центру растянутого блока
        if (it.cab) {
          L.cabinet = { x, y, w, h: rowH, desk: { x: x + Math.floor((w - 44) / 2), y: y + HEAD + dy } };
        } else {
          const g = it.g, slot = (w - 8) / it.c;
          Object.assign(g, { x, y, w, h: rowH });
          g.seats.forEach((id, k2) => {
            // slot — ширина места под столом: по ней и подпись, и область, куда бросать файлы
            const pos = { x: Math.round(x + 4 + (k2 % it.c) * slot + (slot - CW) / 2), y: y + HEAD + dy + Math.floor(k2 / it.c) * CH, slot: Math.floor(slot) };
            const ai = idxOf.get(id);
            if (ai !== undefined) (L.desks[ai] = pos), g.idx.push(ai);
            else L.emptyDesks.push({ ...pos, owner: id }); // стол спящего/ушедшего — запомним, чей он (вид стола хозяина)
          });
        }
        x += w + GAP;
      });
      y += rowH + GAP;
    }
    return y - GAP;
  }

  // ---------- зона отдыха: пара пуфов, футбол, диван с PlayStation, качалка, пинг-понг ----------
  const FUN_ITEMS = [['sofa', 76], ['beans', 56], ['foos', 62], ['pong', 62], ['gym', 60], ['shelf', 56], ['cards', 64], ['dance', 50], ['hockey', 62], ['box', 44], ['kar', 44], ['band', 136]];
  const FUN_KINDS = ['foos', 'game', 'pong', 'read', 'cards', 'dance', 'gym', 'box', 'kar', 'hockey', 'band'];
  const FUN_H = 64;
  function funFlow(x, y, w) {
    const wide = w >= 200, left = wide ? 18 : 6, right = wide ? 30 : 6, gap = 4;
    const items = {};
    let cx = x + left, cy = y, rows = 1;
    for (const [k, iw] of FUN_ITEMS) {
      if (cx > x + left && cx + iw > x + w - right) (cx = x + left), (cy += FUN_H), rows++;
      items[k] = { x: cx, y: cy, w: iw, h: FUN_H - 4 };
      cx += iw + gap;
    }
    return { items, h: rows * FUN_H + 24, stripY: y + rows * FUN_H + 16 };
  }
  // место для занятия: k-й по счёту; null — занятие заполнено
  function funSpot(kind, k) {
    const f = lay.fun && lay.fun.items;
    if (!f) return null;
    if (kind === 'rest') return k < 2 ? { x: f.beans.x + 14 + k * 28, y: f.beans.y + 36, bean: k } : null;
    if (kind === 'foos') {
      // двое стоят за столом лицом к зрителю (стол их прикрывает), ещё один у правого торца (слева пуфы)
      const Ty = f.foos.y + 30, Tx = f.foos.x, Tw = f.foos.w;
      const a = [{ x: Tx + 16, y: Ty + 8 }, { x: Tx + Tw - 16, y: Ty + 8 }][k];
      return a ? { ...a, pose: 'foos' } : null;
    }
    if (kind === 'game') return k < 3 ? { x: f.sofa.x + 18 + k * 20, y: f.sofa.y + 24, pose: 'game' } : null;
    if (kind === 'gym') return k === 0 ? { x: f.gym.x + 15, y: f.gym.y + 36, pose: 'walk', still: true } : k === 1 ? { x: f.gym.x + 47, y: f.gym.y + 38, pose: 'lift' } : null;
    if (kind === 'read') return k < 2 ? { x: f.shelf.x + 14 + k * 26, y: f.shelf.y + 54, pose: 'read' } : null;
    if (kind === 'cards') return [{ x: f.cards.x + 10, y: f.cards.y + 38 }, { x: f.cards.x + 32, y: f.cards.y + 38 }, { x: f.cards.x + 54, y: f.cards.y + 38 }][k] ? { ...[{ x: f.cards.x + 10, y: f.cards.y + 38 }, { x: f.cards.x + 32, y: f.cards.y + 38 }, { x: f.cards.x + 54, y: f.cards.y + 38 }][k], pose: 'cards' } : null;
    if (kind === 'box') return k < 2 ? { x: f.box.x + (k ? 36 : 8), y: f.box.y + 46, pose: 'foos' } : null;
    if (kind === 'kar') return k < 2 ? { x: f.kar.x + 12 + k * 22, y: f.kar.y + 44, pose: 'dance' } : null;
    if (kind === 'hockey') return k < 2 ? { x: f.hockey.x + (k ? 50 : 14), y: f.hockey.y + 38, pose: 'foos' } : null;
    if (kind === 'band') return k < 4 ? { x: f.band.x + [22, 62, 98, 122][k], y: f.band.y + 38, pose: ['drum', 'keys', 'guitar', 'bass'][k] } : null;
    if (kind === 'dance') return k < 2 ? { x: f.dance.x + 14 + k * 22, y: f.dance.y + 46, pose: 'dance' } : null;
    if (kind === 'pong') return k < 2 ? { x: f.pong.x + (k ? 50 : 14), y: f.pong.y + 38, pose: 'foos' } : null;
    return null;
  }
  // лишние отдыхающие (пуфов только два): стоят у пуфов в телефоне
  function restOverflow(j) {
    const R_ = lay.rug, n = Math.max(1, Math.floor((R_.w - 40) / 22));
    return { x: R_.x + 24 + (j % n) * 22, y: lay.fun.stripY + Math.floor(j / n) * 10, overflow: true };
  }

  // Раскладка под заданный масштаб sv и долю ширины под лаунж frac. Возвращает план, ничего не меняя.
  function plan(cssW, sv, frac, lh = LH, padRow = 0, stack = false, lcSide = 0) {
    const aW = Math.floor(cssW / sv);
    const n = Math.max(agents.length, 1);
    const side = !stack && aW >= 4 * CW + 2 * LW + 40;
    const L = { side, desks: [], rests: [] };
    let lc, deptBottom, workW = 0;
    if (side) {
      // правая колонка узкая: зоны друг под другом, пуфы лаунжа в lcSide столбцов (3–6, сколько нужно, чтобы влезло по высоте)
      lc = lcSide || Math.max(2, Math.min(Math.ceil(n / 2), Math.floor((aW * frac) / LW)));
      const colW = lc * LW + 36, colX = aW - colW - 4;
      workW = colX - 12;
      deptBottom = placeDepts(L, 6, WALL + 6, workW, padRow);
      L.workEnd = colX - 6;
      // всё служебное — в правой колонке; переговорка сверху во всю её ширину
      L.meet = { x: colX, y: WALL + 6, w: colW, h: MH };
      if (lcSide) (L.colX = colX), (L.colW = colW);
    } else {
      lc = Math.max(1, Math.floor((aW - 44) / LW));
      deptBottom = placeDepts(L, 4, WALL + 6, aW - 8, padRow);
      L.meet = { x: 4, y: deptBottom + 10, w: aW - 8, h: MH };
      L.workEnd = aW;
    }
    const full = L.meet.w;
    if (side && lcSide) {
      // узкая правая колонка: сверху в один ряд — переговорка (узкая), курилка, йога, отгрузка; под ними лаунж
      const W = L.colW, y0 = WALL + 6, inner = W - 12;
      // переговорка узкая (6 мест), но расширяется, если на совещании больше народу — остальные три комнаты делят остаток
      const inMeet = agents.filter((a) => a.meet).length;
      // зоны «Отгрузка» больше нет: переговорка, курилка, йога
      const inner2 = W - 8, mw2 = Math.round(Math.max(inner2 * 0.36, Math.min(inner2 * 0.55, Math.ceil(inMeet / 2) * 14 + 34)));
      const sw2 = Math.round((inner2 - mw2) / 2);
      L.meet = { x: L.colX, y: y0, w: mw2, h: MH };
      L.smoke = { x: L.meet.x + mw2 + 4, y: y0, w: sw2, h: MH };
      L.zen = { x: L.smoke.x + sw2 + 4, y: y0, w: L.colX + W - (L.smoke.x + sw2 + 4), h: MH };
      L.ship = null;
      L.rug = { x: L.colX, y: y0 + MH + 8, w: W, h: BAR + funFlow(0, 0, W).h + 4 };
    } else {
      // переговорка компактнее, рядом — курилка
      L.meet.w = Math.max(92, Math.round(full * 0.56));
      L.smoke = { x: L.meet.x + L.meet.w + 4, y: L.meet.y, w: full - L.meet.w - 4, h: MH };
      if (L.smoke.w < 60) (L.smoke = null), (L.meet.w = full);
      L.rug = { x: L.meet.x, y: L.meet.y + MH + 8, w: full, h: BAR + funFlow(0, 0, full).h + 4 };
    }
    const rightBottom = L.rug.y + L.rug.h;
    // медитация и отгрузка — компактные; сначала пробуем под отделами слева (там обычно пусто), иначе под лаунжем
    const zw = 132, sw = 104;
    // йога и отгрузка — всегда справа, под зоной отдыха
    if (!(side && lcSide)) {
      const zfull = L.rug.w; // во всю ширину правой колонки
      L.zen = { x: L.rug.x, y: rightBottom + 8, w: zfull, h: ZH };
      L.ship = null;
    }
    const aH = Math.max(side ? deptBottom : 0, rightBottom, L.smoke ? L.smoke.y + L.smoke.h : 0, L.zen.y + L.zen.h) + 8;
    L.fun = funFlow(L.rug.x, L.rug.y + BAR + 2, L.rug.w);
    // места в переговорке: ряд за столом, при нехватке — второй ряд перед столом
    L.seatCap = Math.max(1, Math.floor((L.meet.w - 28) / 14));
    return { L, sv, aW, aH, lh, frac, padRow };
  }

  // ---------- проходимость: агенты обходят столы, кухонную стойку и стол переговорки ----------
  const G = 4; // клетка сетки — 4 пикселя арта
  let grid = null, gw = 0, gh = 0, gridVer = 0;
  function buildGrid() {
    gw = Math.ceil(artW / G) + 1;
    gh = Math.ceil(artH / G) + 1;
    grid = new Uint8Array(gw * gh);
    const mark = (x, y, w, h, v) => {
      const x0 = Math.max(0, Math.floor(x / G)), y0 = Math.max(0, Math.floor(y / G));
      const x1 = Math.min(gw - 1, Math.floor((x + w - 1) / G)), y1 = Math.min(gh - 1, Math.floor((y + h - 1) / G));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) grid[yy * gw + xx] = v;
    };
    // стол: столешница и ножки — нельзя; за столом — проход к стулу сверху
    const desk = (d) => {
      mark(d.x - 1, d.y + 25, 46, 20, 1);
      mark(d.x + 16, d.y + 12, 12, 25, 0);
    };
    for (const d of lay.desks) if (d) desk(d);
    for (const d of lay.emptyDesks || []) desk(d);
    if (lay.cabinet) desk(lay.cabinet.desk);
    // кухонная стойка во всю ширину лаунжа
    if (lay.rug) for (const [cx0, cw] of counterParts()) mark(cx0 - 2, lay.rug.y + 12, cw + 4, 21, 1);
    // стол переговорки: передняя часть и ножки; задний ряд садится к нему сверху
    if (lay.meet) {
      const m = lay.meet;
      mark(m.x + 5, m.y + 47, m.w - 10, 9, 1);
    }
    // кофемашина и столик болталки
    if (lay.rug) mark(lay.rug.x + 3, lay.rug.y - 6, 22, 20, 1);
    if (lay.rug) mark(lay.rug.x + lay.rug.w - 46 - 6, lay.rug.y + 27, 12, 12, 1);
    gridVer++;
  }
  const cellFree = (cx, cy) => cx >= 0 && cy >= 0 && cx < gw && cy < gh && !grid[cy * gw + cx];
  // A*: путь от точки до точки по клеткам; занятые клетки — очень дорогие (чтобы выбраться, если стоишь в них)
  function findPath(x0, y0, x1, y1) {
    const sx = Math.max(0, Math.min(gw - 1, Math.round(x0 / G))), sy = Math.max(0, Math.min(gh - 1, Math.round(y0 / G)));
    const tx = Math.max(0, Math.min(gw - 1, Math.round(x1 / G))), ty = Math.max(0, Math.min(gh - 1, Math.round(y1 / G)));
    if (sx === tx && sy === ty) return [];
    const N = gw * gh, g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = [];
    const push = (i, f) => {
      heap.push([f, i]);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heap[p][0] <= heap[k][0]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]];
        k = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1, r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top;
    };
    const h = (cx, cy) => {
      const dx = Math.abs(cx - tx), dy = Math.abs(cy - ty);
      return dx + dy - 0.59 * Math.min(dx, dy);
    };
    const s0 = sy * gw + sx, t0 = ty * gw + tx;
    g[s0] = 0;
    push(s0, h(sx, sy));
    let guard = 0;
    while (heap.length && guard++ < 40000) {
      const [, i] = pop();
      if (closed[i]) continue;
      closed[i] = 1;
      if (i === t0) break;
      const cx = i % gw, cy = (i / gw) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx;
          if (closed[j]) continue;
          // по диагонали — только если не срезаем угол препятствия
          if (dx && dy && (grid[cy * gw + nx] || grid[ny * gw + cx]) && !grid[i]) continue;
          const cost = (dx && dy ? 1.41 : 1) * (grid[j] && j !== t0 ? 40 : 1);
          const ng = g[i] + cost;
          if (ng < g[j]) {
            g[j] = ng;
            from[j] = i;
            push(j, ng + h(nx, ny));
          }
        }
    }
    if (from[t0] < 0) return null;
    const cells = [];
    for (let i = t0; i !== s0 && i >= 0; i = from[i]) cells.push(i);
    cells.reverse();
    // спрямляем: идём к самой дальней клетке, до которой видно напрямую
    const pts = cells.map((i) => ({ x: (i % gw) * G, y: ((i / gw) | 0) * G }));
    const out = [];
    let cur = { x: x0, y: y0 };
    let k = 0;
    while (k < pts.length) {
      let far = k;
      for (let j = pts.length - 1; j > k; j--) if (clear(cur, pts[j])) {
        far = j;
        break;
      }
      out.push(pts[far]);
      cur = pts[far];
      k = far + 1;
    }
    if (out.length) out[out.length - 1] = { x: x1, y: y1 };
    return out;
  }
  // видно ли напрямую: все клетки на отрезке свободны
  function clear(a, b) {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (G / 2));
    for (let i = 1; i <= n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n;
      if (!cellFree(Math.round(x / G), Math.round(y / G))) return false;
    }
    return true;
  }
  // шаг к цели по пути; true — пришёл
  function walkTo(o, tx, ty, step) {
    const key = Math.round(tx) + ',' + Math.round(ty) + ':' + gridVer;
    if (o.pathKey !== key) {
      o.pathKey = key;
      o.path = grid && !clear({ x: o.x, y: o.y }, { x: tx, y: ty }) ? findPath(o.x, o.y, tx, ty) || [{ x: tx, y: ty }] : [{ x: tx, y: ty }];
      if (!o.path.length) o.path = [{ x: tx, y: ty }];
    }
    let left = step;
    while (left > 0 && o.path.length) {
      const p = o.path[0], dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy);
      if (d <= left) {
        o.x = p.x;
        o.y = p.y;
        left -= d;
        o.path.shift();
      } else {
        o.x += (dx / d) * left;
        o.y += (dy / d) * left;
        left = 0;
      }
    }
    return !o.path.length;
  }

  // Без вертикальной прокрутки: берём самый крупный масштаб, при котором офис влезает по высоте.
  // Масштабы — только такие, где пиксель арта ложится на целое число точек экрана (картинка остаётся чёткой).
  function layout() {
    const cssW = Math.max(160, wrap.clientWidth), cssH = Math.max(120, wrap.clientHeight - 2);
    const dpr = window.devicePixelRatio || 1;
    const maxS = cssW < 520 ? 2 : 3;
    const scales = [];
    for (let k = Math.round(maxS * dpr); k / dpr >= 1; k--) scales.push(k / dpr);
    if (!scales.length) scales.push(maxS);
    let best = null;
    // телефон и планшет: офис крупно, листается вниз (вписывать по высоте — значит сделать всё мелким).
    // Узкий экран — столбиком: отделы, под ними переговорка и лаунж; шире (планшет, телефон боком) — как на компьютере.
    // ?touch — проверить сенсорную раскладку с компьютера
    const touch = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || /[?&]touch\b/.test(location.search);
    if (cssW < 640 || (touch && cssW < 1200)) {
      const narrow = cssW < 640;
      const want = narrow ? 2 : cssW < 900 ? 2 : 2.5;
      const sv = scales.find((k) => k <= want && cssW / k >= (narrow ? 180 : 4 * CW + 2 * LW + 40)) || scales[scales.length - 1];
      best = { ...plan(cssW, sv, 0.42, LH, 0, narrow), fits: true };
    }
    for (const sv of best ? [] : scales) {
      // пуфы в лаунже можно поставить чуть теснее (44 вместо 50), если иначе не влезает
      // правая колонка — как можно уже (отделам просторнее): 3 столбца пуфов, шире — только если иначе не влезает по высоте
      let found = false;
      for (let lc = 5; lc <= 9 && !found; lc++)
        for (const lh of [LH, 44]) {
          if (found) break;
          const p = plan(cssW, sv, 0.42, lh, 0, false, lc);
          if (!p.L.side) continue;
          const fits = p.aH * sv <= cssH;
          if (fits) (best = { ...p, fits, lc }), (found = true);
          else if (!best || (!best.fits && p.aH * sv < best.aH * best.sv)) best = { ...p, fits, lc };
        }
      if (!found)
        for (const [frac, lh] of [[0.36, LH], [0.42, LH], [0.48, LH], [0.3, LH], [0.42, 44], [0.48, 44], [0.54, 44]]) {
          const p = plan(cssW, sv, frac, lh);
          const fits = p.aH * sv <= cssH;
          if (fits && (!best || !best.fits || sv > best.sv || (sv === best.sv && (lh > best.lh || (lh === best.lh && p.aH < best.aH))))) best = { ...p, fits };
          else if (!fits && (!best || (!best.fits && p.aH * sv < best.aH * best.sv))) best = { ...p, fits };
        }
      if (best && best.fits && best.sv === sv) break; // крупнее уже не будет
    }
    // отделы чуть вытягиваем (не больше 20 на ряд), чтобы их низ совпал с низом правой колонки — без огромных пустых блоков
    if (best.fits && best.L.side) {
      // Офисная зона всегда до самого низа экрана — ряды отделов тянем, пока влезает по высоте
      for (let pad = 1; pad <= 400; pad += 1) {
        const p = plan(cssW, best.sv, best.frac, best.lh, pad, false, best.lc || 0);
        if (p.aH * p.sv > cssH) break;
        best = { ...p, fits: true, lc: best.lc };
      }
    }
    S = best.sv;
    artW = best.aW;
    window.__aoDbg = { S, artW, aH: best.aH, fits: best.fits, frac: best.frac, lh: best.lh, lc: best.lc || 0, cssW, cssH, tryLc: (sv, lc, lh) => { const p = plan(cssW, sv, 0.42, lh || LH, 0, false, lc); return { aH: p.aH, need: cssH / sv, depts: Math.max(...p.L.depts.map((g) => g.y + g.h)), meet: p.L.meet.y + p.L.meet.h, right: p.L.rug.y + p.L.rug.h, colW: p.L.colW }; } };
    artH = Math.max(best.aH, Math.ceil(cssH / S));
    lay = best.L;
    buildGrid();
    // присваивание width/height стирает холст, поэтому трогаем размер только когда он изменился
    const w = Math.round(artW * S * dpr), h = Math.round(artH * S * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
      cv.style.width = artW * S + 'px';
      cv.style.height = artH * S + 'px';
      last = 0;
    }
  }

  function seatPos(k) {
    const m = lay.meet, cap = lay.seatCap;
    const row = k < cap ? 0 : 1, col = k % cap;
    const x0 = m.x + Math.floor((m.w - cap * 14) / 2) + 7;
    return { x: x0 + col * 14, y: m.y + (row ? 67 : 46), row };
  }
  function zenPos(k) {
    const z = lay.zen, n = Math.max(1, Math.floor((z.w - 34) / 16));
    return { x: z.x + 30 + (k % n) * 16, y: z.y + z.h - 6 - (Math.floor(k / n) % 2) * 9 };
  }
  function mailPos(k) {
    const sh = lay.ship;
    return { x: sh.x + 22 + (k % 3) * 9, y: sh.y + sh.h - 6 - (Math.floor(k / 3) % 2) * 4 };
  }
  // планёрка: все за столом переговорки, кому не хватило мест — стоят у двери
  function standPos(k) {
    const cap = lay.seatCap, m = lay.meet;
    if (k < cap * 2) return seatPos(k);
    const j = k - cap * 2, n = Math.max(1, Math.floor((m.w - 16) / 12));
    return { x: m.x + 10 + (j % n) * 12, y: m.y + m.h + 14 + Math.floor(j / n) * 4, row: 1 };
  }
  function smokePos(k) {
    const s = lay.smoke, n = Math.max(1, Math.floor((s.w - 14) / 15));
    return { x: s.x + 10 + (k % n) * 15, y: s.y + (Math.floor(k / n) % 2 ? 60 : 47) };
  }
  // Курилка: кто вне офиса (вкладка открыта, агент не запущен) и отдыхающие на перекуре
  // ---------- распорядок свободного агента ----------
  // Занятие выбирается один раз и длится своё время; одно и то же — не чаще, чем позволяет перерыв.
  // Только что закончил работу — сначала кофе. Секунды: длительность от–до, перерыв, вес выбора.
  const LEISURE = {
    coffee: { min: 40, max: 70, cool: 10 * 60, w: 2 },
    smoke: { min: 50, max: 90, cool: 15 * 60, w: 2 },
    chat: { min: 60, max: 120, cool: 8 * 60, w: 2 },
    yoga: { min: 60, max: 120, cool: 20 * 60, w: 1.2 },
    rest: { min: 120, max: 240, cool: 0, w: 2.5 },
    foos: { min: 70, max: 160, cool: 8 * 60, w: 2.5 },
    read: { min: 90, max: 200, cool: 10 * 60, w: 1.5 },
    cards: { min: 90, max: 200, cool: 10 * 60, w: 2 },
    dance: { min: 40, max: 90, cool: 12 * 60, w: 1.5 },
    box: { min: 50, max: 110, cool: 12 * 60, w: 1.5 },
    kar: { min: 60, max: 130, cool: 12 * 60, w: 1.5 },
    hockey: { min: 60, max: 140, cool: 8 * 60, w: 2 },
    band: { min: 80, max: 200, cool: 10 * 60, w: 3 },
    game: { min: 90, max: 240, cool: 10 * 60, w: 3 },
    gym: { min: 60, max: 130, cool: 15 * 60, w: 1.5 },
    pong: { min: 60, max: 130, cool: 8 * 60, w: 2 },
    pizza: { min: 40, max: 80, cool: 30 * 60, w: 5 },
  };
  function startPlan(act, kind, since) {
    const v = LEISURE[kind], tn = Date.now();
    act.lastDone = act.lastDone || {};
    act.lastDone[kind] = tn;
    return { kind, since, until: tn + (v.min + Math.random() * (v.max - v.min)) * 1000 };
  }
  function pickNext(act) {
    const tn = Date.now(), last = act.lastDone || {}, prev = act.plan && act.plan.kind;
    const opts = Object.entries(LEISURE).filter(
      ([k, v]) => k !== prev && (k !== 'smoke' || (act.look.smoke && lay.smoke)) && (k !== 'yoga' || lay.zen) && (!(FUN_KINDS.includes(k)) || (lay.fun && !partyHats)) && (k !== 'pizza' || pizzaTime()) && (k !== 'coffee' || !coffeeBroken()) && (!last[k] || tn - last[k] > v.cool * 1000)
    );
    let sum = 0;
    for (const [, v] of opts) sum += v.w;
    let r = Math.random() * sum;
    for (const [k, v] of opts) if ((r -= v.w) <= 0) return k;
    return 'rest';
  }
  function leisure(a) {
    const act = actors.get(a.id), tn = Date.now();
    let p = act.plan;
    if (!p || p.since !== a.since) {
      // статус сменился: только что освободился — за кофе (если давно не пил), иначе — по распорядку
      const fresh = tn - (a.since || 0) < 60 * 1000, coffeeOk = !act.lastDone || !act.lastDone.coffee || tn - act.lastDone.coffee > 3 * 60 * 1000;
      act.plan = p = startPlan(act, fresh && coffeeOk && !coffeeBroken() ? 'coffee' : pickNext(act), a.since);
    } else if (tn > p.until) act.plan = p = startPlan(act, pickNext(act), a.since);
    return p.kind;
  }
  function wantsSmoke(a, t) {
    if (a.status !== 'idle' || inMeeting(a)) return false;
    if (a.asleep) return true;
    if (!actors.get(a.id).look.smoke) return false;
    const P = 90, look = actors.get(a.id).look;
    return now() - a.since > 15000 && (t + look.phase * P + 37) % P < 13;
  }
  // кухонная стойка — две половины с проходом посередине: [x, ширина]
  const PASS = 18;
  function counterParts() {
    const g = lay.rug, x0 = g.x + 3, w = g.w - 6, half = Math.floor((w - PASS) / 2);
    return [[x0, half], [x0 + w - half, half]];
  }
  // болталка: высокий столик в дальнем от кофемашины конце кухни; вокруг — свободные агенты
  function chatTable() {
    const g = lay.rug;
    return { x: g.x + g.w - 46, y: g.y + 40 };
  }
  function chatPos(k) {
    const c = chatTable(), side = k % 2 ? 1 : -1, ring = Math.floor(k / 2);
    return { x: c.x + side * (11 + ring * 9), y: c.y + (ring % 2 ? -2 : 0) };
  }
  // свободный агент иногда идёт поболтать (если есть хотя бы ещё один желающий)
  function wantsChat(a, t) {
    if (a.status !== 'idle' || a.asleep || inMeeting(a) || a.unread) return false;
    if (now() - a.since < 20000) return false;
    const P = 140, look = actors.get(a.id).look;
    return (t + look.phase * P + 47) % P < 55;
  }
  // разговоры от сценариста: свежий разговор показываем по репликам, пока его участники у столика
  let talksData = { talks: [] }, talkTry = 0;
  // сколько держать реплику: успеть прочитать (≈ 4,5–10 с) + пауза между репликами
  const lineMs = (text) => Math.min(10000, Math.max(4500, 2000 + text.length * 60));
  const GAP_MS = 700;
  const talkStart = new Map(); // разговор -> когда его участники собрались у столика
  const talkTotal = (talk) => talk.lines.reduce((a, l) => a + lineMs(l.text) + GAP_MS, 0);
  function currentChat(chatting, t) {
    if (chatting.length < 2) return null;
    const here = new Map(chatting.map((s) => [s.a.id, s]));
    const tn = Date.now();
    const talk = [...(talksData.talks || [])].reverse().find((x) => tn - x.at < 8 * 60 * 1000 && x.lines.filter((l) => here.has(l.who)).length >= 2);
    if (talk) {
      if (!talkStart.has(talk.at)) talkStart.set(talk.at, tn);
      // строго по очереди, по одной реплике; после последней — короткая пауза и ещё раз сначала
      let el = (tn - talkStart.get(talk.at)) % (talkTotal(talk) + 3000);
      for (const l of talk.lines) {
        const d = lineMs(l.text);
        if (el < d) return here.has(l.who) ? { sp: here.get(l.who), text: l.text, real: true } : null;
        el -= d;
        if (el < GAP_MS) return { sp: null, pause: true };
        el -= GAP_MS;
      }
      return { sp: null, pause: true };
    }
    const k = Math.floor(t / 5), sp = chatting[k % chatting.length];
    if (t % 5 > 4.3) return { sp: null, pause: true };
    return { sp, text: CHAT_LINES[(k * 7 + sp.i * 3) % CHAT_LINES.length], real: false };
  }
  // у столика двое и больше — раз в минуту просим сценариста (сервер сам не даст чаще раза в 10 минут)
  function maybeTalk(chatting) {
    if (chatting.length < 2 || office.talks === false || replayT) return;
    const tn = Date.now();
    if (tn - talkTry < 60 * 1000) return;
    const last = Math.max(0, ...(talksData.talks || []).map((x) => x.at));
    if (tn - last < 10 * 60 * 1000) return;
    talkTry = tn;
    vscode.postMessage({ type: 'talks', op: 'make', ids: chatting.map((s) => s.a.id) });
  }
  const CHAT_LINES = ['кто сломал прод?', '☕ ещё по одной?', 'пятница!', 'видел новый баг?', '😂', 'а тесты зелёные?', 'обед скоро?', 'я всё задеплоил', 'кот опять на столе', '🍕', 'у кого лимиты?', 'слушай, а Директор…', 'ну это фича', 'го на планёрку', '👀', 'я в отпуск хочу', 'кто взял мою кружку?', 'контекст кончается…'];
  function coffeePos(k) {
    // первый — у кофемашины, остальные — вдоль стойки, не заходя в болталку справа
    const g = lay.rug, n = Math.max(1, Math.floor((counterParts()[0][1] - 14) / 16));
    const row = Math.floor(k / n), col = k % n;
    return { x: g.x + 14 + col * 16 + row * 8, y: g.y + 40 + row * 5 };
  }

  // ---------- рисование ----------
  // окрашивание волос: пока рисуется причёска, пиксели цветов волос перекрашиваются по узору
  let dye = null;
  // худая голова: всё, что рисуется на голове, сжимается к центру — крайние столбцы сдвигаются на пиксель внутрь
  let squeeze = null;
  // squeezeIn — для глаз, бровей, рта и очков: на худом лице и они сдвигаются к центру
  let squeezeIn = false;
  function R(x, y, w, h, c) {
    if (squeeze && w > 0) {
      x = Math.round(x);
      const cx = squeeze;
      const lo = squeezeIn ? -2 : -6, hi = squeezeIn ? 1 : 5;
      const map = (u) => (u <= lo ? u + 1 : u >= hi ? u - 1 : u);
      // разрезаем на три части: левый край, середина, правый край — середина остаётся целым прямоугольником
      const a = Math.max(x, cx - 99), b = x + w;
      const segs = [[a, Math.min(b, cx + lo + 1)], [Math.max(a, cx + lo + 1), Math.min(b, cx + hi)], [Math.max(a, cx + hi), b]];
      for (const [s0, s1] of segs) if (s1 > s0) {
        const n0 = cx + map(s0 - cx), n1 = cx + map(s1 - 1 - cx) + 1;
        Rraw(n0, y, n1 - n0, h, c);
      }
      return;
    }
    Rraw(x, y, w, h, c);
  }
  function Rraw(x, y, w, h, c) {
    if (dye && dye.set.has(c)) return dyeRect(Math.round(x), Math.round(y), w, h, c);
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  }
  const RAINBOW = ['#ff4d6d', '#ff9f1c', '#ffd166', '#7ee787', '#4fc3f7', '#9b5de5'];
  function mixHex(a, b, k) {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const A = p(a), B = p(b);
    return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('');
  }
  function dyeRect(x0, y0, w, h, c) {
    const { x, H, kind, base, c2 } = dye;
    const tone = c === dye.hl ? 0.25 : c === dye.hd ? -0.25 : 0;
    for (let py = y0; py < y0 + h; py++)
      for (let px = x0; px < x0 + w; px++) {
        const u = px - x, v = py - H;
        let col = null;
        if (kind === 1 && v >= 2) col = c2; // кончики
        else if (kind === 2 && v <= 0) col = c2; // цветные корни
        else if (kind === 3 && ((u + 12) % 3 === 0)) col = c2; // пряди
        else if (kind === 4 && u < 0) col = c2; // половина на половину
        else if (kind === 5 && ((px * 7 + py * 13) % 5 === 0)) col = c2; // мелирование
        else if (kind === 6) col = RAINBOW[(((v + 8) % 6) + 6) % 6]; // радуга
        else if (kind === 7 && (((v % 2) + 2) % 2 === 0)) col = c2; // полоски
        else if (kind === 8) col = mixHex(base, c2, Math.max(0, Math.min(1, (v + 4) / 16))); // градиент
        else if (kind === 9 && v >= 1 && v <= 4) col = c2; // цветная чёлка
        ctx.fillStyle = col ? (tone ? shade(col, tone) : col) : c;
        ctx.fillRect(px, py, 1, 1);
      }
  }

  function sky(hour) {
    if (hour >= 22 || hour < 6) return ['#0f1630', '#1b2546', true];
    if (hour < 8) return ['#f2a65a', '#f7c987', false];
    if (hour < 18) return ['#8fc7e8', '#b7dcf2', false];
    if (hour < 22) return ['#e9805b', '#f3b37a', false];
  }

  // ---------- характер отделов: свой пол, предметы по профилю, оживающие вещи ----------
  // стиль подбирается по названию отдела; нейтральный — для незнакомых названий
  const DEPT_THEMES = [
    [/игр|game|деревн/i, 'village'],
    [/креатив|видео|video|моуш|motion|кино/i, 'studio'],
    [/фото/i, 'photo'],
    [/ии |ии$|^ии|ai\b|разработ|dev|код/i, 'tech'],
    [/продукт|product/i, 'product'],
    [/печат|print|книг/i, 'print'],
    [/пиар|pr\b|бренд|smm|маркет/i, 'press'],
    [/копирайт|текст|редакц/i, 'writer'],
    [/руковод|директор|cto|ceo|правлен/i, 'exec'],
    [/менеджер|офис|управ/i, 'office'],
  ];
  const THEME = {
    village: { floor: 'planks', props: ['sack', 'wheel'] },
    studio: { floor: 'tape', props: ['camera', 'clapper'] },
    photo: { floor: 'light', props: ['softbox', 'photocam'] },
    tech: { floor: 'grid', props: ['server', 'laptop'] },
    product: { floor: 'grid', props: ['kanban', 'phone'] },
    print: { floor: 'light', props: ['shelf', 'printer'] },
    press: { floor: 'carpet', props: ['news', 'mega'] },
    writer: { floor: 'carpet', props: ['typewriter', 'balls'] },
    office: { floor: 'carpet', props: ['chart', 'binders'] },
    exec: { floor: 'parquet', props: ['archboard', 'trophy'] }, // руководство: паркет ёлочкой, ковёр, схема архитектуры и кубок
    neutral: { floor: null, props: ['shelf', 'cactus'] },
  };
  const themeOf = (name) => {
    for (const [re, k] of DEPT_THEMES) if (re.test(name || '')) return k;
    return 'neutral';
  };
  // пол отдела — в фон (рисуется один раз, а не каждый кадр)
  function paintDeptFloors() {
    for (const g of lay.depts || []) {
      if (!g.name) continue;
      const th = THEME[themeOf(g.name)];
      const x0 = g.x + 1, y0 = g.y + 2, w = g.w - 2, h = g.h - 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, w, h);
      ctx.clip();
      if (th.floor === 'planks') {
        R(x0, y0, w, h, '#8a5d33b0');
        for (let y = y0, r = 0; y < y0 + h; y += 6, r++) if (r % 2) R(x0, y, w, 5, '#9a6a3c40'); // полосы досок чуть разного тона
        for (let y = y0 + 5; y < y0 + h; y += 6) R(x0, y, w, 1, '#4a301a80');
        for (let y = y0, r = 0; y < y0 + h; y += 6, r++) for (let x = x0 + (r % 3) * 13; x < x0 + w; x += 39) R(x, y, 1, 5, '#4a301a70');
      } else if (th.floor === 'tape') {
        R(x0, y0, w, h, '#0b0c1255');
        for (let x = x0 + 18; x < x0 + w - 6; x += 46) for (let y = y0 + 20; y < y0 + h - 6; y += 34) (R(x - 3, y, 7, 1, '#ffd16699'), R(x, y - 3, 1, 7, '#ffd16699'));
      } else if (th.floor === 'grid') {
        R(x0, y0, w, h, '#0f1a2a30');
        for (let x = x0 + 7; x < x0 + w; x += 8) R(x, y0, 1, h, '#9fc4ff14');
        for (let y = y0 + 7; y < y0 + h; y += 8) R(x0, y, w, 1, '#9fc4ff14');
      } else if (th.floor === 'light') {
        R(x0, y0, w, h, '#ffffff16');
        for (let y = y0 + 9; y < y0 + h; y += 10) R(x0, y, w, 1, '#ffffff10');
      } else if (th.floor === 'parquet') {
        // тёмный паркет ёлочкой + бордовый ковёр с золотой каймой по центру комнаты
        R(x0, y0, w, h, '#4a2e1c');
        for (let y = y0, r = 0; y < y0 + h; y += 4, r++)
          for (let x = x0 - 8 + (r % 2) * 4; x < x0 + w; x += 8) (R(x, y, 4, 2, '#5a3822'), R(x + 4, y + 2, 4, 2, '#3e2616'), R(x, y + 3, 8, 1, '#2e1c10'));
        const rw = Math.min(w - 12, 70), rh = Math.min(h - 26, 46), rx = x0 + Math.round((w - rw) / 2), ry = y0 + Math.round((h - rh) / 2) + 6;
        R(rx, ry, rw, rh, '#c9a227'); R(rx + 1, ry + 1, rw - 2, rh - 2, '#6e1f24'); R(rx + 3, ry + 3, rw - 6, rh - 6, '#8a2a30');
        R(rx + 4, ry + 4, rw - 8, 1, '#c9a22780'); R(rx + 4, ry + rh - 5, rw - 8, 1, '#c9a22780'); R(rx + 4, ry + 4, 1, rh - 8, '#c9a22780'); R(rx + rw - 5, ry + 4, 1, rh - 8, '#c9a22780');
        for (let x = rx + 2; x < rx + rw - 1; x += 3) (R(x, ry - 1, 1, 1, '#d8c48a'), R(x, ry + rh, 1, 1, '#d8c48a')); // бахрома
      } else if (th.floor === 'carpet') {
        R(x0, y0, w, h, g.color + '18');
        for (let y = y0 + 1, r = 0; y < y0 + h; y += 3, r++) for (let x = x0 + (r % 2) * 2; x < x0 + w; x += 4) R(x, y, 1, 1, '#ffffff0c');
      }
      ctx.restore();
    }
  }
  // предмет 11×9 в точке (x, y); busy — в отделе кто-то работает; t — время для анимации
  function drawProp(kind, x, y, busy, t) {
    const blink = Math.floor(t * 2) % 2 === 0;
    switch (kind) {
      case 'sack': R(x + 1, y + 2, 8, 7, '#d8c9a3'); R(x + 2, y + 1, 6, 1, '#c4b48c'); R(x + 3, y, 4, 1, '#8a6a40'); R(x + 3, y + 4, 4, 2, '#b09a6a'); R(x + 1, y + 8, 8, 1, '#b8a67c'); break;
      case 'wheel':
        R(x + 3, y, 5, 1, '#6b4426'); R(x + 3, y + 8, 5, 1, '#6b4426'); R(x + 1, y + 2, 1, 5, '#6b4426'); R(x + 9, y + 2, 1, 5, '#6b4426');
        R(x + 2, y + 1, 1, 1, '#6b4426'); R(x + 8, y + 1, 1, 1, '#6b4426'); R(x + 2, y + 7, 1, 1, '#6b4426'); R(x + 8, y + 7, 1, 1, '#6b4426');
        R(x + 5, y + 1, 1, 7, '#8a5a32'); R(x + 2, y + 4, 7, 1, '#8a5a32'); R(x + 5, y + 4, 1, 1, '#c9a227'); break;
      case 'camera':
        R(x + 1, y + 1, 7, 4, '#2b2f3b'); R(x + 8, y + 2, 2, 2, '#5a6070'); R(x + 2, y, 3, 1, '#2b2f3b');
        R(x + 4, y + 5, 1, 4, '#8a93a6'); R(x + 2, y + 8, 1, 1, '#8a93a6'); R(x + 6, y + 8, 1, 1, '#8a93a6'); R(x + 3, y + 7, 1, 1, '#8a93a6'); R(x + 5, y + 7, 1, 1, '#8a93a6');
        if (busy && blink) R(x + 2, y + 2, 1, 1, '#ff3b3b'); // запись идёт
        break;
      case 'clapper':
        R(x, y + 3, 10, 6, '#1a1c24'); R(x + 2, y + 5, 6, 1, '#f4f1ea'); R(x + 2, y + 7, 4, 1, '#8a93a6');
        for (let k = 0; k < 5; k++) R(x + k * 2, y + 1, 2, 2, k % 2 ? '#1a1c24' : '#f4f1ea');
        break;
      case 'softbox':
        R(x + 1, y, 8, 5, '#f4f1ea'); R(x + 2, y + 1, 6, 3, busy ? '#fff8d0' : '#e3dfd5'); R(x + 4, y + 5, 1, 4, '#8a93a6'); R(x + 2, y + 8, 5, 1, '#8a93a6'); break;
      case 'photocam': R(x + 1, y + 3, 9, 5, '#2b2f3b'); R(x + 4, y + 4, 3, 3, '#5a6070'); R(x + 5, y + 5, 1, 1, '#9fc4ff'); R(x + 2, y + 2, 3, 1, '#2b2f3b'); if (busy && Math.floor(t * 0.7) % 4 === 0) R(x + 7, y + 2, 2, 1, '#ffffff'); break;
      case 'server': {
        R(x + 1, y, 8, 9, '#20243a'); R(x + 2, y + 1, 6, 7, '#2c3150');
        for (let k = 0; k < 3; k++) {
          R(x + 2, y + 2 + k * 2, 6, 1, '#3a4066');
          const on = busy ? (Math.floor(t * 8) + k * 3) % 4 !== 0 : (Math.floor(t * 1.5) + k) % 3 === 0;
          R(x + 7, y + 2 + k * 2, 1, 1, on ? (k === 1 ? '#ffd166' : '#5ad67d') : '#2a5a3a');
        }
        break;
      }
      case 'laptop': R(x + 1, y + 2, 8, 5, '#9aa3b8'); R(x + 2, y + 3, 6, 3, busy ? '#79c0ff' : '#3a4a66'); R(x, y + 7, 10, 2, '#c0c6d0'); break;
      case 'kanban':
        R(x, y, 11, 9, '#f4f1ea'); R(x + 3, y + 1, 1, 7, '#d6d3cc'); R(x + 7, y + 1, 1, 7, '#d6d3cc');
        R(x + 1, y + 1, 2, 2, '#ffd166'); R(x + 1, y + 4, 2, 2, '#ff8fa3'); R(x + 4, y + 1, 2, 2, '#79c0ff'); R(x + 8, y + 1, 2, 2, '#7ee787'); R(x + 8, y + 4, 2, 2, '#7ee787'); break;
      case 'phone': R(x + 3, y, 5, 9, '#14161f'); R(x + 4, y + 1, 3, 6, busy ? '#d2a8ff' : '#3a2f55'); R(x + 5, y + 8, 1, 1, '#5a6070'); break;
      case 'shelf':
        R(x, y + 8, 11, 1, '#6b4426'); R(x, y + 3, 11, 1, '#6b4426');
        R(x + 1, y + 4, 2, 4, '#e76f51'); R(x + 3, y + 5, 2, 3, '#2a9d8f'); R(x + 5, y + 4, 1, 4, '#f4a261'); R(x + 7, y + 5, 3, 3, '#f4f1ea'); R(x + 7, y + 6, 3, 1, '#c9a227');
        R(x + 2, y, 3, 3, '#8ecae6'); R(x + 6, y + 1, 4, 2, '#ffb4a2'); break;
      case 'printer': {
        R(x, y + 4, 11, 5, '#d6d3cc'); R(x, y + 4, 11, 1, '#b8b4ac'); R(x + 2, y + 2, 7, 2, '#c4c0b6'); R(x + 8, y + 6, 2, 1, busy ? '#5ad67d' : '#7d7a72');
        // лист выезжает, пока отдел работает
        const out = busy ? Math.floor(t * 2) % 4 : 0;
        if (out) R(x + 3, y + 8, 5, out, '#f4f1ea');
        R(x + 3, y + 1, 5, 2, '#f4f1ea'); break;
      }
      case 'news': R(x, y + 5, 10, 4, '#e8e4d8'); R(x, y + 5, 10, 1, '#c9c4b6'); R(x + 1, y + 3, 9, 2, '#f4f1ea'); R(x + 2, y + 3, 4, 1, '#3a3f55'); R(x + 2, y + 7, 6, 1, '#9a978e'); break;
      case 'mega': R(x + 1, y + 3, 2, 3, '#d64545'); R(x + 3, y + 2, 2, 5, '#e85d5d'); R(x + 5, y + 1, 3, 7, '#f07070'); R(x + 3, y + 7, 1, 2, '#3a3f55'); if (busy && blink) (R(x + 9, y + 2, 1, 1, '#ffd166'), R(x + 9, y + 6, 1, 1, '#ffd166'), R(x + 10, y + 4, 1, 1, '#ffd166')); break;
      case 'typewriter':
        R(x, y + 4, 11, 5, '#2f4f4f'); R(x + 1, y + 5, 9, 1, '#3d6363'); R(x + 3, y, 5, 4, '#f4f1ea');
        for (let k = 0; k < 4; k++) R(x + 1 + k * 2 + (k > 1 ? 1 : 0), y + 7, 1, 1, busy && (Math.floor(t * 9) + k) % 4 === 0 ? '#ffd166' : '#c0c6d0');
        if (busy) R(x + 4, y + 1 + (Math.floor(t * 3) % 3), 3, 1, '#9a978e'); // строчка на листе
        break;
      case 'balls': R(x + 1, y + 6, 3, 3, '#f4f1ea'); R(x + 2, y + 6, 1, 1, '#d6d3cc'); R(x + 5, y + 7, 2, 2, '#e8e4d8'); R(x + 8, y + 5, 3, 3, '#f4f1ea'); R(x + 9, y + 6, 1, 1, '#d6d3cc'); break;
      case 'chart': R(x, y, 11, 9, '#f4f1ea'); R(x + 1, y + 1, 9, 7, '#ffffff'); R(x + 2, y + 5, 1, 2, '#4f86c6'); R(x + 4, y + 4, 1, 3, '#4f86c6'); R(x + 6, y + 3, 1, 4, '#2a9d8f'); R(x + 8, y + 2, 1, 5, '#e76f51'); break;
      case 'archboard': // доска со схемой архитектуры: блоки и стрелки
        R(x, y, 11, 9, '#e8ecf4'); R(x, y, 11, 1, '#5a6070'); R(x, y + 8, 11, 1, '#5a6070');
        R(x + 1, y + 2, 3, 2, '#4f86c6'); R(x + 7, y + 2, 3, 2, '#2a9d8f'); R(x + 4, y + 5, 3, 2, busy && blink ? '#ffd166' : '#e76f51');
        R(x + 4, y + 3, 3, 1, '#14161f'); R(x + 2, y + 4, 1, 2, '#14161f'); R(x + 8, y + 4, 1, 2, '#14161f'); R(x + 3, y + 5, 1, 1, '#14161f'); R(x + 7, y + 5, 1, 1, '#14161f');
        break;
      case 'trophy': // золотой кубок на подставке
        R(x + 2, y, 7, 1, '#ffd166'); R(x + 2, y + 1, 7, 3, '#d4a017'); R(x + 3, y + 1, 1, 3, '#ffe9a8');
        R(x + 1, y + 1, 1, 2, '#d4a017'); R(x + 9, y + 1, 1, 2, '#d4a017'); R(x + 3, y + 4, 5, 1, '#b8860b'); R(x + 5, y + 5, 1, 2, '#b8860b');
        R(x + 3, y + 7, 5, 2, '#3a2a20'); R(x + 4, y + 7, 3, 1, '#c9a227');
        if (blink && busy) R(x + 7, y + 1, 1, 1, '#ffffff');
        break;
      case 'binders': R(x, y + 1, 2, 8, '#4f86c6'); R(x + 2, y + 2, 2, 7, '#e76f51'); R(x + 4, y + 1, 2, 8, '#2a9d8f'); R(x + 6, y + 3, 2, 6, '#ffd166'); for (let k = 0; k < 4; k++) R(x + k * 2, y + 5, 2, 1, '#f4f1ea'); R(x, y + 8, 9, 1, '#6b4426'); break;
      case 'cactus': R(x + 3, y + 6, 5, 3, '#b5651d'); R(x + 5, y + 1, 2, 5, '#4caf50'); R(x + 3, y + 2, 1, 2, '#4caf50'); R(x + 4, y + 3, 1, 1, '#4caf50'); R(x + 8, y + 3, 1, 2, '#4caf50'); R(x + 7, y + 4, 1, 1, '#4caf50'); break;
    }
  }
  // предметы — на полосе с табличкой, слева и справа от неё (если хватает места)
  function drawDeptProps(t) {
    ctx.save();
    ctx.font = '600 11px ' + font;
    for (const g of lay.depts || []) {
      if (!g.name || g.w < 40) continue;
      const th = THEME[themeOf(g.name)];
      const signW = (ctx.measureText(g.name).width + 14) / S;
      const side = (g.w - signW) / 2;
      const busy = g.idx.some((i) => agents[i] && agents[i].status === 'busy');
      if (themeOf(g.name) === 'exec') {
        // узкий кабинет: схема архитектуры — на стене слева вверху, кубок — слева внизу (у таблички места нет)
        drawProp('archboard', g.x + 4, g.y + 14, busy, t);
        drawProp('trophy', g.x + 4, g.y + g.h - 14, busy, t + 0.5);
        continue;
      }
      if (side >= 16) drawProp(th.props[0], g.x + 3, g.y + 3, busy, t);
      if (side >= 30) drawProp(th.props[1], g.x + 16, g.y + 3, busy, t);
      if (side >= 16) drawProp(th.props[1], g.x + g.w - 14, g.y + 3, busy, t + 0.5);
      if (side >= 30) drawProp(th.props[0], g.x + g.w - 27, g.y + 3, busy, t + 0.25);
    }
    ctx.restore();
  }
  function background() {
    const key = artW + 'x' + artH + '|' + office.wall + '|' + office.floor + '|' + (lay.depts || []).map((g) => g.name + ':' + g.x + ',' + g.y + ',' + g.w + ',' + g.h).join(';');
    if (bg && bgKey === key) return bg;
    bg = document.createElement('canvas');
    bg.width = artW;
    bg.height = artH;
    const saved = ctx;
    ctx = bg.getContext('2d');
    try {
      paintWall();
      paintFloor();
      paintDeptFloors();
    } finally {
      ctx = saved;
    }
    bgKey = key;
    return bg;
  }
  function paintWall() {
    const w = WALLS[office.wall] || WALLS[0];
    R(0, 0, artW, WALL, w.c);
    if (w.pat === 'brick')
      for (let y = 0, r = 0; y < WALL - 3; y += 5, r++) {
        R(0, y + 4, artW, 1, '#7d3b2e');
        for (let x = (r % 2) * 6; x < artW; x += 12) R(x, y, 1, 4, '#7d3b2e');
      }
    if (w.pat === 'planks') for (let x = 4; x < artW; x += 9) R(x, 0, 1, WALL - 3, '#5f4129');
    if (w.pat === 'dots') for (let y = 3, r = 0; y < WALL - 4; y += 6, r++) for (let x = (r % 2) * 4 + 2; x < artW; x += 8) R(x, y, 1, 1, '#f4d6da');
    if (w.pat === 'neon') {
      R(0, 1, artW, 1, '#3ad6ff');
      for (let x = 10; x < artW; x += 30) R(x, 4, 1, WALL - 8, '#2a2048');
    }
    R(0, WALL - 3, artW, 3, w.b);
  }
  function paintFloor() {
    const y0 = WALL, H = artH - WALL;
    const parquet = (base, line) => {
      R(0, y0, artW, H, base);
      for (let y = y0 + 11; y < artH; y += 12) R(0, y, artW, 1, line);
      for (let y = y0, r = 0; y < artH; y += 12, r++) for (let x = (r % 2) * 20 + 8; x < artW; x += 40) R(x, y, 1, 11, line);
    };
    switch (office.floor) {
      case 1: parquet('#4e3829', '#3f2d20'); break;
      case 2:
        R(0, y0, artW, H, '#a37a52');
        for (let y = y0, r = 0; y < artH; y += 4, r++)
          for (let x = (r % 2) * 4 - 4; x < artW; x += 8) {
            R(x, y, 8, 4, ((x + r * 4) / 8) % 2 ? '#a37a52' : '#916a44');
            R(x, y, 1, 4, '#7d5a3a');
          }
        break;
      case 3:
        for (let y = y0; y < artH; y += 12) for (let x = 0; x < artW; x += 12) R(x, y, 12, 12, ((x + y - y0) / 12) % 2 ? '#d9d4c7' : '#c4bdae');
        break;
      case 4:
        R(0, y0, artW, H, '#8d8f93');
        for (let i = 0; i < (artW * H) / 26; i++) R((i * 73) % artW, y0 + ((i * 151) % H), 1, 1, i % 2 ? '#7f8185' : '#9b9da1');
        for (let x = 48; x < artW; x += 96) R(x, y0, 1, H, '#7a7c80');
        for (let y = y0 + 48; y < artH; y += 96) R(0, y, artW, 1, '#7a7c80');
        break;
      case 5:
        R(0, y0, artW, H, '#4a5a7a');
        for (let y = y0; y < artH; y += 3) for (let x = (y % 2) * 2; x < artW; x += 4) R(x, y, 1, 1, '#55668a');
        break;
      case 6:
        R(0, y0, artW, H, '#14121f');
        for (let y = y0; y < artH; y += 12) R(0, y, artW, 1, '#2a2048');
        for (let x = 0; x < artW; x += 12) R(x, y0, 1, H, '#2a2048');
        for (let y = y0; y < artH; y += 48) R(0, y, artW, 1, '#ff3ea540');
        break;
      default: parquet('#8a6f52', '#7d6449');
    }
  }
  function drawPoster(x, y, v) {
    R(x, y, 13, 15, '#2b2118');
    R(x + 1, y + 1, 11, 13, '#f4f1ea');
    switch (v % 4) {
      case 0: R(x + 2, y + 9, 9, 4, '#6a994e'); R(x + 4, y + 6, 5, 3, '#8a8f9c'); R(x + 5, y + 5, 3, 1, '#f4f1ea'); R(x + 8, y + 3, 2, 2, '#f2c14e'); break;
      case 1: R(x + 2, y + 10, 2, 3, '#4f86c6'); R(x + 5, y + 7, 2, 6, '#e76f51'); R(x + 8, y + 4, 2, 9, '#2a9d8f'); break;
      case 2: R(x + 3, y + 5, 7, 6, '#e08a3c'); R(x + 3, y + 4, 1, 1, '#e08a3c'); R(x + 9, y + 4, 1, 1, '#e08a3c'); R(x + 4, y + 7, 1, 1, '#222'); R(x + 8, y + 7, 1, 1, '#222'); R(x + 6, y + 9, 1, 1, '#f28482'); break;
      default: R(x + 3, y + 3, 4, 4, '#ff6b9a'); R(x + 6, y + 7, 4, 4, '#79c0ff'); R(x + 3, y + 10, 3, 2, '#ffd166');
    }
  }
  function drawGarland(t) {
    const cols = ['#ff5d5d', '#ffd166', '#7ee787', '#79c0ff', '#d2a8ff'];
    for (let x = 2, i = 0; x < artW - 4; x += 7, i++) {
      const y = 1 + Math.round(Math.abs(Math.sin(x / 22)) * 3);
      R(x, y, 7, 1, '#2f3a2f');
      const on = (i + Math.floor(t * 2)) % 3 !== 0;
      R(x + 3, y + 1, 2, 2, on ? cols[i % cols.length] : '#4a4a4a');
    }
  }
  function drawPotPlant(x, y) {
    R(x - 3, y - 4, 6, 4, '#b5651d');
    R(x - 1, y - 12, 2, 8, '#3e8e41');
    R(x - 4, y - 10, 3, 3, '#4caf50');
    R(x + 1, y - 11, 3, 3, '#4caf50');
    R(x - 3, y - 14, 2, 2, '#4caf50');
  }

  // свет в офисе — из настроек «Оформления»: по времени, всегда горит или выключен
  const lightMins = (s, def) => {
    const m = /^(\d\d):(\d\d)$/.exec(s || '');
    return m ? +m[1] * 60 + +m[2] : def;
  };
  function lightsOff(d) {
    const l = office.light || {};
    if (l.mode === 'on') return false;
    if (l.mode === 'off') return true;
    if (l.manual && d.getTime() < l.manual.until) return !!l.manual.off; // щёлкнули выключателем
    return autoOff(d);
  }
  function autoOff(d) {
    const l = office.light || {};
    const off = lightMins(l.off, 20 * 60), on = lightMins(l.on, 7 * 60), now = d.getHours() * 60 + d.getMinutes();
    if (off === on) return false;
    return off > on ? now >= off || now < on : now >= off && now < on;
  }
  // когда расписание само переключит свет в следующий раз
  function nextAutoSwitch(t) {
    const l = office.light || {};
    let best = Infinity;
    for (const hm of [lightMins(l.off, 20 * 60), lightMins(l.on, 7 * 60)]) {
      const d = new Date(t);
      d.setHours(Math.floor(hm / 60), hm % 60, 0, 0);
      if (d.getTime() <= t) d.setDate(d.getDate() + 1);
      best = Math.min(best, d.getTime());
    }
    return best;
  }
  // выключатель на стене: в режиме «по времени» — вручную до следующего переключения по расписанию, в «всегда» — меняет режим
  function flipLight() {
    const l = { ...(office.light || { mode: 'auto' }) };
    const t = now(), dark = lightsOff(new Date(t));
    if (l.mode === 'on' || l.mode === 'off') l.mode = dark ? 'on' : 'off';
    else {
      const want = !dark; // true — выключить
      if (want === autoOff(new Date(t))) delete l.manual; // совпало с расписанием — ручной режим не нужен
      else l.manual = { off: want, until: nextAutoSwitch(t) };
    }
    setOffice({ ...office, light: l });
    if (soundOn) SFX.key(), setTimeout(() => SFX.key(), 60);
    toast(dark ? '💡 Свет включён' : '🌙 Свет выключен');
  }
  // выключатель: светлая пластина, клавиша вверх — свет горит, вниз — выключен
  function drawSwitch(x, y, dark) {
    R(x, y, 6, 9, '#20243a');
    R(x + 1, y + 1, 4, 7, '#ece6d8');
    R(x + 2, y + 2, 2, 5, '#bdb6a6');
    R(x + 2, dark ? y + 4 : y + 2, 2, 3, dark ? '#8a8476' : '#ffffff');
    if (!dark) R(x + 2, y + 2, 2, 1, '#ffd166');
  }
  function drawRoom(t) {
    const d = new Date(officeNowMs());
    const [s1, s2, night] = sky(forceNight ? 23 : d.getHours());
    isNight = forceNight || lightsOff(d);
    ctx.drawImage(background(), 0, 0);
    // стена справа налево: растение, станции MCP, часы, окна
    const end = Math.min(lay.workEnd, artW - 20);
    const list = [...stations.keys()].slice(0, Math.max(0, Math.floor((end - 80) / 30)));
    lay.stations = new Map();
    list.forEach((name, k) => lay.stations.set(name, { x: end - (list.length - k) * 30, name, active: agents.some((a) => a.mcp === name) }));
    const clockX = end - list.length * 30 - 21;
    lay.clockX = clockX;
    // окна: небо по реальному времени суток
    let wx = 12;
    const calX = clockX > 70 ? clockX - 34 : null; // настенный календарь — левее табло лимитов
    lay.calX = calX;
    const wallEnd = calX ? calX - 4 : clockX - 18;
    for (; wx + 26 < wallEnd; wx += 44) {
      R(wx, 5, 26, 17, '#20243a');
      R(wx + 1, 6, 24, 15, s1);
      R(wx + 1, 6, 24, 5, s2);
      if (night) {
        R(wx + 4 + (wx % 7), 8, 1, 1, '#fff');
        R(wx + 17 - (wx % 5), 12, 1, 1, '#dfe7ff');
      }
      if (!night) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(wx + 1, 6, 24, 15);
        ctx.clip();
        const cl = wx + ((t * 1.5 + wx * 7) % 44) - 12;
        R(cl, 10, 9, 2, '#ffffffd0');
        R(cl + 2, 9, 5, 1, '#ffffffd0');
        R(cl + 15, 15, 6, 1, '#ffffff90');
        ctx.restore();
      } else if (Math.floor(t * 0.8 + wx) % 3 === 0) R(wx + 7 + (wx % 11), 15, 1, 1, '#ffffff');
      const wk = weatherNow && weatherNow.kind;
      if (wk === 'cloud' || wk === 'rain' || wk === 'storm' || wk === 'fog') (ctx.globalAlpha = wk === 'fog' ? 0.55 : 0.35), R(wx + 1, 6, 24, 15, '#8a93a6'), (ctx.globalAlpha = 1);
      if (wk === 'rain' || wk === 'storm') for (let k = 0; k < 6; k++) R(wx + 2 + ((k * 5 + wx + Math.floor(t * 30)) % 22), 6 + ((t * 40 + k * 4.7) % 14), 1, 2, '#9cc7ff');
      if (wk === 'storm' && Math.floor(t * 3) % 23 === 0) R(wx + 1, 6, 24, 15, '#ffffffaa');
      if (has('snow') || season() === 'newyear' || wk === 'snow') for (let k = 0; k < 5; k++) R(wx + 2 + ((k * 7 + wx) % 22), 6 + ((t * 5 + k * 3.3) % 15), 1, 1, '#ffffff');
      R(wx + 12, 6, 2, 15, '#20243a');
      R(wx - 1, 22, 28, 2, '#565e86');
      if (has('posters') && Math.floor(wx / 44) % 2 === 1 && wx + 26 + 16 < wallEnd) drawPoster(wx + 29, 5, Math.floor(wx / 88));
    }
    // выключатель — на стене левее первого окна
    drawSwitch(3, 8, isNight);
    lay.lightSw = { x: 1, y: 5, w: 10, h: 15 };
    // часы на стене — показывают настоящее время
    if (clockX > 30) drawClock(clockX, 3, d);
    if (clockX > 30) drawLimitBoard(clockX - 14, 4);
    if (calX) drawWallCal(calX, 3);
    for (const st of lay.stations.values()) drawStation(st, t);
    if (has('garland')) drawGarland(t);
    // растение в углу
    const px = artW - 14;
    R(px, 19, 8, 8, '#b5651d');
    R(px + 2, 8, 4, 11, '#3e8e41');
    R(px - 2, 11, 4, 5, '#4caf50');
    R(px + 6, 9, 4, 6, '#4caf50');

    for (const g of lay.depts) {
      if (!g.name) continue;
      R(g.x, g.y, g.w, g.h, g.color + '1c');
      R(g.x, g.y, g.w, 2, g.color);
      R(g.x, g.y, 1, g.h, g.color);
      R(g.x + g.w - 1, g.y, 1, g.h, g.color);
    }
    drawDeptProps(t);
    drawCabinet();
    if (has('plants')) for (const g of lay.depts) drawPotPlant(g.x + g.w - 7, g.y + g.h - 2);
    drawMeetingRoom();
    drawSmokeRoom(t);
    drawLounge(t);
    drawZenRoom(t);
    drawShipRoom(t);
  }

  // длинную реплику — в несколько строк облачка (по словам, ~30 знаков в строке)
  function wrapSay(t) {
    const out = [];
    let line = '';
    for (const w of String(t).split(' ')) {
      if (line && (line + ' ' + w).length > 30) (out.push(line), (line = w));
      else line = line ? line + ' ' + w : w;
    }
    if (line) out.push(line);
    return out;
  }
  // Нейтральная сценка: Босс и Тимлид.
  const BOSS_DIALOGS = [[["E", "Как идёт работа?"], ["N", "Проверки проходят."], ["E", "Отлично, продолжим."]]];
  const VISIT_P = 180, VISIT_LINE = 4;
  // Нейтральные диалоги с сервера; пока они не готовы — встроенный пример.
  let DAY_DIALOGS = null;
  const loadDialogs = () => fetch('dialogs').then((r) => r.json()).then((j) => (DAY_DIALOGS = j && Array.isArray(j.duo) ? j : DAY_DIALOGS)).catch(() => {});
  loadDialogs();
  setInterval(loadDialogs, 20 * 60e3);
  const duoPool = () => (DAY_DIALOGS && DAY_DIALOGS.duo.length ? DAY_DIALOGS.duo : BOSS_DIALOGS);
  // сценка начинается, когда все дошли: отмечаем момент прихода (или через 45 с — чтобы не зависнуть, если кто-то застрял)
  const sceneReady = new Map();
  const PAGE_T0 = Date.now() / 1000; // плановые сценки, начавшиеся до открытия страницы, задним числом не показываем
  const near = (x, y, tx, ty, r) => x != null && y != null && Math.abs(x - tx) <= r && Math.abs(y - ty) <= r;
  function readyAt(key, t0, t, arrived) {
    let r = sceneReady.get(key);
    if (r == null && (arrived || t - t0 > 45)) sceneReady.set(key, (r = t));
    if (sceneReady.size > 20) sceneReady.delete(sceneReady.keys().next().value);
    return r;
  }
  // реплики после прихода: line −1 — ещё идут/думают; null — договорили
  function sceneLine(dlg, start, t) {
    if (start == null) return { line: -1, ph: 0 };
    const rel = t - start, line = Math.floor(rel / VISIT_LINE);
    if (rel > dlg.length * VISIT_LINE + 1) return null;
    return line < dlg.length ? { line, ph: rel - line * VISIT_LINE } : { line: -1, ph: 0 };
  }
  // раз в 3 минуты: чётный круг — Тимлид идёт к директору (если свободен), нечётный или он занят — директор к нему
  function bossVisit() {
    const n = agents.find((a) => nick(a) === 'Тимлид' && !a.asleep && a.pid);
    if (!n || !lay || !lay.cabinet) return null;
    const t = Date.now() / 1000, k = Math.floor(t / VISIT_P), t0 = k * VISIT_P;
    if (t0 < PAGE_T0 - 2) return null; // визит начался до открытия страницы
    const pool = duoPool(), dlg = pool[(Math.imul(k, 2654435761) >>> 0) % pool.length];
    const free = n.status === 'idle' && !n.unread && !inMeeting(n);
    const mode = k % 2 === 0 && free ? 'toBoss' : 'toLead';
    const act = actors.get(n.id);
    const arrived = mode === 'toBoss' ? act && near(act.x, act.y, lay.cabinet.desk.x + 54, lay.cabinet.desk.y + 40, 4) : act && near(boss.x, boss.y, act.x, act.y, 34);
    const r = readyAt('b' + k, t0, t, arrived);
    if (r == null && t - t0 > 60) return null;
    const sl = sceneLine(dlg, r, t);
    if (!sl) return null;
    return { leadId: n.id, mode, dlg, line: sl.line, ph: sl.ph };
  }
  function drawPersonSays() {
    const bv = bossVisit();
    if (bv && bv.line >= 0) {
      const [who, text] = bv.dlg[bv.line];
      const act = actors.get(bv.leadId);
      const x = who === 'E' ? boss.x : act && act.x, y = who === 'E' ? boss.y : act && act.y;
      if (x != null && y != null) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, bv.ph / 0.2, (VISIT_LINE - bv.ph) / 0.3);
        pill(x * S, (y - 33) * S, wrapSay(text), { bg: who === 'E' ? '#fff6d8f2' : '#e8f1fff2', fg: '#14161f', bottom: true, bold: true, size: 15, tail: true });
        ctx.restore();
      }
    }
  }

  // ---------- комната медитации: сюда уходят сжимать память ----------
  function drawZenRoom(t) {
    const z = lay.zen;
    if (!z) return;
    // стена — тёплая бумага сёдзи, пол — татами
    R(z.x, z.y, z.w, 18, '#efe2c4');
    for (let x = z.x + 6; x < z.x + z.w; x += 12) R(x, z.y, 1, 18, '#cdb98f');
    R(z.x, z.y + 6, z.w, 1, '#cdb98f');
    R(z.x, z.y + 12, z.w, 1, '#cdb98f');
    R(z.x, z.y + 18, z.w, z.h - 18, '#c9c58a');
    for (let x = z.x; x < z.x + z.w; x += 24) R(x, z.y + 18, 1, z.h - 18, '#a9a56c');
    for (let y = z.y + 18; y < z.y + z.h; y += 16) R(z.x, y, z.w, 1, '#a9a56c');
    R(z.x, z.y + 18, z.w, 1, '#8c8a5a');
    // круглое окно с луной/солнцем
    const night = forceNight || isNight;
    const wx = z.x + z.w - 22, wy = z.y + 3;
    R(wx + 2, wy, 8, 12, night ? '#1b2546' : '#bfe3ff'); R(wx, wy + 2, 12, 8, night ? '#1b2546' : '#bfe3ff');
    R(wx + 5, wy + 3, 3, 3, night ? '#f4f1ea' : '#ffd166');
    // бонсай, гонг, благовония
    R(z.x + 6, z.y + 30, 10, 4, '#5e3d22'); R(z.x + 10, z.y + 24, 2, 6, '#6b4426');
    R(z.x + 5, z.y + 20, 7, 4, '#3e8e41'); R(z.x + 10, z.y + 18, 7, 4, '#4caf50');
    R(z.x + 7, z.y + z.h - 14, 8, 5, '#c9a227'); R(z.x + 8, z.y + z.h - 15, 6, 1, '#e9c46a'); R(z.x + 9, z.y + z.h - 13, 4, 2, '#8c6d1f');
    const ix = z.x + z.w - 10, iy = z.y + z.h - 10;
    R(ix, iy, 4, 3, '#8c5f34'); R(ix + 2, iy - 7, 1, 7, '#5e3d22');
    ctx.globalAlpha = 0.5;
    for (let k = 0; k < 3; k++) R(ix + 2 + Math.round(Math.sin(t * 2 + k) * 1.5), iy - 9 - k * 3 - (Math.floor(t * 3) % 3), 1, 2, '#ffffff');
    ctx.globalAlpha = 1;
    // подушки для медитации
    const n = Math.max(1, Math.floor((z.w - 34) / 16));
    for (let k = 0; k < n; k++) {
      const p = zenPos(k);
      R(p.x - 6, p.y - 3, 12, 4, '#7b5ea7'); R(p.x - 5, p.y - 4, 10, 1, '#9b7fcf');
    }
    // рамка
    R(z.x, z.y, z.w, 2, '#d9c7a0');
    R(z.x, z.y, 1, z.h, '#8c7a50');
    R(z.x + z.w - 1, z.y, 1, z.h, '#8c7a50');
  }

  // ---------- отгрузка: почтовый ящик для коммитов, табло выкаток, лампа поломок ----------
  function drawShipRoom(t) {
    const sh = lay.ship;
    if (!sh) return;
    R(sh.x, sh.y, sh.w, 18, '#3a3f56');
    R(sh.x, sh.y + 18, sh.w, sh.h - 18, '#5c6170');
    for (let x = sh.x; x < sh.x + sh.w; x += 10) R(x, sh.y + 18, 1, sh.h - 18, '#535867');
    R(sh.x, sh.y + 18, sh.w, 1, '#2b2f45');
    // жёлто-чёрная разметка погрузочной зоны
    for (let x = sh.x + 2; x < sh.x + sh.w - 2; x += 6) R(x, sh.y + sh.h - 3, 3, 2, '#f2c14e');
    // почтовый ящик: синий, с флажком — поднят, когда только что пришла посылка
    const mx = sh.x + 6, my = sh.y + sh.h - 22;
    R(mx, my, 12, 14, '#2f5fa8'); R(mx, my, 12, 2, '#4f86c6'); R(mx + 2, my + 4, 8, 1, '#14161f');
    R(mx + 4, my + 14, 4, 6, '#2b2f45');
    const fresh = agents.some((a) => a.stats && (a.stats.events || []).some((e) => (e.kind === 'commit' || e.kind === 'push') && e.ok && now() - e.at < MAIL_MS + 6000));
    if (fresh) (R(mx + 12, my - 4, 1, 8, '#9aa3b8'), R(mx + 13, my - 4, 4, 3, '#e74c3c'));
    else R(mx + 12, my + 3, 4, 1, '#e74c3c');
    // табло выкаток на стене
    const bx = sh.x + 22, bw = Math.max(20, sh.w - 34);
    R(bx, sh.y + 2, bw, 14, '#14161f'); R(bx, sh.y + 2, bw, 1, '#2b2f45');
    // лампа: красная мигает — что-то сломалось; жёлтая крутится — идёт выкатка; зелёная — всё спокойно
    const ev = shipEvents(), tn = now();
    const broken = ev.some((e) => e.ok === false && tn - (e.end || e.at) < 3 * 60 * 1000);
    const running = ev.some((e) => e.kind === 'deploy' && e.ok === null && tn - e.at < 30 * 60 * 1000);
    const lx = sh.x + sh.w - 9;
    R(lx, sh.y + 4, 6, 2, '#6b7386');
    const lc = broken ? (Math.floor(t * 4) % 2 ? '#ff3c3c' : '#5a1a1a') : running ? (Math.floor(t * 6) % 3 ? '#ffd166' : '#8a6d1f') : '#3e8e41';
    R(lx + 1, sh.y + 6, 4, 4, lc);
    if (broken || running) {
      ctx.globalAlpha = 0.25;
      R(lx - 3, sh.y + 3, 12, 10, lc);
      ctx.globalAlpha = 1;
    }
    R(sh.x, sh.y, sh.w, 2, '#6b7386');
    R(sh.x, sh.y, 1, sh.h, '#2b2f45');
    R(sh.x + sh.w - 1, sh.y, 1, sh.h, '#2b2f45');
  }

  function drawStation(st, t) {
    const x = st.x, c = mcpColor(st.name), on = st.active;
    R(x, 3, 26, 17, '#20243a');
    R(x + 1, 4, 24, 15, on ? c : '#2c3150');
    if (on) {
      R(x + 1, 4 + (Math.floor(t * 10) % 15), 24, 1, '#ffffff66');
      for (let k = 0; k < 4; k++) R(x + 4 + k * 5, 14 - (Math.floor(t * 6 + k * 2) % 4) * 2, 3, 1, '#14161f88');
    } else {
      R(x + 4, 8, 10, 1, '#4a5275');
      R(x + 4, 11, 14, 1, '#4a5275');
    }
    R(x + 11, 20, 4, 2, '#20243a');
    R(x + 8, 22, 10, 1, '#20243a');
  }

  // часы: циферблат 17×17, стрелки по реальному времени; цифры — подписью под ними
  function drawClock(x, y, d) {
    const n = 17, c = (n - 1) / 2;
    R(x + 2, y, n - 4, n, '#20243a');
    R(x, y + 2, n, n - 4, '#20243a');
    R(x + 1, y + 1, n - 2, n - 2, '#20243a');
    R(x + 3, y + 1, n - 6, n - 2, '#f4f1ea');
    R(x + 1, y + 3, n - 2, n - 6, '#f4f1ea');
    R(x + 2, y + 2, n - 4, n - 4, '#f4f1ea');
    for (let h = 0; h < 12; h++) {
      const ang = (h * Math.PI) / 6, rr = h % 3 ? 6.5 : 6;
      R(Math.round(x + c + Math.sin(ang) * rr), Math.round(y + c - Math.cos(ang) * rr), 1, 1, h % 3 ? '#9aa3b8' : '#20243a');
    }
    const hand = (ang, len, col) => {
      for (let k = 1; k <= len; k++) R(Math.round(x + c + Math.sin(ang) * k), Math.round(y + c - Math.cos(ang) * k), 1, 1, col);
    };
    hand(((d.getHours() % 12) + d.getMinutes() / 60) * (Math.PI / 6), 3.5, '#20243a');
    hand(d.getMinutes() * (Math.PI / 30), 5.5, '#20243a');
    hand(d.getSeconds() * (Math.PI / 30), 5.5, '#c0392b');
    R(x + c, y + c, 1, 1, '#c0392b');
  }
  // табло лимитов на стене: сессия (5 ч) и неделя
  function drawLimitBoard(x, y) {
    if (!limits || !limits.windows || !limits.windows.length) return;
    lay.board = { x: x - 2, y: y - 2, w: 14, h: 20 };
    const ws = limitWindows().slice(0, 3);
    R(x - 1, y - 1, 12, 18, '#20243a');
    ws.forEach((w, k) => {
      const bx = x + k * 4, used = Math.max(0, Math.min(1, w.utilization || 0));
      R(bx, y, 3, 16, '#2c3150');
      const h = Math.round(16 * (1 - used));
      R(bx, y + 16 - h, 3, h, used > 0.9 ? '#ff6b55' : used > 0.7 ? '#ffd166' : '#5ad67d');
    });
  }

  function drawCabinet() {
    const c = lay.cabinet;
    R(c.x, c.y, c.w, c.h, '#4a2f33');
    R(c.x + 4, c.y + HEAD + 4, c.w - 8, c.h - HEAD - 8, '#5e3a3f');
    for (let y = c.y + HEAD + 8; y < c.y + c.h - 6; y += 6) R(c.x + 6, y, c.w - 12, 1, '#6a4248');
    R(c.x, c.y, c.w, 2, '#c9a227');
    R(c.x, c.y, 1, c.h, '#c9a227');
    R(c.x + c.w - 1, c.y, 1, c.h, '#c9a227');
    // шкаф с папками и фикус
    R(c.x + 3, c.y + HEAD + 2, 9, 22, '#6b4a2e');
    for (let k = 0; k < 3; k++) {
      R(c.x + 4, c.y + HEAD + 4 + k * 7, 7, 1, '#4f3520');
      R(c.x + 5, c.y + HEAD + 5 + k * 7, 2, 4, ['#e76f51', '#4f86c6', '#e9c46a'][k]);
      R(c.x + 8, c.y + HEAD + 5 + k * 7, 2, 4, ['#2a9d8f', '#f4f1ea', '#b56576'][k]);
    }
    // ковёр под столом и диванчик для гостей слева от стола (если влезает)
    {
      const d = c.desk;
      R(d.x - 6, d.y + 22, 56, 18, '#7a3b3b'); R(d.x - 4, d.y + 24, 52, 14, '#8f4a45');
      for (let k = 0; k < 52; k += 4) R(d.x - 4 + k, d.y + 24, 2, 1, '#c9a227'), R(d.x - 4 + k, d.y + 37, 2, 1, '#c9a227');
      const left = d.x - 6 - (c.x + 14);
      if (left >= 22) {
        const sx = c.x + 14 + Math.floor((left - 20) / 2), sy = d.y + 26;
        R(sx, sy, 20, 4, '#2f4f6f'); R(sx, sy + 4, 20, 6, '#3d6a91'); R(sx - 2, sy + 2, 3, 8, '#2f4f6f'); R(sx + 19, sy + 2, 3, 8, '#2f4f6f');
        R(sx + 2, sy + 5, 7, 3, '#4f86c6'); R(sx + 11, sy + 5, 7, 3, '#4f86c6'); R(sx, sy + 10, 2, 2, '#1d2b3a'); R(sx + 18, sy + 10, 2, 2, '#1d2b3a');
      }
    }
    // лежанка кота в углу кабинета
    if (has('cat')) {
      const b = catBed();
      R(b.x - 8, b.y - 5, 16, 5, '#8c3b2c'); R(b.x - 9, b.y - 3, 18, 3, '#a8473a');
      R(b.x - 6, b.y - 5, 12, 3, '#f2c9a0'); R(b.x - 5, b.y - 5, 10, 1, '#f7d9bd');
      R(b.x + 5, b.y - 7, 3, 2, '#f4f1ea'); R(b.x + 4, b.y - 6, 1, 1, '#f4f1ea'); R(b.x + 8, b.y - 6, 1, 1, '#f4f1ea'); // косточка-игрушка
      const bw = catBowl(), food = catFood();
      R(bw.x, bw.y - 3, 9, 3, '#4f86c6'); R(bw.x + 1, bw.y - 1, 7, 1, '#2f5fa8');
      if (food > 0.15) R(bw.x + 1, bw.y - 4 - (food > 0.6 ? 1 : 0), 7, 1 + (food > 0.6 ? 1 : 0), '#a0703f');
    }
    const fx = c.x + c.w - 11, fy = c.y + HEAD + 18;
    R(fx, fy, 7, 6, '#b5651d');
    R(fx + 2, fy - 9, 3, 9, '#3e8e41');
    R(fx - 2, fy - 7, 4, 4, '#4caf50');
    R(fx + 5, fy - 10, 4, 4, '#4caf50');
  }
  function drawBossDesk(seated, t) {
    const d = lay.cabinet.desk;
    drawDesk(d, { status: seated ? 'busy' : 'idle' }, seated, boss.look);
    R(d.x + 17, d.y + 34, 10, 3, '#c9a227');
    R(d.x + 18, d.y + 35, 8, 1, '#7a5c10');
  }

  function drawSmokeRoom(t) {
    const s = lay.smoke;
    if (!s) return;
    const [s1, s2, night] = sky(forceNight ? 23 : new Date(officeNowMs()).getHours());
    // вид на город
    R(s.x, s.y, s.w, 27, s1);
    R(s.x, s.y, s.w, 9, s2);
    for (let x = s.x + 2, k = 0; x < s.x + s.w - 3; x += 9, k++) {
      const h = [12, 8, 18, 10, 19, 7, 14, 9, 17, 11, 6, 15, 13][k % 13]; // разная высота: не лесенкой (k*37%12 давало 8,9,10…)
      R(x, s.y + 27 - h, 8, h, night ? '#1e2440' : '#6c7899');
      for (let wy = s.y + 29 - h; wy < s.y + 25; wy += 3)
        for (let wx = x + 1; wx < x + 7; wx += 3) if ((wx * 7 + wy * 13 + k) % 5 < 2) R(wx, wy, 1, 1, night ? '#ffd76a' : '#a9b6d6');
    }
    // перила
    R(s.x, s.y + 20, s.w, 2, '#3a3f56');
    for (let x = s.x + 2; x < s.x + s.w; x += 5) R(x, s.y + 22, 1, 5, '#3a3f56');
    // пол балкона — плитка
    R(s.x, s.y + 27, s.w, s.h - 27, '#8f949c');
    for (let x = s.x; x < s.x + s.w; x += 8) R(x, s.y + 27, 1, s.h - 27, '#848991');
    for (let y = s.y + 34; y < s.y + s.h; y += 7) R(s.x, y, s.w, 1, '#848991');
    R(s.x, s.y + 27, s.w, 1, '#3a3f56');
    // скамейка и урна-пепельница
    const by = s.y + s.h - 6, bx = s.x + 4;
    R(bx, by - 9, 22, 2, '#8c5f34');
    R(bx, by - 6, 22, 3, '#a0703f');
    R(bx + 2, by - 3, 2, 3, '#3a3f56');
    R(bx + 18, by - 3, 2, 3, '#3a3f56');
    const ux = s.x + s.w - 10;
    R(ux, by - 12, 6, 12, '#5a6070');
    R(ux - 1, by - 13, 8, 2, '#8a93a6');
    R(ux + 1, by - 13, 4, 1, '#d9d4c7');
    if (Math.floor(t * 2) % 3) R(ux + 3, by - 15 - (Math.floor(t * 4) % 3), 1, 1, '#ffffff80');
    // рамка
    R(s.x, s.y, s.w, 2, '#bfe3ff');
    R(s.x, s.y, 1, s.h, '#3a3f56');
    R(s.x + s.w - 1, s.y, 1, s.h, '#3a3f56');
    R(s.x, s.y + s.h - 1, s.w, 1, '#3a3f56');
  }

  function drawMeetingRoom() {
    const m = lay.meet;
    // тёмный ковёр с каймой
    R(m.x, m.y, m.w, m.h, '#33405e');
    R(m.x + 3, m.y + 21, m.w - 6, m.h - 24, '#3d4a6b');
    for (let y = m.y + 25; y < m.y + m.h - 4; y += 6)
      for (let x = m.x + 6 + ((y / 6) % 2) * 3; x < m.x + m.w - 6; x += 6) R(x, y, 1, 1, '#4a5878');
    // задняя стена
    R(m.x + 2, m.y + 2, m.w - 4, 19, '#2c3552');
    R(m.x + 2, m.y + 20, m.w - 4, 1, '#232b45');
    // экран проектора по центру
    const sw = Math.max(50, Math.round(m.w * 0.6)), sx = m.x + Math.round((m.w - sw) / 2);
    R(sx - 2, m.y + 3, sw + 4, 2, '#1d2233');
    R(sx, m.y + 5, sw, 13, '#f7f8fb');
    R(sx, m.y + 18, sw, 1, '#c9ced9');
    m.board = { x: sx, y: m.y + 5, w: sw, h: 13 };
    // слева — маркерная доска, справа — часы
    const lw = sx - m.x - 7;
    if (lw >= 10) {
      const wx = m.x + 4;
      R(wx, m.y + 6, lw, 11, '#9aa3b8');
      R(wx + 1, m.y + 7, lw - 2, 9, '#f4f6fa');
      R(wx + 2, m.y + 9, lw - 6, 1, '#4f86c6');
      R(wx + 2, m.y + 11, lw - 4, 1, '#e76f51');
      R(wx + 2, m.y + 13, Math.max(2, lw - 8), 1, '#2a9d8f');
      R(wx + 1, m.y + 17, lw - 2, 1, '#6b7386');
    }
    const cxr = sx + sw + Math.round((m.x + m.w - (sx + sw)) / 2) - 3;
    if (m.x + m.w - (sx + sw) >= 10) {
      const d = new Date(now());
      R(cxr, m.y + 7, 7, 7, '#20243a');
      R(cxr + 1, m.y + 8, 5, 5, '#f4f1ea');
      const hand = (ang, len, c) => R(Math.round(cxr + 3 + Math.sin(ang) * len), Math.round(m.y + 10 - Math.cos(ang) * len), 1, 1, c);
      hand(((d.getHours() % 12) + d.getMinutes() / 60) * (Math.PI / 6), 1.5, '#20243a');
      hand(d.getMinutes() * (Math.PI / 30), 2.3, '#c0392b');
    }
    // стеклянные стены: рамы, матовая полоса; спереди — стекло и дверь
    const G = '#bfe3ff', GF = 'rgba(191,227,255,.35)';
    R(m.x, m.y, m.w, 2, G);
    R(m.x, m.y, 2, m.h, GF);
    R(m.x + m.w - 2, m.y, 2, m.h, GF);
    R(m.x, m.y, 1, m.h, G);
    R(m.x + m.w - 1, m.y, 1, m.h, G);
    R(m.x, m.y + 34, 2, 5, 'rgba(255,255,255,.45)');
    R(m.x + m.w - 2, m.y + 34, 2, 5, 'rgba(255,255,255,.45)');
    const door = Math.floor(m.w / 2) - 9;
    R(m.x, m.y + m.h - 2, door, 2, GF);
    R(m.x + door + 18, m.y + m.h - 2, m.w - door - 18, 2, GF);
    R(m.x, m.y + m.h - 1, door, 1, G);
    R(m.x + door + 18, m.y + m.h - 1, m.w - door - 18, 1, G);
    for (let x = m.x + 14; x < m.x + m.w - 4; x += 14) if (x < m.x + door || x > m.x + door + 18) R(x, m.y + m.h - 3, 1, 3, G);
    R(m.x + door, m.y + m.h - 4, 1, 4, G);
    R(m.x + door + 18, m.y + m.h - 4, 1, 4, G);
    R(m.x + door + 14, m.y + m.h - 3, 2, 1, '#d9d4c7');
    // стол
    const tx = m.x + 9, tw = m.w - 18;
    m.table = { x: tx, y: m.y + 41, w: tw };
    drawPotPlant(m.x + m.w - 6, m.y + m.h - 3);
  }
  const MEET_CHAIRS = ['#2a9d8f', '#e76f51', '#4f86c6', '#e9c46a', '#9b5de5', '#6a994e'];
  function drawMeetingChairs(active) {
    // спинки офисных стульев за дальней стороной стола; сидящий закрывает середину — края видны у плеч
    const m = lay.meet;
    for (let k = 0; k < lay.seatCap; k++) {
      const p = seatPos(k), c = MEET_CHAIRS[k % MEET_CHAIRS.length];
      R(p.x - 4, m.y + 24, 8, 3, c);
      R(p.x - 6, m.y + 27, 12, 13, c);
      R(p.x - 5, m.y + 26, 10, 1, c);
      R(p.x - 5, m.y + 27, 10, 1, shade(c, 0.25));
      R(p.x + 5, m.y + 27, 1, 13, shade(c, -0.22));
      R(p.x - 3, m.y + 24, 6, 1, shade(c, 0.25));
    }
  }
  function drawMeetingTable(meetingOn, t) {
    const m = lay.meet, tb = m.table, ty = tb.y;
    // тёплый свет над столом
    for (let k = 0; k < 3; k++) {
      ctx.globalAlpha = 0.035;
      R(tb.x + 8 + k * 4, ty - 4 + k, tb.w - 16 - k * 8, 4 - k, '#ffe2a8');
    }
    ctx.globalAlpha = 1;
    R(tb.x + 3, ty, tb.w - 6, 1, '#e8b47a');
    R(tb.x + 1, ty + 1, tb.w - 2, 1, '#d9a066');
    R(tb.x, ty + 2, tb.w, 3, '#c08850');
    R(tb.x + 6, ty + 2, Math.round(tb.w * 0.3), 1, 'rgba(255,255,255,.22)');
    R(tb.x, ty + 5, tb.w, 1, '#8c5f34');
    R(tb.x + 2, ty + 6, tb.w - 4, 4, '#7a5232');
    R(tb.x + 4, ty + 10, 2, 2, '#4a3020');
    R(tb.x + tb.w - 6, ty + 10, 2, 2, '#4a3020');
    // у мест — ноутбуки (крышкой к тебе) и блокноты, у всех стаканы
    for (let k = 0; k < lay.seatCap; k++) {
      const p = seatPos(k);
      if (k % 2 === 0) {
        R(p.x - 3, ty - 2, 6, 3, '#c0c6d4');
        R(p.x - 3, ty - 2, 6, 1, '#d6dbe5');
        R(p.x - 1, ty - 1, 2, 1, '#9aa3b8');
      } else {
        R(p.x - 3, ty + 1, 4, 2, '#f4f1ea');
        R(p.x + 1, ty + 1, 1, 2, '#4f86c6');
      }
      R(p.x + 4, ty, 1, 2, 'rgba(191,227,255,.85)');
    }
    // проектор и графин в центре
    const cx = tb.x + Math.floor(tb.w / 2);
    R(cx - 4, ty - 2, 8, 3, '#2b2f45');
    R(cx - 4, ty - 2, 8, 1, '#3a4060');
    R(cx - 1, ty - 2, 2, 1, meetingOn ? '#cfe8ff' : '#5a6383');
    R(cx + 7, ty - 4, 3, 5, 'rgba(191,227,255,.6)');
    R(cx + 7, ty - 2, 3, 3, 'rgba(121,192,255,.5)');
    R(cx + 8, ty - 5, 1, 1, '#9aa3b8');
    if (meetingOn) {
      ctx.save();
      ctx.globalAlpha = 0.1 + Math.sin(t * 3) * 0.02;
      ctx.fillStyle = '#cfe8ff';
      ctx.beginPath();
      ctx.moveTo(cx - 1, ty - 2);
      ctx.lineTo(cx + 1, ty - 2);
      ctx.lineTo(m.board.x + m.board.w, m.board.y + m.board.h);
      ctx.lineTo(m.board.x, m.board.y + m.board.h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const front = new Set(lay.meetFront || []);
    for (let k = 0; k < lay.seatCap; k++) {
      if (front.has(k + lay.seatCap)) continue;
      const p = seatPos(k), c = MEET_CHAIRS[(k + 3) % MEET_CHAIRS.length];
      R(p.x - 4, ty + 12, 8, 1, c);
      R(p.x - 5, ty + 13, 10, 5, c);
      R(p.x - 4, ty + 13, 8, 1, shade(c, 0.25));
      R(p.x - 1, ty + 18, 2, 3, '#3a3f56');
      R(p.x - 4, ty + 21, 8, 1, '#3a3f56');
      R(p.x - 4, ty + 22, 1, 1, '#14161f');
      R(p.x + 3, ty + 22, 1, 1, '#14161f');
    }
  }

  function drawLounge(t) {
    const g = lay.rug;
    const rug = RUGS[office.rug] || RUGS[0];
    // свой пол — светлое дерево
    R(g.x, g.y, g.w, g.h, '#b38a5e');
    for (let y = g.y, r = 0; y < g.y + g.h; y += 6, r++) {
      R(g.x, y + 5, g.w, 1, '#a98257');
      if (r % 3 === 1) R(g.x, y, g.w, 5, '#b8905f');
      for (let x = g.x + ((r * 37) % 70) + 12; x < g.x + g.w; x += 70) R(x, y, 1, 5, '#a98257');
    }
    R(g.x, g.y, g.w, 1, '#8a6a44');
    R(g.x, g.y + g.h - 1, g.w, 1, '#8a6a44');
    // ковёр под креслами: кайма, узор ромбами, бахрома
    const ry = g.y + BAR - 2, rh = g.h - BAR - 2, rx = g.x + 12, rw = g.w - 24;
    R(rx, ry, rw, rh, rug[0]);
    R(rx + 2, ry + 2, rw - 4, rh - 4, rug[1]);
    R(rx + 4, ry + 4, rw - 8, 1, shade(rug[0], 0.15));
    R(rx + 4, ry + rh - 5, rw - 8, 1, shade(rug[0], 0.15));
    for (let y = ry + 9; y < ry + rh - 8; y += 10)
      for (let x = rx + 9 + ((y - ry) % 20 ? 5 : 0); x < rx + rw - 8; x += 10) {
        R(x, y - 1, 1, 1, shade(rug[1], 0.18));
        R(x - 1, y, 3, 1, shade(rug[1], 0.18));
        R(x, y + 1, 1, 1, shade(rug[1], 0.18));
      }
    for (let y = ry + 2; y < ry + rh - 2; y += 3) {
      R(rx - 2, y, 2, 1, shade(rug[0], 0.3));
      R(rx + rw, y, 2, 1, shade(rug[0], 0.3));
    }
    // стойка: столешница, дверцы с ручками, цоколь
    const cy = g.y + 16;
    // стойка из двух половин, посередине — проход
    for (const [cx0, cw] of counterParts()) {
      R(cx0, cy, cw, 3, '#e6ded0');
      R(cx0, cy, cw, 1, '#f6f1e8');
      R(cx0, cy + 3, cw, 11, '#8f6a48');
      R(cx0, cy + 3, cw, 1, '#76573a');
      for (let x = cx0 + 2; x + 15 < cx0 + cw; x += 17) {
        R(x, cy + 5, 15, 7, '#9c7550');
        R(x, cy + 5, 15, 1, '#a9825c');
        R(x + 12, cy + 7, 1, 3, '#e0c58f');
      }
      R(cx0, cy + 14, cw, 1, '#5e4630');
      R(cx0, cy, 1, 15, '#76573a');
      R(cx0 + cw - 1, cy, 1, 15, '#76573a');
    }
    // на стойке: стопка чашек, чайник, ваза с апельсинами
    const mugs = ['#e76f51', '#f4f1ea', '#4f86c6', '#e9c46a'];
    let ox = g.x + 28;
    for (let k = 0; k < 3; k++) R(ox, cy - 3 - k * 2, 5, 2, mugs[k]);
    R(ox + 5, cy - 6, 1, 2, '#f4f1ea');
    ox += 11;
    R(ox, cy - 6, 7, 6, '#c0c6d4'); R(ox + 1, cy - 7, 5, 1, '#c0c6d4'); R(ox + 2, cy - 8, 3, 1, '#2b2f45');
    R(ox + 7, cy - 5, 2, 1, '#c0c6d4'); R(ox - 1, cy - 4, 1, 2, '#2b2f45'); R(ox + 1, cy - 5, 2, 3, '#e3e7ef');
    ox += 14;
    if (ox + 10 < g.x + g.w - 26) {
      R(ox, cy - 2, 10, 2, '#d9c08c'); R(ox + 1, cy - 3, 8, 1, '#d9c08c');
      R(ox + 1, cy - 5, 3, 3, '#ff9f1c'); R(ox + 4, cy - 6, 3, 3, '#ffb347'); R(ox + 6, cy - 4, 3, 3, '#ff9f1c');
      R(ox + 5, cy - 7, 1, 1, '#3e8e41');
    }
    if (radio) {
      const [rx0, rw] = counterParts()[1], rx = rx0 + 4;
      R(rx, cy - 6, 10, 6, '#8c5f34'); R(rx + 1, cy - 5, 5, 4, '#d9c08c'); R(rx + 7, cy - 4, 2, 2, '#3a2a20'); R(rx + 9, cy - 11, 1, 5, '#6b7386');
      const k = Math.floor(t * 1.5) % 3;
      R(rx + 3 + k * 3, cy - 10 - k * 2, 1, 3, '#ffd166'); R(rx + 4 + k * 3, cy - 10 - k * 2, 1, 1, '#ffd166');
    }
    if (season() === 'halloween') for (const hx of [g.x + 70, g.x + g.w - 60]) {
      R(hx, cy - 5, 7, 5, '#ff8c1a'); R(hx + 2, cy - 5, 1, 5, '#e07a10'); R(hx + 4, cy - 5, 1, 5, '#e07a10'); R(hx + 3, cy - 7, 1, 2, '#3e8e41');
      R(hx + 1, cy - 4, 1, 1, '#2a1300'); R(hx + 5, cy - 4, 1, 1, '#2a1300'); R(hx + 2, cy - 2, 3, 1, '#2a1300');
    }
    if (has('fish') && g.w > 90) {
      const ax = g.x + g.w - 23, ay = cy - 11;
      R(ax - 1, ay - 1, 19, 1, '#3a3f56');
      R(ax, ay, 17, 11, '#cfe8f5');
      R(ax + 1, ay + 1, 15, 9, '#2e86c1');
      R(ax + 1, ay + 8, 15, 2, '#d9c08c');
      R(ax + 3, ay + 5, 1, 3, '#3e8e41');
      R(ax + 13, ay + 4, 1, 4, '#3e8e41');
      const fx = ax + 3 + Math.round((Math.sin(t * 0.9) + 1) * 5);
      R(fx, ay + 3, 3, 2, '#ff8c1a');
      R(fx + (Math.cos(t * 0.9) > 0 ? -1 : 3), ay + 3, 1, 2, '#ffb45c');
      R(ax + 3 + Math.round((Math.cos(t * 0.7) + 1) * 4.5), ay + 6, 2, 1, '#ffd166');
      R(ax + 11, ay + 7 - (Math.floor(t * 3) % 6), 1, 1, '#ffffffaa');
    } else if (g.w > 90) {
      const jx = g.x + g.w - 18;
      R(jx, cy - 7, 8, 7, '#cfe8f5aa');
      R(jx + 1, cy - 4, 6, 3, '#c98c4a');
      R(jx - 1, cy - 8, 10, 2, '#b07a45');
    }
    // барные стулья у правого края стойки
    for (const sx of [g.x + g.w - 40, g.x + g.w - 24]) {
      if (sx < g.x + 70) continue;
      R(sx - 4, cy + 15, 9, 2, '#c0392b');
      R(sx - 3, cy + 14, 7, 1, '#e74c3c');
      R(sx, cy + 17, 1, 7, '#8a93a6');
      R(sx - 3, cy + 21, 7, 1, '#8a93a6');
      R(sx - 3, cy + 24, 7, 1, '#6b7386');
    }
    // вешалка у входа в лаунж: куртки тех, кто «ушёл домой»
    {
      const hx = g.x + 3, hy = g.y + BAR + 6;
      R(hx + 2, hy, 1, 22, '#6b4426'); R(hx, hy + 21, 5, 1, '#5e3d22'); R(hx, hy + 1, 5, 1, '#6b4426');
      agents.filter((a) => a.asleep).slice(0, 4).forEach((a, k) => {
        const c = (actors.get(a.id) || {}).look ? actors.get(a.id).look.shirt : '#9aa3b8';
        R(hx - 1 + (k % 2) * 3, hy + 2 + Math.floor(k / 2) * 6, 3, 7, c); R(hx - 1 + (k % 2) * 3, hy + 2 + Math.floor(k / 2) * 6, 3, 1, shade(c, -0.3));
      });
    }
    // торшер слева и растение справа на краю ковра
    const lx = g.x + 6, ly = g.y + g.h - 6;
    R(lx - 3, ly, 7, 2, '#3a3f56');
    R(lx, ly - 26, 1, 26, '#3a3f56');
    R(lx - 5, ly - 33, 11, 7, '#f2d48a');
    R(lx - 4, ly - 34, 9, 1, '#f2d48a');
    R(lx - 5, ly - 27, 11, 1, '#e2bd6a');
    lay.lamp = { x: lx, y: ly - 28 };
    const px = g.x + g.w - 8, py = g.y + g.h - 4;
    if (season() === 'newyear') {
      // ёлка с огоньками
      R(px - 1, py - 4, 3, 4, '#6b4426');
      for (let k = 0; k < 4; k++) R(px - 7 + k * 2, py - 6 - k * 5, 15 - k * 4, 5, k % 2 ? '#2f6b4f' : '#3e8e41');
      R(px, py - 28, 1, 2, '#ffd166');
      for (let k = 0; k < 6; k++) R(px - 5 + ((k * 5) % 11), py - 9 - k * 3, 1, 1, ['#ff5d5d', '#ffd166', '#79c0ff'][(k + Math.floor(t * 2)) % 3]);
    } else {
      // камин: каменная рамка, живой огонь
      R(px - 8, py - 18, 16, 18, '#7a6f66'); R(px - 9, py - 19, 18, 2, '#5e554e');
      for (let k = 0; k < 3; k++) R(px - 8, py - 14 + k * 5, 16, 1, '#6b625a');
      R(px - 5, py - 11, 10, 11, '#1a1414');
      const f = Math.floor(t * 8) % 3;
      R(px - 4, py - 3, 8, 2, '#5e3d22');
      R(px - 3, py - 6 - f, 2, 3 + f, '#ff9f1c'); R(px, py - 8 + (f % 2), 2, 5 - (f % 2), '#ffd166'); R(px + 2, py - 5 - (2 - f), 2, 2 + (2 - f), '#ff6b3c');
      R(px - 1, py - 4, 3, 2, '#fff1b0');
      ctx.globalAlpha = 0.12 + 0.05 * Math.sin(t * 6);
      R(px - 14, py - 22, 28, 24, '#ff9f1c');
      ctx.globalAlpha = 1;
      lay.fire = { x: px, y: py - 6 };
    }
    if (season() === 'valentine') for (let k = 0; k < 5; k++) {
      const hx = g.x + 30 + ((k * 53) % (g.w - 60)), hy = g.y + g.h - 10 - ((t * 8 + k * 17) % (g.h - 50));
      R(hx, hy, 2, 2, '#ff6b9a'); R(hx + 3, hy, 2, 2, '#ff6b9a'); R(hx, hy + 1, 5, 2, '#ff6b9a'); R(hx + 1, hy + 3, 3, 1, '#ff6b9a');
    }
  }
  function drawCoffeeMachine(t, brewing) {
    const g = lay.rug, mx = g.x + 6, cy = g.y + 16;
    if (coffeeBroken()) {
      ctx.globalAlpha = 0.5;
      for (let k = 0; k < 3; k++) R(mx + 6 + Math.round(Math.sin(t * 2 + k) * 2), cy - 26 - k * 4 - ((t * 6) % 4), 3, 2, '#9aa3b8');
      ctx.globalAlpha = 1;
    }
    // бункер с зёрнами
    R(mx + 4, cy - 22, 9, 5, '#cfe8f5');
    const beans = Math.round(4 * sessionLeft());
    if (beans) R(mx + 5, cy - 18 - beans, 7, beans, '#6b3e1f');
    R(mx + 3, cy - 23, 11, 1, '#3a3f56');
    // корпус
    R(mx, cy - 17, 17, 17, '#2a2d3e');
    R(mx, cy - 17, 17, 1, '#c0c6d4');
    R(mx + 15, cy - 16, 2, 16, '#20222f');
    R(mx + 2, cy - 15, 9, 4, '#14161f');
    R(mx + 3, cy - 14, 7, 2, sessionLeft() <= 0.02 ? (Math.floor(t * 2) % 2 ? '#ff6b55' : '#5a1e1e') : brewing ? '#5ad67d' : '#3a6fd8');
    if (brewing && Math.floor(t * 3) % 2) R(mx + 3 + (Math.floor(t * 6) % 7), cy - 14, 1, 2, '#c8ffd6');
    R(mx + 12, cy - 15, 2, 2, '#c0392b');
    R(mx + 12, cy - 12, 2, 2, '#e9c46a');
    R(mx + 4, cy - 9, 7, 2, '#c0c6d4');
    R(mx + 6, cy - 7, 3, 1, '#8a93a6');
    R(mx + 3, cy - 1, 9, 1, '#8a93a6');
    R(mx + 5, cy - 4, 5, 3, '#f4f1ea');
    R(mx + 10, cy - 3, 1, 2, '#f4f1ea');
    if (brewing) {
      R(mx + 7, cy - 6, 1, 2, '#6b3e1f');
      R(mx + 6, cy - 4, 3, 1, '#6b3e1f');
      for (let k = 0; k < 3; k++) {
        const p = (t * 1.4 + k / 3) % 1;
        ctx.globalAlpha = 0.8 - p * 0.8;
        R(mx + 7 + Math.round(Math.sin((p + k) * 6) * 1.5), cy - 24 - p * 10, 1, 2, '#ffffff');
        ctx.globalAlpha = 1;
      }
    }
  }

  // Столы: 0 деревянный, 1 белый, 2 геймерский, 3 стоячий, 4 ретро, 5 директорский, 6–15 см. SHAPES.desk
  function drawDesk(d, a, seated, look) {
    const on = seated && a.status === 'busy', type = look.desk || 0, x0 = d.x, y0 = d.y;
    if (type === 1) {
      R(x0 + 4, y0 + 29, 36, 3, '#f2f0ea');
      R(x0 + 5, y0 + 32, 34, 4, '#e3dfd5');
      R(x0 + 5, y0 + 32, 34, 1, '#cfc9bc');
      R(x0 + 7, y0 + 36, 2, 7, '#c9a37a');
      R(x0 + 35, y0 + 36, 2, 7, '#c9a37a');
    } else if (type === 2) {
      R(x0 + 4, y0 + 29, 36, 3, '#2b2f3b');
      R(x0 + 5, y0 + 32, 34, 9, '#1a1c24');
      for (let k = 0; k < 34; k++) R(x0 + 5 + k, y0 + 33, 1, 1, 'hsl(' + ((curT * 90 + k * 11) % 360) + ',90%,60%)');
      R(x0 + 5, y0 + 41, 4, 2, '#111');
      R(x0 + 35, y0 + 41, 4, 2, '#111');
    } else if (type === 3) {
      R(x0 + 4, y0 + 29, 36, 3, '#d8b26e');
      R(x0 + 4, y0 + 31, 36, 1, '#b8904e');
      R(x0 + 9, y0 + 32, 2, 10, '#8a93a6');
      R(x0 + 33, y0 + 32, 2, 10, '#8a93a6');
      R(x0 + 6, y0 + 42, 8, 1, '#6b7386');
      R(x0 + 30, y0 + 42, 8, 1, '#6b7386');
      R(x0 + 11, y0 + 36, 22, 1, '#6b7386');
    } else if (type === 4) {
      R(x0 + 4, y0 + 29, 36, 3, '#9a6a3f');
      R(x0 + 5, y0 + 32, 34, 9, '#7a4f2e');
      R(x0 + 7, y0 + 34, 12, 5, '#6a4426');
      R(x0 + 12, y0 + 36, 2, 1, '#c9a227');
      R(x0 + 5, y0 + 41, 3, 2, '#4a3020');
      R(x0 + 36, y0 + 41, 3, 2, '#4a3020');
    } else if (type === 5) {
      R(x0 + 3, y0 + 29, 38, 3, '#8a3b2c');
      R(x0 + 8, y0 + 29, 28, 2, '#2f6b4f');
      R(x0 + 4, y0 + 32, 36, 10, '#6b2f24');
      R(x0 + 4, y0 + 32, 36, 1, '#5a261d');
      R(x0 + 12, y0 + 36, 4, 1, '#c9a227');
      R(x0 + 28, y0 + 36, 4, 1, '#c9a227');
    } else if (type === 6) {
      ctx.globalAlpha = 0.55; R(x0 + 4, y0 + 29, 36, 3, '#bfe6f2'); ctx.globalAlpha = 1;
      R(x0 + 4, y0 + 29, 36, 1, '#e8f8ff');
      R(x0 + 6, y0 + 32, 1, 10, '#c0c6d0'); R(x0 + 37, y0 + 32, 1, 10, '#c0c6d0');
    } else if (type === 7) {
      R(x0 + 4, y0 + 29, 36, 3, '#14161f');
      R(x0 + 4, y0 + 31, 36, 1, 'hsl(' + ((curT * 60) % 360) + ',95%,60%)');
      R(x0 + 5, y0 + 32, 34, 9, '#1a1c24');
      R(x0 + 5, y0 + 40, 34, 1, '#ff3cac');
      R(x0 + 5, y0 + 41, 3, 2, '#111'); R(x0 + 36, y0 + 41, 3, 2, '#111');
    } else if (type === 8) {
      R(x0 + 4, y0 + 29, 36, 3, '#eceae6');
      for (const k of [6, 15, 27, 34]) R(x0 + k, y0 + 29, 3, 1, '#c9c5be');
      R(x0 + 14, y0 + 32, 16, 10, '#d6d3cc'); R(x0 + 14, y0 + 32, 16, 1, '#b8b4ac');
      R(x0 + 12, y0 + 42, 20, 1, '#b8b4ac');
    } else if (type === 9) {
      R(x0 + 4, y0 + 29, 36, 3, '#8c5f34');
      R(x0 + 4, y0 + 30, 36, 1, '#6b4426');
      R(x0 + 6, y0 + 32, 3, 11, '#6b4426'); R(x0 + 35, y0 + 32, 3, 11, '#6b4426');
      R(x0 + 9, y0 + 34, 26, 1, '#5e3d22');
    } else if (type === 10) {
      R(x0 + 2, y0 + 29, 40, 3, '#cfa77a');
      R(x0 + 2, y0 + 26, 8, 3, '#cfa77a'); R(x0 + 2, y0 + 26, 8, 1, '#e0bf98');
      R(x0 + 3, y0 + 32, 12, 10, '#a67c52'); R(x0 + 5, y0 + 34, 8, 1, '#8a6440'); R(x0 + 5, y0 + 38, 8, 1, '#8a6440');
      R(x0 + 38, y0 + 32, 2, 10, '#8a6440');
    } else if (type === 11) {
      R(x0 + 6, y0 + 29, 32, 3, '#7fb3d5');
      R(x0 + 6, y0 + 31, 32, 1, '#5e8fb0');
      R(x0 + 8, y0 + 32, 28, 3, '#9aa3b8');
      R(x0 + 9, y0 + 35, 1, 8, '#8a93a6'); R(x0 + 34, y0 + 35, 1, 8, '#8a93a6');
    } else if (type === 12) {
      R(x0 + 4, y0 + 28, 36, 1, '#e8e6df');
      R(x0 + 4, y0 + 29, 36, 3, '#f4f1ea'); R(x0 + 4, y0 + 31, 36, 1, '#d6d3cc');
      R(x0 + 10, y0 + 29, 10, 1, '#4f86c6'); R(x0 + 24, y0 + 30, 8, 1, '#4f86c6');
      R(x0 + 21, y0 + 32, 2, 10, '#6b7386'); R(x0 + 15, y0 + 42, 14, 1, '#6b7386');
    } else if (type === 13) {
      R(x0 + 4, y0 + 29, 36, 3, '#2b2f45');
      R(x0 + 4, y0 + 29, 36, 1, '#6b7386');
      for (const k of [8, 16, 30]) R(x0 + k, y0 + 30, 1, 1, '#7ee7ff');
      R(x0 + 8, y0 + 32, 28, 6, '#3a3f56');
      ctx.globalAlpha = 0.5 + 0.3 * Math.sin(curT * 3); R(x0 + 10, y0 + 38, 24, 2, '#7ee7ff'); ctx.globalAlpha = 1;
    } else if (type === 14) {
      R(x0 + 4, y0 + 29, 36, 3, '#f7a8c8');
      R(x0 + 4, y0 + 31, 36, 1, '#e07fa6');
      R(x0 + 5, y0 + 32, 34, 9, '#f3c1d6');
      R(x0 + 20, y0 + 35, 4, 3, '#e86fb0'); R(x0 + 21, y0 + 34, 2, 1, '#e86fb0');
      R(x0 + 5, y0 + 41, 3, 2, '#c9688f'); R(x0 + 36, y0 + 41, 3, 2, '#c9688f');
    } else if (type === 15) {
      R(x0 + 4, y0 + 29, 36, 3, '#d9c27a');
      for (let k = 6; k < 40; k += 6) R(x0 + k, y0 + 29, 1, 3, '#b8a05a');
      R(x0 + 7, y0 + 32, 2, 11, '#9cb35a'); R(x0 + 35, y0 + 32, 2, 11, '#9cb35a');
      R(x0 + 7, y0 + 36, 2, 1, '#7a8c40'); R(x0 + 35, y0 + 38, 2, 1, '#7a8c40');
      R(x0 + 9, y0 + 37, 26, 1, '#9cb35a');
    } else {
      R(x0 + 4, y0 + 29, 36, 3, '#d9a066');
      R(x0 + 5, y0 + 32, 34, 9, '#b07a45');
      R(x0 + 5, y0 + 32, 34, 1, '#96663a');
      R(x0 + 5, y0 + 41, 3, 2, '#5e4630');
      R(x0 + 36, y0 + 41, 3, 2, '#5e4630');
    }
    drawScreen(d, type, seated, on);
    if (type !== 4) R(x0 + 33, y0 + 26, 3, 3, '#f4f1ea');
    // на столе: цветок, книги, лампа, кактус или уточка
    const x = x0 + 7, y = y0 + 29;
    if (look.decor === 1) {
      // растёт со стажем агента: росток → цветок → куст → цветёт; без полива 2+ дня — вянет
      const stage = a && a.id ? Math.min(3, Math.floor(ageDays(a.id) / 2) + 1) : 1;
      const dry = a && a.id && thirst(a.id) > 2;
      const lf = dry ? '#a68a4a' : '#4caf50', st = dry ? '#7a6a3a' : '#3e8e41';
      R(x, y - 3, 4, 3, '#b5651d');
      if (stage === 0 || ageDays(a && a.id) === 0) (R(x + 1, y - 5, 1, 2, st), R(x + 2, y - 6, 2, 1, lf));
      else {
        const hgt = stage === 1 ? 4 : 6;
        R(x + 1, y - 3 - hgt, 2, hgt, st);
        R(x - 1, y - 6, 2, 2, lf);
        R(x + 3, y - 7, 2, 2, lf);
        if (stage >= 2) (R(x - 2, y - 9, 2, 2, lf), R(x + 4, y - 10, 2, 2, lf));
        if (stage >= 3 && !dry) (R(x + 1, y - 11, 2, 2, '#ff6b9a'), R(x - 2, y - 11, 1, 1, '#ffd166'), R(x + 5, y - 12, 1, 1, '#ffd166'));
        if (dry) R(x + 3, y - 4, 2, 1, lf); // поникший лист
      }
      if (a && a.id && waterFx.get(a.id) > performance.now()) for (let k = 0; k < 3; k++) R(x + k * 2, y - 12 + ((Math.floor(curT * 10) + k * 2) % 6), 1, 2, '#79c0ff');
    } else if (look.decor === 2) {
      R(x, y - 2, 6, 2, '#4f86c6');
      R(x + 1, y - 4, 5, 2, '#e76f51');
      R(x, y - 6, 6, 2, '#e9c46a');
    } else if (look.decor === 3) {
      R(x + 1, y - 1, 4, 1, '#3a3f56');
      R(x + 2, y - 6, 1, 5, '#3a3f56');
      R(x + 2, y - 7, 4, 2, '#f2c14e');
    } else if (look.decor === 4) {
      R(x, y - 2, 5, 2, '#c97b4a');
      R(x + 1, y - 8, 3, 6, '#3e8e41');
      R(x - 1, y - 6, 2, 1, '#3e8e41');
      R(x - 1, y - 7, 1, 1, '#3e8e41');
      R(x + 4, y - 5, 2, 1, '#3e8e41');
      R(x + 5, y - 6, 1, 1, '#3e8e41');
      R(x + 2, y - 9, 1, 1, '#ff6b9a');
    } else if (look.decor === 5) {
      R(x, y - 3, 5, 3, '#f7d046');
      R(x + 3, y - 6, 3, 3, '#f7d046');
      R(x + 6, y - 5, 1, 1, '#ff8c1a');
      R(x + 4, y - 5, 1, 1, '#222');
    } else if (look.decor === 6) {
      // палитра с кистью
      R(x - 1, y - 2, 7, 2, '#d9a066'); R(x, y - 3, 5, 1, '#d9a066');
      R(x, y - 2, 1, 1, '#e74c3c'); R(x + 2, y - 2, 1, 1, '#4f86c6'); R(x + 4, y - 2, 1, 1, '#e9c46a'); R(x + 1, y - 3, 1, 1, '#2a9d8f');
      R(x + 5, y - 7, 1, 5, '#8c5f34'); R(x + 5, y - 8, 1, 1, '#e76f51');
    } else if (look.decor === 7) {
      // хлопушка
      R(x, y - 4, 6, 4, '#14161f'); R(x + 1, y - 2, 4, 1, '#f4f1ea');
      R(x, y - 6, 6, 2, '#f4f1ea'); R(x + 1, y - 6, 1, 2, '#14161f'); R(x + 4, y - 6, 1, 2, '#14161f');
    } else if (look.decor === 8) {
      // мегафон
      R(x, y - 4, 2, 3, '#e74c3c'); R(x + 2, y - 5, 2, 5, '#e74c3c'); R(x + 4, y - 6, 1, 7, '#c0392b');
      R(x + 1, y - 1, 1, 1, '#3a3f56');
    } else if (look.decor === 9) {
      // график на подставке
      R(x, y - 8, 7, 7, '#f4f1ea'); R(x, y - 8, 7, 1, '#9aa3b8');
      R(x + 1, y - 3, 1, 2, '#4f86c6'); R(x + 3, y - 5, 1, 4, '#2a9d8f'); R(x + 5, y - 7, 1, 6, '#e76f51');
      R(x + 3, y - 1, 1, 1, '#3a3f56');
    } else if (look.decor === 10) {
      // игрушечный жучок
      R(x + 1, y - 3, 4, 3, '#3e8e41'); R(x + 3, y - 3, 1, 3, '#14161f');
      R(x + 5, y - 2, 2, 2, '#14161f'); R(x + 6, y - 3, 1, 1, '#14161f');
      R(x, y - 1, 1, 1, '#14161f'); R(x + 2, y, 1, 0.5, '#14161f');
    } else if (look.decor === 11) {
      R(x, y - 4, 4, 4, '#4f86c6'); R(x + 4, y - 3, 1, 2, '#4f86c6'); R(x, y - 4, 4, 1, '#3a2a20');
      ctx.globalAlpha = 0.6; const p = Math.floor(curT * 3) % 2; R(x + 1 + p, y - 6, 1, 1, '#f4f1ea'); R(x + 2 - p, y - 8, 1, 1, '#f4f1ea'); ctx.globalAlpha = 1;
    } else if (look.decor === 12) {
      R(x + 1, y - 7, 5, 5, '#4f86c6'); R(x + 2, y - 6, 2, 2, '#3e8e41'); R(x + 4, y - 4, 1, 1, '#3e8e41');
      R(x + 3, y - 2, 1, 1, '#8c5f34'); R(x + 1, y - 1, 5, 1, '#8c5f34'); R(x, y - 7, 1, 5, '#c9a227');
    } else if (look.decor === 13) {
      R(x, y - 7, 6, 7, '#8c5f34'); R(x + 1, y - 6, 4, 5, '#9fc5ff');
      R(x + 2, y - 5, 2, 2, '#f2c9a0'); R(x + 1, y - 3, 4, 2, '#e76f51');
    } else if (look.decor === 14) {
      R(x + 1, y - 5, 5, 5, '#14161f');
      const cs = ['#e74c3c', '#f2c14e', '#3e8e41', '#4f86c6', '#f4f1ea', '#ff9f1c'];
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) R(x + 1 + i * 3, y - 5 + j * 3, 2, 2, cs[(i * 2 + j) % 6]);
    } else if (look.decor === 15) {
      R(x + 3, y - 8, 1, 8, '#6b7386'); R(x + 1, y - 1, 5, 1, '#6b7386');
      R(x, y - 9, 8, 1, '#14161f'); R(x - 1, y - 8, 2, 3, '#14161f'); R(x + 6, y - 8, 2, 3, '#14161f');
      R(x - 1, y - 7, 1, 1, '#e74c3c');
    } else if (look.decor === 16) {
      R(x, y - 2, 6, 2, '#3a3f56');
      R(x + 3, y - 5, 1, 3, '#6b4426'); R(x + 2, y - 6, 1, 2, '#6b4426');
      R(x - 1, y - 8, 4, 2, '#3e8e41'); R(x + 3, y - 7, 4, 2, '#2f6b4f'); R(x + 1, y - 9, 3, 1, '#4caf50');
    } else if (look.decor === 17) {
      ctx.globalAlpha = 0.5; R(x, y - 7, 6, 7, '#cfe8f5'); ctx.globalAlpha = 1;
      R(x, y - 8, 6, 1, '#e74c3c');
      for (const [dx, dy, col] of [[1, -2, '#e74c3c'], [3, -2, '#f2c14e'], [2, -4, '#4f86c6'], [4, -4, '#7ee787'], [1, -5, '#ff6b9a']]) R(x + dx, y + dy, 1, 1, col);
    } else if (look.decor === 18) {
      ctx.globalAlpha = 0.6; R(x - 1, y - 6, 8, 6, '#79c0ff'); ctx.globalAlpha = 1;
      R(x - 1, y - 6, 8, 1, '#cfe8ff'); R(x - 1, y - 1, 8, 1, '#c9a227');
      const fx = x + Math.floor((Math.sin(curT * 1.5) + 1) * 2); R(fx, y - 4, 2, 1, '#ff9f1c'); R(fx + 2, y - 4, 1, 1, '#e76f51');
      R(x + 5, y - 3, 1, 2, '#3e8e41');
    } else if (look.decor === 19) {
      R(x + 1, y - 4, 4, 4, '#f4f1ea'); R(x + 1, y - 4, 4, 1, '#e3dfd5'); R(x + 3, y - 5, 1, 1, '#14161f');
      const fl = Math.floor(curT * 6) % 2; R(x + 3 - fl, y - 7, 1, 2, '#ff9f1c'); R(x + 3, y - 6, 1, 1, '#f2c14e');
    } else if (look.decor === 20) {
      R(x + 1, y - 8, 5, 3, '#f2c14e'); R(x, y - 8, 1, 2, '#d4a017'); R(x + 6, y - 8, 1, 2, '#d4a017');
      R(x + 3, y - 5, 1, 2, '#d4a017'); R(x + 1, y - 3, 5, 1, '#d4a017'); R(x, y - 2, 7, 2, '#5e3d22');
      R(x + 2, y - 7, 1, 1, '#fff3b0');
    }
  }
  function deskExtras(d, a) {
    if (!a || !a.id) return;
    const x0 = d.x, y0 = d.y;
    const em = deptEmblem(a.group);
    if (em) drawEmblem(em, x0 + 31, y0 + 33);
    // есть повторяющиеся задачи — маленькие часики со стрелкой на столе
    if (a.crons && a.crons.jobs.length) {
      R(x0 + 36, y0 + 23, 5, 5, '#f4f1ea'); R(x0 + 37, y0 + 24, 3, 3, '#ffffff'); R(x0 + 38, y0 + 24, 1, 2, '#2b2f45'); R(x0 + 38, y0 + 25, 2, 1, '#2b2f45');
      R(x0 + 36, y0 + 23, 5, 1, '#4f86c6');
    }
    // наклейка «спасибо» на мониторе — сутки
    const th = people[a.id] && people[a.id].thanks;
    if (th && th.length && Date.now() - th[th.length - 1].at < 86400000) (R(x0 + 26, y0 + 11, 5, 5, '#ffe066'), R(x0 + 27, y0 + 12, 1, 1, '#ff6b9a'), R(x0 + 29, y0 + 12, 1, 1, '#ff6b9a'), R(x0 + 27, y0 + 13, 3, 1, '#ff6b9a'), R(x0 + 28, y0 + 14, 1, 1, '#ff6b9a'));
    // месяц в офисе — шарики над столом
    if (anniversary(a.id)) {
      const b = Math.sin(curT * 2) * 1;
      R(x0 + 41, y0 + 8 + b, 1, 20, '#cfc9bc'); R(x0 + 39, y0 + 2 + b, 5, 6, '#ff6b9a'); R(x0 + 40, y0 + 3 + b, 1, 1, '#ffd1ec');
      R(x0 + 44, y0 + 10 - b, 1, 18, '#cfc9bc'); R(x0 + 42, y0 + 5 - b, 5, 6, '#79c0ff'); R(x0 + 43, y0 + 6 - b, 1, 1, '#d6f0ff');
    }
  }
  // монитор: у работающего бежит цветной код
  // монитор стоит экраном к сотруднику: зрителю видна задняя крышка; у работающего — отсвет экрана на лице
  function drawScreen(d, type, seated, on) {
    const glow = (x, y, w) => {
      ctx.globalAlpha = 0.18;
      R(x, y, w, 3, '#79c0ff');
      ctx.globalAlpha = 1;
    };
    if (type === 4) {
      // ретро: пузатая задняя стенка ЭЛТ-монитора
      R(d.x + 15, d.y + 19, 14, 10, '#cfc6ae');
      R(d.x + 17, d.y + 18, 10, 1, '#d8cfb8');
      R(d.x + 16, d.y + 22, 12, 1, '#b9b097');
      R(d.x + 16, d.y + 25, 12, 1, '#b9b097');
      R(d.x + 20, d.y + 20, 4, 1, '#a89f86');
      R(d.x + 14, d.y + 29, 16, 1, '#bfb59c');
      if (on) R(d.x + 27, d.y + 27, 1, 1, '#7ee787'), glow(d.x + 16, d.y + 15, 12);
      return;
    }
    const back = (x, w) => {
      const c = type === 1 ? '#e6e6e6' : type === 2 ? '#14161f' : '#3a3f56';
      R(x, d.y + 23, w, 6, c);
      R(x + 1, d.y + 23, w - 2, 1, shade(c, 0.14));
      R(x + 2, d.y + 25, w - 4, 1, shade(c, -0.22));
      R(x + Math.floor(w / 2) - 1, d.y + 26, 2, 1, type === 1 ? '#b9bec9' : '#5a6383');
      if (type === 2 && on) for (let k = 0; k < w - 2; k++) R(x + 1 + k, d.y + 28, 1, 1, 'hsl(' + ((curT * 90 + k * 25) % 360) + ',90%,60%)');
      if (on) R(x + w - 2, d.y + 27, 1, 1, '#5ad67d');
    };
    back(d.x + 17, 10);
    if (type === 2) back(d.x + 6, 10);
    if (on) glow(d.x + 17, d.y + 19, 10);
  }
  function drawChair(x, y) {
    R(x - 6, y, 12, 12, '#39405a');
    R(x - 5, y + 1, 10, 10, '#454d6b');
  }
  // зона отдыха: задняя часть (до персонажей) и передняя (после них — подлокотники, подушки, стол)
  const BEAN_COL = ['#e76f51', '#4f86c6'];
  function drawFunBack(t, beanOcc) {
    const f = lay.fun && lay.fun.items;
    if (!f) return;
    // пуфы
    [0, 1].forEach((k) => drawBean({ x: f.beans.x + 14 + k * 28 - LW / 2, y: f.beans.y + 6 }, beanOcc[k] ? beanOcc[k].act.look.shirt : BEAN_COL[k], !!beanOcc[k]));
    // телевизор и приставка — перед диваном (ниже него): сидящие смотрят на экран
    {
      const S = f.sofa;
      // телевизор повёрнут экраном к дивану — нам видна задняя стенка
      R(S.x + 21, S.y + 33, 34, 21, '#1c1f2b');
      R(S.x + 22, S.y + 34, 32, 19, '#2a2e3d');
      R(S.x + 22, S.y + 34, 32, 1, '#3a3f56');
      R(S.x + 28, S.y + 40, 20, 8, '#222633'); R(S.x + 28, S.y + 40, 20, 1, '#3a3f56'); // ниша для крепления
      R(S.x + 36, S.y + 43, 4, 2, '#4a5068'); // порты
      R(S.x + 24, S.y + 51, 28, 1, '#14161f');
      R(S.x + 35, S.y + 54, 6, 2, '#3a3f56'); R(S.x + 30, S.y + 56, 16, 1, '#3a3f56');
      R(S.x + 59, S.y + 44, 9, 4, '#f4f1ea'); R(S.x + 60, S.y + 45, 5, 1, '#3a6fd8'); // PlayStation
      R(S.x + 2, S.y + 9, 72, 11, '#4a5a8a'); R(S.x + 2, S.y + 9, 72, 1, '#6578b3'); // спинка дивана
    }
    // книжный шкаф (за читающими)
    {
      const B = f.shelf;
      R(B.x + 2, B.y + 2, 52, 38, '#6b4a2e'); R(B.x + 3, B.y + 3, 50, 36, '#3b2a1c');
      for (let r = 0; r < 3; r++) {
        R(B.x + 3, B.y + 14 + r * 12, 50, 1, '#6b4a2e');
        const cols = ['#e76f51', '#4f86c6', '#f2c14e', '#5ad67d', '#a06cd5', '#e8e2d6'];
        for (let b = 0, bx = B.x + 4; bx < B.x + 51; b++) { const bw = 2 + (b * 5 + r) % 3, bh = 7 + (b * 3 + r * 2) % 4; R(bx, B.y + 14 + r * 12 - bh, bw, bh, cols[(b + r * 2) % 6]); bx += bw + 1; }
      }
      R(B.x + 1, B.y + 1, 54, 2, '#8c6a44');
    }
    // боксёрская груша на стойке
    {
      const X = f.box, sw = Math.round(Math.sin(t * 4) * 1);
      R(X.x + 14, X.y + 10, 16, 2, '#8a93a6'); R(X.x + 21, X.y + 4, 2, 8, '#8a93a6'); R(X.x + 12, X.y + 56, 20, 3, '#3a3f56');
      R(X.x + 22, X.y + 12, 1, 6, '#c0c6d4');
      R(X.x + 17 + sw, X.y + 18, 10, 26, '#c0392b'); R(X.x + 18 + sw, X.y + 19, 3, 24, '#e0584a'); R(X.x + 17 + sw, X.y + 30, 10, 2, '#7a2018');
    }
    // танцевальный коврик
    {
      const D = f.dance, ph = Math.floor(t * 3);
      R(D.x + 3, D.y + 37, 44, 17, '#14161f');
      for (let c = 0; c < 4; c++) for (let r = 0; r < 2; r++) R(D.x + 5 + c * 10, D.y + 39 + r * 8, 8, 6, ['#ff5d5d', '#5ad67d', '#4f86c6', '#ffd166'][(c + r * 2 + ph) % 4]);
    }
    // качалка: беговая дорожка и стойка с гантелями
    {
      const G = f.gym;
      R(G.x + 2, G.y + 37, 26, 4, '#2b2f45'); R(G.x + 3, G.y + 38, 24, 2, '#4a5068');
      for (let k = 0; k < 6; k++) R(G.x + 4 + ((k * 4 + Math.floor(t * 18)) % 23), G.y + 38, 1, 2, '#2b2f45');
      R(G.x + 3, G.y + 13, 2, 25, '#8a93a6'); R(G.x + 25, G.y + 13, 2, 25, '#8a93a6');
      R(G.x + 2, G.y + 9, 26, 6, '#14161f'); R(G.x + 4, G.y + 10, 22, 3, Math.floor(t * 2) % 2 ? '#5ad67d' : '#3fb868');
      R(G.x + 34, G.y + 28, 24, 3, '#3a3f56'); R(G.x + 35, G.y + 28, 2, 12, '#3a3f56'); R(G.x + 55, G.y + 28, 2, 12, '#3a3f56');
      for (let k = 0; k < 4; k++) { R(G.x + 37 + k * 5, G.y + 24, 4, 4, '#2b2f45'); R(G.x + 36 + k * 5, G.y + 25, 6, 1, '#8a93a6'); }
      R(G.x + 33, G.y + 42, 27, 2, '#c0392b'); // коврик
    }
  }
  function drawFunFront(t, beanOcc) {
    const f = lay.fun && lay.fun.items;
    if (!f) return;
    [0, 1].forEach((k) => drawBeanFront({ x: f.beans.x + 14 + k * 28 - LW / 2, y: f.beans.y + 6 }, beanOcc[k] ? beanOcc[k].act.look.shirt : BEAN_COL[k]));
    const S = f.sofa;
    R(S.x, S.y + 11, 5, 17, '#3f4d78'); R(S.x + 71, S.y + 11, 5, 17, '#3f4d78'); R(S.x, S.y + 11, 5, 1, '#6578b3'); R(S.x + 71, S.y + 11, 5, 1, '#6578b3');
    R(S.x + 5, S.y + 20, 66, 8, '#5568a3'); R(S.x + 5, S.y + 20, 66, 1, '#6b7fc0'); R(S.x + 5, S.y + 27, 66, 1, '#3f4d78');
    R(S.x + 27, S.y + 20, 1, 8, '#3f4d78'); R(S.x + 49, S.y + 20, 1, 8, '#3f4d78');
    R(S.x + 2, S.y + 28, 3, 2, '#2b2f45'); R(S.x + 71, S.y + 28, 3, 2, '#2b2f45');
    // футбол (стол впереди игроков)
    {
      const T = { x: f.foos.x, y: f.foos.y + 30, w: f.foos.w };
      R(T.x + 3, T.y + 21, 3, 6, '#3a2a20'); R(T.x + T.w - 6, T.y + 21, 3, 6, '#3a2a20');
      R(T.x, T.y + 13, T.w, 9, '#8c5f34'); R(T.x, T.y + 13, T.w, 1, '#a9774a');
      R(T.x, T.y, T.w, 14, '#5e3d22'); R(T.x + 1, T.y + 1, T.w - 2, 12, '#2e8b57');
      R(T.x + T.w / 2, T.y + 1, 1, 12, '#ffffff66'); R(T.x + T.w / 2 - 3, T.y + 5, 7, 1, '#ffffff44');
      for (let i = 0; i < 4; i++) {
        const rx = T.x + 9 + i * 15, o = Math.round(Math.sin(t * 3 + i * 1.7) * 2);
        R(rx, T.y - 2, 1, 18, '#c0c6d4'); R(rx - 1, T.y + 14, 3, 3, '#2b2f45');
        R(rx - 1, T.y + 3 + o, 3, 3, i % 2 ? '#e74c3c' : '#3a6fd8'); R(rx - 1, T.y + 8 + o, 3, 3, i % 2 ? '#e74c3c' : '#3a6fd8');
      }
      R(T.x + 5 + ((t * 22) % (T.w - 12)), T.y + 6 + Math.round(Math.sin(t * 9) * 2), 2, 2, '#fff');
    }
    // барабаны и синтезатор (музыканты стоят за ними)
    {
      const B = f.band, y = B.y + 28;
      // ударная установка
      R(B.x + 4, y + 8, 36, 12, '#8a1f2a'); R(B.x + 4, y + 8, 36, 2, '#c0392b'); R(B.x + 14, y + 11, 16, 8, '#e8e2d6'); R(B.x + 14, y + 11, 16, 1, '#fff');
      R(B.x + 3, y + 2, 12, 2, '#e0b84a'); R(B.x + 31, y + 4, 12, 2, '#e0b84a'); R(B.x + 8, y + 4, 1, 6, '#8a93a6'); R(B.x + 37, y + 6, 1, 4, '#8a93a6');
      R(B.x + 1, y + 10, 8, 6, '#c0392b'); R(B.x + 35, y + 10, 8, 6, '#c0392b');
      // синтезатор на стойке
      R(B.x + 48, y + 4, 28, 6, '#14161f'); R(B.x + 48, y + 10, 28, 4, '#f4f1ea');
      for (let i = 0; i < 9; i++) { R(B.x + 51 + i * 3, y + 10, 1, 4, '#14161f'); }
      R(B.x + 52, y + 5, 8, 2, Math.floor(t * 3) % 2 ? '#5ad67d' : '#3fb868'); R(B.x + 52, y + 14, 2, 8, '#3a3f56'); R(B.x + 71, y + 14, 2, 8, '#3a3f56');
      // комбоусилитель
      R(B.x + 86, y + 12, 14, 12, '#2b2f45'); R(B.x + 88, y + 14, 10, 8, '#6b6e80'); R(B.x + 112, y + 12, 14, 12, '#2b2f45'); R(B.x + 114, y + 14, 10, 8, '#6b6e80');
    }
    // карточный стол (игроки стоят за ним)
    {
      const C = f.cards;
      R(C.x + 4, C.y + 52, 3, 8, '#3a2a20'); R(C.x + C.w - 7, C.y + 52, 3, 8, '#3a2a20');
      R(C.x + 1, C.y + 40, C.w - 2, 14, '#2e6b4a'); R(C.x + 1, C.y + 40, C.w - 2, 1, '#4a9468'); R(C.x + 1, C.y + 53, C.w - 2, 1, '#1f4a33');
      R(C.x + 14, C.y + 44, 5, 3, '#f4f1ea'); R(C.x + 26, C.y + 46, 5, 3, '#f4f1ea'); R(C.x + 40, C.y + 44, 5, 3, '#f4f1ea');
      R(C.x + 29, C.y + 43, 3, 3, '#e74c3c'); R(C.x + 20, C.y + 47, 3, 3, '#f2c14e');
    }
    // аэрохоккей
    {
      const H = f.hockey, X = H.x + 3, Y = H.y + 30;
      R(X + 3, Y + 14, 2, 12, '#8a93a6'); R(X + 50, Y + 14, 2, 12, '#8a93a6');
      R(X, Y + 8, 56, 7, '#7a1f1f'); R(X, Y, 56, 9, '#c0392b'); R(X, Y, 56, 1, '#f4f1ea'); R(X, Y + 8, 56, 1, '#f4f1ea');
      R(X + 27, Y + 1, 2, 7, '#ffffff66'); R(X + 24, Y + 3, 8, 3, '#ffffff22');
      const u = (t * 1.3) % 1, tri = 1 - Math.abs(2 * u - 1);
      R(X + 5 + tri * 44, Y + 3 + Math.round(Math.sin(t * 7) * 2), 3, 3, '#14161f');
      R(X + 8 + Math.round(Math.sin(t * 5) * 4), Y + 3, 4, 3, '#ffd166'); R(X + 44 + Math.round(Math.sin(t * 4) * 4), Y + 3, 4, 3, '#ffd166');
    }
    // караоке: стойки с микрофонами и колонка
    {
      const K = f.kar;
      [12, 34].forEach((dx) => { R(K.x + dx, K.y + 30, 1, 20, '#8a93a6'); R(K.x + dx - 1, K.y + 28, 3, 4, '#2b2f45'); R(K.x + dx - 3, K.y + 50, 7, 1, '#3a3f56'); });
      R(K.x + 36, K.y + 20, 8, 14, '#1c1f2b'); R(K.x + 38, K.y + 24, 4, 4, Math.floor(t * 4) % 2 ? '#5ad67d' : '#3fb868'); R(K.x + 39, K.y + 30, 2, 2, '#3a3f56');
    }
    // пинг-понг
    {
      const P = { x: f.pong.x + 3, y: f.pong.y + 30 };
      R(P.x + 3, P.y + 14, 2, 12, '#8a93a6'); R(P.x + 50, P.y + 14, 2, 12, '#8a93a6');
      R(P.x, P.y + 8, 56, 7, '#1f5a96'); R(P.x, P.y + 8, 56, 1, '#4f86c6');
      R(P.x, P.y, 56, 9, '#2c6fb0'); R(P.x, P.y, 56, 1, '#eaf2fb'); R(P.x, P.y + 8, 56, 1, '#eaf2fb');
      R(P.x + 27, P.y + 4, 1, 1, '#eaf2fb88'); R(P.x + 27, P.y - 2, 2, 10, '#e6e8f2'); R(P.x + 26, P.y - 2, 4, 1, '#14161f');
      const u = (t * 0.9) % 1, tri = 1 - Math.abs(2 * u - 1);
      R(P.x + 4 + tri * 46, P.y + 2 - Math.abs(Math.sin(u * Math.PI * 4)) * 5, 2, 2, '#fff');
    }
  }
  function drawBean(r, c, busy) {
    const x = r.x + LW / 2, y = r.y, cS = shade(c, -0.2), cH = shade(c, 0.22);
    ctx.globalAlpha = 0.25;
    R(x - 12, y + 31, 24, 2, '#000');
    ctx.globalAlpha = 1;
    R(x - 8, y + 12, 16, 2, c);
    R(x - 11, y + 14, 22, 3, c);
    R(x - 13, y + 17, 26, 12, c);
    R(x - 12, y + 29, 24, 2, cS);
    R(x + 8, y + 14, 3, 3, cS);
    R(x + 10, y + 17, 3, 12, cS);
    R(x - 9, y + 14, 7, 1, cH);
    R(x - 11, y + 17, 2, 6, cH);
    R(x - 1, y + 12, 1, 5, cS);
    if (busy) R(x - 7, y + 18, 14, 4, shade(c, -0.1));
    else R(x - 6, y + 19, 12, 2, shade(c, -0.08));
  }
  function drawBeanFront(r, c) {
    const x = r.x + LW / 2, y = r.y, cS = shade(c, -0.2);
    R(x - 13, y + 25, 26, 4, c);
    R(x - 12, y + 29, 24, 2, cS);
    R(x + 10, y + 25, 3, 4, cS);
    R(x - 10, y + 25, 9, 1, shade(c, 0.22));
  }
  function shadow(x, y) {
    ctx.globalAlpha = 0.25;
    R(x - 5, y, 10, 1, '#000');
    ctx.globalAlpha = 1;
  }

  // Цвет светлее (k > 0) или темнее (k < 0) — для теней и бликов
  const shadeMemo = new Map();
  function shade(hex, k) {
    const key = hex + '|' + k;
    let v = shadeMemo.get(key);
    if (v) return v;
    const n = parseInt(String(hex).slice(1, 7), 16) || 0;
    const m = (c) => Math.max(0, Math.min(255, Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k)));
    v = '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => m(c).toString(16).padStart(2, '0')).join('');
    shadeMemo.set(key, v);
    return v;
  }

  // Персонаж: ноги в (x, y). Голова 12×12 (x-6..x+5, верх — y-27), торс 10×8, рост ~28 пикселей.
  function drawChar(x, y, L, pose, t, talking) {
    const f = Math.floor(t * 7 + L.phase * 7);
    x = Math.round(x);
    y = Math.round(y);
    const pants = L.pants || '#2f3650';
    const skinS = shade(L.skin, -0.16), shirtS = shade(L.shirt, -0.22);
    if (pose === 'walk' || pose === 'stand' || pose === 'coffee' || pose === 'smoke' || pose === 'foos' || pose === 'lift' || pose === 'read' || pose === 'cards' || pose === 'drum' || pose === 'keys' || pose === 'guitar' || pose === 'bass') {
      ctx.globalAlpha = 0.25;
      R(x - 6, y, 12, 1, '#000');
      ctx.globalAlpha = 1;
    }
    // одежда: низ, верх, рукава
    const top = L.top || 0, bottom = top === 7 ? 3 : L.bottom || 0, sit = pose === 'sleep' || pose === 'phone' || pose === 'meditate' || pose === 'game';
    drawLegs(x, y, L, pose, f, bottom, top === 7 ? L.shirt : pants, L.shoes || '#1c1c22', sit);
    const T = y - 15 + (sit ? 3 : 0); // верх торса
    drawTop(x, T, L, top, bottom, pants, shirtS);
    // стажёр — бейдж на шнурке
    if (L.intern) (R(x - 2, T, 1, 3, '#4f86c6'), R(x + 1, T, 1, 3, '#4f86c6'), R(x - 1, T + 3, 3, 3, '#f4f1ea'), R(x - 1, T + 3, 3, 1, '#4f86c6'));
    const sleeve = [0, 6, 7, 10, 16, 17].includes(top) ? L.skin : [9, 13, 18].includes(top) ? '#f4f1ea' : L.shirt;
    drawArms(x, T, { ...L, shirt: sleeve }, pose, f, talking, shade(sleeve, -0.18));
    if ([0, 7, 10, 17].includes(top)) {
      R(x - 7, T + 1, 2, 2, L.shirt);
      R(x + 5, T + 1, 2, 2, shirtS);
    }
    // шея и голова
    const H = T - 12;
    R(x - 1, T - 1, 2, 1, skinS);
    if (L.face === 1 || L.face === 2) squeeze = x;
    try {
      drawHead(x, H, L, skinS);
      drawHair(x, H, L);
      squeezeIn = true;
      drawBrows(x, H, L);
      const blink = pose === 'sleep' || pose === 'meditate' || (!L.noBlink && (f + Math.floor(L.phase * 30)) % 30 === 0);
      if (blink) {
        R(x - 5, H + 6, 3, 1, DARK);
        R(x + 2, H + 6, 3, 1, DARK);
      } else drawEyes(x, H, L);
      drawFace(x, H, L, talking && f % 2);
      drawAcc(x, H, L);
      if (partyHats) drawPartyHat(x, H, L);
    } finally {
      squeeze = null;
      squeezeIn = false;
    }
  }
  // Форма лица: 0 обычное, 1 худое, 2 вытянутое, 3 острый подбородок, 4 скуластое, 5 квадратное, 6 круглое, 7 сердечком
  function drawHead(x, H, L, skinS) {
    const sk = L.skin, f = L.face || 0;
    const ears = () => { R(x - 7, H + 5, 1, 3, sk); R(x + 6, H + 5, 1, 3, skinS); };
    const nose = () => R(x - 1, H + 8, 2, 1, skinS);
    // по строкам: [от, до) по x для каждой строки головы — так любую форму легко описать
    const rows = (spec) => {
      for (const [y0, y1, a, b] of spec) {
        R(x + a, H + y0, b - a, y1 - y0, sk);
        R(x + b - 1, H + y0, 1, y1 - y0, skinS);
      }
    };
    switch (f) {
      case 1: rows([[0, 1, -5, 5], [1, 10, -6, 6], [10, 12, -5, 5]]); break;
      case 2: rows([[0, 1, -5, 5], [1, 10, -6, 6], [10, 12, -5, 5], [12, 13, -4, 4]]); break;
      case 3: rows([[0, 1, -5, 5], [1, 8, -6, 6], [8, 10, -5, 5], [10, 11, -3, 3], [11, 12, -2, 2]]); break;
      case 4: rows([[0, 1, -5, 5], [1, 4, -6, 6], [4, 8, -7, 7], [8, 10, -5, 5], [10, 12, -3, 3]]); break;
      case 5: rows([[0, 12, -6, 6]]); break;
      case 6: rows([[0, 1, -4, 4], [1, 2, -6, 6], [2, 10, -7, 7], [10, 11, -6, 6], [11, 12, -4, 4]]); break;
      case 7: rows([[0, 1, -5, 5], [1, 7, -6, 6], [7, 9, -5, 5], [9, 11, -3, 3], [11, 12, -1, 1]]); break;
      default:
        R(x - 5, H, 10, 12, sk);
        R(x - 6, H + 1, 12, 10, sk);
        R(x + 5, H + 1, 1, 10, skinS);
    }
    if (f !== 4 && f !== 6) ears();
    nose();
  }
  // Низ: 0 брюки, 1 джинсы, 2 шорты, 3 юбка, 4 спортивные штаны, 5–14 см. SHAPES.bottom
  function drawLegs(x, y, L, pose, f, bottom, pc, shoes, sit) {
    const len = sit ? 4 : 7;
    const a = !sit && pose === 'walk' && f % 2 ? 1 : 0, b = !sit && pose === 'walk' && !(f % 2) ? 1 : 0;
    const sk = L.skin, skS = shade(L.skin, -0.16), bare = [3, 9, 13].includes(bottom);
    R(x - 4, y - len, 3, len - a, bare ? sk : pc);
    R(x + 1, y - len, 3, len - b, bare ? skS : shade(pc, -0.2));
    if (bottom === 2 || bottom === 10) {
      R(x - 4, y - len + 3, 3, Math.max(0, len - 3 - a), sk);
      R(x + 1, y - len + 3, 3, Math.max(0, len - 3 - b), skS);
    }
    if (bottom === 1) {
      R(x - 3, y - len, 1, len - 1 - a, shade(pc, 0.18));
      R(x + 2, y - len, 1, len - 1 - b, shade(pc, 0.08));
    }
    if (bottom === 4) {
      R(x - 4, y - len, 1, len - 1 - a, '#f4f1ea');
      R(x + 3, y - len, 1, len - 1 - b, '#e3dfd5');
    }
    if (bottom === 5) { R(x - 5, y - len + 2, 1, 2, shade(pc, -0.25)); R(x + 4, y - len + 2, 1, 2, shade(pc, -0.35)); }
    if (bottom === 6) { R(x - 3, y - len + 2, 2, 1, sk); R(x + 2, y - len + 4, 2, 1, skS); R(x - 4, y - len + 2, 1, 1, '#f4f1ea'); }
    if (bottom === 7) for (let k = 0; k < len - 1; k += 2) { R(x - 4, y - len + k, 3, 1, shade(pc, 0.3)); R(x + 1, y - len + k, 3, 1, shade(pc, 0.15)); R(x - 3, y - len, 1, len - 1 - a, shade(pc, -0.3)); }
    if (bottom === 8) { R(x - 4, y - len, 3, 1, shade(pc, 0.25)); R(x + 1, y - len, 3, 1, shade(pc, 0.1)); }
    if (bottom === 10) { R(x - 4, y - len + 2, 3, 1, shade(pc, -0.3)); R(x + 1, y - len + 2, 3, 1, shade(pc, -0.4)); }
    if (bottom === 11 && !sit) { R(x - 5, y - 3 - a, 4, 2, pc); R(x + 1, y - 3 - b, 4, 2, shade(pc, -0.2)); }
    if (bottom === 12) { R(x - 4, y - len, 1, len - 1 - a, '#e74c3c'); R(x + 3, y - len, 1, len - 1 - b, '#c0392b'); }
    if (bottom === 14) for (let k = 1; k < len - 1; k += 2) { R(x - 3, y - len + k, 1, 1, '#f4f1ea'); R(x + 2, y - len + k + 1, 1, 1, '#e3dfd5'); }
    R(x - 5, y - 1 - a, 4, 1, shoes);
    R(x + 1, y - 1 - b, 4, 1, shade(shoes, -0.12));
    if (bottom === 9) {
      const sy = y - len - 1, h = sit ? len : len - 1;
      R(x - 5, sy, 10, h, pc);
      R(x + 3, sy, 2, h, shade(pc, -0.2));
      R(x - 5, sy + h - 1, 10, 1, shade(pc, -0.3));
    }
    if (bottom === 13) {
      const sy = y - len - 1, h = sit ? 3 : 4;
      R(x - 5, sy, 10, h, '#2f6b4f');
      for (let k = 0; k < h; k += 2) R(x - 5, sy + k, 10, 1, '#c0392b');
      R(x - 2, sy, 1, h, '#1f2a44'); R(x + 2, sy, 1, h, '#1f2a44');
    }
    if (bottom === 3) {
      const sy = y - len - 1;
      R(x - 5, sy, 10, 2, pc);
      R(x - 6, sy + 2, 12, sit ? 1 : 2, pc);
      R(x + 4, sy, 2, sit ? 3 : 4, shade(pc, -0.2));
    }
  }
  // Верх: 0 футболка, 1 рубашка, 2 худи, 3 свитер, 4 пиджак, 5 деловой костюм, 6 майка, 7 платье, 8 спортивная кофта
  function drawTop(x, T, L, top, bottom, pants, cS) {
    const c = L.shirt, sk = L.skin, W = '#f4f1ea';
    R(x - 5, T, 10, 8, c);
    R(x + 3, T, 2, 8, cS);
    switch (top) {
      case 1:
        R(x - 1, T, 2, 1, sk); R(x - 2, T, 1, 2, W); R(x + 1, T, 1, 2, W);
        R(x, T + 2, 1, 5, cS); R(x - 1, T + 3, 1, 1, W); R(x - 1, T + 5, 1, 1, W);
        break;
      case 2: R(x - 4, T - 1, 8, 2, cS); R(x - 2, T + 1, 1, 3, W); R(x + 1, T + 1, 1, 3, W); R(x - 3, T + 4, 6, 2, cS); break;
      case 3: R(x - 2, T, 4, 1, cS); R(x - 5, T + 3, 10, 1, shade(c, 0.18)); R(x - 5, T + 5, 10, 1, shade(c, 0.18)); R(x - 5, T + 7, 10, 1, cS); break;
      case 4: R(x - 2, T, 4, 8, W); R(x - 1, T, 2, 1, sk); R(x - 3, T, 1, 5, cS); R(x + 2, T, 1, 5, cS); R(x - 3, T + 6, 1, 1, shade(c, -0.45)); break;
      case 5: {
        R(x - 2, T, 4, 4, W);
        const tie = /^#c0392b$/i.test(c) || /^#e74c3c$/i.test(c) ? '#1f2a44' : '#c0392b';
        R(x - 1, T + 1, 2, 5, tie);
        R(x - 3, T, 1, 4, cS); R(x + 2, T, 1, 4, cS);
        break;
      }
      case 6: R(x - 5, T, 2, 2, sk); R(x + 3, T, 2, 2, shade(sk, -0.16)); R(x - 2, T, 4, 2, sk); break;
      case 8: R(x - 2, T, 4, 1, cS); R(x, T + 1, 1, 7, '#d9d9d9'); R(x - 5, T + 2, 1, 5, W); R(x + 4, T + 2, 1, 5, W); break;
      case 9: R(x - 5, T, 10, 8, W); for (let k = 1; k < 8; k += 2) R(x - 5, T + k, 10, 1, '#1f3a6b'); R(x - 1, T, 2, 1, sk); break;
      case 10: R(x - 2, T, 4, 2, W); R(x - 1, T, 2, 1, sk); R(x, T + 2, 1, 2, cS); R(x + 2, T + 1, 1, 1, shade(c, 0.25)); break;
      case 11: R(x - 1, T, 2, 2, sk); for (const [dx, dy, col] of [[-4, 1, '#f2c14e'], [1, 2, '#ff6b9a'], [-2, 4, '#7ee787'], [2, 5, '#f2c14e'], [-4, 6, '#ff6b9a'], [0, 7, '#7ee787']]) { R(x + dx, T + dy, 2, 1, col); R(x + dx, T + dy + 1, 1, 1, shade(col, -0.3)); } break;
      case 12: R(x - 3, T - 1, 6, 2, cS); R(x, T + 1, 1, 7, '#d9d9d9'); R(x - 3, T + 4, 2, 2, cS); R(x + 2, T + 4, 2, 2, cS); break;
      case 13: R(x - 2, T, 4, 8, W); R(x - 1, T, 2, 1, sk); R(x - 3, T, 1, 8, cS); R(x + 2, T, 1, 8, cS); R(x - 4, T + 3, 1, 1, shade(c, -0.4)); R(x - 4, T + 5, 1, 1, shade(c, -0.4)); break;
      case 14: R(x - 1, T, 2, 1, sk); R(x - 5, T + 3, 10, 2, '#f4f1ea'); for (let k = -4; k < 5; k += 3) R(x + k, T + 3, 1, 1, '#c0392b'); R(x - 1, T + 5, 2, 2, '#3e8e41'); R(x - 1, T + 5, 1, 1, '#f2c14e'); break;
      case 15: R(x - 3, T, 2, 8, W); R(x - 1, T, 3, 1, sk); R(x - 1, T + 1, 3, 4, cS); R(x - 5, T + 5, 10, 2, '#14161f'); R(x - 1, T + 5, 2, 2, '#c0392b'); break;
      case 16: R(x - 1, T, 2, 2, sk); R(x - 4, T + 3, 8, 5, pants); R(x - 4, T, 1, 3, pants); R(x + 3, T, 1, 3, shade(pants, -0.2)); R(x - 3, T + 3, 1, 1, '#f2c14e'); R(x + 2, T + 3, 1, 1, '#f2c14e'); R(x - 1, T + 5, 2, 1, shade(pants, -0.25)); break;
      case 17: R(x - 1, T, 2, 2, sk); R(x - 2, T + 3, 4, 3, W); R(x - 1, T + 4, 2, 1, c); R(x - 2, T + 3, 1, 1, '#f2c14e'); break;
      case 18: R(x - 5, T, 10, 8, W); R(x + 3, T, 2, 8, '#dcd8cf'); R(x - 2, T, 4, 3, c); R(x - 1, T, 2, 1, sk); R(x, T + 3, 1, 5, '#cfc9bc'); R(x - 4, T + 4, 2, 2, '#cfc9bc'); R(x + 2, T + 2, 2, 1, '#4f86c6'); R(x - 3, T + 1, 1, 1, '#c0392b'); break;
      default: R(x - 1, T, 2, 2, sk);
    }
    if ([0, 1, 4, 5, 10, 13, 17].includes(top) && ![3, 9, 13].includes(bottom)) R(x - 5, T + 7, 10, 1, shade(pants, -0.3));
  }
  function drawArms(x, T, L, pose, f, talking, shirtS) {
    const sl = L.shirt, sk = L.skin;
    if (pose === 'type') {
      const k = f % 2;
      R(x - 7, T + 1, 2, 5, sl); R(x + 5, T + 1, 2, 5, shirtS);
      R(x - 7, T + 5 - k, 3, 2, sk); R(x + 4, T + 4 + k, 3, 2, sk);
    } else if (pose === 'wave') {
      const k = f % 2;
      R(x - 7, T + 1, 2, 6, sl); R(x - 7, T + 7, 2, 2, sk);
      R(x + 5 + k, T - 7, 2, 8, shirtS); R(x + 5 + k, T - 9, 2, 2, sk);
    } else if (pose === 'coffee') {
      R(x - 7, T + 1, 2, 6, sl); R(x - 7, T + 7, 2, 2, sk);
      R(x + 5, T + 1, 2, 4, shirtS); R(x + 5, T + 4, 3, 2, sk);
      R(x + 7, T + 1, 4, 4, '#f4f1ea'); R(x + 11, T + 2, 1, 2, '#f4f1ea'); R(x + 8, T + 1, 2, 1, '#6b3e1f');
      const p = (curT * 1.2 + L.phase) % 1;
      ctx.globalAlpha = 0.7 - p * 0.7;
      R(x + 8, T - 2 - p * 6, 1, 2, '#ffffff');
      ctx.globalAlpha = 1;
    } else if (pose === 'talk') {
      const k = talking ? f % 2 : 0;
      R(x - 7, T + 1, 2, 6, sl); R(x - 7, T + 7, 2, 2, sk);
      R(x + 5, T + 1 - k, 2, 5, shirtS); R(x + 5, T + 5 - k, 3, 2, sk);
    } else if (pose === 'smoke') {
      // затяжка раз в пару секунд, между ними — сигарета в опущенной руке, дым идёт вверх
      R(x - 7, T + 1, 2, 6, sl); R(x - 7, T + 7, 2, 2, sk);
      const puffing = Math.floor(curT * 0.6 + L.phase * 5) % 3 === 0;
      if (puffing) {
        R(x + 5, T - 2, 2, 6, shirtS); R(x + 2, T - 4, 3, 2, sk);
        R(x, T - 3, 2, 1, '#f4f1ea'); R(x - 1, T - 3, 1, 1, '#ff7a1a');
      } else {
        R(x + 5, T + 1, 2, 5, shirtS); R(x + 5, T + 5, 3, 2, sk);
        R(x + 8, T + 5, 3, 1, '#f4f1ea'); R(x + 11, T + 5, 1, 1, '#ff7a1a');
      }
      for (let k = 0; k < 3; k++) {
        const p = (curT * 0.7 + k / 3 + L.phase) % 1;
        ctx.globalAlpha = 0.55 - p * 0.55;
        R(x + (puffing ? -1 : 11) + Math.round(Math.sin((p + k) * 5) * 2), T + (puffing ? -6 : 3) - p * 12, 2, 2, '#e8ecf2');
        ctx.globalAlpha = 1;
      }
    } else if (pose === 'phone') {
      // сидит в телефоне: обе руки у груди; зрителю видна задняя крышка с камерой, экран светит в лицо
      R(x - 7, T + 2, 2, 4, sl); R(x + 5, T + 2, 2, 4, shirtS);
      R(x - 5, T + 5, 3, 2, sk); R(x + 2, T + 5, 3, 2, sk);
      R(x - 2, T + 2, 4, 5, '#2b2f45');
      R(x - 2, T + 2, 4, 1, '#3a4060');
      R(x - 1, T + 3, 1, 1, '#14161f');
      R(x + 1, T + 5, 1, 1, '#5a6070');
      ctx.globalAlpha = 0.16 + (Math.floor(curT * 2 + L.phase * 3) % 3) * 0.03;
      R(x - 3, T - 6, 6, 3, '#79c0ff');
      ctx.globalAlpha = 1;
    } else if (pose === 'foos') {
      // крутит ручки футбола / бьёт ракеткой: руки вперёд, кисти ходят вверх-вниз
      const k = Math.floor(curT * 5 + L.phase * 5) % 2;
      R(x - 7, T + 2, 2, 5, sl); R(x - 8, T + 6 + k, 3, 2, sk);
      R(x + 5, T + 2, 2, 5, shirtS); R(x + 6, T + 6 + (1 - k), 3, 2, sk);
    } else if (pose === 'read') {
      // читает: раскрытая книга в руках у груди
      R(x - 7, T + 2, 2, 5, sl); R(x + 5, T + 2, 2, 5, shirtS);
      R(x - 5, T + 6, 10, 6, '#f4f1ea'); R(x - 5, T + 6, 10, 1, '#d8d2c4'); R(x, T + 6, 1, 6, '#b8b0a0');
      R(x - 4, T + 8, 3, 1, '#9a9488'); R(x + 2, T + 8, 3, 1, '#9a9488'); R(x - 4, T + 10, 3, 1, '#9a9488'); R(x + 2, T + 10, 3, 1, '#9a9488');
      R(x - 6, T + 8, 2, 2, sk); R(x + 4, T + 8, 2, 2, sk);
      if (Math.floor(curT * 0.5 + L.phase * 5) % 3 === 0) R(x + 2, T + 6, 3, 1, '#d8d2c4');
    } else if (pose === 'cards') {
      // карты веером в руках
      const k = Math.floor(curT * 1.5 + L.phase * 5) % 2;
      R(x - 7, T + 2, 2, 5, sl); R(x + 5, T + 2, 2, 5, shirtS);
      R(x - 4, T + 5 - k, 2, 4, '#f4f1ea'); R(x - 2, T + 4 - k, 2, 4, '#f4f1ea'); R(x, T + 5 - k, 2, 4, '#f4f1ea'); R(x + 2, T + 6 - k, 2, 3, '#f4f1ea');
      R(x - 3, T + 6 - k, 1, 1, '#e74c3c'); R(x, T + 6 - k, 1, 1, '#14161f');
      R(x - 6, T + 7, 2, 2, sk); R(x + 4, T + 7, 2, 2, sk);
    } else if (pose === 'drum') {
      const k = Math.floor(curT * 4 + L.phase * 5) % 2;
      R(x - 8, T + 2 + k * 3, 2, 5, sl); R(x + 6, T + 5 - k * 3, 2, 5, shirtS);
      R(x - 9, T + 6 + k * 3, 3, 2, sk); R(x + 6, T + 9 - k * 3, 3, 2, sk);
      R(x - 11, T + 7 + k * 3, 3, 1, '#d9b46a'); R(x + 8, T + 10 - k * 3, 3, 1, '#d9b46a');
    } else if (pose === 'keys') {
      const k = Math.floor(curT * 5 + L.phase * 5) % 2;
      R(x - 7, T + 3, 2, 6, sl); R(x + 5, T + 3, 2, 6, shirtS);
      R(x - 6 + k * 2, T + 9, 3, 2, sk); R(x + 3 - k * 2, T + 9, 3, 2, sk);
    } else if (pose === 'guitar' || pose === 'bass') {
      const b = pose === 'bass', body = b ? '#2a6f97' : '#c9622f', k = Math.floor(curT * 3 + L.phase * 5) % 2;
      R(x - 7, T + 9, 11, 7, body); R(x - 6, T + 8, 9, 1, body); R(x - 3, T + 11, 3, 3, '#14161f'); R(x - 6, T + 15, 2, 1, '#e8e2d6');
      R(x + 3, T + 10, b ? 11 : 9, 2, '#5a3a22'); R(x + (b ? 13 : 11), T + 8, 3, 3, '#3a2a20');
      R(x - 7, T + 3, 2, 6, sl); R(x + 5, T + 3, 2, 6, shirtS);
      R(x - 6 + k, T + 11, 3, 2, sk); R(x + 6 + k, T + 9, 3, 2, sk);
    } else if (pose === 'lift') {
      // гантели: предплечья вверх-вниз
      const k = Math.floor(curT * 2 + L.phase * 5) % 2, up = k ? T - 2 : T + 6;
      R(x - 7, T + 1, 2, 4, sl); R(x + 5, T + 1, 2, 4, shirtS);
      R(x - 8, up, 2, 3, sk); R(x + 6, up, 2, 3, sk);
      R(x - 12, up + 1, 10, 1, '#8a93a6'); R(x - 13, up, 2, 3, '#2b2f45'); R(x - 3, up, 2, 3, '#2b2f45');
      R(x + 2, up + 1, 10, 1, '#8a93a6'); R(x + 1, up, 2, 3, '#2b2f45'); R(x + 11, up, 2, 3, '#2b2f45');
    } else if (pose === 'game') {
      // играет в приставку: геймпад в руках, пальцы жмут кнопки
      const k = Math.floor(curT * 6 + L.phase * 7) % 2;
      R(x - 7, T + 2, 2, 4, sl); R(x + 5, T + 2, 2, 4, shirtS);
      R(x - 5, T + 5, 2, 2, sk); R(x + 3, T + 5, 2, 2, sk);
      R(x - 3, T + 5, 6, 3, '#2b2f45'); R(x - 3, T + 5, 6, 1, '#3a4060');
      R(x - 2, T + 6, 1, 1, k ? '#ff5d5d' : '#8a93a6'); R(x + 1, T + 6, 1, 1, k ? '#8a93a6' : '#5ad67d');
    } else if (pose === 'dance') {
      // пляшет: руки по очереди вверх
      const k = Math.floor(curT * 4 + L.phase * 4) % 2;
      R(x - 7, T - (k ? 6 : -1), 2, k ? 7 : 6, sl); R(x - 7, T - (k ? 8 : -6), 2, 2, sk);
      R(x + 5, T - (k ? -1 : 6), 2, k ? 6 : 7, shirtS); R(x + 5, T - (k ? -6 : 8), 2, 2, sk);
    } else if (pose === 'yoga') {
      // три асаны по кругу: руки вверх, руки в стороны, намасте
      const k = Math.floor(curT / 3 + L.phase * 5) % 3;
      if (k === 0) (R(x - 7, T - 7, 2, 8, sl), R(x + 5, T - 7, 2, 8, shirtS), R(x - 7, T - 9, 2, 2, sk), R(x + 5, T - 9, 2, 2, sk));
      else if (k === 1) (R(x - 12, T + 1, 7, 2, sl), R(x + 5, T + 1, 7, 2, shirtS), R(x - 14, T + 1, 2, 2, sk), R(x + 12, T + 1, 2, 2, sk));
      else (R(x - 6, T + 2, 2, 4, sl), R(x + 4, T + 2, 2, 4, shirtS), R(x - 2, T + 1, 4, 4, sk));
    } else if (pose === 'meditate') {
      // руки на коленях, ладони вверх
      R(x - 7, T + 2, 2, 5, sl); R(x - 8, T + 7, 3, 1, sk); R(x - 8, T + 6, 1, 1, sk);
      R(x + 5, T + 2, 2, 5, shirtS); R(x + 5, T + 7, 3, 1, sk); R(x + 7, T + 6, 1, 1, sk);
    } else if (pose === 'sleep') {
      R(x - 7, T + 2, 2, 5, sl); R(x - 7, T + 7, 2, 2, sk);
      R(x + 5, T + 2, 2, 5, shirtS); R(x + 5, T + 7, 2, 2, sk);
    } else {
      const k = pose === 'walk' ? f % 2 : 0, j = pose === 'walk' ? 1 - k : 0;
      R(x - 7, T + 1 + k, 2, 6, sl); R(x - 7, T + 7 + k, 2, 2, sk);
      R(x + 5, T + 1 + j, 2, 6, shirtS); R(x + 5, T + 7 + j, 2, 2, sk);
    }
  }
  // Причёски: 0 короткая, 1 каре, 2 пучок, 3 лысый, 4 длинные, 5 ирокез, 6 афро. H — верх головы
  function drawHair(x, H, L) {
    const h = L.hair, hl = shade(h, 0.25), hd = shade(h, -0.25);
    if (L.dye > 0) {
      dye = { x, H, kind: L.dye, base: h, c2: L.hair2 || '#e86fb0', hl, hd, set: new Set([h, hl, hd, shade(h, 0.45), shade(h, -0.45)]) };
      try {
        drawHairStyle(x, H, L, h, hl, hd);
      } finally {
        dye = null;
      }
      return;
    }
    drawHairStyle(x, H, L, h, hl, hd);
  }
  function drawHairStyle(x, H, L, h, hl, hd) {
    const cap = () => {
      R(x - 5, H - 1, 10, 1, h);
      R(x - 6, H, 12, 3, h);
      R(x - 3, H - 1, 4, 1, hl);
    };
    switch (L.style) {
      case 1: cap(); R(x - 7, H + 1, 2, 10, h); R(x + 5, H + 1, 2, 10, hd); R(x - 5, H + 3, 10, 1, h); break;
      case 2: cap(); R(x - 6, H + 3, 1, 2, h); R(x + 5, H + 3, 1, 2, hd); R(x - 2, H - 4, 5, 3, h); R(x - 1, H - 4, 2, 1, hl); break;
      case 3:
        R(x - 6, H + 4, 1, 3, h); R(x + 5, H + 4, 1, 3, hd);
        ctx.globalAlpha = 0.5; R(x - 3, H + 1, 3, 1, '#ffffff'); ctx.globalAlpha = 1;
        break;
      case 4: cap(); R(x - 7, H + 1, 2, 15, h); R(x + 5, H + 1, 2, 15, hd); R(x - 5, H + 3, 3, 1, h); break;
      case 5: R(x - 1, H - 4, 3, 6, h); R(x, H - 4, 1, 2, hl); R(x - 6, H + 2, 1, 3, hd); R(x + 5, H + 2, 1, 3, hd); break;
      case 6: R(x - 7, H - 5, 14, 1, h); R(x - 8, H - 4, 16, 7, h); R(x - 8, H + 3, 2, 5, h); R(x + 6, H + 3, 2, 5, hd); R(x - 4, H - 4, 4, 1, hl); break;
      case 7: cap(); R(x - 6, H + 3, 1, 2, h); R(x + 5, H + 1, 3, 3, h); R(x + 6, H + 4, 2, 7, hd); R(x + 5, H + 3, 1, 1, '#e74c3c'); break;
      case 8: cap(); R(x - 8, H + 4, 2, 9, h); R(x + 6, H + 4, 2, 9, hd); R(x - 8, H + 9, 2, 1, '#e74c3c'); R(x + 6, H + 9, 2, 1, '#e74c3c'); break;
      case 9: cap(); for (const k of [-7, -5, 4, 6]) { R(x + k, H + 1, 1, 11, k < 0 ? h : hd); R(x + k, H + 11, 1, 1, hl); } break;
      case 10: R(x - 7, H - 2, 14, 4, h); R(x - 7, H + 2, 2, 4, h); R(x + 5, H + 2, 2, 4, hd); for (let k = -6; k < 6; k += 3) R(x + k, H - 2, 1, 1, hl); R(x - 7, H + 6, 1, 2, h); R(x + 6, H + 6, 1, 2, hd); break;
      case 11: cap(); R(x - 6, H + 3, 12, 2, h); R(x - 7, H + 1, 2, 9, h); R(x + 5, H + 1, 2, 9, hd); break;
      case 12: cap(); R(x - 7, H - 4, 4, 4, h); R(x + 3, H - 4, 4, 4, hd); R(x - 6, H - 4, 2, 1, hl); R(x + 4, H - 4, 2, 1, hl); break;
      case 13: R(x - 6, H - 1, 12, 3, h); R(x - 4, H - 1, 8, 1, hl); R(x - 6, H + 2, 1, 2, h); R(x + 5, H + 2, 1, 2, hd); break;
      case 14: R(x - 6, H, 12, 2, h); for (const k of [-5, -2, 1, 4]) R(x + k, H - 2 - (k % 2 ? 1 : 0), 1, 2 + (k % 2 ? 1 : 0), h); break;
      case 15: cap(); R(x - 6, H + 3, 7, 4, h); R(x - 5, H + 7, 4, 1, h); R(x + 5, H + 1, 2, 8, hd); break;
      case 16: R(x - 5, H - 2, 10, 4, h); R(x - 3, H - 2, 6, 1, hl); R(x - 6, H + 2, 1, 4, shade(h, 0.45)); R(x + 5, H + 2, 1, 4, shade(h, 0.45)); break;
      default: cap(); R(x - 6, H + 3, 1, 2, h); R(x + 5, H + 3, 1, 2, hd); R(x - 5, H + 3, 3, 1, h);
    }
  }
  // Брови: 1 обычные, 2 сердитые
  function drawBrows(x, H, L) {
    const c = shade(L.hair, -0.15);
    if (L.brows === 1) { R(x - 5, H + 4, 3, 1, c); R(x + 2, H + 4, 3, 1, c); }
    else if (L.brows === 2) { R(x - 5, H + 3, 2, 1, c); R(x - 3, H + 4, 1, 1, c); R(x + 3, H + 3, 2, 1, c); R(x + 2, H + 4, 1, 1, c); }
    else if (L.brows === 3) { R(x - 5, H + 3, 3, 1, c); R(x + 2, H + 3, 3, 1, c); }
    else if (L.brows === 4) { R(x - 5, H + 4, 2, 1, c); R(x - 3, H + 3, 1, 1, c); R(x + 3, H + 4, 2, 1, c); R(x + 2, H + 3, 1, 1, c); }
    else if (L.brows === 5) { R(x - 5, H + 3, 3, 2, c); R(x + 2, H + 3, 3, 2, c); }
    else if (L.brows === 6) R(x - 5, H + 4, 10, 1, c);
    else if (L.brows === 7) { R(x - 5, H + 4, 1, 1, c); R(x - 4, H + 3, 1, 1, c); R(x - 3, H + 4, 1, 1, c); R(x + 2, H + 4, 1, 1, c); R(x + 3, H + 3, 1, 1, c); R(x + 4, H + 4, 1, 1, c); }
    else if (L.brows === 8) { R(x - 5, H + 4, 3, 1, c); R(x + 2, H + 3, 3, 1, c); }
    else if (L.brows === 9) { R(x - 5, H + 4, 3, 1, c); R(x + 2, H + 4, 1, 1, c); R(x + 4, H + 4, 1, 1, c); R(x + 3, H + 3, 1, 5, '#c97b6a'); }
    else if (L.brows === 10) { R(x - 5, H + 4, 3, 1, '#e86fb0'); R(x + 2, H + 4, 3, 1, '#e86fb0'); }
    else if (L.brows === 11) { R(x - 4, H + 4, 1, 1, c); R(x + 3, H + 4, 1, 1, c); }
    else if (L.brows === 12) { R(x - 5, H + 4, 3, 1, '#e8e8e8'); R(x + 2, H + 4, 3, 1, '#e8e8e8'); }
  }
  // Глаза: 0 обычные (белок и зрачок), 1 большие, 2 точки, 3 весёлые, 4 сонные
  function drawEyes(x, H, L) {
    const W = '#ffffff', I = L.eyeColor || DARK, Id = shade(I, -0.35);
    switch (L.eyes) {
      case 1:
        R(x - 5, H + 4, 3, 3, I); R(x + 2, H + 4, 3, 3, I);
        R(x - 4, H + 5, 1, 1, DARK); R(x + 3, H + 5, 1, 1, DARK);
        R(x - 5, H + 4, 1, 1, W); R(x + 2, H + 4, 1, 1, W);
        break;
      case 2: R(x - 4, H + 5, 1, 2, Id); R(x + 3, H + 5, 1, 2, Id); break;
      case 3:
        R(x - 5, H + 6, 1, 1, Id); R(x - 4, H + 5, 1, 1, Id); R(x - 3, H + 6, 1, 1, Id);
        R(x + 2, H + 6, 1, 1, Id); R(x + 3, H + 5, 1, 1, Id); R(x + 4, H + 6, 1, 1, Id);
        break;
      case 4:
        R(x - 5, H + 5, 3, 1, shade(L.skin, -0.25)); R(x + 2, H + 5, 3, 1, shade(L.skin, -0.25));
        R(x - 5, H + 6, 3, 1, Id); R(x + 2, H + 6, 3, 1, Id);
        break;
      case 5: R(x - 5, H + 5, 3, 2, W); R(x - 4, H + 5, 2, 2, I); R(x - 3, H + 6, 1, 1, DARK); R(x + 2, H + 6, 3, 1, Id); break;
      case 6: R(x - 5, H + 5, 3, 2, W); R(x + 2, H + 5, 3, 2, W); R(x - 4, H + 6, 2, 1, I); R(x + 2, H + 6, 2, 1, I); R(x - 5, H + 5, 3, 1, Id); R(x + 2, H + 5, 3, 1, Id); break;
      case 7: for (const ex of [-5, 2]) { R(x + ex, H + 4, 1, 1, '#e74c3c'); R(x + ex + 2, H + 4, 1, 1, '#e74c3c'); R(x + ex, H + 5, 3, 1, '#e74c3c'); R(x + ex + 1, H + 6, 1, 1, '#e74c3c'); } break;
      case 8: for (const ex of [-4, 3]) { R(x + ex, H + 4, 1, 3, '#f2c14e'); R(x + ex - 1, H + 5, 3, 1, '#f2c14e'); } break;
      case 9: R(x - 5, H + 4, 3, 3, W); R(x + 2, H + 4, 3, 3, W); R(x - 4, H + 5, 1, 1, I); R(x + 3, H + 5, 1, 1, I); break;
      case 10: R(x - 5, H + 4, 3, 3, I); R(x + 2, H + 4, 3, 3, I); R(x - 5, H + 4, 1, 1, W); R(x + 2, H + 4, 1, 1, W); R(x - 3, H + 6, 1, 1, W); R(x + 4, H + 6, 1, 1, W); break;
      case 11: for (const ex of [-5, 2]) { R(x + ex, H + 4, 3, 3, Id); R(x + ex + 1, H + 5, 1, 1, L.skin); } break;
      case 12: R(x - 5, H + 5, 3, 1, Id); R(x + 2, H + 5, 3, 1, Id); break;
      case 13: R(x - 5, H + 5, 3, 2, W); R(x + 2, H + 5, 3, 2, W); R(x - 4, H + 5, 2, 2, I); R(x + 2, H + 5, 2, 2, I); R(x - 4, H + 7, 1, 2, '#79c0ff'); break;
      case 14: R(x - 5, H + 5, 3, 2, '#7ee7ff'); R(x + 2, H + 5, 3, 2, '#7ee7ff'); R(x - 5, H + 5, 3, 1, '#d6fbff'); R(x + 2, H + 5, 3, 1, '#d6fbff'); break;
      default:
        R(x - 5, H + 5, 3, 2, W); R(x + 2, H + 5, 3, 2, W);
        R(x - 4, H + 5, 2, 2, I); R(x + 2, H + 5, 2, 2, I);
        R(x - 3, H + 6, 1, 1, DARK); R(x + 2, H + 6, 1, 1, DARK);
    }
  }
  // Щёки: 1 румянец, 2 веснушки. Рот: 0 спокойный, 1 улыбка, 2 прямой, 3 открытый, 4 язык
  function drawFace(x, H, L, talkingNow) {
    const M = '#7a2e2e';
    if (L.cheeks === 1) {
      ctx.globalAlpha = 0.6;
      R(x - 6, H + 8, 2, 1, '#ff6b6b'); R(x + 4, H + 8, 2, 1, '#ff6b6b');
      ctx.globalAlpha = 1;
    } else if (L.cheeks === 2) {
      const c = '#b06a3b';
      R(x - 5, H + 8, 1, 1, c); R(x - 4, H + 9, 1, 1, c); R(x - 3, H + 8, 1, 1, c);
      R(x + 2, H + 8, 1, 1, c); R(x + 3, H + 9, 1, 1, c); R(x + 4, H + 8, 1, 1, c);
    } else if (L.cheeks === 3) { R(x - 4, H + 9, 1, 1, shade(L.skin, -0.25)); R(x + 3, H + 9, 1, 1, shade(L.skin, -0.25)); }
    else if (L.cheeks === 4) { R(x + 3, H + 6, 1, 4, '#c97b6a'); R(x + 2, H + 7, 3, 1, '#c97b6a'); R(x + 2, H + 9, 3, 1, '#c97b6a'); }
    else if (L.cheeks === 5) R(x + 3, H + 8, 1, 1, '#3a2a20');
    else if (L.cheeks === 6) { R(x + 1, H + 7, 4, 2, '#f4d0a8'); R(x + 2, H + 7, 2, 2, '#e0b88c'); R(x + 1, H + 7, 1, 1, '#f9e3c8'); }
    else if (L.cheeks === 7) { for (const ex of [-6, 3]) { R(x + ex, H + 7, 3, 1, '#e74c3c'); R(x + ex, H + 9, 3, 1, '#f4f1ea'); } }
    else if (L.cheeks === 8) { const c = '#e74c3c'; R(x + 2, H + 8, 1, 1, c); R(x + 4, H + 8, 1, 1, c); R(x + 2, H + 9, 3, 1, c); R(x + 3, H + 10, 1, 1, c); }
    else if (L.cheeks === 9) { R(x + 3, H + 7, 1, 3, '#f2c14e'); R(x + 2, H + 8, 3, 1, '#f2c14e'); }
    else if (L.cheeks === 10) { ctx.globalAlpha = 0.85; R(x - 6, H + 7, 2, 2, '#ff5c7a'); R(x + 4, H + 7, 2, 2, '#ff5c7a'); ctx.globalAlpha = 1; }
    else if (L.cheeks === 11) { for (const [dx, dy] of [[-5, 8], [-4, 10], [-6, 9], [3, 8], [4, 10], [5, 9]]) R(x + dx, H + dy, 1, 1, '#ffffff'); }
    else if (L.cheeks === 12) { ctx.globalAlpha = 0.55; for (let k = -5; k < 5; k += 2) { R(x + k, H + 10, 1, 1, shade(L.hair, -0.1)); R(x + k + 1, H + 11, 1, 1, shade(L.hair, -0.1)); } ctx.globalAlpha = 1; }
    // устал (контекст заполнен) — круги под глазами; совсем устал — зевает
    if (L.tired > 0.6) {
      R(x - 5, H + 7, 3, 1, shade(L.skin, -0.24));
      R(x + 2, H + 7, 3, 1, shade(L.skin, -0.24));
    }
    if (L.tired > 0.85 && !L.noBlink && (curT + L.phase * 10) % 9 < 1.3) return R(x - 2, H + 9, 4, 3, '#4a1414');
    if (talkingNow) return R(x - 2, H + 9, 4, 2, '#4a1414');
    switch (L.mouth) {
      case 1: R(x - 3, H + 8, 1, 1, M); R(x - 2, H + 9, 4, 1, M); R(x + 2, H + 8, 1, 1, M); break;
      case 2: R(x - 2, H + 9, 4, 1, M); break;
      case 3: R(x - 2, H + 9, 4, 1, '#ffffff'); R(x - 2, H + 10, 4, 1, '#4a1414'); R(x - 3, H + 9, 1, 2, M); R(x + 2, H + 9, 1, 2, M); break;
      case 4: R(x - 2, H + 9, 4, 1, M); R(x - 1, H + 10, 2, 1, '#ff6b9a'); break;
      case 5: R(x - 1, H + 9, 3, 1, M); R(x + 2, H + 8, 1, 1, M); break;
      case 6: R(x - 2, H + 9, 4, 1, M); R(x - 3, H + 10, 1, 1, M); R(x + 2, H + 10, 1, 1, M); break;
      case 7: R(x - 3, H + 9, 6, 1, '#ffffff'); R(x - 3, H + 10, 6, 1, M); R(x - 4, H + 8, 1, 1, M); R(x + 3, H + 8, 1, 1, M); break;
      case 8: R(x - 1, H + 9, 2, 2, '#4a1414'); break;
      case 9: R(x - 2, H + 9, 4, 1, M); R(x - 2, H + 10, 1, 1, '#ffffff'); R(x + 1, H + 10, 1, 1, '#ffffff'); break;
      case 10: R(x - 2, H + 9, 1, 1, M); R(x - 1, H + 10, 1, 1, M); R(x, H + 9, 1, 1, M); R(x + 1, H + 10, 1, 1, M); R(x + 2, H + 9, 1, 1, M); break;
      case 11: R(x - 2, H + 9, 4, 2, '#d6336c'); R(x - 1, H + 9, 2, 1, '#f06595'); break;
      case 12: for (let k = -3; k < 3; k++) R(x + k, H + 9 + ((k + 3) % 2), 1, 1, M); break;
      case 13: R(x - 1, H + 9, 2, 1, M); R(x, H + 8, 4, 4, '#ff9ad5'); R(x + 1, H + 8, 2, 1, '#ffd1ec'); break;
      case 14: R(x - 3, H + 9, 6, 1, '#ffffff'); for (const k of [-2, 0, 2]) R(x + k, H + 9, 1, 1, '#9aa3b8'); R(x - 3, H + 10, 6, 1, M); break;
      default: R(x - 1, H + 9, 2, 1, M);
    }
  }
  // Аксессуары: 1 очки, 2 тёмные очки, 3 наушники, 4 кепка, 5 шапка, 6 бантик, 7 борода, 8 корона, 9 колпак, 10 усы, 11 борода с усами
  function drawAcc(x, H, L) {
    const D = '#1d1d24', h = L.hair;
    switch (L.acc) {
      case 1:
        R(x - 6, H + 4, 5, 1, D); R(x + 1, H + 4, 5, 1, D); R(x - 6, H + 7, 5, 1, D); R(x + 1, H + 7, 5, 1, D);
        R(x - 6, H + 5, 1, 2, D); R(x - 2, H + 5, 1, 2, D); R(x + 1, H + 5, 1, 2, D); R(x + 5, H + 5, 1, 2, D);
        R(x - 1, H + 5, 2, 1, D);
        break;
      case 2:
        R(x - 6, H + 4, 5, 3, '#111'); R(x + 1, H + 4, 5, 3, '#111'); R(x - 1, H + 5, 2, 1, '#111');
        R(x - 5, H + 4, 1, 1, '#6a7080'); R(x + 2, H + 4, 1, 1, '#6a7080');
        break;
      case 3:
        R(x - 6, H - 2, 12, 1, '#2b2f45'); R(x - 7, H - 1, 1, 4, '#2b2f45'); R(x + 6, H - 1, 1, 4, '#2b2f45');
        R(x - 8, H + 3, 3, 5, '#e74c3c'); R(x + 6, H + 3, 3, 5, '#c0392b');
        break;
      case 4:
        R(x - 5, H - 3, 10, 1, '#e74c3c'); R(x - 6, H - 2, 12, 4, '#e74c3c'); R(x + 1, H + 2, 7, 1, '#a83226');
        R(x - 1, H - 1, 2, 2, '#f4f1ea');
        break;
      case 5:
        R(x - 5, H - 4, 10, 1, '#4f86c6'); R(x - 6, H - 3, 12, 5, '#4f86c6'); R(x - 6, H + 2, 12, 2, '#3a6fb0');
        R(x - 3, H - 2, 1, 4, '#3a6fb0'); R(x + 2, H - 2, 1, 4, '#3a6fb0'); R(x - 1, H - 6, 3, 2, '#f4f1ea');
        break;
      case 6: R(x + 2, H - 2, 3, 3, '#ff6b9a'); R(x + 6, H - 2, 3, 3, '#ff6b9a'); R(x + 5, H - 1, 1, 1, '#d94a7a'); break;
      case 7:
        R(x - 6, H + 6, 1, 5, h); R(x + 5, H + 6, 1, 5, shade(h, -0.2)); R(x - 3, H + 8, 6, 1, h);
        R(x - 6, H + 10, 12, 2, h); R(x - 4, H + 12, 8, 1, h);
        break;
      case 8:
        R(x - 5, H - 3, 10, 3, '#f2c14e'); R(x - 5, H - 5, 1, 2, '#f2c14e'); R(x - 1, H - 6, 2, 3, '#f2c14e'); R(x + 4, H - 5, 1, 2, '#f2c14e');
        R(x - 3, H - 2, 1, 1, '#e74c3c'); R(x, H - 2, 1, 1, '#4f86c6'); R(x + 2, H - 2, 1, 1, '#7ee787');
        break;
      case 9:
        R(x - 4, H - 2, 8, 2, '#9b5de5'); R(x - 3, H - 4, 6, 2, '#9b5de5'); R(x - 2, H - 6, 4, 2, '#9b5de5'); R(x - 1, H - 8, 2, 2, '#9b5de5');
        R(x - 1, H - 10, 2, 2, '#f2c14e'); R(x - 3, H - 3, 1, 1, '#f2c14e'); R(x + 1, H - 5, 1, 1, '#7ee787'); R(x + 2, H - 1, 1, 1, '#f2c14e');
        break;
      case 12: R(x - 6, H - 1, 12, 3, '#e74c3c'); for (const k of [-4, 0, 3]) R(x + k, H, 1, 1, '#f4f1ea'); R(x + 6, H + 1, 2, 2, '#c0392b'); break;
      case 13: R(x - 4, H - 8, 8, 7, '#14161f'); R(x - 7, H - 1, 14, 1, '#14161f'); R(x - 4, H - 3, 8, 1, '#c0392b'); R(x - 3, H - 8, 2, 1, '#3a3f56'); break;
      case 14: R(x - 8, H - 1, 16, 1, '#8c5f34'); R(x - 4, H - 5, 8, 4, '#a0703f'); R(x - 1, H - 5, 2, 1, '#8c5f34'); R(x - 4, H - 2, 8, 1, '#5e3d22'); break;
      case 15: R(x - 5, H + 8, 10, 3, '#cfe8f5'); R(x - 5, H + 9, 10, 1, '#b8d8ea'); R(x - 7, H + 6, 2, 1, '#e8f6ff'); R(x + 5, H + 6, 2, 1, '#e8f6ff'); break;
      case 16: R(x - 6, H + 3, 12, 1, '#14161f'); R(x - 5, H + 4, 4, 3, '#14161f'); break;
      case 17: ctx.globalAlpha = 0.4; R(x - 5, H - 6, 10, 3, '#fff3b0'); ctx.globalAlpha = 1; R(x - 4, H - 5, 8, 1, '#ffd166'); R(x - 5, H - 4, 1, 1, '#ffd166'); R(x + 4, H - 4, 1, 1, '#ffd166'); break;
      case 18: R(x - 5, H - 2, 2, 2, '#c0392b'); R(x - 6, H - 4, 1, 2, '#c0392b'); R(x + 3, H - 2, 2, 2, '#c0392b'); R(x + 5, H - 4, 1, 2, '#c0392b'); break;
      case 19: R(x - 6, H, 12, 1, '#2b2f45'); R(x - 6, H - 3, 3, 3, '#2b2f45'); R(x + 3, H - 3, 3, 3, '#2b2f45'); R(x - 5, H - 2, 1, 1, '#f28ab0'); R(x + 4, H - 2, 1, 1, '#f28ab0'); break;
      case 20: R(x - 7, H + 8, 1, 2, '#f2c14e'); R(x + 6, H + 8, 1, 2, '#f2c14e'); R(x - 7, H + 10, 1, 1, '#d4a017'); R(x + 6, H + 10, 1, 1, '#d4a017'); break;
      case 21: R(x - 6, H + 1, 12, 1, '#2b2f45'); R(x - 6, H + 3, 12, 5, '#2b2f45'); R(x - 5, H + 4, 10, 3, '#79c0ff'); R(x - 4, H + 4, 3, 1, '#cfe8ff'); break;
      case 22: // чёрные наушники: дуга, большие амбушюры, блик
        R(x - 6, H - 2, 12, 1, '#18181e'); R(x - 7, H - 1, 1, 4, '#18181e'); R(x + 6, H - 1, 1, 4, '#18181e');
        R(x - 8, H + 3, 3, 5, '#26262e'); R(x + 6, H + 3, 3, 5, '#1c1c23');
        R(x - 8, H + 4, 1, 2, '#4a4a58'); R(x + 8, H + 4, 1, 2, '#3a3a46');
        break;
      case 10: R(x - 4, H + 8, 8, 1, h); R(x - 5, H + 9, 2, 1, h); R(x + 3, H + 9, 2, 1, h); break;
      case 11: {
        // борода с усами: борода по краю лица и на подбородке, усы над ртом, рот виден между ними
        const hs = shade(h, -0.2);
        R(x - 6, H + 5, 1, 6, h); R(x + 5, H + 5, 1, 6, hs);
        R(x - 5, H + 8, 1, 3, h); R(x + 4, H + 8, 1, 3, hs);
        R(x - 4, H + 8, 8, 1, h); R(x - 5, H + 9, 1, 1, h); R(x + 4, H + 9, 1, 1, h);
        R(x - 6, H + 10, 12, 2, h); R(x - 3, H + 10, 6, 1, h);
        R(x - 4, H + 12, 8, 1, h); R(x - 2, H + 13, 4, 1, hs);
        R(x - 1, H + 10, 2, 1, '#7a2e2e');
        break;
      }
    }
  }

  function restPose(a) {
    return a.asleep || now() - a.since > 10 * 60 * 1000 ? 'sleep' : 'phone';
  }

  // ---------- подписи на полу: отделы и столы. Лежат под персонажами и котом ----------
  let floorHits = [];
  function drawFloorLabels(st) {
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    floorHits = [];
    for (const g of lay.depts)
      if (g.name) {
        const sr = pill((g.x + g.w / 2) * S, (g.y + 1) * S, [cut(g.name, g.w * S - 14)], { bg: g.color, fg: '#14161f', bold: true });
        floorHits.push({ id: '__dept:' + g.name, ...sr });
        // пустой (созданный вручную) отдел: подсказка и клик — нанять сюда
        if (!g.seats.length) {
          floorHits.push({ id: '__hireto:' + g.name, x: g.x, y: g.y + 10, w: g.w, h: g.h - 10 });
          pill((g.x + g.w / 2) * S, (g.y + g.h / 2) * S, ['Пока пусто', '＋ клик — нанять сюда'], { bg: 'rgba(20,22,35,.6)', fg: '#c3c8d6' });
        }
      }
    for (const s of st) {
      const { a, place } = s;
      const home = lay.desks[s.i];
      const away = place.kind !== 'desk';
      const room = Math.max(CW - 10, (home.slot || CW) - 6);
      const r = pill((home.x + 22) * S, (home.y + 45) * S, nameLines(a, room * S - 26), {
        bg: hover === a.id ? 'rgba(20,22,35,.95)' : away ? 'rgba(20,22,35,.5)' : 'rgba(20,22,35,.72)',
        fg: a.status === 'idle' || away ? '#c3c8d6' : '#fff',
        dot: a.unread && a.status === 'idle' ? '#ff8c42' : COL[a.status],
      });
      floorHits.push({ id: a.id, ...r });
    }
    ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0);
  }

  // кот с глубиной: всё, что стоит перед ним (столы, сидящие и идущие), перерисовываем поверх в рамке кота
  function drawCatLayer(st, t, standers) {
    drawCat(t);
    const cb = { x: cat.x - 9, y: cat.y - 15, w: 18, h: 17 };
    const hit = (b) => b.x < cb.x + cb.w && b.x + b.w > cb.x && b.y < cb.y + cb.h && b.y + b.h > cb.y;
    const occ = [];
    const onDesk = !cat.walking && cat.target && cat.target.desk;
    for (const s of st) {
      const d = lay.desks[s.i];
      const seated = s.arrived && s.place.kind === 'desk';
      if (seated && cat.y < d.y + 20 && hit({ x: d.x + 12, y: d.y + 4, w: 20, h: 32 }))
        occ.push({ z: d.y + 20, f: () => drawChar(s.act.x, s.act.y, s.act.look, s.a.status === 'waiting' ? 'wave' : s.a.status === 'idle' ? 'stand' : 'type', t) });
      if (onDesk !== d && cat.y < d.y + 29 && hit({ x: d.x, y: d.y + 10, w: 46, h: 34 })) occ.push({ z: d.y + 29, f: () => drawDesk(d, s.a, seated, s.act.look) });
    }
    for (const d of lay.emptyDesks || [])
      if (cat.y < d.y + 29 && hit({ x: d.x, y: d.y + 10, w: 46, h: 34 })) occ.push({ z: d.y + 29, f: () => drawDesk(d, { status: 'idle' }, false, { decor: 0, desk: (d.owner && people[d.owner] && Number.isInteger(people[d.owner].desk) && people[d.owner].desk) || 0 }) });
    for (const [s, pose] of standers)
      if (s.act.y > cat.y && hit({ x: s.act.x - 8, y: s.act.y - 30, w: 16, h: 31 })) occ.push({ z: s.act.y, f: () => drawChar(s.act.x, s.act.y, s.act.look, pose, t) });
    if (!occ.length) return;
    occ.sort((p, q) => p.z - q.z);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cb.x, cb.y, cb.w, cb.h);
    ctx.clip();
    for (const o of occ) o.f();
    ctx.restore();
  }

  // ---------- кот Пиксель ----------
  // ---------- повторяющиеся задачи агента (cron) ----------
  // поле cron: *, */n, a-b, списки через запятую
  function cronField(f, lo, hi) {
    const set = new Set();
    for (const part of String(f).split(',')) {
      let m;
      if (part === '*') for (let v = lo; v <= hi; v++) set.add(v);
      else if ((m = /^\*\/(\d+)$/.exec(part))) for (let v = lo; v <= hi; v += +m[1]) set.add(v);
      else if ((m = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(part))) for (let v = +m[1]; v <= +m[2]; v += +(m[3] || 1)) set.add(v);
      else if (/^\d+$/.test(part)) set.add(+part);
    }
    return set;
  }
  function cronNext(expr, from) {
    const f = String(expr || '').trim().split(/\s+/);
    if (f.length !== 5) return 0;
    const [mi, ho, dm, mo, dw] = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4], 0, 6)];
    const d = new Date(from);
    d.setSeconds(0, 0);
    for (let k = 0; k < 8 * 24 * 60; k++) {
      d.setMinutes(d.getMinutes() + 1);
      if (mi.has(d.getMinutes()) && ho.has(d.getHours()) && dm.has(d.getDate()) && mo.has(d.getMonth() + 1) && dw.has(d.getDay())) return d.getTime();
    }
    return 0;
  }
  const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const pad2 = (n) => String(n).padStart(2, '0');
  // расписание словами: «каждые 10 мин», «каждый час в :07 и :37», «каждый день в 09:13»
  function cronHuman(expr, fallback) {
    const f = String(expr || '').trim().split(/\s+/);
    if (f.length !== 5) return fallback || expr;
    const [m, h, dm, mo, dw] = f;
    const anyDay = dm === '*' && mo === '*';
    let mm;
    if ((mm = /^\*\/(\d+)$/.exec(m)) && h === '*' && anyDay && dw === '*') return 'каждые ' + mm[1] + ' мин';
    if (/^[\d,]+$/.test(m) && h === '*' && anyDay && dw === '*') return 'каждый час в ' + m.split(',').map((x) => ':' + pad2(x)).join(' и ');
    if ((mm = /^\*\/(\d+)$/.exec(h)) && /^\d+$/.test(m) && anyDay && dw === '*') return 'каждые ' + mm[1] + ' ч в :' + pad2(m);
    if (/^\d+$/.test(m) && /^[\d,]+$/.test(h) && anyDay) {
      const at = h.split(',').map((x) => pad2(x) + ':' + pad2(m)).join(', ');
      if (dw === '*') return 'каждый день в ' + at;
      if (dw === '1-5') return 'по будням в ' + at;
      if (/^[\d,]+$/.test(dw)) return 'по ' + dw.split(',').map((x) => DOW[+x % 7]).join(', ') + ' в ' + at;
    }
    return fallback || expr;
  }
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
  function cronLines(a) {
    const c = a.crons;
    if (!c) return [];
    const out = c.jobs.map((j) => {
      const next = j.recurring ? cronNext(j.cron, now()) : 0;
      return { icon: '🔁', when: cronHuman(j.cron, j.human), next, last: j.lastRun, runs: j.runs, text: j.prompt };
    });
    if (c.wake) out.push({ icon: '⏰', when: 'проснётся в ' + hhmm(c.wake.until), next: c.wake.until, text: c.wake.reason || c.wake.prompt });
    return out;
  }

  // ---------- приколы ----------
  // ускорение времени: 10 кликов по часам — 10 секунд офис живёт по часу в секунду
  let warp = null;
  function officeNowMs() {
    if (!warp) return now();
    const p = performance.now();
    if (p > warp.until) return (warp = null), now();
    return now() + (p - warp.from) * 3600;
  }
  let clockClicks = [];
  function clockClick() {
    const p = performance.now();
    clockClicks = clockClicks.filter((x) => p - x < 4000);
    clockClicks.push(p);
    if (clockClicks.length >= 10) (clockClicks = []), (warp = { from: p, until: p + 10000 }), toast('⏩ Время полетело!');
  }
  // код Konami — котопад
  const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
  let kIdx = 0, catRain = 0;
  const rainCats = [];
  document.addEventListener('keydown', (ev) => {
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    kIdx = k === KONAMI[kIdx] ? kIdx + 1 : k === KONAMI[0] ? 1 : 0;
    if (kIdx === KONAMI.length) (kIdx = 0), (catRain = performance.now() + 7000), toast('🐱 Котопад!'), soundOn && SFX.meow();
  });
  let danceUntil = 0; // танец после выкатки
  // 🎉 праздник: свободные танцуют на ковре лаунжа, у всех колпачки, на стойках торт и пицца; работа не прерывается
  const partyOn = () => !!(office.party && office.party.until > Date.now());
  let partyHats = false;
  function toggleParty() {
    const on = partyOn();
    setOffice({ ...office, party: on ? null : { until: Date.now() + 15 * 60e3 } });
    if (!on) {
      toast('🎉 Праздник! 15 минут — свободные идут отмечать');
      if (soundOn) (SFX.done(), setTimeout(() => SFX.done(), 350));
      fireworks.push(performance.now(), performance.now() + 400);
    } else toast('Праздник закончился — все по местам');
  }
  // фуршет: вместо кресел — высокие столики с едой, вокруг каждого до трёх человек (слева, справа, спереди)
  let partyN = 1;
  function partyTables() {
    const g = lay.rug, nt = Math.max(1, Math.ceil(partyN / 3)), W = g.w - 64, Hh = Math.max(20, g.h - 96);
    const cols = Math.max(1, Math.min(Math.floor(W / 44) + 1, Math.ceil(Math.sqrt(nt * (W / Hh)))));
    const rows = Math.max(1, Math.ceil(nt / cols));
    const out = [];
    for (let i = 0; i < nt; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      const shift = r % 2 && cols > 1 ? W / (cols - 1) / 2 : 0;
      out.push({ x: Math.round(g.x + 32 + (cols > 1 ? Math.min(W, (c * W) / (cols - 1) + shift) : W / 2)), y: Math.round(g.y + 72 + r * (rows > 1 ? Math.min(64, Hh / (rows - 1)) : 0)), i }); // ряды столиков от стойки вниз, не реже чем через 64
    }
    return out;
  }
  const partyPos = (k) => {
    const tb = partyTables(), t0 = tb[Math.floor(k / 3) % tb.length], slot = k % 3;
    // слева и справа от столика, третий — за ним (стол его не загораживает, а он — стол)
    return slot === 0 ? { x: t0.x - 14, y: t0.y + 1, slot } : slot === 1 ? { x: t0.x + 14, y: t0.y + 1, slot } : { x: t0.x, y: t0.y - 8, slot };
  };
  // высокий фуршетный столик: столешница, ножка, основание; на столе — напитки, пицца, тарелки (у каждого стола свой набор)
  function drawPartyTable(tb) {
    const x = tb.x, y = tb.y, i = tb.i;
    R(x - 5, y, 11, 1, '#3a3f55'); R(x - 1, y - 11, 3, 11, '#6b7386'); R(x, y - 11, 1, 11, '#8a93a6');
    R(x - 11, y - 14, 22, 3, '#f4f1ea'); R(x - 11, y - 14, 22, 1, '#ffffff'); R(x - 11, y - 12, 22, 1, '#d6d3cc'); R(x - 11, y - 11, 22, 1, '#00000040');
    const items = [
      () => (R(x - 7, y - 17, 2, 3, '#ff8fa3'), R(x - 7, y - 17, 2, 1, '#ffffffaa')), // стакан морса
      () => (R(x - 3, y - 16, 6, 2, '#f2c14e'), R(x - 2, y - 17, 4, 1, '#f2c14e'), R(x - 1, y - 16, 1, 1, '#c0392b'), R(x + 1, y - 16, 1, 1, '#c0392b')), // кусок пиццы
      () => (R(x + 4, y - 15, 5, 1, '#ffffff'), R(x + 5, y - 16, 3, 1, '#ffd166')), // тарелка с кексом
      () => (R(x + 6, y - 20, 2, 6, '#2a9d8f'), R(x + 6, y - 21, 2, 1, '#f4f1ea')), // бутылка лимонада
      () => (R(x - 4, y - 17, 2, 3, '#79c0ff'), R(x - 4, y - 17, 2, 1, '#ffffffaa')), // стакан воды
      () => (R(x + 1, y - 17, 3, 3, '#6b4426'), R(x + 1, y - 17, 3, 1, '#c9a227')), // кофе
    ];
    for (let k = 0; k < 4; k++) items[(i + k * 2 + (k > 1 ? 1 : 0)) % items.length]();
  }
  function drawPartyHat(x, H, L) {
    const cols = ['#ff5d8f', '#ffd166', '#5ad67d', '#79c0ff', '#d2a8ff'], c = cols[Math.floor((L.phase || 0) * 50) % cols.length];
    R(x - 3, H - 2, 7, 2, c); R(x - 2, H - 4, 5, 2, c); R(x - 1, H - 6, 3, 2, c); R(x, H - 7, 1, 1, c);
    R(x - 2, H - 3, 5, 1, '#ffffff99'); R(x - 1, H - 6, 1, 1, '#ffffff99');
    R(x - 1, H - 9, 2, 2, '#ffffff');
  }
  function drawPartyDecor(t) {
    const g = lay.rug;
    if (!g) return;
    // торт и пицца на стойках
    const parts = counterParts();
    if (parts[0]) {
      const [x0, w0] = parts[0], cx = x0 + Math.min(w0 - 20, 34), ty = g.y + 17; // стоит на столешнице (её верх — g.y+16)
      R(cx, ty - 7, 14, 7, '#f4f1ea'); R(cx, ty - 7, 14, 2, '#ff8fa3'); R(cx + 1, ty - 4, 12, 1, '#c97b5a'); R(cx - 1, ty, 16, 1, '#d6d3cc');
      for (const k of [3, 7, 11]) (R(cx + k, ty - 11, 1, 4, '#79c0ff'), R(cx + k, ty - 12 - (Math.floor(t * 6 + k) % 2), 1, 1, '#ffd166'));
    }
    if (parts[1]) {
      const [x1] = parts[1], px = x1 + 10, ty = g.y + 17;
      R(px, ty - 3, 18, 3, '#d9b38c'); R(px + 1, ty - 4, 16, 1, '#e8c9a0'); R(px + 3, ty - 5, 12, 2, '#f2c14e');
      for (const k of [4, 7, 10, 13]) R(px + k, ty - 5, 1, 1, '#c0392b');
      R(px + 22, ty - 4, 6, 4, '#ff8fa3'); R(px + 23, ty - 6, 4, 2, '#f4f1ea'); // кексик
    }
    // шарики по углам ковра
    const balloon = (bx, by, c, ph) => {
      const dy = Math.round(Math.sin(t * 1.6 + ph) * 1.5);
      R(bx - 3, by - 14 + dy, 6, 7, c); R(bx - 2, by - 15 + dy, 4, 1, c); R(bx - 2, by - 13 + dy, 1, 2, '#ffffff88');
      R(bx, by - 7 + dy, 1, 7 - dy, '#ffffffaa');
    };
    balloon(g.x + 10, g.y + g.h - 4, '#ff5d8f', 0); balloon(g.x + 16, g.y + g.h - 2, '#ffd166', 1); balloon(g.x + g.w - 12, g.y + g.h - 4, '#79c0ff', 2); balloon(g.x + g.w - 18, g.y + g.h - 2, '#5ad67d', 3);
    // конфетти сверху
    const cc = ['#ff5d8f', '#ffd166', '#5ad67d', '#79c0ff', '#d2a8ff', '#ffffff'];
    for (let k = 0; k < 40; k++) {
      const x = g.x + ((k * 37 + Math.floor(t * 9) * (k % 3 ? 1 : -1)) % g.w + g.w) % g.w;
      const y = g.y + 16 + ((t * (18 + (k % 7) * 4) + k * 23) % (g.h - 18));
      R(x, y, k % 4 ? 1 : 2, 1, cc[k % cc.length]);
    }
  }
  const seenDeploys = new Set(), fireworks = [];
  const planes = [], seenMeets = new Map(); // бумажные самолётики между столами
  let roomba = null, knock = null;
  // пятничная пицца: пятница после 17:00 (или ?season=pizza)
  const pizzaTime = () => {
    if (new URLSearchParams(location.search).get('season') === 'pizza') return true;
    const d = new Date(officeNowMs());
    return d.getDay() === 5 && d.getHours() >= 17;
  };
  // кофемашина «на ремонте», когда кончился пятичасовой лимит
  const coffeeBroken = () => !!limits && sessionLeft() <= 0.03;
  // сотрудник дня из газеты — находим, кто это сейчас (газета могла запомнить старое имя вкладки)
  function starAgent() {
    const n = String((paper && paper.star && paper.star.agent) || '').toLowerCase().trim();
    if (!n) return null;
    const names = (a) => [a.name, nick(a), a.peer, ...(a.formerNames || [])].filter(Boolean).map((x) => x.toLowerCase());
    return agents.find((a) => names(a).includes(n)) || agents.find((a) => names(a).some((x) => x.length > 3 && n.includes(x))) || null;
  }
  // цитата дня — из сегодняшних разговоров на кухне, своя на каждый час
  function quoteOfDay() {
    const lines = [];
    for (const tk of talksData.talks || []) for (const l of tk.lines) lines.push({ text: l.text, who: (tk.who.find((w) => w.id === l.who) || {}).name || '' });
    if (!lines.length) return null;
    return lines[(new Date().getHours() * 7 + lines.length) % lines.length];
  }

  // ---------- уют: стаж агента, полив цветка, праздники, кошачья миска (всё — в браузере зрителя) ----------
  const lsJSON = (k) => {
    try {
      return JSON.parse(lsGet(k) || '{}') || {};
    } catch {
      return {};
    }
  };
  const firstSeen = lsJSON('agentOffice.firstSeen'), watered = lsJSON('agentOffice.water');
  // при первом запуске уюта уже работающие сотрудники считаются «старожилами» — цветок у них уже подрос
  const cozyFirstRun = !Object.keys(firstSeen).length;
  function ageDays(id) {
    if (!id) return 1;
    if (!firstSeen[id]) {
      firstSeen[id] = cozyFirstRun ? Date.now() - 2 * 86400000 : Date.now();
      if (!watered[id]) (watered[id] = Date.now()), lsSet('agentOffice.water', JSON.stringify(watered));
      lsSet('agentOffice.firstSeen', JSON.stringify(firstSeen));
    }
    return Math.floor((Date.now() - firstSeen[id]) / 86400000);
  }
  // сколько дней цветок без воды
  const thirst = (id) => (Date.now() - (watered[id] || firstSeen[id] || Date.now())) / 86400000;
  const waterFx = new Map(); // id -> до какого момента капает лейка
  function waterPlant(id) {
    watered[id] = Date.now();
    lsSet('agentOffice.water', JSON.stringify(watered));
    waterFx.set(id, performance.now() + 1600);
    if (soundOn) SFX.coffee();
  }
  // сезон: ?season=newyear|halloween|valentine — посмотреть заранее
  function season() {
    const q = new URLSearchParams(location.search).get('season');
    if (q) return q;
    const d = new Date(), m = d.getMonth() + 1, day = d.getDate();
    if ((m === 12 && day >= 15) || (m === 1 && day <= 10)) return 'newyear';
    if (m === 10 && day >= 20) return 'halloween';
    if (m === 2 && day === 14) return 'valentine';
    return '';
  }
  // месяцы в офисе: в «круглый» день — торт и шарики
  const anniversary = (id) => {
    const n = ageDays(id);
    return n > 0 && n % 30 === 0 ? n / 30 : 0;
  };
  // эмблема отдела на передней панели стола
  function deptEmblem(dept) {
    const n = String(dept || '').toLowerCase();
    if (/игр/.test(n)) return 'house';
    if (/фото/.test(n)) return 'camera';
    if (/tracker|трекер/.test(n)) return 'notebook';
    if (/фото|photo/.test(n)) return 'photo';
    if (/ии|ai|ии /.test(n)) return 'robot';
    if (!n) return '';
    return ['star', 'leaf', 'heart', 'bolt'][hash(n) % 4];
  }
  function drawEmblem(kind, x, y) {
    if (kind === 'house') (R(x, y + 2, 5, 3, '#a0703f'), R(x + 1, y, 3, 1, '#c0392b'), R(x, y + 1, 5, 1, '#c0392b'), R(x + 2, y + 3, 1, 2, '#3a2a20'));
    else if (kind === 'camera') (R(x, y + 1, 6, 4, '#2b2f45'), R(x + 2, y + 2, 2, 2, '#79c0ff'), R(x + 4, y, 2, 1, '#2b2f45'));
    else if (kind === 'notebook') (R(x, y, 5, 5, '#4f86c6'), R(x + 1, y + 1, 3, 1, '#f4f1ea'), R(x, y, 1, 5, '#2f5fa8'));
    else if (kind === 'photo') (R(x, y, 5, 5, '#f4f1ea'), R(x + 1, y + 1, 3, 3, '#7fb3d5'), R(x + 1, y + 3, 3, 1, '#3e8e41'));
    else if (kind === 'robot') (R(x + 1, y + 1, 4, 4, '#9aa3b8'), R(x + 2, y + 2, 1, 1, '#7ee7ff'), R(x + 3, y + 2, 1, 1, '#7ee7ff'), R(x + 3, y, 1, 1, '#e74c3c'));
    else if (kind === 'star') (R(x + 2, y, 1, 5, '#f2c14e'), R(x, y + 2, 5, 1, '#f2c14e'), R(x + 1, y + 1, 3, 3, '#f2c14e'));
    else if (kind === 'leaf') (R(x + 1, y, 3, 4, '#4caf50'), R(x + 2, y + 1, 1, 4, '#2f6b4f'));
    else if (kind === 'heart') (R(x, y, 2, 2, '#ff6b9a'), R(x + 3, y, 2, 2, '#ff6b9a'), R(x, y + 1, 5, 2, '#ff6b9a'), R(x + 1, y + 3, 3, 1, '#ff6b9a'), R(x + 2, y + 4, 1, 1, '#ff6b9a'));
    else if (kind === 'bolt') (R(x + 2, y, 2, 2, '#ffd166'), R(x + 1, y + 2, 3, 1, '#ffd166'), R(x + 1, y + 3, 2, 2, '#ffd166'));
  }
  // миска кота у лежанки: еда кончается за полтора дня, насыпать — клик
  const catFood = () => {
    const at = Number(lsGet('agentOffice.catFood')) || Date.now() - 86400000;
    return Math.max(0, 1 - (Date.now() - at) / (1.5 * 86400000));
  };
  const catBowl = () => {
    const b = catBed();
    return { x: b.x - 15, y: b.y };
  };
  function feedCat() {
    lsSet('agentOffice.catFood', String(Date.now()));
    const bw = catBowl();
    Object.assign(cat, { tx: bw.x + 5, ty: bw.y - 1, target: { x: bw.x + 5, y: bw.y - 1, mode: 'eat' }, until: curT + 9, zoom: true });
    if (soundOn) SFX.meow();
  }
  let weatherNow = null; // { kind: 'rain'|'snow'|'cloud'|'storm'|'fog'|'clear', temp }

  // лежанка — нижний левый угол кабинета директора (под столом там свободно)
  function catBed() {
    const c = lay.cabinet, d = c.desk;
    // справа от стола, если там есть место; иначе слева; иначе в нижнем углу
    const right = c.x + c.w - 2 - (d.x + 41), left = d.x + 3 - (c.x + 2);
    if (right >= 20) return { x: Math.round(d.x + 41 + right / 2), y: d.y + 42 };
    if (left >= 20) return { x: Math.round(c.x + 2 + left / 2), y: d.y + 42 };
    return { x: c.x + 12, y: c.y + c.h - 4 };
  }
  function catSpots(st) {
    const spots = [];
    // любимое место: на лежанке спит чаще всего
    if (lay.cabinet && has('cat')) spots.push({ x: catBed().x, y: catBed().y - 2, mode: 'sleep', w: 10 });
    for (const k of [0, 1]) {
      const sp = funSpot('rest', k);
      if (sp && !st.some((s) => s.place.kind === 'rest' && s.place.bean === k)) spots.push({ x: sp.x, y: sp.y - 12, mode: 'sleep', w: 3 });
    }
    for (const s of st) if (s.place.kind === 'desk' && s.arrived && s.a.status === 'busy') {
      spots.push({ x: lay.desks[s.i].x + 12, y: lay.desks[s.i].y + 30, mode: 'sit', w: 2, desk: lay.desks[s.i] });
      // спит прямо на клавиатуре у работающего
      spots.push({ x: lay.desks[s.i].x + 22, y: lay.desks[s.i].y + 30, mode: 'sleep', w: 1, desk: lay.desks[s.i] });
    }
    // ночью — покататься на пылесосе
    if (roomba) spots.push({ x: roomba.x, y: roomba.y - 3, mode: 'ride', w: 3 });
    // пустая миска — ходит и ждёт у неё
    if (lay.cabinet && has('cat') && catFood() < 0.15) spots.push({ x: catBowl().x + 5, y: catBowl().y - 1, mode: 'beg', w: 6 });
    spots.push({ x: lay.rug.x + 20, y: lay.rug.y + 40, mode: 'sit', w: 2 });
    if (lay.smoke) spots.push({ x: lay.smoke.x + 15, y: lay.smoke.y + lay.smoke.h - 12, mode: 'sleep', w: 1 });
    if (lay.meet.table) spots.push({ x: lay.meet.table.x + 16, y: lay.meet.table.y + 1, mode: 'sleep', w: 1 });
    spots.push({ x: lay.cabinet.x + lay.cabinet.w / 2 + 14, y: lay.cabinet.y + lay.cabinet.h - 5, mode: 'sit', w: 1 });
    for (const g of lay.depts) spots.push({ x: g.x + g.w / 2, y: g.y + g.h - 4, mode: 'sit', w: 1 });
    return spots;
  }
  function updateCat(st, t, dt) {
    // едет на пылесосе — держимся за него; пылесоса нет (день) — слезаем
    if (cat.target && cat.target.mode === 'ride') {
      if (roomba) (cat.tx = roomba.x), (cat.ty = roomba.y - 3);
      else cat.until = 0;
    }
    // сидит на столе — иногда скидывает кружку
    if (!cat.walking && cat.target && cat.target.desk && cat.mode === 'sit' && !knock && Math.random() < dt * 0.04)
      knock = { x: cat.target.desk.x + 30, y: cat.target.desk.y + 27, vy: -20, floor: cat.target.desk.y + 47, t0: t, desk: cat.target.desk };
    if (cat.x == null) {
      const s0 = catSpots(st)[0];
      Object.assign(cat, { x: s0.x, y: s0.y, tx: s0.x, ty: s0.y, target: s0, until: t + 8 });
    }
    if (t > cat.until && t > cat.pet) {
      const spots = catSpots(st);
      let sum = 0;
      for (const p of spots) sum += p.w;
      let r = Math.random() * sum, pick = spots[0];
      for (const p of spots) if ((r -= p.w) <= 0) { pick = p; break; }
      // иногда — «тыгыдык»: несётся бегом
      Object.assign(cat, { tx: pick.x, ty: pick.y, target: pick, until: t + 12 + Math.random() * 16, zoom: Math.random() < 0.12 });
    }
    const dx = cat.tx - cat.x, dy = cat.ty - cat.y, d = Math.hypot(dx, dy), step = (cat.zoom ? 95 : 30) * dt;
    cat.walking = d > step;
    if (cat.walking) {
      cat.x += (dx / d) * step;
      cat.y += (dy / d) * step;
      if (Math.abs(dx) > 0.5) cat.dir = dx > 0 ? 1 : -1;
    } else (cat.x = cat.tx), (cat.y = cat.ty), (cat.zoom = false);
    cat.mode = cat.walking ? 'walk' : t < cat.pet ? 'sit' : (cat.target && cat.target.mode) || 'sit';
    if (cat.mode === 'ride') cat.mode = 'sit';
    if (cat.mode === 'beg' && catFood() >= 0.15) cat.mode = 'sit';
  }
  function drawCat(t) {
    const O = '#e08a3c', Dk = '#b8661f', W = '#fff4e6', E = '#2a2230';
    const cx = Math.round(cat.x), cy = Math.round(cat.y), d = cat.dir;
    const P = (dx, dy, w, h, c) => R(d > 0 ? cx + dx : cx - dx - w, cy + dy, w, h, c);
    ctx.globalAlpha = 0.25;
    R(cx - 5, cy, 10, 1, '#000');
    ctx.globalAlpha = 1;
    if (cat.mode === 'eat') {
      // ест из миски: голова вниз
      P(-5, -6, 10, 4, O); P(-3, -6, 1, 2, Dk); P(0, -6, 1, 2, Dk);
      P(-4, -2, 1, 2, O); P(-1, -2, 1, 2, O); P(2, -2, 1, 2, O); P(4, -2, 1, 2, O);
      P(-7, -8, 2, 3, O);
      P(5, -6 + (Math.floor(t * 4) % 2), 5, 4, O); P(5, -7, 1, 1, O); P(8, -7, 1, 1, O);
    } else if (cat.mode === 'walk') {
      const a = Math.floor(t * (cat.zoom ? 16 : 8)) % 2, w = Math.floor(t * 4) % 2;
      P(-7, -9 + w, 2, 4, O); P(-7, -10 + w, 1, 1, Dk);
      P(-5, -6, 10, 4, O); P(-3, -6, 1, 2, Dk); P(0, -6, 1, 2, Dk);
      P(-4, -2, 1, 2 - a, O); P(-1, -2, 1, 1 + a, O); P(2, -2, 1, 2 - a, O); P(4, -2, 1, 1 + a, O);
      P(4, -10, 5, 5, O); P(4, -11, 1, 1, O); P(7, -11, 1, 1, O); P(7, -9, 1, 1, E); P(8, -7, 1, 1, '#f28482'); P(5, -6, 2, 2, W);
    } else if (cat.mode === 'sit' || cat.mode === 'beg') {
      const w = Math.floor(t * 2) % 2, groom = cat.mode === 'sit' && Math.floor(t * 0.4) % 5 === 0, bl = groom || Math.floor(t * 0.7) % 6 === 0;
      P(3, -2, 4, 1, O); P(6, -3 - w, 1, 1 + w, O);
      P(-3, -7, 6, 7, O); P(-1, -6, 2, 3, W); P(-3, -5, 1, 1, Dk); P(2, -5, 1, 1, Dk);
      P(-3, -12, 6, 5, O); P(-3, -13, 1, 1, O); P(2, -13, 1, 1, O);
      P(-2, -10, 1, 1, bl ? O : E); P(1, -10, 1, 1, bl ? O : E); P(0, -9, 1, 1, '#f28482');
      // умывается: лапка у мордочки
      if (groom) (P(-1, -9 + (Math.floor(t * 6) % 2), 2, 3, O), P(-1, -9 + (Math.floor(t * 6) % 2), 2, 1, W));
    } else {
      P(-5, -4, 10, 4, O); P(-3, -4, 1, 2, Dk); P(0, -4, 1, 2, Dk);
      P(2, -6, 5, 4, O); P(2, -7, 1, 1, O); P(5, -7, 1, 1, O); P(4, -4, 2, 1, E); P(-5, -1, 9, 1, Dk);
    }
  }
  function petCat() {
    SFX.meow();
    Object.assign(cat, { pet: curT + 5, heartsAt: curT, tx: cat.x, ty: cat.y, until: curT + 5 });
  }

  // ---------- частицы: конфетти и символы кода ----------
  const CONF = ['#ff6b9a', '#ffd166', '#7ee787', '#79c0ff', '#d2a8ff', '#ffa657'];
  const GLYPHS = ['{ }', '</>', '=>', '01', '();', '#', '[]', '&&', '++', 'fn'];
  function updateParts(st, dt) {
    for (const s of st) {
      const c = cheers.get(s.a.id);
      if (c && c.burst) {
        c.burst = false;
        const d = lay.desks[s.i];
        for (let k = 0; k < 28; k++)
          parts.push({ kind: 'conf', x: d.x + 22, y: d.y + 22, vx: (Math.random() - 0.5) * 70, vy: -35 - Math.random() * 45, c: CONF[k % CONF.length], life: 1.8 });
      }
      if (s.place.kind === 'desk' && s.arrived && s.a.status === 'busy' && Math.random() < dt * 0.8 && parts.length < 180) {
        const d = lay.desks[s.i];
        parts.push({ kind: 'glyph', x: d.x + 22 + (Math.random() * 10 - 5), y: d.y + 22, vx: 0, vy: -9, txt: GLYPHS[Math.floor(Math.random() * GLYPHS.length)], life: 1.6 });
      }
    }
    for (let k = parts.length - 1; k >= 0; k--) {
      const p = parts[k];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'conf') p.vy += 95 * dt;
      p.life -= dt;
      if (p.life <= 0) parts.splice(k, 1);
    }
    for (const p of parts)
      if (p.kind === 'conf') {
        ctx.globalAlpha = Math.min(1, p.life);
        R(p.x, p.y, 2, 2, p.c);
      }
    ctx.globalAlpha = 1;
  }

  // ---------- ночь: темнота и свет ламп и мониторов ----------
  function drawNight(st) {
    if (!isNight) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = 'rgba(10,14,38,.5)';
    ctx.fillRect(0, 0, artW * S, artH * S);
    ctx.globalCompositeOperation = 'lighter';
    const glow = (x, y, r, col) => {
      const g = ctx.createRadialGradient(x * S, y * S, 0, x * S, y * S, r * S);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect((x - r) * S, (y - r) * S, 2 * r * S, 2 * r * S);
    };
    for (const s of st) {
      const d = lay.desks[s.i];
      if (s.place.kind === 'desk' && s.arrived && s.a.status !== 'idle') (glow(d.x + 22, d.y + 26, 26, 'rgba(110,180,255,.32)'), glow(d.x + 34, d.y + 24, 22, 'rgba(255,170,80,.3)'));
      if (s.act.look.decor === 3) glow(d.x + 10, d.y + 22, 20, 'rgba(255,190,90,.38)');
    }
    glow(lay.cabinet.desk.x + 10, lay.cabinet.desk.y + 22, 24, 'rgba(255,190,90,.4)');
    glow(lay.rug.x + 15, lay.rug.y + 8, 18, 'rgba(255,120,80,.28)');
    if (lay.lamp) glow(lay.lamp.x, lay.lamp.y, 34, 'rgba(255,205,120,.38)');
    if (lay.fire) glow(lay.fire.x, lay.fire.y, 30 + Math.sin(curT * 7) * 2, 'rgba(255,140,50,.45)');
    if (has('garland')) for (let x = 5; x < artW - 4; x += 21) glow(x, 3, 7, ['rgba(255,93,93,.35)', 'rgba(255,209,102,.35)', 'rgba(126,231,135,.35)'][Math.floor(x / 21 + curT * 2) % 3]);
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0);
  }

  // Гость от другого ИИ: тёмный худи, наушники, свой ноутбук.
  function drawGuest(x, y, t) {
    drawChar(x, y, { skin: '#d9b08c', hair: '#14161f', shirt: '#1f2230', pants: '#14161f', style: 2, acc: 3, eyes: 0, brows: 1, mouth: 2, phase: 0.4 }, 'stand', t);
  }

  // Kimi — гость от Moonshot AI: красный жакет со стоечкой-воротником и золотыми застёжками, на груди — значок-полумесяц
  // (Moonshot — «выстрел в Луну»), в руке — веер с иероглифом 月 «луна»; веер чуть покачивается
  function drawKimi(x, y, t) {
    x = Math.round(x);
    y = Math.round(y);
    drawChar(x, y, { skin: '#eec9a3', hair: '#141414', shirt: '#b3262e', pants: '#1c1c24', style: 0, acc: 0, eyes: 0, brows: 0, mouth: 1, phase: 1.3, top: 0 }, 'stand', t);
    const T = y - 15;
    // воротник-стойка и золотые застёжки
    R(x - 2, T - 2, 4, 1, '#8e1c23');
    R(x - 1, T, 2, 1, '#e9c46a'); R(x - 1, T + 2, 2, 1, '#e9c46a'); R(x - 1, T + 4, 2, 1, '#e9c46a');
    // значок-полумесяц
    R(x + 2, T, 2, 2, '#f4e3a1'); R(x + 3, T, 1, 1, '#b3262e');
    // веер в руке: раскрывается и покачивается
    const k = Math.round(Math.sin(t * 2.4) * 1.2), fx = x + 5, fy = T - 3 + k;
    R(x + 5, T + 2, 2, 2, '#eec9a3');
    R(fx, fy, 7, 4, '#f4f1ea'); R(fx + 1, fy - 1, 5, 1, '#f4f1ea'); R(fx + 3, fy + 4, 1, 2, '#7a5230');
    R(fx + 2, fy + 1, 3, 1, '#b3262e'); R(fx + 3, fy, 1, 3, '#b3262e');
  }
  // где стоят гости у стола: один — справа перед столом, двое — рядом (Kimi чуть ближе к зрителю)
  const guestsOf = (a) => a.guests || (a.mcp === 'codex' ? ['codex'] : a.mcp === 'kimi' ? ['kimi'] : []);
  function guestSpots(a) {
    const g = guestsOf(a);
    if (g.length > 1) return { codex: { dx: 44, dy: 44 }, kimi: { dx: 57, dy: 47 } };
    return g.length ? { [g[0]]: { dx: 50, dy: 44 } } : {};
  }

  // Художник — гость, когда агент рисует картинку через Codex Image Gen (MCP codex-imagegen):
  // в берете, рядом мольберт, кисть ходит по холсту, мазков на холсте со временем всё больше
  function drawArtist(x, y, t) {
    x = Math.round(x);
    y = Math.round(y);
    // мольберт справа от художника
    const ex = x + 9, ey = y;
    R(ex + 1, ey - 22, 1, 22, '#7a5230'); R(ex + 11, ey - 22, 1, 22, '#7a5230'); R(ex + 6, ey - 25, 1, 25, '#6a4526');
    R(ex - 1, ey - 9, 15, 1, '#8a5f38');
    // холст
    const cx = ex - 1, cy = ey - 25;
    R(cx, cy, 15, 16, '#f4f1ea');
    R(cx, cy, 15, 1, '#d8d2c4');
    const cols = ['#4f86c6', '#e76f51', '#e9c46a', '#2a9d8f', '#b56576', '#7ee0b0'];
    const n = 1 + (Math.floor(t * 1.2) % 14); // мазки появляются по одному и начинаются заново
    for (let k = 0; k < n; k++) {
      const sx = cx + 2 + ((k * 7) % 11), sy = cy + 2 + ((k * 5) % 12);
      R(sx, sy, 2 + (k % 3), 1 + (k % 2), cols[k % cols.length]);
    }
    // сам художник
    drawChar(x, y, { skin: '#f2c9a0', hair: '#5a3a22', shirt: '#3d5a80', pants: '#2b2f45', style: 1, acc: 0, eyes: 0, brows: 0, mouth: 1, phase: 0.7, top: 0 }, 'stand', t);
    const H = y - 27;
    // берет
    R(x - 6, H - 2, 12, 3, '#9b2335'); R(x - 4, H - 3, 9, 1, '#b02a3e'); R(x, H - 5, 1, 2, '#9b2335');
    // рука с кистью к холсту: кисть ходит туда-сюда
    const k = Math.sin(t * 6) * 2.5, T = y - 15;
    R(x + 5, T + 2, 3, 2, '#3d5a80');
    R(x + 8, T + 1 + Math.round(k / 2), 2, 2, '#f2c9a0');
    R(x + 9, T - 1 + Math.round(k), 1, 3, '#7a5230');
    R(x + 9, T - 2 + Math.round(k), 1, 1, cols[Math.floor(t * 1.2) % cols.length]);
    // палитра в другой руке
    R(x - 9, T + 3, 4, 3, '#c9a76a'); R(x - 8, T + 3, 1, 1, '#e76f51'); R(x - 6, T + 4, 1, 1, '#4f86c6');
  }

  // Субагент — стажёр в цветах своего агента, с ноутбуком.
  function drawIntern(x, y, L, t, k) {
    y -= Math.floor(t * 4 + k * 1.7) % 2;
    x = Math.round(x);
    shadow(x, y + (Math.floor(t * 4 + k * 1.7) % 2));
    R(x - 2, y - 3, 2, 3, L.pants);
    R(x + 1, y - 3, 2, 3, L.pants);
    R(x - 3, y - 8, 6, 5, L.shirt);
    R(x - 3, y - 14, 6, 6, L.skin);
    R(x - 3, y - 15, 6, 2, L.hair);
    R(x - 2, y - 11, 1, 1, DARK);
    R(x + 1, y - 11, 1, 1, DARK);
    // крышка ноутбука к зрителю, экран — к стажёру (отсвет на лице)
    R(x - 4, y - 8, 8, 4, '#c0c6d4');
    R(x - 4, y - 8, 8, 1, '#d6dbe5');
    R(x - 1, y - 7, 2, 2, Math.floor(t * 5 + k) % 3 ? '#9aa3b8' : '#b3bac8');
    R(x - 4, y - 4, 8, 1, '#8a93a6');
    ctx.globalAlpha = 0.18;
    R(x - 3, y - 12, 6, 2, '#79c0ff');
    ctx.globalAlpha = 1;
  }

  // ---------- текст (в экранных пикселях) ----------
  function pill(cx, top, lines, opt) {
    const fs = opt.size || 11, padX = Math.round(fs * 0.5), lh = fs + 2;
    ctx.font = (opt.bold ? '600 ' : '') + fs + 'px ' + font;
    let w = 0;
    for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
    w += padX * 2 + (opt.dot ? 10 : 0);
    const h = lines.length * lh + 4;
    let x = Math.round(cx - w / 2);
    x = Math.max(2, Math.min(artW * S - w - 2, x));
    const y = Math.round(opt.bottom ? top - h : top);
    ctx.fillStyle = opt.bg;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.round(fs * 0.45));
    ctx.fill();
    // хвостик облачка — к тому, кто говорит (cx — его голова, даже если облачко прижато к краю)
    if (opt.tail && opt.bottom) {
      const tx = Math.max(x + 8, Math.min(x + w - 8, Math.round(cx)));
      ctx.beginPath();
      ctx.moveTo(tx - 6, y + h - 1);
      ctx.lineTo(tx + 6, y + h - 1);
      ctx.lineTo(tx, y + h + 7);
      ctx.closePath();
      ctx.fill();
    }
    if (opt.dot) {
      ctx.fillStyle = opt.dot;
      ctx.beginPath();
      ctx.arc(x + padX + 3, y + 2 + lh / 2, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = opt.fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const tx = x + padX + (opt.dot ? 10 : 0);
    lines.forEach((l, i) => ctx.fillText(l, tx, y + 2 + lh * i + lh / 2 + 0.5));
    return { x: x / S, y: y / S, w: w / S, h: h / S };
  }

  function wrapName(name, maxW) {
    ctx.font = '11px ' + font;
    if (ctx.measureText(name).width <= maxW) return [name];
    const words = name.split(' ');
    let first = '', i = 0;
    while (i < words.length && ctx.measureText((first ? first + ' ' : '') + words[i]).width <= maxW) {
      first = (first ? first + ' ' : '') + words[i++];
    }
    if (!first) return [cut(name, maxW)];
    return [first, cut(words.slice(i).join(' '), maxW + 10)];
  }
  function cut(s, maxW) {
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s.trimEnd() + '…';
  }

  // ---------- кадр ----------
  function frame(ts) {
    requestAnimationFrame(frame);
    if (ts - last < 70) return;
    const dt = Math.min(0.25, (ts - last) / 1000);
    last = ts;
    if (!lay) return;
    const t = now() / 1000;
    curT = t;
    if (!selected || !card.classList.contains('on')) freeze = null;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr * S, 0, 0, dpr * S, 0, 0);
    ctx.imageSmoothingEnabled = false;
    drawRoom(t);

    // куда сейчас идёт каждый
    let seat = 0, cup = 0, puff = 0, zenK = 0, mailK = 0, chatK = 0, partyK = 0, restK = 0;
    const funK = { band: 0, foos: 0, game: 0, gym: 0, pong: 0, read: 0, cards: 0, dance: 0, box: 0, kar: 0, hockey: 0 };
    partyHats = partyOn();
    if (partyHats) partyN = Math.max(1, agents.filter((a) => a.status === 'idle' && !a.asleep && !inMeeting(a) && !a.unread && !zenOf(a) && now() >= standupUntil).length);
    // болтают, только если собралось хотя бы двое; больше шести у столика не помещается
    // свежий разговор от сценариста: его участники стоят у столика, пока не договорят (по 3,6 с на реплику, два круга)
    const liveTalk = [...(talksData.talks || [])].reverse().find((x) => Date.now() - (talkStart.get(x.at) || x.at) < talkTotal(x) * 2 + 3000 + (talkStart.has(x.at) ? 0 : 20000));
    const keep = new Set(liveTalk ? liveTalk.who.map((w) => w.id) : []);
    const free = (a) => a.status === 'idle' && !a.asleep && !inMeeting(a) && !a.unread && !zenOf(a) && !mailOf(a) && now() >= standupUntil;
    const chatList = [...agents.filter((a) => keep.has(a.id) && free(a)), ...agents.filter((a) => !keep.has(a.id) && free(a) && leisure(a) === 'chat')].slice(0, 6);
    const chatters = new Set(chatList.length >= 2 ? chatList.map((a) => a.id) : []);
    const bvNow = bossVisit();
    const st = agents.map((a, i) => {
      let place;
      const visitTo = a.visit && agents.findIndex((x) => x.id === a.visit.to);
      if (bvNow && bvNow.mode === 'toBoss' && bvNow.leadId === a.id && lay.cabinet) place = { kind: 'stand', visit: true, x: lay.cabinet.desk.x + 54, y: lay.cabinet.desk.y + 40 };
      else if (visitTo >= 0 && lay.desks[visitTo]) place = { kind: 'stand', visit: true, x: lay.desks[visitTo].x + 52, y: lay.desks[visitTo].y + 42 };
      else if (inMeeting(a)) place = { kind: 'meet', seat: seat, ...seatPos(seat++) };
      else if (zenOf(a)) place = { kind: 'zen', ...zenPos(zenK++) };
      else if (now() < standupUntil && !a.asleep) place = { kind: 'meet', seat: seat, standup: true, ...standPos(seat++) };
      else if (mailOf(a) && lay.ship) place = { kind: 'mail', ...mailPos(mailK++) };
      else if (a.status === 'idle' && a.unread && !a.asleep) place = { kind: 'desk', x: lay.desks[i].x + 22, y: lay.desks[i].y + 35 };
      else if (partyOn() && a.status === 'idle' && !a.asleep && lay.rug) place = { kind: 'party', ...partyPos(partyK++) };
      else if (chatters.has(a.id)) place = { kind: 'chat', ...chatPos(chatK++) };
      // вкладка открыта, а агент не запущен — «вышел на балкон»
      // процесс не запущен — «ушёл домой»: выходит за нижний край, куртка остаётся на вешалке
      else if (a.status === 'idle' && a.asleep) place = { kind: 'home', x: Math.round(artW * 0.45), y: artH + 14 };
      else if (a.status === 'idle') {
        const k = a.asleep || a.unread ? 'rest' : leisure(a);
        if (k === 'smoke' && lay.smoke) place = { kind: 'smoke', ...smokePos(puff++) };
        else if (k === 'coffee') place = { kind: 'coffee', ...coffeePos(cup++) };
        else if (k === 'yoga' && lay.zen) place = { kind: 'yoga', ...zenPos(zenK++) };
        else if (k === 'pizza' && pizzaTime() && lay.meet) place = { kind: 'pizza', ...seatPos(seat++) };
        else if (funK[k] != null && lay.fun && funSpot(k, funK[k])) place = { kind: k, ...funSpot(k, funK[k]++) };
        else if (lay.fun && !partyHats && (() => {
          // выбранное занятие занято — берём любое свободное, а не стоим без дела
          for (let q = 0; q < FUN_KINDS.length; q++) {
            const kk = FUN_KINDS[(i + q) % FUN_KINDS.length], sp = funSpot(kk, funK[kk]);
            if (sp) { funK[kk]++; place = { kind: kk, ...sp }; return true; }
          }
          return false;
        })()) { /* место назначено выше */ }
        else {
          const sp = funSpot('rest', restK) || restOverflow(restK - 2);
          restK++;
          place = { kind: 'rest', ...sp };
        }
      }
      else place = { kind: 'desk', x: lay.desks[i].x + 22, y: lay.desks[i].y + (a.status === 'waiting' ? 33 : 35) };
      const act = actors.get(a.id);
      // открыто окно этого агента — не двигаем, иначе окно скачет за ним
      if (a.id === selected && card.classList.contains('on') && act.x != null && !snap) {
        if (!freeze || freeze.id !== a.id) {
          const atPlace = Math.hypot(place.x - act.x, place.y - act.y) < 0.5;
          freeze = { id: a.id, place: atPlace ? { ...place } : { kind: 'stand', x: act.x, y: act.y } };
        }
        place = freeze.place;
      }
      if (snap || act.x == null) {
        act.x = place.x;
        act.y = place.y;
      }
      // идёт по пути в обход столов и стойки
      const arrived = walkTo(act, place.x, place.y, SPEED * dt);
      if (arrived) (act.x = place.x), (act.y = place.y);
      return { a, i, act, place, arrived };
    });
    snap = false;
    const at = (kind) => st.filter((s) => s.arrived && s.place.kind === kind);
    const meeting = st.filter((s) => s.place.kind === 'meet');
    const talker = meeting.length ? Math.floor(t / 1.8) % meeting.length : -1;

    // рабочие места
    for (const d of lay.emptyDesks || []) {
      drawChair(d.x + 22, d.y + 19);
      drawDesk(d, { status: 'idle' }, false, { decor: 0, desk: (d.owner && people[d.owner] && Number.isInteger(people[d.owner].desk) && people[d.owner].desk) || 0 });
    }
    for (const s of st) drawChair(lay.desks[s.i].x + 22, lay.desks[s.i].y + 19);
    for (const s of at('desk')) {
      drawChar(s.act.x, s.act.y, s.act.look, s.a.status === 'waiting' ? 'wave' : s.a.status === 'idle' ? 'stand' : 'type', t);
    }
    for (const s of st) {
      drawDesk(lay.desks[s.i], s.a, s.arrived && s.place.kind === 'desk', s.act.look);
      deskExtras(lay.desks[s.i], s.a);
    }
    // гость-консультант: агент позвал другого ИИ (MCP codex)
    for (const s of st) {
      const d = lay.desks[s.i], stt = s.a.stats;
      if (stt && stt.files) {
        const n = Math.min(7, Math.ceil(stt.files / 3));
        for (let k = 0; k < n; k++) R(d.x + 36 + (k % 2), d.y + 28 - k, 5, 1, k % 2 ? '#f4f1ea' : '#dcd7cc');
        R(d.x + 37, d.y + 28 - n, 3, 1, '#9aa3b8');
      }
      if (stt && stt.tokens > 0) {
        const px = d.x + 28, py = d.y + 26;
        R(px, py, 5, 3, '#f7a1c4'); R(px + 1, py - 1, 1, 1, '#f28ab0'); R(px + 5, py + 1, 1, 1, '#f28ab0');
        R(px + 3, py, 1, 1, DARK); R(px + 2, py - 1, 1, 1, '#c96a90'); R(px + 1, py + 3, 1, 0.5, '#e98ab0');
      }
    }
    for (const s of st) {
      const d = lay.desks[s.i], subs = s.a.subs || [];
      // гость Codex — стоит справа перед столом, не налезая на агента; стажёры — перед ним
      if (s.arrived && s.place.kind === 'desk') {
        const sp = guestSpots(s.a);
        if (sp.codex) drawGuest(d.x + sp.codex.dx, d.y + sp.codex.dy, t);
        if (sp.kimi) drawKimi(d.x + sp.kimi.dx, d.y + sp.kimi.dy, t);
      }
      // художник с мольбертом — агент рисует картинку через Codex Image Gen
      if (s.arrived && s.place.kind === 'desk' && s.a.mcp === 'codex-imagegen') drawArtist(d.x + 50, d.y + 44, t);
      for (let k = 0; k < Math.min(2, subs.length); k++) drawIntern(d.x + 45 + k * 7, d.y + 46, s.act.look, t, k);
    }
    // сломалась сборка или выкатка — над монитором агента мигает красная лампа
    for (const s of st) {
      const ev = (s.a.stats && s.a.stats.events) || [];
      if (!ev.some((e) => e.ok === false && now() - (e.end || e.at) < 90 * 1000)) continue;
      const d = lay.desks[s.i];
      R(d.x + 20, d.y + 9, 4, 2, '#6b7386');
      R(d.x + 21, d.y + 6, 2, 3, Math.floor(t * 5) % 2 ? '#ff3c3c' : '#7a1f1f');
    }
    drawFloorLabels(st);
    // переговорка: ряд за столом, стол, ряд перед столом
    lay.meetFront = meeting.filter((s) => s.place.row === 1).map((s) => s.place.seat);
    for (const s of at('meet')) if (s.place.row === 0) drawChar(s.act.x, s.act.y, s.act.look, 'talk', t, meeting.indexOf(s) === talker);
    for (const s of at('pizza')) if (s.place.row === 0) drawChar(s.act.x, s.act.y, s.act.look, 'coffee', t);
    drawMeetingTable(meeting.length > 0, t);
    if (pizzaTime() && lay.meet.table) {
      // коробка пиццы и кусочки на столе
      const tb = lay.meet.table, px = Math.round(tb.x + tb.w / 2);
      R(px - 9, tb.y - 2, 18, 3, '#d9b38c'); R(px - 8, tb.y - 3, 16, 1, '#e8c9a0');
      R(px - 6, tb.y - 3, 12, 2, '#f2c14e'); for (const k of [-4, -1, 2, 5]) R(px + k, tb.y - 3, 1, 1, '#c0392b');
      R(px + 12, tb.y - 2, 4, 2, '#f2c14e'); R(px + 13, tb.y - 2, 1, 1, '#c0392b');
    }
    for (const s of at('pizza')) if (s.place.row !== 0) drawChar(s.act.x, s.act.y, s.act.look, 'coffee', t);
    for (const s of at('meet')) if (s.place.row === 1) drawChar(s.act.x, s.act.y, s.act.look, 'talk', t, meeting.indexOf(s) === talker);
    // кофе-поинт и зона отдыха
    const brewing = at('coffee').length > 0;
    if (brewing && !lay.wasBrewing) SFX.coffee();
    lay.wasBrewing = brewing;
    const typing = at('desk').filter((x) => x.a.status === 'busy').length;
    if (soundOn && typing && Math.random() < dt * Math.min(8, typing * 2.5)) SFX.key();
    drawCoffeeMachine(t, brewing);
    {
      // высокий круглый столик болталки
      const c = chatTable();
      R(c.x - 8, c.y - 13, 16, 2, '#e6ded0'); R(c.x - 7, c.y - 11, 14, 1, '#b8ad9a');
      R(c.x - 1, c.y - 10, 2, 9, '#6b7386');
      R(c.x - 4, c.y - 1, 8, 1, '#4a5068');
      R(c.x - 5, c.y - 15, 3, 2, '#f4f1ea'); R(c.x + 2, c.y - 16, 2, 3, '#e76f51');
    }
    const chatting = at('chat');
    const chatNow = currentChat(chatting, t);
    maybeTalk(chatting);
    for (const s of chatting) drawChar(s.act.x, s.act.y, s.act.look, performance.now() < danceUntil ? 'dance' : 'talk', t, !!chatNow && !!chatNow.sp && s === chatNow.sp);
    const dancing = performance.now() < danceUntil;
    for (const s of at('coffee')) drawChar(s.act.x, s.act.y, s.act.look, dancing ? 'dance' : 'coffee', t);
    for (const s of at('smoke').sort((p, q) => p.act.y - q.act.y)) drawChar(s.act.x, s.act.y, s.act.look, s.act.look.smoke ? 'smoke' : 'coffee', t);
    const beanOcc = [null, null];
    for (const s of at('rest')) if (s.place.bean != null) beanOcc[s.place.bean] = s;
    if (!partyHats) drawFunBack(t, beanOcc);
    // занятия зоны отдыха: по глубине — кто ниже, тот рисуется позже
    for (const s of FUN_KINDS.flatMap((k) => at(k)).sort((p, q) => p.act.y - q.act.y)) drawChar(s.act.x, s.act.y, s.act.look, s.place.pose || 'stand', t);
    for (const s of at('rest')) {
      const pose = s.place.overflow ? 'phone' : restPose(s.a);
      drawChar(s.act.x, s.act.y, s.act.look, pose, t);
      if (pose === 'sleep') {
        // клетчатый плед цвета кофты
        const c = shade(s.act.look.shirt, 0.35), c2 = shade(s.act.look.shirt, -0.15), bx = Math.round(s.act.x) - 8, by = Math.round(s.act.y) - 11;
        R(bx, by, 16, 8, c);
        for (let k = 2; k < 16; k += 5) R(bx + k, by, 1, 8, c2);
        R(bx, by + 3, 16, 1, c2);
        R(bx, by, 16, 1, shade(c, 0.2));
      }
    }
    if (!partyHats) drawFunFront(t, beanOcc);
    if (partyHats) drawPartyDecor(t);
    if (partyHats) {
      // столики и гости по глубине: кто стоит за столом — рисуется раньше стола, кто перед — после
      const layer = [...partyTables().map((tb) => ({ y: tb.y, f: () => drawPartyTable(tb) })), ...at('party').filter((s) => s.arrived).map((s) => ({ y: s.act.y + (s.place.slot === 2 ? -0.5 : 0.5), f: () => drawChar(s.act.x, s.act.y, s.act.look, s.place.slot === 1 ? 'coffee' : Math.floor(t / 4 + s.act.look.phase * 10) % 3 === 0 ? 'dance' : 'talk', t, s.arrived && Math.floor(t * 1.3 + s.act.look.phase * 9) % 4 === 0) }))];
      for (const it of layer.sort((p, q) => p.y - q.y)) it.f();
    }
    for (const s of at('stand')) drawChar(s.act.x, s.act.y, s.act.look, performance.now() < danceUntil ? 'dance' : 'stand', t);
    for (const s of at('zen')) {
      // мягкое свечение и искорки над медитирующим
      ctx.globalAlpha = 0.18 + 0.08 * Math.sin(t * 2 + s.act.look.phase * 6);
      R(s.act.x - 9, s.act.y - 30, 18, 30, '#b9a7ff');
      ctx.globalAlpha = 1;
      drawChar(s.act.x, s.act.y, s.act.look, 'meditate', t);
      const k = Math.floor(t * 2 + s.act.look.phase * 5) % 4;
      R(s.act.x - 6 + k * 4, s.act.y - 34 - k, 1, 1, '#fff3b0');
    }
    for (const s of at('mail')) drawChar(s.act.x, s.act.y, s.act.look, 'stand', t);
    for (const s of at('yoga')) drawChar(s.act.x, s.act.y, s.act.look, 'yoga', t);
    for (const s of st.filter((s) => !s.arrived).sort((p, q) => p.act.y - q.act.y)) {
      drawChar(s.act.x, s.act.y, s.act.look, 'walk', t);
      // к почте несёт коробку
      if (s.place.kind === 'mail') (R(s.act.x - 4, s.act.y - 12, 8, 6, '#c69c6d'), R(s.act.x - 4, s.act.y - 10, 8, 1, '#8c6d4a'), R(s.act.x - 1, s.act.y - 12, 2, 6, '#e8d5b0'));
    }
    if (has('cat')) {
      updateCat(st, t, dt);
      const standers = [
        ...at('coffee').map((s) => [s, 'coffee']),
        ...at('smoke').map((s) => [s, s.act.look.smoke ? 'smoke' : 'coffee']),
        ...at('stand').map((s) => [s, 'stand']),
        ...st.filter((s) => !s.arrived).map((s) => [s, 'walk']),
      ];
      drawCatLayer(st, t, standers);
    }
    updateParts(st, dt);
    {
      const pn = performance.now();
      // выкатка доехала — все свободные пляшут, над отгрузкой салют
      for (const a of agents)
        for (const e of (a.stats && a.stats.events) || [])
          if (e.kind === 'deploy' && e.ok === true && !seenDeploys.has(e.id)) {
            seenDeploys.add(e.id);
            if (now() - (e.end || e.at) < 90 * 1000 && gotData) (danceUntil = pn + 6000), fireworks.push(pn), soundOn && SFX.done();
          }
      if (lay.rug)
        for (const f0 of fireworks.slice()) {
          const age = (pn - f0) / 1000;
          if (age > 2.5) {
            fireworks.splice(fireworks.indexOf(f0), 1);
            continue;
          }
          const cx = lay.rug.x + lay.rug.w / 2, cy = lay.rug.y + 20; // салют после выкатки — над лаунжем
          for (let k = 0; k < 14; k++) {
            const ang = (k / 14) * Math.PI * 2, rr = age * 16;
            R(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr + age * age * 3, 1, 1, CONF[k % CONF.length]);
          }
        }
      // бумажные самолётики: новая переписка двух агентов
      for (const s of st) {
        const m = s.a.meet;
        if (!m) continue;
        for (const nm of m.with) {
          const o = st.find((x) => x.a.name === nm);
          if (!o) continue;
          const key = [s.a.id, o.a.id].sort().join('|');
          if (pn - (seenMeets.get(key) || -1e9) < 120000) continue;
          seenMeets.set(key, pn);
          const d1 = lay.desks[s.i], d2 = lay.desks[o.i];
          planes.push({ x1: d1.x + 22, y1: d1.y + 12, x2: d2.x + 22, y2: d2.y + 12, t0: pn });
        }
      }
      for (const pl of planes.slice()) {
        const p = (pn - pl.t0) / 2600;
        if (p > 1) {
          planes.splice(planes.indexOf(pl), 1);
          continue;
        }
        const x = pl.x1 + (pl.x2 - pl.x1) * p, y = pl.y1 + (pl.y2 - pl.y1) * p - Math.sin(Math.PI * p) * 34, dir = pl.x2 >= pl.x1 ? 1 : -1;
        R(x - 2 * dir, y, 4, 1, '#ffffff'); R(x - 1 * dir, y - 1, 2, 1, '#e3e7ef'); R(x - 2 * dir, y + 1, 1, 1, '#c0c6d4');
      }
      // упавшая кружка и «!?» у хозяина стола
      if (knock) {
        knock.vy += 140 * dt;
        knock.y = Math.min(knock.floor, knock.y + knock.vy * dt);
        R(knock.x, knock.y - 3, 3, 3, '#e76f51'); R(knock.x + 3, knock.y - 2, 1, 1, '#e76f51');
        if (t - knock.t0 > 6) knock = null;
      }
      // ночной пылесос: ездит по офису в обход мебели
      if (isNight && lay.rug) {
        if (!roomba) roomba = { x: lay.rug.x + 20, y: lay.rug.y + lay.rug.h - 10, tx: 0, ty: 0, pathKey: null };
        if (!roomba.tx || Math.hypot(roomba.tx - roomba.x, roomba.ty - roomba.y) < 1) {
          const pts = [...lay.desks.filter(Boolean).map((d) => ({ x: d.x + 22, y: d.y + 52 })), ...(lay.fun ? Object.values(lay.fun.items).map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h + 2 })) : [])];
          const pk = pts[Math.floor(Math.random() * pts.length)] || { x: lay.rug.x + 20, y: lay.rug.y + 60 };
          (roomba.tx = pk.x), (roomba.ty = pk.y);
        }
        walkTo(roomba, roomba.tx, roomba.ty, 16 * dt);
        const rx = Math.round(roomba.x), ry = Math.round(roomba.y);
        R(rx - 4, ry - 3, 8, 3, '#3a3f56'); R(rx - 3, ry - 4, 6, 1, '#5c6170'); R(rx + 2, ry - 3, 1, 1, Math.floor(t * 2) % 2 ? '#7ee787' : '#2f6b4f');
      } else roomba = null;
      // котопад
      if (pn < catRain && Math.random() < 0.5) rainCats.push({ x: Math.random() * artW, y: -10, v: 30 + Math.random() * 50 });
      for (const c of rainCats.slice()) {
        c.y += c.v * dt;
        if (c.y > artH + 10) {
          rainCats.splice(rainCats.indexOf(c), 1);
          continue;
        }
        const cx = Math.round(c.x), cy = Math.round(c.y);
        R(cx - 3, cy - 3, 7, 4, '#e08a3c'); R(cx - 3, cy - 4, 1, 1, '#e08a3c'); R(cx + 3, cy - 4, 1, 1, '#e08a3c'); R(cx - 1, cy - 2, 1, 1, '#2a2230'); R(cx + 1, cy - 2, 1, 1, '#2a2230'); R(cx + 4, cy, 2, 1, '#b8661f');
      }
    }

    // ---------- Директор ----------
    const nowMs = performance.now();
    for (const [id, r] of relays) if (r.phase !== 'go' && nowMs - r.at > 6000) relays.delete(id);
    // задачу из очереди Директор тоже несёт сам
    const qGo = (queueData.items || []).find((i) => i.state === 'sending' && i.to);
    const job = [...relays.entries()].find(([, r]) => r.phase === 'go') || (qGo ? [qGo.to, { phase: 'go' }] : null) || [...relays.entries()].pop();
    const home = { x: lay.cabinet.desk.x + 22, y: lay.cabinet.desk.y + 35 };
    let bossTarget = home, bossJob = null;
    if (job) {
      const s = st.find((x) => x.a.id === job[0]);
      if (s) {
        bossJob = { s, r: job[1] };
        bossTarget = s.place.kind === 'desk' ? { x: lay.desks[s.i].x + 46, y: lay.desks[s.i].y + 44 } : { x: s.act.x + 12, y: s.act.y + 2 };
      }
    }
    // визит к тимлиду: директор идёт к его столу (если не несёт задачу)
    if (!bossJob && bvNow && bvNow.mode === 'toLead') {
      const s = st.find((x) => x.a.id === bvNow.leadId);
      if (s) bossTarget = s.place.kind === 'desk' ? { x: lay.desks[s.i].x + 46, y: lay.desks[s.i].y + 44 } : { x: s.act.x + 12, y: s.act.y + 2 };
    }
    if (boss.x == null) Object.assign(boss, home);
    const bossArrived = walkTo(boss, bossTarget.x, bossTarget.y, SPEED * 1.3 * dt);
    // за своим столом — сидит и работает; с задачей — встаёт и идёт к агенту
    const atDesk = bossArrived && bossTarget === home;
    const d = lay.cabinet.desk;
    drawChair(d.x + 22, d.y + 19);
    if (atDesk) {
      drawChar(boss.x, boss.y, boss.look, 'type', t);
      R(Math.round(boss.x) - 1, Math.round(boss.y) - 14, 2, 6, '#c0392b');
    }
    drawBossDesk(atDesk, t);
    if (!atDesk) {
      drawChar(boss.x, boss.y, boss.look, bossArrived ? 'stand' : 'walk', t);
      R(Math.round(boss.x) - 1, Math.round(boss.y) - 14, 2, 6, '#c0392b');
      if (bossJob && bossJob.r.phase === 'go') R(Math.round(boss.x) + 7, Math.round(boss.y) - 13, 4, 5, '#f4f1ea');
    }

    drawNight(st);
    const selS = selected ? st.find((s) => s.a.id === selected) : null;
    selPos = selS ? { x: selS.act.x * S, y: selS.act.y * S, color: deptColor(selS.i) } : selected === '__boss' ? { x: boss.x * S, y: boss.y * S, color: '#c9a227' } : null;

    // ---------- подписи ----------
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hits = floorHits.slice();
    // данные бегут от агента к станции MCP, с которой он сейчас работает
    for (const s of at('desk')) {
      const sta = s.a.mcp && lay.stations.get(s.a.mcp);
      if (!sta) continue;
      ctx.strokeStyle = mcpColor(sta.name);
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 6]);
      ctx.lineDashOffset = -t * 40;
      ctx.beginPath();
      ctx.moveTo(s.act.x * S, (s.act.y - 22) * S);
      ctx.lineTo((sta.x + 13) * S, 23 * S);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.font = '600 10px ' + font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const sta of lay.stations.values()) {
      const light = (WALLS[office.wall] || WALLS[0]).light;
      ctx.fillStyle = light ? (sta.active ? '#14161f' : '#4a5068') : sta.active ? '#ffffff' : '#9aa3b8';
      ctx.fillText(cut(mcpLabel(sta.name), 29 * S), (sta.x + 13) * S, 26.5 * S);
    }
    if (has('neon') && lay.side) {
      const x0 = lay.workEnd + 4, x1 = artW - 24;
      if (x1 - x0 > 60) {
        const flick = Math.floor(t * 7) % 37 === 0;
        ctx.save();
        ctx.font = '700 ' + Math.round(6.5 * S) + 'px ' + font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = '#ff3ea5';
        ctx.shadowBlur = flick ? 0 : 14;
        ctx.fillStyle = flick ? '#7a3a5a' : '#ffd1ec';
        ctx.fillText(cut(officeName().toUpperCase(), (x1 - x0) * S), ((x0 + x1) / 2) * S, 13 * S);
        ctx.restore();
      }
    }
    if (lay.calX) drawOverlayCal(lay.calX, 3, t);
    if (lay.lightSw) hits.push({ id: '__light', ...lay.lightSw });
    if (lay.clockX > 30) {
      hits.push({ id: '__clock', x: lay.clockX, y: 2, w: 18, h: 24 });
      const dd = new Date(officeNowMs());
      ctx.font = '700 ' + Math.round(3.6 * S) + 'px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const wl = (WALLS[office.wall] || WALLS[0]).light;
      ctx.fillStyle = wl ? '#20243a' : '#f4f1ea';
      ctx.fillText(String(dd.getHours()).padStart(2, '0') + ':' + String(dd.getMinutes()).padStart(2, '0'), (lay.clockX + 8.5) * S, 24.5 * S);
    }
    const m = lay.meet;
    pill((m.x + m.w - 34) * S, (m.y - 4) * S, ['Переговорка'], { bg: '#9fb4d9', fg: '#14161f', bold: true });
    // 🎉 кнопка праздника — табличка над кухней
    if (lay.rug) {
      const on = partyOn(), bob = on ? Math.floor(t * 3) % 2 : 0;
      ctx.font = '600 11px ' + font;
      const exW = on ? ctx.measureText('✕ Распустить').width + 10 : 0; // ширина кнопки «Распустить» (как в pill)
      const pp = pill((lay.rug.x + lay.rug.w / 2) * S - (on ? (exW + 8) / 2 : 0), (lay.rug.y - 4 - bob) * S, [on ? '🎉 Праздник! до ' + new Date(office.party.until).toTimeString().slice(0, 5) : '🎉 Праздник'], on ? { bg: '#ff5d8f', fg: '#fff', bold: true } : { bg: '#ffd166', fg: '#2a1a00', bold: true });
      hits.push({ id: '__party', ...pp });
      // во время праздника — отдельная кнопка «распустить»
      if (on) {
        const ex = pill((pp.x + pp.w) * S + 8 + exW / 2, (lay.rug.y - 4) * S, ['✕ Распустить'], { bg: '#3a3f55', fg: '#ffd1dc', bold: true });
        hits.push({ id: '__partyEnd', ...ex });
      }
    }
    if (lay.smoke) pill((lay.smoke.x + lay.smoke.w / 2) * S, (lay.smoke.y - 4) * S, ['Курилка'], { bg: '#c9b79c', fg: '#14161f', bold: true });
    if (lay.zen) hits.push({ id: '__zen', x: lay.zen.x, y: lay.zen.y, w: lay.zen.w, h: lay.zen.h }); // вся комната — цель касания
    if (lay.zen) hits.push({ id: '__zen', ...pill((lay.zen.x + lay.zen.w / 2) * S, (lay.zen.y - 4) * S, ['Йога и медитация'], { bg: '#d9c7a0', fg: '#14161f', bold: true }) });
    if (lay.ship) {
      const sh = lay.ship;
      hits.push({ id: '__ship', ...pill((sh.x + sh.w / 2) * S, (sh.y - 4) * S, ['Отгрузка'], { bg: '#9aa3b8', fg: '#14161f', bold: true }) });
      hits.push({ id: '__ship', x: sh.x, y: sh.y, w: sh.w, h: sh.h });
      // табло: две последние выкатки или поломки
      const bx = sh.x + 22, bw = Math.max(20, sh.w - 34), ev = shipEvents().slice(-2).reverse();
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + Math.round(2.4 * S) + 'px ui-monospace, Menlo, monospace';
      if (!ev.length) (ctx.fillStyle = '#5a6383'), ctx.fillText(cut('выкаток сегодня не было', bw * S - 6), (bx + 2) * S, (sh.y + 9) * S);
      ev.forEach((e, i) => {
        const mark = e.ok === null ? '… ' : e.ok ? '✓ ' : '✗ ';
        ctx.fillStyle = e.ok === null ? '#ffd166' : e.ok ? '#7ee787' : '#ff6b6b';
        const who = nick(e.a) || e.a.name;
        const what = e.kind === 'build' ? 'сборка' : e.label.replace(/^build-|-isolated\.sh/g, '');
        ctx.fillText(cut(mark + new Date(e.at).toTimeString().slice(0, 5) + ' ' + what + ' · ' + who, bw * S - 6), (bx + 2) * S, (sh.y + 6 + i * 6) * S);
      });
      ctx.restore();
    }
    {
      const bubble = !bossJob ? null : bossJob.r.phase === 'go' ? (bossArrived ? 'передаю…' : 'несу задачу') : bossJob.r.phase === 'done' ? 'передал ✓' : 'не вышло ✗';
      if (bubble)
        pill(boss.x * S, (boss.y - 32) * S, [bubble], {
          bg: bossJob.r.phase === 'fail' ? '#ff9b8a' : bossJob.r.phase === 'done' ? '#9be8b1' : '#ffffffe8',
          fg: '#14161f', bottom: true, bold: true,
        });
    }
    {
      const c = lay.cabinet;
      pill((c.x + c.w / 2) * S, (c.y + 1) * S, [cut('Кабинет директора', c.w * S - 14)], { bg: '#c9a227', fg: '#14161f', bold: true });
      const bl = pill((c.desk.x + 22) * S, (c.desk.y + 45) * S, [nick(BOSS) ? nick(BOSS) + ' · Директор' : 'Директор'], {
        bg: hover === '__boss' ? 'rgba(20,22,35,.95)' : 'rgba(20,22,35,.72)', fg: '#fff', dot: '#c9a227',
      });
      hits.push({ id: '__boss', ...bl });
      hits.push({ id: '__boss', x: c.desk.x + 2, y: c.desk.y + 10, w: 44, h: 35 });
      hits.push({ id: '__boss', x: boss.x - 8, y: boss.y - 30, w: 16, h: 32 });
      // директорский компьютер: клик — «Обращения ко мне»; красный значок — сколько ждут ответа
      hits.push({ id: '__inbox', x: c.desk.x + 8, y: c.desk.y + 8, w: 28, h: 20 });
      const nIn = inboxItems().length;
      if (nIn) hits.push({ id: '__inbox', ...pill((c.desk.x + 40) * S, (c.desk.y + 6) * S, ['📨 ' + nIn], { bg: hover === '__inbox' ? '#ff5a5f' : '#e5484d', fg: '#fff', bold: true }) });
    }
    const topic = meeting.map((s) => s.a.meet && s.a.meet.note).find(Boolean);
    // экран проектора: свободно — подпись; встреча — «слайд» с темой и участниками. Клик — «Повестка» крупно
    {
      const b = m.board, bx = b.x * S, by = b.y * S, bw = b.w * S, cxs = (b.x + b.w / 2) * S;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const isStand = now() < standupUntil;
      if (meeting.length) {
        ctx.fillStyle = isStand ? '#2a9d8f' : '#3a6fd8';
        ctx.fillRect(bx, by, bw, 3 * S);
        ctx.font = '700 ' + Math.round(2.6 * S) + 'px ' + font;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(isStand ? 'ПЛАНЁРКА' : 'ВСТРЕЧА', cxs, by + 1.5 * S);
        ctx.font = '600 ' + Math.round(3.2 * S) + 'px ' + font;
        ctx.fillStyle = '#20243a';
        ctx.fillText(cut(isStand ? 'кто что сделал — в окне «Планёрка»' : topic || 'обсуждают задачу', bw - 10), cxs, by + 6.3 * S);
        ctx.font = Math.round(2.6 * S) + 'px ' + font;
        ctx.fillStyle = '#5a6383';
        ctx.fillText(cut(meeting.map((x) => nick(x.a) || x.a.name).join(' · '), bw - 10), cxs, by + 10.3 * S);
      } else {
        ctx.font = '600 ' + Math.round(3.2 * S) + 'px ' + font;
        ctx.fillStyle = '#9aa3b8';
        ctx.fillText('Переговорка свободна', cxs, by + 5 * S);
        ctx.font = Math.round(2.5 * S) + 'px ' + font;
        ctx.fillStyle = '#b9bec9';
        const qd = quoteOfDay();
        ctx.fillText(cut(qd ? '💬 «' + qd.text + '» — ' + qd.who : 'сюда приходят агенты, когда пишут друг другу', bw - 10), cxs, by + 9.3 * S);
      }
      hits.push({ id: '__board', x: b.x, y: b.y, w: b.w, h: b.h });
    }

    for (const s of st) {
      const { a, act, place } = s;
      const away = place.kind !== 'desk';
      // подпись — на «своём» месте: за столом у работающих, на кресле у отдыхающих
      // стол — тоже «кнопка» хозяина: клик, наведение и бросок файла работают и по нему
      const dk = lay.desks[s.i];
      // весь «закуток» стола — и клик, и бросок файла (ширина места в отделе, от монитора до подписи)
      const sw = Math.max(44, (dk.slot || CW) - 4);
      hits.push({ id: a.id, x: dk.x + 22 - sw / 2, y: dk.y + 8, w: sw, h: 52 });
      hits.push({ id: a.id, x: act.x - 8, y: act.y - 30, w: 16, h: 32 });
      if (a.stats && a.stats.files) hits.push({ id: '__files:' + a.id, x: dk.x + 35, y: dk.y + 19, w: 8, h: 11 });
      const pool = (queueData.items || []).filter((i) => i.agent === a.id && i.state === 'wait').length;
      if (pool) hits.push({ id: a.id, ...pill((dk.x + 40) * S, (dk.y + 12) * S, ['📋 ' + pool], { bg: '#f4f1ea', fg: '#14161f', bottom: true, bold: true }) });
      // раздутая история: каждый шаг перечитывает больше HEAVY_CTX — дорого
      if (a.stats && a.stats.ctx >= HEAVY_CTX && !stuckOf(a))
        hits.push({ id: '__limits', ...pill((dk.x + 4) * S, (dk.y + 4) * S, ['📚 ' + fmtTok(a.stats.ctx)], { bg: '#ffd166', fg: '#2a1e00', bottom: true, bold: true }) });
      const stuck = place.kind === 'desk' && stuckOf(a);
      if (stuck) {
        const bob = Math.floor(t * 3) % 2 ? 1 : 0;
        hits.push({ id: a.id, ...pill((dk.x + 22) * S, (dk.y + 20 - bob) * S, ['❗ застрял?'], { bg: '#ff5c5c', fg: '#ffffff', bottom: true, bold: true }) });
      }
      // прогресс плана над столом: «▣ 3/7» (план свежий и ещё не закончен или закончен недавно)
      const pl = a.stats && a.stats.plan;
      if (planFresh(pl) && (pl.done < pl.total || Date.now() - pl.at < 2 * 3600 * 1000))
        hits.push({ id: '__plan:' + a.id, ...pill((dk.x + 46) * S, (dk.y + 4) * S, [(pl.done === pl.total ? '✓ ' : '▣ ') + pl.done + '/' + pl.total], { bg: pl.done === pl.total ? '#5ad67d' : '#2a3350', fg: pl.done === pl.total ? '#0e2a17' : '#dfe6ff', bottom: true, bold: true }) });
      // дело из календаря: отдано и ещё не сделано — «📅 дело по календарю», скоро — «⏰ 15:00»
      const calB = calBadge(a);
      if (calB) hits.push({ id: '__calag:' + calB.item.id, ...pill((dk.x + 46) * S, (dk.y + (pool ? 21 : 13)) * S, [calB.text], { bg: calB.hot ? '#ffd166' : '#f4f1ea', fg: '#14161f', bottom: true, bold: true }) });
      // агент ушёл в переговорку — на его столе табличка «на совещании» (с кем — в подсказке карточки)
      if (place.kind === 'meet') hits.push({ id: a.id, ...pill((dk.x + 22) * S, (dk.y + (a.unread && a.status === 'idle' ? 6 : 20)) * S, ['🗣 на совещании'], { bg: '#c7b8ff', fg: '#1d1640', bottom: true, bold: true }) });
      if (a.unread && a.status === 'idle') {
        const bob = Math.floor(t * 2) % 2 ? 1 : 0;
        const ur = pill((dk.x + 22) * S, (dk.y + 20 - bob) * S, ['📬 проверь'], { bg: '#ff8c42', fg: '#2a1300', bottom: true, bold: true });
        hits.push({ id: a.id, ...ur });
      } else if (a.quiet && a.status === 'idle' && a.reply && Date.now() - a.reply.at < 3 * 3600 * 1000) {
        // пустой прогон по расписанию: тихая серая метка, без мигания
        hits.push({ id: a.id, ...pill((dk.x + 22) * S, (dk.y + 20) * S, ['💤 пусто · ' + new Date(a.reply.at).toTimeString().slice(0, 5)], { bg: '#3a3f55', fg: '#b8bfd3', bottom: true }) });
      }
      // наведённый агент: обводим его стол цветом отдела
      if (hover === a.id) {
        ctx.save();
        ctx.strokeStyle = deptColor(s.i);
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.lineDashOffset = -t * 20;
        ctx.strokeRect((dk.x + 2) * S, (dk.y + 14) * S, 44 * S, 31 * S);
        // и сам агент, где бы он ни был: кольцо под ногами и имя под ним
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.ellipse(act.x * S, act.y * S, 11 * S, 3.5 * S, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        if (away) pill(act.x * S, (act.y + 3) * S, [(nick(a) || a.name) + ' · ' + (a.group || 'без отдела')], { bg: deptColor(s.i), fg: '#14161f', bold: true });
      }
      const hx = act.x * S, hy = (act.y - 32) * S;
      const subs = a.subs || [];
      if (s.arrived && place.kind === 'desk') {
        const gd = lay.desks[s.i], sp = guestSpots(a), two = sp.codex && sp.kimi;
        if (sp.codex) pill((gd.x + sp.codex.dx - (two ? 2 : 0)) * S, (gd.y + sp.codex.dy - 37) * S, ['Codex'], { bg: '#14161f', fg: '#fff', bottom: true, bold: true });
        if (sp.kimi) pill((gd.x + sp.kimi.dx + (two ? 3 : 0)) * S, (gd.y + sp.kimi.dy - (two ? 31 : 37)) * S, ['Kimi'], { bg: '#b3262e', fg: '#fff', bottom: true, bold: true });
      }
      if (s.arrived && place.kind === 'desk' && a.mcp === 'codex-imagegen') {
        const gd = lay.desks[s.i];
        pill((gd.x + 52) * S, (gd.y + 44 - 37) * S, ['🎨 Художник'], { bg: '#9b2335', fg: '#fff', bottom: true, bold: true });
      }
      if (subs.length) {
        const d = lay.desks[s.i];
        const withGuest = s.arrived && place.kind === 'desk' && guestsOf(a).length > 0;
        const r2 = pill((d.x + (withGuest ? 40 : 48)) * S, (d.y + (withGuest ? 20 : 27)) * S, [subs.length > 2 ? '+' + subs.length : String(subs.length)], { bg: '#ffffffd0', fg: '#1d2030', bottom: true, bold: true });
        hits.push({ id: a.id, ...r2 });
        hits.push({ id: a.id, x: d.x + 40, y: d.y + 26, w: 16, h: 18 });
      }
      if (a.status === 'waiting') {
        const bob = Math.floor(t * 3) % 2 ? 2 : 0;
        pill(hx, hy - bob, ['ждёт тебя!'], { bg: COL.waiting, fg: '#2a1a00', bottom: true, bold: true });
      } else if (place.visit && s.arrived) {
        pill(hx, hy, ['📋 ставит задачу'], { bg: '#ffd166', fg: '#2a1a00', bottom: true, bold: true });
      } else if (place.kind === 'meet' && s.arrived) {
        // кто говорит — видно по губам; пузырь не ставим, чтобы не закрывать экран
      } else if (place.kind === 'desk' && s.arrived && a.status !== 'idle') {
        const dots = '.'.repeat(1 + (Math.floor(t * 2.5 + act.look.phase * 3) % 3));
        pill(hx, hy, [(a.mcp === 'codex-imagegen' ? 'рисует картинку' : a.tool ? cut(a.mcp ? mcpLabel(a.tool) : a.tool, a.bgWait ? 150 : 70) : '') + dots], { bg: 'rgba(255,255,255,.92)', fg: '#1d2030', bottom: true });
      } else if (place.kind === 'smoke' && s.arrived && a.asleep) {
        pill(hx, hy, ['не запущен'], { bg: 'rgba(20,22,35,.8)', fg: '#c3c8d6', bottom: true });
      } else if (place.kind === 'rest' && !place.overflow && s.arrived && restPose(a) === 'sleep') {
        const k = (t * 0.6 + act.look.phase) % 1;
        ctx.font = '600 ' + (9 + k * 5) + 'px ' + font;
        ctx.fillStyle = 'rgba(255,255,255,' + (0.85 - k * 0.8) + ')';
        ctx.textAlign = 'left';
        ctx.fillText('z', hx + 4 * S + k * 8, hy + 6 - k * 16);
      }
    }
    // символы кода над мониторами
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    for (const p of parts)
      if (p.kind === 'glyph') {
        ctx.fillStyle = 'rgba(126,231,135,' + Math.min(0.9, p.life * 0.7) + ')';
        ctx.fillText(p.txt, p.x * S, p.y * S);
      }
    // «Готово!» над столом того, кто закончил
    const cheerNow = performance.now();
    for (const s of st) {
      const c = cheers.get(s.a.id);
      if (!c) continue;
      if (cheerNow > c.until) {
        cheers.delete(s.a.id);
        continue;
      }
      const d = lay.desks[s.i];
      pill((d.x + 22) * S, (d.y + 8) * S, ['Готово! 🎉'], { bg: '#ffd166', fg: '#2a1a00', bold: true });
    }
    // кот: сердечки, сон, область для клика
    if (t - cat.heartsAt < 2.5) {
      const k = (t - cat.heartsAt) / 2.5;
      ctx.font = '600 13px ' + font;
      ctx.fillStyle = 'rgba(255,107,154,' + (1 - k) + ')';
      for (let j = 0; j < 3; j++) ctx.fillText('♥', (cat.x + (j - 1) * 6) * S, (cat.y - 14 - k * 14 - j * 3) * S);
      pill(cat.x * S, (cat.y - 18) * S, ['мур!'], { bg: '#ffffffe8', fg: '#14161f', bottom: true, bold: true });
    } else if (cat.mode === 'sleep' && has('cat')) {
      const k = (t * 0.5) % 1;
      ctx.font = '600 ' + (8 + k * 4) + 'px ' + font;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.8 - k * 0.7) + ')';
      ctx.fillText('z', (cat.x + 6) * S + k * 6, (cat.y - 8) * S - k * 12);
    }
    if (lay.board) hits.push({ id: '__limits', ...lay.board });
    if (has('cat') && lay.cabinet) {
      const bw = catBowl();
      hits.push({ id: '__bowl', x: bw.x - 1, y: bw.y - 6, w: 11, h: 7 });
      // пустая миска и кот рядом — просит есть
      if (catFood() < 0.15 && cat.mode === 'beg' && Math.floor(t / 3) % 2 === 0) pill(cat.x * S, (cat.y - 16) * S, ['мяу? 🍽'], { bg: '#ffffffe8', fg: '#14161f', bottom: true });
    }
    // цветок на столе — полить кликом
    for (const s of st) if (s.act.look.decor === 1) hits.push({ id: '__water:' + s.a.id, x: lay.desks[s.i].x + 5, y: lay.desks[s.i].y + 16, w: 8, h: 13 });
    if (has('cat')) hits.push({ id: '__cat', x: cat.x - 8, y: cat.y - 14, w: 16, h: 15 });

    // кот скинул кружку или спит на клавиатуре — хозяин стола в недоумении
    {
      const desk = knock ? knock.desk : cat.target && cat.target.desk && cat.target.mode === 'sleep' && !cat.walking && Math.floor(t / 4) % 2 === 0 ? cat.target.desk : null;
      const owner = desk && st.find((s) => lay.desks[s.i] === desk && s.arrived && s.place.kind === 'desk');
      if (owner && (!knock || t - knock.t0 < 3.5)) pill(owner.act.x * S, (owner.act.y - 31) * S, ['!?'], { bg: '#ffd166', fg: '#14161f', bottom: true, bold: true });
    }
    // доска почёта: сотрудник дня из газеты
    if (paper && paper.star && paper.star.agent && lay.cabinet) {
      const c = lay.cabinet;
      const sa = starAgent();
      const label = '⭐ Сотрудник дня: ' + (sa ? (nick(sa) || sa.name) + (sa.group ? ' · ' + sa.group : '') : paper.star.agent);
      hits.push({ id: '__star', ...pill((c.x + c.w / 2) * S, (c.y + HEAD + 2) * S, [cut(label, Math.max(120, c.w * S * 1.6))], { bg: '#c9a227', fg: '#14161f', bold: true }) });
    }
    // кофемашина на ремонте до сброса лимита
    if (coffeeBroken() && lay.rug) {
      const w = limitWindows().find((x) => x.key === 'five_hour');
      pill((lay.rug.x + 15) * S, (lay.rug.y - 8) * S, ['🔧 на ремонте' + (w && w.resetsAt ? ' до ' + new Date(w.resetsAt * 1000).toTimeString().slice(0, 5) : '')], { bg: '#ff6b55', fg: '#ffffff', bottom: true, bold: true });
    }
    // болталка: реплика над тем, кто сейчас говорит
    {
      const cn = currentChat(at('chat'), t);
      if (cn && cn.sp) {
        // настоящий разговор — шире облачко, в две строки
        const words = cn.text.split(' '), lines = [''];
        for (const w of words) (lines[lines.length - 1] + ' ' + w).trim().length > 34 && lines.length < 3 ? lines.push(w) : (lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + w).trim());
        pill(cn.sp.act.x * S, (cn.sp.act.y - 31) * S, cn.real ? lines : [cn.text], { bg: cn.real ? '#fffbe8f2' : '#ffffffe8', fg: '#14161f', bottom: true });
      }
    }
    // перетаскивание отдела: подсветка, куда встанет, и табличка у курсора
    if (dragDept && dragDept.moved) {
      const tg = dragDept.over && lay.depts.find((g) => g.name === dragDept.over);
      if (tg) {
        ctx.save();
        ctx.strokeStyle = tg.color;
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(tg.x * S + 2, tg.y * S + 2, tg.w * S - 4, tg.h * S - 4);
        ctx.restore();
      }
      const me = lay.depts.find((g) => g.name === dragDept.name);
      pill(dragDept.at.x * S, dragDept.at.y * S - 10, ['↔ ' + dragDept.name + (tg ? ' ⇄ ' + tg.name : '')], { bg: me ? me.color : '#9aa3b8', fg: '#14161f', bold: true });
    }
    // реплики тимлида и директора — поверх всего (таблички комнат не закрывают)
    try {
      drawPersonSays();
    } catch {}
    placeCard(false);
    drawFocus(t);
  }

  // ---------- фокус на выбранном агенте: затемнение, кольцо, стрелка, линия к карточке ----------
  function deptColor(i) {
    const g = lay && lay.depts.find((d) => d.idx.includes(i));
    return g && g.name ? g.color : '#6fa8dc';
  }
  function drawFocus(t) {
    if (!selPos || !card.classList.contains('on')) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { x, y, color } = selPos, hy = y - 16 * S;
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,20,.42)';
    ctx.beginPath();
    ctx.rect(0, 0, artW * S, artH * S);
    ctx.ellipse(x, hy, 28 * S, 28 * S, 0, 0, Math.PI * 2);
    ctx.fill('evenodd');
    const p = (t * 1.6) % 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 1 - p * 0.7;
    ctx.beginPath();
    ctx.ellipse(x, y, (11 + p * 5) * S, (3.5 + p * 1.5) * S, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // стрелка над головой
    const ay = y - 38 * S - (Math.floor(t * 3) % 2) * 3;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - 9, ay - 12);
    ctx.lineTo(x + 9, ay - 12);
    ctx.lineTo(x, ay);
    ctx.closePath();
    ctx.fill();
    // линия от карточки к агенту
    const cx0 = card.offsetLeft, cy0 = card.offsetTop, cw = card.offsetWidth, ch = card.offsetHeight;
    const px = Math.max(cx0, Math.min(x, cx0 + cw)), py = Math.max(cy0, Math.min(hy, cy0 + ch));
    if (Math.hypot(px - x, py - hy) > 30) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -t * 30;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x + Math.sign(px - x) * 16 * S * (Math.abs(px - x) > Math.abs(py - hy) ? 1 : 0), hy + Math.sign(py - hy) * 18 * S * (Math.abs(px - x) > Math.abs(py - hy) ? 0 : 1));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Карточка встаёт рядом с агентом, не закрывая его: справа, слева, снизу или сверху — где меньше перекрытие
  let cardAt = null;
  const phoneUI = () => window.innerWidth <= 700;
  const lsJ = (k) => {
    try {
      return JSON.parse(lsGet(k) || 'null');
    } catch {
      return null;
    }
  };
  let cardPin = lsJ('agentOffice.cardPin'); // { x, y } — место на экране
  let cardSize = lsJ('agentOffice.cardSize'); // { w, h }
  function placeCard(force) {
    // на телефоне карточка — шторка снизу во всю ширину (CSS), позицию у агента не считаем
    if (phoneUI() || mobileMode) {
      if (card.style.left || card.style.top || card.style.maxHeight) card.style.left = card.style.top = card.style.maxHeight = '';
      return;
    }
    if (card.classList.contains('editing') || card.classList.contains('boss')) card.style.maxHeight = '';
    if (!selPos || !card.classList.contains('on') || card.classList.contains('editing')) return;
    // карточка не длиннее видимой области — иначе у офиса появляется прокрутка и всё дёргается
    const maxH = Math.max(200, wrap.clientHeight - 16) + 'px';
    if (card.style.maxHeight !== maxH) card.style.maxHeight = maxH;
    const W = card.offsetWidth, H = card.offsetHeight, G = 18;
    const vw = wrap.clientWidth, top0 = wrap.scrollTop, vh = wrap.clientHeight;
    // карточку перетащили — стоит там, где оставили (на экране, не у агента)
    if (cardPin) {
      const px = Math.max(4, Math.min(vw - Math.min(W, vw - 8) - 4, cardPin.x)), py = Math.max(4, Math.min(Math.max(4, vh - Math.min(H, vh - 8) - 4), cardPin.y));
      card.style.left = Math.round(px) + 'px';
      card.style.top = Math.round(top0 + py) + 'px';
      return;
    }
    const { x, y } = selPos;
    // вся подсвеченная область вокруг агента должна остаться открытой
    const box = { x0: x - 27 * S, x1: x + 27 * S, y0: y - 44 * S, y1: y + 15 * S };
    const clamp = (c) => ({
      x: Math.max(8, Math.min(vw - W - 8, c.x)),
      y: H > vh - 16 ? top0 + 8 : Math.max(top0 + 8, Math.min(top0 + vh - H - 8, c.y)),
    });
    const overlap = (c) =>
      Math.max(0, Math.min(c.x + W, box.x1) - Math.max(c.x, box.x0)) * Math.max(0, Math.min(c.y + H, box.y1) - Math.max(c.y, box.y0));
    if (!force && cardAt) {
      const keep = clamp(cardAt);
      if (overlap(keep) === 0 && Math.abs(keep.x - cardAt.x) < 1 && Math.abs(keep.y - cardAt.y) < 1) return;
    }
    const mid = y - 16 * S - H / 2;
    const cands = [
      { x: box.x1 + G, y: mid },
      { x: box.x0 - G - W, y: mid },
      { x: x - W / 2, y: box.y1 + G },
      { x: x - W / 2, y: box.y0 - G - H },
    ].map(clamp);
    let best = cands[0], bestO = Infinity;
    for (const c of cands) {
      const o = overlap(c);
      if (o < bestO) (best = c), (bestO = o);
    }
    cardAt = best;
    card.style.left = Math.round(best.x) + 'px';
    card.style.top = Math.round(best.y) + 'px';
  }

  // портрет агента в шапке карточки — тем же рисованием, что и в офисе
  function sprite(cvs, scale, draw) {
    const c2 = cvs.getContext('2d');
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.clearRect(0, 0, cvs.width, cvs.height);
    const saved = ctx;
    ctx = c2;
    try {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.imageSmoothingEnabled = false;
      draw();
    } finally {
      ctx = saved;
    }
  }
  function drawAvatar(cvs, look) {
    sprite(cvs, cvs.width / 24, () => drawChar(12, 35, { ...look, noBlink: true }, 'stand', 0));
  }
    function nameLines(a, maxW) {
    const n = nick(a);
    if (!n) return wrapName(a.name, maxW);
    ctx.font = '11px ' + font;
    return [cut(n, maxW), cut(a.name, maxW)];
  }

  // ---------- данные и события ----------
  function renderStats() {
    const n = { busy: 0, waiting: 0, idle: 0 };
    let subs = 0, meet = 0;
    for (const a of agents) {
      n[a.status]++;
      subs += (a.subs || []).length;
      if (inMeeting(a)) meet++;
    }
    stats.textContent = '';
    const add = (color, label, count, hot) => {
      const chip = document.createElement('span');
      chip.className = 'chip' + (hot ? ' hot' : '');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = color;
      const b = document.createElement('b');
      b.textContent = count;
      chip.title = label + ': ' + count;
      chip.append(dot, Object.assign(document.createElement('span'), { className: 'lb', textContent: label + ' ' }), b);
      stats.append(chip);
    };
    if (!agents.length) {
      stats.append(document.createTextNode('В офисе пока только директор. '));
      const hire = mk('button', 'chip', 'Нанять сотрудника');
      hire.addEventListener('click', () => openHire());
      stats.append(hire);
      setBadge(0);
      return renderVersion();
    }
    add(COL.busy, 'Работают', n.busy);
    add(COL.waiting, 'Ждут тебя', n.waiting, n.waiting > 0);
    add(COL.idle, 'Отдыхают', n.idle);
    const unread = agents.filter((a) => a.unread);
    setBadge(n.waiting + unread.length);
    if (unread.length) {
      const chip = document.createElement('button');
      chip.className = 'chip unreadchip';
      chip.append('📬 ', Object.assign(document.createElement('span'), { className: 'lb', textContent: 'Не проверено: ' }), String(unread.length));
      chip.title = 'Закончили, а ты ещё не смотрел: ' + unread.map((a) => nick(a) || a.name).join(', ') + '. Клик — по очереди открыть их окна.';
      chip.addEventListener('click', () => {
        const i = unread.findIndex((a) => a.id === selected);
        select(unread[(i + 1) % unread.length].id);
      });
      stats.append(chip);
    }
    if (meet) add('#9fb4d9', 'В переговорке', meet), stats.lastChild.classList.add('meetc');
    if (subs) add('#ffffff', 'Субагентов', subs), stats.lastChild.classList.add('subsc');
    // счётчики перерисованы с нуля — сразу возвращаем название, лимиты и кнопки, иначе полоса мигает
    renderVersion();
  }

  // ---------- номер сборки ----------
  let version = null; // { running, latest, browser }
  // старые сборки (до 0.10.0) не пишут свою версию — значит, в окне что-то совсем старое
  const newer = (a, b) => {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  // ---------- панель «Оформление» ----------
  const themeBtn = document.createElement('button');
  themeBtn.className = 'themebtn';
  themeBtn.textContent = '🎨 Оформление';
  const themePanel = document.createElement('div');
  themePanel.id = 'theme';
  document.body.append(themePanel);
  themeBtn.addEventListener('click', () => {
    themePanel.classList.toggle('on');
    renderTheme();
  });
  function themeRow(label, cls) {
    const row = document.createElement('div');
    row.className = 'tr';
    const l = document.createElement('div');
    l.className = 'tl';
    l.textContent = label;
    const box = document.createElement('div');
    box.className = cls;
    row.append(l, box);
    themePanel.append(row);
    return box;
  }
  function chip(box, text, onClick, swatch) {
    const b = document.createElement('button');
    if (swatch) {
      const sw = document.createElement('span');
      sw.className = 'swc';
      sw.style.background = swatch;
      b.append(sw);
    }
    b.append(text);
    b.addEventListener('click', onClick);
    box.append(b);
    return b;
  }
  const themeButtons = [];
  let officeInput = null;
  // название офиса — в верхней строке и заголовке вкладки
  const officeTitle = document.createElement('b');
  officeTitle.className = 'oname';
  function renderOfficeName() {
    officeTitle.textContent = '🏢 ' + officeName();
    document.title = officeName();
    if (officeInput && document.activeElement !== officeInput) officeInput.value = office.name || '';
  }
  let lightInputs = null; // поля «гасим в / включаем в»
  let cityInput = null;
  (function buildTheme() {
    const head = document.createElement('div');
    head.className = 'th';
    const title = document.createElement('b');
    title.textContent = 'Оформление офиса';
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Закрыть';
    x.addEventListener('click', () => themePanel.classList.remove('on'));
    head.append(title, x);
    themePanel.append(head);
    const nameBox = themeRow('Название офиса', 'nmrow');
    officeInput = document.createElement('input');
    officeInput.maxLength = 32;
    officeInput.placeholder = 'Офис агентов';
    officeInput.addEventListener('input', () => setOffice({ ...office, name: officeInput.value }));
    nameBox.append(officeInput);
    const pre = themeRow('Готовые', 'ch');
    for (const [name, o] of PRESETS)
      themeButtons.push([chip(pre, name, () => setOffice({ ...o, name: office.name, layout: office.layout, light: office.light, deco: [...o.deco] })), () => sameOffice(o)]);
    const walls = themeRow('Стены', 'ch');
    WALLS.forEach((w, i) => themeButtons.push([chip(walls, w.name, () => setOffice({ ...office, wall: i }), w.c), () => office.wall === i]));
    const floors = themeRow('Пол', 'ch');
    FLOORS.forEach((f, i) => themeButtons.push([chip(floors, f, () => setOffice({ ...office, floor: i })), () => office.floor === i]));
    const rugs = themeRow('Ковёр', 'sw');
    RUGS.forEach((r, i) => {
      const b = document.createElement('button');
      b.style.background = r[1];
      b.title = 'Ковёр ' + (i + 1);
      b.addEventListener('click', () => setOffice({ ...office, rug: i }));
      rugs.append(b);
      themeButtons.push([b, () => office.rug === i]);
    });
    // свет: режим и часы
    const lightRow = themeRow('Свет в офисе', 'ch');
    const LM = [['auto', 'По времени'], ['on', 'Всегда горит'], ['off', 'Выключен']];
    const curLight = () => office.light || { mode: 'auto', off: '20:00', on: '07:00' };
    for (const [m, label] of LM) themeButtons.push([chip(lightRow, label, () => setOffice({ ...office, light: { ...curLight(), mode: m } })), () => curLight().mode === m]);
    const hours = themeRow('Гасим и включаем', 'lhours');
    const tOff = document.createElement('input'), tOn = document.createElement('input');
    tOff.type = tOn.type = 'time';
    const save = () => setOffice({ ...office, light: { ...curLight(), mode: 'auto', off: tOff.value || '20:00', on: tOn.value || '07:00' } });
    tOff.addEventListener('change', save);
    tOn.addEventListener('change', save);
    hours.append(document.createTextNode('гасим в '), tOff, document.createTextNode(' · включаем в '), tOn);
    lightInputs = [tOff, tOn];
    const wRow = themeRow('Погода за окном', 'lhours');
    const city = document.createElement('input');
    city.placeholder = 'город, например Москва';
    city.maxLength = 40;
    city.addEventListener('change', () => {
      setOffice({ ...office, city: city.value.trim() });
      weatherNow = null;
      setTimeout(() => vscode.postMessage({ type: 'weather' }), 600);
    });
    wRow.append(city, document.createTextNode(' пусто — выключено; название города уйдёт в open-meteo.com'));
    cityInput = city;
    const talkRow = themeRow('Разговоры на кухне', 'ch');
    themeButtons.push([chip(talkRow, 'Включены (Haiku)', () => setOffice({ ...office, talks: true })), () => office.talks !== false]);
    themeButtons.push([chip(talkRow, 'Выключены', () => setOffice({ ...office, talks: false })), () => office.talks === false]);
    const deco = themeRow('Украшения', 'ch');
    for (const [k, label] of DECOS)
      themeButtons.push([
        chip(deco, label, () => setOffice({ ...office, deco: has(k) ? office.deco.filter((d) => d !== k) : [...office.deco, k] })),
        () => has(k),
      ]);
  })();
  function sameOffice(o) {
    return o.wall === office.wall && o.floor === office.floor && o.rug === office.rug &&
      o.deco.length === office.deco.length && o.deco.every((d) => office.deco.includes(d));
  }
  function renderTheme() {
    for (const [b, isOn] of themeButtons) b.classList.toggle('on', isOn());
    if (cityInput && document.activeElement !== cityInput) cityInput.value = office.city || '';
    if (lightInputs) {
      const l = office.light || {};
      if (document.activeElement !== lightInputs[0]) lightInputs[0].value = l.off || '20:00';
      if (document.activeElement !== lightInputs[1]) lightInputs[1].value = l.on || '07:00';
      lightInputs[0].parentNode.style.opacity = !l.mode || l.mode === 'auto' ? '1' : '.45';
    }
    renderOfficeName();
  }
  let officeTimer = null;
  function setOffice(o) {
    office = o;
    bgKey = '';
    last = 0;
    renderTheme();
    clearTimeout(officeTimer);
    officeTimer = setTimeout(() => {
      officeTimer = null;
      vscode.postMessage({ type: 'saveOffice', office });
    }, 300);
  }
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'office') return;
    if (ev.data.data) officeLoaded = true;
    if (officeTimer || layoutTimer) return;
    const o = ev.data.data;
    if (!o || JSON.stringify(o) === JSON.stringify(office)) return;
    office = o;
    bgKey = '';
    renderTheme();
  });

  const limitsEl = document.createElement('span');
  limitsEl.className = 'limits';
  function untilText(sec) {
    if (!sec) return '';
    const ms = sec * 1000 - Date.now();
    if (ms <= 0) return 'уже сбросился';
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    const at = new Date(sec * 1000);
    const when = at.toDateString() === new Date().toDateString() ? at.toTimeString().slice(0, 5) : at.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + at.toTimeString().slice(0, 5);
    return 'сброс через ' + (h >= 24 ? Math.floor(h / 24) + ' д ' + (h % 24) + ' ч' : h ? h + ' ч ' + m + ' мин' : m + ' мин') + ' (' + when + ')';
  }
  // панель «Лимиты подписки»: что есть что, сколько израсходовано, когда сброс
  const limPanel = document.createElement('div');
  limPanel.id = 'limpanel';
  document.body.append(limPanel);
  limitsEl.addEventListener('click', () => {
    limPanel.classList.toggle('on');
    renderLimits();
  });
  function limitLines() {
    return limitWindows().map((w) => {
      const used = typeof w.utilization === 'number' ? Math.round(w.utilization * 100) : null;
      return { w, used, title: LIMIT_TITLES[w.key] || limitName(w.key), reset: w.resetsAt ? untilText(w.resetsAt) : '' };
    });
  }
  function renderLimPanel() {
    limPanel.textContent = '';
    const head = document.createElement('div');
    head.className = 'lh';
    const b = document.createElement('b');
    b.textContent = 'Лимиты подписки Claude';
    const x = document.createElement('button');
    x.textContent = '×';
    x.addEventListener('click', () => limPanel.classList.remove('on'));
    head.append(b, x);
    limPanel.append(head);
    for (const { w, used, title, reset } of limitLines()) {
      const box = document.createElement('div');
      box.className = 'lbox';
      const t = document.createElement('div');
      t.className = 'lt';
      t.textContent = title;
      const bar = document.createElement('div');
      bar.className = 'lbar';
      const fill = document.createElement('div');
      fill.style.width = Math.max(2, Math.min(100, used || 0)) + '%';
      fill.className = used >= 90 ? 'red' : used >= 70 ? 'yellow' : '';
      bar.append(fill);
      const n = document.createElement('div');
      n.className = 'ln';
      n.textContent = 'Израсходовано ' + (used === null ? '?' : used + '%') + ' · осталось ' + (used === null ? '?' : Math.max(0, 100 - used) + '%') + (reset ? ' · ' + reset : '');
      box.append(t, bar, n);
      if (LIMIT_HINTS[w.key]) {
        const h = document.createElement('div');
        h.className = 'lhint';
        h.textContent = LIMIT_HINTS[w.key];
        box.append(h);
      }
      limPanel.append(box);
    }
    // кто тратит сегодня: доли по оценке API-цен (у подписки денег нет, пропорции те же) и контекст на шаг
    const spend = agents.filter((a) => a.id !== '__boss' && a.stats && a.stats.cost > 0).sort((x, y) => y.stats.cost - x.stats.cost);
    const total = spend.reduce((s2, a) => s2 + a.stats.cost, 0);
    if (total > 0) {
      const box = document.createElement('div');
      box.className = 'lbox spend';
      box.append(mk('div', 'lt', 'Кто тратит сегодня'));
      for (const a of spend.slice(0, 8)) {
        const st = a.stats, share = st.cost / total;
        const row = document.createElement('div');
        row.className = 'srow';
        const heavy = st.ctx >= HEAVY_CTX;
        const nm = mk('span', 'sn', (nick(a) || a.name) + (/sonnet/.test(st.model) ? ' · S' : /haiku/.test(st.model) ? ' · H' : ''));
        const bar = document.createElement('span');
        bar.className = 'sbar';
        const f = document.createElement('i');
        f.style.width = Math.max(2, Math.round(share * 100)) + '%';
        bar.append(f);
        const n = mk('span', 'sv', Math.round(share * 100) + '%');
        const c = mk('span', 'sc' + (heavy ? ' heavy' : ''), (heavy ? '📚 ' : '') + fmtTok(st.ctx));
        c.title = 'Память сейчас ' + fmtTok(st.ctx) + ', в среднем ' + fmtTok(st.ctxAvg) + ' на шаг · шагов сегодня ' + st.steps;
        row.append(nm, bar, n, c);
        row.addEventListener('click', () => { limPanel.classList.remove('on'); select(a.id); });
        box.append(row);
      }
      const heavyN = spend.filter((a) => a.stats.ctx >= HEAVY_CTX).length;
      box.append(mk('div', 'lhint', 'Доля — сколько из сегодняшнего расхода всех агентов ушло на этого. Справа — сколько памяти (истории) агент перечитывает на каждом шаге: больше ' + fmtTok(HEAVY_CTX) + ' — дорого (📚), такому лучше сжать историю или передать дела.' + (heavyN ? ' Сейчас с раздутой историей: ' + heavyN + '.' : '')));
      limPanel.append(box);
    }
    const foot = document.createElement('div');
    foot.className = 'lhint';
    foot.textContent = 'Это общие лимиты твоей подписки — сразу на всех агентов. Когда полоска доходит до 100%, агенты встают до сброса. ' +
      'Кофемашина в офисе показывает то же: зёрна кончаются вместе с лимитом на 5 часов. Обновлено ' + dur(Date.now() - limits.at) + ' назад.';
    limPanel.append(foot);
  }
  function renderLimits() {
    limitsEl.textContent = '';
    const ws = limitWindows();
    if (!ws.length) return;
    const icon = document.createElement('span');
    icon.textContent = '⚡';
    limitsEl.append(icon);
    const tipLines = [];
    for (const { w, used, title, reset } of limitLines()) {
      const chip = document.createElement('span');
      chip.className = 'lim' + (used >= 90 || (w.status && w.status !== 'allowed') ? ' red' : used >= 70 ? ' yellow' : '');
      chip.textContent = limitName(w.key) + ' — ' + (used === null ? '?' : used + '%');
      limitsEl.append(chip);
      tipLines.push(title + ': израсходовано ' + (used === null ? '?' : used + '%') + (reset ? ', ' + reset : ''));
    }
    if (limPanel.classList.contains('on')) renderLimPanel();
    tipLines.push('Клик — подробнее');
    const out = ws.find((w) => (w.status && w.status !== 'allowed') || w.utilization >= 1);
    if (out) {
      const b = document.createElement('span');
      b.className = 'lim out';
      b.textContent = '⛔ ' + limitName(out.key) + ' исчерпан · ' + untilText(out.resetsAt);
      limitsEl.append(b);
    }
    limitsEl.title = tipLines.join('\n') + '\nОбновлено ' + dur(Date.now() - limits.at) + ' назад';
  }
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'limits' || !ev.data.data) return;
    limits = ev.data.data;
    renderLimits();
  });
  setInterval(() => limits && renderLimits(), 30000);

  // бейдж на иконке офиса (Dock на Mac, домашний экран iPhone): сколько ждёт меня — «Ждут тебя» + «Не проверено».
  // Badging API: Safari-приложения macOS 14+/iOS 16.4+ (на iPhone — при разрешённых уведомлениях), Chrome/Edge PWA.
  let badgeN = -1;
  function setBadge(cnt) {
    if (cnt === badgeN) return;
    badgeN = cnt;
    try {
      if ('setAppBadge' in navigator) cnt > 0 ? navigator.setAppBadge(cnt).catch(() => {}) : navigator.clearAppBadge().catch(() => {});
    } catch {}
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = (cnt > 0 ? '(' + cnt + ') ' : '') + base; // и во вкладке браузера
  }
  function renderVersion() {
    if (officeTitle.parentNode !== stats) stats.prepend(officeTitle);
    if (limitsEl.parentNode !== stats) stats.append(limitsEl);
    if (tools.parentNode !== stats) stats.append(tools);
    let el = moreMenu.querySelector('.ver');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ver';
      moreMenu.append(el);
    }
    if (!version) return (el.textContent = '');
    const { running, latest, browser } = version;
    const stale = latest && (!running || newer(latest, running));
    // в браузере устаревшее расширение мешает только вставке команд — не кричим, а подписываем
    el.classList.toggle('stale', !!stale && !browser);
    if (typeof moreBtn !== 'undefined') moreBtn.textContent = (stale && !browser ? '⚠ ' : '☰ ') + 'Ещё';
    if (browser) el.textContent = 'v' + latest;
    else el.textContent = stale ? '⚠ окно на ' + running + ', собрана ' + latest + ' — перезагрузи окно' : 'сборка ' + running;
    el.title =
      'Офис (браузер/панель): ' + (latest || '?') + '\nРасширение в окне VS Code: ' + (running || 'старее 0.10.0') +
      (stale ? '\nКнопке «Во вкладку» нужна перезагрузка окна VS Code; «Отправить» работает и так.' : '');
  }
  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'version') {
      version = ev.data;
      renderVersion();
    }
  });

  let rawList = [], rawNow = 0;
  function busyAt(id, t) {
    const h = history && history.agents.find((x) => x.id === id);
    return !!(h && h.spans.some((sp) => t >= sp[0] - 30000 && t <= sp[1] + 30000));
  }
  function setAgents(list, serverNow) {
    rawList = list;
    rawNow = serverNow;
    // «Без отдела» не показываем: сессии без отдела — чаты приложения, вкладки, разовые запуски
    list = list.filter((a) => a.group);
    if (replayT) list = list.map((a) => ({ ...a, status: busyAt(a.id, replayT) ? 'busy' : 'idle', since: replayT, meet: null, subs: [], tool: null, mcp: null, asleep: false }));
    // фоновые агенты: у них нет вкладки VS Code, откуда берётся «не смотрел» — считаем сами:
    // закончил (idle) и ответил позже, чем ты последний раз открывал его карточку.
    // Точка отсчёта для тех, кого ещё ни разу не открывали, — первый раз, когда офис их увидел (в браузере).
    if (!replayT)
      for (const a of list) {
        if (a.kind !== 'bg' || a.unread) continue;
        const at = (a.reply && a.reply.at) || 0;
        let base = 0;
        try {
          base = Number(localStorage.getItem('aoSeen:' + a.id)) || 0;
          if (!base) localStorage.setItem('aoSeen:' + a.id, String((base = at || Date.now())));
        } catch {
          base = at;
        }
        a.unread = a.status === 'idle' && !a.asleep && at > Math.max(base, (people[a.id] || {}).seenAt || 0);
      }
    for (const a of list)
      if (a.unread) {
        const seenAt = (people[a.id] || {}).seenAt || 0;
        if (seenAt >= ((a.reply && a.reply.at) || 0)) a.unread = false;
        if (a.quiet) a.unread = false; // пустой прогон по расписанию («[тихо] …») — не просим проверять
        if (!a.needsYou) a.unread = false; // «проверь» — только когда ответ ждёт владельца: «[нужен ты]» или вопрос в конце
      }
    clockSkew = serverNow - Date.now();
    if (gotData && !replayT)
      for (const a of list) {
        const was = prevStatus.get(a.id);
        if (was === 'busy' && a.status === 'idle') {
          cheers.set(a.id, { until: performance.now() + 4500, burst: true });
          SFX.done();
        }
        if (a.status === 'waiting' && was && was !== 'waiting') notifyWaiting(a);
      }
    prevStatus.clear();
    for (const a of list) prevStatus.set(a.id, a.status);
    if (!gotData) snap = true; // при открытии панели все сразу на местах
    // первые данные пришли — убираем экран загрузки (после первого кадра офиса, чтобы не мигнуло пустым)
    if (!gotData) {
      const boot = document.getElementById('boot');
      if (boot) requestAnimationFrame(() => requestAnimationFrame(() => (boot.classList.add('gone'), setTimeout(() => boot.remove(), 400))));
    }
    gotData = true;
    agents = list;
    if (typeof voiceSpeakCheck === 'function') voiceSpeakCheck();
    const ids = new Set(list.map((a) => a.id));
    for (const id of actors.keys()) if (!ids.has(id)) actors.delete(id);
    const fresh = [];
    for (const a of list)
      if (!actors.has(a.id)) {
        actors.set(a.id, { x: null, y: null, look: lookOf(a) });
        fresh.push(a.id);
      }
    for (const a of list) actors.get(a.id).look = lookOf(a);
    if (!replayT) syncLayout(list);
    const tnow = now();
    for (const a of list) if (a.mcp) {
      const s = stations.get(a.mcp);
      if (s) s.used = tnow;
      else stations.set(a.mcp, { used: tnow });
    }
    for (const [k, s] of stations) if (tnow - s.used > 15 * 60 * 1000) stations.delete(k);
    layout();
    // новички заходят от нижнего края, а не возникают за столом
    if (!snap) for (const id of fresh) Object.assign(actors.get(id), { x: artW / 2, y: artH + 10 });
    renderStats();
    renderVersion();
    showTip();
    if (selected && selected !== '__boss' && !agents.some((a) => a.id === selected)) selected = null;
    renderCard();
  }

  function hitId(ev) {
    const r = cv.getBoundingClientRect();
    const x = (ev.clientX - r.left) / S, y = (ev.clientY - r.top) / S;
    for (let k = hits.length - 1; k >= 0; k--) {
      const h = hits[k];
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h.id;
    }
    return null;
  }
  function hit(ev) {
    const id = hitId(ev);
    return id ? agents.find((a) => a.id === id) || null : null;
  }
  function line(cls, text) {
    const d = document.createElement('div');
    if (cls) d.className = cls;
    d.textContent = text;
    return d;
  }
  function showTip() {
    const isCat = hover === '__cat', isBoss = hover === '__boss', isLim = hover === '__limits';
    const isDept = hover && hover.startsWith('__dept:'), isFiles = hover && hover.startsWith('__files:');
    const isZen = hover === '__zen', isShip = hover === '__ship', isBowl = hover === '__bowl', isWater = hover && hover.startsWith('__water:');
    if (hover && hover.startsWith('__plan:') && mouse) {
      const pa = agents.find((x) => x.id === hover.slice(7)), pl = pa && pa.stats && pa.stats.plan;
      if (pl) {
        tip.textContent = '';
        tip.append(line('t', '📋 ' + (nick(pa) || pa.name) + ' · план ' + pl.done + '/' + pl.total), line('', pl.done === pl.total ? 'всё сделано' : 'сейчас: ' + (pl.current || 'шаги ещё не начаты')), line('m', 'нажми — открыть план'));
        return placeTip();
      }
    }
    if (hover === '__cal' && mouse) return calTip();
    if (hover === '__inbox' && mouse) {
      const n = inboxItems().length;
      tip.textContent = '';
      tip.append(line('t', '📨 Обращения ко мне'), line('', n ? 'Ждут твоего ответа: ' + n : 'Сейчас никто не ждёт'), line('m', 'нажми — открыть и ответить'));
      return placeTip();
    }
    if ((hover === '__party' || hover === '__partyEnd') && mouse) {
      tip.textContent = '';
      if (hover === '__partyEnd') return tip.append(line('t', '✕ Распустить праздник'), line('m', 'все вернутся к обычным делам')), placeTip();
      tip.append(line('t', partyOn() ? '🎉 Идёт праздник' : '🎉 Устроить праздник'), line('', partyOn() ? 'свободные танцуют на кухне, у всех колпачки; работающие работают' : '15 минут: свободные идут отмечать, торт и пицца на кухне, работа не прерывается'), line('m', partyOn() ? 'нажми — закончить' : 'нажми — начать'));
      return placeTip();
    }
    if (hover === '__board' && mouse) {
      tip.textContent = '';
      tip.append(line('t', '📋 Повестка'), line('m', 'нажми — тема, участники и о чём переписываются'));
      return placeTip();
    }
    if (hover === '__light' && mouse) {
      const l = office.light || {}, t = now(), dark = lightsOff(new Date(t));
      tip.textContent = '';
      tip.append(line('t', dark ? '🌙 Свет выключен' : '💡 Свет горит'));
      if (l.mode === 'on' || l.mode === 'off') tip.append(line('', l.mode === 'on' ? 'Режим: всегда горит' : 'Режим: всегда выключен'));
      else if (l.manual && t < l.manual.until) tip.append(line('', 'Вручную — до ' + hm(l.manual.until) + ', дальше по расписанию'));
      else tip.append(line('', 'По расписанию: гаснет в ' + (l.off || '20:00') + ', зажигается в ' + (l.on || '07:00')));
      tip.append(line('m', 'нажми — ' + (dark ? 'включить' : 'выключить')));
      return placeTip();
    }
    if (hover && hover.startsWith('__calag:') && mouse) {
      const ci = calData.items.find((i) => i.id === hover.slice(8));
      if (ci) {
        tip.textContent = '';
        tip.append(line('t', '📅 ' + ci.title), line('', dayTitle(ci.at) + ' ' + hm(ci.at) + ' · ' + CAL_ST[ci.state][1]), line('m', 'нажми — открыть в календаре'));
        return placeTip();
      }
    }
    if (hover === '__star' && mouse && paper && paper.star) {
      tip.textContent = '';
      const sa = starAgent();
      tip.append(line('t', '⭐ Сотрудник дня'), line('', sa ? (nick(sa) || sa.name) + (sa.group ? ' · отдел «' + sa.group + '»' : '') : paper.star.agent), line('', paper.star.why || ''), line('m', 'по сегодняшней газете (☰ Ещё → Газета)'));
      return placeTip();
    }
    if ((isBowl || isWater) && mouse) {
      tip.textContent = '';
      if (isBowl) {
        const f = catFood();
        tip.append(line('t', 'Миска Пикселя'), line('', f < 0.15 ? 'пусто — кот ждёт' : 'корма ' + Math.round(f * 100) + '%'), line('m', 'клик — насыпать корм'));
      } else {
        const id = hover.slice(8), fa = agents.find((x) => x.id === id), d = ageDays(id), th = thirst(id);
        tip.append(line('t', 'Цветок ' + (fa ? nick(fa) || fa.name : '')), line('', 'растёт ' + d + ' дн. · ' + (th > 2 ? 'вянет без воды!' : 'полит ' + (th < 1 ? 'сегодня' : Math.floor(th) + ' дн. назад'))), line('m', 'клик — полить'));
      }
      return placeTip();
    }
    const a = !isCat && !isBoss && !isLim && !isDept && !isFiles && !isZen && !isShip && hover && agents.find((x) => x.id === hover);
    if ((!a && !isCat && !isBoss && !isLim && !isDept && !isFiles && !isZen && !isShip) || !mouse) {
      tip.style.display = 'none';
      return;
    }
    tip.textContent = '';
    if (isCat) tip.append(line('t', 'Кот Пиксель'), line('m', 'живёт в офисе · клик — погладить'));
    else if (isZen) tip.append(line('t', 'Йога и медитация'), line('', 'свободные агенты иногда занимаются йогой; кто сжимает память (/compact) — медитирует'), line('m', 'кнопка «🧘 Сжать память» — в карточке агента'));
    else if (isShip) {
      const ev = shipEvents();
      tip.append(line('t', 'Отгрузка'), line('', 'коммиты — в почтовый ящик, выкатки — на табло'), line('', 'сегодня: выкаток ' + ev.filter((e) => e.kind === 'deploy').length + ', поломок ' + ev.filter((e) => e.ok === false).length), line('m', 'клик — журнал за день'));
    }
    else if (isDept) tip.append(line('t', 'Отдел «' + hover.slice(7) + '»'), line('m', 'клик — поручение всему отделу · тащи за табличку — поменять местами с другим отделом'));
    else if (isFiles) {
      const fa = agents.find((x) => x.id === hover.slice(8));
      tip.append(line('t', 'Бумаги на столе'), line('', fa && fa.stats ? 'сегодня правил ' + fa.stats.files + ' файл. (' + fa.stats.edits + ' правок)' : ''), line('m', 'клик — список файлов'));
    }
    else if (isLim) {
      tip.append(line('t', 'Табло лимитов'), line('m', 'столбики слева направо — остаток:'));
      for (const { used, title, reset } of limitLines()) tip.append(line('', title + ': осталось ' + (used === null ? '?' : 100 - used + '%') + (reset ? ' · ' + reset : '')));
      tip.append(line('m', 'клик — подробнее'));
    }
    else if (isBoss) tip.append(line('t', nick(BOSS) ? nick(BOSS) + ' · Директор' : 'Директор'), line('', 'относит твои задачи агентам'), line('m', 'клик — настроить'));
    else {
      // отдел — прямо в заголовке: одинаковых «Дизайнеров» в разных отделах иначе не различить
      tip.append(line('t', (nick(a) || a.name) + ' · ' + (a.group || 'без отдела')));
      if (nick(a) && nick(a) !== a.name) tip.append(line('m', 'вкладка: ' + a.name));
      tip.append(line('', statusText(a)));
      if (a.mcp || guestsOf(a).length) tip.append(line('', guestsOf(a).length ? 'советуется с ' + guestsOf(a).map((g) => (g === 'kimi' ? 'Kimi' : 'Codex')).join(' и ') : a.mcp === 'codex-imagegen' ? 'рисует картинку — рядом художник' : 'работает через MCP: ' + mcpLabel(a.mcp)));
      if (a.meet) tip.append(line('', 'в переговорке с ' + a.meet.with.join(', ') + (a.meet.note ? ' · ' + a.meet.note : '')));
      const subs = a.subs || [];
      if (subs.length) {
        tip.append(line('', 'субагенты (' + subs.length + '):'));
        for (const s of subs.slice(0, 6)) tip.append(line('m', '· ' + s.desc));
        if (subs.length > 6) tip.append(line('m', '· и ещё ' + (subs.length - 6)));
      }
      if (a.unread) tip.append(line('', '📬 закончил — ты ещё не смотрел результат'));
      const it = people[a.id] && people[a.id].intern;
      if (it) tip.append(line('', '🎓 стажёр · ' + internLeft(it)));
      for (const c of cronLines(a)) tip.append(line('', c.icon + ' ' + c.when + ' — ' + clip2(c.text, 60) + (c.next ? ' · дальше в ' + hhmm(c.next) : '')));
      const thx = people[a.id] && people[a.id].thanks;
      if (thx && thx.length && Date.now() - thx[thx.length - 1].at < 86400000) tip.append(line('', '💛 ' + thx[thx.length - 1].text));
      const ann = anniversary(a.id);
      if (ann) tip.append(line('', '🎈 сегодня ' + ann + ' мес. в офисе'));
      if (roleName(lookOf(a))) tip.append(line('m', roleName(lookOf(a))));
      if (a.stats) tip.append(line('', 'память: ' + Math.round((a.stats.ctx / a.stats.ctxMax) * 100) + '% · сегодня ' + fmtTok(a.stats.tokens) + ' токенов' + (a.stats.files ? ' · правил ' + a.stats.files + ' файл.' : '')));
      tip.append(line('m', 'папка ' + a.cwd.split('/').filter(Boolean).pop() + ' · клик — написать агенту'));
    }
    placeTip();
  }
  function placeTip() {
    tip.style.display = 'block';
    const maxX = wrap.scrollLeft + wrap.clientWidth - tip.offsetWidth - 6;
    let ty = mouse.y + 16;
    if (ty + tip.offsetHeight > wrap.scrollTop + wrap.clientHeight) ty = mouse.y - tip.offsetHeight - 10;
    tip.style.left = Math.max(4, Math.min(maxX, mouse.x + 12)) + 'px';
    tip.style.top = Math.max(4, ty) + 'px';
  }

  cv.addEventListener('mousemove', (ev) => {
    const id = hitId(ev);
    const a = id && id.startsWith('__') ? { id } : id ? agents.find((x) => x.id === id) : null;
    hover = a ? a.id : null;
    const r = wrap.getBoundingClientRect();
    mouse = { x: ev.clientX - r.left + wrap.scrollLeft, y: ev.clientY - r.top + wrap.scrollTop };
    cv.style.cursor = a ? 'pointer' : 'default';
    showTip();
  });
  cv.addEventListener('mouseleave', () => {
    hover = null;
    showTip();
  });
  // ---------- карточка агента: последний разговор и команда ----------
  const card = document.createElement('div');
  card.id = 'card';
  card.innerHTML =
    '<div class="head"><canvas class="ava" width="48" height="48"></canvas>' +
    '<div class="who"><div class="for">Задача для</div><b class="name"></b>' +
    '<div class="strow"><span class="dot"></span><span class="st"></span></div></div>' +
    '<button class="tabbtn" title="Открыть вкладку агента в VS Code. Если в поле есть текст — вставит его туда">↗ Вкладка</button><button class="ibtn" title="Перевести агента из фоновой в обычную сессию в Терминале: в ней пуш в main/master подтверждается в окне разрешений. Фоновое задание остановится, разговор сохранится">⇄ В обычную сессию</button><button class="thx" title="Сказать спасибо: на мониторе появится наклейка, а в газете — строчка. Текст берётся из поля ввода (или просто «Спасибо!»)">💛</button><button class="cfg" title="Имя и внешность">✎ Настроить</button><button class="x" title="Закрыть (Esc)">×</button></div>' +
    '<div class="meta"></div>' +
    '<div class="ask"></div>' +
    '<div class="edit"></div>' +
    '<div class="lbl">Ты</div><div class="you"></div>' +
    '<div class="lbl">Агент</div><div class="reply"></div>' +
    '<div class="sent"></div>' +
    '<div class="chat"></div>' +
    '<div class="files"></div>' +
    '<textarea rows="3" placeholder="Команда агенту… @ — упомянуть коллегу. Enter — отправить, Shift+Enter — новая строка. Файлы и картинки — бросай сюда или Cmd+V"></textarea>' +
    '<div class="row"><button class="stop" title="Остановить агента">⏹ Стоп</button><button class="zenbtn" title="Сжать память агента (/compact): откроется его вкладка с набранной командой — нажми Enter, а агент сходит помедитировать">🧘 Сжать память</button><button class="open">Открыть вкладку</button><button class="paste">Во вкладку</button><button class="cdx" title="Взять с собой Codex: к поручению добавится просьба работать в паре с Codex (MCP codex) — отдать ему поиск, вторую реализацию или ревью и сверить результат. Нажми ещё раз — выключить">🤝 Codex</button><button class="cdx kmi" title="Взять с собой Kimi: к поручению добавится просьба отдать разведку Kimi (MCP kimi, только чтение: код проекта или интернет). Данные уходят в Moonshot (Китай) — без данных клиентов и секретов. Можно вместе с Codex. Нажми ещё раз — выключить">🌙 Kimi</button><button class="later" title="Положить в очередь этого агента: возьмёт, когда закончит текущую (⌘⇧↵)">📋 После текущей</button><button class="send go">Поручить ↵</button></div>' +
    '<div class="pool"></div>' +
    '<div class="crons"></div>' +
    '<div class="skillsbox"></div>' +
    '<div class="hint">Поручение отнесёт Директор — агент получит его сразу, переходить в VS Code не нужно.</div>' +
    '<div class="stopask"><b>Остановить агента?</b>' +
    '<button class="soft">Попросить остановиться</button><span>Директор отнесёт «стоп»: агент закончит текущий шаг, напишет, на чём остановился, и будет ждать.</span>' +
    '<button class="hard">Выключить сразу</button><span>Процесс агента завершится мгновенно, команда на полпути оборвётся. Разговор сохранится — продолжить можно, открыв его вкладку.</span>' +
    '<button class="firehide">Убрать из офиса</button><span>Агент пропадёт из офиса, но его вкладка продолжит работать. Вернуть — в «👥 Кадры».</span>' +
    '<button class="fire">Уволить и выключить</button><span class="firehint">Процесс агента остановится и он уйдёт из офиса. Разговор останется в журнале; вернуть — в «👥 Кадры».</span>' +
    '<button class="cancel">Отмена</button></div>' +
    '<div class="result"></div>' +
    '<div class="drop">Отпусти — передать файлы</div>';
  wrap.append(card); // внутри офиса — карточка прокручивается вместе с ним и стоит рядом с агентом
  const q = (s) => card.querySelector(s);
  // портрет в шапке карточки (рисует lib/portraits); по нажатию — резюме
  const avaPic = Object.assign(document.createElement('img'), { className: 'ava avapic', alt: '', hidden: true });
  q('.ava').after(avaPic);
  avaPic.addEventListener('click', () => avaPic.src && !avaPic.hidden && openPortraitBig(avaPic.src, q('.name').textContent));
  // Телефон и планшет: карточка — экран чата как в мессенджере (в body, поверх офиса):
  // короткая шапка → лента → композер «＋ [Сообщение…] ↑». Остальное — в «ⓘ Об агенте» и в меню «＋».
  // Телефон (до 700px) — на весь экран; планшет (сенсорный, шире) — панель справа, офис виден.
  const extras = document.createElement('div');
  extras.className = 'extras';
  const EXTRA = ['.meta', '.pool', '.crons', '.skillsbox', '.hint'];
  const composer = document.createElement('div');
  composer.className = 'composer';
  const plusBtn = Object.assign(document.createElement('button'), { className: 'plus', type: 'button', textContent: '＋', title: 'Ещё: Стоп, + Codex, + Kimi, После текущей' });
  const infoBtn = Object.assign(document.createElement('button'), { className: 'info', type: 'button', textContent: 'ⓘ', title: 'Об агенте: память, очередь, повторы, скиллы' });
  plusBtn.addEventListener('click', () => card.classList.toggle('plusopen'));
  infoBtn.addEventListener('click', () => card.classList.toggle('infoopen'));
  let mobileMode = null;
  const isCoarse = () => (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || /[?&]touch\b/.test(location.search);
  // отправка как в мессенджерах: Enter — отправить, Shift+Enter — новая строка, ⌘/Ctrl+Enter — тоже отправить.
  // На телефоне/планшете Enter экранной клавиатуры — новая строка (отправка кнопкой ↑), как в Telegram.
  const isSendKey = (ev) => ev.key === 'Enter' && !ev.shiftKey && !ev.altKey && !ev.isComposing && ev.keyCode !== 229 && (ev.metaKey || ev.ctrlKey || !isCoarse());
  // компьютер: повторы, скиллы и подсказка — не под полем ввода, а в «ⓘ» в шапке (не мешают читать переписку)
  const dinfo = Object.assign(document.createElement('div'), { className: 'dinfo' });
  const dInfoBtn = Object.assign(document.createElement('button'), { className: 'dinfobtn', type: 'button', textContent: 'ⓘ', title: 'Об агенте: повторяющиеся задачи, скиллы, подсказки' });
  dInfoBtn.addEventListener('click', () => card.classList.toggle('dinfoopen'));
  const DINFO = ['.meta', '.crons', '.skillsbox', '.hint'];
  // «📄 Резюме»: строка в «ⓘ» (и на компьютере, и на телефоне) — открывает окно с биографией сотрудника
  const cvRow = Object.assign(document.createElement('button'), { className: 'cvrow', type: 'button' });
  cvRow.addEventListener('click', () => selected && openCv(selected));
  function desktopInfo() {
    dinfo.prepend(cvRow);
    q('.head').after(dinfo);
    for (const sel of DINFO) q(sel) && dinfo.append(q(sel));
    q('.head .x').before(dInfoBtn);
  }
  // телефон и планшет: свайп вправо закрывает чат (как «назад» в мессенджерах) — до крестика на большом экране тянуться неудобно.
  // Тянуть можно с любого места; не трогаем поле ввода, блоки кода (там своя прокрутка вбок) и меню.
  {
    let sw = null;
    card.addEventListener(
      'touchstart',
      (e) => {
        if (!mobileMode || !card.classList.contains('on') || card.classList.contains('editing') || e.touches.length !== 1) return (sw = null);
        if (e.target.closest('textarea, input, select, .codeblock pre, .mentions, .rz')) return (sw = null);
        const t = e.touches[0];
        sw = { x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, on: false };
      },
      { passive: true }
    );
    card.addEventListener(
      'touchmove',
      (e) => {
        if (!sw) return;
        const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
        if (!sw.on) {
          if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return (sw = null); // это прокрутка вверх-вниз
          if (dx < 14 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
          sw.on = true;
          card.style.transition = 'none';
        }
        e.preventDefault();
        sw.dx = Math.max(0, dx);
        card.style.transform = 'translateX(' + sw.dx + 'px)';
        card.style.opacity = String(1 - Math.min(0.35, sw.dx / card.offsetWidth / 2));
      },
      { passive: false }
    );
    const end = () => {
      if (!sw || !sw.on) return (sw = null);
      const fast = sw.dx / Math.max(1, performance.now() - sw.t) > 0.6; // смахнул быстро
      const close = sw.dx > card.offsetWidth * 0.33 || (fast && sw.dx > 40);
      card.style.transition = 'transform .18s ease-out, opacity .18s ease-out';
      card.style.transform = close ? 'translateX(100%)' : '';
      card.style.opacity = close ? '0' : '';
      sw = null;
      setTimeout(() => {
        card.style.transition = card.style.transform = card.style.opacity = '';
        if (close) select(null);
      }, 190);
    };
    card.addEventListener('touchend', end);
    card.addEventListener('touchcancel', end);
  }
  function applyPhoneLayout() {
    const phone = window.innerWidth <= 700, tablet = !phone && isCoarse() && window.innerWidth < 1200;
    const mode = phone ? 'phone' : tablet ? 'tablet' : '';
    document.body.classList.toggle('mchat', !!mode);
    document.body.classList.toggle('mphone', phone);
    document.body.classList.toggle('mtablet', tablet);
    if (mode === mobileMode) return;
    const wasMobile = !!mobileMode;
    const first = mobileMode === null;
    mobileMode = mode;
    if (!mode && first) desktopInfo();
    if (mode && !wasMobile) {
      dinfo.remove();
      dInfoBtn.remove();
      card.classList.remove('dinfoopen');
      document.body.append(card);
      q('.chat').after(extras);
      for (const sel of EXTRA) extras.append(q(sel));
      extras.prepend(cvRow);
      q('.row').before(composer);
      composer.append(plusBtn, q('textarea'), micBtn, q('.go'));
      q('textarea').rows = 1;
      q('textarea').dataset.ph = q('textarea').placeholder;
      q('textarea').placeholder = 'Сообщение…';
      q('.head .x').before(infoBtn);
    } else if (!mode && wasMobile) {
      wrap.append(card);
      q('.ask').before(q('.meta'));
      const row = q('.row');
      row.before(q('textarea'));
      q('textarea').rows = 3;
      if (q('textarea').dataset.ph) q('textarea').placeholder = q('textarea').dataset.ph;
      row.append(micBtn, q('.go'));
      row.after(q('.pool'));
      desktopInfo();
      composer.remove();
      extras.remove();
      infoBtn.remove();
      card.classList.remove('plusopen', 'infoopen');
    }
  }
  // поле растёт по мере набора: 1 строка → до 5 (при открытой клавиатуре — до 3)
  function growInput() {
    const ta = card.querySelector('textarea');
    if (!mobileMode || !ta) return (ta.style.height = '');
    ta.style.height = '0px';
    const lh = 22, max = (window.visualViewport && window.visualViewport.height < 500 ? 3 : 5) * lh + 14;
    ta.style.height = Math.max(40, Math.min(ta.scrollHeight + 2, max)) + 'px';
  }
  // ---------- 🎤 диктовка поручения ----------
  // Пишем WAV 16 кГц моно сами (Chrome даёт webm/opus, Safari — mp4: один путь на все браузеры),
  // сервер расшифровывает моделью через OpenRouter (числа цифрами). Нет ключа на сервере — распознаёт браузер (webkitSpeechRecognition).
  const micBtn = Object.assign(document.createElement('button'), { className: 'mic', type: 'button', textContent: '🎤', title: 'Надиктовать поручение: нажми, говори, нажми ещё раз (Esc — отмена)' });
  const MIC_MAX = 180, MIC_RATE = 16000;
  let mic = null; // { kind: 'wav'|'web', stop(), cancel(), t0 }
  let micServer = null; // есть ли ключ на сервере (GET /transcribe)
  fetch('transcribe').then((r) => r.json()).then((j) => (micServer = !!(j && j.server))).catch(() => (micServer = false));
  const micTa = () => card.querySelector('textarea');
  function micInsert(text) {
    text = String(text || '').trim();
    if (!text) return;
    const ta = micTa();
    const v = ta.value;
    ta.value = v + (v && !/\s$/.test(v) ? ' ' : '') + text;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    growInput();
    if (!mobileMode) ta.focus();
  }
  function micState(st, label) {
    micBtn.classList.toggle('rec', st === 'rec');
    micBtn.classList.toggle('busy', st === 'busy');
    micBtn.disabled = st === 'busy';
    micBtn.textContent = st === 'rec' ? '■ ' + (label || '0:00') : st === 'busy' ? '…' : '🎤';
    micBtn.title = st === 'rec' ? 'Идёт запись — нажми, чтобы закончить (Esc — отмена)' : st === 'busy' ? 'Расшифровываю…' : 'Надиктовать поручение: нажми, говори, нажми ещё раз (Esc — отмена)';
  }
  function micNote(text, bad) {
    const el = q('.result');
    if (!el) return;
    el.className = 'result ' + (bad ? 'bad' : 'wait');
    el.textContent = text;
  }
  const micTick = () => {
    if (!mic) return;
    const s = Math.floor((Date.now() - mic.t0) / 1000);
    micState('rec', Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
    if (s >= MIC_MAX) mic.stop();
    else setTimeout(micTick, 500);
  };
  function wavB64(samples, rate) {
    const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
    const str = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    str(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) { const v = Math.max(-1, Math.min(1, samples[i])); view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function downsample(src, from, to) {
    const ratio = from / to, out = new Float32Array(Math.floor(src.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const a = Math.floor(i * ratio), b = Math.min(src.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let k = a; k < b; k++) sum += src[k];
      out[i] = b > a ? sum / (b - a) : src[a] || 0;
    }
    return out;
  }
  // запись WAV → /transcribe
  async function micWav() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      return micNote('Нет доступа к микрофону — разреши его странице (значок слева от адреса)', true), micState('');
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx({ sampleRate: MIC_RATE });
    if (ctx.state === 'suspended') ctx.resume().catch(() => {}); // Safari/Chrome могут создать контекст на паузе
    const rate = ctx.sampleRate, chunks = [];
    const src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1), mute = ctx.createGain();
    node.onaudioprocess = (e) => {
      const inp = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(inp));
      let sum = 0;
      for (let i = 0; i < inp.length; i++) sum += inp[i] * inp[i];
      micBtn.style.setProperty('--lvl', Math.min(1, Math.sqrt(sum / inp.length) * 8).toFixed(2));
    };
    mute.gain.value = 0;
    src.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    const teardown = () => {
      node.onaudioprocess = null;
      node.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      micBtn.style.removeProperty('--lvl');
      mic = null;
    };
    mic = {
      kind: 'wav', t0: Date.now(),
      cancel() { teardown(); micState(''); micNote(''); },
      stop() {
        teardown();
        let n = 0;
        for (const c of chunks) n += c.length;
        if (n < rate / 2) return micState(''), micNote('Слишком коротко — нажми и говори', true);
        const all = new Float32Array(n);
        let at = 0;
        for (const c of chunks) all.set(c, at), (at += c.length);
        const out = rate > MIC_RATE ? downsample(all, rate, MIC_RATE) : all;
        micState('busy');
        micNote('Расшифровываю…');
        fetch('transcribe', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ base64: wavB64(out, Math.min(rate, MIC_RATE)), format: 'wav' }) })
          .then((r) => r.json())
          .then((j) => {
            micState('');
            if (!j || !j.ok) return micNote('Не расшифровал: ' + ((j && j.error) || 'нет ответа'), true);
            if (!j.text) return micNote('Речи не слышно — попробуй ещё раз', true);
            micNote('');
            micInsert(j.text);
          })
          .catch((e) => (micState(''), micNote('Не расшифровал: ' + e, true)));
      },
    };
    micNote('Говори — нажми ещё раз, чтобы закончить. Esc — отмена.');
    micTick();
  }
  // запасной путь без ключа: распознавание браузера (Chrome, Safari) — текст сразу в поле
  function micWeb() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return micNote('Этот браузер не умеет распознавать речь, а ключа OpenRouter на сервере нет', true);
    const r = new SR();
    r.lang = 'ru-RU';
    r.continuous = true;
    r.interimResults = true;
    const ta = micTa(), base = ta.value;
    let final = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) e.results[i].isFinal ? (final += e.results[i][0].transcript) : (interim += e.results[i][0].transcript);
      ta.value = base + (base && !/\s$/.test(base) ? ' ' : '') + (final + interim).trim();
      growInput();
    };
    r.onerror = (e) => micNote(e.error === 'not-allowed' ? 'Нет доступа к микрофону — разреши его странице' : 'Распознавание: ' + e.error, true);
    r.onend = () => {
      if (!mic) return;
      mic = null;
      micState('');
      micNote('');
      ta.value = base + (base && !/\s$/.test(base) ? ' ' : '') + final.trim();
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      growInput();
    };
    mic = { kind: 'web', t0: Date.now(), stop() { r.stop(); }, cancel() { mic = null; r.abort(); ta.value = base; micState(''); micNote(''); } };
    try {
      r.start();
    } catch (e) {
      mic = null;
      return micNote('Распознавание не запустилось: ' + e.message, true);
    }
    micNote('Говори — текст появится в поле. Нажми ещё раз, чтобы закончить.');
    micTick();
  }
  micBtn.addEventListener('click', () => {
    if (mic) return mic.stop();
    if (!window.isSecureContext || !navigator.mediaDevices) return micNote('Микрофон работает только по https или на localhost — открой офис по ссылке Tailscale', true);
    micServer === false ? micWeb() : micWav();
  });
  document.addEventListener('keydown', (ev) => ev.key === 'Escape' && mic && (ev.stopImmediatePropagation(), mic.cancel()), true);
  // ---------- 🎙 режим диктовки: слушаем, режем по паузе, локальный whisper, фраза уходит менеджеру ----------
  // Только на компьютере с офисом (микрофон требует localhost/https). Опасные слова — без автоотправки, только кнопкой.
  const VOICE_PAUSE = 1.6, VOICE_UNDO = 3, VOICE_IDLE_OFF = 5 * 60, VOICE_DANGER = /деплой|деплои|удали|влей|оплати/i;
  const voiceBtn = Object.assign(document.createElement('button'), { className: 'mic voice', type: 'button', textContent: '🎙', title: 'Режим диктовки: говори, текст копится черновиком, отправка менеджеру — кнопкой' });
  const voiceBar = Object.assign(document.createElement('div'), { id: 'voicebar', hidden: true });
  document.body.append(voiceBar);
  let voice = null; // { stop() }
  const voiceLog = []; // { el, text, st: 'wait'|'sent'|'cancel'|'fail'|'hold', timer }
  function voiceHead(text, cls) {
    let h = voiceBar.querySelector('.vhead');
    if (!h) {
      h = Object.assign(document.createElement('div'), { className: 'vhead' });
      voiceBar.prepend(h);
    }
    h.className = 'vhead ' + (cls || '');
    h.textContent = text;
  }
  // голосовой ответ менеджера: озвучка локальным VoiceStudio; озвучиваем только ответ на нашу голосовую отправку
  let voiceTalk = false; // по умолчанию выключено, пока не проверена история VoiceStudio
  try { voiceTalk = localStorage.getItem('voiceTalk') === '1'; } catch {}
  let voiceWait = null; // { since, until }
  let voicePlay = null; // { stop() }
  function voiceTalkStop() {
    if (voicePlay) voicePlay.stop();
    voicePlay = null;
  }
  async function voiceSpeak(text) {
    voiceTalkStop();
    let stopped = false, audio = null;
    const urls = [];
    voicePlay = { stop() { stopped = true; if (audio) audio.pause(); urls.forEach((u) => URL.revokeObjectURL(u)); voiceTalkBtn.classList.remove('talking'); } };
    const me = voicePlay;
    try {
      const pr = await (await fetch('voice/speak', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ text, plan: true }) })).json();
      if (!pr.ok || !pr.chunks.length) return;
      voiceTalkBtn.classList.add('talking');
      const get = (t) => fetch('voice/speak', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) }).then((r) => (r.ok && /audio/.test(r.headers.get('content-type') || '') ? r.blob() : null)).catch(() => null);
      let next = get(pr.chunks[0]);
      for (let i = 0; i < pr.chunks.length && !stopped; i++) {
        const blob = await next;
        if (stopped || !blob) break; // 503 «занято» и ошибки — молча пропускаем озвучку
        if (i + 1 < pr.chunks.length) next = get(pr.chunks[i + 1]);
        const u = URL.createObjectURL(blob);
        urls.push(u);
        audio = new Audio(u);
        await new Promise((res) => { audio.onended = audio.onerror = res; audio.play().catch(res); });
        URL.revokeObjectURL(u);
      }
      if (pr.more && !stopped) voiceHead('Менеджер: остальное — в чате', 'ok');
    } catch {}
    if (voicePlay === me) { voiceTalkBtn.classList.remove('talking'); voicePlay = null; }
  }
  function voiceSpeakCheck() {
    if (!voiceWait || !voiceTalk) return;
    if (Date.now() > voiceWait.until) return (voiceWait = null);
    const boss = agents.find((a) => a.name === 'Менеджер' || nick(a) === 'Менеджер');
    if (!boss || !boss.reply || !boss.reply.text || boss.reply.at <= voiceWait.since) return;
    voiceWait = null;
    voiceSpeak(boss.reply.text);
  }
  function voiceSend(it) {
    const boss = agents.find((a) => a.name === 'Менеджер' || nick(a) === 'Менеджер');
    const txt = '🎙 Голосом от владельца (расшифровка Whisper, возможны ослышки; если непонятно или опасно — переспроси): ' + it.text + (voiceTalk ? '\n\n(Ответ озвучат вслух: ответь коротко, 1–3 предложения, без кода, путей и ключей; подробности — отдельно в чате.)' : '');
    voiceWait = voiceTalk ? { since: Date.now(), until: Date.now() + 30 * 60 * 1000 } : null;
    if (!boss) {
      // Менеджер спит (процесс выключен) — кладём поручение в календарь офиса на сейчас: офис его разбудит и отдаст
      voiceSet(it, 'sent', 'Менеджер спит, бужу…');
      fetch('calendar', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'add', agent: 'Менеджер', at: new Date(Date.now() + 5000).toLocaleString('sv').slice(0, 16), title: 'Голосовое поручение от владельца', text: txt, by: 'владелец' }) })
        .then((r) => r.json())
        .then((j) => voiceSet(it, j && j.ok ? 'sent' : 'fail', j && j.ok ? 'Менеджер спал — разбужен, поручение у него' : 'не доставлено: ' + ((j && j.error) || 'ошибка')))
        .catch((e) => voiceSet(it, 'fail', 'не доставлено: ' + e));
      return;
    }
    const reqId = Date.now() * 100 + (++relaySeq % 100);
    voiceSet(it, 'sent', 'отправляю…');
    new Promise((resolve) => {
      relayWaiters.set(reqId, resolve);
      vscode.postMessage({ type: 'relay', reqId, id: boss.id, text: txt });
    }).then((m) => voiceSet(it, m.ok ? 'sent' : 'fail', m.ok ? 'отправлено менеджеру' : 'не доставлено: ' + (m.error || 'ошибка')));
  }
  function voiceSet(it, st, note) {
    clearInterval(it.timer);
    it.st = st;
    it.el.className = 'vitem ' + st;
    it.el.textContent = '';
    const mkb = (label, title, fn) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, title });
      b.addEventListener('click', fn);
      it.el.append(b);
    };
    if (st === 'edit') {
      const ta = Object.assign(document.createElement('textarea'), { className: 'vedit', value: it.text, rows: Math.min(8, Math.max(2, Math.ceil(it.text.length / 55))) });
      it.el.append(ta);
      setTimeout(() => ta.focus(), 0);
      const save = (go) => {
        const t = ta.value.trim();
        if (!t) return voiceSet(it, 'cancel', 'удалено');
        it.text = t;
        go ? voiceSend(it) : voiceSet(it, 'draft', 'черновик');
      };
      ta.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) (ev.preventDefault(), save(true));
        else if (ev.key === 'Escape') (ev.stopPropagation(), voiceSet(it, it.prev || 'draft', ''));
      });
      mkb('Отправить', 'Enter', () => save(true));
      mkb('В черновик', 'Сохранить, не отправляя', () => save(false));
      return;
    }
    it.el.append(Object.assign(document.createElement('span'), { className: 'vtxt', textContent: it.text }), Object.assign(document.createElement('span'), { className: 'vnote', textContent: note || '' }));
    const edit = () => ((it.prev = st), voiceSet(it, 'edit'));
    if (st === 'wait') {
      mkb('✎', 'Править текст (отправка остановится)', edit);
      mkb('✕', 'Не отправлять', () => voiceSet(it, 'cancel', 'удалено'));
    } else if (st === 'hold' || st === 'draft') {
      mkb('Отправить', st === 'hold' ? 'Есть опасное слово — отправляй руками' : 'Отправить менеджеру', () => voiceSend(it));
      mkb('✎', 'Править', edit);
      mkb('✕', 'Удалить', () => (it.el.remove(), voiceLog.splice(voiceLog.indexOf(it), 1)));
    } else if (st === 'fail' || st === 'cancel' || st === 'sent') {
      mkb('↻', st === 'sent' ? 'Отправить ещё раз' : 'Отправить', () => voiceSend(it));
      mkb('✎', 'Править и отправить заново', edit);
      mkb('🗑', 'Убрать из списка', () => (it.el.remove(), voiceLog.splice(voiceLog.indexOf(it), 1)));
    }
  }
  // добавить фразу в список: manual — набрана руками (уходит сразу, без отсчёта); иначе — голос
  function voiceAdd(text, manual) {
    if (!manual) {
      // фразы по паузам склеиваем в один черновик, пока он не отправлен
      const last = voiceLog[voiceLog.length - 1];
      if (last && (last.st === 'draft' || last.st === 'hold')) {
        last.text = (last.text + ' ' + text).trim();
        voiceBar.hidden = false;
        return voiceSet(last, VOICE_DANGER.test(last.text) ? 'hold' : 'draft', VOICE_DANGER.test(last.text) ? 'есть «деплой/удали/влей/оплати» — проверь перед отправкой' : 'черновик — отправь кнопкой'), last;
      }
    }
    const it = { text, st: 'wait', el: Object.assign(document.createElement('div'), { className: 'vitem wait' }) };
    voiceLog.push(it);
    while (voiceLog.length > 8) {
      const old = voiceLog.find((i) => i.st !== 'wait' && i.st !== 'edit' && i.st !== 'hold' && i.st !== 'draft');
      if (!old) break;
      old.el.remove();
      voiceLog.splice(voiceLog.indexOf(old), 1);
    }
    voiceBar.hidden = false;
    voiceBar.insertBefore(it.el, voiceBar.querySelector('.vman'));
    if (VOICE_DANGER.test(text)) return voiceSet(it, 'hold', 'есть «деплой/удали/влей/оплати» — только вручную'), it;
    if (voiceDraft && !manual) return voiceSet(it, 'draft', 'черновик — отправь кнопкой'), it;
    if (manual) return voiceSend(it), it;
    let left = VOICE_UNDO;
    voiceSet(it, 'wait', 'уйдёт через ' + left + ' с');
    it.timer = setInterval(() => {
      if (it.st !== 'wait') return clearInterval(it.timer);
      if (--left <= 0) return voiceSend(it);
      const n = it.el.querySelector('.vnote');
      if (n) n.textContent = 'уйдёт через ' + left + ' с';
    }, 1000);
    return it;
  }
  // нижняя панель: поле «написать вручную» и переключатель «не отправлять само»
  const voiceDraft = true; // отправка диктовки — только кнопкой
  const closeBtn = (title, fn) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'xclose', textContent: '✕', title });
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  voiceBar.append(closeBtn('Закрыть и выключить диктовку (неотправленный черновик останется)', () => { voiceTalkStop(); if (voice) voice.stop('Диктовка выключена'); voiceBar.hidden = !voiceLog.some((i) => ['draft', 'hold', 'edit'].includes(i.st)); }));
  const voiceOff = Object.assign(document.createElement('button'), { type: 'button', className: 'xoff', textContent: '⏹ Выключить диктовку' });
  voiceOff.addEventListener('click', () => { if (voice) voice.stop('Диктовка выключена'); voiceBar.hidden = true; });
  voiceBar.append(voiceOff);
  const voiceTalkBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'xoff vtalk' });
  const voiceTalkLabel = () => (voiceTalkBtn.textContent = voiceTalk ? '🔊 Менеджер отвечает голосом' : '🔇 Ответы без голоса', (voiceTalkBtn.title = voiceTalk ? 'Нажми, чтобы выключить озвучку (и остановить текущую)' : 'Включить голосовые ответы менеджера'));
  voiceTalkLabel();
  voiceTalkBtn.addEventListener('click', () => {
    voiceTalk = !voiceTalk;
    try { localStorage.setItem('voiceTalk', voiceTalk ? '1' : '0'); } catch {}
    if (!voiceTalk) (voiceWait = null, voiceTalkStop());
    voiceTalkLabel();
  });
  voiceBar.append(voiceTalkBtn);
  (function voiceTools() {
    const row = Object.assign(document.createElement('div'), { className: 'vman' });
    const ta = Object.assign(document.createElement('textarea'), { rows: 1, placeholder: 'Написать или вставить вручную — Enter отправит менеджеру', className: 'vedit' });
    ta.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && ta.value.trim()) (ev.preventDefault(), voiceAdd(ta.value.trim(), true), (ta.value = ''));
    });
    ta.addEventListener('input', () => (ta.rows = Math.min(6, Math.max(1, ta.value.split('\n').length))));
    const all = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Отправить черновик менеджеру' });
    all.addEventListener('click', () => voiceLog.filter((i) => i.st === 'draft').forEach(voiceSend));
    row.append(ta, all);
    voiceBar.append(row);
  })();
  function voicePhrase(text) {
    const va = voiceAnswer(text);
    if (va === 'danger' || va === 'many') {
      voiceHead(va === 'many' ? 'Открыто несколько вопросов — ответь кнопкой в 📋' : 'Тема с деньгами/продом/клиентами — отвечай кнопкой в 📋', 'bad');
      return;
    }
    if (va) {
      decAnswer(va.it, va.n, '', 'голосом').then((r) => voiceHead(r.ok ? 'Ответил: вариант ' + va.n + ' — ' + (va.it.opts.find((o) => o.n === va.n) || {}).text : 'Не вышло: ' + r.error, r.ok ? 'rec' : 'bad'));
      return;
    }
    if (/^\W*(отмена|отмени|отменить)\W*$/i.test(text)) {
      const last = [...voiceLog].reverse().find((i) => ['wait', 'hold', 'draft'].includes(i.st));
      if (last) voiceSet(last, 'cancel', 'отменено голосом');
      return;
    }
    voiceAdd(text, false);
  }
  function wavBlob(samples, rate) {
    const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
    const str = (at, s2) => { for (let i = 0; i < s2.length; i++) view.setUint8(at + i, s2.charCodeAt(i)); };
    str(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    str(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) { const v = Math.max(-1, Math.min(1, samples[i])); view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
    return new Blob([bytes], { type: 'audio/wav' });
  }
  async function voiceStart() {
    if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || !navigator.mediaDevices) {
      voiceBar.hidden = false;
      return voiceHead('Диктовка работает только на компьютере с офисом (localhost). С телефона — отдельным этапом.', 'bad');
    }
    voiceBar.hidden = false;
    voiceHead('Проверяю расшифровку…');
    const st = await fetch('voice/status').then((r) => r.json()).catch(() => null);
    if (!st || !st.binary || !st.model) return voiceHead('Расшифровка не установлена: ' + (!st ? 'офис не ответил' : !st.binary ? 'нет whisper-server' : 'нет модели') + '. Нужна установка.', 'bad');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      return voiceHead('Нет доступа к микрофону — разреши его странице', 'bad');
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx({ sampleRate: 16000 });
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const rate = ctx.sampleRate;
    const code = 'class V extends AudioWorkletProcessor{constructor(){super();this.b=[];this.n=0}process(i){const c=i[0]&&i[0][0];if(c){this.b.push(new Float32Array(c));this.n+=c.length;if(this.n>=1600){const o=new Float32Array(this.n);let a=0;for(const x of this.b){o.set(x,a);a+=x.length}this.b=[];this.n=0;this.port.postMessage(o,[o.buffer])}}return true}}registerProcessor("voice-tap",V)';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      return voiceHead('Не запустился захват звука: ' + (e.message || e), 'bad');
    } finally {
      URL.revokeObjectURL(url);
    }
    const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'voice-tap'), mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    // VAD по громкости: шумовой пол ползёт к минимуму, речь — заметно выше пола
    let floor = 0.004, speaking = false, quiet = 0, seg = [], segLen = 0, speechLen = 0, pre = [], preLen = 0, idle = 0;
    const queue = []; let busy = false;
    const pump = async () => {
      if (busy) return;
      busy = true;
      while (queue.length && voice) {
        const blob = queue.shift();
        voiceHead('🎙 расшифровываю…', 'busy');
        try {
          const j = await fetch('voice/transcribe', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'audio/wav' }, body: blob }).then((r) => r.json());
          if (j && j.ok && j.text) voicePhrase(j.text);
          else if (j && !j.ok) voiceHead('Не расшифровал: ' + (j.error || 'ошибка'), 'bad');
        } catch (e) {
          voiceHead('Не расшифровал: ' + e, 'bad');
        }
      }
      busy = false;
      if (voice) voiceHead('🎙 слушаю — говори; паузы не страшны, отправка только кнопкой', 'rec');
    };
    const flush = () => {
      const all = new Float32Array(segLen);
      let at = 0;
      for (const c of seg) all.set(c, at), (at += c.length);
      const dur = speechLen / rate;
      seg = []; segLen = 0; speechLen = 0; speaking = false; quiet = 0;
      if (dur < 0.4) return; // щелчок или кашель
      if (queue.length < 3) queue.push(wavBlob(all, rate)), pump();
    };
    node.port.onmessage = (e) => {
      const c = e.data, sec = c.length / rate;
      let sum = 0;
      for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
      const rms = Math.sqrt(sum / c.length);
      voiceBtn.style.setProperty('--lvl', Math.min(1, rms * 8).toFixed(2));
      const loud = rms > Math.max(0.012, floor * 3);
      if (!loud) floor = Math.min(0.05, floor * 0.98 + rms * 0.02);
      if (loud) idle = 0; else idle += sec;
      if (idle >= VOICE_IDLE_OFF && !speaking) return voiceStop('Выключил диктовку: 5 минут тишины');
      if (!speaking) {
        pre.push(c); preLen += c.length;
        while (preLen > rate * 0.4 && pre.length > 1) preLen -= pre.shift().length;
        if (loud) { speaking = true; seg = pre; segLen = preLen; speechLen = 0; pre = []; preLen = 0; quiet = 0; seg.push(c); segLen += c.length; speechLen += c.length; }
        return;
      }
      seg.push(c); segLen += c.length;
      if (loud) { quiet = 0; speechLen += c.length; } else quiet += sec;
      if (quiet >= VOICE_PAUSE || segLen > rate * 45) flush();
    };
    function voiceStop(msg) {
      if (!voice) return;
      try { node.port.onmessage = null; node.disconnect(); stream.getTracks().forEach((t) => t.stop()); ctx.close(); } catch {}
      voice = null;
      voiceBtn.classList.remove('rec');
      voiceBtn.style.removeProperty('--lvl');
      if (speaking && speechLen / rate >= 0.4) { /* недосказанную фразу не отправляем */ }
      voiceHead(msg || 'Диктовка выключена', '');
      setTimeout(() => !voice && !voiceLog.some((i) => ['wait', 'hold', 'draft', 'edit'].includes(i.st)) && !voiceBar.querySelector('.vman textarea').value && (voiceBar.hidden = true), 4000);
    }
    voice = { stop: voiceStop };
    voiceBtn.classList.add('rec');
    voiceHead('🎙 слушаю — говори; паузы не страшны, отправка только кнопкой', 'rec');
  }
  voiceBtn.addEventListener('click', () => (voice ? voice.stop() : voiceStart()));

  // ---------- 📋 решения и вопросы владельцу: карточки с кнопками, дайджест, ответ голосом ----------
  const decBtn = Object.assign(document.createElement('button'), { className: 'mic decfab', type: 'button', textContent: '📋', title: 'Вопросы к тебе и решения без тебя' });
  const decBar = Object.assign(document.createElement('div'), { id: 'decbar', hidden: true });
  const decBadge = Object.assign(document.createElement('span'), { className: 'decbadge', hidden: true });
  decBtn.append(decBadge);
  document.body.append(decBtn, decBar);
  let dec = { waiting: [], auto: [], undelivered: [] };
  const decErr = new Map(); // id -> текст ошибки (переживает перерисовку)
  const decAgent = (name) => agents.find((a) => (nick(a) || a.name) === name || a.name === name);
  async function decPost(m) {
    const r = await fetch('decisions', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(m) }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
    decPoll();
    return r;
  }
  function decRelay(name, text) {
    const a = decAgent(name);
    if (!a) return Promise.resolve({ ok: false, error: 'не нашёл сотрудника ' + name });
    const reqId = Date.now() * 100 + (++relaySeq % 100);
    return new Promise((resolve) => {
      relayWaiters.set(reqId, resolve);
      vscode.postMessage({ type: 'relay', reqId, id: a.id, text });
    });
  }
  async function decAnswer(it, n, text, via) {
    const r = await decPost({ op: 'answer', id: it.id, n, text });
    if (!r.ok) return r;
    const opt = n && it.opts.find((o) => o.n === n);
    const msg = 'Решение владельца' + (via ? ' (' + via + ')' : '') + ' по вопросу «' + String(it.q).slice(0, 160) + '»: ' + (opt ? 'вариант ' + opt.n + ' — ' + opt.text : text) + '. Исполняй.';
    const d = await decRelay(it.agent, msg);
    return d.ok ? r : { ok: false, error: 'ответ записан, но не доставлен: ' + (d.error || '') };
  }
  function decRender() {
    const n = dec.waiting.length + dec.undelivered.length;
    decBadge.hidden = !n;
    decBadge.textContent = n;
    if (decBar.hidden) return;
    decBar.textContent = '';
    decBar.append(Object.assign(document.createElement('button'), { type: 'button', className: 'xclose', textContent: '✕', title: 'Закрыть (Esc)', onclick: () => (decBar.hidden = true) }));
    const sec = (t) => decBar.append(Object.assign(document.createElement('div'), { className: 'dsec', textContent: t }));
    const note = (el, t, id) => {
      if (id) decErr.set(id, t);
      el.append(Object.assign(document.createElement('div'), { className: 'dnote err', textContent: t }));
    };
    sec('Ждёт тебя · ' + dec.waiting.length);
    if (!dec.waiting.length) decBar.append(Object.assign(document.createElement('div'), { className: 'dempty', textContent: 'Вопросов нет' }));
    for (const it of dec.waiting) {
      const c = Object.assign(document.createElement('div'), { className: 'dcard' });
      const mkEl = (cls, t) => Object.assign(document.createElement('div'), { className: cls, textContent: t });
      if (it.card) {
        // карточка обращения клиента (Агент, поддержка): кто, суть, чего хочет; варианты — ниже
        c.classList.add('supp');
        const cd = it.card;
        c.append(mkEl('dsuppH', '🎧 ' + it.agent + ' · ' + (cd.client || 'клиент') + (cd.channel ? ' · ' + cd.channel : '') + (cd.ref ? ' · ' + cd.ref : '') + (cd.urgency ? ' · ⏱ ' + cd.urgency : '')));
        c.append(mkEl('dq', it.q));
        for (const [lbl, v] of [['Суть', cd.summary], ['Хочет', cd.wants], ['Контекст', cd.context]]) {
          if (!v) continue;
          const r = mkEl('dfield', '');
          r.append(Object.assign(document.createElement('b'), { textContent: lbl + ': ' }), document.createTextNode(v));
          c.append(r);
        }
      } else c.append(mkEl('dq', it.agent + ': ' + it.q));
      const row = Object.assign(document.createElement('div'), { className: 'dopts' });
      for (const o of it.opts) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: o.rec ? 'rec' : '', textContent: o.n + '. ' + o.text + (o.rec ? ' ★' : '') });
        if (o.reply) b.title = 'Черновик ответа клиенту: ' + o.reply;
        b.addEventListener('click', async () => {
          b.disabled = true;
          const r = await decAnswer(it, o.n, '', '');
          if (!r.ok) (b.disabled = false), note(c, '✗ ' + r.error, it.id);
        });
        row.append(b);
      }
      c.append(row);
      // свой ответ руками: любой вопрос, не только карточки поддержки
      const own = Object.assign(document.createElement('div'), { className: 'down' });
      const inp = Object.assign(document.createElement('input'), { type: 'text', placeholder: 'Свой вариант — напиши и Enter', className: 'downin' });
      const send = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Ответить' });
      const go = async () => {
        const t = inp.value.trim();
        if (!t) return;
        send.disabled = inp.disabled = true;
        const r = await decAnswer(it, null, t, '');
        if (!r.ok) (send.disabled = inp.disabled = false), note(c, '✗ ' + r.error, it.id);
      };
      send.addEventListener('click', go);
      inp.addEventListener('keydown', (ev) => ev.key === 'Enter' && (ev.preventDefault(), go()));
      own.append(inp, send);
      c.append(own);
      if (it.silentOk && it.dueAt) c.append(Object.assign(document.createElement('div'), { className: 'dnote', textContent: 'Не ответишь до ' + new Date(it.dueAt).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) + ' — принят вариант ★' }));
      if (it.danger) c.append(Object.assign(document.createElement('div'), { className: 'dnote', textContent: 'Тема с деньгами/продом/клиентами — отвечать только кнопкой, голосом нельзя' }));
      if (decErr.has(it.id)) note(c, decErr.get(it.id));
      decBar.append(c);
    }
    if (dec.undelivered.length) {
      sec('Не доставлено агенту · ' + dec.undelivered.length);
      for (const it of dec.undelivered) decBar.append(Object.assign(document.createElement('div'), { className: 'dcard bad', textContent: it.agent + ' не подтвердил решение молчанием: ' + String(it.q).slice(0, 120) }));
    }
    if ((dec.recent || []).length) {
      sec('Ты ответил · ' + dec.recent.length);
      for (const it of dec.recent) decBar.append(Object.assign(document.createElement('div'), { className: 'dcard', textContent: it.agent + ': ' + it.q + ' → ' + (it.answer && it.answer.text) + ' · ответ ' + (it.answer && it.answer.via === 'key' ? 'по ссылке с ключом (телефон)' : it.answer && it.answer.via === 'browser' ? 'с браузера на Mac' : 'неизвестно откуда') }));
    }
    sec('Решено без тебя · ' + dec.auto.length);
    for (const it of dec.auto) {
      const c = Object.assign(document.createElement('div'), { className: 'dcard auto' });
      const what = it.kind === 'ask' ? 'принято молчанием: ' + it.q + ' → ' + (it.answer && it.answer.text ? (it.opts.find((o) => o.n === it.answer.n) || {}).text || '' : '') : it.text;
      c.append(Object.assign(document.createElement('div'), { className: 'dq', textContent: it.agent + ': ' + what }));
      if (it.why) c.append(Object.assign(document.createElement('div'), { className: 'dnote', textContent: 'Почему: ' + it.why + (it.with ? ' · согласовано с ' + it.with : '') }));
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Отменить решение' });
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await decPost({ op: 'cancel', id: it.id, note: 'отменено владельцем' });
        if (!r.ok) return (b.disabled = false), note(c, '✗ ' + r.error);
        const d = await decRelay(it.agent, 'Владелец ОТМЕНИЛ решение «' + String(what).slice(0, 200) + '». Не исполняй; если уже начал — откати и спроси, как поступить.');
        note(c, d.ok ? 'отменено, агент предупреждён' : 'отменено, но агент не получил: ' + (d.error || ''));
      });
      c.append(b);
      decBar.append(c);
    }
  }
  async function decPoll() {
    const j = await fetch('decisions').then((r) => r.json()).catch(() => null);
    if (!j) return;
    const had = dec.waiting.length;
    dec = j;
    decRender();
    if (j.waiting.length > had && decBar.hidden) decBtn.classList.add('ping'), setTimeout(() => decBtn.classList.remove('ping'), 4000);
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.target.closest && ev.target.closest('textarea,input')) return;
    if (!decBar.hidden) decBar.hidden = true;
    else if (!voiceBar.hidden && !voice) voiceBar.hidden = true;
  });
  decBtn.addEventListener('click', () => {
    decBar.hidden = !decBar.hidden;
    decRender();
  });
  setInterval(decPoll, 10000);
  decPoll();
  // голосовой ответ на открытый вопрос: «первый», «вариант 2», «да / рекомендую», «ок»; опасные темы — только кнопкой
  const ORD = { первый: 1, первое: 1, один: 1, второй: 2, второе: 2, два: 2, третий: 3, третье: 3, три: 3, четвёртый: 4, четвертый: 4, четыре: 4 };
  function voiceAnswer(text) {
    const t = text.toLowerCase().replace(/[.,!?]/g, ' ').trim();
    const open = dec.waiting.filter((i) => !i.danger);
    if (!dec.waiting.length || !/^(вариант|номер|первый|второй|третий|четв|да|ок|окей|рекомендую|как рекоменд|согласен|принято)/.test(t)) return false;
    if (!open.length) return 'danger';
    if (open.length > 1) return 'many';
    const it = open[0];
    let n = null;
    const m = /(?:вариант|номер)\s+(\d)/.exec(t) || /^(\d)\b/.exec(t);
    if (m) n = +m[1];
    else for (const [w, v] of Object.entries(ORD)) if (t.startsWith(w)) (n = v);
    if (!n && /^(да|ок|окей|рекомендую|как рекоменд|согласен|принято)/.test(t)) n = (it.opts.find((o) => o.rec) || {}).n || null;
    if (!n || !it.opts.find((o) => o.n === n)) return false;
    return { it, n };
  }
  voiceBtn.classList.add('fab');
  document.body.append(voiceBtn);
  q('.row .go').before(micBtn);
  applyPhoneLayout();
  window.addEventListener('resize', applyPhoneLayout);
  // ---------- карточка на компьютере: перетащить за шапку, растянуть за края; запоминается ----------
  function applyCardSize() {
    const on = !!cardSize && !mobileMode;
    card.classList.toggle('sized', on);
    card.style.width = on && cardSize.w ? cardSize.w + 'px' : '';
    card.style.height = on && cardSize.h ? Math.min(cardSize.h, wrap.clientHeight - 8) + 'px' : '';
  }
  // ручки размера на всех гранях и углах: тянется именно та грань, за которую взялись (левая/верхняя двигают и край)
  for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const h = Object.assign(document.createElement('div'), { className: 'rz rz-' + dir, title: dir.length > 1 ? 'Тяни — размер. Двойной щелчок — обычный размер' : 'Тяни — размер' });
    card.append(h);
    h.addEventListener('pointerdown', (ev) => {
      if (mobileMode || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const r = card.getBoundingClientRect(), wr = wrap.getBoundingClientRect(), x0 = ev.clientX, y0 = ev.clientY;
      const minW = 320, minH = 260, maxW = wrap.clientWidth - 8, maxH = wrap.clientHeight - 8;
      h.setPointerCapture(ev.pointerId);
      card.classList.add('resizing');
      const move = (e) => {
        const dx = e.clientX - x0, dy = e.clientY - y0;
        let L = r.left, T = r.top, W = r.width, H = r.height;
        if (dir.includes('e')) W = r.width + dx;
        if (dir.includes('s')) H = r.height + dy;
        if (dir.includes('w')) W = r.width - dx;
        if (dir.includes('n')) H = r.height - dy;
        W = Math.max(minW, Math.min(maxW, W));
        H = Math.max(minH, Math.min(maxH, H));
        if (dir.includes('w')) L = r.right - W; // правый край стоит на месте
        if (dir.includes('n')) T = r.bottom - H; // нижний край стоит на месте
        cardSize = { w: Math.round(W), h: Math.round(H) };
        cardPin = { x: Math.round(L - wr.left), y: Math.round(T - wr.top) };
        applyCardSize();
        placeCard(true);
      };
      const up = () => {
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        card.classList.remove('resizing');
        lsSet('agentOffice.cardSize', JSON.stringify(cardSize));
        lsSet('agentOffice.cardPin', JSON.stringify(cardPin));
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
    });
    if (dir.length > 1) h.addEventListener('dblclick', () => ((cardSize = null), lsSet('agentOffice.cardSize', ''), applyCardSize(), placeCard(true)));
  }
  // перетаскивание за шапку (кроме кнопок); двойной щелчок по шапке — снова у агента
  {
    const head = card.querySelector('.head');
    head.addEventListener('pointerdown', (ev) => {
      if (mobileMode || ev.button !== 0 || ev.target.closest('button, a, input, textarea, select, canvas, img')) return; // img — портрет: по нему клик открывает просмотр
      const r = card.getBoundingClientRect(), wr = wrap.getBoundingClientRect(), dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      let moved = false;
      head.setPointerCapture(ev.pointerId);
      const move = (e) => {
        if (!moved && Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 4) return;
        moved = true;
        card.classList.add('dragging');
        cardPin = { x: e.clientX - wr.left - dx, y: e.clientY - wr.top - dy };
        placeCard(true);
      };
      const up = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        card.classList.remove('dragging');
        if (moved) lsSet('agentOffice.cardPin', JSON.stringify(cardPin));
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
    });
    head.addEventListener('dblclick', (ev) => {
      if (mobileMode || ev.target.closest('button, a, input, textarea')) return;
      cardPin = null;
      lsSet('agentOffice.cardPin', '');
      placeCard(true);
    });
  }
  applyCardSize();
  window.addEventListener('resize', applyCardSize);
  // планшет: открыт чат справа — офис ужимается в оставшуюся часть, ничего не прячется под панелью
  const syncTabletWrap = () => {
    const on = document.body.classList.contains('mtablet') && card.classList.contains('on');
    const mr = on ? card.offsetWidth + 'px' : '';
    if (wrap.style.marginRight !== mr) wrap.style.marginRight = mr;
  };
  new MutationObserver(syncTabletWrap).observe(card, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', syncTabletWrap);
  // клавиатура: экран чата занимает ровно видимую область (верх — offsetTop, высота — height)
  if (window.visualViewport) {
    const vv = window.visualViewport;
    let raf = 0;
    const fit = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const st = document.documentElement.style;
        st.setProperty('--vvt', vv.offsetTop + 'px');
        st.setProperty('--vvh', vv.height + 'px');
        st.setProperty('--kb', Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px');
        st.setProperty('--stats-h', (document.getElementById('stats') || { offsetHeight: 40 }).offsetHeight + 'px');
        // лента была внизу — после поворота/клавиатуры остаётся внизу
        const ch = card.querySelector('.chat');
        const atBottom = ch && ch.dataset.atb === '1';
        growInput();
        if (atBottom) ch.scrollTop = ch.scrollHeight;
      });
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    fit();
  }
  const input = q('textarea');
  q('.cdx:not(.kmi)').addEventListener('click', () => {
    withCodex = !withCodex;
    q('.cdx:not(.kmi)').classList.toggle('on', withCodex);
  });
  q('.cdx.kmi').addEventListener('click', () => {
    withKimi = !withKimi;
    q('.cdx.kmi').classList.toggle('on', withKimi);
  });
  input.addEventListener('input', growInput);
  // черновики сообщений по агентам: в памяти и в localStorage этого браузера (переживают перезагрузку)
  const DRAFTS_KEY = 'office.drafts';
  let drafts = {};
  try {
    drafts = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}') || {};
  } catch {}
  let draftTimer = 0;
  function saveDraft() {
    if (!selected) return;
    const v = input.value;
    if (v.trim()) drafts[selected] = v.slice(0, 20000);
    else delete drafts[selected];
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
      } catch {}
    }, 300);
  }
  input.addEventListener('input', saveDraft);
  // редактор внешности: ряды вариантов листаются вбок — колесо мыши тоже листает вбок (пока ряду есть куда),
  // а выбранный вариант при открытии сам встаёт в поле зрения
  card.addEventListener(
    'wheel',
    (e) => {
      const row = e.target.closest && e.target.closest('#card.editing .tg, #card.editing .sw');
      if (!row || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = row.scrollWidth - row.clientWidth;
      if (max <= 0) return;
      const next = Math.max(0, Math.min(max, row.scrollLeft + e.deltaY));
      if (next === row.scrollLeft) return; // ряд в конце — колесо листает редактор как обычно
      row.scrollLeft = next;
      e.preventDefault();
    },
    { passive: false }
  );
  const showPicked = () => {
    if (!card.classList.contains('editing')) return;
    setTimeout(() => {
      for (const on of card.querySelectorAll('.tg button.on, .sw button.on')) {
        const row = on.parentElement;
        const x = on.offsetLeft - row.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2;
        if (row.scrollWidth > row.clientWidth) row.scrollLeft = x < 40 ? 0 : x; // у начала ряда — не обрезать первый вариант
      }
    }, 80);
  };
  new MutationObserver(showPicked).observe(card, { attributes: true, attributeFilter: ['class'] });
  // переключение вкладки редактора («Лицо», «Волосы»…) — тоже показать выбранное
  card.addEventListener('click', (e) => e.target.closest && e.target.closest('#card.editing .tabs button') && showPicked());
  // кнопка «↓ к последнему сообщению» — как в мессенджерах: видна, когда отлистал вверх; точка — пришло новое
  const toEnd = Object.assign(document.createElement('button'), { className: 'toend', type: 'button', title: 'К последнему сообщению', textContent: '↓' });
  card.append(toEnd);
  const placeToEnd = () => {
    const c = q('.chat');
    const away = c.offsetParent && c.scrollHeight - c.scrollTop - c.clientHeight > 160;
    toEnd.classList.toggle('on', !!away);
    if (!away) toEnd.classList.remove('new');
    if (away) toEnd.style.top = c.offsetTop + c.clientHeight - 54 + 'px';
  };
  toEnd.addEventListener('click', () => {
    const c = q('.chat');
    c.scrollTo({ top: c.scrollHeight, behavior: 'smooth' });
    toEnd.classList.remove('new');
  });
  q('.chat').addEventListener('scroll', (e) => {
    const c = e.currentTarget;
    c.dataset.atb = c.scrollHeight - c.scrollTop - c.clientHeight < 40 ? '1' : '0';
    placeToEnd();
  });
  // лента перерисовалась (новое сообщение), а ты далеко — помечаем кнопку точкой
  let lastChatH = 0;
  new MutationObserver(() => {
    const c = q('.chat');
    if (c.scrollHeight > lastChatH + 4 && lastChatH && c.scrollHeight - c.scrollTop - c.clientHeight > 160) toEnd.classList.add('new');
    lastChatH = c.scrollHeight;
    placeToEnd();
  }).observe(q('.chat'), { childList: true });
  window.addEventListener('resize', placeToEnd);
  // телефон/планшет: в меню «＋» — прикрепить файл/фото (на компьютере это перетаскивание и Cmd+V) и «💛 Спасибо»
  {
    const pick = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
    pick.addEventListener('change', () => {
      for (const f of pick.files || []) addFile(f);
      pick.value = '';
    });
    const attach = Object.assign(document.createElement('button'), { className: 'attach', type: 'button', textContent: '📎 Файл или фото', title: 'Прикрепить файлы или картинки к поручению (можно и перетащить на карточку, и вставить Cmd+V)' });
    attach.addEventListener('click', () => pick.click());
    const thx = Object.assign(document.createElement('button'), { className: 'monly thxm', type: 'button', textContent: '💛 Спасибо' });
    thx.addEventListener('click', () => q('.thx').click());
    q('.row').prepend(attach, thx);
    // компьютер: «Стоп» — значком в шапке карточки (не рядом с «Поручить»); нажатие — то же подтверждение
    const stopHead = Object.assign(document.createElement('button'), { className: 'stophead', type: 'button', textContent: '⏹', title: 'Остановить агента' });
    stopHead.addEventListener('click', () => q('.row .stop').click());
    q('.head .x').before(stopHead);
    card.append(pick);
  }
  let selected = null, shown = '';
  function ago(at) {
    return at ? ' · ' + dur(now() - at) + ' назад' : '';
  }
  // чего ждёт агент: вопрос с вариантами или разрешение — ответить можно только во вкладке
  function renderAsk(a, box = q('.ask')) {
    // фоновый агент ждёт, а в журнале вопроса нет (AskUserQuestion пишется туда только после ответа) — читаем с экрана
    const p = a && a.status === 'waiting' && (a.pending || (a.kind === 'bg' ? { kind: 'screen' } : null));
    const key = p ? JSON.stringify(p) : '';
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    box.style.display = p ? '' : 'none';
    if (!p) return;
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };
    const head = el('div', 'at', p.kind === 'question' ? '❓ Ждёт твоего ответа' : p.kind === 'screen' ? '⏳ Ждёт тебя' : '🔐 Ждёт разрешения');
    box.append(head);
    if (p.kind === 'question')
      for (const it of p.items) {
        box.append(el('div', 'aq', it.question));
        const list = el('div', 'aopts');
        for (const o of it.options) {
          const row = el('div', 'aopt');
          row.append(el('b', '', o.label), el('span', '', o.description));
          list.append(row);
        }
        if (it.multi) list.append(el('div', 'ahint', 'можно выбрать несколько'));
        box.append(list);
      }
    else if (p.kind !== 'screen') {
      box.append(el('div', 'aq', 'Хочет: ' + (p.tool || 'действие')));
      if (p.detail) box.append(el('pre', 'adet', p.detail));
    }
    // фоновый агент в браузерном офисе: отвечаем кнопками — офис нажимает клавишу в терминале агента
    const web = typeof window.AO_TOKEN !== 'undefined' || /^https?:/.test(location.protocol);
    if (a.kind === 'bg' && web) {
      const btns = el('div', 'abtns');
      const st = el('div', 'ahint', '');
      box.append(btns, st);
      const send = (key, label) => {
        for (const b of btns.querySelectorAll('button')) b.disabled = true;
        st.textContent = 'Отвечаю: ' + label + '…';
        fetch('answer', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, key }) })
          .then((r) => r.json())
          .then((r) => (st.textContent = r.ok ? '✓ Ответил: ' + label + '. Агент продолжает.' : '✗ ' + (r.error || 'не получилось')))
          .catch(() => (st.textContent = '✗ нет связи с офисом'))
          .finally(() => setTimeout(() => btns.querySelectorAll('button').forEach((b) => (b.disabled = false)), 3000));
      };
      const ru = (t) =>
        /^yes$/i.test(t) ? 'Да' : /^no\b/i.test(t) ? 'Нет' : /switch to auto mode/i.test(t) ? 'Да, и включить авто-режим' : /^yes, and (always allow|don.t ask)/i.test(t) ? 'Да, и больше не спрашивать' + (t.replace(/^yes, and (always allow access to|don.t ask again for)/i, '').trim() ? ' (' + t.replace(/^yes, and (always allow access to|don.t ask again for)/i, '').trim() + ')' : '') : t;
      const add = (key, label, cls) => {
        const b = el('button', cls || '', label);
        b.addEventListener('click', () => send(key, label));
        btns.append(b);
      };
      if (p.kind === 'question' && p.items.length === 1 && !p.items[0].multi) {
        p.items[0].options.forEach((o, i) => add(String(i + 1), o.label, i === 0 ? 'send' : ''));
        add('esc', 'Отмена', 'no');
      } else if (p.kind === 'question') {
        st.textContent = 'Тут несколько вопросов или выбор нескольких вариантов — ответь в Терминале агента (кнопка ↗ Терминал на компьютере).';
      } else {
        st.textContent = 'Загружаю варианты…';
        fetch('promptopts?id=' + encodeURIComponent(a.id))
          .then((r) => r.json())
          .then((r) => {
            st.textContent = '';
            const opts = (r && r.options) || [];
            // на экране вопрос с вариантами — показываем его и варианты кнопками
            if (r && r.kind === 'question') {
              head.textContent = '❓ Ждёт твоего ответа';
              if (r.question) btns.before(el('div', 'aq', r.question));
              if (!opts.length) return (st.textContent = 'Не разобрал варианты — ответь в Терминале агента.');
              for (const o of opts) {
                add(o.n, o.label, o.n === '1' ? 'send' : '');
                if (o.desc) btns.lastChild.title = o.desc;
              }
              add('esc', 'Отмена', 'no');
              return;
            }
            if (p.kind === 'screen') {
              head.textContent = '🔐 Ждёт разрешения';
              // разрешение видно только на экране агента — показываем, что он просит, с экрана
              const ask = (r && r.ask) || [];
              if (ask.length) {
                const HEAD = { 'tool use': 'вызвать инструмент', 'bash command': 'выполнить команду', 'edit file': 'изменить файл', 'create file': 'создать файл', 'read file': 'прочитать файл', 'fetch': 'открыть страницу', 'network request outside of sandbox': 'выйти в сеть из песочницы' };
                btns.before(el('div', 'aq', 'Хочет: ' + (HEAD[ask[0].toLowerCase()] || ask[0])));
                if (ask.length > 1) btns.before(el('pre', 'adet', ask.slice(1).join('\n')));
              } else btns.before(el('div', 'ahint', 'Что именно просит, с экрана не разобрал — загляни в Терминал агента (↗).'));
            }
            if (!opts.length) return add('1', 'Да', 'send'), add('esc', 'Нет', 'no');
            for (const o of opts.sort((x, y) => x.n - y.n)) {
              if (!o.label) continue;
              const ruL = ru(o.label);
              if (ruL === 'Нет') add('esc', 'Нет', 'no');
              else add(o.n, ruL, o.n === '1' ? 'send' : '');
            }
            if (!opts.some((o) => ru(o.label) === 'Нет')) add('esc', 'Нет', 'no');
          })
          .catch(() => ((st.textContent = ''), add('1', 'Да', 'send'), add('esc', 'Нет', 'no')));
      }
      box.append(el('div', 'ahint', 'Ответ уходит агенту как нажатие в его терминале. «Нет» — отказ: агент не сделает это действие.'));
      return;
    }
    const go = el('button', 'send', 'Ответить во вкладке');
    go.addEventListener('click', () => vscode.postMessage({ type: 'open', id: a.id }));
    box.append(go, el('div', 'ahint', 'Вопросы и разрешения агент принимает только из своей вкладки — так никто не ответит за тебя со стороны.'));
  }
  // --- планы работы агентов (их список задач TodoWrite) ---
  const planFresh = (pl) => pl && pl.total && Date.now() - pl.at < 24 * 3600 * 1000;
  const planMark = (st) => (st === 'completed' ? '✓' : st === 'in_progress' ? '▶' : '○');
  const sinceTxt = (t) => (t ? dur(now() - t) : '');
  function planList(pl) {
    const ul = document.createElement('div');
    ul.className = 'planlist';
    for (const x of pl.items) {
      const row = document.createElement('div');
      row.className = 'pstep ' + x.status;
      row.append(Object.assign(document.createElement('span'), { className: 'pm', textContent: planMark(x.status) }), Object.assign(document.createElement('span'), { className: 'pt', textContent: x.status === 'in_progress' && x.active ? x.active : x.content }));
      ul.append(row);
    }
    return ul;
  }
  const planBox = document.createElement('details');
  planBox.className = 'planbox';
  q('.ask').after(planBox);
  planBox.addEventListener('toggle', () => (planBox.dataset.open = planBox.open ? '1' : ''));
  // карточка агента сразу с раскрытым планом (клик по «▣ 3/7» над столом, панель «Планы»)
  function openPlanOf(id) {
    if (!agents.some((x) => x.id === id)) return;
    select(id);
    planBox.open = true;
    planBox.dataset.open = '1';
    requestAnimationFrame(() => planBox.scrollIntoView({ block: 'nearest' }));
  }
  function fillPlan(a) {
    const pl = a && a !== BOSS && a.stats && a.stats.plan;
    if (!planFresh(pl)) return (planBox.style.display = 'none'), (planBox.dataset.key = '');
    planBox.style.display = '';
    const key = JSON.stringify([a.id, pl.at, pl.done, pl.total]);
    if (planBox.dataset.key === key) return;
    planBox.dataset.key = key;
    planBox.textContent = '';
    const sum = document.createElement('summary');
    const bar = Object.assign(document.createElement('span'), { className: 'pbar' });
    bar.append(Object.assign(document.createElement('i'), { style: 'width:' + Math.round((pl.done / pl.total) * 100) + '%' }));
    sum.append(Object.assign(document.createElement('b'), { textContent: '📋 План ' + pl.done + '/' + pl.total }), bar, Object.assign(document.createElement('span'), { className: 'pcur', textContent: pl.done === pl.total ? 'всё сделано' : pl.current ? 'сейчас: ' + pl.current + (pl.curSince ? ' · ' + sinceTxt(pl.curSince) : '') : 'шаги ещё не начаты' }));
    planBox.append(sum, planList(pl));
  }
  // ⓘ «Об агенте» на телефоне: то, что на компьютере видно в подсказке при наведении
  function fillInfo(a) {
    let box = extras.querySelector('.tipinfo');
    if (!box) (box = Object.assign(document.createElement('div'), { className: 'tipinfo' })), extras.prepend(box);
    box.textContent = '';
    if (!a || a === BOSS || !mobileMode) return;
    const ln = (t) => box.append(Object.assign(document.createElement('div'), { textContent: t }));
    ln(statusText(a));
    if (a.group) ln('отдел: ' + a.group + (nick(a) && nick(a) !== a.name ? ' · вкладка: ' + a.name : ''));
    if (a.mcp || guestsOf(a).length) ln(guestsOf(a).length ? 'советуется с ' + guestsOf(a).map((g) => (g === 'kimi' ? 'Kimi' : 'Codex')).join(' и ') : a.mcp === 'codex-imagegen' ? 'рисует картинку — рядом художник' : 'работает через MCP: ' + mcpLabel(a.mcp));
    if (a.meet) ln('в переговорке с ' + a.meet.with.join(', ') + (a.meet.note ? ' · ' + a.meet.note : ''));
    for (const sb of (a.subs || []).slice(0, 8)) ln('субагент: ' + sb.desc);
    const it = people[a.id] && people[a.id].intern;
    if (it) ln('🎓 стажёр · ' + internLeft(it));
    const thx = people[a.id] && people[a.id].thanks;
    if (thx && thx.length && Date.now() - thx[thx.length - 1].at < 86400000) ln('💛 ' + thx[thx.length - 1].text);
    const ann = anniversary(a.id);
    if (ann) ln('🎈 сегодня ' + ann + ' мес. в офисе');
    if (a.cwd) ln('папка ' + a.cwd.split('/').filter(Boolean).pop());
  }
  function renderCard() {
    if (typeof syncModal === 'function') queueMicrotask(syncModal);
    const a = selected === '__boss' ? BOSS : selected && agents.find((x) => x.id === selected);
    try {
      fillInfo(a);
      fillPlan(a);
    } catch {}
    card.classList.toggle('boss', selected === '__boss');
    card.classList.toggle('on', !!a);
    if (!a) return;
    q('.dot').style.background = COL[a.status];
    q('.name').textContent = nick(a) || a.name;
    const i = agents.indexOf(a), act = actors.get(a.id);
    const color = deptColor(i);
    card.style.setProperty('--agent', color);
    q('.ava').style.background = color + '40';
    if (act) drawAvatar(q('.ava'), act.look);
    const dept = a.group ? 'отдел «' + a.group + '»' : '';
    q('.for').textContent = 'Задача для' + (nick(a) ? ' · ' + a.name : '') + (dept ? ' · ' + dept : '') + (roleName(lookOf(a)) ? ' · ' + roleName(lookOf(a)) : '');
    if (act) act.look = lookOf(a);
    if (act) drawAvatar(q('.ava'), act.look);
    if (a === BOSS) {
      boss.look = lookOf(BOSS);
      drawAvatar(q('.ava'), boss.look);
      card.style.setProperty('--agent', '#c9a227');
      q('.ava').style.background = '#c9a22740';
      q('.for').textContent = 'Кабинет CEO · настройка';
      q('.st').textContent = 'относит твои задачи агентам';
      q('.dot').style.background = '#c9a227';
    }
    // портрет вместо пиксельного аватара в шапке, если уже нарисован
    try {
      // в редакторе внешности портрет — только пока внешность та же, по которой он нарисован; поменял — живой пиксельный аватар
      const pp = PORTRAITS[nick(a)];
      const pu = card.classList.contains('editing') && !(pp && pp.hash === lookHash(lookOf(a))) ? '' : portraitUrl(nick(a));
      if (pu && avaPic.getAttribute('src') !== pu) avaPic.src = pu;
      avaPic.hidden = !pu;
      q('.ava').hidden = !!pu;
      avaPic.style.cursor = 'zoom-in';
      avaPic.title = 'Открыть портрет крупно';
    } catch {}
    if (card.classList.contains('editing')) renderEditor();
    q('.st').textContent = statusText(a);
    fillCvRow(a);
    renderAsk(a);
    if (a !== BOSS) renderChat();
    {
      const m = q('.meta'), sts = a.stats;
      m.textContent = '';
      m.className = 'meta';
      if (sts && a !== BOSS) {
        const pct = Math.round((sts.ctx / sts.ctxMax) * 100);
        m.textContent = 'Память ' + fmtTok(sts.ctx) + ' из ' + fmtTok(sts.ctxMax) + ' (' + pct + '%) · сегодня ' + fmtTok(sts.tokens) + ' токенов' + (sts.files ? ' · правил ' + sts.files + ' файл.' : '');
        if (pct >= 80) (m.textContent += ' — устал: стоит сжать память (кнопка «🧘 Сжать память»)'), m.classList.add('hot');
        else if (pct >= 60) m.classList.add('warm');
      }
      const bg = a.kind === 'bg';
      // фоновый агент: в браузере кнопка открывает его в Терминале (claude attach), в VS Code — прячем
      const tb = q('.tabbtn');
      const webTab = typeof window.AO_TOKEN !== 'undefined' || /^https?:/.test(location.protocol);
      tb.style.display = bg && !webTab ? 'none' : '';
      tb.textContent = bg ? '↗ Терминал' : '↗ Вкладка';
      // переключатель: фоновый -> «В обычную сессию»; обычный из Терминала -> «Вернуть в офис» (сервер сам проверит, что сессию открыл офис)
      const iTerm = !bg && !a.asleep && !a.runtime && !String(a.id).startsWith('tab:') && a !== BOSS;
      q('.ibtn').style.display = (bg && !a.asleep && webTab) || (iTerm && webTab) ? '' : 'none';
      q('.ibtn').textContent = bg ? '⇄ В обычную сессию' : '⇄ Вернуть в офис';
      q('.ibtn').title = bg ? 'Перевести агента из фоновой в обычную сессию в Терминале: в ней пуш в main/master подтверждается в окне разрешений. Фоновое задание остановится, разговор сохранится' : 'Вернуть агента в фон: сессия в Терминале закроется, офис поднимет его заново (работает для сессий, открытых кнопкой «В обычную сессию»)';
      tb.title = bg ? 'Открыть разговор с агентом в Терминале (claude attach): там видно его вопросы и запросы подтверждения. Выйти, оставив агента работать, — Ctrl+Z' : 'Открыть вкладку агента в VS Code. Если в поле есть текст — вставит его туда';
      q('.stopask .firehide').style.display = q('.stopask .firehide + span').style.display = bg ? 'none' : '';
      if (bg) m.textContent += (m.textContent ? ' · ' : '') + 'фоновый агент — ответить вручную: claude attach ' + (a.jobId || '');
      if (a.unread) (m.textContent = '📬 Закончил, а ты ещё не смотрел результат — «Открыть вкладку», и пометка пропадёт. ' + m.textContent), m.classList.add('unread');
      const intn = a !== BOSS && people[a.id] && people[a.id].intern;
      if (intn) m.textContent = '🎓 Стажёр — ' + internLeft(intn) + '. ' + m.textContent;
      const stuck = a !== BOSS && stuckOf(a);
      if (stuck) (m.textContent = '❗ Похоже, застрял: ' + stuck + '. Загляни во вкладку, подкинь подсказку или останови. ' + m.textContent), m.classList.add('hot');
      if (a !== BOSS && meditate.has(a.id)) m.textContent = '🧘 Ждёт сжатия памяти: во вкладке набрано /compact — нажми там Enter. ' + m.textContent;
    }
    // занятому агенту — «дописать»: сообщение придёт ему по ходу работы, как дописывание в консоли
    q('.stop').style.display = a === BOSS || a.asleep || a.id.startsWith('tab:') ? 'none' : '';
    {
      const zb = q('.zenbtn'), sts = a.stats;
      zb.style.display = a === BOSS || a.asleep || a.id.startsWith('tab:') || a.kind === 'bg' ? 'none' : '';
      zb.classList.toggle('hot', !!(sts && sts.ctxMax && sts.ctx / sts.ctxMax >= 0.8));
    }
    if (a !== BOSS) {
      const busy = a.status === 'busy', wait = a.status === 'waiting';
      q('.go').textContent = busy || wait ? 'Подкинуть ↵' : 'Поручить ↵';
      q('.go').title = busy || wait ? 'Агент сейчас занят: задача ляжет ему в работу по ходу дела' : 'Отправить поручение агенту';
      q('.hint').textContent = busy
        ? 'Агент сейчас работает — Директор подкинет ему работы по ходу дела, как дописывание в консоли.'
        : wait
          ? 'Агент ждёт твоего разрешения во вкладке — сообщение он прочитает после того, как ты ответишь там.'
          : 'Поручение отнесёт Директор — агент получит его сразу, переходить в VS Code не нужно.';
      renderSent(a.id);
      q('.later').style.display = a.asleep || a.id.startsWith('tab:') ? 'none' : '';
      renderPool();
      renderCrons(a);
      renderSkills(a);
    }
    if (a.runtime) {
      // аутсорсер на Codex: Claude-кнопок нет, вместо них подсказка и сводка
      card.querySelectorAll('.tabbtn,.zenbtn,.open,.paste,.cdx').forEach((el) => {
        el.dataset.rtHid = '1';
        el.style.display = 'none';
      });
      const u = a.usage || {};
      const kimi = a.runtime === 'kimi';
      q('.hint').textContent = kimi
        ? 'Kimi — данные уходят в Moonshot (Китай): не давай задач с данными клиентов, секретами и прод-логами. Только чтение, поручать могут владелец и менеджеры.'
        : 'Аутсорсер на Codex: работает в своей папке, без деплоя, push и ключей. Результат проверяет Claude-сотрудник.';
      const mt = q('.meta');
      if (mt) mt.textContent = (kimi ? 'Аутсорсер на Kimi (только чтение) · ' : 'Аутсорсер на Codex · ') + 'сегодня запусков ' + (u.runs || 0) + ' из ' + (u.limit || 0) + ' · ' + (kimi ? 'интернет' : 'сеть') + ': ' + (a.net ? 'вкл' : 'выкл') + (a.problem ? ' · ⚠ ' + a.problem : '') + (a.error ? ' · ⚠ ' + a.error : '');
    } else {
      // карточка общая: после аутсорсера вернуть кнопки, которые для него прятали
      card.querySelectorAll('[data-rt-hid]').forEach((el) => {
        el.style.display = '';
        delete el.dataset.rtHid;
      });
    }
    const key = a.id + '|' + (a.prompt || '') + '|' + (a.reply ? a.reply.at : '');
    if (key === shown) return;
    shown = key;
    // текст меняем только если он правда новый — иначе сбивается прокрутка, пока читаешь
    const you = a.prompt || '—';
    if (q('.you').textContent !== you) q('.you').textContent = you;
    const rep = q('.reply'), replyKey = a.id + '|' + (a.reply ? a.reply.at : '');
    if (rep.dataset.key !== replyKey) {
      rep.dataset.key = replyKey;
      rep.textContent = a.reply ? a.reply.text.replace(/\*\*/g, '') : 'пока ничего';
      rep.scrollTop = 0;
    }
    rep.title = a.reply ? 'ответил' + ago(a.reply.at) : '';
    q('.open').disabled = a.id.startsWith('tab:');
    renderFiles();
  }
  // ---------- файлы ----------
  // Файл сохраняется на диск (через расширение или превью-сервер), к команде дописывается путь.
  let files = []; // { name, path, error, url, pending }
  let reqSeq = 0;
  const waiting = new Map(); // reqId -> file
  const MAX = 25 * 1024 * 1024;
  function renderFiles() {
    const box = q('.files');
    box.textContent = '';
    for (const f of files) {
      const chip = document.createElement('span');
      chip.className = 'file' + (f.error ? ' bad' : '') + (f.pending ? ' wait' : '');
      chip.title = f.error || f.path || 'сохраняю…';
      if (f.url) {
        const img = document.createElement('img');
        img.src = f.url;
        chip.append(img);
      }
      const nm = document.createElement('span');
      nm.textContent = f.name + (f.pending ? ' …' : f.error ? ' — ' + f.error : '');
      const x = document.createElement('button');
      x.textContent = '×';
      x.title = 'Убрать';
      x.addEventListener('click', () => {
        files = files.filter((g) => g !== f);
        if (f.url) URL.revokeObjectURL(f.url);
        renderFiles();
      });
      chip.append(nm, x);
      box.append(chip);
    }
    const asleep = !!(selected && (agents.find((a) => a.id === selected) || {}).asleep);
    q('.go').disabled = !selected || selected.startsWith('tab:') || asleep || files.some((f) => f.pending);
    q('.paste').disabled = !selected || selected.startsWith('tab:') || files.some((f) => f.pending);
  }
  function addFile(file) {
    const f = { name: file.name || 'картинка.png', pending: true };
    if (/^image\//.test(file.type)) f.url = URL.createObjectURL(file);
    files.push(f);
    if (file.size > MAX) {
      f.pending = false;
      f.error = 'больше 25 МБ';
      return renderFiles();
    }
    renderFiles();
    const r = new FileReader();
    r.onload = () => {
      const reqId = ++reqSeq;
      waiting.set(reqId, f);
      vscode.postMessage({ type: 'upload', reqId, name: f.name, data: String(r.result).replace(/^data:[^,]*,/, '') });
    };
    r.onerror = () => {
      f.pending = false;
      f.error = 'не прочитался';
      renderFiles();
    };
    r.readAsDataURL(file);
  }
  function addDropped(dt) {
    // из проводника VS Code приходят ссылки file:// — путь уже есть, копировать не нужно
    const uris = (dt.getData('text/uri-list') || '').split(/\r?\n/).filter((u) => u.startsWith('file://'));
    if (dt.files && dt.files.length) for (const file of dt.files) addFile(file);
    else
      for (const u of uris) {
        const p = decodeURIComponent(u.replace(/^file:\/\//, ''));
        files.push({ name: p.split('/').pop(), path: p });
      }
    renderFiles();
    input.focus();
  }
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'uploaded' || !waiting.has(m.reqId)) return;
    const f = waiting.get(m.reqId);
    waiting.delete(m.reqId);
    f.pending = false;
    if (m.path) f.path = m.path;
    else f.error = m.error || 'не сохранился';
    renderFiles();
  });
  input.addEventListener('paste', (ev) => {
    const list = ev.clipboardData && ev.clipboardData.files;
    if (!list || !list.length) return;
    ev.preventDefault();
    for (const file of list) addFile(file);
  });
  const hasFiles = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].some((t) => t === 'Files' || t === 'text/uri-list');
  card.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev) || !selected) return;
    ev.preventDefault();
    card.classList.add('over');
  });
  card.addEventListener('dragleave', (ev) => {
    if (!card.contains(ev.relatedTarget)) card.classList.remove('over');
  });
  card.addEventListener('drop', (ev) => {
    card.classList.remove('over');
    if (!hasFiles(ev) || !selected) return;
    ev.preventDefault();
    addDropped(ev.dataTransfer);
  });
  // бросить файл прямо на человечка
  let dropTarget = null;
  cv.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    const a = hit(ev);
    dropTarget = a && !a.id.startsWith('tab:') ? a.id : null;
    hover = dropTarget;
    ev.dataTransfer.dropEffect = dropTarget ? 'copy' : 'none';
  });
  cv.addEventListener('dragleave', () => {
    dropTarget = hover = null;
  });
  cv.addEventListener('drop', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    const a = hit(ev);
    dropTarget = hover = null;
    if (!a || a.id.startsWith('tab:')) return;
    select(a.id);
    addDropped(ev.dataTransfer);
  });
  // иначе брошенный мимо файл откроется вместо офиса
  window.addEventListener('dragover', (ev) => hasFiles(ev) && ev.preventDefault());
  window.addEventListener('drop', (ev) => hasFiles(ev) && ev.preventDefault());

  // что вышло с командой: вставилась сама или лежит в буфере
  let lastText = '';
  const RESULT = {
    inserted: ['ok', 'Текст во вкладке агента — проверь и нажми Enter.'],
    pasted: ['ok', 'Вставил во вкладку агента — проверь и нажми Enter.'],
    routed: ['ok', 'Передал в VS Code — текст появится во вкладке агента, проверь и нажми Enter.'],
    relaying: ['wait', 'Директор несёт поручение агенту…'],
    copied: ['warn', 'Текст в буфере обмена — во вкладке агента нажми Cmd+V и Enter.'],
    'other-window': ['warn', 'Агент в другом окне VS Code. Текст в буфере — вставь Cmd+V там.'],
    failed: ['bad', 'Не получилось. Скопируй текст и вставь во вкладку руками.'],
  };
  function showResult(how) {
    const el = q('.result');
    const r = RESULT[how];
    el.className = 'result' + (r ? ' ' + r[0] : '');
    el.textContent = r ? r[1] : '';
    if (how === 'failed' && lastText) input.value = lastText;
  }
  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'sent' && ev.data.id === selected) showResult(ev.data.how);
  });

  // ---------- настройка сотрудника: имя, внешность, стол ----------
  const COLORS = {
    eyeColor: ['#2a2230', '#5a3a22', '#3d7ab8', '#3e8e41', '#8a8f9c', '#9b5de5', '#c0392b', '#e9a23b', '#1b4965', '#7ee7ff', '#f2c14e', '#ff6b9a', '#6a994e', '#b56576', '#14161f', '#e8e8e8', '#ff3c3c', '#00b4d8'],
    pants: ['#2f3650', '#1f2a44', '#3d5a80', '#27404d', '#4a4238', '#6b4a2e', '#c9b79c', '#2b2f45', '#7a2e2e', '#3e5c3a', '#e9c46a', '#f4f1ea', '#14161f', '#5c677d', '#8d99ae', '#b56576', '#6a4c93', '#264653', '#a0703f', '#f28482', '#4f86c6', '#d9c27a'],
    shoes: ['#1c1c22', '#f4f1ea', '#7a4a2a', '#c0392b', '#4f86c6', '#e9c46a', '#2b2f45', '#9aa3b8', '#3e8e41', '#e86fb0', '#ff9f1c', '#9b5de5', '#5e3d22', '#00b4d8', '#f2c14e', '#e74c3c'],
    skin: ['#f7d9bd', '#f2c9a0', '#e0a878', '#c68958', '#8d5a3b', '#5c3a24', '#a8e6a1', '#9fc5ff', '#fbe6d4', '#eab98f', '#d4956a', '#b07045', '#6e4228', '#3f2718', '#c9b6ff', '#ffb3c1', '#b8f2e6', '#d9d9d9'],
    hair2: ['#e86fb0', '#ff3cac', '#9b5de5', '#6a4c93', '#4fc3f7', '#00b4d8', '#2a9d8f', '#7ee787', '#c6f432', '#ffd166', '#ff9f1c', '#ff4d6d', '#c0392b', '#f4f1ea', '#e8e8e8', '#14161f', '#7ee7ff', '#ffb3c1'],
    hair: ['#2b2118', '#5a3a22', '#b5651d', '#e0c068', '#8a8f9c', '#f4f1ea', '#c0392b', '#1f2a44', '#e86fb0', '#4fc3f7', '#7ee787', '#111111', '#3a2a20', '#7a4a2a', '#d4a017', '#f2e3b3', '#9aa3b8', '#6a4c93', '#ff9f1c', '#2a9d8f', '#ff3cac'],
    shirt: ['#e76f51', '#2a9d8f', '#e9c46a', '#4f86c6', '#b56576', '#6a994e', '#9b5de5', '#f28482', '#2b2f45', '#f4f1ea', '#ff9f1c', '#00b4d8', '#14161f', '#5c677d', '#c0392b', '#3e8e41', '#264653', '#ffd166', '#ff6b9a', '#7ee7ff', '#8c5f34', '#d9c27a'],
  };
  const SHAPES = {
    smoke: ['Не курит', 'Курит'],
    top: ['Футболка', 'Рубашка', 'Худи', 'Свитер', 'Пиджак', 'Костюм', 'Майка', 'Платье', 'Спортивка', 'Тельняшка', 'Поло', 'Гавайская', 'Худи на молнии', 'Жилетка', 'Новогодний свитер', 'Кимоно', 'Комбинезон', 'Футболка с лого', 'Халат врача'],
    bottom: ['Брюки', 'Джинсы', 'Шорты', 'Юбка', 'Спортивные', 'Карго', 'Рваные джинсы', 'Клетчатые', 'Леггинсы', 'Длинная юбка', 'Бермуды', 'Клёш', 'С лампасами', 'Килт', 'Пижамные'],
    face: ['Обычное', 'Худое', 'Вытянутое', 'Острый подбородок', 'Скуластое', 'Квадратное', 'Круглое', 'Сердечком'],
    dye: ['Без окраски', 'Цветные кончики', 'Цветные корни', 'Пряди', 'Половина на половину', 'Мелирование', 'Радуга', 'Полоски', 'Градиент', 'Цветная чёлка'],
    style: ['Короткая', 'Каре', 'Пучок', 'Лысый', 'Длинные', 'Ирокез', 'Афро', 'Хвост', 'Две косички', 'Дреды', 'Кудри', 'Боб с чёлкой', 'Два пучка', 'Зачёс', 'Ёжик', 'Эмо-чёлка', 'Андеркат'],
    eyes: ['Обычные', 'Большие', 'Точки', 'Весёлые', 'Сонные', 'Подмигивает', 'Злые', 'Сердечки', 'Звёздочки', 'Удивлённые', 'Анимешные', 'Спирали', 'Узкие', 'Плачет', 'Светятся'],
    brows: ['Нет', 'Обычные', 'Сердитые', 'Поднятые', 'Грустные', 'Густые', 'Монобровь', 'Тонкие дуги', 'Одна поднята', 'Со шрамом', 'Розовые', 'Точки', 'Седые'],
    mouth: ['Спокойный', 'Улыбка', 'Прямой', 'Открытый', 'Язык', 'Ухмылка', 'Грустный', 'Зубастая улыбка', '«О»', 'Вампир', '«:3»', 'Помада', 'Волнистый', 'Жвачка', 'Брекеты'],
    cheeks: ['Нет', 'Румянец', 'Веснушки', 'Ямочки', 'Шрам', 'Родинка', 'Пластырь', 'Боевой раскрас', 'Тату-сердечко', 'Звёздочка', 'Яркий румянец', 'Блёстки', 'Щетина'],
    acc: ['Нет', 'Очки', 'Тёмные очки', 'Наушники', 'Кепка', 'Шапка', 'Бантик', 'Борода', 'Корона', 'Колпак', 'Усы', 'Борода с усами', 'Бандана', 'Цилиндр', 'Ковбойская шляпа', 'Маска', 'Повязка на глаз', 'Нимб', 'Рожки', 'Кошачьи ушки', 'Серьги-кольца', 'VR-шлем', 'Чёрные наушники'],
    desk: ['Деревянный', 'Белый', 'Геймерский', 'Стоячий', 'Ретро', 'Директорский', 'Стеклянный', 'Неоновый', 'Мраморный', 'Деревенский', 'Угловой', 'Парта', 'Чертёжный', 'Космический', 'Розовый', 'Бамбуковый'],
    decor: ['Пусто', 'Цветок', 'Книги', 'Лампа', 'Кактус', 'Уточка', 'Палитра', 'Хлопушка', 'Мегафон', 'График', 'Жучок', 'Кружка', 'Глобус', 'Фото', 'Кубик Рубика', 'Наушники', 'Бонсай', 'Конфеты', 'Аквариум', 'Свеча', 'Кубок'],
  };
  // kind: color — кружки цвета; head — голова целиком; face — лицо крупно; desk — рабочее место
  // вкладки окна настройки
  const SECTIONS = [
    ['Лицо', [['skin', 'Кожа', 'color'], ['face', 'Форма лица', 'face'], ['eyes', 'Глаза', 'face'], ['eyeColor', 'Цвет глаз', 'color'], ['brows', 'Брови', 'face'], ['mouth', 'Рот', 'face'], ['cheeks', 'Щёки', 'face']]],
    ['Волосы', [['hair', 'Цвет волос', 'color'], ['style', 'Причёска', 'head'], ['dye', 'Окрашивание', 'head'], ['hair2', 'Второй цвет', 'color']]],
    ['Одежда', [['top', 'Верх', 'body'], ['shirt', 'Цвет верха', 'color'], ['bottom', 'Низ', 'body'], ['pants', 'Цвет низа', 'color'], ['shoes', 'Обувь', 'color']]],
    ['Аксессуары', [['acc', 'Аксессуар', 'head'], ['smoke', 'Привычки', 'text']]],
    ['Рабочее место', [['desk', 'Стол', 'desk'], ['decor', 'На столе', 'desk']]],
  ];
  const THUMB = {
    head: { w: 20, h: 24, cls: 'k-head', draw: (L) => drawChar(10, 37, L, 'stand', 0) },
    face: { w: 16, h: 15, cls: 'k-face', draw: (L) => drawChar(8, 29, L, 'stand', 0) },
    body: { w: 20, h: 32, cls: 'k-body', draw: (L) => drawChar(10, 31, L, 'stand', 0) },
    desk: { w: 44, h: 30, cls: 'k-desk', draw: (L) => drawDesk({ x: 0, y: -16 }, { status: 'busy' }, true, L) },
  };
  const NAMES = ['Агент', 'Помощник', 'Коллега', 'Эксперт'];
  const editBox = q('.edit');
  const thumbs = []; // { b, k, i, kind, canvas }
  let pvBody, pvScene;
  (function buildEditor() {
    const nm = document.createElement('label');
    nm.className = 'nm';
    nm.append('Имя');
    const inp = document.createElement('input');
    inp.maxLength = 24;
    inp.placeholder = 'Например, ' + NAMES[Math.floor(Math.random() * NAMES.length)];
    inp.addEventListener('input', () => patchPerson({ name: inp.value }));
    nm.append(inp);
    editBox.append(nm);
    // крупный предпросмотр: в полный рост и за своим столом
    const pv = document.createElement('div');
    pv.className = 'pv';
    pvBody = document.createElement('canvas');
    pvBody.width = 24;
    pvBody.height = 40;
    pvBody.className = 'body';
    pvScene = document.createElement('canvas');
    pvScene.width = 44;
    pvScene.height = 48;
    pvScene.className = 'scene';
    pv.append(pvBody, pvScene);
    editBox.append(pv);
    const prof = document.createElement('div');
    prof.className = 'prof';
    const pl = document.createElement('div');
    pl.className = 'plab';
    pl.textContent = 'Профессия — быстрая настройка';
    prof.append(pl);
    const pbox = document.createElement('div');
    pbox.className = 'pchips';
    PROFESSIONS.forEach((p, i) => {
      const b = document.createElement('button');
      b.dataset.role = i;
      b.textContent = p.icon + ' ' + p.name;
      b.title = 'Одеть и рассадить как «' + p.name + '». Лицо и волосы не меняются.';
      b.addEventListener('click', () => patchPerson({ ...p.look, role: i }));
      pbox.append(b);
    });
    prof.append(pbox);
    editBox.append(prof);
    const tabBar = document.createElement('div');
    tabBar.className = 'tabs';
    editBox.append(tabBar);
    const panes = [];
    for (const [title, rows] of SECTIONS) {
      const tb = document.createElement('button');
      tb.textContent = title;
      tabBar.append(tb);
      const pane = document.createElement('div');
      pane.className = 'tabpane';
      editBox.append(pane);
      panes.push([title, tb, pane]);
      tb.addEventListener('click', () => showTab(title));
      for (const [k, label, kind] of rows) {
        const row = document.createElement('div');
        row.className = kind === 'color' ? 'er' : 'eg';
        const l = document.createElement('span');
        l.textContent = label;
        const box = document.createElement('div');
        box.className = kind === 'color' ? 'sw' : kind === 'text' ? 'ch' : 'tg';
        (kind === 'color' ? COLORS[k] : SHAPES[k]).forEach((v, i) => {
          const b = document.createElement('button');
          b.dataset.k = k;
          b.dataset.i = i;
          if (kind === 'color') {
            b.style.background = v;
            b.title = v;
          } else if (kind === 'text') {
            b.textContent = v;
            thumbs.push({ b, k, i, kind, canvas: null });
          } else {
            const c = document.createElement('canvas');
            c.width = THUMB[kind].w;
            c.height = THUMB[kind].h;
            c.className = THUMB[kind].cls;
            const cap = document.createElement('span');
            cap.textContent = v;
            b.append(c, cap);
            b.title = label + ': ' + v;
            thumbs.push({ b, k, i, kind, canvas: c });
          }
          b.addEventListener('click', () => {
            // деловой костюм — брюки в цвет пиджака
            if (k === 'top' && i === 5) {
              const L = editedLook();
              return patchPerson({ top: 5, bottom: 0, pants: L ? L.shirt : '#2b2f45' });
            }
            patchPerson({ [k]: kind === 'color' ? v : i });
          });
          box.append(b);
        });
        row.append(l, box);
        pane.append(row);
      }
    }
    function showTab(title) {
      if (!panes.some((p) => p[0] === title)) title = panes[0][0];
      try {
        localStorage.setItem('agentOffice.tab', title);
      } catch {}
      for (const [t, b, p] of panes) {
        b.classList.toggle('on', t === title);
        p.style.display = t === title ? '' : 'none';
      }
    }
    let saved = '';
    try {
      saved = localStorage.getItem('agentOffice.tab') || '';
    } catch {}
    showTab(saved);
    const act = document.createElement('div');
    act.className = 'row';
    const rnd = document.createElement('button');
    rnd.textContent = '🎲 Случайно';
    rnd.addEventListener('click', () => {
      const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
      const n = (k) => Math.floor(Math.random() * SHAPES[k].length);
      const cur = people[selected] || {};
      patchPerson({
        name: cur.name || (selected === '__boss' ? '' : pick(NAMES)),
        skin: pick(COLORS.skin.slice(0, 6)), hair: pick(COLORS.hair), shirt: pick(COLORS.shirt),
        style: n('style'), face: n('face'), eyes: n('eyes'), brows: n('brows'), mouth: n('mouth'), cheeks: n('cheeks'),
        acc: n('acc'), desk: n('desk'), decor: n('decor'),
        top: n('top'), bottom: n('bottom'), smoke: n('smoke'),
        dye: Math.random() < 0.35 ? 1 + Math.floor(Math.random() * 9) : 0, hair2: pick(COLORS.hair2), pants: pick(COLORS.pants), shoes: pick(COLORS.shoes),
      });
    });
    const reset = document.createElement('button');
    reset.textContent = 'Сбросить';
    reset.addEventListener('click', () => setPerson(selected, null));
    const done = document.createElement('button');
    done.className = 'send';
    done.textContent = 'Готово';
    done.addEventListener('click', () => toggleEditor(false));
    act.append(rnd, reset, done);
    editBox.append(act);
  })();
  const modalBg = document.createElement('div');
  modalBg.id = 'modalbg';
  document.body.append(modalBg);
  modalBg.addEventListener('click', () => toggleEditor(false));
  (function twoColumns() {
    const kids = [...editBox.children];
    const left = document.createElement('div');
    left.className = 'ecol l';
    const right = document.createElement('div');
    right.className = 'ecol r';
    // слева: имя, крупный персонаж и кнопки; справа: вкладки
    left.append(kids[0], kids[1], kids[kids.length - 1]);
    for (const k of kids.slice(2, -1)) right.append(k);
    editBox.append(left, right);
  })();
  function syncModal() {
    modalBg.classList.toggle('on', card.classList.contains('editing') && card.classList.contains('on'));
  }
  function editedLook() {
    const a = selected === '__boss' ? BOSS : selected && agents.find((x) => x.id === selected);
    return a ? lookOf(a) : null;
  }
  function renderPreview() {
    const L = editedLook();
    if (!L || !card.classList.contains('editing')) return;
    const t = performance.now() / 1000;
    sprite(pvBody, 1, () => drawChar(12, 38, L, 'stand', t));
    sprite(pvScene, 1, () => {
      R(0, 0, 44, 48, '#5d4a3a');
      for (let y = 5; y < 48; y += 8) R(0, y, 44, 1, '#544232');
      drawChair(22, 21);
      drawChar(22, 37, L, 'type', t);
      drawDesk({ x: 0, y: 2 }, { status: 'busy' }, true, L);
    });
  }
  setInterval(renderPreview, 120);
  function renderEditor() {
    syncModal();
    const a = selected === '__boss' ? BOSS : selected && agents.find((x) => x.id === selected);
    if (!a) return;
    const L = lookOf(a);
    const inp = editBox.querySelector('input');
    if (document.activeElement !== inp) inp.value = nick(a);
    for (const b of editBox.querySelectorAll('.sw button[data-k]')) b.classList.toggle('on', L[b.dataset.k] === COLORS[b.dataset.k][+b.dataset.i]);
    for (const b of editBox.querySelectorAll('.prof button')) b.classList.toggle('on', L.role === +b.dataset.role);
    // миниатюры: текущий персонаж с этим вариантом
    for (const th of thumbs) {
      th.b.classList.toggle('on', L[th.k] === th.i);
      const look = { ...L, [th.k]: th.i, noBlink: true, phase: 0.5 };
      // на миниатюрах прячем то, что закрывает выбираемое: шапки — причёску, очки и борода — лицо
      if (th.k === 'style' && [3, 4, 5, 8, 9, 12, 13, 14, 17, 18, 19, 21, 22].includes(look.acc)) look.acc = 0;
      if (th.kind === 'face') look.acc = 0;
      if (th.canvas) sprite(th.canvas, 1, () => THUMB[th.kind].draw(look));
    }
    renderPreview();
  }
  function toggleEditor(on) {
    if (!on && selected === '__boss') {
      card.classList.remove('editing');
      syncModal();
      return select(null);
    }
    card.classList.toggle('editing', on);
    renderCard();
    if (on) card.style.maxHeight = '';
    q('.cfg').textContent = on ? '← К задаче' : '✎ Настроить';
    if (on) renderEditor();
    syncModal();
    cardAt = null;
    placeCard(true);
  }
  q('.cfg').addEventListener('click', () => toggleEditor(!card.classList.contains('editing')));
  let saveTimer = null;
  function setPerson(id, custom) {
    if (!id) return;
    if (custom) people[id] = custom;
    else delete people[id];
    const a = agents.find((x) => x.id === id), act = actors.get(id);
    if (a && act) act.look = lookOf(a);
    if (id === '__boss') boss.look = lookOf(BOSS);
    shown = '';
    renderCard();
    renderEditor();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => vscode.postMessage({ type: 'savePerson', id, custom: people[id] || null }), 350);
  }
  function patchPerson(p) {
    if (!selected) return;
    setPerson(selected, { ...(people[selected] || {}), ...p });
  }
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'people') return;
    // не затираем то, что прямо сейчас правим
    const editing = card.classList.contains('editing') && selected;
    const mine = editing ? people[selected] : undefined;
    people = ev.data.data || {};
    if (editing && saveTimer) {
      if (mine) people[selected] = mine;
      else delete people[selected];
    }
    for (const a of agents) {
      const act = actors.get(a.id);
      if (act) act.look = lookOf(a);
    }
    boss.look = lookOf(BOSS);
    shown = '';
    renderCard();
    // пометки «не проверено» зависят от того, кого ты уже смотрел, — пересчитать
    if (rawList.length) setAgents(rawList, rawNow);
  });

  // текст сообщения со ссылками: голые http(s)-адреса и markdown [текст](адрес) — кликабельные, открываются в новой вкладке
  function linkify(el, txt) {
    const re = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"'«»]+/g;
    let last = 0, m;
    while ((m = re.exec(txt))) {
      let url = m[2] || m[0], label = m[1] || null, end = m.index + m[0].length;
      if (!label) {
        // хвостовая пунктуация — не часть адреса
        const tail = url.match(/[.,;:!?)\]]+$/);
        if (tail) (url = url.slice(0, -tail[0].length)), (end -= tail[0].length);
      }
      if (m.index > last) el.append(document.createTextNode(txt.slice(last, m.index)));
      const a = document.createElement('a');
      a.href = url;
      a.textContent = label || url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'mlink';
      a.title = url;
      a.addEventListener('click', (ev) => ev.stopPropagation());
      el.append(a);
      last = end;
      re.lastIndex = end;
    }
    if (last < txt.length) el.append(document.createTextNode(txt.slice(last)));
  }
  // ---------- код в чате: ``` блоки — рамка с кнопкой «Скопировать», `строчный` — моноширинно, по нажатию копируется ----------
  function copyText(t, btn, label) {
    const done = (ok) => {
      if (!btn) return toast(ok ? 'Скопировано' : 'Не получилось скопировать');
      btn.textContent = ok ? '✓ Скопировано' : '✗ Не вышло';
      clearTimeout(btn._t);
      btn._t = setTimeout(() => (btn.textContent = label || '⧉ Скопировать'), 1600);
    };
    const fallback = () => {
      // по http из сети (телефон) clipboard API нет — старый способ через выделение
      const ta = Object.assign(document.createElement('textarea'), { value: t });
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {}
      ta.remove();
      done(ok);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(() => done(true), fallback);
    else fallback();
  }
  function richText(el, txt) {
    const FENCE = /```[^\n`]*\n?([\s\S]*?)(?:```|$)/g; // незакрытый блок (длинный ответ порезан на части) — код до конца
    let last = 0, m;
    // обычный текст со `строчным кодом` и ссылками — в узел `to`
    const plain = (to, t) => {
      const re = /`([^`\n]+)`/g;
      let l = 0, k;
      while ((k = re.exec(t))) {
        if (k.index > l) linkify(to, t.slice(l, k.index));
        const val = k[1]; // k меняется в цикле и к клику уже null — значение держим отдельно
        const c = Object.assign(document.createElement('code'), { className: 'icode', textContent: val, title: 'Нажми — скопировать' });
        c.addEventListener('click', (ev) => (ev.stopPropagation(), copyText(val, c, val), c.classList.add('copied'), clearTimeout(c._c), (c._c = setTimeout(() => c.classList.remove('copied'), 1600))));
        to.append(c);
        l = re.lastIndex;
      }
      if (l < t.length) linkify(to, t.slice(l));
    };
    // markdown-таблица: строки «| a | b |», вторая — разделитель «|---|---|»
    const cells = (ln) => ln.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    const isSep = (ln) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(ln) && ln.includes('-');
    const table = (rows) => {
      const head = cells(rows[0]);
      const aligns = cells(rows[1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
      const wrap = Object.assign(document.createElement('div'), { className: 'mdtable' });
      const tb = document.createElement('table');
      const mk = (tag, vals, parent) => {
        const tr = document.createElement('tr');
        head.forEach((_, i) => {
          const c = document.createElement(tag);
          if (aligns[i]) c.style.textAlign = aligns[i];
          plain(c, vals[i] || '');
          tr.append(c);
        });
        parent.append(tr);
      };
      const th = document.createElement('thead');
      mk('th', head, th);
      const bd = document.createElement('tbody');
      for (const r of rows.slice(2)) mk('td', cells(r), bd);
      tb.append(th, bd);
      wrap.append(tb);
      el.append(wrap);
    };
    const inline = (t) => {
      const lines = t.split('\n');
      let buf = [];
      const flush = () => {
        if (buf.length) plain(el, buf.join('\n'));
        buf = [];
      };
      for (let i = 0; i < lines.length; i++) {
        if (/^\s*\|.*\|\s*$/.test(lines[i]) && i + 1 < lines.length && isSep(lines[i + 1]) && /\|/.test(lines[i + 1])) {
          let j = i + 2;
          while (j < lines.length && /^\s*\|.*\|?\s*$/.test(lines[j]) && lines[j].includes('|')) j++;
          flush();
          table(lines.slice(i, j));
          i = j - 1;
        } else buf.push(lines[i]);
      }
      flush();
    };
    while ((m = FENCE.exec(txt))) {
      if (m[0] === '') break;
      if (m.index > last) inline(txt.slice(last, m.index).replace(/\n$/, ''));
      const code = m[1].replace(/\n$/, '');
      const box = Object.assign(document.createElement('div'), { className: 'codeblock' });
      const pre = document.createElement('pre');
      pre.append(Object.assign(document.createElement('code'), { textContent: code }));
      const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'copybtn', textContent: '⧉ Скопировать' });
      btn.addEventListener('click', (ev) => (ev.stopPropagation(), copyText(code, btn)));
      box.append(btn, pre);
      el.append(box);
      last = FENCE.lastIndex;
      if (txt[last] === '\n') last++;
    }
    if (last < txt.length) inline(txt.slice(last));
  }
  function markSeen(id) {
    const a = agents.find((x) => x.id === id);
    if (!a || !a.unread) return;
    a.unread = false;
    setPerson(id, { ...(people[id] || {}), seenAt: Date.now() });
    renderStats();
  }
  // ---------- диалог: ответы агента крупно слева, твои сообщения маленькие справа ----------
  let chatData = { id: null, items: [] };
  function requestChat() {
    if (selected && selected !== '__boss' && card.classList.contains('on') && !card.classList.contains('editing')) vscode.postMessage({ type: 'chat', id: selected });
  }
  setInterval(requestChat, 2000);
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'chat' || ev.data.id !== selected) return;
    chatData = { id: ev.data.id, items: ev.data.data || [] };
    renderChat();
  });
  // ---------- картинки в чате ----------
  const IMG_RE = /(\/(?:Users|private|tmp|var)\/[^\s'"`<>()\]]+?\.(?:png|jpe?g|gif|webp))(?=[\s'"`<>()\].,;:!?]|$)/gi;
  const inBrowser = typeof window.AO_TOKEN !== 'undefined' || /^https?:/.test(location.protocol);
  const imgCache = new Map(); // путь -> data: URL (в VS Code картинки приходят сообщением)
  const imgWait = new Map(); // путь -> [img]
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'img') return;
    imgCache.set(m.path, m.data || '');
    for (const el of imgWait.get(m.path) || []) m.data ? (el.src = m.data) : el.closest('.thumb') && el.closest('.thumb').remove();
    imgWait.delete(m.path);
  });
  // адрес картинки на сервере офиса; w — уменьшенная копия (миниатюры и листалка), без w — оригинал
  const imgUrl = (p, w) => {
    const key = new URLSearchParams(location.search).get('key');
    return 'img?path=' + encodeURIComponent(p) + (w ? '&w=' + w : '') + (key ? '&key=' + encodeURIComponent(key) : '');
  };
  function setImg(el, p, w) {
    if (inBrowser) {
      el.dataset.path = p;
      el.src = imgUrl(p, w);
      el.onerror = () => el.closest('.thumb') && el.closest('.thumb').remove();
      return;
    }
    if (imgCache.has(p)) return imgCache.get(p) ? (el.src = imgCache.get(p)) : el.closest('.thumb') && el.closest('.thumb').remove();
    if (!imgWait.has(p)) (imgWait.set(p, []), vscode.postMessage({ type: 'img', path: p }));
    imgWait.get(p).push(el);
  }
  function imagesOf(it) {
    const set = new Set(it.images || []);
    // строка целиком — путь к картинке (так идут «Файл:/Файлы:»; в именах скриншотов бывают пробелы)
    for (let line of String(it.text || '').split('\n')) {
      line = line.replace(/^\s*(?:Файлы?:\s*|[-•*]\s+)/, '').trim().replace(/^[`'"«]|[`'"»]$/g, '');
      if (/^\/(?:Users|private|tmp|var)\/.+\.(?:png|jpe?g|gif|webp)$/i.test(line)) set.add(line);
    }
    for (const m of String(it.text || '').matchAll(IMG_RE)) if (![...set].some((x) => x.includes(m[1]) && x !== m[1])) set.add(m[1]);
    return [...set].slice(0, 8);
  }
  function chatThumbs(list) {
    const box = mk('div', 'thumbs');
    for (const p of list) {
      const t = mk('button', 'thumb');
      t.title = p.split('/').pop() + ' — открыть';
      const img = document.createElement('img');
      img.alt = p.split('/').pop();
      setImg(img, p, 360);
      t.append(img);
      t.addEventListener('click', (ev) => (ev.stopPropagation(), openImage(p, img.src)));
      box.append(t);
    }
    return box;
  }
  // --- просмотр картинок: листать (стрелки, кнопки, свайп), зум (колесо, двойной тап/клик, щипок), таскать увеличенную ---
  const lightbox = document.createElement('div');
  lightbox.id = 'lightbox';
  lightbox.innerHTML =
    '<div class="lbstage"><img alt=""></div>' +
    '<button class="lbnav lbprev" type="button" title="Предыдущая (←)">‹</button><button class="lbnav lbnext" type="button" title="Следующая (→)">›</button>' +
    '<div class="lbtop"><span class="lbcount"></span><span class="lbname"></span><a class="lbopen" download title="Скачать оригинал в полном размере">⬇ Оригинал</a><button class="lbclose" type="button" title="Закрыть (Esc)">×</button></div>';
  document.body.append(lightbox);
  const lbStage = lightbox.querySelector('.lbstage'), lbImg = lightbox.querySelector('img');
  let lbList = [], lbI = 0, zs = 1, zx = 0, zy = 0;
  const lbApply = (anim) => {
    lbImg.style.transition = anim ? 'transform 180ms cubic-bezier(0.2, 0, 0, 1)' : 'none';
    lbImg.style.transform = `translate(${zx}px, ${zy}px) scale(${zs})`;
    lightbox.classList.toggle('zoomed', zs > 1.01);
  };
  // увеличенная картинка не уезжает за края
  const lbClamp = () => {
    const r = lbStage.getBoundingClientRect(), w = lbImg.offsetWidth * zs, h = lbImg.offsetHeight * zs;
    const mx = Math.max(0, (w - r.width) / 2), my = Math.max(0, (h - r.height) / 2);
    zx = Math.max(-mx, Math.min(mx, zx));
    zy = Math.max(-my, Math.min(my, zy));
  };
  // зум вокруг точки (cx, cy) — координаты экрана
  const lbZoomAt = (s2, cx, cy, anim) => {
    s2 = Math.max(1, Math.min(6, s2));
    const r = lbStage.getBoundingClientRect();
    const px = cx - (r.left + r.width / 2), py = cy - (r.top + r.height / 2);
    zx = px - (px - zx) * (s2 / zs);
    zy = py - (py - zy) * (s2 / zs);
    zs = s2;
    if (zs <= 1.01) (zs = 1), (zx = 0), (zy = 0);
    lbClamp();
    lbApply(anim);
  };
  function lbShow(i) {
    lbI = (i + lbList.length) % lbList.length;
    const it = lbList[lbI];
    zs = 1;
    zx = zy = 0;
    lbApply(false);
    // сразу — уже загруженная миниатюра, следом — средняя копия (1280 px); соседние подгружаем заранее
    const want = it.src;
    if (it.thumb && it.thumb !== it.src) {
      lbImg.src = it.thumb;
      lightbox.classList.add('lbloading');
      const pre = new Image();
      pre.onload = pre.onerror = () => {
        if (lbList[lbI] !== it) return;
        lbImg.src = want;
        lightbox.classList.remove('lbloading');
      };
      pre.src = want;
    } else (lbImg.src = want), lightbox.classList.remove('lbloading');
    for (const d of [1, -1]) {
      const nb = lbList[(lbI + d + lbList.length) % lbList.length];
      if (nb && nb !== it) new Image().src = nb.src;
    }
    lightbox.querySelector('.lbcount').textContent = lbList.length > 1 ? lbI + 1 + ' / ' + lbList.length : '';
    lightbox.querySelector('.lbname').textContent = it.name;
    const dl = lightbox.querySelector('.lbopen');
    dl.href = it.orig || it.src;
    dl.setAttribute('download', it.name || 'image');
    lightbox.classList.toggle('single', lbList.length < 2);
  }
  // открыть: все картинки текущей переписки по порядку, начиная с нажатой
  function openImage(p, src) {
    // одна и та же картинка может быть в переписке несколько раз (агент перечитывал свой рендер) — в листалке по разу
    const seen = new Set();
    lbList = [];
    for (const im of document.querySelectorAll('#card .chat .thumb img')) {
      const pth = im.dataset.path;
      const k = pth || im.src;
      if (seen.has(k)) continue;
      seen.add(k);
      // в листалке — средняя копия 1280 px (быстро и по мобильной сети), полный оригинал — по кнопке «⬇ Оригинал»
      lbList.push({ key: k, thumb: im.currentSrc || im.src, src: pth ? imgUrl(pth, 1280) : im.src, orig: pth ? imgUrl(pth) + '&dl=1' : im.src, name: im.alt || (pth ? pth.split('/').pop() : '') });
    }
    let i = lbList.findIndex((x) => x.key === (p || src) || x.src === src);
    if (i < 0) (lbList = [{ src, name: String(p).split('/').pop() }]), (i = 0);
    lbShow(i);
    lightbox.classList.add('on');
  }
  // портрет сотрудника крупно — в той же листалке, что картинки чата
  function openPortraitBig(src, name) {
    lbList = [{ src, orig: src, name: 'Портрет' + (name ? ' — ' + name : '') }];
    lbShow(0);
    lightbox.classList.add('on');
  }
  const lbClose = () => lightbox.classList.remove('on');
  lightbox.querySelector('.lbclose').addEventListener('click', lbClose);
  lightbox.querySelector('.lbprev').addEventListener('click', (e) => (e.stopPropagation(), lbShow(lbI - 1)));
  lightbox.querySelector('.lbnext').addEventListener('click', (e) => (e.stopPropagation(), lbShow(lbI + 1)));
  // клик мимо картинки — закрыть; по картинке (мышью) — увеличить/вернуть
  lbStage.addEventListener('click', (e) => {
    if (lbMoved) return;
    // попадание считаем по месту нажатия: из-за захвата указателя target всегда фон, а не картинка
    const ir = lbImg.getBoundingClientRect();
    const onImg = e.clientX >= ir.left && e.clientX <= ir.right && e.clientY >= ir.top && e.clientY <= ir.bottom;
    if (!onImg) return lbClose();
    if (e.pointerType === 'touch' || lbTouchUsed) return;
    zs > 1.01 ? lbZoomAt(1, e.clientX, e.clientY, true) : lbZoomAt(2.5, e.clientX, e.clientY, true);
  });
  lbStage.addEventListener('wheel', (e) => {
    e.preventDefault();
    lbZoomAt(zs * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY, false);
  }, { passive: false });
  // касания и мышь: таскать увеличенную, свайп влево/вправо — листать, вниз — закрыть, щипок — зум, двойной тап — зум
  const pts = new Map();
  let lbStart = null, lbPinch = null, lbMoved = false, lbTouchUsed = false, lastTap = 0;
  lbStage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') lbTouchUsed = true;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      lbStage.setPointerCapture(e.pointerId);
    } catch {}
    lbMoved = false;
    if (pts.size === 1) lbStart = { x: e.clientX, y: e.clientY, zx, zy, t: Date.now() };
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      lbPinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: zs, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    }
  });
  lbStage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && lbPinch) {
      const [a, b] = [...pts.values()];
      lbMoved = true;
      return lbZoomAt((lbPinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / lbPinch.d, lbPinch.cx, lbPinch.cy, false);
    }
    if (!lbStart) return;
    const dx = e.clientX - lbStart.x, dy = e.clientY - lbStart.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) lbMoved = true;
    if (zs > 1.01) {
      zx = lbStart.zx + dx;
      zy = lbStart.zy + dy;
      lbClamp();
      return lbApply(false);
    }
    // не увеличена: картинка ездит за пальцем (подсказка, что можно листать/закрыть)
    lbImg.style.transition = 'none';
    lbImg.style.transform = `translate(${Math.abs(dx) > Math.abs(dy) ? dx : 0}px, ${Math.abs(dy) > Math.abs(dx) && dy > 0 ? dy : 0}px)`;
    lightbox.style.background = Math.abs(dy) > Math.abs(dx) && dy > 0 ? `rgba(0,0,0,${Math.max(0.35, 0.86 - dy / 500)})` : '';
  });
  const lbUp = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size === 1) {
      const [a] = [...pts.values()];
      lbStart = { x: a.x, y: a.y, zx, zy, t: Date.now() };
      lbPinch = null;
      return;
    }
    if (pts.size) return;
    lbPinch = null;
    const st = lbStart;
    lbStart = null;
    lightbox.style.background = '';
    if (!st) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    // двойной тап — зум
    if (e.pointerType === 'touch' && !lbMoved) {
      const now = Date.now();
      if (now - lastTap < 300) {
        lastTap = 0;
        return zs > 1.01 ? lbZoomAt(1, e.clientX, e.clientY, true) : lbZoomAt(2.5, e.clientX, e.clientY, true);
      }
      lastTap = now;
      return;
    }
    if (zs > 1.01 || !lbMoved) return;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) && lbList.length > 1) return lbShow(lbI + (dx < 0 ? 1 : -1));
    if (dy > 110 && Math.abs(dy) > Math.abs(dx)) return lbClose();
    lbApply(true); // не дотянул — картинка возвращается на место
  };
  lbStage.addEventListener('pointerup', lbUp);
  lbStage.addEventListener('pointercancel', lbUp);
  // клавиатура: Esc закрывает только картинку (карточка остаётся), ←/→ листают, +/−/0 — зум
  document.addEventListener('keydown', (ev) => {
    if (!lightbox.classList.contains('on')) return;
    const r = lbStage.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const k = ev.key;
    if (k === 'Escape') lbClose();
    else if (k === 'ArrowLeft') lbShow(lbI - 1);
    else if (k === 'ArrowRight') lbShow(lbI + 1);
    else if (k === '+' || k === '=') lbZoomAt(zs * 1.5, cx, cy, true);
    else if (k === '-') lbZoomAt(zs / 1.5, cx, cy, true);
    else if (k === '0') lbZoomAt(1, cx, cy, true);
    else return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
  }, true);
  // ---------- 📌 закреп сообщений: чтобы вернуться позже. Хранится в браузере (на телефоне свой список) ----------
  const PINS_KEY = 'agentOffice.pins';
  let pins = [];
  try { pins = JSON.parse(localStorage.getItem(PINS_KEY) || '[]') || []; } catch {}
  const savePins = () => { try { localStorage.setItem(PINS_KEY, JSON.stringify(pins)); } catch {} };
  const ICO_PIN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/></svg>';
  const ICO_REPLY = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v3"/></svg>';
  const pinKey = (id, at) => id + '|' + at;
  const isPinned = (id, at) => pins.some((p) => p.k === pinKey(id, at));
  const pinBtn = Object.assign(document.createElement('button'), { className: 'mic decfab pinfab', type: 'button', textContent: '📌', title: 'Закреплённые сообщения' });
  const pinBar = Object.assign(document.createElement('div'), { id: 'pinbar', hidden: true });
  const pinBadge = Object.assign(document.createElement('span'), { className: 'decbadge', hidden: true });
  pinBtn.append(pinBadge);
  document.body.append(pinBtn, pinBar);
  // кнопки 📌 в ленте чата — подправить на месте, без перерисовки (иначе лента прыгает вниз)
  function pinSync() {
    pinBadge.textContent = String(pins.length);
    pinBadge.hidden = !pins.length;
    for (const b of document.querySelectorAll('#card .chat .msg[data-pin]')) {
      const pb = b.querySelector('.pinb');
      if (!pb) continue;
      const on = pins.some((p) => p.k === b.dataset.pin);
      pb.classList.toggle('on', on);
      pb.title = on ? 'Открепить' : 'Закрепить — вернуться к сообщению позже';
    }
  }
  function togglePin(id, it, text) {
    const k = pinKey(id, it.at), i = pins.findIndex((p) => p.k === k);
    if (i >= 0) pins.splice(i, 1);
    else {
      const a = agents.find((x) => x.id === id);
      pins.unshift({ k, id, name: a ? nick(a) || a.name : '', who: it.who, at: it.at, text: String(text).slice(0, 30000), pinnedAt: Date.now() });
      if (pins.length > 200) pins.length = 200;
    }
    savePins();
    pinSync();
    pinChatPaint();
    if (pinView) renderPinView();
    if (!pinBar.hidden) pinRender();
  }
  function pinOpen(p) {
    pinBar.hidden = true;
    if (!agents.find((x) => x.id === p.id)) return toast('Агента сейчас нет в офисе — текст остался в закрепе');
    select(p.id);
    let n = 0;
    const t = setInterval(() => {
      const el = document.querySelector('#card .chat [data-pin="' + CSS.escape(p.k) + '"]');
      if (el) {
        clearInterval(t);
        el.scrollIntoView({ block: 'center' });
        el.classList.add('pinflash');
        setTimeout(() => el.classList.remove('pinflash'), 1800);
      } else if (++n > 10) (clearInterval(t), toast('Сообщение уже не видно в ленте чата — текст в закрепе'));
    }, 300);
  }
  function pinRender() {
    pinBar.textContent = '';
    pinBar.append(Object.assign(document.createElement('button'), { type: 'button', className: 'xclose', textContent: '✕', title: 'Закрыть (Esc)', onclick: () => (pinBar.hidden = true) }));
    pinBar.append(Object.assign(document.createElement('div'), { className: 'dsec', textContent: '📌 Закреплённые сообщения' }));
    if (!pins.length) pinBar.append(Object.assign(document.createElement('div'), { className: 'dempty', textContent: 'Пока пусто. Нажми 📌 под сообщением в чате — оно появится здесь, чтобы вернуться позже.' }));
    for (const p of pins) {
      const c = document.createElement('div');
      c.className = 'dcard';
      const when = new Date(p.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      c.append(Object.assign(document.createElement('div'), { className: 'dnote', textContent: (p.name || 'агент') + ' · ' + (p.who === 'agent' ? 'ответ' : 'твоё') + ' · ' + when }));
      const tx = Object.assign(document.createElement('div'), { className: 'pintxt', textContent: p.text, title: 'Нажми — развернуть' });
      tx.addEventListener('click', () => tx.classList.toggle('open'));
      c.append(tx);
      const row = document.createElement('div');
      row.className = 'dopts';
      const open = Object.assign(document.createElement('button'), { type: 'button', textContent: '↗ К сообщению', onclick: () => pinOpen(p) });
      const cp = Object.assign(document.createElement('button'), { type: 'button', textContent: '⧉ Копировать' });
      cp.addEventListener('click', () => copyText(p.text, cp, '⧉ Копировать'));
      const un = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Открепить', onclick: () => togglePin(p.id, { at: p.at }, '') });
      row.append(open, cp, un);
      c.append(row);
      pinBar.append(c);
    }
  }
  pinBtn.addEventListener('click', () => {
    pinBar.hidden = !pinBar.hidden;
    if (!pinBar.hidden) (decBar.hidden = true, pinRender());
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !pinBar.hidden && !(ev.target.closest && ev.target.closest('textarea,input'))) pinBar.hidden = true;
  });
  // в самой карточке: кнопка «📌 N» (рядом с Codex/Kimi) показывает вместо ленты закреплённое этого чата
  var pinView = false;
  const pinChatBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'cdx pinc', hidden: true });
  q('.cdx.kmi').after(pinChatBtn);
  const pinsHere = () => pins.filter((p) => p.id === selected);
  function pinChatPaint() {
    const n = pinsHere().length;
    pinChatBtn.hidden = !n && !pinView;
    pinChatBtn.textContent = pinView ? '← К чату' : '📌 ' + n;
    pinChatBtn.title = pinView ? 'Вернуться к переписке' : 'Закреплённые сообщения этого чата';
    pinChatBtn.classList.toggle('on', pinView);
  }
  function pinLeave(k) {
    pinView = false;
    pinChatPaint();
    const box = q('.chat');
    box.dataset.key = '';
    renderChat();
    if (!k) return;
    const el = box.querySelector('[data-pin="' + CSS.escape(k) + '"]');
    if (!el) return toast('Сообщение уже не видно в ленте чата — текст в закрепе');
    el.scrollIntoView({ block: 'center' });
    el.classList.add('pinflash');
    setTimeout(() => el.classList.remove('pinflash'), 1800);
  }
  function renderPinView() {
    const box = q('.chat'), list = pinsHere();
    if (!list.length) return pinLeave();
    box.dataset.key = '';
    box.textContent = '';
    box.append(Object.assign(document.createElement('div'), { className: 'empty', textContent: '📌 Закреплённые в этом чате: ' + list.length }));
    for (const p of list) {
      const b = document.createElement('div');
      b.className = 'msg ' + (p.who === 'agent' ? 'agent' : 'you');
      const body = document.createElement('div');
      body.className = 'mb';
      richText(body, p.text);
      const meta = document.createElement('div');
      meta.className = 'mm';
      meta.append(Object.assign(document.createElement('span'), { className: 'mt', textContent: (p.who === 'agent' ? 'агент · ' : 'ты · ') + new Date(p.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' ' }));
      const mkb = (t, f) => meta.append(Object.assign(document.createElement('button'), { type: 'button', className: 'pinb on', textContent: t, onclick: (ev) => (ev.stopPropagation(), f()) }), ' ');
      mkb('↗ в чате', () => pinLeave(p.k));
      mkb('⧉', () => copyText(p.text));
      mkb('✕ открепить', () => togglePin(p.id, { at: p.at }, ''));
      b.append(body, meta);
      box.append(b);
    }
    box.scrollTop = 0;
  }
  pinChatBtn.addEventListener('click', () => {
    pinView = !pinView;
    pinChatPaint();
    pinView ? renderPinView() : pinLeave();
  });
  pinSync();
  // длинные сообщения: какие развёрнуты (переживает перерисовку) и нарезка на части по абзацам
  const openMsgs = new Set();
  const CHUNK = 3500;
  function splitLong(t, n) {
    if (t.length <= n) return [t];
    const out = [];
    let rest = t;
    while (rest.length > n) {
      let cut = rest.lastIndexOf('\n\n', n);
      if (cut < n * 0.5) cut = rest.lastIndexOf('\n', n);
      if (cut < n * 0.5) cut = rest.lastIndexOf(' ', n);
      if (cut < n * 0.5) cut = n;
      out.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).replace(/^\s+/, '');
    }
    if (rest) out.push(rest);
    return out;
  }
  function renderChat() {
    const box = q('.chat');
    if (!selected || chatData.id !== selected) return;
    if (pinView) return; // открыт список закреплённого этого чата
    const a = agents.find((x) => x.id === selected);
    let items = chatData.items.slice();
    // ответ из журнала догружается раз в несколько секунд — свежий последний ответ берём прямо из данных агента
    if (a && a.reply && !items.some((x) => x.who === 'agent' && x.at === a.reply.at)) items.push({ who: 'agent', at: a.reply.at, text: a.reply.text });
    // что ты отправлял из офиса — тоже в ленту
    // то, что дошло через Директора, уже есть в журнале агента — показываем как «из офиса», без повтора
    items = items.map((x) => (x.who === 'you' && x.via === 'office' ? { ...x, who: 'office', phase: 'done' } : x));
    // отправленное из офиса потом приходит в журнал агента обычным вводом («ты») — это то же сообщение, не дублируем:
    // журнальная копия становится «ты из офиса ✓», локальная запись не добавляется
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const same = (m) => (x) => (x.who === 'office' || x.who === 'you') && x.at >= m.at - 5000 && x.at - m.at < 600000 && norm(x.text) === norm(m.text);
    for (const m of sentLog.get(selected) || []) {
      const twin = items.find(same(m));
      if (twin) {
        if (twin.who === 'you') Object.assign(twin, { who: 'office', phase: twin.phase || 'done' });
      } else items.push({ who: 'office', at: m.at, text: m.text, phase: m.phase });
    }
    items.sort((x, y) => x.at - y.at);
    items = items.slice(-40);
    const key = items.map((x) => x.who + x.at + (x.phase || '') + (x.n || '')).join('|') + (a ? a.status : '');
    if (box.dataset.key === key) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40 || !box.dataset.key;
    box.dataset.key = key;
    box.textContent = '';
    if (!items.length) box.append(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Сегодня разговора ещё не было.' }));
    for (const it of items) {
      // ход работы: агент молча делает шаги — показываем сколько и какие, чтобы было видно, что не завис
      if (it.who === 'work') {
        const w = document.createElement('details');
        w.className = 'msg work';
        if (openMsgs.has('work')) w.open = true;
        w.addEventListener('toggle', () => (w.open ? openMsgs.add('work') : openMsgs.delete('work')));
        const busyNow = a && a.status === 'busy';
        const last = it.acts.length ? it.acts[it.acts.length - 1].text : '';
        const sum = document.createElement('summary');
        sum.textContent = (busyNow ? '⚙️ Работает' : '⏸ Остановился') + ' · ' + it.n + ' ' + (it.n % 10 === 1 && it.n % 100 !== 11 ? 'действие' : [2, 3, 4].includes(it.n % 10) && ![12, 13, 14].includes(it.n % 100) ? 'действия' : 'действий') + ' без ответа · последнее в ' + new Date(it.at).toTimeString().slice(0, 5) + (last ? ': ' + last : '');
        w.append(sum);
        const ul = document.createElement('div');
        ul.className = 'acts';
        for (const x of it.acts) ul.append(Object.assign(document.createElement('div'), { textContent: new Date(x.at).toTimeString().slice(0, 5) + '  ' + x.text }));
        w.append(ul);
        box.append(w);
        continue;
      }
      const time = new Date(it.at).toTimeString().slice(0, 5);
      const full = it.who === 'agent' ? it.text.replace(/\*\*/g, '') : it.text;
      // Длинный ответ разбит на сообщения с возможностью свернуть текст.
      const parts = it.who === 'agent' ? splitLong(full, CHUNK) : [full];
      parts.forEach((txt, pi) => {
        const b = document.createElement('div');
        b.className = 'msg ' + it.who + (it.phase ? ' ' + it.phase : '');
        const body = document.createElement('div');
        body.className = 'mb';
        richText(body, txt);
        const meta = document.createElement('div');
        meta.className = 'mm';
        const part = parts.length > 1 ? ' · часть ' + (pi + 1) + ' из ' + parts.length : '';
        meta.textContent =
          (it.who === 'agent' ? 'агент · ' + time : it.who === 'office' ? 'ты из офиса · ' + time + (it.phase === 'done' ? ' ✓' : it.phase === 'fail' ? ' ✗' : it.phase === 'go' ? ' …' : '') : 'ты · ' + time) + part;
        { const mt = document.createElement('span'); mt.className = 'mt'; mt.textContent = meta.textContent; meta.textContent = ''; meta.append(mt); }
        // 📌 закрепить сообщение целиком (кнопка — под первой частью)
        if (pi === 0 && selected) {
          const pk = pinKey(selected, it.at), sid = selected;
          b.dataset.pin = pk;
          const pb = Object.assign(document.createElement('button'), { type: 'button', className: 'pinb' + (isPinned(sid, it.at) ? ' on' : ''), innerHTML: ICO_PIN, title: isPinned(sid, it.at) ? 'Открепить' : 'Закрепить — вернуться к сообщению позже' });
          pb.addEventListener('click', (ev) => (ev.stopPropagation(), togglePin(sid, it, full)));
          meta.append(' ', pb);
          const rb = Object.assign(document.createElement('button'), { type: 'button', className: 'pinb rplyb', innerHTML: ICO_REPLY, title: 'Ответить на это сообщение: цитата уйдёт агенту вместе с твоим комментарием' });
          rb.addEventListener('click', (ev) => (ev.stopPropagation(), setReply({ who: it.who, at: it.at, text: full })));
          meta.append(' ', rb);
        }
        const k = it.who + it.at + ':' + pi;
        const lines = txt.split('\n').length + Math.floor(txt.length / 70);
        // свернуть: свои сообщения — от 1000 знаков (короче показываем целиком), ответы агента — длиннее 28 строк (на телефоне — 120)
        const long = it.who === 'agent' ? lines > (mobileMode ? 120 : 28) : txt.length >= 1000;
        if (long) {
          b.classList.add('long');
          if (openMsgs.has(k)) b.classList.add('open');
          const tg = document.createElement('button');
          tg.className = 'more';
          const paint = () => (tg.textContent = b.classList.contains('open') ? 'Свернуть ▴' : 'Показать полностью ▾');
          paint();
          tg.addEventListener('click', (ev) => {
            ev.stopPropagation();
            b.classList.toggle('open');
            b.classList.contains('open') ? openMsgs.add(k) : openMsgs.delete(k);
            paint();
          });
          if (it.who !== 'agent') b.addEventListener('click', () => tg.click());
          b.append(body, tg, meta);
        } else b.append(body, meta);
        // картинки сообщения — под последней частью
        if (pi === parts.length - 1) {
          const imgs = imagesOf(it);
          if (imgs.length) b.insertBefore(chatThumbs(imgs), meta);
        }
        if (!txt.trim() && it.who !== 'agent') body.remove();
        box.append(b);
      });
    }
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }
  function select(id) {
    if (mic && id !== selected) mic.cancel(); // диктовка — только тому, кому начали
    if (id && id !== '__boss') markSeen(id);
    if (id !== selected) (chatData = { id: null, items: [] }), (q('.chat').dataset.key = ''), (q('.chat').textContent = '');
    setTimeout(requestChat, 0);
    if (selected !== id) card.classList.remove('editing', 'boss'), (q('.cfg').textContent = '✎ Настроить');
    if (selected !== id) showResult(''), card.classList.remove('asking');
    if (selected !== id) {
      saveDraft(); // недописанное сообщение остаётся у агента: закрыл окно — при открытии текст на месте
      input.value = (id && drafts[id]) || '';
    growInput();
      for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
      files = [];
    }
    if (id !== selected) { pinView = false; try { setReply(null); } catch {} }
    selected = id;
    try { pinChatPaint(); } catch {}
    shown = '';
    cardAt = null;
    renderCard();
    renderFiles();
    if (id) {
      last = 0; // перерисовать кадр, чтобы узнать позицию агента
      requestAnimationFrame(() => placeCard(true));
      // на телефоне/планшете клавиатура не выскакивает сама: сначала читаешь переписку, тап по полю — пишешь
      if (!mobileMode) input.focus({ preventScroll: true });
      card.classList.remove('plusopen', 'infoopen');
    }
  }
  // текст команды с путями прикреплённых файлов
  // «🤝 + Codex»: к поручению — просьба работать в паре с Codex (MCP-сервер codex у всех агентов)
  let withCodex = false, withKimi = false;
  // «🌙 Kimi»: к поручению — просьба отдать разведку Kimi (MCP kimi, ~/.agent-office/kimi): режимы code и web, только чтение
  const KIMI_NOTE =
    'Возьми в напарники Kimi (MCP-инструменты kimi: kimi_run / kimi_wait; если отложены — загрузи через ToolSearch «select:mcp__kimi__kimi_run,mcp__kimi__kimi_wait»). Отдай ему параллельно разведку: mode "code" — поиск и чтение по папке проекта (cwd — абсолютный путь рабочего проекта), mode "web" — поиск в интернете и чтение страниц. Он только читает. Данные уходят в Moonshot (Китай): только код и открытые источники — без данных клиентов, секретов, прод-логов и выгрузок с заказами. Ключевые факты из его ответа перепроверь сам.';
  const CODEX_NOTE =
    'Возьми в напарники Codex (MCP-инструменты codex: codex_run / codex_wait): отдай ему параллельно то, что он сделает хорошо — поиск и сбор фактов, вторую версию решения или независимое ревью твоего результата. Сверь его вывод со своим, проверь сам, прежде чем принимать, и в ответе коротко скажи, что сделал Codex.';
  // ↩ ответ на сообщение: цитата в начало поручения, чтобы агент понял, о чём речь
  let replyTo = null;
  const rplyBar = Object.assign(document.createElement('div'), { className: 'rplybar', hidden: true });
  q('.files').before(rplyBar);
  function setReply(r) {
    replyTo = r;
    rplyBar.hidden = !r;
    rplyBar.textContent = '';
    if (!r) return;
    const prev = r.text.replace(/\s+/g, ' ').trim();
    rplyBar.append(
      Object.assign(document.createElement('span'), { className: 'rpl-t', textContent: '↩ ' + (r.who === 'agent' ? 'Ответ на сообщение агента: ' : 'Ответ на твоё сообщение: ') + (prev.length > 140 ? prev.slice(0, 140) + '…' : prev) }),
      Object.assign(document.createElement('button'), { type: 'button', className: 'rpl-x', textContent: '✕', title: 'Убрать цитату', onclick: () => setReply(null) })
    );
    input.focus();
  }
  function replyBlock(r) {
    const MAX = 4000, t = r.text.trim();
    const body = (t.length > MAX ? t.slice(0, MAX) + '\n[…обрезано]' : t).split('\n').map((l) => '> ' + l).join('\n');
    const when = new Date(r.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return '↩ Это ответ на ' + (r.who === 'agent' ? 'твоё сообщение выше в этом разговоре' : 'моё сообщение выше в этом разговоре') + ' (' + when + '). Цитата:\n' + body + '\n\nМой комментарий к ней:';
  }
  function composed() {
    const paths = files.filter((f) => f.path).map((f) => f.path);
    const quote = input.value.trim() && replyTo ? replyBlock(replyTo) : '';
    return withMentions([quote, input.value.trim(), paths.length ? (paths.length > 1 ? 'Файлы:\n' : 'Файл: ') + paths.join('\n') : '', input.value.trim() && withCodex ? CODEX_NOTE : '', input.value.trim() && withKimi ? KIMI_NOTE : '']
      .filter(Boolean)
      .join('\n\n'));
  }
  // ---------- @упоминания коллег ----------
  const normM = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е');
  function mentionables() {
    return agents
      .filter((a) => !a.id.startsWith('tab:') && a.pid)
      .map((a) => ({ a, label: nick(a) || a.name, sub: [nick(a) && a.name, a.group].filter(Boolean).join(' · ') }));
  }
  // в конец задачи — кто упомянут и как им написать (адрес точный: имена вкладок бывают одинаковые)
  function withMentions(text) {
    if (!text || !text.includes('@')) return text;
    const found = [];
    for (const m of mentionables().sort((x, y) => y.label.length - x.label.length))
      if (text.includes('@' + m.label) && !found.some((f) => f.a.id === m.a.id)) found.push(m);
    if (!found.length) return text;
    const lines = found.map((m) => '• @' + m.label + ' — «' + m.a.name + '»' + (m.a.group ? ', отдел «' + m.a.group + '»' : '') + (m.a.sock ? ': SendMessage на uds:' + m.a.sock : m.a.peer ? ': SendMessage на «' + m.a.peer + '»' : ''));
    return text + '\n\n— Упомянутые коллеги (это другие агенты-сотрудники; написать им — инструментом SendMessage, адрес точный):\n' + lines.join('\n');
  }
  // подсказки после «@» в любом поле ввода
  const mBox = document.createElement('div'); // mk объявлен ниже — здесь его ещё нельзя
  mBox.id = 'mentions';
  document.body.append(mBox);
  let mFor = null, mList = [], mSel = 0, mStart = -1;
  function mentionTarget(el) {
    const caret = el.selectionStart, before = el.value.slice(0, caret);
    const m = /(^|[\s(,.;:!?«"])@([^\s@]{0,24})$/u.exec(before);
    return m ? { start: caret - m[2].length - 1, q: m[2] } : null;
  }
  function closeMentions() {
    mBox.classList.remove('on');
    mFor = null;
  }
  function renderMentions(el) {
    const t = mentionTarget(el);
    if (!t) return closeMentions();
    const qn = normM(t.q);
    mList = mentionables()
      .filter((m) => !qn || normM(m.label + ' ' + m.sub).split(/[\s·]+/).some((w) => w.startsWith(qn)) || normM(m.label).includes(qn))
      .slice(0, 8);
    if (!mList.length) return closeMentions();
    mFor = el;
    mStart = t.start;
    mSel = Math.min(mSel, mList.length - 1);
    mBox.textContent = '';
    mList.forEach((m, i) => {
      const row = mk('div', 'mitem' + (i === mSel ? ' on' : ''));
      row.append(mk('b', '', '@' + m.label), mk('span', '', m.sub));
      row.addEventListener('mousedown', (ev) => (ev.preventDefault(), pickMention(i)));
      mBox.append(row);
    });
    const r = el.getBoundingClientRect();
    mBox.style.left = Math.round(r.left) + 'px';
    mBox.style.width = Math.round(Math.min(320, r.width)) + 'px';
    mBox.classList.add('on');
    const h = mBox.offsetHeight;
    mBox.style.top = Math.round(r.top - h - 4 > 4 ? r.top - h - 4 : r.bottom + 4) + 'px';
  }
  function pickMention(i) {
    const m = mList[i], el = mFor;
    if (!m || !el) return;
    const caret = el.selectionStart, ins = '@' + m.label + ' ';
    el.value = el.value.slice(0, mStart) + ins + el.value.slice(caret);
    el.selectionStart = el.selectionEnd = mStart + ins.length;
    el.dispatchEvent(new Event('input'));
    closeMentions();
    el.focus();
  }
  function attachMentions(el) {
    el.addEventListener('input', () => ((mSel = 0), renderMentions(el)));
    el.addEventListener('click', () => renderMentions(el));
    el.addEventListener('blur', () => setTimeout(() => mFor === el && closeMentions(), 120));
    // стрелки/Enter/Tab/Esc — пока открыт список, перехватываем раньше остальных обработчиков
    el.addEventListener('keydown', (ev) => {
      if (mFor !== el || !mBox.classList.contains('on')) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        mSel = (mSel + (ev.key === 'ArrowDown' ? 1 : mList.length - 1)) % mList.length;
        renderMentions(el);
      } else if ((ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) || ev.key === 'Tab') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        pickMention(mSel);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        closeMentions();
      }
    }, true);
  }
  attachMentions(input);
  function clearDraft() {
    setReply(null);
    input.value = '';
    saveDraft();
    growInput();
    for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
    files = [];
    renderFiles();
  }
  // Отправить — через Директора, без перехода в VS Code
  let relaySeq = 0;
  const relayWaiters = new Map(); // reqId -> resolve
  // что ты отправлял этому агенту из офиса: последние сообщения и их судьба
  const sentLog = new Map(); // agentId -> [{ reqId, text, at, phase }]
  try {
    const saved = JSON.parse(localStorage.getItem('agentOffice.sent') || '{}');
    for (const [k, v] of Object.entries(saved)) sentLog.set(k, v.map((e) => (e.phase === 'go' ? { ...e, phase: 'sent' } : e)));
  } catch {}
  function saveSent() {
    try {
      localStorage.setItem('agentOffice.sent', JSON.stringify(Object.fromEntries(sentLog)));
    } catch {}
  }
  function renderSent(id) {
    const box = q('.sent');
    const list = (sentLog.get(id) || []).slice(-3).reverse();
    box.textContent = '';
    if (!list.length) return;
    const l = document.createElement('div');
    l.className = 'lbl';
    l.textContent = 'Ты из офиса';
    box.append(l);
    for (const m of list) {
      const row = document.createElement('div');
      row.className = 'msg ' + m.phase;
      const st = document.createElement('span');
      st.className = 'ms';
      st.textContent = (m.phase === 'go' ? 'несу…' : m.phase === 'done' ? '✓ доставлено' : m.phase === 'sent' ? 'отправлено' : '✗ не дошло') + ' · ' + dur(Date.now() - m.at) + ' назад';
      const tx = document.createElement('span');
      tx.className = 'mt';
      tx.textContent = m.text.length > 160 ? m.text.slice(0, 160) + '…' : m.text;
      row.append(st, tx);
      box.append(row);
    }
  }

  function relay() {
    if (!selected || files.some((f) => f.pending)) return;
    const text = composed();
    if (!text) return;
    const reqId = Date.now() * 100 + (++relaySeq % 100); // не повторяется и после перезагрузки страницы
    relays.set(selected, { phase: 'go', reqId, at: performance.now() });
    const log = sentLog.get(selected) || [];
    log.push({ reqId, text, at: Date.now(), phase: 'go' });
    sentLog.set(selected, log.slice(-10));
    saveSent();
    renderSent(selected);
    vscode.postMessage({ type: 'relay', reqId, id: selected, text });
    lastText = text;
    showResult('relaying');
    clearDraft();
  }
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'relayed') return;
    if (m.ok) SFX.paper();
    const waiter = relayWaiters.get(m.reqId);
    if (waiter) relayWaiters.delete(m.reqId), waiter(m);
    const r = relays.get(m.id);
    if (r && r.reqId === m.reqId) Object.assign(r, { phase: m.ok ? 'done' : 'fail', at: performance.now() });
    const log = sentLog.get(m.id) || [];
    const entry = log.find((e) => e.reqId === m.reqId);
    if (entry) {
      entry.phase = m.ok ? 'done' : 'fail';
      saveSent();
      if (m.id === selected) renderSent(m.id);
    }
    if (m.id !== selected) return;
    if (m.ok) {
      const el = q('.result');
      el.className = 'result ok';
      el.textContent = m.how === 'typed' ? 'Доставлено — вписано агенту от твоего имени, дословно.' : m.exact === false ? 'Доставлено, но Директор чуть изменил текст — проверь во вкладке.' : 'Доставлено — агент получил поручение.';
    } else {
      const el = q('.result');
      el.className = 'result bad';
      el.textContent = 'Не доставлено: ' + (m.error || 'ошибка') + '. Текст вернул в поле.';
      if (!input.value) input.value = lastText;
    }
  });

  // «Во вкладку» — старый путь: текст в поле ввода вкладки агента
  function send() {
    const paths = files.filter((f) => f.path).map((f) => f.path);
    if (!selected || files.some((f) => f.pending)) return;
    const text = [input.value.trim(), paths.length ? (paths.length > 1 ? 'Файлы:\n' : 'Файл: ') + paths.join('\n') : '']
      .filter(Boolean)
      .join('\n\n');
    if (!text) return;
    vscode.postMessage({ type: 'prompt', id: selected, text });
    lastText = text;
    showResult('');
    setReply(null);
    input.value = '';
    growInput();
    for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
    files = [];
    renderFiles();
  }
  q('.x').addEventListener('click', () => select(null));
  q('.open').addEventListener('click', () => selected && vscode.postMessage({ type: 'open', id: selected }));
  q('.go').addEventListener('click', relay);
  // очередь агента: задача ждёт, пока он не закончит текущую, потом Директор отдаёт её сам
  function later() {
    if (!selected || selected === '__boss' || selected.startsWith('tab:') || files.some((f) => f.pending)) return;
    const text = composed();
    if (!text) return;
    const a = agents.find((x) => x.id === selected);
    vscode.postMessage({ type: 'queue', op: 'add', text, agent: selected, agentName: a ? nick(a) || a.name : '' });
    clearDraft();
    const el = q('.result');
    el.className = 'result ok';
    el.textContent = '📋 В очереди агента — Директор отдаст, как только он закончит текущую задачу.';
  }
  q('.later').addEventListener('click', later);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey) && ev.shiftKey) ev.preventDefault(), ev.stopImmediatePropagation(), later();
  }, true);
  function renderPool() {
    const box = q('.pool');
    const mine = (queueData.items || []).filter((i) => i.agent === selected && (i.state === 'wait' || i.state === 'sending'));
    const key = mine.map((i) => i.id + i.state).join('|') + (queueData.paused ? 'p' : '');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    if (!mine.length) return;
    box.append(mk('div', 'ph2', '📋 Очередь агента · ' + mine.length + (queueData.paused ? ' · раздача на паузе' : '')));
    mine.forEach((it, k) => {
      const row = mk('div', 'pitem' + (it.state === 'sending' ? ' s' : ''));
      row.append(mk('span', 'pn', k + 1 + '.'), mk('span', 'pt', it.text));
      if (it.state === 'sending') row.append(mk('span', 'pst', 'несёт Директор…'));
      else {
        if (k > 0) {
          const up = mk('button', '', '↑');
          up.title = 'Выше';
          up.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'up', id: it.id }));
          row.append(up);
        }
        const rm = mk('button', '', '✕');
        rm.title = 'Убрать из очереди';
        rm.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'remove', id: it.id }));
        row.append(rm);
      }
      box.append(row);
    });
  }
  setInterval(() => selected && card.classList.contains('on') && renderPool(), 1000);
  // Скиллы, использованные сегодня, и скиллы отдела.
  function renderSkills(a) {
    const box = q('.skillsbox');
    const used = (a && a !== BOSS && a.stats && a.stats.skills) || [];
    const dept = (a && a !== BOSS && a.deptSkills) || null;
    const key = JSON.stringify([used.map((x) => [x.name, x.n]), dept]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    if (!used.length && !dept) return;
    box.append(mk('div', 'ph2', '🧰 Скиллы' + (dept ? ' · у отдела ' + dept.length : ' · общие скиллы')));
    const row = mk('div', 'skrow');
    for (const x of used) {
      const b = mk('span', 'skb used', x.name + (x.n > 1 ? ' ×' + x.n : ''));
      b.title = 'Сегодня пользовался ' + x.n + ' раз, последний — в ' + hhmm(x.at);
      row.append(b);
    }
    if (!used.length) row.append(mk('span', 'cmeta', 'сегодня скиллами не пользовался'));
    box.append(row);
    if (dept && dept.length) {
      const det = mk('details', 'citem');
      det.append(mk('summary', '', 'Набор отдела'), mk('div', 'ctext', dept.join(', ')));
      box.append(det);
    }
  }
  function renderCrons(a) {
    const box = q('.crons');
    const list = a && a !== BOSS ? cronLines(a) : [];
    const key = JSON.stringify(list.map((c) => [c.when, c.next, c.last, c.runs, c.text]));
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    if (!list.length) return;
    box.append(mk('div', 'ph2', '🔁 Повторяющиеся задачи · ' + list.length));
    for (const c of list) {
      const row = mk('details', 'citem');
      const sum = mk('summary', '');
      sum.append(mk('b', '', c.icon + ' ' + c.when), mk('span', 'cmeta', [c.next ? 'дальше в ' + hhmm(c.next) : '', c.last ? 'последний раз в ' + hhmm(c.last) : '', c.runs ? 'сработала ' + c.runs + ' раз' : ''].filter(Boolean).join(' · ')));
      row.append(sum, mk('div', 'ctext', c.text || ''));
      box.append(row);
    }
  }
  // ---------- остановка агента ----------
  q('.stop').addEventListener('click', () => card.classList.toggle('asking'));
  q('.thx').addEventListener('click', () => {
    if (!selected || selected === '__boss') return;
    const raw = input.value.trim();
    const text = raw && raw.length <= 80 ? raw : 'Спасибо!';
    if (raw && raw.length <= 80) clearDraft();
    hrAct({ op: 'thanks', id: selected, text }, (m) => {
      const el = q('.result');
      el.className = 'result ' + (m.ok ? 'ok' : 'bad');
      el.textContent = m.ok ? '💛 «' + text + '» — наклейка на мониторе на сутки, а в газете будет строчка.' : 'Не получилось: ' + (m.error || 'ошибка');
      if (m.ok && soundOn) SFX.done();
    });
  });
  q('.zenbtn').addEventListener('click', () => {
    if (!selected || selected === '__boss') return;
    meditate.set(selected, now());
    vscode.postMessage({ type: 'compact', id: selected });
    const el = q('.result');
    el.className = 'result ok';
    el.textContent = 'Открываю вкладку агента с набранной /compact — нажми там Enter. Пока память сжимается, агент медитирует.';
    renderCard();
  });
  q('.stopask .cancel').addEventListener('click', () => card.classList.remove('asking'));
  function stopAgent(mode) {
    if (!selected) return;
    card.classList.remove('asking');
    const el = q('.result');
    el.className = 'result wait';
    el.textContent = mode === 'hard' ? 'Выключаю агента…' : 'Директор несёт «стоп»…';
    if (mode === 'soft') relays.set(selected, { phase: 'go', reqId: -1, at: performance.now() });
    vscode.postMessage({ type: 'stop', id: selected, mode });
  }
  q('.stopask .soft').addEventListener('click', () => stopAgent('soft'));
  q('.stopask .hard').addEventListener('click', () => stopAgent('hard'));
  const fireFromCard = (how) => {
    if (!selected || selected === '__boss') return;
    card.classList.remove('asking');
    const el = q('.result');
    el.className = 'result wait';
    el.textContent = how === 'stop' ? 'Увольняю…' : 'Убираю из офиса…';
    hrAct({ op: 'fire', id: selected, how }, (m) => {
      el.className = 'result ' + (m.ok ? 'ok' : 'bad');
      el.textContent = m.ok ? (how === 'stop' ? 'Уволен и выключен.' : 'Убран из офиса.') + ' Вернуть можно в «👥 Кадры».' : 'Не получилось: ' + (m.error || 'ошибка');
      if (m.ok) setTimeout(() => select(null), 1200);
    });
  };
  q('.stopask .fire').addEventListener('click', () => fireFromCard('stop'));
  q('.stopask .firehide').addEventListener('click', () => fireFromCard('hide'));
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'fired' || m.id !== selected) return;
    const el = q('.result');
    el.className = 'result ' + (m.ok ? 'ok' : 'bad');
    el.textContent = m.ok ? 'Уволен: агент остановлен и удалён.' : 'Не получилось: ' + (m.error || 'ошибка');
  });
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m && m.type === 'attached') toast(m.ok ? 'Открыл Терминал — там разговор с агентом. Выйти, оставив агента работать: Ctrl+Z' : 'Не открылся Терминал: ' + (m.error || 'ошибка'));
  });
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'stopped') return;
    const r = relays.get(m.id);
    if (m.mode === 'soft' && r && r.reqId === -1) Object.assign(r, { phase: m.ok ? 'done' : 'fail', at: performance.now() });
    if (m.id !== selected) return;
    const el = q('.result');
    el.className = 'result ' + (m.ok ? 'ok' : 'bad');
    el.textContent = !m.ok
      ? 'Не получилось: ' + (m.error || 'ошибка')
      : m.mode === 'hard'
        ? m.stopped ? 'Агент выключен. Продолжить — открой его вкладку.' : 'Сигнал отправлен, агент завершается…'
        : 'Директор передал «стоп» — агент остановится после текущего шага.';
  });
  q('.paste').addEventListener('click', send);
  // одна кнопка «Вкладка»: пустое поле — просто открыть, есть текст — вставить его во вкладку
  q('.ibtn').addEventListener('click', () => {
    if (!selected) return;
    const sa = agents.find((x) => x.id === selected);
    if (!sa) return;
    const toBg = sa.kind !== 'bg';
    const go = (force) =>
      fetch(toBg ? 'background' : 'interactive', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: selected, force }) })
        .then((r) => r.json())
        .then((j) => {
          if (j.busy && confirm('Агент сейчас работает. Остановить его на середине и ' + (toBg ? 'вернуть в офис?' : 'перевести в обычную сессию?'))) return go(true);
          toast(j.ok ? (toBg ? 'Вернул в офис — агент поднимается в фоне' : 'Открыл Терминал — обычная сессия, фоновое задание остановлено') : 'Не вышло: ' + (j.error || 'ошибка'));
        })
        .catch((e) => toast('Не вышло: ' + e));
    go(false);
  });
  q('.tabbtn').addEventListener('click', () => {
    if (!selected) return;
    const sa = agents.find((x) => x.id === selected);
    if (sa && sa.kind === 'bg') return vscode.postMessage({ type: 'attach', id: selected });
    if (composed()) return send();
    vscode.postMessage({ type: 'open', id: selected });
  });
  input.addEventListener('keydown', (ev) => {
    if (isSendKey(ev)) {
      ev.preventDefault();
      relay();
    }
    if (ev.key === 'Escape') select(null);
  });
  document.addEventListener('keydown', (ev) => ev.key === 'Escape' && select(null));
  setInterval(() => selected && selected !== '__boss' && (q('.st').textContent = statusText(agents.find((x) => x.id === selected) || { status: 'idle', since: now() })), 1000);

  // ---------- перестановка отделов мышью: тащи за табличку с названием на другой отдел ----------
  let dragDept = null, skipClick = false;
  const artPt = (ev) => {
    const r = cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / S, y: (ev.clientY - r.top) / S };
  };
  const deptAt = (p) => (lay.depts || []).find((g) => g.name && p.x >= g.x && p.x < g.x + g.w && p.y >= g.y && p.y < g.y + g.h);
  cv.addEventListener('mousedown', (ev) => {
    const id = hitId(ev);
    if (ev.button !== 0 || !id || !id.startsWith('__dept:')) return;
    dragDept = { name: id.slice(7), sx: ev.clientX, sy: ev.clientY, moved: false, at: artPt(ev), over: null };
  });
  window.addEventListener('mousemove', (ev) => {
    if (!dragDept) return;
    if (!dragDept.moved && Math.hypot(ev.clientX - dragDept.sx, ev.clientY - dragDept.sy) > 6) dragDept.moved = true;
    if (!dragDept.moved) return;
    dragDept.at = artPt(ev);
    const g = deptAt(dragDept.at);
    dragDept.over = g && g.name !== dragDept.name ? g.name : null;
    cv.style.cursor = 'grabbing';
  });
  window.addEventListener('mouseup', () => {
    if (!dragDept) return;
    const d = dragDept;
    dragDept = null;
    cv.style.cursor = '';
    if (!d.moved) return;
    skipClick = true;
    setTimeout(() => (skipClick = false), 50);
    if (!d.over || !office.layout || !Array.isArray(office.layout.depts)) return;
    // меняем местами; цвета закрепляем за отделами, чтобы не перекрасились
    const lt = JSON.parse(JSON.stringify(office.layout));
    lt.depts.forEach((x, i) => Number.isInteger(x.c) || (x.c = i));
    const a = lt.depts.findIndex((x) => x.name === d.name), b = lt.depts.findIndex((x) => x.name === d.over);
    if (a < 0 || b < 0) return;
    [lt.depts[a], lt.depts[b]] = [lt.depts[b], lt.depts[a]];
    saveLayout(lt);
    layout();
    if (soundOn) SFX.paper();
  });
  cv.addEventListener('click', (ev) => {
    if (skipClick) return;
    const id = hitId(ev);
    if (id === '__cat') return petCat();
    if (id === '__bowl') return feedCat();
    if (id === '__clock') return clockClick();
    if (id === '__cal') return openCal();
    if (id === '__party') return toggleParty();
    if (id === '__partyEnd') return partyOn() && toggleParty();
    if (id === '__board') return openAgenda();
    if (id === '__light') return flipLight();
    if (id && id.startsWith('__calag:')) return openCal(id.slice(8));
    if (id && id.startsWith('__water:')) return waterPlant(id.slice(8));
    if (id === '__ship') return openShip();
    if (id === '__star') return renderPaper(), paperP.open();
    if (id === '__zen') return openZenInfo();
    if (id && id.startsWith('__plan:')) return openPlanOf(id.slice(7));
    if (id && id.startsWith('__hireto:')) return openHire(false, id.slice(9));
    if (id && id.startsWith('__dept:')) return openGroup(id.slice(7));
    if (id && id.startsWith('__files:')) return openFiles(id.slice(8));
    if (id === '__limits') {
      limPanel.classList.add('on');
      return renderLimits();
    }
    if (id === '__inbox') return openInbox();
    if (id === '__boss') {
      select('__boss');
      return toggleEditor(true);
    }
    const a = id ? agents.find((x) => x.id === id) : null;
    select(a ? a.id : null);
  });
  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'agents') setAgents(ev.data.agents, ev.data.now);
    if (ev.data && ev.data.type === 'history') {
      history = ev.data.data;
      renderTimeline();
    }
    if (ev.data && ev.data.type === 'newspaper') {
      if (ev.data.data !== undefined) paper = ev.data.data;
      else if (!ev.data.error) paper = ev.data;
      renderPaper(ev.data.error);
    }
  });
  wrap.addEventListener('scroll', () => placeCard(false));

  // ---------- панели ----------
  const panels = [];
  // «📋 Планы»: все агенты — на каком шаге, сколько сделано, кто давно висит на одном шаге
  let plansP = null;
  function openPlans() {
    if (plansP.el.classList.contains('on')) return plansP.close();
    renderPlans();
    plansP.open();
  }
  function renderPlans() {
    const b = plansP.body;
    b.textContent = '';
    const list = agents.filter((a) => a.id !== '__boss' && planFresh(a.stats && a.stats.plan)).sort((x, y) => (y.stats.plan.at || 0) - (x.stats.plan.at || 0));
    const none = agents.filter((a) => a.id !== '__boss' && !a.id.startsWith('tab:') && !planFresh(a.stats && a.stats.plan));
    if (!list.length) b.append(mk('div', 'hint', 'Пока ни у кого нет плана. Агенты составляют его, когда берут задачу больше пары шагов.'));
    for (const a of list) {
      const pl = a.stats.plan;
      const d = document.createElement('details');
      d.className = 'planrow';
      const sum = document.createElement('summary');
      const stuck = pl.curSince && now() - pl.curSince > 3600 * 1000 && a.status !== 'idle';
      const bar = Object.assign(document.createElement('span'), { className: 'pbar' });
      bar.append(Object.assign(document.createElement('i'), { style: 'width:' + Math.round((pl.done / pl.total) * 100) + '%' }));
      sum.append(
        Object.assign(document.createElement('b'), { textContent: (nick(a) || a.name) + ' · ' + (a.group || '') }),
        Object.assign(document.createElement('span'), { className: 'pnum', textContent: pl.done + '/' + pl.total }),
        bar,
        Object.assign(document.createElement('span'), { className: 'pcur' + (stuck ? ' stuck' : ''), textContent: pl.done === pl.total ? '✓ всё сделано' : (stuck ? '⏳ ' : '▶ ') + (pl.current || 'шаги ещё не начаты') + (pl.curSince ? ' · ' + sinceTxt(pl.curSince) : '') })
      );
      d.append(sum, planList(pl));
      const open = mk('button', '', 'Открыть карточку');
      open.addEventListener('click', () => (plansP.close(), openPlanOf(a.id)));
      d.append(open);
      b.append(d);
    }
    if (none.length) b.append(mk('div', 'hint', 'Без плана сейчас: ' + none.map((a) => nick(a) || a.name).join(', ')));
  }
  // телефон: касание офиса за шторкой закрывает открытую панель (как тап мимо шторки в приложениях)
  wrap.addEventListener(
    'pointerdown',
    (ev) => {
      if (!document.body.classList.contains('mphone')) return;
      const open = panels.filter((p) => p.el.classList.contains('on'));
      if (!open.length) return;
      for (const p of open) p.close();
      ev.stopPropagation();
      ev.preventDefault();
      swallowTap = Date.now();
    },
    true
  );
  let swallowTap = 0;
  // это же касание не должно ещё и открыть агента/отдел под пальцем
  for (const t of ['mousedown', 'mouseup', 'click'])
    wrap.addEventListener(t, (ev) => Date.now() - swallowTap < 700 && (ev.stopPropagation(), ev.preventDefault()), true);
  function makePanel(id, title) {
    const el = document.createElement('div');
    el.id = id;
    el.className = 'panel';
    const head = document.createElement('div');
    head.className = 'ph';
    const b = document.createElement('b');
    b.textContent = title;
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Закрыть (Esc)';
    const body = document.createElement('div');
    body.className = 'pb';
    head.append(b, x);
    el.append(head, body);
    document.body.append(el);
    const p = {
      el, body,
      open() {
        for (const o of panels) if (o !== p) o.close();
        el.classList.add('on');
      },
      close() {
        el.classList.remove('on');
      },
      title(t) {
        b.textContent = t;
      },
    };
    x.addEventListener('click', () => p.close());
    panels.push(p);
    return p;
  }
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  document.addEventListener('keydown', (ev) => ev.key === 'Escape' && panels.forEach((p) => p.close()));

  // --- поручение отделу или всем ---
  plansP = makePanel('planspanel', 'Планы агентов');
  setInterval(() => plansP.el.classList.contains('on') && !plansP.el.matches(':hover') && renderPlans(), 8000);
  // ---------- 📨 «Обращения ко мне» (директорский компьютер): все вопросы сотрудников к владельцу в одном окне ----------
  // Кто попадает: ждёт разрешения или ответа в терминале (waiting) и непрочитанный ответ с «[нужен ты]» или вопросом в конце (unread).
  // «Подробнее»: попросили сотрудника объяснить — строка остаётся в списке, пока не придёт новый ответ
  const inboxAsked = new Map(); // id -> время ответа, на который попросили пояснение
  const askedNow = (a) => {
    const base = inboxAsked.get(a.id);
    if (base === undefined) return false;
    if (((a.reply && a.reply.at) || 0) > base) return inboxAsked.delete(a.id), false;
    return true;
  };
  function inboxItems() {
    return agents
      .filter((a) => a.id !== '__boss' && !a.id.startsWith('tab:') && !a.asleep && (a.status === 'waiting' || a.unread || askedNow(a)))
      .sort((x, y) => (x.status === 'waiting') - (y.status === 'waiting') || ((x.reply && x.reply.at) || x.since || 0) - ((y.reply && y.reply.at) || y.since || 0));
  }
  // из длинного ответа — только сам вопрос: хвост с «?», списком вопросов или «[нужен ты]»
  function askOf(text) {
    const clean = (t) => t.replace(/\*\*|__|`/g, '').replace(/\[нужен ты\]\s*/gi, '').trim();
    const src = String(text || '').trim();
    // явный заголовок «Вопросы:», «Вопросы к тебе:», «…нужно от тебя:» — берём с последнего такого места
    const hdr = [...src.matchAll(/^[ \t]*(?:\*\*)?[^\n]{0,40}(?:вопрос[ыа]?|нужно от тебя|нужн[оы] (?:твоё|твои)|решить тебе)[^\n]{0,30}:[ \t]*(?:\*\*)?[ \t]*$/gim)].pop();
    if (hdr && src.length - hdr.index < 1500) return clean(src.slice(hdr.index)).slice(0, 900);
    // «[нужен ты]» в конце ответа — с него и берём; в самом начале — это пометка всего ответа, ищем вопрос дальше
    const nt = src.search(/\[нужен ты\]/i);
    if (nt > 0 && src.length - nt > 20) return clean(src.slice(nt)).slice(0, 900);
    const paras = src.split(/\n\s*\n/);
    const out = [];
    for (let i = paras.length - 1; i >= 0; i--) {
      const pp = paras[i].trim();
      const ask = /\?\s*(\*\*)?$/.test(pp) || (/^\s*([-*•]|\d+[.)])\s/m.test(pp) && /\?/.test(pp));
      if (ask) out.unshift(pp);
      else if (out.length && /:\s*(\*\*)?$/.test(pp) && pp.length < 200) { out.unshift(pp); break; }
      else break;
      if (out.join('\n\n').length > 700) break;
    }
    const r = clean(out.join('\n\n') || paras[paras.length - 1] || '');
    return r.length > 900 ? r.slice(0, 900) + '…' : r;
  }
  const inboxP = makePanel('inboxpanel', '📨 Обращения ко мне');
  const inboxDrafts = new Map(); // id -> черновик ответа (переживает перерисовку)
  let inboxKey = '';
  function openInbox() {
    if (inboxP.el.classList.contains('on')) return inboxP.close();
    inboxKey = '';
    renderInbox();
    inboxP.open();
  }
  function renderInbox() {
    const items = inboxItems();
    const key = items.map((a) => a.id + ':' + a.status + ':' + (inboxAsked.has(a.id) ? 'ask' : '') + ':' + ((a.reply && a.reply.at) || '') + ':' + JSON.stringify(a.pending || '')).join('|');
    if (key === inboxKey) return;
    inboxKey = key;
    inboxP.title('📨 Обращения ко мне' + (items.length ? ' · ' + items.length : ''));
    const b = inboxP.body;
    b.textContent = '';
    if (!items.length) return b.append(mk('div', 'hint', 'Никто не ждёт твоего ответа. Новые вопросы появятся здесь сами.'));
    for (const a of items) {
      const row = mk('div', 'inrow' + (a.status === 'waiting' ? ' perm' : ''));
      const head = mk('div', 'inhead');
      // аватар — голова персонажа из офиса, чтобы сразу узнать, кто спрашивает
      const av = document.createElement('canvas');
      av.className = 'inav';
      av.width = av.height = 64;
      try {
        const full = document.createElement('canvas');
        full.width = 96;
        full.height = 160;
        drawFullChar(full, lookOf(a));
        const g = av.getContext('2d');
        g.imageSmoothingEnabled = false;
        // кадр по голове: от верхнего непрозрачного пикселя, по центру фигуры
        const px = full.getContext('2d').getImageData(0, 0, 96, 160).data;
        let top = 0, minX = 96, maxX = 0;
        for (let y = 159; y >= 0; y--) for (let x = 0; x < 96; x++) if (px[(y * 96 + x) * 4 + 3] > 0) (top = y), (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x));
        const side = 60, cx = Math.round((minX + maxX) / 2);
        g.drawImage(full, Math.max(0, Math.min(96 - side, cx - side / 2)), Math.max(0, top - 4), side, side, 0, 0, 64, 64);
      } catch {}
      av.title = 'открыть карточку';
      av.addEventListener('click', () => (inboxP.close(), select(a.id)));
      head.append(av);
      const who = mk('b', '', nick(a) || a.name);
      who.title = 'открыть карточку';
      who.addEventListener('click', () => (inboxP.close(), select(a.id)));
      const at = a.status === 'waiting' ? a.since : a.reply && a.reply.at;
      head.append(who, mk('span', 'inrole', (a.name || '') + (a.group ? ' · ' + a.group : '')), mk('span', 'inago', at ? dur(now() - at) + ' назад' : ''));
      row.append(head);
      if (a.status === 'waiting') {
        const box = mk('div', 'ask');
        row.append(box);
        renderAsk(a, box);
      } else {
        row.append(mk('div', 'inq', askOf(a.reply && a.reply.text)));
        const ta = mk('textarea', 'inta');
        ta.rows = 2;
        ta.placeholder = 'Ответ ' + (nick(a) || a.name) + '… (Enter — отправить, Shift+Enter — новая строка)';
        ta.value = inboxDrafts.get(a.id) || '';
        ta.addEventListener('input', () => inboxDrafts.set(a.id, ta.value));
        const btns = mk('div', 'inbtns');
        const st = mk('span', 'inst', '');
        const go = mk('button', 'send', 'Ответить');
        const more = mk('button', '', inboxAsked.has(a.id) ? '⏳ объясняет…' : 'Объясни подробнее');
        more.title = 'сотрудник перепишет свой запрос подробнее и понятнее';
        more.disabled = inboxAsked.has(a.id);
        more.addEventListener('click', async () => {
          more.disabled = true;
          st.textContent = 'прошу…';
          const reqId = Date.now() * 100 + (++relaySeq % 100);
          const res = await new Promise((resolve) => {
            relayWaiters.set(reqId, resolve);
            vscode.postMessage({
              type: 'relay',
              reqId,
              id: a.id,
              text: 'Владелец не понимает, о чём этот запрос. Перепиши его подробнее и проще, как для человека, который не видел твоей работы: 1) в одну-две фразы — о чём речь и зачем это нужно; 2) что именно надо решить или сделать ему; 3) варианты ответа с последствиями каждого и твоя рекомендация. Без жаргона, номеров задач и отсылок к файлам и статьям — всё нужное напиши прямо в ответе. Вопросы — в самом конце под заголовком «Вопросы:», нумерованным списком.',
            });
          });
          if (!res.ok) return (more.disabled = false), (st.textContent = '✗ ' + (res.error || 'не дошло'));
          inboxAsked.set(a.id, (a.reply && a.reply.at) || 0);
          inboxKey = '';
          renderInbox();
        });
        const seen = mk('button', '', 'Прочитал');
        seen.title = 'убрать из списка без ответа';
        const send = async () => {
          const text = ta.value.trim();
          if (!text) return ta.focus();
          go.disabled = true;
          st.textContent = 'несу…';
          const reqId = Date.now() * 100 + (++relaySeq % 100);
          relays.set(a.id, { phase: 'go', reqId, at: performance.now() });
          const res = await new Promise((resolve) => {
            relayWaiters.set(reqId, resolve);
            vscode.postMessage({ type: 'relay', reqId, id: a.id, text });
          });
          go.disabled = false;
          if (!res.ok) return (st.textContent = '✗ ' + (res.error || 'не дошло'));
          inboxDrafts.delete(a.id);
          ta.value = '';
          st.textContent = res.how === 'typed' ? '✓ вписано в его сессию как твой ввод' : '✓ отправил (через Директора)';
          markSeen(a.id);
          inboxKey = '';
          setTimeout(renderInbox, 800);
        };
        go.addEventListener('click', send);
        ta.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) ev.preventDefault(), send();
        });
        seen.addEventListener('click', () => {
          markSeen(a.id);
          inboxKey = '';
          renderInbox();
        });
        btns.append(go, more, seen, st);
        row.append(ta, btns);
      }
      b.append(row);
    }
  }
  // живое обновление: пока окно открыто и ты не печатаешь — перерисовываем при каждом изменении списка
  setInterval(() => {
    if (!inboxP.el.classList.contains('on')) return;
    const f = document.activeElement;
    if (f && inboxP.el.contains(f) && f.tagName === 'TEXTAREA' && f.value) return;
    renderInbox();
  }, 1500);
  // ---------- 🏡 «К домам»: домики всех агентов — кто дома (процесс выключен), кто в офисе; клик по домику — позвать в офис ----------
  let homesEl = null, homesBusy = new Set();
  function openHomes() {
    if (!homesEl) {
      homesEl = mk('div', '', '');
      homesEl.id = 'homesm';
      homesEl.addEventListener('click', (ev) => ev.target === homesEl && closeHomes());
      document.body.append(homesEl);
      document.addEventListener('keydown', (ev) => ev.key === 'Escape' && closeHomes());
    }
    for (const o of panels) o.close();
    homesEl.classList.add('on');
    renderHomes();
  }
  function closeHomes() {
    if (homesEl) homesEl.classList.remove('on');
  }
  // дом и дворик: свой для каждого — форма, цвета от одежды персонажа, главный предмет по должности, пара случайных
  const hmix = (c1, c2, t) => {
    const f = (c) => [1, 3, 5].map((i) => parseInt(String(c || '#888888').slice(i, i + 2), 16) || 0);
    const A = f(c1), B = f(c2);
    return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };
  const HPROPS = {
    разработч: (x, c) => `<rect x="${x}" y="108" width="18" height="30" rx="2" fill="#2b3040"/>${[0, 1, 2, 3].map((i) => `<rect x="${x + 3}" y="${112 + i * 7}" width="12" height="4" fill="#1b1f2b"/><circle cx="${x + 13}" cy="${114 + i * 7}" r="1.4" fill="${i % 2 ? '#5ec98a' : '#ffd873'}"/>`).join('')}<rect x="${x + 22}" y="124" width="22" height="14" rx="2" fill="#c9ced8"/><rect x="${x + 24}" y="126" width="18" height="9" fill="#2a3044"/>`,
    дизайнер: (x, c) => `<path d="M${x + 4} 138 L${x + 14} 104 L${x + 24} 138 M${x + 14} 104 V138" stroke="#8a5a3a" stroke-width="2.5" fill="none"/><rect x="${x + 2}" y="108" width="24" height="18" fill="#fff"/><circle cx="${x + 9}" cy="115" r="3" fill="${c[0]}"/><circle cx="${x + 18}" cy="119" r="3" fill="${c[1]}"/>`,
    маркетолог: (x, c) => `<rect x="${x + 12}" y="110" width="3" height="28" fill="#8a5a3a"/><path d="M${x} 112 L${x + 26} 100 V126 L${x} 114Z" fill="${c[0]}"/><rect x="${x - 2}" y="110" width="8" height="6" fill="#444"/>`,
    seo: (x, c) => `<rect x="${x + 14}" y="108" width="3" height="30" fill="#8a5a3a"/><circle cx="${x + 15}" cy="106" r="10" fill="none" stroke="#c9ced8" stroke-width="3"/><circle cx="${x + 15}" cy="106" r="8" fill="#9fd8ff55"/><path d="M${x + 22} 113 l9 9" stroke="#c9ced8" stroke-width="3"/>`,
    поддержк: (x, c) => `<rect x="${x + 10}" y="114" width="4" height="24" fill="#8a5a3a"/><path d="M${x} 114 h24 v-8 a12 8 0 0 0 -24 0Z" fill="${c[0]}"/><rect x="${x + 14}" y="108" width="8" height="3" fill="#e63946"/>`,
    исследоват: (x, c) => `<path d="M${x + 4} 138 L${x + 14} 118 L${x + 24} 138" stroke="#555" stroke-width="2.5" fill="none"/><rect x="${x + 4}" y="108" width="30" height="8" rx="3" transform="rotate(-28 ${x + 14} 116)" fill="#c9ced8"/><rect x="${x + 28}" y="98" width="6" height="9" transform="rotate(-28 ${x + 14} 116)" fill="#8a5a3a"/>`,
    озон: (x, c) => `<rect x="${x}" y="122" width="22" height="16" fill="#c99a63"/><rect x="${x + 4}" y="108" width="20" height="14" fill="#d8ac74"/><rect x="${x + 22}" y="126" width="16" height="12" fill="#b88a55"/><rect x="${x}" y="128" width="22" height="3" fill="#005bff"/>`,
    менеджер: (x, c) => `<rect x="${x}" y="104" width="38" height="26" fill="#fff" stroke="#8a5a3a" stroke-width="2"/><path d="M${x + 5} 124 l8 -8 l7 5 l12 -12" stroke="${c[0]}" stroke-width="2.5" fill="none"/><rect x="${x + 14}" y="130" width="3" height="8" fill="#8a5a3a"/>`,
    проджект: (x, c) => `<rect x="${x + 16}" y="96" width="3" height="42" fill="#8a5a3a"/><path d="M${x + 19} 96 h22 l-5 7 l5 7 h-22Z" fill="${c[1]}"/>`,
    видеограф: (x, c) => `<path d="M${x + 4} 138 L${x + 14} 116 L${x + 24} 138 M${x + 14} 116 V138" stroke="#555" stroke-width="2.5" fill="none"/><rect x="${x + 2}" y="104" width="22" height="13" rx="2" fill="#2b2f45"/><circle cx="${x + 20}" cy="110" r="4" fill="#9fd8ff"/><circle cx="${x + 6}" cy="107" r="1.6" fill="#e63946"/>`,
    '3d': (x, c) => `<rect x="${x}" y="126" width="26" height="12" fill="#d9d9df"/><path d="M${x + 4} 126 l9 -8 l9 8Z" fill="#fff"/><path d="M${x + 5} 124 l8 -14 l8 14 l-8 4Z" fill="${c[0]}"/>`,
    копирайтер: (x, c) => `<rect x="${x}" y="124" width="30" height="14" rx="2" fill="#7a5a3a"/><rect x="${x + 4}" y="112" width="18" height="12" fill="#f4f1ea"/><path d="M${x + 7} 116 h12 M${x + 7} 120 h9" stroke="#999" stroke-width="1.5"/><rect x="${x + 22}" y="118" width="3" height="10" fill="#e9c46a" transform="rotate(25 ${x + 23} 123)"/>`,
    бренд: (x, c) => `<rect x="${x + 12}" y="84" width="3" height="54" fill="#d9d9df"/><path d="M${x + 15} 86 h24 v16 h-24Z" fill="${c[0]}"/><circle cx="${x + 27}" cy="94" r="4" fill="#fff"/>`,
    cto: (x, c) => `<path d="M${x + 14} 138 L${x + 14} 86 M${x + 4} 138 L${x + 14} 96 L${x + 24} 138" stroke="#c9ced8" stroke-width="2.5" fill="none"/><circle cx="${x + 14}" cy="84" r="4" fill="#e63946"/><path d="M${x + 4} 78 a14 14 0 0 1 20 0 M${x + 8} 82 a8 8 0 0 1 12 0" stroke="#9fd8ff" stroke-width="2" fill="none"/>`,
    ии: (x, c) => `<rect x="${x + 4}" y="112" width="24" height="26" rx="5" fill="#9aa3b8"/><rect x="${x + 9}" y="118" width="14" height="8" rx="2" fill="#1b1f2b"/><circle cx="${x + 13}" cy="122" r="2" fill="#5ec98a"/><circle cx="${x + 19}" cy="122" r="2" fill="#5ec98a"/><path d="M${x + 16} 112 v-9" stroke="#9aa3b8" stroke-width="2"/><circle cx="${x + 16}" cy="101" r="3" fill="#e63946"/>`,
  };
  const HEXTRA = [
    (x) => `<rect x="${x + 10}" y="108" width="6" height="30" fill="#7a5a3a"/><circle cx="${x + 13}" cy="102" r="17" fill="#4fa05a"/><circle cx="${x + 5}" cy="108" r="10" fill="#5cb468"/>`,
    (x) => `<path d="M${x} 138 q4 -22 8 0 M${x + 10} 138 q4 -26 8 0 M${x + 20} 138 q4 -18 8 0" stroke="#3f8a4a" stroke-width="2" fill="none"/><circle cx="${x + 4}" cy="120" r="4" fill="#ff7aa8"/><circle cx="${x + 14}" cy="114" r="4" fill="#ffd873"/><circle cx="${x + 24}" cy="122" r="4" fill="#b48cf0"/>`,
    (x) => `<ellipse cx="${x + 18}" cy="140" rx="20" ry="7" fill="#5aa9e6"/><ellipse cx="${x + 12}" cy="139" rx="6" ry="2" fill="#ffffff66"/>`,
    (x) => `<rect x="${x + 12}" y="100" width="3" height="38" fill="#555"/><circle cx="${x + 13}" cy="98" r="7" fill="#ffd873"/><circle cx="${x + 13}" cy="98" r="14" fill="#ffd87333"/>`,
    (x) => `<path d="M${x} 138 v-16 l14 -10 l14 10 v16Z" fill="#c9764a"/><rect x="${x + 8}" y="124" width="12" height="14" rx="6" fill="#2b2f45"/>`,
    (x) => `<path d="M${x + 2} 138 l22 -8 M${x + 24} 138 l-22 -8" stroke="#7a5a3a" stroke-width="4"/><path d="M${x + 8} 130 q6 -18 12 0 q-6 -4 -12 0Z" fill="#ff8a3d"/><path d="M${x + 11} 130 q3 -10 6 0Z" fill="#ffd873"/>`,
    (x) => `<rect x="${x}" y="126" width="34" height="5" fill="#8a5a3a"/><rect x="${x + 3}" y="131" width="4" height="7" fill="#6b4529"/><rect x="${x + 27}" y="131" width="4" height="7" fill="#6b4529"/><rect x="${x}" y="116" width="34" height="3" fill="#8a5a3a"/>`,
    (x) => `<rect x="${x + 12}" y="104" width="3" height="34" fill="#7a5a3a"/><rect x="${x + 6}" y="96" width="16" height="12" fill="#c99a63"/><circle cx="${x + 14}" cy="102" r="3" fill="#2b2f45"/><path d="M${x + 3} 96 L${x + 14} 88 L${x + 25} 96Z" fill="#a4533d"/>`,
  ];
  // ---------- посёлок: общая изометрическая карта (лоу-поли): улицы отделов, у каждого агента свой дом ----------
  const GX = 0.866, GY = 0.5;
  function pineSvg(x, y, sz) {
    const c = ['#a6d63c', '#93c732', '#80b829'];
    let t = `<rect x="${x - 2 * sz}" y="${y - 4 * sz}" width="${4 * sz}" height="${6 * sz}" fill="#d9672c"/>`;
    for (let k = 0; k < 3; k++) {
      const by = y - 3 * sz - k * 9 * sz, wd = (13 - k * 3) * sz;
      t += `<polygon points="${x - wd},${by} ${x},${by - 15 * sz} ${x + wd},${by}" fill="${c[k]}"/><polygon points="${x},${by - 15 * sz} ${x + wd},${by} ${x},${by}" fill="${c[(k + 1) % 3]}" opacity=".55"/>`;
    }
    return t;
  }
  // --- убранство посёлка: разные деревья, кусты, камни, фонари, лавки, пруд, фонтан, мельница, машинки ---
  const sh2 = (x, y, rx) => `<ellipse cx="${x}" cy="${y + 1}" rx="${rx}" ry="${rx * 0.4}" fill="#3a5a20" opacity=".22"/>`;
  const roundTree = (x, y, z) => sh2(x, y, 11 * z) + `<rect x="${x - 2 * z}" y="${y - 12 * z}" width="${4 * z}" height="${12 * z}" fill="#8a5a3a"/><circle cx="${x}" cy="${y - 20 * z}" r="${12 * z}" fill="#5cb04a"/><circle cx="${x + 4 * z}" cy="${y - 23 * z}" r="${8 * z}" fill="#74c45c"/><circle cx="${x - 5 * z}" cy="${y - 17 * z}" r="${6 * z}" fill="#4a9a3c"/>`;
  const autumnTree = (x, y, z) => sh2(x, y, 11 * z) + `<rect x="${x - 2 * z}" y="${y - 12 * z}" width="${4 * z}" height="${12 * z}" fill="#7a4a2a"/><circle cx="${x}" cy="${y - 20 * z}" r="${12 * z}" fill="#e8923a"/><circle cx="${x + 4 * z}" cy="${y - 23 * z}" r="${8 * z}" fill="#f2b04a"/><circle cx="${x - 5 * z}" cy="${y - 17 * z}" r="${6 * z}" fill="#d9702a"/>`;
  const birch = (x, y, z) => sh2(x, y, 8 * z) + `<rect x="${x - 1.8 * z}" y="${y - 20 * z}" width="${3.6 * z}" height="${20 * z}" fill="#f1efe6"/><path d="M${x - 1.8 * z} ${y - 14 * z} h2 M${x} ${y - 8 * z} h2 M${x - 1.8 * z} ${y - 4 * z} h2" stroke="#444" stroke-width="1.2"/><ellipse cx="${x}" cy="${y - 25 * z}" rx="${9 * z}" ry="${11 * z}" fill="#a8d86a"/><ellipse cx="${x + 3 * z}" cy="${y - 28 * z}" rx="${5 * z}" ry="${6 * z}" fill="#bfe784"/>`;
  const bush = (x, y, z, berry) => sh2(x, y, 9 * z) + `<ellipse cx="${x}" cy="${y - 4 * z}" rx="${9 * z}" ry="${6 * z}" fill="#4f9f48"/><ellipse cx="${x + 3 * z}" cy="${y - 6 * z}" rx="${6 * z}" ry="${4 * z}" fill="#68b85c"/>` + (berry ? `<circle cx="${x - 3 * z}" cy="${y - 5 * z}" r="1.3" fill="${berry}"/><circle cx="${x + 4 * z}" cy="${y - 3 * z}" r="1.3" fill="${berry}"/><circle cx="${x}" cy="${y - 8 * z}" r="1.3" fill="${berry}"/>` : '');
  const rock = (x, y, z) => sh2(x, y, 8 * z) + `<polygon points="${x - 8 * z},${y} ${x - 5 * z},${y - 7 * z} ${x + 2 * z},${y - 9 * z} ${x + 8 * z},${y - 3 * z} ${x + 6 * z},${y}" fill="#a9aeb8"/><polygon points="${x + 2 * z},${y - 9 * z} ${x + 8 * z},${y - 3 * z} ${x + 6 * z},${y} ${x},${y}" fill="#8c92a0"/>`;
  const lamp = (x, y) => `<rect x="${x - 1}" y="${y - 24}" width="2" height="24" fill="#4a5058"/><circle cx="${x}" cy="${y - 26}" r="9" fill="#ffe08a" opacity=".28"/><circle cx="${x}" cy="${y - 26}" r="3.6" fill="#ffe08a"/><rect x="${x - 3}" y="${y - 30}" width="6" height="2" fill="#4a5058"/>`;
  const bench = (x, y) => `<rect x="${x - 9}" y="${y - 7}" width="18" height="3" fill="#a0693a"/><rect x="${x - 9}" y="${y - 13}" width="18" height="3" fill="#b9794a"/><rect x="${x - 8}" y="${y - 4}" width="2" height="4" fill="#5a3a22"/><rect x="${x + 6}" y="${y - 4}" width="2" height="4" fill="#5a3a22"/>`;
  const hay = (x, y, z) => sh2(x, y, 11 * z) + `<ellipse cx="${x}" cy="${y - 5 * z}" rx="${10 * z}" ry="${8 * z}" fill="#e8c460"/><ellipse cx="${x - 3 * z}" cy="${y - 8 * z}" rx="${5 * z}" ry="${3 * z}" fill="#f4d982"/><path d="M${x - 9 * z} ${y - 3 * z} h18 z" stroke="#b9953e" stroke-width="1.2"/>`;
  const flowers = (x, y, cols) => Array.from({ length: 7 }, (_, i) => `<circle cx="${x + ((i * 7) % 20) - 10}" cy="${y + ((i * 5) % 8) - 4}" r="2.2" fill="${cols[i % cols.length]}"/>`).join('') + `<ellipse cx="${x}" cy="${y + 1}" rx="13" ry="5" fill="#5cae4e" opacity=".35"/>`;
  const pondSvg = (x, y, rx) => `<ellipse cx="${x}" cy="${y + 3}" rx="${rx + 3}" ry="${rx * 0.5 + 2}" fill="#9f8a5a"/><ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${rx * 0.5}" fill="#5aa9e6"/><ellipse cx="${x - rx * 0.3}" cy="${y - rx * 0.12}" rx="${rx * 0.35}" ry="${rx * 0.1}" fill="#cfeaff" opacity=".7"/><ellipse cx="${x + rx * 0.4}" cy="${y + rx * 0.1}" rx="6" ry="3" fill="#4fb36a"/><ellipse cx="${x + rx * 0.4}" cy="${y + rx * 0.1 - 1}" rx="2" ry="1" fill="#ff9ec2"/><ellipse cx="${x - rx * 0.45}" cy="${y + rx * 0.15}" rx="4" ry="2" fill="#fff"/><circle cx="${x - rx * 0.5}" cy="${y + rx * 0.12 - 2}" r="1.6" fill="#ffd34a"/>`;
  const fountain = (x, y) => `<ellipse cx="${x}" cy="${y + 4}" rx="30" ry="15" fill="#8c92a0"/><ellipse cx="${x}" cy="${y + 1}" rx="28" ry="14" fill="#b9bfca"/><ellipse cx="${x}" cy="${y + 1}" rx="23" ry="11.5" fill="#6bb8ee"/><rect x="${x - 3}" y="${y - 16}" width="6" height="16" fill="#aab0bb"/><ellipse cx="${x}" cy="${y - 16}" rx="10" ry="4" fill="#c9ced8"/><path d="M${x} ${y - 20} q-14 -8 -16 8 M${x} ${y - 20} q14 -8 16 8 M${x} ${y - 22} v10" stroke="#bfe6ff" stroke-width="2" fill="none"/>`;
  const well = (x, y) => sh2(x, y, 10) + `<ellipse cx="${x}" cy="${y - 6}" rx="9" ry="4.5" fill="#8c92a0"/><rect x="${x - 9}" y="${y - 6}" width="18" height="8" fill="#a9aeb8"/><ellipse cx="${x}" cy="${y + 2}" rx="9" ry="4.5" fill="#a9aeb8"/><rect x="${x - 9}" y="${y - 22}" width="2" height="16" fill="#7a5a3a"/><rect x="${x + 7}" y="${y - 22}" width="2" height="16" fill="#7a5a3a"/><polygon points="${x - 12},${y - 21} ${x},${y - 30} ${x + 12},${y - 21}" fill="#c0503a"/>`;
  const mill = (x, y) => sh2(x, y, 16) + `<polygon points="${x - 11},${y} ${x - 7},${y - 36} ${x + 7},${y - 36} ${x + 11},${y}" fill="#f1e6c8"/><polygon points="${x},${y} ${x + 11},${y} ${x + 7},${y - 36} ${x},${y - 36}" fill="#d6c79e"/><polygon points="${x - 9},${y - 35} ${x},${y - 46} ${x + 9},${y - 35}" fill="#b5503a"/><rect x="${x - 3}" y="${y - 12}" width="6" height="12" fill="#8a5a3a"/><g stroke="#8a5a3a" stroke-width="2"><path d="M${x} ${y - 38} L${x - 20} ${y - 52} M${x} ${y - 38} L${x + 20} ${y - 24} M${x} ${y - 38} L${x + 14} ${y - 58} M${x} ${y - 38} L${x - 14} ${y - 18}"/></g><circle cx="${x}" cy="${y - 38}" r="2.6" fill="#5a3a22"/>`;
  const tentS = (x, y, c) => sh2(x, y, 12) + `<polygon points="${x - 13},${y} ${x},${y - 18} ${x + 13},${y}" fill="${c}"/><polygon points="${x},${y - 18} ${x + 13},${y} ${x + 3},${y}" fill="${hmix(c, '#000000', 0.2)}"/><polygon points="${x - 3},${y} ${x},${y - 9} ${x + 3},${y}" fill="#2b2f45"/>`;
  function villageDecor(P, rows, maxX, X0, PITCH, SLOT, items, ground) {
    const gp = (wx, wy, z = 0) => P(wx, wy, z);
    const add = (wx, wy, svgFn) => { const q = gp(wx, wy); items.push({ k: wx + wy, svg: svgFn(q[0], q[1]) }); };
    const lastYs = (rows.length - 1) * PITCH + 130;
    const hv = (s) => hash(s);
    // фонари вдоль улиц, машинки на дорогах
    rows.forEach((row, ri) => {
      const Ys = ri * PITCH + 130;
      for (const dp of row) for (let x = dp.x0; x < dp.x0 + dp.arr.length * SLOT; x += 130) add(x + 10, Ys + dp.dy + 18, (X, Y) => lamp(X, Y));
      const col = ['#e63946', '#3a86ff', '#ffbe0b', '#2ec4b6', '#9b5de5'][hv('car' + ri) % 5];
      for (let c = 0; c < 2; c++) {
        const dp = row[hv('cd' + ri + c) % row.length], cx = dp.x0 + 10 + (hv('cx' + ri + c) % Math.max(40, dp.arr.length * SLOT - 50)), cy = Ys + dp.dy - 2 + c * 7;
        const cc = ['#e63946', '#3a86ff', '#ffbe0b', '#2ec4b6', '#9b5de5', '#f4f1ea'][hv('cc' + ri + c) % 6];
        const B = (x0, y0, z0, x1, y1, z1, t, l, r) => { const f = (...a) => a.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' '); return `<polygon points="${f(gp(x0, y1, z0), gp(x1, y1, z0), gp(x1, y1, z1), gp(x0, y1, z1))}" fill="${l}"/><polygon points="${f(gp(x1, y0, z0), gp(x1, y1, z0), gp(x1, y1, z1), gp(x1, y0, z1))}" fill="${r}"/><polygon points="${f(gp(x0, y0, z1), gp(x1, y0, z1), gp(x1, y1, z1), gp(x0, y1, z1))}" fill="${t}"/>`; };
        items.push({ k: cx + cy + 8, svg: B(cx, cy, 1, cx + 24, cy + 9, 7, cc, hmix(cc, '#000000', 0.12), hmix(cc, '#000000', 0.25)) + B(cx + 6, cy + 1, 7, cx + 17, cy + 8, 12, '#cfe8ff', '#a9cbe6', '#8fb3cf') });
      }
      // кусты и цветы в просветах между домами
      for (const dept of row) for (let k = 0; k < dept.arr.length; k++) {
        const bx = dept.x0 + k * 108 + 100, by = Ys + dept.dy - 24 - (hv(dept.name + k) % 16);
        if (hv(dept.name + 'b' + k) % 3) add(bx, by, (X, Y) => bush(X, Y, 0.9, ['#ff5a7a', '#ffd34a', null][hv(dept.name + k) % 3]));
        else add(bx, by, (X, Y) => flowers(X, Y, ['#ff7aa8', '#ffd873', '#fff', '#b48cf0']));
      }
    });
    // южнее всех улиц — ферма: сено, мельница, пруд, палатки у костра
    const fy = lastYs + 100;
    add(X0 + 20, fy + 20, (X, Y) => mill(X, Y));
    add(X0 + 80, fy + 14, (X, Y) => hay(X, Y, 1));
    add(X0 + 104, fy + 24, (X, Y) => hay(X, Y, 0.85));
    add(X0 + 230, fy + 10, (X, Y) => well(X, Y));
    const pq = gp(X0 + 360, fy + 20);
    ground.push(pondSvg(pq[0], pq[1], 46));
    add(X0 + 330, fy - 4, (X, Y) => bush(X, Y, 1, '#ffd34a'));
    add(X0 + 470, fy + 30, (X, Y) => tentS(X, Y, '#e8a23a'));
    add(X0 + 500, fy + 36, (X, Y) => tentS(X, Y, '#3a86ff'));
    add(X0 + 485, fy + 52, (X, Y) => `<path d="M${X - 8} ${Y} l16 -5 M${X + 8} ${Y} l-16 -5" stroke="#7a5a3a" stroke-width="3"/><path d="M${X - 5} ${Y - 5} q5 -16 10 0 q-5 -3 -10 0Z" fill="#ff8a3d"/><path d="M${X - 2} ${Y - 5} q2 -8 4 0Z" fill="#ffd873"/>`);
    // площадь с фонтаном слева от проспекта
    const mid = lastYs / 2 + 40;
    const fq = gp(X0 - 120, mid);
    ground.push(`<ellipse cx="${fq[0]}" cy="${fq[1] + 6}" rx="62" ry="32" fill="#d9c9b0"/><ellipse cx="${fq[0]}" cy="${fq[1] + 3}" rx="56" ry="28" fill="#e8dcc4"/>`);
    add(X0 - 120, mid, (X, Y) => fountain(X, Y));
    add(X0 - 90, mid + 40, (X, Y) => bench(X, Y));
    add(X0 - 150, mid - 38, (X, Y) => bench(X, Y));
    add(X0 - 70, mid - 40, (X, Y) => flowers(X, Y, ['#ff7aa8', '#ffd873', '#fff']));
    add(X0 - 170, mid + 36, (X, Y) => flowers(X, Y, ['#b48cf0', '#ffd873', '#fff']));
    add(X0 - 160, mid + 80, (X, Y) => autumnTree(X, Y, 1.2));
    add(X0 - 60, mid + 90, (X, Y) => roundTree(X, Y, 1.2));
    // пруд сбоку и камни
    const rq = gp(maxX + 60, lastYs / 2 - 20);
    ground.push(pondSvg(rq[0], rq[1], 38));
    for (let i = 0; i < 18; i++) {
      const wx = X0 - 150 + (hv('rx' + i) % (maxX - X0 + 330)), wy = 20 + (hv('ry' + i) % (lastYs + 200));
      const kind = hv('rk' + i) % 6;
      if (wx > X0 - 60 && wx < maxX && wy > 90 && wy < lastYs + 24) continue;
      add(wx, wy, (X, Y) => (kind === 0 ? rock(X, Y, 1) : kind === 1 ? bush(X, Y, 1, '#ff5a7a') : kind === 2 ? birch(X, Y, 1.1) : kind === 3 ? roundTree(X, Y, 1.2) : kind === 4 ? autumnTree(X, Y, 1.1) : flowers(X, Y, ['#ffd873', '#fff', '#ff7aa8'])));
    }
  }
  // дом агента в мировых координатах (wx0, wy0 — задний левый угол участка); proj — проекция мира на экран
  function houseParts(a, home, wx0, wy0, proj) {
    const id = a.id, hs = hash(id + ':house'), look = lookOf(a);
    const role = (((people[id] || {}).title) || a.title || '').toLowerCase();
    const lum = (c) => { const f = [1, 3, 5].map((i) => parseInt(String(c).slice(i, i + 2), 16) || 0); return 0.3 * f[0] + 0.59 * f[1] + 0.11 * f[2]; };
    let rc = look.shirt || '#e8553d';
    if (lum(rc) < 110) rc = hmix(rc, '#ffffff', 0.3);
    if (lum(rc) > 215) rc = hmix(rc, '#e8553d', 0.5);
    rc = hmix(rc, '#ff5a3c', 0.15);
    const roofD = hmix(rc, '#000000', 0.2), roofT = hmix(rc, '#ffffff', 0.18);
    const wallL = hmix(look.shirt || '#f4e2b0', '#f8e9b8', 0.86), wallR = hmix(wallL, '#c98a4a', 0.2);
    const frame = '#e08a3c', plinth = '#3d5560', plinthR = '#2f434c';
    const doorC = hmix(look.pants || '#7a4a2a', '#d9893a', 0.65);
    const winC = home ? '#ffe08a' : '#46506f';
    const orient = hs % 2, chim = (hs >>> 1) % 3 !== 0;
    const w = orient ? 44 + (hs >>> 3) % 6 : 58 + (hs >>> 3) % 10, d = orient ? 58 + (hs >>> 6) % 10 : 42 + (hs >>> 6) % 6;
    const h = 28 + (hs >>> 9) % 8, r = 18 + (hs >>> 12) % 8, Z0 = 6, zt = Z0 + h, o = 4;
    const P = (x, y, z) => proj(wx0 + x, wy0 + y, z);
    const pt = (arr) => arr.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
    const poly = (arr, fill) => `<polygon points="${pt(arr)}" fill="${fill}"/>`;
    const box = (x0, y0, z0, x1, y1, z1, top, lf, rt) =>
      poly([P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], lf) + poly([P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)], rt) + poly([P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], top);
    const face = (f, u, v, wd, ht) => (f === 'L' ? [P(u, d, v), P(u + wd, d, v), P(u + wd, d, v + ht), P(u, d, v + ht)] : [P(w, u, v), P(w, u + wd, v), P(w, u + wd, v + ht), P(w, u, v + ht)]);
    const win = (f, u, v, wd, ht) => poly(face(f, u, v, wd, ht), frame) + poly(face(f, u + 1.3, v + 1.3, wd - 2.6, ht - 2.6), winC) + poly(face(f, u + wd / 2 - 0.5, v + 1.3, 1, ht - 2.6), frame);
    const dw = 11, du = w / 2 - dw / 2 + (orient ? 0 : w * 0.06), duc = du + dw / 2;
    let g = '';
    g += box(-2, -2, 0, w + 2, d + 2, Z0, '#4a6672', plinth, plinthR);
    g += poly([P(0, d, Z0), P(w, d, Z0), P(w, d, zt), P(0, d, zt)], wallL);
    g += poly([P(w, 0, Z0), P(w, d, Z0), P(w, d, zt), P(w, 0, zt)], wallR);
    if (orient) g += poly([P(0, d, zt), P(w, d, zt), P(w / 2, d, zt + r)], wallL);
    else g += poly([P(w, 0, zt), P(w, d, zt), P(w, d / 2, zt + r)], wallR);
    const wh = 13, wv = Z0 + 9;
    if (orient) {
      g += win('L', w * 0.08, wv, 8, wh) + win('L', w * 0.74, wv, 8, wh) + win('L', w / 2 - 4, zt + 3, 8, 11);
      [0.14, 0.42, 0.7].forEach((k) => (g += win('R', d * k, wv, 10, wh)));
    } else {
      [0.07, 0.25, 0.74].forEach((k) => (g += win('L', w * k, wv, 9, wh)));
      g += win('R', d / 2 - 4.5, zt + 3, 9, 9) + win('R', d * 0.22, wv, 10, wh) + win('R', d * 0.62, wv, 10, wh);
    }
    g += poly(face('L', du, Z0, dw, 19), frame) + poly(face('L', du + 1.3, Z0, dw - 2.6, 18), doorC) + poly(face('L', du + dw - 4.4, Z0 + 8, 1.6, 1.6), '#ffd873');
    g += box(duc - 8, d, 0, duc + 8, d + 5, 3.5, '#5a7380', plinth, plinthR) + box(duc - 7, d + 5, 0, duc + 7, d + 9, 1.8, '#5a7380', plinth, plinthR);
    let chimTop = null;
    if (orient) {
      g += poly([P(w + o, -o, zt - 2), P(w + o, d + o, zt - 2), P(w / 2, d + o, zt + r), P(w / 2, -o, zt + r)], rc);
      g += poly([P(w + o, d + o, zt - 2), P(w / 2, d + o, zt + r), P(w / 2, d + o, zt + r - 3), P(w + o, d + o, zt - 5)], roofD);
      g += poly([P(w + o, -o, zt - 2), P(w + o, d + o, zt - 2), P(w + o, d + o, zt - 5), P(w + o, -o, zt - 5)], roofD);
      g += `<polyline points="${pt([P(-1, d, zt), P(w / 2, d, zt + r)])}" stroke="${rc}" stroke-width="3" fill="none"/>`;
      if (chim) (g += box(w * 0.64, d * 0.28, zt + r * 0.45, w * 0.64 + 8, d * 0.28 + 8, zt + r + 9, '#e3b46a', '#d9a35a', '#b98748')), (chimTop = P(w * 0.64 + 4, d * 0.28 + 4, zt + r + 12));
    } else {
      g += poly([P(-o, d + o, zt - 2), P(w + o, d + o, zt - 2), P(w + o, d / 2, zt + r), P(-o, d / 2, zt + r)], rc);
      g += poly([P(-o, d + o, zt - 2), P(w + o, d + o, zt - 2), P(w + o, d + o, zt - 5), P(-o, d + o, zt - 5)], roofD);
      g += poly([P(w + o, d + o, zt - 2), P(w + o, d / 2, zt + r), P(w + o, d / 2, zt + r - 3), P(w + o, d + o, zt - 5)], roofD);
      g += poly([P(-o, d / 2, zt + r), P(w + o, d / 2, zt + r), P(w + o, d / 2 - 2, zt + r - 1), P(-o, d / 2 - 2, zt + r - 1)], roofT);
      if (chim) (g += box(w * 0.18, d * 0.62, zt + r * 0.4, w * 0.18 + 9, d * 0.62 + 9, zt + r + 9, '#e3b46a', '#d9a35a', '#b98748')), (chimTop = P(w * 0.18 + 4, d * 0.62 + 4, zt + r + 12));
    }
    if (home && chimTop) g += `<circle cx="${chimTop[0] + 1}" cy="${chimTop[1] - 3}" r="3.5" fill="#fff" opacity=".85"/><circle cx="${chimTop[0] + 5}" cy="${chimTop[1] - 10}" r="4.5" fill="#fff" opacity=".6"/><circle cx="${chimTop[0] + 3}" cy="${chimTop[1] - 18}" r="5" fill="#fff" opacity=".4"/>`;
    if ((hs >>> 14) % 2) for (let k = 0; k < 7; k++) { const q = P(w + 3, d * 0.15 + k * (d * 0.12), 1); g += `<circle cx="${q[0]}" cy="${q[1]}" r="2.6" fill="#f5e04a"/>`; }
    // главный предмет по должности — на траве справа от дома
    const key = Object.keys(HPROPS).find((k) => role.includes(k)) || (role.includes('3d') ? '3d' : null);
    const pc = [look.shirt, look.hair, look.pants];
    const prop = key ? HPROPS[key](0, pc) : HEXTRA[(hs >>> 3) % HEXTRA.length](0);
    const pp = P(w + 20, d - 4, 0);
    const propSvg = `<g transform="translate(${(pp[0] - 14 * 0.8).toFixed(1)},${(pp[1] - 138 * 0.8).toFixed(1)}) scale(.8)">${prop}</g>`;
    // двор: забор по периметру (калитка у дорожки), почтовый ящик, клумба, кустик — у каждого дома
    const X0f = -6, X1f = w + 26, Y0f = -10, Y1f = d + 10;
    const fl = (a1, b1, a2, b2) => { const A = P(a1, b1, 0), B = P(a2, b2, 0); return `<polyline points="${A[0].toFixed(1)},${A[1] - 4} ${B[0].toFixed(1)},${B[1] - 4}" stroke="#f6efe0" stroke-width="7" stroke-dasharray="2.2 4.2" fill="none"/><polyline points="${A[0].toFixed(1)},${A[1] - 8} ${B[0].toFixed(1)},${B[1] - 8}" stroke="#c9a77a" stroke-width="1.6" fill="none"/>`; };
    const fenceBack = fl(X0f, Y0f, X1f, Y0f) + fl(X0f, Y0f, X0f, Y1f) + fl(X1f, Y0f, X1f, Y1f);
    const fenceFront = fl(X0f, Y1f, duc - 9, Y1f) + fl(duc + 9, Y1f, X1f, Y1f);
    const mb = P(X0f + 6, Y1f + 3, 0), fb = P(-1, d + 3, 0), fb2 = P(w + 14, d + 4, 0);
    const yardG = `<g><rect x="${mb[0] - 1}" y="${mb[1] - 14}" width="2" height="14" fill="#6a4a2a"/><rect x="${mb[0] - 5}" y="${mb[1] - 21}" width="10" height="7" rx="2" fill="${hs % 2 ? '#e84a4a' : '#3a86ff'}"/></g>`
      + [fb, fb2].map((q, i) => `<ellipse cx="${q[0]}" cy="${q[1]}" rx="10" ry="4.5" fill="#8a5a3a"/>` + [0, 1, 2, 3].map((j) => `<circle cx="${q[0] - 6 + j * 4}" cy="${q[1] - 2 + (j % 2) * 2}" r="2.3" fill="${['#ff7aa8', '#ffd873', '#fff', '#b48cf0'][(j + i + hs) % 4]}"/>`).join('')).join('');
    return { w, d, g, propSvg, fenceBack, fenceFront, yardG, door: P(duc, d + 15, 0), plot: [P(X0f - 3, Y0f - 3, 0), P(X1f + 3, Y0f - 3, 0), P(X1f + 3, Y1f + 3, 0), P(X0f - 3, Y1f + 3, 0)], pathPoly: [P(duc - 8, d + 4, 0), P(duc + 8, d + 4, 0), P(duc + 8, d + 22, 0), P(duc - 8, d + 22, 0)], label: P(w / 2, d + 24, 0) };
  }
  function renderHomes() {
    if (!homesEl || !homesEl.classList.contains('on')) return;
    const box = mk('div', 'hbox', '');
    const list = agents.filter((a) => !a.id.startsWith('tab:') && !/^(codex|kimi)-/.test(a.id));
    const home = list.filter((a) => a.asleep);
    const head = mk('div', 'hhead', '');
    const x = mk('button', 'hx', '✕');
    x.onclick = closeHomes;
    head.append(mk('b', '', '🏡 Посёлок'), mk('span', 'hsub', home.length ? 'дома: ' + home.length + ' из ' + list.length + ' · нажми «Позвать в офис» под домом' : 'все в офисе'), x);
    if (home.length) {
      const all = mk('button', 'hall', '⏰ Позвать всех домашних');
      all.onclick = () => (all.disabled = true, toast('Зову всех на работу…'), hrAct({ op: 'wakeAll' }, (r) => {
        const w = (r && r.woke) || [];
        toast(w.length ? 'Вернулись: ' + w.join(', ') : 'Не вышло позвать');
        setTimeout(renderHomes, 2500);
      }));
      head.insertBefore(all, x);
    }
    // отделы — по улицам: до 8 домов на улицу, отделы идут подряд
    const groups = new Map();
    for (const a of list) {
      const g = deptOf(a);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(a);
    }
    const SLOT = 108, GAP = 40, CAP = 8, PITCH = 210, X0 = 40;
    const rows = [[]];
    let used = 0;
    for (const [g, arr] of groups) {
      if (used && used + arr.length > CAP) (rows.push([]), (used = 0));
      rows[rows.length - 1].push({ name: g, arr, x0: X0 + used * SLOT + (rows[rows.length - 1].length ? GAP * rows[rows.length - 1].length : 0) });
      used += arr.length;
    }
    rows.forEach((r, ri) => r.forEach((d, j) => { d.dy = j === 0 ? 0 : [26, -6, 20, -14, 14][(j + ri * 2) % 5]; }));
    const maxX = Math.max(...rows.map((r) => { const l = r[r.length - 1]; return l.x0 + l.arr.length * SLOT; })) + 50;
    const maxY = (rows.length - 1) * PITCH + 130 + 120;
    const SX = (maxY + 160) * GX + 30, SY = 90;
    const proj = (wx, wy, z) => [SX + (wx - wy) * GX, SY + (wx + wy) * GY - z];
    const P = proj;
    const items = [];
    let ground = `<defs><filter id="hdim"><feComponentTransfer><feFuncR type="linear" slope=".58"/><feFuncG type="linear" slope=".62"/><feFuncB type="linear" slope=".76"/></feComponentTransfer></filter></defs>`;
    const calls = [];
    const pts = (arr) => arr.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
    // улицы со ступенчатыми изгибами; концы улиц соединяет змейка (справа, слева, справа…); дорога к офису — вверх от первой улицы
    const lastYs = (rows.length - 1) * PITCH + 130;
    const roadPoly = (x0, y0, x1, y1, f) => `<polygon points="${pts([P(x0, y0, 0), P(x1, y0, 0), P(x1, y1, 0), P(x0, y1, 0)])}" fill="${f || '#d3a9a3'}"/>`;
    const dashL = (x0, y0, x1, y1) => `<polyline points="${pts([P(x0, y0, 0), P(x1, y1, 0)])}" stroke="#ecd9d2" stroke-width="1.5" stroke-dasharray="7 6" fill="none"/>`;
    const rEnd = (ri) => { const l = rows[ri][rows[ri].length - 1]; return l.x0 + l.arr.length * SLOT + 50; };
    const ysOf = (ri, d) => ri * PITCH + 130 + d.dy;
    for (let ri = 0; ri < rows.length - 1; ri++) {
      const A = rows[ri], B = rows[ri + 1];
      if (ri % 2 === 0) { const a = ysOf(ri, A[A.length - 1]), b = ysOf(ri + 1, B[B.length - 1]), xr = Math.max(rEnd(ri), rEnd(ri + 1)); ground += roadPoly(xr, Math.min(a, b) - 8, xr + 18, Math.max(a, b) + 14) + (rEnd(ri) < xr ? roadPoly(rEnd(ri), a - 8, xr, a + 14) : '') + (rEnd(ri + 1) < xr ? roadPoly(rEnd(ri + 1), b - 8, xr, b + 14) : ''); }
      else { const a = ysOf(ri, A[0]), b = ysOf(ri + 1, B[0]); ground += roadPoly(X0 - 42, Math.min(a, b) - 8, X0 - 24, Math.max(a, b) + 14); }
    }
    const y00 = ysOf(0, rows[0][0]);
    ground += roadPoly(X0 - 42, -16, X0 - 24, y00 + 14) + dashL(X0 - 33, -12, X0 - 33, y00 - 6);
    // дорога в офис уходит за край карты (город потом перерисуем); указатель и сама дорога кликабельны — окно закрывается
    {
      const f = (...a) => a.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
      let g = `<polygon points="${f(P(X0 - 42, -420, 0), P(X0 - 24, -420, 0), P(X0 - 24, -16, 0), P(X0 - 42, -16, 0))}" fill="#d3a9a3"/><polyline points="${f(P(X0 - 33, -420, 0), P(X0 - 33, -20, 0))}" stroke="#ecd9d2" stroke-width="1.5" stroke-dasharray="7 6" fill="none"/>`;
      const sp = P(X0 - 33, -10, 0);
      g += `<rect x="${sp[0] - 1.5}" y="${sp[1] - 40}" width="3" height="40" fill="#7a5a3a"/><g><rect x="${sp[0] - 62}" y="${sp[1] - 66}" width="124" height="26" rx="6" fill="#2b3a67" stroke="#fff" stroke-width="2"/><text x="${sp[0]}" y="${sp[1] - 48.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">🏢 В офис ↑</text></g>`;
      for (const wy of [-50, -90]) { const a = P(X0 - 33, wy, 0); g += `<polygon points="${a[0]},${a[1] - 14} ${a[0] + 9},${a[1] - 3} ${a[0] - 9},${a[1] - 3}" transform="translate(0 6)" fill="#fff" opacity=".85"/>`; }
      items.push({ k: 100000 + X0 - 70, svg: `<g data-office="1" style="cursor:pointer">${g}</g>` });
    }
    rows.forEach((row, ri) => {
      const Ys = ri * PITCH + 130;
      row.forEach((dept, j) => {
        const Yd = Ys + dept.dy;
        const xa = j === 0 ? X0 - 42 : dept.x0 - GAP / 2 - 9, xb = j === row.length - 1 ? rEnd(ri) + ((ri % 2 === 0 && ri < rows.length - 1) || (ri > 0 && (ri - 1) % 2 === 0) ? 18 : 0) : dept.x0 + dept.arr.length * SLOT + GAP / 2 + 9;
        ground += roadPoly(xa, Yd - 8, xb, Yd + 14) + roadPoly(xa, Yd + 14, xb, Yd + 14, '#b98e8a') + dashL(xa + 4, Yd + 3, xb - 4, Yd + 3);
        if (j < row.length - 1) { const Yn = Ys + row[j + 1].dy; ground += roadPoly(xb - 18, Math.min(Yd, Yn) - 8, xb, Math.max(Yd, Yn) + 14); }
      });
      for (const dept of row) {
        const Yd = Ys + dept.dy;
        const dc = (((typeof lay !== 'undefined' && lay && lay.depts) || []).find((o) => o.name === dept.name) || {}).color || '#8b93a8';
        dept.arr.forEach((a, k) => {
          const hs2 = hash(a.id + ':house');
          const dd = (hs2 % 2 ? 58 + ((hs2 >>> 6) % 10) : 42 + ((hs2 >>> 6) % 6));
          const wx0 = dept.x0 + k * SLOT + 12, wy0 = Yd - 18 - dd;
          const hp = houseParts(a, !!a.asleep, wx0, wy0, proj);
          ground += `<polygon points="${pts(hp.plot)}" fill="#c6e27a" stroke="#9cbc52" stroke-width="1.5"/><polygon points="${pts(hp.pathPoly)}" fill="#d3a9a3"/>`;
          items.push({ k: wx0 + wy0 - 2, svg: hp.fenceBack });
          items.push({ k: wx0 + hp.w + wy0 + hp.d + 8, svg: hp.fenceFront + hp.yardG });
          let frag = `<g data-hid="${a.id}" style="cursor:pointer">${hp.g}${hp.propSvg}</g>`;
          if (!a.asleep) frag = `<g filter="url(#hdim)">${frag}</g>`;
          items.push({ k: wx0 + hp.w + wy0 + hp.d, svg: frag });
          // подпись, статус, персонаж, кнопка
          const lb = hp.label;
          let ov = `<text x="${lb[0]}" y="${lb[1] + 8}" text-anchor="middle" font-size="13" font-weight="700" fill="#14212a" stroke="#fff" stroke-width="3" paint-order="stroke">${(nick(a) || a.title || a.id.slice(0, 6)).replace(/[<&]/g, '')}</text>`;
          ov += `<text x="${lb[0]}" y="${lb[1] + 21}" text-anchor="middle" font-size="10.5" fill="#3a4a3a" stroke="#fff" stroke-width="2.5" paint-order="stroke">${a.asleep ? '🌙 дома' : a.status === 'idle' ? '☕ в офисе' : '💼 работает'}</text>`;
          if (!a.asleep && a.pid && !a.meet) {
            const busy = homesBusy.has(a.id);
            ov += `<g data-home="${a.id}" style="cursor:${busy ? 'default' : 'pointer'}"><rect x="${lb[0] - 50}" y="${lb[1] + 25}" width="100" height="19" rx="5" fill="${busy ? '#6a7a6f' : '#7a5aa8'}"/><text x="${lb[0]}" y="${lb[1] + 38.5}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${busy ? 'Отправляю…' : 'Отправить домой'}</text></g>`;
          }
          if (a.asleep) {
            const cv = document.createElement('canvas');
            cv.width = 48; cv.height = 80;
            try { drawFullChar(cv, lookOf(a)); ov += `<image href="${cv.toDataURL()}" x="${hp.door[0] - 15}" y="${hp.door[1] - 44}" width="30" height="50" style="image-rendering:pixelated;pointer-events:none"/>`; } catch {}
            ov += `<text x="${hp.door[0] + 22}" y="${hp.door[1] - 70}" font-size="13" font-weight="700" fill="#fff" stroke="#3a4a6a" stroke-width="2.5" paint-order="stroke" class="hz">z z</text>`;
            const busy = homesBusy.has(a.id);
            ov += `<g data-call="${a.id}" style="cursor:${busy ? 'default' : 'pointer'}"><rect x="${lb[0] - 50}" y="${lb[1] + 25}" width="100" height="19" rx="5" fill="${busy ? '#6a7a6f' : '#2e7d4f'}"/><text x="${lb[0]}" y="${lb[1] + 38.5}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${busy ? 'Зову…' : 'Позвать в офис'}</text></g>`;
          }
          items.push({ k: 100000 + wx0 + wy0, svg: ov });
        });
        // табличка отдела
        const sx = dept.x0 - 26, sp = P(sx, Yd + 24, 0);
        const wd = Math.max(60, dept.name.length * 8 + 20);
        items.push({ k: sx + Yd + 24, svg: `<g><rect x="${sp[0] - 1.5}" y="${sp[1] - 26}" width="3" height="26" fill="#7a5a3a"/><g transform="matrix(.866 .5 0 1 ${sp[0]} ${sp[1] - 38})"><rect width="${wd}" height="17" rx="3" fill="${dc}" stroke="#14161f" stroke-width="1"/><text x="${wd / 2}" y="12.5" text-anchor="middle" font-size="11.5" font-weight="700" fill="#14161f">${dept.name.replace(/[<&]/g, '')}</text></g></g>` });
        // ёлки в просветах и позади улицы
        const hsd = hash(dept.name);
        const nT = dept.arr.length * SLOT;
        for (let i = 0; i < Math.ceil(nT / 40); i++) {
          const tx = dept.x0 + 8 + ((hsd >>> (i % 20)) % 4) * 3 + i * 40 + ((hash(dept.name + i) % 20) - 10);
          const ty = Yd + 26 + (hash(dept.name + 'y' + i) % 24);
          const q = P(tx, ty, 0);
          { const kk = hash(dept.name + 'k' + i) % 5, zz = 0.85 + (hash(dept.name + 's' + i) % 4) * 0.1; items.push({ k: tx + ty, svg: kk < 2 ? pineSvg(q[0], q[1], zz) : kk === 2 ? roundTree(q[0], q[1], zz) : kk === 3 ? birch(q[0], q[1], zz) : autumnTree(q[0], q[1], zz) }); }
        }
      }
      // ёлки справа от улицы
      for (let i = 0; i < 4; i++) {
        const tx = maxX + 36 + (hash('r' + ri + i) % 30), ty = Ys - 60 + i * 26;
        const q = P(tx, ty, 0);
        items.push({ k: tx + ty, svg: pineSvg(q[0], q[1], 0.95) });
      }
    });
    // лес за первой улицей
    for (let i = 0; i < 14; i++) {
      const tx = X0 + i * 56 + (hash('f' + i) % 24), ty = 40 + (hash('fy' + i) % 30);
      const q = P(tx, ty, 0);
      { const kk = hash('fk' + i) % 4, zz = 0.9 + (hash('fs' + i) % 4) * 0.1; items.push({ k: tx + ty, svg: kk < 2 ? pineSvg(q[0], q[1], zz) : kk === 2 ? roundTree(q[0], q[1], zz) : birch(q[0], q[1], zz) }); }
    }
    const gArr = [];
    villageDecor(P, rows, maxX, X0, PITCH, SLOT, items, gArr);
    ground += gArr.join('');
    // деревья на всей пустой лужайке вокруг посёлка (за гранью домов), кроме улиц, площади, фермы и прудов
    {
      const Wv = Math.round(SX + maxX * GX + 120), Hv = Math.round(SY + (maxX + maxY + 160) * GY + 80);
      const mid = lastYs / 2 + 40;
      const busy = (wx, wy) =>
        (wx > X0 - 70 && wx < maxX + 40 && wy > 60 && wy < lastYs + 70) || (wx > X0 - 110 && wx < X0 + 40 && wy < 130) || // посёлок, улицы, лес за первой улицей
        (wx > X0 - 10 && wx < X0 + 600 && wy > lastYs + 50 && wy < lastYs + 180) || // ферма
        (wx > X0 - 230 && wx < X0 - 30 && Math.abs(wy - mid) < 120) || // площадь
        (wx > maxX - 10 && wx < maxX + 150 && Math.abs(wy - (lastYs / 2 - 20)) < 70); // пруд справа
      let n = 0;
      for (let gx = X0 - 700; gx < maxX + 700; gx += 44) for (let gy = -420; gy < lastYs + 700; gy += 44) {
        const hh = hash('t' + gx + ':' + gy);
        if (hh % 5 === 0) continue;
        const wx = gx + (hh % 24) - 12, wy = gy + ((hh >>> 5) % 24) - 12;
        if (busy(wx, wy)) continue;
        const q = P(wx, wy, 0);
        if (q[0] < 14 || q[0] > Wv - 14 || q[1] < 40 || q[1] > Hv - 8) continue;
        const kk = (hh >>> 9) % 7, zz = 0.85 + ((hh >>> 12) % 5) * 0.1;
        items.push({ k: wx + wy, svg: kk < 2 ? pineSvg(q[0], q[1], zz) : kk === 2 ? roundTree(q[0], q[1], zz) : kk === 3 ? birch(q[0], q[1], zz) : kk === 4 ? autumnTree(q[0], q[1], zz) : kk === 5 ? bush(q[0], q[1], 1, null) : pineSvg(q[0], q[1], zz) });
        n++;
      }
    }
    items.sort((p, q) => p.k - q.k);
    const W = Math.round(SX + maxX * GX + 120), H = Math.round(SY + (maxX + maxY + 160) * GY + 80);
    const svg = `<svg class="hvill" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="#a8c85a"/>${ground}${items.map((i) => i.svg).join('')}</svg>`;
    const wrap = mk('div', 'hstreet', '');
    wrap.innerHTML = svg;
    wrap.querySelectorAll('[data-office]').forEach((el) => (el.onclick = closeHomes));
    wrap.querySelectorAll('[data-hid]').forEach((el) => (el.onclick = () => (closeHomes(), select(el.getAttribute('data-hid')))));
    wrap.querySelectorAll('[data-call]').forEach((el) => {
      const id = el.getAttribute('data-call');
      el.onclick = (ev) => {
        ev.stopPropagation();
        if (homesBusy.has(id)) return;
        const a = agents.find((q) => q.id === id) || {};
        homesBusy.add(id);
        renderHomes();
        hrAct({ op: 'wakeOne', id }, (r) => {
          homesBusy.delete(id);
          toast(r && r.ok ? (nick(a) || 'Агент') + ' идёт в офис' : 'Не вышло: ' + ((r && r.error) || ''));
          setTimeout(renderHomes, 3000);
          renderHomes();
        });
      };
    });
    wrap.querySelectorAll('[data-home]').forEach((el) => {
      const id = el.getAttribute('data-home');
      el.onclick = (ev) => {
        ev.stopPropagation();
        if (homesBusy.has(id)) return;
        const a = agents.find((q) => q.id === id) || {};
        if (a.status === 'busy' && !confirm((nick(a) || 'Агент') + ' сейчас работает. Всё равно отправить домой?')) return;
        homesBusy.add(id);
        renderHomes();
        hrAct({ op: 'sendHome', id }, (r) => {
          homesBusy.delete(id);
          toast(r && r.ok ? (nick(a) || 'Агент') + ' ушёл домой' : 'Не вышло: ' + ((r && r.error) || ''));
          setTimeout(renderHomes, 3000);
          renderHomes();
        });
      };
    });
    const prev = homesEl.querySelector('.hstreet');
    box.append(head, wrap);
    homesEl.textContent = '';
    homesEl.append(box);
    if (prev) { wrap.scrollTop = prev.scrollTop; wrap.scrollLeft = prev.scrollLeft; }
  }
  // ---------- ☀️ «Дейли»: планёрка — каждый сотрудник: вчера, сегодня, планы, что мешает (сервер — lib/daily.js) ----------
  let dailyEl = null, dailyBusy = false, dailyData = null;
  function openDaily() {
    if (!dailyEl) {
      dailyEl = mk('div', '', '');
      dailyEl.id = 'dailym';
      dailyEl.addEventListener('click', (ev) => ev.target === dailyEl && closeDaily());
      document.body.append(dailyEl);
      document.addEventListener('keydown', (ev) => ev.key === 'Escape' && closeDaily());
    }
    for (const o of panels) o.close();
    dailyEl.classList.add('on');
    renderDaily();
    fetch('daily')
      .then((r) => {
        if (r.status === 404) throw new Error('old');
        return r.json();
      })
      .then((j) => {
        dailyData = j;
        renderDaily();
        // за сегодня выпуска нет — собираем сразу
        if (!j || dkeyOf(j.at) !== dkeyOf(Date.now())) makeDaily();
      })
      .catch((e) => renderDaily(e && e.message === 'old' ? 'Сервер офиса ещё старый и не знает про «Дейли» — перезапусти офис (node preview.js --lan).' : 'Не получилось загрузить дейли'));
  }
  function closeDaily() {
    if (dailyEl) dailyEl.classList.remove('on');
  }
  const dkeyOf = (t) => new Date(t || 0).toDateString();
  function makeDaily() {
    if (dailyBusy) return;
    dailyBusy = true;
    renderDaily();
    fetch('daily', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: '{}' })
      .then((r) => r.json())
      .then((j) => {
        dailyBusy = false;
        if (j && j.error) return renderDaily(j.error);
        dailyData = j;
        renderDaily();
      })
      .catch(() => ((dailyBusy = false), renderDaily('Не получилось собрать дейли')));
  }
  // персонаж в полный рост (24×40 точек)
  function drawFullChar(cvs, look) {
    sprite(cvs, cvs.width / 24, () => drawChar(12, 38, { ...look, noBlink: true }, 'stand', 0));
  }
  let dailyPin = null;
  function showDailyPop(p, el, pin) {
    const pop = dailyEl.querySelector('.dpop');
    if (!pop) return;
    pop.textContent = '';
    const h = mk('div', 'dph');
    h.append(mk('b', '', p.nick), mk('span', '', p.role + ' · ' + p.dept + (p.asleep ? ' · спит' : '')));
    pop.append(h);
    if (p.quietMsg) pop.append(mk('div', 'dnone', p.quietMsg));
    const part = (title, items, cls) => {
      if (!items) return;
      const w = mk('div', 'dpart ' + cls);
      w.append(mk('div', 'dt', title));
      if (!items.length) w.append(mk('div', 'dnone', '—'));
      else {
        const ul = mk('ul');
        for (const it of items) ul.append(mk('li', '', it));
        w.append(ul);
      }
      pop.append(w);
    };
    if (!p.quietMsg) {
      part('Вчера', p.yesterday, 'y');
      part('Сегодня', p.today, 't');
      part('Дальше', p.plans, 'p');
      if (p.blockers.length) part('Мешает', p.blockers, 'b');
    }
    if (pin && agents.some((a) => a.id === p.id)) {
      const go = mk('button', 'dgo', 'Открыть карточку →');
      go.addEventListener('click', () => (closeDaily(), select(p.id)));
      pop.append(go);
    }
    pop.classList.toggle('pinned', !!pin);
    pop.style.display = 'block';
    const r = el.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const pw = Math.min(340, W - 16);
    pop.style.width = pw + 'px';
    let x = r.right + 10;
    if (x + pw > W - 8) x = r.left - pw - 10;
    if (x < 8) x = Math.max(8, Math.min(W - pw - 8, r.left + r.width / 2 - pw / 2));
    const ph = pop.offsetHeight;
    let y = r.top + r.height / 2 - ph / 2;
    if (W < 700 && x === Math.max(8, Math.min(W - pw - 8, r.left + r.width / 2 - pw / 2))) y = r.bottom + 6 + ph > H ? r.top - ph - 6 : r.bottom + 6;
    pop.style.left = x + 'px';
    pop.style.top = Math.max(8, Math.min(H - ph - 8, y)) + 'px';
  }
  function hideDailyPop(force) {
    if (dailyPin && !force) return;
    dailyPin = null;
    const pop = dailyEl && dailyEl.querySelector('.dpop');
    if (pop) pop.style.display = 'none';
  }
  function renderDaily(err) {
    if (!dailyEl) return;
    dailyPin = null;
    const box = mk('div', 'dbox');
    const head = mk('div', 'dhead');
    const d = new Date();
    head.append(mk('b', '', '☀️ Дейли · ' + d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })));
    const at = dailyData && dailyData.at ? mk('span', 'dat', 'собран в ' + new Date(dailyData.at).toTimeString().slice(0, 5) + (dkeyOf(dailyData.at) !== dkeyOf(Date.now()) ? ', ' + new Date(dailyData.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '') + ' · наведи на сотрудника') : mk('span', 'dat', '');
    const re = mk('button', 'dre', dailyBusy ? '⏳ Собираю…' : '↻ Собрать заново');
    re.disabled = dailyBusy;
    re.addEventListener('click', makeDaily);
    const x = mk('button', 'x', '×');
    x.title = 'Закрыть (Esc)';
    x.addEventListener('click', closeDaily);
    head.append(at, re, x);
    box.append(head);
    const room = mk('div', 'droom');
    box.append(room);
    // доска на стене: итог планёрки
    const board = mk('div', 'dboard');
    const dd = dailyData;
    if (err) board.append(mk('div', 'derr', err));
    if (dailyBusy) board.append(mk('div', 'dwait', 'Слушаю каждого: читаю журналы за вчера и сегодня, планы и календарь. Это 1–2 минуты.'));
    if (dd && dd.summary && !err) board.append(mk('div', 'dsum', dd.summary));
    if (!dd && !dailyBusy && !err) board.append(mk('div', 'dwait', 'Отчёта ещё нет.'));
    room.append(board);
    if (dd && dd.people) {
      const order = office.layout && office.layout.depts ? office.layout.depts.map((x) => x.name) : [];
      const all = dd.people.concat((dd.quiet || []).map((q) => ({ ...q, quietMsg: 'Вчера и сегодня не работал(а).', yesterday: [], today: [], plans: [], blockers: [] })));
      const depts = [...new Set(all.map((p) => p.dept))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      const floor = mk('div', 'dfloor');
      for (const dep of depts) {
        const ci = order.indexOf(dep);
        const grp = mk('div', 'dgrp');
        const col = DEPT[(ci >= 0 && Number.isInteger(office.layout.depts[ci].c) ? office.layout.depts[ci].c : Math.max(0, ci)) % DEPT.length];
        grp.style.setProperty('--dc', col);
        const row = mk('div', 'drow');
        for (const p of all.filter((y) => y.dept === dep)) {
          const who = mk('div', 'dman' + (p.quietMsg ? ' quiet' : '') + (p.asleep ? ' asleep' : ''));
          who.tabIndex = 0;
          if (p.blockers.length) who.append(mk('div', 'dbub blk', '!'));
          else if (p.quietMsg) who.append(mk('div', 'dbub', '…'));
          else if (p.asleep) who.append(mk('div', 'dbub', 'z'));
          const cv = document.createElement('canvas');
          cv.width = 72;
          cv.height = 120;
          try {
            drawFullChar(cv, lookOf({ id: p.id }));
          } catch {}
          who.append(cv, mk('div', 'dtag', p.nick));
          who.addEventListener('mouseenter', () => dailyPin || showDailyPop(p, who, false));
          who.addEventListener('mouseleave', () => hideDailyPop());
          who.addEventListener('focus', () => dailyPin || showDailyPop(p, who, false));
          who.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (dailyPin === p.id) return hideDailyPop(true);
            dailyPin = p.id;
            showDailyPop(p, who, true);
          });
          row.append(who);
        }
        grp.append(row, mk('div', 'dgname', dep));
        floor.append(grp);
      }
      room.append(floor);
    }
    const pop = mk('div', 'dpop');
    pop.addEventListener('click', (ev) => ev.stopPropagation());
    box.addEventListener('click', () => hideDailyPop(true));
    box.querySelector('.droom').addEventListener('scroll', () => hideDailyPop(true));
    dailyEl.textContent = '';
    dailyEl.append(box, pop);
  }
  // ---------- 📅 календарь офиса: дела агентам на дату и время (сервер — lib/calendar.js) ----------
  let calData = { items: [] };
  const CAL_REP = { '': 'без повтора', daily: 'каждый день', weekdays: 'по будням', weekly: 'каждую неделю', monthly: 'каждый месяц' };
  const CAL_ST = { await_owner: ['🔔', 'ждёт твоей отметки: напомнил или нет'], plan: ['○', 'ждёт срока'], given: ['➜', 'отдано агенту'], done: ['✓', 'сделано'], fail: ['✗', 'не вышло'], missed: ['⚠', 'пропущено (Mac спал)'], cancel: ['—', 'отменено'] };
  const hm = (t) => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const dayTitle = (t) => { const d = new Date(t); return DOW[d.getDay()] + ', ' + d.getDate() + ' ' + MON[d.getMonth()]; };
  function loadCal() {
    fetch('calendar').then((r) => r.json()).then((j) => {
      if (!j || !Array.isArray(j.items)) return;
      calData = j;
      if (calP && calP.el.classList.contains('on') && !calP.el.querySelector('.calform') && !calDrag) renderCal();
    }).catch(() => {});
  }
  setInterval(loadCal, 20000);
  setTimeout(loadCal, 1500);
  function calOp(m, cb) {
    fetch('calendar', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(m) })
      .then((r) => r.json())
      .then((j) => {
        if (j && j.data) calData = j.data;
        cb && cb(j || { ok: false, error: 'нет ответа' });
      })
      .catch((e) => cb && cb({ ok: false, error: String(e) }));
  }
  const calOpen = (i) => i.state === 'plan' || i.state === 'given' || i.state === 'await_owner';
  // отметка владельца по напоминанию (сервер принимает только с ключом офиса)
  function calAck(i, value, after) {
    calOp({ op: 'ack', id: i.id, value }, (r) => after && after(r));
  }
  function ackButtons(i, after) {
    const w = mk('span', 'ackbtns');
    const yes = mk('button', 'mini ack yes', 'Напомнил ✓'), no = mk('button', 'mini ack no', 'Не напомнил ✗');
    for (const [b, v] of [[yes, 'yes'], [no, 'no']]) b.addEventListener('click', (ev) => { ev.stopPropagation(); b.disabled = true; calAck(i, v, after); });
    w.append(yes, no);
    return w;
  }
  // сводка для стены и подсказки: дела на сегодня, ближайшее, есть ли проблемы
  function calSummary() {
    const t = now(), today = dayKey(t);
    const items = calData.items.filter((i) => i.state !== 'cancel');
    const todays = items.filter((i) => dayKey(i.at) === today);
    const next = items.filter((i) => i.state === 'plan').sort((a, b) => a.at - b.at)[0] || null;
    const bad = items.filter((i) => i.state === 'missed' || i.state === 'await_owner' || (i.state === 'fail' && t - (i.doneAt || i.at) < 24 * 3600 * 1000));
    return { todays, left: todays.filter(calOpen).length, next, bad, soon: next && next.at - t < 10 * 60 * 1000 };
  }
  // дела агента для значка над столом: отдано и ещё не сделано, или скоро (в ближайшие 3 часа)
  function calBadge(a) {
    const t = now();
    const mine = calData.items.filter((i) => i.agent === a.id);
    const given = mine.find((i) => i.state === 'given' && t - (i.givenAt || i.at) < 6 * 3600 * 1000);
    if (given) return { text: '📅 дело по календарю', item: given, hot: true };
    const soon = mine.filter((i) => i.state === 'plan' && i.at - t < 3 * 3600 * 1000).sort((x, y) => x.at - y.at)[0];
    return soon ? { text: '⏰ ' + hm(soon.at), item: soon } : null;
  }
  // настенный календарь (пиксели): листок с красной шапкой; число и счётчик рисуются поверх, в drawOverlayCal
  function drawWallCal(x, y) {
    R(x, y + 1, 14, 17, '#20243a');
    R(x + 1, y + 2, 12, 4, '#d94a4a');
    R(x + 1, y + 6, 12, 11, '#f4f1ea');
    R(x + 1, y + 16, 12, 1, '#d8d2c4');
    R(x + 3, y, 1, 3, '#c9ced9');
    R(x + 10, y, 1, 3, '#c9ced9');
  }
  function drawOverlayCal(x, y, t) {
    hits.push({ id: '__cal', x: x - 1, y: y - 1, w: 16, h: 21 });
    const d = new Date(officeNowMs()), s = calSummary();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f4f1ea';
    ctx.font = '700 ' + Math.round(2.6 * S) + 'px ui-monospace, Menlo, monospace';
    ctx.fillText(MON[d.getMonth()].toUpperCase(), (x + 7) * S, (y + 4.2) * S);
    ctx.fillStyle = '#20243a';
    ctx.font = '700 ' + Math.round(6 * S) + 'px ui-monospace, Menlo, monospace';
    ctx.fillText(String(d.getDate()), (x + 7) * S, (y + 11.6) * S);
    const n = s.left + s.bad.length;
    if (n && (!(s.soon || s.bad.length) || Math.floor(t * 2) % 2 === 0)) {
      const cx = (x + 14) * S, cy = (y + 1.5) * S, r = 3.4 * S;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = s.bad.length ? '#ff5c5c' : '#ffd166';
      ctx.fill();
      ctx.fillStyle = s.bad.length ? '#fff' : '#20243a';
      ctx.font = '700 ' + Math.round(3.6 * S) + 'px ' + font;
      ctx.fillText(String(n), cx, cy + 0.3 * S);
    }
    ctx.restore();
  }
  function calTip() {
    const s = calSummary();
    tip.textContent = '';
    tip.append(line('t', '📅 Календарь офиса'));
    tip.append(line('', s.todays.length ? 'Сегодня дел: ' + s.todays.length + (s.left !== s.todays.length ? ', осталось ' + s.left : '') : 'На сегодня дел нет'));
    for (const i of s.todays.slice(0, 5)) tip.append(line('', CAL_ST[i.state][0] + ' ' + hm(i.at) + ' ' + i.agentName + ' — ' + i.title));
    if (s.next && dayKey(s.next.at) !== dayKey(now())) tip.append(line('', 'Ближайшее: ' + dayTitle(s.next.at) + ' ' + hm(s.next.at) + ' · ' + s.next.agentName + ' — ' + s.next.title));
    if (s.bad.length) tip.append(line('', '⚠ требует внимания: ' + s.bad.length));
    tip.append(line('m', 'нажми — открыть календарь'));
    placeTip();
  }

  // окно календаря: неделя (перетаскивание между днями) или список; карточка дела — форма
  let calP = null, calWeek = 0, calMonth = 0, calDay = 0, calView = null, calDrag = null;
  const dayStartOff = (off) => {
    const d = new Date(now());
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + off);
    return d.getTime();
  };
  // открыть день t0 в виде «День»
  function openDay(t0) {
    calDay = Math.round((new Date(t0).setHours(0, 0, 0, 0) - dayStartOff(0)) / 864e5);
    calView = 'day';
    renderCal();
  }
  const MONF = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  // бросили карточку на день — тот же час, другой день
  function calDropTo(el, t0) {
    el.addEventListener('dragover', (ev) => calDrag && (ev.preventDefault(), el.classList.add('over')));
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (ev) => {
      ev.preventDefault();
      el.classList.remove('over');
      const it = calData.items.find((x) => x.id === calDrag);
      calDrag = null;
      if (!it) return;
      const d = new Date(it.at), nd = new Date(t0);
      nd.setHours(d.getHours(), d.getMinutes(), 0, 0);
      if (nd.getTime() === it.at) return;
      calOp({ op: 'update', id: it.id, at: nd.getTime() }, (r) => renderCal(r.ok ? null : r.error));
    });
  }
  function openCal(focusId) {
    if (calP.el.classList.contains('on') && !focusId) return calP.close();
    loadCal();
    renderCal();
    calP.open();
    if (focusId) {
      const it = calData.items.find((i) => i.id === focusId);
      if (it) calForm(it);
    }
  }
  function weekStartOf(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  }
  function weekStart(off) {
    const d = new Date(now());
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + off * 7);
    return d.getTime();
  }
  function calCard(i, compact) {
    const c = mk('div', 'calitem st-' + i.state + (compact ? ' compact' : ''));
    c.title = CAL_ST[i.state][1] + (i.error ? ': ' + i.error : '') + (i.note ? ' · итог: ' + i.note : '') + ' · записал: ' + i.by;
    c.append(mk('span', 'ctime', hm(i.at)), mk('span', 'cst', CAL_ST[i.state][0]));
    const body = mk('span', 'cbody');
    body.append(mk('b', '', i.agentName), mk('span', '', ' ' + i.title));
    c.append(body);
    if (i.repeat) c.append(mk('span', 'cflag', '🔁'));
    if (i.ask) c.append(mk('span', 'cflag', '🔒'));
    if (compact) c.title = hm(i.at) + ' ' + i.agentName + ' — ' + i.title + '\n' + c.title;
    c.addEventListener('click', () => calForm(i));
    if (i.state === 'plan' || i.state === 'missed' || i.state === 'fail') {
      c.draggable = true;
      c.addEventListener('dragstart', (ev) => {
        calDrag = i.id;
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', i.id);
        c.classList.add('drag');
      });
      c.addEventListener('dragend', () => ((calDrag = null), c.classList.remove('drag')));
    }
    if (i.state === 'await_owner') c.append(ackButtons(i, () => renderCal()));
    return c;
  }
  function renderCal(msg) {
    const b = calP.body;
    b.textContent = '';
    if (!calView) calView = mobileMode === 'phone' ? 'day' : 'week';
    calP.el.classList.toggle('vmonth', calView === 'month');
    const top = mk('div', 'caltop');
    const prev = mk('button', 'mini', '◀'), next = mk('button', 'mini', '▶'), today = mk('button', 'mini', 'Сегодня');
    const ws = weekStart(calWeek), we = ws + 6 * 864e5;
    const md0 = new Date(now());
    md0.setHours(0, 0, 0, 0);
    md0.setDate(1);
    md0.setMonth(md0.getMonth() + calMonth);
    const ds = dayStartOff(calDay);
    const title = mk('b', 'calrange', calView === 'day' ? (calDay === 0 ? 'Сегодня, ' : calDay === 1 ? 'Завтра, ' : calDay === -1 ? 'Вчера, ' : '') + dayTitle(ds) : calView === 'week' ? new Date(ws).getDate() + ' ' + MON[new Date(ws).getMonth()] + ' — ' + new Date(we).getDate() + ' ' + MON[new Date(we).getMonth()] : calView === 'month' ? MONF[md0.getMonth()] + ' ' + md0.getFullYear() : 'Ближайшие дела');
    const step = (k) => (calView === 'month' ? (calMonth += k) : calView === 'day' ? (calDay += k) : (calWeek += k), renderCal());
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    today.addEventListener('click', () => ((calWeek = 0), (calMonth = 0), (calDay = 0), renderCal()));
    // переключатель вида: неделя / месяц / список
    const seg = mk('span', 'calseg');
    for (const [v, label] of [['day', 'День'], ['week', 'Неделя'], ['month', 'Месяц'], ['list', 'Список']]) {
      const bt = mk('button', 'mini' + (calView === v ? ' on' : ''), label);
      bt.addEventListener('click', () => {
        // из недели в месяц и обратно — остаёмся около той же даты
        if (v === 'month' && calView === 'week') {
          const d = new Date(ws), n = new Date(now());
          calMonth = (d.getFullYear() - n.getFullYear()) * 12 + d.getMonth() - n.getMonth();
        }
        if (v === 'week' && calView === 'day') calWeek = Math.round((weekStartOf(ds) - weekStartOf(dayStartOff(0))) / (7 * 864e5));
        calView = v;
        renderCal();
      });
      seg.append(bt);
    }
    const add = mk('button', 'send', '＋ Дело');
    add.addEventListener('click', () => calForm(null));
    if (calView !== 'list') top.append(prev, title, next, today);
    else top.append(title);
    top.append(seg, add);
    b.append(top);
    if (msg) b.append(mk('div', 'qerr', msg));
    const bad = calData.items.filter((i) => i.state === 'missed' || i.state === 'await_owner' || (i.state === 'fail' && now() - (i.doneAt || i.at) < 3 * 864e5));
    if (bad.length && calView === 'month') {
      // в месяце места нет — одна строка, по нажатию список
      const bx = mk('button', 'calbadline', '⚠ Требует решения: ' + bad.length + ' — открыть');
      bx.addEventListener('click', () => ((calView = 'list'), renderCal()));
      b.append(bx);
    } else if (bad.length) {
      const bx = mk('div', 'calbad');
      bx.append(mk('b', '', '⚠ Требует решения'));
      for (const i of bad) bx.append(calCard(i));
      b.append(bx);
    }
    if (calView === 'day') {
      // день: часы сверху вниз, в часе — дела целиком; линия «сейчас»; дело можно перетащить на другой час
      const items = calData.items.filter((i) => i.state !== 'cancel' && dayKey(i.at) === dayKey(ds)).sort((x, y) => x.at - y.at);
      const t = now(), isToday = dayKey(t) === dayKey(ds), nowH = new Date(t).getHours();
      const grid = mk('div', 'calday1');
      if (!items.length) grid.append(mk('div', 'hint', 'На этот день дел нет. Нажми на час, чтобы добавить.'));
      const firstH = items.length ? new Date(items[0].at).getHours() : isToday ? nowH : 9;
      let scrollTo = null;
      for (let h = 0; h < 24; h++) {
        const list = items.filter((i) => new Date(i.at).getHours() === h);
        const row = mk('div', 'chour' + (list.length ? ' has' : '') + (isToday && h === nowH ? ' now' : '') + (isToday && h < nowH ? ' past' : ''));
        const lab = mk('button', 'chl', pad2(h) + ':00');
        lab.title = 'Новое дело на ' + pad2(h) + ':00';
        const t0 = ds + h * 3600e3;
        lab.addEventListener('click', () => calForm(null, t0, true));
        const box = mk('div', 'cbox');
        if (isToday && h === nowH) {
          const line = mk('div', 'cnow');
          line.style.top = Math.round((new Date(t).getMinutes() / 60) * 100) + '%';
          box.append(line);
        }
        for (const i of list) {
          const c = calCard(i);
          if (i.text && i.text !== i.title) c.append(mk('div', 'cdet', i.text.length > 220 ? i.text.slice(0, 220) + '…' : i.text));
          if (i.note || i.error) c.append(mk('div', 'cdet ' + (i.error ? 'bad' : 'ok'), (i.note ? '✓ ' + i.note : '') + (i.error ? '✗ ' + i.error : '')));
          box.append(c);
        }
        row.append(lab, box);
        // бросили дело на час — тот же день, этот час, минуты прежние
        row.addEventListener('dragover', (ev) => calDrag && (ev.preventDefault(), row.classList.add('over')));
        row.addEventListener('dragleave', () => row.classList.remove('over'));
        row.addEventListener('drop', (ev) => {
          ev.preventDefault();
          row.classList.remove('over');
          const it = calData.items.find((x) => x.id === calDrag);
          calDrag = null;
          if (!it) return;
          const nd = new Date(t0);
          nd.setMinutes(new Date(it.at).getMinutes());
          if (nd.getTime() !== it.at) calOp({ op: 'update', id: it.id, at: nd.getTime() }, (r) => renderCal(r.ok ? null : r.error));
        });
        if (h === Math.max(0, Math.min(firstH, isToday ? nowH : 24) - 1)) scrollTo = row;
        grid.append(row);
      }
      b.append(grid);
      if (scrollTo) requestAnimationFrame(() => (b.scrollTop = scrollTo.offsetTop - b.offsetTop - b.querySelector('.caltop').offsetHeight - 8));
    } else if (calView === 'week') {
      const grid = mk('div', 'calweek');
      for (let k = 0; k < 7; k++) {
        const t0 = ws + k * 864e5;
        const col = mk('div', 'calday' + (dayKey(t0) === dayKey(now()) ? ' today' : ''));
        const dh = mk('button', 'cdh cdhbtn', dayTitle(t0));
        dh.title = 'Открыть день';
        dh.addEventListener('click', () => openDay(t0));
        col.append(dh);
        const list = calData.items.filter((i) => i.state !== 'cancel' && dayKey(i.at) === dayKey(t0)).sort((x, y) => x.at - y.at);
        for (const i of list) col.append(calCard(i));
        const plus = mk('button', 'cadd', '＋');
        plus.title = 'Новое дело на этот день';
        plus.addEventListener('click', () => calForm(null, t0));
        col.append(plus);
        calDropTo(col, t0);
        grid.append(col);
      }
      b.append(grid);
    } else if (calView === 'month') {
      // месяц: сетка с понедельника, 5–6 недель; в клетке до 3 дел, остальное — «ещё N»
      const start = new Date(md0);
      start.setDate(1 - ((md0.getDay() + 6) % 7));
      const last = new Date(md0.getFullYear(), md0.getMonth() + 1, 0).getDate();
      const weeks = Math.ceil((((md0.getDay() + 6) % 7) + last) / 7);
      const grid = mk('div', 'calmonth');
      for (const w of ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']) grid.append(mk('div', 'cmh', w));
      for (let k = 0; k < weeks * 7; k++) {
        const d = new Date(start);
        d.setDate(start.getDate() + k);
        const t0 = d.getTime();
        const cell = mk('div', 'cmday' + (d.getMonth() !== md0.getMonth() ? ' other' : '') + (dayKey(t0) === dayKey(now()) ? ' today' : '') + (d.getDay() === 0 || d.getDay() === 6 ? ' wkend' : ''));
        const num = mk('button', 'cmnum', String(d.getDate()));
        num.title = 'Открыть эту неделю';
        num.title = 'Открыть день';
        num.addEventListener('click', () => openDay(t0));
        const plus = mk('button', 'cmadd', '＋');
        plus.title = 'Новое дело на этот день';
        plus.addEventListener('click', () => calForm(null, t0));
        // «+N» — сколько дел не влезло в клетку (считается после отрисовки, по высоте клетки)
        const more = mk('button', 'cmmore', '');
        more.title = 'Показать все дела дня';
        more.addEventListener('click', () => num.click());
        const head = mk('div', 'cmhead');
        head.append(num, more, plus);
        cell.append(head);
        const list = calData.items.filter((i) => i.state !== 'cancel' && dayKey(i.at) === dayKey(t0)).sort((x, y) => x.at - y.at);
        for (const i of list) cell.append(calCard(i, true));
        calDropTo(cell, t0);
        grid.append(cell);
      }
      grid.style.gridTemplateRows = 'auto repeat(' + weeks + ', minmax(0, 1fr))';
      b.append(grid);
      requestAnimationFrame(() => fitMonth(grid));
    } else {
      const t = now();
      const list = calData.items.filter((i) => i.state !== 'cancel' && (calOpen(i) || t - (i.doneAt || i.at) < 864e5)).sort((x, y) => x.at - y.at);
      if (!list.length) b.append(mk('div', 'hint', 'Дел пока нет. Агенты записывают сюда то, что надо сделать в определённое время, — или добавь сам: ＋ Дело.'));
      let lastDay = '';
      for (const i of list) {
        if (dayKey(i.at) !== lastDay) (lastDay = dayKey(i.at)), b.append(mk('div', 'cdh' + (lastDay === dayKey(t) ? ' today' : ''), dayTitle(i.at)));
        b.append(calCard(i));
      }
    }
    if (calView !== 'month') b.append(mk('div', 'hint', 'В срок офис будит агента и отдаёт ему дело. 🔒 — перед публикацией агент спросит тебя. Карточку можно перетащить на другой день; время, текст и повтор — по нажатию.'));
  }
  // месяц без прокрутки: в каждой клетке прячем дела, которые не влезли по высоте, и пишем «+N»
  function fitMonth(grid) {
    for (const cell of grid.querySelectorAll('.cmday')) {
      const items = [...cell.querySelectorAll('.calitem')];
      let hidden = 0;
      for (let k = items.length - 1; k >= 0 && cell.scrollHeight > cell.clientHeight + 1; k--) (items[k].style.display = 'none'), hidden++;
      const more = cell.querySelector('.cmmore');
      more.textContent = hidden ? '+' + hidden : '';
      more.style.display = hidden ? '' : 'none';
    }
  }
  window.addEventListener('resize', () => calP && calP.el.classList.contains('on') && calView === 'month' && !calP.el.querySelector('.calform') && renderCal());
  // форма дела: новое (it=null) или правка
  function calForm(it, dayT, exact) {
    const b = calP.body;
    const old = b.querySelector('.calform');
    if (old) old.remove();
    const f = mk('div', 'calform');
    f.append(mk('b', '', it ? 'Дело' + (it.state !== 'plan' ? ' · ' + CAL_ST[it.state][1] : '') : 'Новое дело'));
    const who = mk('select');
    const list = agents.filter((a) => a.id !== '__boss' && !a.id.startsWith('tab:'));
    for (const a of list) who.append(Object.assign(mk('option', '', (nick(a) || a.name) + (a.group ? ' · ' + a.group : '')), { value: a.id }));
    if (it && !list.some((a) => a.id === it.agent)) who.append(Object.assign(mk('option', '', it.agentName), { value: it.agent }));
    if (it) who.value = it.agent;
    else if (selected && selected !== '__boss') who.value = selected;
    const base = it ? new Date(it.at) : new Date(dayT || now());
    if (!it) {
      const n = new Date(now());
      if (!exact) base.setHours(dayT && dayKey(dayT) !== dayKey(now()) ? 10 : n.getHours() + 1, 0, 0, 0);
    }
    const date = Object.assign(mk('input'), { type: 'date', value: dayKey(base.getTime()) });
    const time = Object.assign(mk('input'), { type: 'time', value: pad2(base.getHours()) + ':' + pad2(base.getMinutes()) });
    const ttl = Object.assign(mk('input'), { placeholder: 'Что сделать — коротко, например «Опубликовать пост про скидки»', maxLength: 120, value: it ? it.title : '' });
    const txt = Object.assign(mk('textarea'), { rows: 3, placeholder: 'Подробности для агента: ссылки, текст, где лежит черновик…', value: it ? it.text || '' : '' });
    const rep = mk('select');
    for (const [k, v] of Object.entries(CAL_REP)) rep.append(Object.assign(mk('option', '', v), { value: k }));
    rep.value = (it && it.repeat) || '';
    const askL = mk('label', 'calask');
    const ask = Object.assign(mk('input'), { type: 'checkbox', checked: it ? !!it.ask : true });
    askL.append(ask, mk('span', '', ' 🔒 Перед публикацией спросить меня'));
    const row1 = mk('div', 'calrow'), row2 = mk('div', 'calrow');
    row1.append(who);
    row2.append(date, time, rep);
    f.append(row1, row2, ttl, txt, askL);
    if (it && (it.note || it.error)) f.append(mk('div', 'hint', (it.note ? 'Итог: ' + it.note : '') + (it.error ? ' Ошибка: ' + it.error : '')));
    if (it) f.append(mk('div', 'hint', 'Записал: ' + it.by + (it.late ? ' · опоздание ' + Math.round(it.late / 60000) + ' мин' : '')));
    const btns = mk('div', 'calrow');
    const save = mk('button', 'send', it ? 'Сохранить' : 'Добавить');
    const msg = mk('div', 'qerr');
    save.addEventListener('click', () => {
      const [y, mo, d] = date.value.split('-').map(Number), [h, mi] = time.value.split(':').map(Number);
      const at = new Date(y, mo - 1, d, h, mi).getTime();
      if (!ttl.value.trim()) return (msg.textContent = 'напиши, что сделать'), ttl.focus();
      if (!Number.isFinite(at)) return (msg.textContent = 'укажи дату и время');
      const m = { agent: who.value, at, title: ttl.value, text: txt.value, repeat: rep.value || null, ask: ask.checked };
      save.disabled = true;
      calOp(it ? { op: 'update', id: it.id, ...m } : { op: 'add', by: 'владелец', ...m }, (r) => {
        save.disabled = false;
        if (!r.ok) return (msg.textContent = r.error || 'не вышло');
        renderCal();
      });
    });
    btns.append(save);
    if (it && it.state === 'await_owner') btns.append(ackButtons(it, () => renderCal()));
    if (it && it.state !== 'done' && it.state !== 'cancel') {
      const run = mk('button', 'mini', it.reminded === 'no' ? '🔔 Напомнить ещё раз' : '▶ Выполнить сейчас');
      run.addEventListener('click', () => calOp({ op: 'run', id: it.id }, (r) => renderCal(r.ok ? null : r.error)));
      const cancel = mk('button', 'mini danger', 'Отменить дело');
      cancel.addEventListener('click', () => calOp({ op: 'cancel', id: it.id }, (r) => renderCal(r.ok ? null : r.error)));
      btns.append(run, cancel);
    }
    if (it && (it.state === 'done' || it.state === 'cancel' || it.state === 'fail' || it.state === 'missed')) {
      const del = mk('button', 'mini danger', 'Убрать из календаря');
      del.addEventListener('click', () => calOp({ op: 'remove', id: it.id }, (r) => renderCal(r.ok ? null : r.error)));
      btns.append(del);
    }
    const close = mk('button', 'mini', 'Закрыть');
    close.addEventListener('click', () => f.remove());
    btns.append(close);
    f.append(btns, msg);
    b.querySelector('.caltop').after(f);
    f.scrollIntoView({ block: 'nearest' });
    if (!it && !mobileMode) ttl.focus();
  }
  calP = makePanel('calpanel', '📅 Календарь офиса');
  // ---------- «Повестка»: клик по экрану в переговорке — крупно тема встречи, кто участвует и их последние сообщения ----------
  // ---------- резюме сотрудников (выдуманные биографии из ~/.agent-office/bios.json, ключ — имя в офисе) ----------
  let BIOS = {};
  const loadBios = () => fetch('bios').then((r) => r.json()).then((j) => ((BIOS = j && typeof j === 'object' ? j : {}), selected && renderCard(), ensurePortraits())).catch(() => {});
  loadBios();
  setInterval(loadBios, 10 * 60e3);
  // портреты для резюме: рисует Codex по пиксельному аватару (lib/portraits); сменил внешность — портрет перерисуется
  let PORTRAITS = {};
  const portraitAsked = new Set(); // имя|отпечаток — что уже отправили из этой вкладки
  const lookHash = (look) => {
    const { phase, noBlink, ...l } = look || {};
    const str = JSON.stringify(l, Object.keys(l).sort());
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  };
  const loadPortraits = () =>
    fetch('portraits')
      .then((r) => r.json())
      .then((j) => {
        const was = JSON.stringify(PORTRAITS);
        PORTRAITS = j && typeof j === 'object' ? j : {};
        if (was !== JSON.stringify(PORTRAITS)) {
          if (selected) renderCard();
          if (cvP && cvP.el.classList.contains('on') && cvFor) openCv(cvFor, true);
        }
      })
      .catch(() => {});
  function ensurePortraits() {
    if (!gotData) return;
    for (const a of [...agents, BOSS]) {
      const name = nick(a);
      if (!name || (a !== BOSS && !BIOS[name])) continue;
      const look = lookOf(a), h = lookHash(look), p = PORTRAITS[name];
      if (p && (p.hash === h || p.want === h) && p.state !== 'fail') continue;
      if (portraitAsked.has(name + '|' + h)) continue;
      portraitAsked.add(name + '|' + h);
      const c = document.createElement('canvas');
      c.width = c.height = 192;
      try {
        drawAvatar(c, look);
      } catch {
        continue;
      }
      fetch('portrait', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ name, hash: h, png: c.toDataURL('image/png'), role: a === BOSS ? 'the director and founder of the studio' : a.name }) })
        .then((r) => r.json())
        .then((j) => {
          // сервер попросил подождать (портрет недавно рисовали) или ответил ошибкой — попросим снова на следующем круге
          if (j && (j.cooldown || j.error)) portraitAsked.delete(name + '|' + h);
          return loadPortraits();
        })
        .catch(() => portraitAsked.delete(name + '|' + h));
    }
  }
  loadPortraits().then(ensurePortraits);
  setInterval(() => loadPortraits().then(ensurePortraits), 60e3);
  const portraitUrl = (name) => {
    const p = PORTRAITS[name];
    return p && p.v ? 'portrait?name=' + encodeURIComponent(name) + '&v=' + p.v : '';
  };
  const bioOf = (a) => (a && a !== BOSS && BIOS[nick(a)]) || null;
  const plural = (n, one, few, many) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
  function ageOf(born) {
    const b = new Date(born + 'T00:00:00'), n = new Date();
    let y = n.getFullYear() - b.getFullYear();
    if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) y--;
    return y;
  }
  function daysToBirthday(born) {
    const b = new Date(born + 'T00:00:00'), n = new Date();
    n.setHours(0, 0, 0, 0);
    let next = new Date(n.getFullYear(), b.getMonth(), b.getDate());
    if (next < n) next = new Date(n.getFullYear() + 1, b.getMonth(), b.getDate());
    return Math.round((next - n) / 864e5);
  }
  const fullName = (a, bio) => [bio.surname, nick(a), bio.patronymic].filter(Boolean).join(' ');
  function fillCvRow(a) {
    const bio = bioOf(a);
    cvRow.hidden = !bio;
    if (!bio) return;
    const d = daysToBirthday(bio.born);
    cvRow.textContent = '';
    const pu = portraitUrl(nick(a));
    cvRow.classList.toggle('withpic', !!pu);
    if (pu) {
      const im = document.createElement('img');
      im.src = pu;
      im.alt = '';
      cvRow.append(im);
    }
    const t = document.createElement('b');
    t.textContent = '📄 Резюме';
    const sub = document.createElement('span');
    sub.textContent = fullName(a, bio) + ', ' + plural(ageOf(bio.born), 'год', 'года', 'лет') + (d === 0 ? ' · 🎂 сегодня день рождения!' : d <= 7 ? ' · 🎂 день рождения через ' + plural(d, 'день', 'дня', 'дней') : '');
    const txt = document.createElement('div');
    txt.append(t, sub);
    cvRow.append(txt);
  }
  let cvP = null, cvFor = null;
  function openCv(id, refresh) {
    const a = agents.find((x) => x.id === id);
    const bio = bioOf(a);
    if (!bio) return;
    cvFor = id;
    if (!cvP) cvP = makePanel('cvpanel', '📄 Резюме');
    const B = cvP.body;
    B.textContent = '';
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    // шапка: аватар, ФИО, должность и отдел
    const top = el('div', 'cvtop');
    const pu = portraitUrl(nick(a)), ps = PORTRAITS[nick(a)];
    let ava;
    if (pu) {
      ava = document.createElement('img');
      ava.className = 'cvava cvpic';
      ava.src = pu;
      ava.alt = 'Портрет: ' + nick(a);
      ava.addEventListener('click', () => openPortraitBig(pu, fullName(a, bio)));
      ava.title = 'Открыть крупно';
    } else {
      ava = document.createElement('canvas');
      ava.className = 'cvava';
      ava.width = ava.height = 64;
      try {
        drawAvatar(ava, lookOf(a));
      } catch {}
    }
    const who = el('div', 'cvwho');
    who.append(el('div', 'cvname', fullName(a, bio)), el('div', 'cvrole', [a.name, a.group ? 'отдел «' + a.group + '»' : ''].filter(Boolean).join(' · ')));
    top.append(ava, who);
    B.append(top);
    if (ps && (ps.state === 'wait' || ps.state === 'gen')) B.append(el('div', 'cvnote', pu ? '🎨 Внешность поменялась — рисуем новый портрет…' : '🎨 Рисуем портрет, это минута-две…'));
    // анкета
    const age = ageOf(bio.born), d = daysToBirthday(bio.born);
    const bd = new Date(bio.born + 'T00:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const exp = new Date().getFullYear() - (bio.since || new Date().getFullYear());
    const joined = bio.joined ? Math.max(0, Math.floor((Date.now() - new Date(bio.joined + 'T00:00:00')) / 864e5)) : null;
    const facts = el('dl', 'cvfacts');
    const row = (k, v) => v && facts.append(el('dt', '', k), el('dd', '', v));
    row('Возраст', plural(age, 'год', 'года', 'лет'));
    row('День рождения', bd + (d === 0 ? ' — 🎂 сегодня!' : ' (через ' + plural(d, 'день', 'дня', 'дней') + ')'));
    row('Родом из', bio.city);
    row('Стаж', plural(exp, 'год', 'года', 'лет') + (bio.since ? ', с ' + bio.since : ''));
    row('В офисе', joined == null ? '' : joined === 0 ? 'с сегодняшнего дня' : 'с ' + new Date(bio.joined + 'T00:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + ' (' + plural(joined, 'день', 'дня', 'дней') + ')');
    B.append(facts);
    const sec = (title, items) => {
      if (!items || !items.length) return;
      B.append(el('div', 'cvsec', title));
      const ul = el('ul', 'cvlist');
      for (const x of items) ul.append(el('li', '', x));
      B.append(ul);
    };
    sec('Образование', bio.education);
    sec('Опыт работы', bio.career);
    if (bio.hobbies) B.append(el('div', 'cvsec', 'Увлечения'), el('p', 'cvp', bio.hobbies));
    if (bio.character) {
      B.append(el('div', 'cvsec', 'Характер'), el('p', 'cvp', bio.character));
      if (bio.speech) B.append(el('p', 'cvp', 'Речь: ' + bio.speech));
      if (bio.stress) B.append(el('p', 'cvp', 'В авральной ситуации: ' + bio.stress));
      if (bio.likes) B.append(el('p', 'cvp', 'Ценит: ' + bio.likes));
      if (bio.annoys) B.append(el('p', 'cvp', 'Раздражает: ' + bio.annoys));
    }
    sec('Связи в офисе', bio.ties);
    if (bio.fact) B.append(el('div', 'cvsec', 'Интересный факт'), el('p', 'cvp', bio.fact));
    if (bio.motto) B.append(el('blockquote', 'cvquote', '«' + bio.motto.replace(/^«|»$/g, '') + '»'));
    if (!refresh) cvP.open();
  }

  const agendaP = makePanel('agendapanel', '📋 Повестка');
  let agendaT = null;
  let meetHist = null, meetHistAt = 0;
  const openHist = new Set(); // раскрытые собрания (по времени начала) — не сворачиваем при обновлении
  function loadHist() {
    if (Date.now() - meetHistAt < 20000) return;
    meetHistAt = Date.now();
    fetch('meetings?days=7').then((r) => r.json()).then((j) => ((meetHist = Array.isArray(j) ? j : []), agendaP.el.classList.contains('on') && renderAgenda())).catch(() => {});
  }
  function openAgenda() {
    if (agendaP.el.classList.contains('on')) return agendaP.close();
    loadHist();
    renderAgenda();
    agendaP.open();
    clearInterval(agendaT);
    agendaT = setInterval(() => (agendaP.el.classList.contains('on') ? renderAgenda() : clearInterval(agendaT)), 5000);
  }
  function renderAgenda() {
    const b = agendaP.body;
    b.textContent = '';
    const isStand = now() < standupUntil;
    const inMeet = agents.filter((a) => inMeeting(a));
    const nm = (a) => nick(a) || a.name;
    const byName = (n) => agents.find((x) => x.name === n || nick(x) === n || x.id === n || (x.sock && n.includes(x.sock)));
    if (isStand) {
      b.append(mk('div', 'agbig', '☕ Планёрка'), mk('div', 'hint', 'Все в переговорке: кто что сделал и что дальше.'));
      const go = mk('button', 'send', 'Открыть планёрку');
      go.addEventListener('click', () => (agendaP.close(), renderStandup(), standP.open()));
      b.append(go);
      return renderHist(b);
    }
    if (!inMeet.length) {
      b.append(mk('div', 'agbig', 'Переговорка свободна'));
      const qd = quoteOfDay();
      b.append(mk('div', 'hint', qd ? '💬 «' + qd.text + '» — ' + qd.who : 'Сюда приходят агенты, когда пишут друг другу.'));
      return renderHist(b);
    }
    const topic = inMeet.map((a) => a.meet && a.meet.note).find(Boolean);
    b.append(mk('div', 'agkind', 'ВСТРЕЧА'), mk('div', 'agbig', topic || 'обсуждают задачу'));
    const ppl = mk('div', 'agppl');
    for (const a of inMeet) {
      const chip = mk('button', 'agchip', nm(a) + (a.group ? ' · ' + a.group : ''));
      chip.title = 'Открыть чат';
      chip.addEventListener('click', () => (agendaP.close(), select(a.id)));
      ppl.append(chip);
    }
    b.append(ppl);
    // переписка участников за последние минуты: кто → кому, тема, начало текста
    const msgs = [];
    for (const a of inMeet) for (const m of a.msgs || []) msgs.push({ ...m, from: a, to: byName(m.to), toRaw: m.to });
    msgs.sort((x, y) => y.at - x.at);
    if (msgs.length) b.append(mk('div', 'agsub', 'О чём переписываются'));
    for (const m of msgs.slice(0, 8)) {
      const row = mk('div', 'agmsg');
      const head = mk('div', 'agmh');
      head.append(mk('b', '', nm(m.from)), mk('span', '', ' → ' + (m.to ? nm(m.to) : m.toRaw.replace(/^uds:.*$/, 'коллеге'))), mk('span', 'agt', ' · ' + new Date(m.at).toTimeString().slice(0, 5)));
      row.append(head);
      if (m.note) row.append(mk('div', 'agnote', m.note));
      if (m.text) row.append(mk('div', 'agtext', m.text.length > 400 ? m.text.slice(0, 400) + '…' : m.text));
      b.append(row);
    }
    if (!msgs.length) b.append(mk('div', 'hint', 'Тему агенты указали в сообщении; сама переписка уже за пределами последних минут.'));
    renderHist(b);
  }
  // история собраний за неделю: свежие сверху, по нажатию — вся переписка
  function renderHist(b) {
    loadHist();
    b.append(mk('div', 'agsub aghist', 'История собраний · 7 дней'));
    if (!meetHist) return b.append(mk('div', 'hint', 'Загружаю…'));
    if (!meetHist.length) return b.append(mk('div', 'hint', 'Собраний пока не было.'));
    const dd = (t) => {
      const d = new Date(t), td = new Date(now());
      const same = d.toDateString() === td.toDateString();
      return (same ? 'сегодня' : d.toDateString() === new Date(now() - 864e5).toDateString() ? 'вчера' : d.getDate() + ' ' + MON[d.getMonth()]) + ' ' + d.toTimeString().slice(0, 5);
    };
    for (const m of meetHist.slice(0, 40)) {
      const det = mk('details', 'aghrow');
      if (openHist.has(m.start)) det.open = true;
      det.addEventListener('toggle', () => (det.open ? openHist.add(m.start) : openHist.delete(m.start)));
      const sum = mk('summary', '');
      sum.append(mk('span', 'agt', dd(m.start)), mk('b', '', ' ' + m.people.map((p) => p.name).join(', ')), mk('span', 'agcnt', ' · ' + m.count + ' сообщ.'));
      if (m.topic) sum.append(mk('div', 'agnote', m.topic));
      det.append(sum);
      for (const x of m.msgs) {
        const row = mk('div', 'agmsg');
        const head = mk('div', 'agmh');
        head.append(mk('b', '', x.from), mk('span', '', ' → ' + x.to), mk('span', 'agt', ' · ' + new Date(x.at).toTimeString().slice(0, 5)));
        row.append(head);
        if (x.note) row.append(mk('div', 'agnote', x.note));
        if (x.text) row.append(mk('div', 'agtext', x.text));
        det.append(row);
      }
      b.append(det);
    }
  }
  const groupP = makePanel('grouppanel', 'Поручение');
  // ✎ переименовать отдел: люди, схема офиса, скиллы и CLAUDE.md отдела, очередь — на новое название; папка та же
  function renameDeptBtn(name) {
    const box = mk('span', 'renamedept');
    const btn = mk('button', 'wakedept', '✎ Переименовать');
    btn.title = 'Новое название отдела — у всех его сотрудников, на вывеске, в настройках отдела и в очереди';
    btn.addEventListener('click', () => {
      if (box.querySelector('input')) return box.querySelector('input').focus();
      const row = mk('div', 'hrconf newdeptrow');
      const inp = mk('input');
      inp.value = name;
      inp.maxLength = 30;
      const ok = mk('button', 'send', 'Сохранить');
      const msg = mk('div', 'qerr');
      const go = () => {
        const to = inp.value.replace(/\s+/g, ' ').trim();
        if (!to || to === name) return inp.focus();
        if (agents.some((a) => (a.group || '').toLowerCase() === to.toLowerCase()) || ((office.layout && office.layout.depts) || []).some((d) => d.name !== name && d.name.toLowerCase() === to.toLowerCase())) return (msg.textContent = 'такой отдел уже есть');
        const d = ((office.layout && office.layout.depts) || []).find((x) => x.name === name);
        ok.disabled = true;
        msg.textContent = 'Переименовываю…';
        hrAct({ op: 'renameDept', from: name, to, ids: d ? d.seats.map((x) => x.id) : [] }, (r) => {
          ok.disabled = false;
          if (!r || r.ok === false) return (msg.textContent = (r && r.error) || 'не вышло');
          // сразу у себя: агенты и вывеска с новым названием (иначе схема до обновления списка создала бы старый отдел заново)
          for (const a of agents) if (a.group === name) a.group = to;
          const lt = JSON.parse(JSON.stringify(office.layout || { depts: [] }));
          for (const x of lt.depts) if (x.name === name) x.name = to;
          saveLayout(lt);
          layout();
          last = 0;
          openGroup(to);
        });
      };
      ok.addEventListener('click', go);
      inp.addEventListener('keydown', (ev) => ev.key === 'Enter' && !ev.isComposing && (ev.preventDefault(), go()));
      row.append(inp, ok, msg);
      box.append(row);
      inp.focus();
      inp.select();
    });
    box.prepend(btn);
    return box;
  }
  function openGroup(name) {
    const list = agents.filter((a) => !a.asleep && !a.id.startsWith('tab:') && (!name || (a.group || 'Без отдела') === name));
    groupP.title(name ? 'Поручение отделу «' + name + '»' : 'Поручение всем');
    const b = groupP.body;
    b.textContent = '';
    // отдел: позвать на работу тех, кого выключили за час простоя (как «⏰ Всех на работу», только этот отдел)
    if (name) {
      const wk = mk('button', 'wakedept', '⏰ Позвать отдел на работу');
      wk.title = 'Вернуть агентов этого отдела, которых выключили за час простоя: разговоры те же, ждут задач';
      const wst = mk('div', 'hint', '');
      wk.addEventListener('click', () => {
        wk.disabled = true;
        wst.textContent = 'Зову…';
        hrAct({ op: 'wakeAll', dept: name }, (r) => {
          wk.disabled = false;
          const w = (r && r.woke) || [], f = (r && r.failed) || [];
          wst.textContent = w.length ? 'Вернулись: ' + w.join(', ') + (f.length ? '. Не вышло: ' + f.map((x) => x.name).join(', ') : '') : f.length ? 'Не вышло: ' + (r.error || '') : 'Все в отделе и так на месте';
          // вернувшиеся появятся в списке через несколько секунд — перерисовать окно отдела, если оно ещё открыто
          if (w.length)
            setTimeout(() => {
              if (!groupP.el.classList.contains('on')) return;
              const was = (groupP.body.querySelector('textarea') || {}).value || '';
              openGroup(name);
              const t = groupP.body.querySelector('textarea');
              if (t && was) t.value = was; // набранный текст не теряем
            }, 8000);
        });
      });
      b.append(wk, wst);
      if (name !== 'Без отдела') b.append(renameDeptBtn(name));
    }
    if (!list.length) return b.append(mk('div', 'hint', 'Здесь сейчас нет запущенных агентов.')), groupP.open();
    const rows = list.map((a) => {
      const row = mk('label', 'grow');
      const cb = mk('input');
      cb.type = 'checkbox';
      cb.checked = true;
      const st = mk('span', 'gst', '');
      row.append(cb, mk('span', 'gname', nick(a) ? nick(a) + ' · ' + a.name : a.name), st);
      b.append(row);
      return { a, cb, st };
    });
    const ta = mk('textarea');
    ta.rows = 4;
    ta.placeholder = 'Что поручить? Получит каждый отмеченный. @ — упомянуть коллегу';
    attachMentions(ta);
    const go = mk('button', 'send', 'Поручить ' + list.length);
    const upd = () => (go.textContent = 'Поручить ' + rows.filter((r) => r.cb.checked).length);
    rows.forEach((r) => r.cb.addEventListener('change', upd));
    b.append(ta, go, mk('div', 'hint', 'Директор разнесёт по очереди — каждому лично, по ходу его работы.'));
    go.addEventListener('click', async () => {
      const text = ta.value.trim();
      const targets = rows.filter((r) => r.cb.checked);
      if (!text || !targets.length) return;
      go.disabled = true;
      for (const r of targets) {
        r.st.textContent = 'несу…';
        const reqId = Date.now() * 100 + (++relaySeq % 100);
        relays.set(r.a.id, { phase: 'go', reqId, at: performance.now() });
        const log = sentLog.get(r.a.id) || [];
        log.push({ reqId, text, at: Date.now(), phase: 'go' });
        sentLog.set(r.a.id, log.slice(-10));
        saveSent();
        const res = await new Promise((resolve) => {
          relayWaiters.set(reqId, resolve);
          vscode.postMessage({ type: 'relay', reqId, id: r.a.id, text: withMentions(text) });
        });
        r.st.textContent = res.ok ? '✓' : '✗ ' + (res.error || '');
        r.st.className = 'gst ' + (res.ok ? 'ok' : 'bad');
      }
      go.disabled = false;
    });
    groupP.open();
    if (!document.body.classList.contains('mchat')) ta.focus();
  }

  // --- соискатели для найма ---
  const CAND_NAMES = ['Помощник', 'Эксперт', 'Аналитик', 'Редактор'];
  const CAND_TRAITS = [
    'обожает рефакторинг', 'пишет тесты раньше кода', 'пьёт шесть чашек кофе в день', 'знает все горячие клавиши', 'не боится дедлайнов',
    'коммитит с эмодзи', 'читает документацию до конца', 'держит на столе кактус', 'ни разу не ронял прод', 'разговаривает с котом Пикселем',
    'приходит раньше всех', 'рисует схемы на салфетках', 'знает, где лежат все печеньки', 'отвечает быстрее, чем ты допишешь', 'любит, когда всё по полочкам',
    'шутит в коммитах', 'спокоен как удав на планёрках', 'находит баги по запаху',
  ];
  const pick1 = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const nOf = (k) => Math.floor(Math.random() * SHAPES[k].length);
  function makeCandidate(intern) {
    const look = {
      skin: Math.random() < 0.9 ? pick1(COLORS.skin.slice(0, 6).concat(COLORS.skin.slice(8, 14))) : pick1(COLORS.skin),
      hair: pick1(COLORS.hair), style: nOf('style'), face: nOf('face'), eyes: Math.random() < 0.6 ? pick1([0, 1, 3]) : nOf('eyes'),
      eyeColor: pick1(COLORS.eyeColor), brows: nOf('brows'), mouth: Math.random() < 0.6 ? pick1([0, 1, 2]) : nOf('mouth'), cheeks: Math.random() < 0.5 ? 0 : nOf('cheeks'),
      acc: Math.random() < 0.4 ? 0 : nOf('acc'), top: nOf('top'), bottom: nOf('bottom'), shirt: pick1(COLORS.shirt), pants: pick1(COLORS.pants), shoes: pick1(COLORS.shoes),
      dye: Math.random() < 0.25 ? 1 + Math.floor(Math.random() * 9) : 0, hair2: pick1(COLORS.hair2),
    };
    const years = intern ? 0 : 1 + Math.floor(Math.random() * 12);
    return {
      look,
      name: pick1(CAND_NAMES),
      exp: intern ? 'студент, ' + (1 + Math.floor(Math.random() * 4)) + ' курс' : 'опыт ' + years + ' ' + (years % 10 === 1 && years !== 11 ? 'год' : years % 10 >= 2 && years % 10 <= 4 && (years < 12 || years > 14) ? 'года' : 'лет'),
      trait: pick1(CAND_TRAITS),
    };
  }

  // --- найм ---
  const hireP = makePanel('hirepanel', 'Нанять сотрудника');
  let hireDepartments = [];
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'departments' || !Array.isArray(ev.data.data)) return;
    hireDepartments = ev.data.data.filter((d) => typeof d === 'string' && d.trim());
    const dl = document.getElementById('hire-depts');
    if (dl) {
      dl.textContent = '';
      for (const d of new Set([...hireDepartments, ...agents.map((a) => a.group), ...ownDepts()].filter(Boolean))) {
        const o = mk('option');
        o.value = d;
        dl.append(o);
      }
    }
  });
  function openHire(intern, presetDept) {
    vscode.postMessage({ type: 'departments' });
    const b = hireP.body;
    b.textContent = '';
    hireP.title(intern ? 'Взять стажёра на время' : 'Нанять сотрудника');
    const cwds = [...new Set(agents.map((a) => a.cwd).filter(Boolean))];
    const groups = [...new Set([...hireDepartments, ...agents.map((a) => a.group), ...ownDepts()].filter(Boolean))];
    const field = (label, el) => {
      const l = mk('label', 'hf');
      l.append(mk('span', '', label), el);
      b.append(l);
      return el;
    };
    const dl = (id, items) => {
      const d = mk('datalist');
      d.id = id;
      for (const v of items) {
        const o = mk('option');
        o.value = v;
        d.append(o);
      }
      b.append(d);
    };
    const name = field('Название (как вкладка)', mk('input'));
    name.placeholder = 'Например, тесты проекта';
    if (intern) name.value = 'Стажёр ' + (Object.values(people).filter((p) => p && p.intern).length + 1);
    let term = null;
    if (intern) {
      term = field('На сколько', mk('select'));
      for (const [v, t] of [['done', 'до конца задачи — уйдёт, когда закончит'], ['1h', 'на 1 час'], ['3h', 'на 3 часа'], ['day', 'до конца дня']]) {
        const o = mk('option', '', t);
        o.value = v;
        term.append(o);
      }
    }
    const nk = field('Имя сотрудника', mk('input'));
    nk.placeholder = 'необязательно, например Агент';
    const folder = field('Папка проекта', mk('input'));
    folder.placeholder = '~/путь/к/проекту';
    folder.value = cwds[0] || '';
    folder.setAttribute('list', 'hire-cwds');
    dl('hire-cwds', cwds);
    const dept = field('Отдел', mk('input'));
    dept.placeholder = 'необязательно';
    if (presetDept) dept.value = presetDept;
    dept.setAttribute('list', 'hire-depts');
    dl('hire-depts', groups);
    const model = field('Модель', mk('select'));
    for (const [v, t] of [['default', 'как обычно'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku — быстрый и дешёвый']]) {
      const o = mk('option', '', t);
      o.value = v;
      model.append(o);
    }
    if (intern) model.value = 'sonnet';
    const role = field('Профессия', mk('select'));
    {
      const o = mk('option', '', 'не задавать');
      o.value = '';
      role.append(o);
      PROFESSIONS.forEach((p, i) => {
        const op = mk('option', '', p.icon + ' ' + p.name);
        op.value = i;
        role.append(op);
      });
    }
    // кандидаты: три случайных соискателя — выбираешь, кого нанять (внешность и имя переходят сотруднику)
    const candWrap = mk('div', 'hf');
    candWrap.append(mk('span', '', 'Кандидаты — выбери, кого нанять'));
    const candBox = mk('div', 'cands');
    const moreC = mk('button', 'mini', '🎲 Другие кандидаты');
    candWrap.append(candBox, moreC);
    b.append(candWrap);
    let cands = [], pick = 0;
    const profLook = () => (role.value !== '' ? PROFESSIONS[+role.value].look : null);
    function renderCands() {
      candBox.textContent = '';
      cands.forEach((c, i) => {
        const el = mk('div', 'cand' + (i === pick ? ' on' : ''));
        const cv2 = document.createElement('canvas');
        cv2.width = 40 * 2;
        cv2.height = 64 * 2;
        const look = { ...c.look, ...(profLook() || {}), noBlink: true, phase: 0.5 };
        sprite(cv2, 4, () => drawChar(10, 31, look, 'stand', 0));
        el.append(cv2, mk('b', '', c.name), mk('span', '', c.exp), mk('span', 'tr', c.trait));
        el.addEventListener('click', () => {
          pick = i;
          nk.placeholder = c.name + ' — или своё имя';
          renderCands();
        });
        candBox.append(el);
      });
      nk.placeholder = (cands[pick] ? cands[pick].name : 'Агент') + ' — или своё имя';
    }
    const genCands = () => {
      cands = [0, 1, 2].map(() => makeCandidate(intern));
      pick = 0;
      renderCands();
    };
    moreC.addEventListener('click', (ev) => (ev.preventDefault(), genCands()));
    role.addEventListener('change', renderCands);
    genCands();
    const mode = field('Права', mk('select'));
    for (const [v, t] of [['ask', 'спрашивать разрешения'], ['auto', 'авто-режим — сам решает, что можно']]) {
      const o = mk('option', '', t);
      o.value = v;
      mode.append(o);
    }
    const task = field('Первая задача', mk('textarea'));
    task.rows = 4;
    task.placeholder = 'Чем он займётся — например: «Разберись в проекте и напиши, какие тесты падают»';
    const outs = mk('select');
    for (const [v, t] of [['', 'Claude (обычный сотрудник)'], ['codex', 'Аутсорсер на Codex: своя папка, без сети, без деплоя и push'], ['kimi', 'Аутсорсер на Kimi: только чтение; данные уходят в Moonshot (Китай)']]) {
      const o = mk('option', '', t);
      o.value = v;
      outs.append(o);
    }
    const outsL = field('На чём работает', outs);
    outsL.parentNode.title = 'Аутсорсеры включаются флагами в ~/.agent-office/outsourcers.json (enabled — Codex, kimiEnabled — Kimi). Папка создаётся сама: ~/.agent-office/outsource/<имя>. Модель, режим и папка выше не используются.';
    const go = mk('button', 'send', 'Нанять');
    const res = mk('div', 'result');
    b.append(go, res, mk('div', 'hint', 'Агент запустится в фоне (claude --bg) и появится в офисе. Задачи ему поручаются как всем; ответить на его вопросы вручную — claude attach в терминале.'));
    go.addEventListener('click', () => {
      go.disabled = true;
      res.className = 'result wait';
      res.textContent = 'Нанимаю…';
      const prof = role.value !== '' ? PROFESSIONS[+role.value] : null;
      const cand = cands[pick];
      const look = { ...(cand ? cand.look : {}), ...(prof ? { ...prof.look, role: +role.value } : {}) };
      vscode.postMessage({ type: 'hire', data: { name: name.value, nick: nk.value.trim() || (cand ? cand.name : ''), folder: folder.value, dept: dept.value.trim(), model: model.value, mode: mode.value, task: task.value, runtime: outs.value || undefined, look, intern: term ? term.value : undefined } });
    });
    hireP.onResult = (m) => {
      go.disabled = false;
      res.className = 'result ' + (m.ok ? 'ok' : 'bad');
      res.textContent = m.ok ? (intern ? 'Стажёр вышел на работу! ' : 'Нанят! ') + 'Через пару секунд появится в офисе (id ' + (m.jobId || m.id) + ').' : 'Не получилось: ' + (m.error || 'ошибка');
    };
    hireP.open();
    name.focus();
  }
  window.addEventListener('message', (ev) => ev.data && ev.data.type === 'hired' && hireP.onResult && hireP.onResult(ev.data));

  // --- газета ---
  const paperP = makePanel('paperpanel', 'Офисная газета');
  let paperBusy = false;
  function renderPaper(error) {
    const b = paperP.body;
    b.textContent = '';
    if (paper && paper.headline) {
      b.append(mk('div', 'ptitle', paper.headline));
      b.append(mk('div', 'hint', 'Выпуск от ' + new Date(paper.at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })));
      if (paper.star && paper.star.agent) {
        const st = mk('div', 'pstar');
        st.append(mk('b', '', '🏆 Сотрудник дня: ' + paper.star.agent), mk('div', '', paper.star.why || ''));
        b.append(st);
      }
      for (const it of paper.items || []) {
        const row = mk('div', 'pitem');
        row.append(mk('b', '', it.agent), mk('span', '', it.line));
        b.append(row);
      }
    } else b.append(mk('div', 'hint', 'Сегодняшнего выпуска ещё нет.'));
    if (error) b.append(mk('div', 'result bad', error));
    const go = mk('button', 'send', paperBusy ? 'Директор пишет газету…' : paper ? 'Собрать свежий выпуск' : 'Собрать выпуск');
    go.disabled = paperBusy;
    go.addEventListener('click', () => {
      paperBusy = true;
      renderPaper();
      vscode.postMessage({ type: 'newspaper', make: true });
    });
    b.append(go, mk('div', 'hint', 'Директор (Haiku) читает сегодняшние запросы и ответы агентов и пишет по строке о каждом. Заголовок висит на доске в переговорке.'));
  }
  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'newspaper' && (ev.data.headline || ev.data.error)) paperBusy = false, renderPaper(ev.data.error);
  });
  vscode.postMessage({ type: 'newspaper' });

  // --- бумаги на столе: что правил агент ---
  const filesP = makePanel('filespanel', 'Что правил');
  function openFiles(id) {
    const a = agents.find((x) => x.id === id);
    filesP.title('Что правил сегодня: ' + (a ? nick(a) || a.name : ''));
    filesP.body.textContent = '';
    filesP.body.append(mk('div', 'hint', 'Загружаю…'));
    filesP.id = id;
    filesP.open();
    vscode.postMessage({ type: 'files', id });
  }
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'files' || m.id !== filesP.id) return;
    const b = filesP.body;
    b.textContent = '';
    const list = m.data || [];
    if (!list.length) return b.append(mk('div', 'hint', 'Сегодня файлов не правил.'));
    // пути — относительно папки агента
    const fa = agents.find((x) => x.id === m.id);
    const base = fa && fa.cwd ? fa.cwd.replace(/\/$/, '') + '/' : '';
    const common = base && list.every((f) => f.path.startsWith(base)) ? base : '';
    if (common) b.append(mk('div', 'hint', 'в ' + common));
    for (const f of list) {
      const row = mk('a', 'frow');
      row.href = 'vscode://file' + encodeURI(f.path);
      row.title = 'Открыть в VS Code: ' + f.path;
      row.append(mk('span', 'fp', f.path.slice(common.length) || f.path), mk('span', 'fc', f.count + ' правк.'));
      b.append(row);
    }
  });

  // --- телефон ---
  const phoneP = makePanel('phonepanel', 'Офис на телефоне');
  function openPhone() {
    phoneP.body.textContent = '';
    phoneP.body.append(mk('div', 'hint', 'Проверяю…'));
    phoneP.open();
    vscode.postMessage({ type: 'lan' });
  }
  // пароль для входа извне (Tailscale Funnel): задаётся только с самого Mac, хранится хэшем
  function remoteBlock(b) {
    b.append(mk('div', 'lbl', 'Вход не из дома (по паролю)'));
    const pw = mk('input');
    pw.type = 'password';
    pw.placeholder = 'Новый пароль, от 8 символов';
    pw.autocomplete = 'new-password';
    const go = mk('button', 'send', 'Сохранить пароль');
    const st = mk('div', 'hint', 'С телефона из любой сети офис откроется по адресу Tailscale и попросит этот пароль; браузер запомнит вход на 30 дней. Новый пароль выкидывает все старые входы.');
    go.addEventListener('click', async () => {
      go.disabled = true;
      try {
        const r = await fetch('setpass', { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ pw: pw.value }) }).then((x) => x.json());
        st.textContent = r.ok ? '✓ Пароль сохранён. Старые входы сброшены.' : '✗ ' + (r.error || 'не получилось');
        if (r.ok) pw.value = '';
      } catch {
        st.textContent = '✗ Пароль задаётся только на самом Mac (в браузере на этом компьютере).';
      }
      go.disabled = false;
    });
    b.append(pw, go, st);
  }
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'lan') return;
    const b = phoneP.body;
    b.textContent = '';
    setTimeout(() => remoteBlock(b), 0);
    const url = ev.data.data && ev.data.data.url;
    if (url) {
      b.append(mk('div', '', 'Открой на телефоне в той же Wi-Fi сети:'));
      const l = mk('input', 'lanurl');
      l.value = url;
      l.readOnly = true;
      l.addEventListener('focus', () => l.select());
      b.append(l, mk('div', 'hint', 'В ссылке секретный ключ — не отправляй её никому. Без ключа офис с другого устройства не откроется.'));
    } else {
      b.append(mk('div', '', 'Сейчас офис открыт только на этом компьютере.'));
      b.append(mk('div', 'hint', 'Чтобы открыть с телефона, перезапусти офис с доступом из домашней сети:'));
      const c = mk('input', 'lanurl');
      c.value = 'node /path/to/agent-office/preview.js --lan';
      c.readOnly = true;
      c.addEventListener('focus', () => c.select());
      b.append(c, mk('div', 'hint', 'После этого здесь появится ссылка с ключом. Уведомления «ждёт тебя» будут приходить и на телефон, пока офис открыт в его браузере.'));
    }
  });

  // --- перемотка дня ---
  const tl = mk('div');
  tl.id = 'timeline';
  const tlLabel = mk('b', '', '');
  const tlRange = mk('input');
  tlRange.type = 'range';
  const tlNow = mk('button', '', 'Сейчас');
  const tlClose = mk('button', 'x', '×');
  tl.append(mk('span', '', '⏪'), tlLabel, tlRange, tlNow, tlClose);
  document.body.append(tl);
  function renderTimeline() {
    if (!history) return;
    const max = Math.floor((Date.now() - history.dayStart) / 60000);
    tlRange.min = 0;
    tlRange.max = max;
    if (!replayT) tlRange.value = max;
    const t = replayT || Date.now();
    tlLabel.textContent = replayT ? 'Офис в ' + new Date(t).toTimeString().slice(0, 5) : 'Сейчас ' + new Date(t).toTimeString().slice(0, 5);
    tl.classList.toggle('past', !!replayT);
  }
  function setReplay(v) {
    const max = +tlRange.max;
    replayT = v >= max - 1 ? null : history.dayStart + v * 60000;
    renderTimeline();
    snap = true;
    setAgents(rawList, rawNow);
  }
  tlRange.addEventListener('input', () => setReplay(+tlRange.value));
  tlNow.addEventListener('click', () => setReplay(+tlRange.max));
  tlClose.addEventListener('click', () => {
    tl.classList.remove('on');
    if (replayT) setReplay(+tlRange.max);
  });
  function openTimeline() {
    tl.classList.add('on');
    vscode.postMessage({ type: 'history' });
  }
  setInterval(() => tl.classList.contains('on') && vscode.postMessage({ type: 'history' }), 60000);

  // --- уведомления ---
  function notifyWaiting(a) {
    SFX.wait();
    if (!notifyOn || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      const n = new Notification((nick(a) || a.name) + ' ждёт тебя', { body: a.waitingFor ? 'Ждёт: ' + a.waitingFor : 'Нужен твой ответ', tag: 'agent-' + a.id });
      n.onclick = () => (window.focus(), select(a.id));
    } catch {}
  }

  // --- очередь задач с автораздачей ---
  let queueData = { items: [], paused: false };
  const queueP = makePanel('queuepanel', 'Очередь задач');
  const QSTATE = { wait: ['ждёт', 'w'], sending: ['Директор несёт', 's'], sent: ['отдана', 'ok'], fail: ['не доставлена', 'bad'] };
  function deptNames() {
    const set = new Set();
    for (const g of (lay && lay.depts) || []) if (g.name) set.add(g.name);
    for (const a of agents) if (a.group) set.add(a.group);
    return [...set];
  }
  function renderQueue(err) {
    const b = queueP.body;
    const keepText = b.querySelector('textarea') ? b.querySelector('textarea').value : '';
    const keepTo = b.querySelector('select') ? b.querySelector('select').value : '';
    b.textContent = '';
    b.append(mk('div', 'qhint', 'Задача уйдёт первому освободившемуся агенту выбранного отдела — чужой отдел её не возьмёт. Относит Директор.'));
    const ta = mk('textarea');
    ta.rows = 3;
    ta.placeholder = 'Что сделать… @ — упомянуть коллегу';
    ta.value = keepText;
    attachMentions(ta);
    const sel = mk('select');
    const opt = (v, t) => Object.assign(document.createElement('option'), { value: v, textContent: t });
    const gd = Object.assign(document.createElement('optgroup'), { label: 'Отдел' });
    for (const n of deptNames()) gd.append(opt('d:' + n, n));
    const ga = Object.assign(document.createElement('optgroup'), { label: 'Конкретный агент' });
    for (const a of agents.filter((x) => !x.id.startsWith('tab:') && x.pid)) ga.append(opt('a:' + a.id, (nick(a) || a.name) + (a.group ? ' · ' + a.group : '')));
    sel.append(gd, ga, opt('any', 'Любой свободный'));
    if (keepTo) sel.value = keepTo;
    const add = mk('button', 'send', 'В очередь');
    add.addEventListener('click', () => {
      const text = ta.value.trim();
      if (!text) return ta.focus();
      const v = sel.value, m = { type: 'queue', op: 'add', text: withMentions(text) };
      if (v.startsWith('d:')) m.dept = v.slice(2);
      else if (v.startsWith('a:')) {
        m.agent = v.slice(2);
        const a = agents.find((x) => x.id === m.agent);
        m.agentName = a ? nick(a) || a.name : '';
      }
      ta.value = '';
      vscode.postMessage(m);
    });
    ta.addEventListener('keydown', (ev) => isSendKey(ev) && (ev.preventDefault(), add.click()));
    const row = mk('div', 'qrow');
    row.append(sel, add);
    b.append(ta, row);
    if (err) b.append(mk('div', 'qerr', err));
    const pause = mk('button', 'qpause' + (queueData.paused ? ' on' : ''), queueData.paused ? '▶ Раздача на паузе — включить' : '⏸ Поставить раздачу на паузу');
    pause.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'pause', paused: !queueData.paused }));
    b.append(pause);
    const items = queueData.items || [];
    if (!items.length) b.append(mk('div', 'empty', 'Очередь пуста.'));
    for (const it of [...items].reverse()) {
      const el = mk('div', 'qitem ' + (QSTATE[it.state] || ['', ''])[1]);
      const top = mk('div', 'qtop');
      const where = it.agent ? '→ ' + (it.agentName || 'агент') : it.dept ? '→ отдел «' + it.dept + '»' : '→ любой';
      const st = QSTATE[it.state] ? QSTATE[it.state][0] : it.state;
      top.append(mk('b', '', where), mk('span', 'qst', st + (it.toName ? ' · ' + it.toName : '') + (it.sentAt ? ' · ' + new Date(it.sentAt).toTimeString().slice(0, 5) : '')));
      el.append(top, mk('div', 'qtext', it.text));
      if (it.error) el.append(mk('div', 'qerr', it.error));
      const acts = mk('div', 'qacts');
      if (it.state === 'wait') {
        const up = mk('button', '', '↑ выше');
        up.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'up', id: it.id }));
        acts.append(up);
      }
      if (it.state === 'fail') {
        const re = mk('button', '', '↻ ещё раз');
        re.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'retry', id: it.id }));
        acts.append(re);
      }
      if (it.state !== 'sending') {
        const rm = mk('button', '', it.state === 'wait' ? '✕ убрать' : '✕');
        rm.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'remove', id: it.id }));
        acts.append(rm);
      }
      el.append(acts);
      b.append(el);
    }
    if (items.some((i) => i.state === 'sent' || i.state === 'fail')) {
      const cl = mk('button', 'qclear', 'Убрать отданные');
      cl.addEventListener('click', () => vscode.postMessage({ type: 'queue', op: 'clear' }));
      b.append(cl);
    }
  }
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.type !== 'queue') return;
    if (ev.data.data) queueData = ev.data.data;
    paintTools();
    if (queueP.el.classList.contains('on') && !queueP.el.contains(document.activeElement)) renderQueue(ev.data.error);
  });
  setInterval(() => document.visibilityState !== 'hidden' && vscode.postMessage({ type: 'queue' }), 4000);
  vscode.postMessage({ type: 'queue' });
  function openQueue() {
    if (queueP.el.classList.contains('on')) return queueP.close();
    renderQueue();
    queueP.open();
    if (!document.body.classList.contains('mchat')) setTimeout(() => queueP.body.querySelector('textarea') && queueP.body.querySelector('textarea').focus(), 50);
  }

  // --- планёрка: все в переговорке, на доске — кто что сделал ---
  const standP = makePanel('standpanel', 'Планёрка');
  const STAND_MS = 150 * 1000;
  function firstSentence(t, n) {
    t = String(t || '').replace(/\s+/g, ' ').replace(/\*\*/g, '').trim();
    const m = t.match(/^(.{20,}?[.!?])\s/);
    return clip2(m ? m[1] : t, n);
  }
  const clip2 = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
  function renderStandup() {
    const b = standP.body;
    b.textContent = '';
    const setRow = mk('div', 'srow');
    const time = mk('input');
    time.type = 'time';
    time.value = lsGet('agentOffice.standupTime') || '10:00';
    const on = mk('label', 'son');
    const cb = mk('input');
    cb.type = 'checkbox';
    cb.checked = lsGet('agentOffice.standupOn') === '1';
    on.append(cb, document.createTextNode(' каждый день в'));
    const save = () => (lsSet('agentOffice.standupOn', cb.checked ? '1' : '0'), lsSet('agentOffice.standupTime', time.value || '10:00'));
    cb.addEventListener('change', save);
    time.addEventListener('change', save);
    const go = mk('button', 'send', '☕ Собрать сейчас');
    go.addEventListener('click', () => startStandup());
    setRow.append(on, time, go);
    b.append(setRow);
    const list = agents.filter((a) => !a.id.startsWith('tab:') && a.pid);
    if (!list.length) return b.append(mk('div', 'empty', 'В офисе пока никого.'));
    const groups = new Map();
    for (const a of list) {
      const g = a.group || 'Без отдела';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(a);
    }
    for (const [g, arr] of groups) {
      b.append(mk('div', 'sdept', g));
      for (const a of arr) {
        const el = mk('div', 'sitem');
        const ev = (a.stats && a.stats.events) || [];
        const commits = ev.filter((e) => e.kind === 'commit' && e.ok).length, deploys = ev.filter((e) => e.kind === 'deploy' && e.ok).length;
        const fails = ev.filter((e) => e.ok === false).length;
        const head = mk('div', 'stop');
        const dot = { busy: '🟢', waiting: '🟠', idle: a.unread ? '📬' : '⚪' }[a.status] || '⚪';
        head.append(mk('b', '', dot + ' ' + (nick(a) || a.name)), mk('span', 'sm', [commits && commits + ' коммит.', deploys && deploys + ' выкат.', a.stats && a.stats.files && a.stats.files + ' файл.'].filter(Boolean).join(' · ')));
        el.append(head);
        const done = a.reply && a.reply.text ? firstSentence(a.reply.text, 220) : '';
        if (done) el.append(mk('div', 'sline', 'Сделано: ' + done));
        const nowLine =
          a.status === 'busy' ? 'Сейчас: ' + (a.prompt ? firstSentence(a.prompt.text || a.prompt, 140) : 'работает') + (a.tool ? ' (' + a.tool + ')' : '')
          : a.status === 'waiting' ? 'Ждёт тебя' + (a.waitingFor ? ': ' + a.waitingFor : '')
          : a.unread ? 'Закончил — ждёт, когда посмотришь результат' : 'Свободен';
        el.append(mk('div', 'sline', nowLine));
        const risks = [];
        const stuck = stuckOf(a);
        if (stuck) risks.push('застрял: ' + stuck);
        if (fails) risks.push('поломок сборки/выкатки: ' + fails);
        if (a.stats && a.stats.ctxMax && a.stats.ctx / a.stats.ctxMax >= 0.8) risks.push('память ' + Math.round((a.stats.ctx / a.stats.ctxMax) * 100) + '% — пора сжать');
        if (risks.length) el.append(mk('div', 'sline bad', '⚠ ' + risks.join(' · ')));
        el.addEventListener('click', () => (standP.close(), select(a.id)));
        b.append(el);
      }
    }
  }
  function startStandup() {
    standupUntil = now() + STAND_MS;
    lsSet('agentOffice.standupDay', new Date().toDateString());
    if (soundOn) SFX.paper();
    renderStandup();
    standP.open();
  }
  // каждый день в выбранное время (если офис открыт в течение получаса после него)
  setInterval(() => {
    if (lsGet('agentOffice.standupOn') !== '1' || lsGet('agentOffice.standupDay') === new Date().toDateString()) return;
    const [h, m] = (lsGet('agentOffice.standupTime') || '10:00').split(':').map(Number);
    const d = new Date(), at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
    if (d.getTime() >= at && d.getTime() - at < 30 * 60 * 1000) startStandup();
  }, 15000);
  setInterval(() => standP.el.classList.contains('on') && !standP.el.matches(':hover') && !standP.el.contains(document.activeElement) && renderStandup(), 5000);

  // --- отгрузка: журнал коммитов, пушей, выкаток и поломок за день ---
  const shipP = makePanel('shippanel', 'Отгрузка за сегодня');
  const KIND = { commit: '📦 коммит', push: '🚚 push', deploy: '🚀 выкатка', build: '🔧 сборка' };
  function openShip() {
    const b = shipP.body;
    b.textContent = '';
    const all = [];
    for (const a of agents) for (const e of (a.stats && a.stats.events) || []) all.push({ ...e, a });
    all.sort((x, y) => y.at - x.at);
    if (!all.length) b.append(mk('div', 'empty', 'Сегодня ещё ничего не отгружали.'));
    for (const e of all.slice(0, 60)) {
      const el = mk('div', 'shitem ' + (e.ok === null ? 'w' : e.ok ? 'ok' : 'bad'));
      el.append(
        mk('span', 'sht', new Date(e.at).toTimeString().slice(0, 5)),
        mk('span', 'shk', KIND[e.kind] || e.kind),
        mk('span', 'shl', e.label + (e.ok === null ? ' — идёт…' : e.ok === false ? ' — ✗ ' + (e.err || 'ошибка') : '')),
        mk('span', 'shw', nick(e.a) || e.a.name)
      );
      el.addEventListener('click', () => (shipP.close(), select(e.a.id)));
      b.append(el);
    }
    shipP.open();
  }
  const zenP = makePanel('zenpanel', 'Комната медитации');
  function openZenInfo() {
    const b = zenP.body;
    b.textContent = '';
    b.append(mk('div', 'qhint', 'Сюда агенты уходят сжимать память (/compact). Нажми «🧘 Сжать память» в карточке агента — откроется его вкладка с набранной командой, останется нажать Enter. Сам агент сжимает память и автоматически, когда она кончается, — тогда он тоже ненадолго заходит сюда.'));
    const tired = agents.filter((a) => a.stats && a.stats.ctxMax && a.stats.ctx / a.stats.ctxMax >= 0.6).sort((x, y) => y.stats.ctx / y.stats.ctxMax - x.stats.ctx / x.stats.ctxMax);
    b.append(mk('div', 'sdept', tired.length ? 'Кому пора' : 'Все бодры — память у всех меньше 60%'));
    for (const a of tired) {
      const el = mk('div', 'sitem');
      el.append(mk('b', '', (nick(a) || a.name) + ' — память ' + Math.round((a.stats.ctx / a.stats.ctxMax) * 100) + '%'));
      el.addEventListener('click', () => (zenP.close(), select(a.id)));
      b.append(el);
    }
    zenP.open();
  }

  // --- отдел кадров ---
  function internLeft(it) {
    if (!it) return '';
    const t = now();
    if (it.untilDone) return 'уйдёт, когда закончит задачу';
    if (it.until) return it.until > t ? 'уйдёт в ' + new Date(it.until).toTimeString().slice(0, 5) + ' (через ' + dur(it.until - t) + ')' : 'срок вышел';
    return '';
  }
  let hrReq = 0;
  const hrWait = new Map();
  function hrAct(m, cb) {
    const reqId = ++hrReq;
    if (cb) hrWait.set(reqId, cb);
    vscode.postMessage({ type: 'hr', reqId, ...m });
  }
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'hr') return;
    if (m.people) {
      people = m.people;
      for (const a of agents) if (actors.has(a.id)) actors.get(a.id).look = lookOf(a);
    }
    const cb = hrWait.get(m.reqId);
    hrWait.delete(m.reqId);
    if (cb) cb(m);
    if (hrP.el.classList.contains('on')) renderHR(m.ok === false ? m.error : null);
  });
  const hrP = makePanel('hrpanel', 'Отдел кадров');
  let hrConfirm = null; // { kind: 'agent'|'dept', key }
  function renderHR(err) {
    const b = hrP.body;
    b.textContent = '';
    const top = mk('div', 'hrtop');
    const hireB = mk('button', 'send', '➕ Нанять сотрудника');
    hireB.addEventListener('click', () => openHire());
    const internB = mk('button', 'send intern', '🎓 Взять стажёра');
    internB.addEventListener('click', () => openHire(true));
    const newB = mk('button', 'send newdept', '＋ Новый отдел');
    newB.addEventListener('click', () => {
      if (b.querySelector('.newdeptrow')) return b.querySelector('.newdeptrow input').focus();
      const r = mk('div', 'hrconf newdeptrow');
      const inp = mk('input');
      inp.placeholder = 'Название отдела, например «Маркетинг»';
      inp.maxLength = 30;
      const ok = mk('button', 'send', 'Создать');
      const msg = mk('div', 'qerr');
      const go = () => {
        const e = createDept(inp.value);
        if (e) return (msg.textContent = e);
        if (soundOn) SFX.paper();
        renderHR();
      };
      ok.addEventListener('click', go);
      inp.addEventListener('keydown', (ev) => ev.key === 'Enter' && go());
      const row = mk('div', 'hracts');
      row.append(inp, ok);
      r.append(row, msg);
      top.after(r);
      setTimeout(() => inp.focus(), 30);
    });
    const hoB = mk('button', 'send handoffb', '📦 Передача дел');
    hoB.addEventListener('click', () => openHandoff());
    top.append(hireB, internB, newB, hoB);
    b.append(top);
    if (err) b.append(mk('div', 'qerr', err));
    const confirmRow = (text, onHide, onStop, hideLabel = 'Убрать из офиса', stopLabel = 'Уволить и выключить') => {
      const c = mk('div', 'hrconf');
      c.append(mk('div', '', text));
      const row = mk('div', 'hracts');
      const h = mk('button', '', hideLabel), st = mk('button', 'danger', stopLabel), no = mk('button', '', 'Отмена');
      h.addEventListener('click', onHide);
      st.addEventListener('click', onStop);
      no.addEventListener('click', () => ((hrConfirm = null), renderHR()));
      if (onHide) row.append(h);
      row.append(st, no);
      c.append(row);
      return c;
    };
    const list = agents.filter((a) => !a.id.startsWith('tab:') && a.pid);
    const groups = new Map();
    for (const a of list) {
      const g = a.group || 'Без отдела';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(a);
    }
    for (const d of ownDepts()) if (!groups.has(d)) groups.set(d, []);
    const depts = [...groups.keys()];
    for (const [g, arr] of groups) {
      const head = mk('div', 'hrdept');
      head.append(mk('b', '', g + ' · ' + arr.length));
      if (g !== 'Без отдела') {
        const rn = mk('button', 'mini', '✎');
        rn.title = 'Переименовать отдел';
        rn.addEventListener('click', () => {
          hrP.close();
          openGroup(g);
          const btn = [...groupP.body.querySelectorAll('.renamedept button')][0];
          if (btn) btn.click();
        });
        head.append(rn);
      }
      if (!arr.length) {
        // пустой отдел: нанять сюда или удалить
        const hb = mk('button', 'mini', '＋ Нанять сюда');
        hb.addEventListener('click', () => openHire(false, g));
        const del = mk('button', 'mini danger', 'Удалить отдел');
        del.addEventListener('click', () => {
          const e = deleteDept(g);
          renderHR(e);
        });
        head.append(hb, del);
        b.append(head, mk('div', 'empty', 'Пока никого — переведи сюда сотрудника («Перевести…») или найми нового.'));
        continue;
      }
      const fd = mk('button', 'mini danger', 'Уволить отдел');
      fd.addEventListener('click', () => ((hrConfirm = { kind: 'dept', key: g }), renderHR()));
      head.append(fd);
      b.append(head);
      if (hrConfirm && hrConfirm.kind === 'dept' && hrConfirm.key === g)
        b.append(confirmRow(
          'Уволить весь отдел «' + g + '» — ' + arr.length + ' агент(ов)? «Убрать» — пропадут из офиса, вкладки продолжат работать. «Уволить и выключить» — процессы остановятся. Вернуть можно здесь же.',
          () => ((hrConfirm = null), hrAct({ op: 'fireDept', dept: g, how: 'hide' })),
          () => ((hrConfirm = null), hrAct({ op: 'fireDept', dept: g, how: 'stop' })),
          'Убрать отдел из офиса', 'Уволить и выключить всех'
        ));
      for (const a of arr) {
        const it = people[a.id] && people[a.id].intern;
        const row = mk('div', 'hrrow');
        const who = mk('div', 'hrwho');
        const dot = { busy: '🟢', waiting: '🟠' }[a.status] || (a.unread ? '📬' : '⚪');
        who.append(mk('b', '', dot + ' ' + (nick(a) || a.name) + (it ? ' 🎓' : '')));
        const sub = [nick(a) && a.name, a.kind === 'bg' ? 'фоновый' : null, a.startedAt ? 'в офисе с ' + new Date(a.startedAt).toTimeString().slice(0, 5) : null, a.stats && a.stats.tokens ? fmtTok(a.stats.tokens) + ' ток.' : null, it ? internLeft(it) : null].filter(Boolean).join(' · ');
        who.append(mk('span', '', sub));
        who.addEventListener('click', () => (hrP.close(), select(a.id)));
        const acts = mk('div', 'hracts');
        const mv = mk('select', 'mini');
        mv.title = 'Перевести в другой отдел';
        mv.append(Object.assign(document.createElement('option'), { value: '', textContent: 'Перевести…' }));
        for (const d of depts) if (d !== g && d !== 'Без отдела') mv.append(Object.assign(document.createElement('option'), { value: d, textContent: '→ ' + d }));
        mv.append(Object.assign(document.createElement('option'), { value: '__new', textContent: '→ новый отдел…' }));
        mv.addEventListener('change', () => {
          if (mv.value === '__new') {
            row.after(newDeptRow(a));
            mv.value = '';
            return;
          }
          if (mv.value) hrAct({ op: 'move', id: a.id, dept: mv.value });
        });
        acts.append(mv);
        if (it) {
          const ext = mk('button', 'mini', '+1 час');
          ext.title = 'Продлить стажировку на час';
          ext.addEventListener('click', () => hrAct({ op: 'extend', id: a.id }));
          const hire = mk('button', 'mini', 'В штат');
          hire.title = 'Оставить насовсем — больше не уйдёт сам';
          hire.addEventListener('click', () => hrAct({ op: 'hireForever', id: a.id }));
          acts.append(ext, hire);
        }
        const fb = mk('button', 'mini danger', 'Уволить');
        fb.addEventListener('click', () => ((hrConfirm = { kind: 'agent', key: a.id }), renderHR()));
        acts.append(fb);
        row.append(who, acts);
        b.append(row);
        if (hrConfirm && hrConfirm.kind === 'agent' && hrConfirm.key === a.id)
          b.append(confirmRow(
            'Уволить «' + (nick(a) || a.name) + '»?',
            a.kind === 'bg' ? null : () => ((hrConfirm = null), hrAct({ op: 'fire', id: a.id, how: 'hide' })),
            () => ((hrConfirm = null), hrAct({ op: 'fire', id: a.id, how: 'stop' }))
          ));
      }
    }
    // уволенные и итоги стажёров
    const gone = Object.entries(people).filter(([, p]) => p && p.fired && !p.archived).sort((x, y) => y[1].fired - x[1].fired);
    if (gone.length) b.append(mk('div', 'hrdept', 'Уволенные · ' + gone.length));
    for (const [id, p] of gone) {
      const row = mk('div', 'hrrow gone');
      const who = mk('div', 'hrwho');
      who.append(mk('b', '', (p.name || p.title || id.slice(0, 8)) + (p.intern ? ' 🎓' : '')));
      who.append(mk('span', '', [p.firedDept, new Date(p.fired).toTimeString().slice(0, 5), p.firedHow === 'stop' ? 'выключен' : 'убран из офиса', p.firedWhy].filter(Boolean).join(' · ')));
      const acts = mk('div', 'hracts');
      const back = mk('button', 'mini', 'Вернуть');
      back.title = p.firedHow === 'stop' ? 'Вернуть в офис: появится, когда снова откроешь его вкладку' : 'Вернуть в офис';
      back.addEventListener('click', () => hrAct({ op: 'restore', id }));
      const arch = mk('button', 'mini', '✕');
      arch.title = 'Убрать из списка';
      arch.addEventListener('click', () => hrAct({ op: 'archive', id }));
      acts.append(back, arch);
      row.append(who, acts);
      b.append(row);
      if (p.result && p.result.text) {
        const det = mk('details', 'hrres');
        det.append(mk('summary', '', 'Итог работы'), mk('div', 'mb', p.result.text));
        b.append(det);
      }
    }
  }
  function newDeptRow(a) {
    const r = mk('div', 'hrconf');
    const inp = mk('input');
    inp.placeholder = 'Название нового отдела';
    const ok = mk('button', 'send', 'Перевести');
    ok.addEventListener('click', () => inp.value.trim() && hrAct({ op: 'move', id: a.id, dept: inp.value.trim() }));
    inp.addEventListener('keydown', (ev) => ev.key === 'Enter' && ok.click());
    r.append(inp, ok);
    setTimeout(() => inp.focus(), 30);
    return r;
  }
  function openHR() {
    if (hrP.el.classList.contains('on')) return hrP.close(); // повторное касание кнопки — закрыть
    hrConfirm = null;
    renderHR();
    hrP.open();
  }
  setInterval(() => hrP.el.classList.contains('on') && !hrP.el.matches(':hover') && !hrP.el.contains(document.activeElement) && !hrP.body.querySelector('.newdeptrow') && !hrConfirm && renderHR(), 5000);

  // --- разговоры на кухне ---
  const talksP = makePanel('talkspanel', 'Разговоры на кухне');
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || m.type !== 'talks') return;
    if (m.data) talksData = m.data;
    if (m.op === 'make' && m.made && soundOn) SFX.paper();
    if (talksP.el.classList.contains('on')) renderTalks();
  });
  setInterval(() => document.visibilityState !== 'hidden' && vscode.postMessage({ type: 'talks' }), 20000);
  vscode.postMessage({ type: 'talks' });
  function renderTalks() {
    const b = talksP.body;
    b.textContent = '';
    b.append(mk('div', 'qhint', office.talks === false
      ? 'Разговоры выключены — включить можно в «Оформлении».'
      : 'Когда у столика на кухне собираются двое и больше, сценарист (Haiku) пишет им короткий разговор по их настоящей работе за сегодня — не чаще раза в 10 минут. Сами агенты не участвуют и ничего на это не тратят.'));
    const list = [...(talksData.talks || [])].reverse();
    if (!list.length) b.append(mk('div', 'empty', 'Сегодня ещё не болтали.'));
    for (const talk of list) {
      const box = mk('div', 'talk');
      const names = new Map(talk.who.map((w) => [w.id, w.name]));
      box.append(mk('div', 'ttop', new Date(talk.at).toTimeString().slice(0, 5) + (talk.topic ? ' · ' + talk.topic : '') + ' · ' + talk.who.map((w) => w.name).join(', ')));
      for (const l of talk.lines) {
        const row = mk('div', 'tline');
        row.append(mk('b', '', (names.get(l.who) || '?') + ': '), document.createTextNode(l.text));
        box.append(row);
      }
      talk.ideas.forEach((it, idx) => {
        const row = mk('div', 'tidea ' + it.state);
        row.append(mk('span', '', '💡 ' + it.text + (it.dept ? ' — ' + it.dept : '')));
        if (it.state === 'new') {
          const q = mk('button', 'mini', '→ В очередь');
          q.title = 'Добавить в очередь задач' + (it.dept ? ' отдела «' + it.dept + '»' : '');
          q.addEventListener('click', () => vscode.postMessage({ type: 'talks', op: 'idea', at: talk.at, idx, state: 'queued' }));
          const no = mk('button', 'mini', '✕');
          no.title = 'Отклонить';
          no.addEventListener('click', () => vscode.postMessage({ type: 'talks', op: 'idea', at: talk.at, idx, state: 'rejected' }));
          row.append(q, no);
        } else row.append(mk('span', 'tst', it.state === 'queued' ? 'в очереди' : 'отклонена'));
        box.append(row);
      });
      b.append(box);
    }
  }
  function openTalks() {
    vscode.postMessage({ type: 'talks' });
    renderTalks();
    talksP.open();
  }

  // --- лофи-радио на кухне: синтез прямо в браузере, без файлов и интернета ---
  let radio = null;
  const CHORDS = [[57, 60, 64, 67], [50, 53, 57, 60], [55, 59, 62, 65], [48, 52, 55, 59]]; // Am7 Dm7 G7 Cmaj7
  const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
  function startRadio() {
    const ac = audio();
    if (!ac || radio) return;
    const out = ac.createGain();
    out.gain.value = 0.05;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    lp.connect(out).connect(ac.destination);
    // винил: тихий шум с щелчками
    const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.02 + (Math.random() < 0.0004 ? (Math.random() - 0.5) * 0.6 : 0);
    const vinyl = ac.createBufferSource();
    vinyl.buffer = buf;
    vinyl.loop = true;
    vinyl.connect(lp);
    vinyl.start();
    let bar = 0;
    const play = () => {
      const t0 = ac.currentTime + 0.05, ch = CHORDS[bar % CHORDS.length], beat = 0.75; // ~80 bpm
      for (const n of ch) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'triangle';
        o.frequency.value = hz(n);
        o.detune.value = (Math.random() - 0.5) * 12;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.18, t0 + 0.08);
        g.gain.exponentialRampToValueAtTime(0.01, t0 + beat * 4);
        o.connect(g).connect(lp);
        o.start(t0);
        o.stop(t0 + beat * 4 + 0.1);
      }
      // бас и мягкие «тук-тук»
      const b = ac.createOscillator(), bg = ac.createGain();
      b.type = 'sine';
      b.frequency.value = hz(ch[0] - 12);
      bg.gain.setValueAtTime(0.5, t0);
      bg.gain.exponentialRampToValueAtTime(0.01, t0 + beat * 2);
      b.connect(bg).connect(lp);
      b.start(t0);
      b.stop(t0 + beat * 2);
      for (let k = 0; k < 4; k++) {
        const kk = ac.createOscillator(), kg = ac.createGain(), at = t0 + k * beat;
        kk.frequency.setValueAtTime(k % 2 ? 180 : 110, at);
        kk.frequency.exponentialRampToValueAtTime(45, at + 0.12);
        kg.gain.setValueAtTime(k % 2 ? 0.25 : 0.45, at);
        kg.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
        kk.connect(kg).connect(lp);
        kk.start(at);
        kk.stop(at + 0.2);
      }
      bar++;
    };
    play();
    radio = { out, vinyl, timer: setInterval(play, 3000) };
  }
  function stopRadio() {
    if (!radio) return;
    clearInterval(radio.timer);
    try {
      radio.vinyl.stop();
      radio.out.disconnect();
    } catch {}
    radio = null;
  }

  // --- фото офиса: снимок с подписью ---
  function officePhoto() {
    const dpr = window.devicePixelRatio || 1, foot = Math.round(44 * dpr);
    const c = document.createElement('canvas');
    c.width = cv.width;
    c.height = cv.height + foot;
    const g = c.getContext('2d');
    g.drawImage(cv, 0, 0);
    g.fillStyle = '#14161f';
    g.fillRect(0, cv.height, c.width, foot);
    g.fillStyle = '#ffd1ec';
    g.font = '700 ' + Math.round(15 * dpr) + 'px ' + font;
    g.textBaseline = 'middle';
    const d = new Date();
    g.fillText((officeName() || 'Офис агентов') + ' · ' + d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + ', ' + d.toTimeString().slice(0, 5), 12 * dpr, cv.height + foot * 0.35);
    g.fillStyle = '#c3c8d6';
    g.font = Math.round(12 * dpr) + 'px ' + font;
    const n = { busy: 0, idle: 0, waiting: 0 };
    for (const a of agents) n[a.status]++;
    g.fillText((paper && paper.headline ? '📰 ' + paper.headline + ' · ' : '') + 'работают ' + n.busy + ', отдыхают ' + n.idle + (n.waiting ? ', ждут ' + n.waiting : ''), 12 * dpr, cv.height + foot * 0.72);
    // телефон/планшет: системное «Поделиться» (сохранить в Фото, отправить), без скачивания в браузере
    if (document.body.classList.contains('mchat') && navigator.canShare) {
      c.toBlob((blob) => {
        const file = new File([blob], 'офис-' + d.toISOString().slice(0, 10) + '.png', { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: 'Офис агентов' }).catch(() => {});
        else toast('Этот браузер не умеет делиться картинкой');
      });
      return;
    }
    const url = c.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'офис-' + d.toISOString().slice(0, 10) + '.png';
    document.body.append(a);
    a.click();
    a.remove();
    // ещё и в буфер обмена — удобно сразу вставить в чат
    c.toBlob((blob) => {
      try {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).catch(() => {});
      } catch {}
    });
    toast('📸 Фото офиса сохранено и скопировано в буфер обмена');
  }
  function toast(text) {
    const t = mk('div', 'toast', text);
    document.body.append(t);
    setTimeout(() => t.classList.add('on'), 10);
    setTimeout(() => (t.classList.remove('on'), setTimeout(() => t.remove(), 400)), 2600);
  }

  // --- погода за окном: только если в «Оформлении» указан город ---
  window.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'weather') weatherNow = ev.data.data && ev.data.data.kind ? ev.data.data : null;
  });
  const askWeather = () => office.city && vscode.postMessage({ type: 'weather' });
  setInterval(askWeather, 10 * 60 * 1000);
  setTimeout(askWeather, 1500);

  // --- передача дел: каждый агент сам сохраняет свой контекст в файл ---
  const hoP = makePanel('handoffpanel', 'Передача дел');
  let hoData = { files: [], prompts: {} }, hoSent = new Map(), hoView = null;
  const hoPick = new Map(); // выбор галочек — переживает перерисовку панели
  let hoDirs = null, hoSucc = new Map(), hoSharedAsk = false;
  const hoReq = new Map();
  const hoHr = (op, extra, what) => {
    const reqId = Date.now() * 100 + (++relaySeq % 100);
    hoReq.set(reqId, { op, ...what });
    vscode.postMessage({ type: 'hr', op, reqId, ...extra });
  };
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m) return;
    if (m.type === 'handoff') {
      if (m.file) hoView = { file: m.file, text: (m.data && (m.data.text || m.data.error)) || '' };
      else if (m.data) hoData = m.data;
      if (hoP.el.classList.contains('on')) renderHandoff();
    }
    if (m.type === 'hr' && m.reqId && hoReq.has(m.reqId)) {
      const what = hoReq.get(m.reqId);
      hoReq.delete(m.reqId);
      if (m.dirs) hoDirs = { dirs: m.dirs, shared: m.shared };
      if (what.succ) hoSucc.set(what.succ, m.ok ? { state: 'ok', dir: m.dir, skills: m.skills } : { state: 'fail', error: m.error });
      if (what.op === 'shared' && !m.ok) hoDirs.error = m.error;
      if (hoP.el.classList.contains('on')) renderHandoff();
    }
    if (m.type === 'relayed' && [...hoSent.values()].some((x) => x.reqId === m.reqId)) {
      for (const [id, x] of hoSent) if (x.reqId === m.reqId) hoSent.set(id, { ...x, state: m.ok ? 'sent' : 'fail', error: m.error });
      if (hoP.el.classList.contains('on')) renderHandoff();
    }
  });
  function renderHandoff() {
    const b = hoP.body;
    if (b.querySelector('pre') && hoView) return; // читаем записку — не перерисовываем
    b.textContent = '';
    b.append(mk('div', 'qhint', 'Каждый отмеченный агент получит просьбу записать свой контекст (задача, состояние, решения, файлы, следующие шаги, грабли, договорённости) в ~/.agent-office/handoff. Работу он не бросает. Потом, после переезда по папкам, новый агент прочитает записку и продолжит.'));
    // папки отделов и общие скиллы
    const dz = mk('div', 'hodirs');
    if (!hoDirs) dz.append(mk('div', 'qhint', 'Смотрю папки отделов…'));
    else {
      dz.append(mk('b', '', 'Папки отделов из departments.json'));
      for (const d of hoDirs.dirs) {
        const r = mk('div', 'hodir');
        r.append(mk('span', d.trusted ? 'hook' : 'hobad', d.trusted ? '✓' : '⚠'), mk('span', '', d.dept + ' · скиллов: ' + d.skills));
        if (!d.trusted) {
          const cmd = 'cd "' + d.dir + '" && claude';
          const c = mk('code', '', cmd);
          c.title = 'Claude ещё не доверяет этой папке. Выполни в терминале, прими «Trust this folder» и выйди (/exit). Нажми — скопирую.';
          c.addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText(cmd));
          r.append(c);
        }
        dz.append(r);
      }
      const sh = mk('div', 'hodir');
      sh.append(mk('span', '', hoDirs.shared ? 'Общие скиллы рабочего пространства включены (' + hoDirs.shared + ') — их видят все агенты, и в папках отделов тоже.' : 'Общие скиллы выключены — каждый видит только скиллы своего отдела.'));
      const tg = mk('button', 'mini', hoDirs.shared ? 'Выключить общие' : 'Включить общие');
      tg.title = 'Скиллы лежат в .claude/skills-library; переключатель только убирает или возвращает ссылки в .claude/skills.';
      tg.addEventListener('click', () => {
        const left = agents.filter((a) => a.pid && !hoDirs.dirs.some((d) => d.dir === a.cwd) && !a.id.startsWith('tab:') && !(people[a.id] || {}).fired);
        if (hoDirs.shared && left.length && !confirm('Ещё ' + left.length + ' агент(ов) работают вне папок отделов — у них пропадут все скиллы, кроме встроенных. Выключить?')) return;
        hoHr('shared', { on: !hoDirs.shared }, {});
      });
      sh.append(tg);
      dz.append(sh);
      if (hoDirs.error) dz.append(mk('div', 'hobad', hoDirs.error));
    }
    b.append(dz);
    const list = agents.filter((a) => !a.id.startsWith('tab:') && a.pid && !(people[a.id] || {}).fired);
    const fileOf = (a) => (hoData.files || []).filter((f) => f.id8 === a.id.slice(0, 8)).sort((x, y) => y.at - x.at)[0];
    const boxes = [];
    for (const a of list) {
      const row = mk('div', 'hrrow');
      const cb = mk('input');
      cb.type = 'checkbox';
      cb.checked = hoPick.has(a.id) ? hoPick.get(a.id) : !fileOf(a);
      cb.addEventListener('change', () => hoPick.set(a.id, cb.checked));
      boxes.push([cb, a]);
      const who = mk('div', 'hrwho');
      const f = fileOf(a), sent = hoSent.get(a.id);
      who.append(mk('b', '', (nick(a) || a.name) + (a.group ? ' · ' + a.group : '')),
        mk('span', '', f ? '✓ записка готова · ' + new Date(f.at).toTimeString().slice(0, 5) : sent ? (sent.state === 'go' ? 'Директор несёт просьбу…' : sent.state === 'sent' ? 'просьба доставлена — ждём записку' : '✗ не доставлено: ' + (sent.error || '')) : 'записки нет'));
      const acts = mk('div', 'hracts');
      if (f) {
        const open = mk('button', 'mini', 'Открыть');
        open.addEventListener('click', () => vscode.postMessage({ type: 'handoff', file: f.file }));
        acts.append(open);
        const su = hoSucc.get(a.id);
        const inDept = !!(hoDirs && hoDirs.dirs.some((d) => d.dir === a.cwd));
        if (su && su.state === 'ok') who.append(mk('span', 'hook', '✓ преемник нанят · ' + (su.dir || '').split('/').pop() + ' · скиллов: ' + su.skills));
        else if (su && su.state === 'fail') who.append(mk('span', 'hobad', '✗ ' + su.error));
        else if (su) who.append(mk('span', '', 'нанимаю преемника…'));
        if (!inDept && (!su || su.state === 'fail')) {
          const hire = mk('button', 'mini', '👤 Нанять преемника');
          hire.title = 'Новый агент в папке отдела прочитает записку и продолжит. Имя, внешность и отдел перейдут к нему; этот уйдёт из офиса, но его вкладку не выключаю.';
          hire.addEventListener('click', () => {
            const d = hoDirs && hoDirs.dirs.find((x) => x.dept === a.group);
            if (d && !d.trusted && !confirm('Папке отдела «' + a.group + '» Claude ещё не доверяет — найм, скорее всего, не пройдёт. Сначала открой её один раз (команда сверху). Всё равно попробовать?')) return;
            hoSucc.set(a.id, { state: 'go' });
            hoHr('successor', { id: a.id }, { succ: a.id });
            renderHandoff();
          });
          acts.append(hire);
        }
        if (inDept) who.append(mk('span', 'hook', 'уже в папке отдела'));
      }
      const lab = mk('label', 'son');
      lab.append(cb, who);
      row.append(lab, acts);
      b.append(row);
    }
    const go = mk('button', 'send', '📦 Попросить сохранить контекст');
    go.addEventListener('click', () => {
      for (const [cb, a] of boxes) {
        if (!cb.checked || !hoData.prompts || !hoData.prompts[a.id]) continue;
        const reqId = Date.now() * 100 + (++relaySeq % 100);
        hoSent.set(a.id, { reqId, state: 'go' });
        vscode.postMessage({ type: 'relay', reqId, id: a.id, text: hoData.prompts[a.id] });
      }
      renderHandoff();
    });
    b.append(go);
    if (hoView) {
      const det = mk('div', 'hoview');
      const close = mk('button', 'mini', '× закрыть записку');
      close.addEventListener('click', () => ((hoView = null), renderHandoff()));
      det.append(mk('b', '', hoView.file.split('/').pop()), close, mk('pre', '', hoView.text));
      b.append(det);
    }
  }
  function openHandoff() {
    hoView = null;
    vscode.postMessage({ type: 'handoff' });
    hoHr('deptDirs', {}, {});
    renderHandoff();
    hoP.open();
  }
  setInterval(() => hoP.el.classList.contains('on') && vscode.postMessage({ type: 'handoff' }), 8000);

  // --- быстрый поиск: Cmd+K ---
  const finder = mk('div', '');
  finder.id = 'finder';
  const fIn = mk('input');
  fIn.placeholder = 'Найти агента: имя, отдел или задача…';
  const fList = mk('div', 'flist');
  finder.append(fIn, fList);
  document.body.append(finder);
  let fSel = 0, fHits = [];
  const norm = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е');
  function renderFinder() {
    const qs = norm(fIn.value).split(/\s+/).filter(Boolean);
    const list = agents.filter((a) => !a.id.startsWith('tab:'));
    fHits = list
      .map((a) => {
        const hay = norm([nick(a), a.name, a.group, a.prompt && (a.prompt.text || a.prompt), a.tool].join(' '));
        const name = norm(nick(a) + ' ' + a.name);
        let score = 0;
        for (const w of qs) {
          if (!hay.includes(w)) return null;
          score += name.includes(w) ? (name.startsWith(w) ? 3 : 2) : 1;
        }
        return { a, score };
      })
      .filter(Boolean)
      .sort((x, y) => y.score - x.score || (x.a.status === 'busy' ? -1 : 1))
      .slice(0, 9);
    fSel = Math.min(fSel, Math.max(0, fHits.length - 1));
    fList.textContent = '';
    fHits.forEach(({ a }, i) => {
      const el = mk('div', 'fitem' + (i === fSel ? ' on' : ''));
      const dot = { busy: '🟢', waiting: '🟠' }[a.status] || (a.unread ? '📬' : '⚪');
      el.append(mk('b', '', dot + ' ' + (nick(a) || a.name)), mk('span', '', [nick(a) && a.name, a.group].filter(Boolean).join(' · ')));
      el.addEventListener('mousedown', (ev) => (ev.preventDefault(), pickFinder(i)));
      fList.append(el);
    });
    if (!fHits.length) fList.append(mk('div', 'empty', 'Никого не нашёл'));
  }
  function pickFinder(i) {
    const h = fHits[i];
    closeFinder();
    if (!h) return;
    select(h.a.id);
    // прокрутить офис к агенту
    const s = actors.get(h.a.id);
    if (s && s.x != null) wrap.scrollTo({ top: Math.max(0, s.y * S - wrap.clientHeight / 2), behavior: 'smooth' });
  }
  function openFinder() {
    finder.classList.add('on');
    fIn.value = '';
    fSel = 0;
    renderFinder();
    if (!document.body.classList.contains('mchat')) fIn.focus();
  }
  function closeFinder() {
    finder.classList.remove('on');
  }
  fIn.addEventListener('input', () => ((fSel = 0), renderFinder()));
  fIn.addEventListener('blur', () => setTimeout(closeFinder, 100));
  fIn.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') (fSel = Math.min(fHits.length - 1, fSel + 1)), renderFinder(), ev.preventDefault();
    else if (ev.key === 'ArrowUp') (fSel = Math.max(0, fSel - 1)), renderFinder(), ev.preventDefault();
    else if (ev.key === 'Enter') ev.preventDefault(), pickFinder(fSel);
    else if (ev.key === 'Escape') closeFinder();
  });
  document.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && (ev.key === 'k' || ev.key === 'K' || ev.code === 'KeyK')) {
      ev.preventDefault();
      finder.classList.contains('on') ? closeFinder() : openFinder();
    }
  });

  // --- панель инструментов в верхней строке ---
  // верхняя строка — всегда одна линия: три главные кнопки, остальное — в меню «☰ Ещё»
  const tools = mk('span', 'tools');
  // ---------- 🔔 пуш на телефон (Web Push; сервер — lib/push.js, показ — media/sw.js) ----------
  const pushOk = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  let swReg = null;
  if (pushOk() && inBrowser) navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((r) => (swReg = r)).catch(() => {});
  // переход из уведомления: ?open=<агент> — чат агента, ?cal=<дело> — календарь
  function deepLink(href) {
    let u;
    try {
      u = new URL(href, location.href);
    } catch {
      return;
    }
    const open = u.searchParams.get('open'), cal = u.searchParams.get('cal');
    if (!open && !cal) return;
    // из адреса убираем, когда чат уже открыт: перезагрузка не должна снова прыгать в него
    const clean = () => {
      const c = new URL(location.href);
      if (!c.searchParams.has('open') && !c.searchParams.has('cal')) return;
      c.searchParams.delete('open');
      c.searchParams.delete('cal');
      window.history.replaceState(null, '', c.pathname + c.search + c.hash); // window. — в офисе своя переменная history (перемотка дня)
    };
    const go = () => {
      if (!gotData) return setTimeout(go, 300);
      if (open && agents.some((a) => a.id === open)) select(open);
      else if (open) toast('Этого агента сейчас нет в офисе');
      if (cal) openCal(cal);
      clean();
    };
    go();
  }
  deepLink(location.href);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => ev.data && ev.data.type === 'pushOpen' && deepLink(ev.data.url));
  const b64ToU8 = (s) => {
    const raw = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  const pushPost = (u, m) => fetch(u, { method: 'POST', headers: { 'X-Agent-Office': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(m) }).then((r) => r.json());
  const PUSH_KINDS = [['waiting', '✋ Агент ждёт моего ответа (вопрос или разрешение)'], ['calendar', '📅 Календарь: пропущено или не вышло'], ['done', '🙋 Агент закончил и ему нужен ты (решение, «да», доступ)']];
  const pushP = makePanel('pushpanel', '🔔 Пуш на телефон');
  async function openPush() {
    if (pushP.el.classList.contains('on')) return pushP.close();
    pushP.open();
    renderPush();
  }
  async function renderPush(msg) {
    const b = pushP.body;
    b.textContent = '';
    if (msg) b.append(mk('div', 'result ' + (msg.bad ? 'bad' : 'ok'), msg.text));
    if (!window.isSecureContext) return b.append(mk('div', 'hint', 'Уведомления работают только по https. Открой офис по ссылке Tailscale (☰ Ещё → На телефоне).'));
    if (isIOS && !standalone())
      return b.append(
        mk('div', '', 'На iPhone уведомления приходят только офису, добавленному на экран «Домой»:'),
        mk('div', 'hint', '1. Открой офис в Safari по ссылке Tailscale. 2. «Поделиться» → «На экран Домой». 3. Открой офис с иконки на домашнем экране. 4. Здесь же нажми «Включить».')
      );
    if (!pushOk()) return b.append(mk('div', 'hint', 'Этот браузер не умеет пуш-уведомления.'));
    const reg = swReg || (await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null));
    if (!reg) return b.append(mk('div', 'hint', 'Не получилось включить фоновую часть офиса (service worker). Обнови страницу и попробуй ещё раз.'));
    swReg = reg;
    const sub = await reg.pushManager.getSubscription().catch(() => null);
    const st = sub ? await pushPost('push/state', { endpoint: sub.endpoint }).catch(() => null) : null;
    const on = !!(sub && st && st.sub);
    b.append(mk('div', '', on ? '✅ На этом устройстве уведомления включены' : 'Уведомления на этом устройстве выключены'));
    const prefs = (st && st.sub && st.sub.prefs) || { waiting: true, calendar: true, done: false };
    const boxes = {};
    for (const [k, label] of PUSH_KINDS) {
      const row = mk('label', 'grow');
      const cb = Object.assign(mk('input'), { type: 'checkbox', checked: !!prefs[k] });
      boxes[k] = cb;
      row.append(cb, mk('span', 'gname', label));
      if (on) cb.addEventListener('change', () => pushPost('push/prefs', { endpoint: sub.endpoint, prefs: { [k]: cb.checked } }).catch(() => {}));
      b.append(row);
    }
    const btns = mk('div', 'calrow');
    if (!on) {
      const en = mk('button', 'send', '🔔 Включить');
      en.addEventListener('click', async () => {
        en.disabled = true;
        try {
          const perm = await Notification.requestPermission();
          if (perm !== 'granted') return renderPush({ bad: true, text: 'Уведомления запрещены. Разреши их в настройках: iPhone — Настройки → Уведомления → Офис; Mac — значок слева от адреса.' });
          const key = (await (await fetch('push/key')).json()).key;
          const s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) }));
          const p = Object.fromEntries(Object.entries(boxes).map(([k, cb]) => [k, cb.checked]));
          const name = isIOS ? (/iPad/.test(navigator.userAgent) ? 'iPad' : 'iPhone') : /Mac/.test(navigator.platform) ? 'Mac' : 'браузер';
          const r = await pushPost('push/sub', { sub: s.toJSON(), prefs: p, name });
          if (!r.ok) throw new Error(r.error);
          const t = await pushPost('push/test', { endpoint: s.endpoint });
          renderPush({ text: t.sent ? 'Включено. Пробное уведомление отправлено — должно прийти через пару секунд.' : 'Включено, но пробное не ушло: ' + (t.failed ? 'сервис уведомлений отказал' : 'нет ответа') });
        } catch (e) {
          renderPush({ bad: true, text: 'Не получилось: ' + (e.message || e) });
        }
      });
      btns.append(en);
    } else {
      const test = mk('button', 'mini', 'Прислать пробное');
      test.addEventListener('click', async () => {
        const t = await pushPost('push/test', { endpoint: sub.endpoint }).catch(() => ({}));
        renderPush({ bad: !t.sent, text: t.sent ? 'Отправлено — должно прийти через пару секунд' : 'Не ушло — выключи и включи заново' });
      });
      const off = mk('button', 'mini danger', 'Выключить');
      off.addEventListener('click', async () => {
        await pushPost('push/unsub', { endpoint: sub.endpoint }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
        renderPush({ text: 'Выключено на этом устройстве' });
      });
      btns.append(test, off);
    }
    b.append(btns, mk('div', 'hint', 'Уведомления приходят, даже когда офис закрыт: следит сервер на Mac. По нажатию открывается чат нужного агента. Mac должен быть включён (можно с закрытой крышкой и блокировкой).'));
  }
  const moreMenu = mk('div', '');
  moreMenu.id = 'moremenu';
  document.body.append(moreMenu);
  let inMenu = false;
  const tb = (icon, title, fn, label) => {
    const b = mk('button', inMenu ? 'mitem' : 'tbtn', icon + (label ? ' ' + label : ''));
    b.dataset.label = label || '';
    b.title = title;
    b.addEventListener('click', (ev) => {
      if (inMenuEl(b)) moreMenu.classList.remove('on');
      fn(ev);
    });
    (inMenu ? moreMenu : tools).append(b);
    return b;
  };
  const inMenuEl = (el) => moreMenu.contains(el);
  function placeMenu() {
    const r = moreBtn.getBoundingClientRect();
    moreMenu.style.top = Math.round(r.bottom + 4) + 'px';
    moreMenu.style.right = Math.max(6, Math.round(window.innerWidth - r.right)) + 'px';
  }
  document.addEventListener('click', (ev) => {
    if (moreMenu.classList.contains('on') && !moreMenu.contains(ev.target) && ev.target !== moreBtn) moreMenu.classList.remove('on');
  });
  document.addEventListener('keydown', (ev) => ev.key === 'Escape' && moreMenu.classList.remove('on'));
  tb('🔎', 'Найти агента (Cmd+K)', openFinder, 'Найти');
  const queueBtn = tb('📥', 'Очередь задач: раздаются свободным агентам нужного отдела', openQueue, 'Очередь');
  tb('☀️', 'Дейли: планёрка — кто что делал вчера, что делает сегодня, планы и что мешает', openDaily, 'Дейли');
  tb('📋', 'Планы агентов: кто на каком шаге, что сделано', openPlans, 'Планы');
  tb('🏡', 'К домам: домики всех агентов — кто дома, позвать в офис', openHomes, 'К домам');
  tb('📅', 'Календарь офиса: дела агентам на дату и время', () => openCal(), 'Календарь');
  tb('👥', 'Отдел кадров: нанять, стажёры, перевести, уволить', openHR, 'Кадры');
  // фоновых агентов демон Claude Code выключает после часа простоя — одна кнопка возвращает всех
  let wakeArmed = 0;
  const wakeBtn = tb('⏰', 'Всех на работу: вернуть агентов, которых выключили за час простоя (разговоры те же, ждут задач)', () => {
    if (wakeBtn.disabled) return;
    // на телефоне/планшете — второе касание подтверждает (кнопка маленькая, стоит рядом с другими)
    if (document.body.classList.contains('mchat') && Date.now() - wakeArmed > 4000) {
      wakeArmed = Date.now();
      toast('Позвать всех на работу? Нажми ⏰ ещё раз');
      return;
    }
    wakeArmed = 0;
    wakeBtn.disabled = true;
    toast('Зову всех на работу…');
    hrAct({ op: 'wakeAll' }, (r) => {
      wakeBtn.disabled = false;
      const w = (r && r.woke) || [], f = (r && r.failed) || [];
      toast(w.length ? 'Вернулись: ' + w.join(', ') + (f.length ? '. Не вышло: ' + f.map((x) => x.name).join(', ') : '') : f.length ? 'Не вышло: ' + (r.error || '') : 'Все и так на месте');
    });
  }, 'Всех на работу');
  const moreBtn = tb('☰', 'Остальное: планёрка, газета, звук, оформление…', () => {
    moreMenu.classList.toggle('on');
    placeMenu();
  }, 'Ещё');
  inMenu = true;
  tb('☕', 'Планёрка: все в переговорке, кто что сделал', () => (renderStandup(), standP.open()), 'Планёрка');
  const partyBtn = tb('🎉', 'Праздник на 15 минут: свободные идут на кухню отмечать, работа не прерывается', () => toggleParty(), 'Праздник');
  // во время праздника пункт меню — «Распустить праздник»
  setInterval(() => {
    const txt = partyOn() ? '✕ Распустить праздник' : '🎉 Праздник';
    if (partyBtn.textContent !== txt) partyBtn.textContent = txt;
  }, 1000);
  tb('💬', 'Разговоры на кухне: о чём болтают агенты и какие идеи родились', openTalks, 'Разговоры на кухне');
  tb('📣', 'Поручение всем агентам сразу', () => openGroup(null), 'Поручение всем');
  tb('📰', 'Офисная газета за сегодня', () => (renderPaper(), paperP.open()), 'Газета');
  tb('⏪', 'Перемотка дня: как офис жил раньше', openTimeline, 'Перемотка дня');
  tb('📱', 'Открыть офис на телефоне', openPhone, 'На телефоне').classList.add('phoneonly-hide');
  tb('🔔', 'Пуш на телефон: агент ждёт ответа, дела календаря — даже когда офис закрыт', openPush, 'Пуш на телефон');
  tb('🎨', 'Стены, пол, декор и название офиса', () => themeBtn.click(), 'Оформление');
  tb('📸', 'Сохранить красивый снимок офиса с подписью (и скопировать в буфер)', officePhoto, 'Фото офиса');
  tb('↻', 'Обновить страницу офиса', () => location.reload(), 'Обновить');
  const radioBtn = tb('📻', 'Лофи-радио на кухне', () => {
    radio ? stopRadio() : startRadio();
    lsSet('agentOffice.radio', radio ? '1' : '0');
    paintTools();
  }, 'Радио');
  moreMenu.append(mk('div', 'msep'));
  const soundBtn = tb('', 'Звуки офиса', () => {
    soundOn = !soundOn;
    lsSet('agentOffice.sound', soundOn ? '1' : '0');
    if (soundOn) audio(), SFX.paper();
    paintTools();
  });
  const notifyBtn = tb('', 'Уведомлять, когда агент ждёт тебя', async () => {
    if (!notifyOn && document.body.classList.contains('mchat') && typeof Notification === 'undefined') return toast('В этом браузере на телефоне уведомления недоступны. На iPhone они работают, если добавить офис на экран «Домой»');
    if (!notifyOn && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      try {
        await Notification.requestPermission();
      } catch {}
    }
    notifyOn = !notifyOn && (typeof Notification === 'undefined' || Notification.permission === 'granted');
    lsSet('agentOffice.notify', notifyOn ? '1' : '0');
    paintTools();
  });
  inMenu = false;
  function paintTools() {
    if (typeof radioBtn !== 'undefined') (radioBtn.textContent = '📻 Радио ' + (radio ? '— играет' : '— выкл')), radioBtn.classList.toggle('on', !!radio);
    if (typeof queueBtn !== 'undefined') {
      const n = (queueData.items || []).filter((i) => i.state === 'wait' || i.state === 'sending').length;
      queueBtn.textContent = '📥 Очередь' + (n ? ' · ' + n : '') + (queueData.paused ? ' ⏸' : '');
      queueBtn.classList.toggle('on', n > 0);
    }
    soundBtn.textContent = (soundOn ? '🔊' : '🔇') + ' Звук';
    soundBtn.classList.toggle('on', soundOn);
    soundBtn.title = soundOn ? 'Звуки офиса включены — выключить' : 'Звуки офиса выключены — включить';
    notifyBtn.textContent = (notifyOn ? '🔔' : '🔕') + ' Сигнал';
    notifyBtn.classList.toggle('on', notifyOn);
    notifyBtn.title = notifyOn ? 'Уведомления включены: скажу, когда агент ждёт тебя' : 'Включить уведомления, когда агент ждёт тебя';
  }
  paintTools();
  // перекладываем офис только при настоящем изменении окна; полоса прокрутки (±20px по ширине) — не повод.
  // Агентов не телепортируем — дойдут до новых мест пешком.
  // --- потянуть вниз — обновить (телефон/планшет, особенно когда офис открыт с экрана «Домой» без кнопок браузера) ---
  {
    const ptr = document.createElement('div');
    ptr.id = 'ptr';
    ptr.textContent = '↓ Потяни, чтобы обновить';
    document.body.append(ptr);
    let y0 = null, dy = 0;
    wrap.addEventListener('touchstart', (e) => {
      y0 = wrap.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
      dy = 0;
    }, { passive: true });
    wrap.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0 || wrap.scrollTop > 0) return ptr.classList.remove('on', 'go');
      ptr.classList.add('on');
      ptr.classList.toggle('go', dy > 90);
      ptr.textContent = dy > 90 ? '↻ Отпусти — обновлю' : '↓ Потяни, чтобы обновить';
      ptr.style.transform = 'translate(-50%, ' + Math.min(dy, 120) * 0.5 + 'px)';
    }, { passive: true });
    wrap.addEventListener('touchend', () => {
      if (y0 !== null && dy > 90 && wrap.scrollTop <= 0) {
        ptr.textContent = '↻ Обновляю…';
        return location.reload();
      }
      y0 = null;
      ptr.classList.remove('on', 'go');
      ptr.style.transform = '';
    });
  }
  // --- новая версия офиса: подгрузить сама, если ты сейчас ничего не делаешь; иначе — кнопка ---
  {
    let ver = 0, shown = false;
    const busyUI = () => card.classList.contains('on') || [...document.querySelectorAll('.panel.on')].length || (document.activeElement && /TEXTAREA|INPUT|SELECT/.test(document.activeElement.tagName));
    const check = () =>
      fetch('ver')
        .then((r) => r.json())
        .then((j) => {
          if (!j || !j.v) return;
          if (!ver) return (ver = j.v);
          if (j.v === ver) return;
          if (!busyUI()) return location.reload();
          if (shown) return;
          shown = true;
          const b = document.createElement('button');
          b.id = 'newver';
          b.textContent = '↻ Есть обновление офиса — обновить';
          b.addEventListener('click', () => location.reload());
          document.body.append(b);
        })
        .catch(() => {});
    if (typeof window.AO_TOKEN !== 'undefined' || /^https?:/.test(location.protocol)) {
      check();
      setInterval(check, 30000);
    }
  }
  let wrapSize = { w: wrap.clientWidth, h: wrap.clientHeight };
  new ResizeObserver(() => {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (Math.abs(w - wrapSize.w) <= 20 && Math.abs(h - wrapSize.h) <= 2) return;
    wrapSize = { w, h };
    cardAt = null;
    layout();
  }).observe(wrap);
  setInterval(showTip, 1000);

  layout();
  renderStats();
  requestAnimationFrame(frame);
  vscode.postMessage({ type: 'ready' });
})();
