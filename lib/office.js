// Оформление офиса: стены, пол, ковёр, украшения. ~/.agent-office/office.json
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(process.env.AO_ROOT || path.join(os.homedir(), '.agent-office'), 'office.json');
const DECO = ['plants', 'posters', 'neon', 'garland', 'fish', 'snow', 'cat'];
const DEFAULT = { name: '', wall: 0, floor: 0, rug: 0, deco: ['plants', 'cat'] };
const LIMITS = { wall: 7, floor: 6, rug: 7 };

function clean(o) {
  const out = { ...DEFAULT, deco: [...DEFAULT.deco] };
  if (!o || typeof o !== 'object') return out;
  for (const [k, max] of Object.entries(LIMITS)) if (Number.isInteger(o[k]) && o[k] >= 0 && o[k] <= max) out[k] = o[k];
  if (typeof o.name === 'string') out.name = o.name.replace(/\s+/g, ' ').trim().slice(0, 32);
  if (Array.isArray(o.deco)) out.deco = [...new Set(o.deco.filter((d) => DECO.includes(d)))];
  // свет: по времени (гасим в off, включаем в on), всегда горит или выключен
  const hm = (v, d) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
  const l = o.light && typeof o.light === 'object' ? o.light : {};
  out.talks = o.talks !== false;
  out.city = typeof o.city === 'string' ? o.city.replace(/\s+/g, ' ').trim().slice(0, 40) : ''; // погода за окном; пусто — выключена // разговоры на кухне (сценарист на Haiku) — можно выключить
  out.light = { mode: ['auto', 'on', 'off'].includes(l.mode) ? l.mode : 'auto', off: hm(l.off, '20:00'), on: hm(l.on, '07:00') };
  // праздник на кухне: до какого времени (не дольше 2 часов вперёд)
  if (o.party && typeof o.party === 'object' && Number.isFinite(o.party.until) && o.party.until > Date.now() && o.party.until < Date.now() + 2 * 3600e3) out.party = { until: Math.floor(o.party.until) };
  // выключатель на стене: ручной свет до следующего переключения по расписанию
  if (l.manual && typeof l.manual === 'object' && Number.isFinite(l.manual.until) && l.manual.until > Date.now()) out.light.manual = { off: !!l.manual.off, until: Math.floor(l.manual.until) };
  // схема офиса: порядок отделов и места в них
  if (o.layout && Array.isArray(o.layout.depts))
    out.layout = {
      depts: o.layout.depts
        .slice(0, 40)
        .filter((d) => d && typeof d.name === 'string' && d.name.trim())
        .map((d) => ({
          name: d.name.slice(0, 40),
          ...(Number.isInteger(d.c) && d.c >= 0 && d.c < 64 ? { c: d.c } : {}), // цвет отдела — не зависит от места
          ...(d.own === true ? { own: true } : {}), // создан владельцем — остаётся в списке найма, даже пустой
          seats: (Array.isArray(d.seats) ? d.seats : [])
            .slice(0, 60)
            .filter((x) => x && typeof x.id === 'string' && x.id.length < 140)
            .map((x) => ({ id: x.id, seen: Number(x.seen) || 0, ...(x.kind === 'bg' || x.kind === 'tab' ? { kind: x.kind } : {}) })),
        })),
    };
  return out;
}

function readOffice() {
  try {
    return clean(JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch {
    return clean(null);
  }
}

function saveOffice(o) {
  const c = clean(o);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2));
  fs.renameSync(tmp, FILE);
  return c;
}

module.exports = { readOffice, saveOffice };
