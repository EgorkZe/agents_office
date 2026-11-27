// Жёсткая остановка агента: процесс Claude завершается (как Ctrl+C), разговор остаётся на диске.
// Прервать только текущий шаг снаружи нельзя — это умеет лишь сама вкладка VS Code.
const { execFile } = require('child_process');

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// cb({ ok, stopped, error })
function hardStop(pid, cb) {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return cb({ ok: false, error: 'плохой процесс' });
  // убеждаемся, что это действительно процесс Claude, а не чужой процесс с тем же номером
  execFile('ps', ['-p', String(pid), '-o', 'comm='], { timeout: 3000 }, (err, out) => {
    if (err || !/claude/i.test(String(out))) return cb({ ok: false, error: 'процесс агента не найден' });
    try {
      process.kill(pid, 'SIGINT');
    } catch (e) {
      return cb({ ok: false, error: e.message });
    }
    // вкладка VS Code на SIGINT только обрывает шаг, а процесс живёт — тогда завершаем мягко (SIGTERM)
    setTimeout(() => {
      if (!alive(pid)) return cb({ ok: true, stopped: true });
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
      setTimeout(() => {
        const left = alive(pid);
        cb(left ? { ok: false, stopped: false, error: 'процесс не завершился' } : { ok: true, stopped: true });
      }, 2500);
    }, 2500);
  });
}

const STOP_TEXT =
  'СТОП. Владелец просит остановиться: прекрати текущую работу, не начинай новых шагов и не запускай новых команд. ' +
  'Коротко напиши, на чём остановился и что осталось сделать, и жди указаний.';

module.exports = { hardStop, STOP_TEXT };
