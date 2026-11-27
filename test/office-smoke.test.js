// Полный скрипт UI в VM: пустой офис, кадр canvas и доступность формы найма.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const elements = [], messages = [], listeners = new Map(), painted = [];
const noop = () => {};
const context = new Proxy({
  measureText: (s) => ({ width: String(s).length * 6 }),
  fillText: (s) => painted.push(String(s)),
  createLinearGradient: () => ({ addColorStop: noop }),
  createRadialGradient: () => ({ addColorStop: noop }),
}, { get: (o, k) => k in o ? o[k] : noop });

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.events = new Map();
    this.queries = new Map();
    this.value = '';
    this.className = '';
    this._text = '';
    this.clientWidth = 1280;
    this.clientHeight = 800;
    this.scrollLeft = this.scrollTop = 0;
    this.width = this.height = 100;
    this.classList = {
      contains: (c) => this.className.split(/\s+/).includes(c),
      add: (...cs) => { this.className = [...new Set([...this.className.split(/\s+/), ...cs])].join(' '); },
      remove: (...cs) => { this.className = this.className.split(/\s+/).filter((c) => !cs.includes(c)).join(' '); },
      toggle: (c, on = !this.classList.contains(c)) => { this.classList[on ? 'add' : 'remove'](c); return on; },
    };
    elements.push(this);
  }
  set textContent(s) { this._text = String(s); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => typeof c === 'string' ? c : c.textContent).join(''); }
  set innerHTML(s) { this.textContent = ''; this.queries.clear(); }
  append(...children) {
    for (const c of children) {
      this.children.push(c);
      if (typeof c !== 'string') c.parentNode = this;
    }
    if (this.tagName === 'SELECT' && this.children.length === children.length && children[0]) this.value = children[0].value;
  }
  appendChild(c) { this.append(c); return c; }
  prepend(...cs) { this.children.unshift(...cs); cs.forEach((c) => { c.parentNode = this; }); }
  insertBefore(c) { this.append(c); }
  after(c) { (this.parentNode || this).append(c); }
  before(c) { (this.parentNode || this).append(c); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); }
  addEventListener(k, fn) { this.events.set(k, fn); }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k]; }
  removeAttribute(k) { delete this[k]; }
  querySelector(s) {
    if (!this.queries.has(s)) {
      const el = new Element(s.includes('textarea') ? 'textarea' : s.includes('canvas') || s === '.ava' ? 'canvas' : 'div');
      this.append(el);
      this.queries.set(s, el);
    }
    return this.queries.get(s);
  }
  querySelectorAll() { return []; }
  get firstChild() { return this.children[0]; }
  get lastChild() { return this.children.at(-1); }
  contains(el) { return el === this || this.children.some((c) => c instanceof Element && c.contains(el)); }
  matches() { return false; }
  closest() { return null; }
  getContext() { return context; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 }; }
  focus() {}
  scrollIntoView() {}
  click() { if (this.events.has('click')) this.events.get('click')({ preventDefault: noop, stopPropagation: noop, target: this }); }
}
const body = new Element('body');
for (const id of ['cv', 'wrap', 'tip', 'stats']) { const e = new Element(id === 'cv' ? 'canvas' : 'div'); e.id = id; body.append(e); }
const document = {
  body, documentElement: new Element(), title: 'Офис агентов', visibilityState: 'visible',
  createElement: (tag) => new Element(tag), createTextNode: (s) => { const e = new Element('#text'); e.textContent = s; return e; },
  getElementById: (id) => elements.find((e) => e.id === id && body.contains(e)) || null,
  querySelector: (s) => body.querySelector(s), querySelectorAll: () => [], addEventListener: noop,
};
const sandbox = {
  smokeChars: [],
  console, document, navigator: {}, location: { search: '', protocol: 'file:', href: 'file:///office.html' },
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  acquireVsCodeApi: () => ({ postMessage: (m) => messages.push(m) }),
  localStorage: { getItem: () => null, setItem: noop }, getComputedStyle: () => ({ fontFamily: 'sans-serif' }),
  performance: { now: () => 1000 }, setInterval: noop, setTimeout: noop, clearTimeout: noop, requestAnimationFrame: noop, queueMicrotask,
  ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
  URL, URLSearchParams, matchMedia: () => ({ matches: false, addEventListener: noop }),
  addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
  fetch: (url) => Promise.resolve({ json: () => Promise.resolve(url === 'decisions' ? { waiting: [], undelivered: [], auto: [] } : {}), text: () => Promise.resolve('') }),
};
sandbox.window = sandbox;
const source = fs.readFileSync(path.join(__dirname, '../media/office.js'), 'utf8');
// Доступ к состоянию только в тестовой копии исходника.
const instrumented = source
  .replace('function drawChar(x, y, L, pose, t, talking) {', 'function drawChar(x, y, L, pose, t, talking) { window.smokeChars.push({ x, y });')
  .replace(/\}\)\(\);\s*$/, 'window.smoke = { frame, layout, getState: () => ({ agents, actors, boss, lay, hits }) }; })();');
vm.runInNewContext(instrumented, sandbox, { filename: 'office.js', timeout: 5000 });
const send = (data) => { for (const fn of listeners.get('message') || []) fn({ data }); };
send({ type: 'people', data: {} });
send({ type: 'office', data: { name: '', wall: 0, floor: 0, rug: 0, deco: ['plants', 'cat'] } });
send({ type: 'agents', agents: [], now: Date.now() });
sandbox.smoke.frame(1000);
let state = sandbox.smoke.getState();
assert.strictEqual(state.agents.length, 0);
assert.strictEqual(state.actors.size, 0);
assert.strictEqual(state.lay.depts.length, 0);
assert(state.lay.cabinet);
assert(Number.isFinite(state.boss.x) && Number.isFinite(state.boss.y));
assert.strictEqual(sandbox.smokeChars.length, 1); // единственный нарисованный человек — директор
assert(state.hits.some((h) => h.id === '__boss'));
assert(painted.includes('Директор'));
const stats = document.getElementById('stats');
assert(stats.textContent.includes('только директор'));
const hire = stats.children.find((e) => e.tagName === 'BUTTON' && e.textContent === 'Нанять сотрудника');
assert(hire);
hire.click();
assert(document.getElementById('hirepanel').classList.contains('on'));
assert(messages.some((m) => m.type === 'departments'));
send({ type: 'departments', data: ['Команда'] });
assert(document.getElementById('hire-depts').children.some((o) => o.value === 'Команда'));
assert(!messages.some((m) => m.type === 'hire' || m.type === 'savePerson'));
// Даже сохранённый вручную пустой отдел остаётся только вариантом для найма.
send({ type: 'office', data: { deco: [], layout: { depts: [{ name: 'Команда', own: true, seats: [] }] } } });
sandbox.smoke.layout();
sandbox.smoke.frame(2000);
assert.strictEqual(sandbox.smoke.getState().lay.depts.length, 0);
console.log('ok: смоук-рендер пустого офиса, директор, кнопка найма, отделы без пустых комнат');
