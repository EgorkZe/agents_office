# Agent Office

Every [Claude Code](https://claude.com/claude-code) session as a little pixel person in an office: who is working, who is resting, who is waiting for you.
(Русский: «Офис агентов» — все сессии Claude Code как человечки в офисе.)

The office reads your live Claude Code sessions from `~/.claude/` (read-only) and draws them. Nothing is sent anywhere.

## Requirements
- **macOS** (some features use `osascript`, `sips`, `sandbox-exec`; Linux/Windows are untested)
- **Node.js 18+** (`node -v`)
- **Claude Code** CLI installed and used at least once (`claude`), so `~/.claude/sessions/` exists
- Optional: **VS Code 1.90+** to run it as a panel inside the editor
- Optional: Codex / Kimi CLIs for the "outsourcers" feature; whisper.cpp for voice transcription

## Install

### 1. Get the code
```sh
git clone https://github.com/EgorkZe/agents_office.git
cd agents_office
```
There are no npm dependencies, so no `npm install` is needed.

### 2a. Quick start: in the browser
```sh
node preview.js            # then open http://127.0.0.1:48917
```
Options: `node preview.js [port] [folder] [--lan]`. With `--lan` the office is also reachable from a phone on the same Wi-Fi (a link with an access key is shown in the app).
Keep the terminal open, or run it in the background (`nohup node preview.js &`).

Existing Claude Code sessions also appear as people in the office.

### 2b. As a VS Code extension
```sh
npm i -g @vscode/vsce
vsce package --allow-missing-repository
code --install-extension agent-office-*.vsix
```
Restart VS Code. Open the command palette and run **Agent Office: show** (the office opens in the bottom panel) or **Agent Office: open in a tab**.
Setting: `agentOffice.notifyWaiting` — notify when an agent waits for you.

### 2c. Start automatically on login (optional, macOS)
Create `~/Library/LaunchAgents/local.agent-office.plist` that runs `node /absolute/path/to/agent-office/preview.js` with `RunAtLoad` and `KeepAlive`, then `launchctl load` it.

## First run
With no existing Claude Code sessions or saved office data, the office starts empty, with only the director (you) in the director's room.
Use **«Нанять сотрудника»** to hire employees; enter a project folder and a first task in the hiring form.
Configure the available departments in `~/.agent-office/departments.json`. Department choices do not create rooms or employees; rooms appear when employees join them.

## Configuration
Everything lives in `~/.agent-office/`. Opening the hiring form creates `departments.json` if it is missing:
```json
{
  "rules": "",
  "departments": {
    "Разработка": { "slug": "development", "skills": [] },
    "Дизайн": { "slug": "design", "skills": [] },
    "Маркетинг": { "slug": "marketing", "skills": [] }
  }
}
```
- `departments` — choices in the hiring form and per-department skills. Use `{}` for an empty list.
- `rules` — text added to the `CLAUDE.md` of each department folder (`~/.agent-office/workspace/departments/<slug>`).
- `root`, `skillsLibrary`, `memorySource` — optional paths to move things elsewhere.
- For isolated checks, set both `HOME` to a temporary home (including `.claude`) and `AO_ROOT` to a temporary office data folder. `AO_CLAUDE_BIN` can select a test CLI for hiring; otherwise the app checks standard CLI locations, then `PATH`.

## Update
```sh
git pull          # browser version: just reload the page (the server re-reads files)
```
For the VS Code extension, rebuild and reinstall the `.vsix`.

## Troubleshooting
- **Empty office** — use **«Нанять сотрудника»** to hire your first employee. Existing live sessions from `~/.claude/sessions` also appear automatically.
- **Port busy** — pass another port: `node preview.js 48999`.
- **Tests** — `for t in test/*.js; do node $t; done`.

## Status
Hobby project, macOS-first, UI text is mostly Russian. Issues and PRs welcome.

## License
MIT
