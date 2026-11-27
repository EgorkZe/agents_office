// «Фотки» для резюме: детальный пиксель-арт портрет по грудь (полуреалистичный, мультяшный), нарисованный по
// пиксельному аватару сотрудника из офиса. Рисует OpenAI Codex через codex-imagegen-mcp (подписка ChatGPT владельца,
// без ключей) — командой в терминале, без агента и без лимита Claude.
// Поток: страница офиса видит, что у сотрудника нет портрета или внешность (look) поменялась, рисует его аватар
// и шлёт сюда (POST /portrait) → очередь → по одному, не чаще раза в 10 минут на человека.
// Файлы: ~/.agent-office/portraits/<ключ>.png (портрет), <ключ>.ref.png (образец), meta.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const DIR = path.join(os.homedir(), '.agent-office', 'portraits');
const META = path.join(DIR, 'meta.json');
const CLI = ['/opt/homebrew/lib/node_modules/codex-imagegen-mcp/dist/src/cli.js', path.join(os.homedir(), '.npm-global', 'lib', 'node_modules', 'codex-imagegen-mcp', 'dist', 'src', 'cli.js')].find((p) => fs.existsSync(p));
const NODE = ['/opt/homebrew/bin/node', '/usr/local/bin/node', process.execPath].find((p) => fs.existsSync(p));
const COOLDOWN = 10 * 60e3;

const key = (name) => crypto.createHash('sha1').update(String(name)).digest('hex').slice(0, 16);
function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(META, 'utf8')) || {};
  } catch {
    return {};
  }
}
function saveMeta(m) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = META + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(m, null, 1));
  fs.renameSync(tmp, META);
}
function readBios() {
  try {
    return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.agent-office', 'bios.json'), 'utf8')) || {};
  } catch {
    return {};
  }
}

function prompt(name, role, bio) {
  const fem = bio ? /вна$/i.test(bio.patronymic || '') : null; // без резюме пол не угадываем — по аватару
  const age = bio && bio.born ? new Date().getFullYear() - Number(bio.born.slice(0, 4)) : null;
  const who = [age ? `a ${age}-year-old` : 'an adult', fem === null ? 'person' : fem ? 'woman' : 'man', role ? `who works as ${role} in a small creative studio` : ''].filter(Boolean).join(' ');
  return [
    'Use case: character portrait for an employee profile card in a cozy pixel-art office game.',
    `Subject: head-and-shoulders portrait of ${who}. Image 1 is this character's tiny in-game pixel sprite — it is the reference for identity: keep the same hairstyle and hair colour, skin tone, eye colour, facial hair, glasses/hats/accessories and clothing colours. Turn it into a full, detailed portrait of the same person.`,
    bio && bio.hobbies ? `Personality hint (expression only, no props needed): ${bio.hobbies}.` : '',
    'Style: classic 16-bit RPG dialogue portrait in pixel art — clearly visible chunky square pixels, as if drawn on a ~96×96 pixel canvas and upscaled with nearest-neighbour; limited palette of about 24–32 colours; anime-influenced semi-realistic cartoon face with large expressive eyes and simple 2–3 tone cel shading; crisp dark outlines; warm, slightly desaturated colours; friendly natural expression.',
    'Composition: head-and-shoulders bust, centred, the head takes about 40% of the frame height with some empty space above the hair, shoulders and upper chest visible down to the bottom edge, body turned slightly, square frame, flat warm beige background.',
    'Avoid: text, letters, names, borders, frames, watermarks, photorealism, 3D render, high-resolution smooth rendering, fine detail smaller than one pixel, extreme close-up of the face, smooth gradients.',
  ].filter(Boolean).join('\n');
}

let queue = [], busy = false;
// после перезапуска сервера очередь пустая: недорисованные — в «не вышло», страница попросит заново
{
  const m = readMeta();
  let ch = false;
  for (const c of Object.values(m)) if (c.state === 'gen' || c.state === 'wait') (c.state = 'fail'), (c.error = 'прервано перезапуском офиса'), (ch = true);
  if (ch) saveMeta(m);
}
// name — имя в офисе; hash — отпечаток внешности; png — data:image/png;base64 аватара
function request({ name, hash, png, role }) {
  if (!CLI || !NODE) throw new Error('не найден codex-imagegen-mcp');
  name = String(name || '').trim().slice(0, 40);
  hash = String(hash || '').slice(0, 64);
  if (!name || !hash) throw new Error('нет имени или отпечатка');
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(png || ''));
  if (!m || m[1].length > 400000) throw new Error('плохой образец');
  const meta = readMeta();
  const cur = meta[name] || {};
  if (cur.hash === hash && (cur.state === 'ok' || cur.state === 'gen' || cur.state === 'wait')) return { state: cur.state, already: true };
  if (cur.at && Date.now() - cur.at < COOLDOWN && cur.state !== 'fail') return { state: cur.state || 'wait', cooldown: true };
  fs.mkdirSync(DIR, { recursive: true });
  const k = key(name);
  fs.writeFileSync(path.join(DIR, k + '.ref.png'), Buffer.from(m[1], 'base64'));
  meta[name] = { ...cur, key: k, want: hash, state: 'wait', role: String(role || cur.role || '').slice(0, 60), asked: Date.now() };
  saveMeta(meta);
  queue = queue.filter((q) => q !== name);
  queue.push(name);
  pump();
  return { state: 'wait' };
}

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  const name = queue.shift();
  const meta = readMeta();
  const cur = meta[name];
  if (!cur) return (busy = false), pump();
  const bio = readBios()[name];
  const k = cur.key || key(name);
  const out = path.join(DIR, k + '.new.png');
  try {
    fs.unlinkSync(out);
  } catch {}
  cur.state = 'gen';
  cur.at = Date.now();
  saveMeta(meta);
  execFile(NODE, [CLI, 'generate', prompt(name, cur.role, bio), '--image', path.join(DIR, k + '.ref.png'), '-o', out, '-a', '1:1', '-b', 'opaque', '--overwrite'], { timeout: 4 * 60e3, maxBuffer: 4 << 20 }, (err, so, se) => {
    const m2 = readMeta();
    const c = m2[name] || cur;
    if (!err && fs.existsSync(out)) {
      fs.renameSync(out, path.join(DIR, k + '.png'));
      Object.assign(c, { state: 'ok', hash: c.want, at: Date.now(), error: undefined, v: (c.v || 0) + 1 });
    } else {
      Object.assign(c, { state: 'fail', at: Date.now(), error: String(se || (err && err.message) || 'не вышло').trim().slice(-300) });
    }
    m2[name] = c;
    saveMeta(m2);
    busy = false;
    pump();
  });
}

// для страницы: { имя: { state, hash, v } }
function list() {
  const out = {};
  for (const [n, c] of Object.entries(readMeta())) out[n] = { state: c.state, hash: c.hash, want: c.want, v: c.v || 0, error: c.error };
  return out;
}
function file(name) {
  const c = readMeta()[name];
  if (!c || !c.key) return null;
  const f = path.join(DIR, c.key + '.png');
  return fs.existsSync(f) ? f : null;
}

module.exports = { request, list, file, prompt };
