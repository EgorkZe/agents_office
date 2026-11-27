const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

const POLL_MS = 1500;

function activate(context) {
  // Режим разработки: AGENT_OFFICE_DEV указывает папку с исходниками.
  // media/ и lib/ берутся оттуда и подхватываются при сохранении — без перезагрузки окна.
  // Перезагрузка нужна только после правок самого extension.js и package.json.
  const dev = process.env.AGENT_OFFICE_DEV;
  const base = dev && fs.existsSync(path.join(dev, 'media', 'office.js')) ? dev : context.extensionPath;
  const libTimes = new Map();
  const lib = (name) => {
    const file = require.resolve(path.join(base, 'lib', name));
    if (base === dev) {
      // сбрасываем модуль только когда файл изменился, иначе теряются его кеши
      const m = fs.statSync(file).mtimeMs;
      if (libTimes.get(file) !== m) delete require.cache[file];
      libTimes.set(file, m);
    }
    return require(file);
  };
  const attached = new Map(); // webview -> перерисовать

  // Номер сборки: какая версия реально запущена в этом окне и какая собрана последней.
  // running.json читает браузерный офис, чтобы показать, нужна ли перезагрузка окна.
  const runningVersion = context.extension.packageJSON.version;
  const latestVersion = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8')).version;
    } catch {
      return runningVersion;
    }
  };
  try {
    const home = path.join(require('os').homedir(), '.agent-office');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'running.json'), JSON.stringify({ version: runningVersion, at: Date.now() }));
  } catch {}
  const webviews = new Set();
  const views = new Set();
  let agents = [];
  const prevStatus = new Map();
  let lastJson = '';

  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  bar.command = 'agentOffice.show';
  bar.show();
  context.subscriptions.push(bar);

  const stateDb = path.join(path.dirname(context.globalStorageUri.fsPath), 'state.vscdb');
  let groupOf = new Map(); // sessionId -> { name, order }
  function loadGroups() {
    const ws = vscode.workspace.workspaceFolders;
    lib('groups').readGroups(stateDb, ws && ws[0] ? ws[0].uri.fsPath : '', (map) => {
      groupOf = map;
      tick();
    });
  }

  function updateBar() {
    const busy = agents.filter((a) => a.status === 'busy').length;
    const waiting = agents.filter((a) => a.status === 'waiting').length;
    const idle = agents.length - busy - waiting;
    const parts = [`$(pulse) ${busy}`];
    if (waiting) parts.push(`$(bell-dot) ${waiting}`);
    parts.push(`$(coffee) ${idle}`);
    bar.text = parts.join('  ');
    bar.backgroundColor = waiting ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Офис агентов** — работают ${busy}, ждут тебя ${waiting}, отдыхают ${idle}\n\n`);
    const mark = { busy: '🟢', waiting: '🟠', idle: '⚪' };
    for (const a of agents) md.appendMarkdown(`${mark[a.status]} ${a.name.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&')}  \n`);
    bar.tooltip = md;
    for (const v of views) setBadge(v);
  }

  // кружок с числом на значке в боковой панели: сколько агентов ждут тебя
  function setBadge(view) {
    const waiting = agents.filter((a) => a.status === "waiting").length;
    view.badge = waiting ? { value: waiting, tooltip: `Ждут тебя: ${waiting}` } : undefined;
  }

  function post(view) {
    view.postMessage({ type: 'agents', agents, now: Date.now() });
  }

  function tick() {
    let next;
    try {
      const labels = [];
      for (const g of vscode.window.tabGroups.all)
        for (const t of g.tabs)
          if (t.input instanceof vscode.TabInputWebview && /claudeVSCodePanel/.test(t.input.viewType)) labels.push(t.label);
      const ws = vscode.workspace.workspaceFolders;
      next = lib('groups').applyGroups(lib('sessions').scan(labels, ws && ws[0] ? ws[0].uri.fsPath : ''), groupOf, lib('people').readPeople());
    } catch {
      return;
    }
    // очередь задач: раздаём каждый такт, даже если в офисе ничего не поменялось
    try {
      lib('queue').tick(next);
      lib('hr').tick(next);
    } catch {}
    const json = JSON.stringify(next);
    if (json === lastJson) return;
    lastJson = json;
    // агент встал и ждёт тебя — уведомление VS Code с кнопкой «Открыть»
    for (const a of next) {
      const was = prevStatus.get(a.id);
      if (a.status === 'waiting' && was && was !== 'waiting' && vscode.workspace.getConfiguration('agentOffice').get('notifyWaiting', true))
        vscode.window.showInformationMessage(`«${a.name}» ждёт тебя${a.waitingFor ? ': ' + a.waitingFor : ''}`, 'Открыть').then((v) => v && openSession(a.id));
    }
    prevStatus.clear();
    for (const a of next) prevStatus.set(a.id, a.status);
    agents = next;
    updateBar();
    for (const w of webviews) post(w);
  }

  const isClaudeTab = (t) => t && t.input instanceof vscode.TabInputWebview && /claudeVSCodePanel/.test(t.input.viewType);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // text — команда агенту. Отправляет человек сам (Enter во вкладке), мы только кладём текст в поле ввода:
  // - вкладка закрыта: Claude Code сам вставит текст при открытии;
  // - вкладка открыта: так он не умеет, поэтому кладём текст в буфер, выводим вкладку вперёд,
  //   ставим фокус в поле и вставляем. Вставляем, только если активна именно вкладка этого агента,
  //   иначе текст остаётся в буфере. Возвращает 'inserted' | 'pasted' | 'copied' | 'other-window' | 'failed'.
  async function openSession(id, text) {
    const a = agents.find((x) => x.id === id);
    if (!a || id.startsWith('tab:')) return 'failed';
    const folders = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
    const here = folders.some((f) => a.cwd === f || a.cwd.startsWith(f + path.sep));
    if (text) await vscode.env.clipboard.writeText(text);
    if (!here) {
      vscode.window.showInformationMessage(`«${a.name}» работает в другом окне: ${a.cwd}`);
      return text ? 'other-window' : 'failed';
    }
    try {
      const open = vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => isClaudeTab(t) && t.label === a.name));
      if (!text || !open) {
        await vscode.commands.executeCommand('claude-vscode.editor.open', id, text || undefined);
        return text ? 'inserted' : 'opened';
      }
      await vscode.commands.executeCommand('claude-vscode.editor.open', id);
      await sleep(300);
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (!isClaudeTab(active) || active.label !== a.name) return 'copied';
      await vscode.commands.executeCommand('claude-vscode.focus');
      await sleep(200);
      await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
      return 'pasted';
    } catch {
      vscode.window.showWarningMessage('Не удалось открыть вкладку: расширение Claude Code не ответило.');
      return text ? 'copied' : 'failed';
    }
  }

  function attach(webview, onDispose) {
    const root = vscode.Uri.file(path.join(base, 'media'));
    webview.options = { enableScripts: true, localResourceRoots: [root] };
    const render = () => (webview.html = html(webview, root));
    render();
    webviews.add(webview);
    attached.set(webview, render);
    const sub = webview.onDidReceiveMessage((m) => {
      if (m.type === 'ready') {
        post(webview);
        webview.postMessage({ type: 'version', running: runningVersion, latest: latestVersion() });
        webview.postMessage({ type: 'people', data: lib('people').readPeople() });
        webview.postMessage({ type: 'office', data: lib('office').readOffice() });
        lib('limits').refreshIfStale();
        webview.postMessage({ type: 'limits', data: lib('limits').readLimits() });
      }
      if (m.type === 'open') openSession(m.id);
      if (m.type === 'departments') webview.postMessage({ type: 'departments', data: lib('deptdirs').catalog() });
      if (m.type === 'prompt' && typeof m.text === 'string')
        openSession(m.id, m.text.slice(0, 20000)).then((how) => webview.postMessage({ type: 'sent', id: m.id, how }));
      if (m.type === 'saveOffice') {
        try {
          const data = lib('office').saveOffice(m.office);
          for (const w of webviews) w.postMessage({ type: 'office', data });
        } catch {}
      }
      if (m.type === 'savePerson') {
        try {
          const data = lib('people').savePerson(m.id, m.custom);
          for (const w of webviews) w.postMessage({ type: 'people', data });
        } catch {}
      }
      if (m.type === 'chat') webview.postMessage({ type: 'chat', id: m.id, data: lib('stats').chat(m.id) });
      if (m.type === 'files') webview.postMessage({ type: 'files', id: m.id, data: lib('stats').files(m.id) });
      if (m.type === 'history') webview.postMessage({ type: 'history', data: { dayStart: lib('stats').dayStart(), agents: agents.map((a) => ({ id: a.id, spans: lib('stats').spans(a.id) })) } });
      if (m.type === 'lan') webview.postMessage({ type: 'lan', data: null });
      if (m.type === 'img') {
        try {
          webview.postMessage({ type: 'img', path: m.path, data: lib('images').dataUrl(m.path) });
        } catch {
          webview.postMessage({ type: 'img', path: m.path, data: null });
        }
      }
      if (m.type === 'handoff') {
        try {
          if (m.file) webview.postMessage({ type: 'handoff', file: m.file, data: { text: lib('handoff').read(m.file) } });
          else webview.postMessage({ type: 'handoff', data: { files: lib('handoff').list(), prompts: Object.fromEntries(agents.map((a) => [a.id, lib('handoff').prompt(a.name, a.id, a.group)])) } });
        } catch (e) {
          webview.postMessage({ type: 'handoff', file: m.file, data: { error: String(e.message || e) } });
        }
      }
      if (m.type === 'weather') {
        const city = lib('office').readOffice().city;
        if (!city) webview.postMessage({ type: 'weather', data: {} });
        else lib('weather').get(city).then((d) => webview.postMessage({ type: 'weather', data: d || {} }), (e) => webview.postMessage({ type: 'weather', data: { error: String(e.message || e) } }));
      }
      if (m.type === 'talks') {
        try {
          if (m.op === 'idea') webview.postMessage({ type: 'talks', data: lib('talks').idea(m.at, m.idx, m.state) });
          else if (m.op === 'make' && Array.isArray(m.ids) && lib('office').readOffice().talks) {
            const people = lib('people').readPeople();
            const ppl = m.ids.slice(0, 6).map((id) => agents.find((a) => a.id === id)).filter(Boolean)
              .map((a) => ({ id: a.id, name: (people[a.id] && people[a.id].name) || a.name, dept: a.group, digest: lib('stats').digest(a.id), events: (a.stats && a.stats.events) || [] }));
            lib('talks').make(ppl, lib('director').claudeBinPath(), (r) => webview.postMessage({ type: 'talks', op: 'make', made: r.error ? null : r, error: r.error, data: lib('talks').read() }));
          } else webview.postMessage({ type: 'talks', data: lib('talks').read() });
        } catch (e) {
          webview.postMessage({ type: 'talks', error: String(e.message || e), data: lib('talks').read() });
        }
      }
      if (m.type === 'queue') {
        try {
          webview.postMessage({ type: 'queue', data: m.op ? lib('queue').op(m) : lib('queue').list() });
        } catch (e) {
          webview.postMessage({ type: 'queue', error: String(e.message || e), data: lib('queue').list() });
        }
      }
      // сжатие памяти: вкладка агента с набранной /compact — Enter жмёт владелец
      if (m.type === 'compact') openSession(m.id, '/compact').then((how) => webview.postMessage({ type: 'sent', id: m.id, how }));
      if (m.type === 'newspaper') {
        if (!m.make) webview.postMessage({ type: 'newspaper', data: lib('newspaper').readPaper() });
        else {
          const people = lib('people').readPeople();
          const list = agents.map((a) => ({ name: a.name, nick: (people[a.id] || {}).name, thanks: (people[a.id] || {}).thanks, digest: lib('stats').digest(a.id) }));
          lib('newspaper').makePaper(list, lib('director').claudeBinPath(), (r) => webview.postMessage({ type: 'newspaper', ...r }));
        }
      }
      if (m.type === 'hire') lib('hr').hire(m.data || {}, () => lib('sessions').scan([], ''), (r) => webview.postMessage({ type: 'hired', ...r }));
      if (m.type === 'hr')
        lib('hr').act(m, agents, (r) => {
          const data = lib('people').readPeople();
          for (const w of webviews) w.postMessage({ type: 'people', data });
          webview.postMessage({ type: 'hr', reqId: m.reqId, op: m.op, ...r, people: data });
        });
      if (m.type === 'fire') {
        const a = agents.find((x) => x.id === m.id);
        if (!a || a.kind !== 'bg' || !a.jobId) webview.postMessage({ type: 'fired', id: m.id, ok: false, error: 'уволить можно только фонового агента' });
        else lib('hire').fire(a.jobId, (r) => webview.postMessage({ type: 'fired', id: m.id, ...r }));
      }
      if (m.type === 'stop') {
        const a = agents.find((x) => x.id === m.id);
        const reply = (r) => webview.postMessage({ type: 'stopped', id: m.id, mode: m.mode, ...r });
        if (!a || a.asleep || !a.pid) reply({ ok: false, error: 'агент сейчас не запущен' });
        else if (m.mode === 'hard') lib('stopper').hardStop(a.pid, reply);
        else lib('director').relay({ to: a.peer, sock: a.sock, cwd: a.cwd, text: lib('stopper').STOP_TEXT }, reply);
      }
      if (m.type === 'relay') {
        const a = agents.find((x) => x.id === m.id);
        const reply = (r) => webview.postMessage({ type: 'relayed', reqId: m.reqId, id: m.id, ...r });
        if (!a || a.asleep) reply({ ok: false, error: 'агент сейчас не запущен — открой его вкладку' });
        else lib('director').relay({ to: a.peer, sock: a.sock, cwd: a.cwd, text: m.text }, reply);
      }
      if (m.type === 'upload') {
        let reply;
        try {
          if (typeof m.data !== 'string' || m.data.length > lib('drops').MAX_BYTES * 1.4) throw new Error('файл больше 25 МБ');
          reply = { path: lib('drops').saveDrop(m.name, Buffer.from(m.data, 'base64')) };
        } catch (e) {
          reply = { error: String((e && e.message) || e) };
        }
        webview.postMessage({ type: 'uploaded', reqId: m.reqId, ...reply });
      }
    });
    onDispose(() => {
      webviews.delete(webview);
      attached.delete(webview);
      sub.dispose();
    });
  }

  // Команды из браузерного офиса: vscode://agent-office.agent-office/send?session=…&text=…&token=…
  const token = lib('token').ensureToken();
  const safeEq = (a, b) => typeof a === 'string' && a.length === b.length && require('crypto').timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const HOW = {
    inserted: 'Текст во вкладке агента — проверь и нажми Enter.',
    pasted: 'Вставил во вкладку агента — проверь и нажми Enter.',
    copied: 'Текст в буфере обмена — во вкладке агента нажми Cmd+V и Enter.',
  };
  context.subscriptions.push(
    vscode.window.registerUriHandler({
      async handleUri(uri) {
        const p = new URLSearchParams(uri.query);
        if (!safeEq(p.get('token'), token)) {
          vscode.window.showWarningMessage('Офис агентов: ссылка без верного ключа, команда не выполнена.');
          return;
        }
        const id = p.get('session') || '';
        if (!agents.some((a) => a.id === id)) tick();
        if (uri.path === '/open') return void openSession(id);
        if (uri.path !== '/send') return;
        const how = await openSession(id, (p.get('text') || '').slice(0, 20000));
        if (how === 'copied' || how === 'failed') vscode.window.showInformationMessage(HOW.copied);
      },
    })
  );

  const provider = {
    resolveWebviewView(view) {
      views.add(view);
      setBadge(view);
      view.onDidDispose(() => views.delete(view));
      attach(view.webview, (fn) => view.onDidDispose(fn));
    },
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('agentOffice.view', provider),
    vscode.window.registerWebviewViewProvider('agentOffice.sideView', provider),
    vscode.commands.registerCommand('agentOffice.show', () => vscode.commands.executeCommand('agentOffice.sideView.focus')),
    vscode.commands.registerCommand('agentOffice.openTab', () => {
      const panel = vscode.window.createWebviewPanel('agentOffice.tab', 'Офис агентов', vscode.ViewColumn.Active, {
        enableScripts: true,
      });
      attach(panel.webview, (fn) => panel.onDidDispose(fn));
    })
  );

  if (base === dev) {
    let t;
    // перерисовываем только если файлы действительно изменились: watch срабатывает и вхолостую
    const stamp = () => ['office.js', 'office.css'].map((f) => fs.statSync(path.join(base, 'media', f)).mtimeMs).join();
    let seen = stamp();
    const w = fs.watch(path.join(base, 'media'), () => {
      clearTimeout(t);
      t = setTimeout(() => {
        let now;
        try {
          now = stamp();
        } catch {
          return;
        }
        if (now === seen) return;
        seen = now;
        attached.forEach((render) => render());
      }, 200);
    });
    context.subscriptions.push({ dispose: () => w.close() });
  }

  const limitsTimer = setInterval(() => {
    lib('limits').refreshIfStale();
    const data = lib('limits').readLimits();
    if (data) for (const w of webviews) w.postMessage({ type: 'limits', data });
  }, 60000);
  context.subscriptions.push({ dispose: () => clearInterval(limitsTimer) });

  tick();
  loadGroups();
  const timer = setInterval(tick, POLL_MS);
  const groupTimer = setInterval(loadGroups, 5000);
  context.subscriptions.push({ dispose: () => clearInterval(groupTimer) });
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}

function html(webview, root) {
  const nonce = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  const v = '?v=' + Date.now();
  const js = webview.asWebviewUri(vscode.Uri.joinPath(root, 'office.js')) + v;
  const css = webview.asWebviewUri(vscode.Uri.joinPath(root, 'office.css')) + v;
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}">
</head><body>
<div id="stats"></div>
<div id="wrap"><canvas id="cv"></canvas><div id="tip"></div></div>
<script nonce="${nonce}" src="${js}"></script>
</body></html>`;
}

function deactivate() {}

module.exports = { activate, deactivate };
