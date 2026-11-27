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

Start a few Claude Code sessions (`claude` in any project folder): each one appears as a person in the office.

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

## Configuration
Everything lives in `~/.agent-office/`. On first run `departments.json` is created:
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
- `departments` — the rooms in the office and per-department skills.
- `rules` — text added to the `CLAUDE.md` of each department folder (`~/.agent-office/workspace/departments/<slug>`).
- `root`, `skillsLibrary`, `memorySource` — optional paths to move things elsewhere.

## Update
```sh
git pull          # browser version: just reload the page (the server re-reads files)
```
For the VS Code extension, rebuild and reinstall the `.vsix`.

## Troubleshooting
- **Empty office** — no live sessions: start `claude` in a terminal. Check `ls ~/.claude/sessions`.
- **Port busy** — pass another port: `node preview.js 48999`.
- **Tests** — `for t in test/*.js; do node $t; done`.

## Status
Hobby project, macOS-first, UI text is mostly Russian. Issues and PRs welcome.

## License
MIT
