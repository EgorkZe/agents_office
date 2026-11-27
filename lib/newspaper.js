// «Офисная газета»: Директор (Haiku) собирает выпуск за день из запросов и ответов агентов.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = path.join(os.homedir(), '.agent-office');
const fileFor = () => {
  const d = new Date();
  return path.join(DIR, `newspaper-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`);
};
let busy = false;

function readPaper() {
  try {
    return JSON.parse(fs.readFileSync(fileFor(), 'utf8'));
  } catch {
    return null;
  }
}

// agents: [{ name, nick, digest: { prompts, replies, files, tokens } }]; cb(paper | { error })
function makePaper(agents, claudeBin, cb) {
  if (busy) return cb({ error: 'выпуск уже собирается' });
  const parts = [];
  for (const a of agents) {
    const d = a.digest;
    if (!d || (!d.prompts.length && !d.replies.length)) continue;
    parts.push(
      `### ${a.name}${a.nick ? ' (' + a.nick + ')' : ''}\n` +
        `Запросы владельца:\n${d.prompts.slice(-8).map((p) => '- ' + p.text.replace(/\n+/g, ' ')).join('\n') || '-'}\n` +
        `Ответы агента:\n${d.replies.slice(-3).map((p) => '- ' + p.text.replace(/\n+/g, ' ').slice(0, 500)).join('\n') || '-'}\n` +
        `Правил файлов: ${d.files.length}` +
        (a.thanks && a.thanks.length ? `\nСпасибо от владельца сегодня: ${a.thanks.filter((x) => new Date(x.at).toDateString() === new Date().toDateString()).map((x) => '«' + x.text + '»').join(', ') || '-'}` : '')
    );
  }
  if (!parts.length) return cb({ error: 'сегодня ещё никто не работал' });
  busy = true;
  const prompt = [
    'Ты — Директор офиса ИИ-агентов. Собери короткую весёлую, но точную офисную газету за сегодня по данным ниже.',
    'Ничего не выдумывай: только то, что видно из запросов и ответов. Пиши по-русски, просто, без канцелярита.',
    'Если сотрудник сегодня получил «спасибо» от владельца — обязательно упомяни это в его строке.',
    'Ответь ТОЛЬКО JSON без пояснений и без markdown, по схеме:',
    '{"headline":"заголовок выпуска до 8 слов","items":[{"agent":"имя агента как в данных","line":"что он сделал за день, одно предложение до 25 слов"}],"star":{"agent":"имя","why":"за что сотрудник дня, до 15 слов"}}',
    '',
    parts.join('\n\n'),
  ].join('\n');
  const args = ['-p', '--model', 'claude-haiku-5-5', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--output-format', 'json', prompt];
  let out = '';
  const child = spawn(claudeBin, args, { cwd: os.homedir(), stdio: ['ignore', 'pipe', 'ignore'] });
  require('./director').markService(child);
  const timer = setTimeout(() => child.kill('SIGTERM'), 120000);
  child.stdout.on('data', (d) => (out += d));
  const done = () => {
    clearTimeout(timer);
    busy = false;
    try {
      const res = JSON.parse(out);
      const text = String(res.result || '').replace(/^```(?:json)?\s*|\s*```$/g, '');
      const paper = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      paper.at = Date.now();
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(fileFor(), JSON.stringify(paper));
      cb(paper);
    } catch {
      cb({ error: 'Директор не смог собрать выпуск, попробуй ещё раз' });
    }
  };
  child.on('close', done);
  child.on('error', done);
}

module.exports = { readPaper, makePaper };
