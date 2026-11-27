# Вписать текст владельца в фоновую сессию Claude через claude attach.
# argv: <claude bin> <jobId> [raw]; текст — из stdin. Код выхода 0 — вписано.
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import time

claude, job = sys.argv[1:3]
raw = len(sys.argv) > 3 and sys.argv[3] == 'raw'
text = sys.stdin.buffer.read()
if not text.strip():
    sys.exit(3)


def start():
    pid, fd = pty.fork()
    if pid == 0:
        os.environ['TERM'] = 'xterm-256color'
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
        try:
            os.execv(claude, [claude, 'attach', job])
        except OSError as error:
            sys.stderr.write(f'attach: exec errno {error.errno}\n')
            os._exit(127)
    return pid, fd


def read_until(fd, timeout, ready=None):
    output = b''
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        remaining = end - time.monotonic()
        readers, _, _ = select.select([fd], [], [], max(0, remaining))
        if not readers:
            break
        try:
            block = os.read(fd, 65536)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            block = b''
        if not block:
            return False, output
        if ready:
            output = (output + block)[-65536:]
            if ready(output):
                return True, output
    return ready is None, output


def attached(output):
    # Первая заставка «Attaching…» сама включает alternate screen.
    # Рабочий экран присылает новую отрисовку уже после заставки.
    start = output.find(b'Attaching')
    if start < 0:
        return False
    frame = output.find(b'\x1b[2J\x1b[H', start)
    if frame < 0:
        return False
    drawn = output[frame + len(b'\x1b[2J\x1b[H'):]
    # Курсор показывается только у поля ввода. На экране вопроса о разрешении он скрыт,
    # поэтому достаточно и заметной отрисовки (17.11: ответы на разрешения не доходили).
    return bool(drawn and (b'\x1b[?25h' in drawn or len(drawn) > 1500))


def close_attach(pid, fd):
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    os.close(fd)
    os.waitpid(pid, os.WNOHANG)


def send(fd, payload):
    tail = memoryview(payload)
    while tail:
        written = os.write(fd, tail)
        tail = tail[written:]


output = b''
for timeout in (8, 10):
    pid, fd = start()
    ready = False
    try:
        ready, output = read_until(fd, timeout, attached)
        if not ready:
            continue
        read_until(fd, 0.7)  # дать экрану дорисоваться
        if raw:
            send(fd, text)
        else:
            send(fd, b'\x1b[200~' + text + b'\x1b[201~')
            read_until(fd, 0.8)
            send(fd, b'\r')
        try:
            if read_until(fd, 1.5)[0]:
                send(fd, b'\x1a')  # Ctrl+Z — отцепиться.
                read_until(fd, 1)
        except OSError:
            pass  # Ввод уже ушёл. Сбой отсоединения не требует повторной отправки.
        sys.exit(0)
    except OSError:
        if ready:
            sys.stderr.write('соединение прервалось во время ввода; проверь сессию перед повтором')
            sys.exit(2)
    finally:
        close_attach(pid, fd)

if b'has exited' in output or b'can\'t start' in output:
    sys.stderr.write('фоновая сессия завершилась до подключения')
elif b'attach: exec errno' in output:
    sys.stderr.write('не удалось запустить команду claude attach')
else:
    sys.stderr.write('attach не дождался рабочего экрана после двух попыток')
sys.exit(2)
