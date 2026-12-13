import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import time

WIN = os.name == 'nt'
HOME = os.path.dirname(os.path.abspath(__file__))
RUN = os.path.join(HOME, 'run')
CONFIG = os.path.join(RUN, 'config.json')
PIDFILE = os.path.join(RUN, 'xray.pid')
LOG = os.path.join(RUN, 'xray.log')
NO_WINDOW = 0x08000000

os.makedirs(RUN, exist_ok=True)

if WIN:
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)


def read_message():
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        return None
    size = struct.unpack('<I', head)[0]
    return json.loads(sys.stdin.buffer.read(size).decode('utf-8'))


def write_message(payload):
    data = json.dumps(payload).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


def find_xray():
    local = os.path.join(HOME, 'bin', 'xray.exe' if WIN else 'xray')
    return local if os.path.isfile(local) else shutil.which('xray')


def read_pid():
    try:
        with open(PIDFILE) as f:
            return int(f.read().strip())
    except (OSError, ValueError):
        return None


def is_xray(pid):
    if WIN:
        out = subprocess.run(
            ['tasklist', '/FI', f'PID eq {pid}', '/FO', 'CSV', '/NH'],
            capture_output=True, text=True, creationflags=NO_WINDOW
        ).stdout.lower()
        return 'xray' in out
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    out = subprocess.run(['ps', '-p', str(pid), '-o', 'comm='], capture_output=True, text=True).stdout.lower()
    return 'xray' in out


def kill(pid):
    if WIN:
        subprocess.run(['taskkill', '/PID', str(pid), '/F', '/T'], capture_output=True, creationflags=NO_WINDOW)
        return
    os.kill(pid, signal.SIGTERM)
    for _ in range(20):
        time.sleep(0.1)
        if not is_xray(pid):
            return
    os.kill(pid, signal.SIGKILL)


def stop():
    pid = read_pid()
    if pid and is_xray(pid):
        kill(pid)
    try:
        os.remove(PIDFILE)
    except OSError:
        pass


def port_open(port):
    try:
        socket.create_connection(('127.0.0.1', port), 0.2).close()
        return True
    except OSError:
        return False


def log_tail():
    try:
        with open(LOG, encoding='utf-8', errors='replace') as f:
            return f.read()[-240:].strip()
    except OSError:
        return ''


def start(message):
    xray = find_xray()
    if not xray:
        return {'ok': False, 'code': 'XRAY_MISSING'}
    port = int(message.get('port', 10808))
    stop()
    with open(CONFIG, 'w', encoding='utf-8') as f:
        json.dump(message['config'], f)

    flags = {'creationflags': 0x00000008 | 0x00000200 | NO_WINDOW} if WIN else {'start_new_session': True}
    with open(LOG, 'wb') as log:
        proc = subprocess.Popen(
            [xray, 'run', '-c', CONFIG],
            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
            cwd=os.path.dirname(xray), **flags
        )
    with open(PIDFILE, 'w') as f:
        f.write(str(proc.pid))

    deadline = time.time() + 5
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        if port_open(port):
            time.sleep(0.3)
            if proc.poll() is None:
                return {'ok': True, 'pid': proc.pid}
            break
        time.sleep(0.1)

    error = log_tail() or 'xray завершился сразу после запуска'
    stop()
    return {'ok': False, 'code': 'FAILED', 'error': error}


def status():
    pid = read_pid()
    return {'ok': True, 'running': bool(pid and is_xray(pid)), 'pid': pid}


def handle(message):
    cmd = message.get('cmd')
    if cmd == 'ping':
        path = find_xray()
        return {'ok': True, 'xray': bool(path), 'path': path}
    if cmd == 'start':
        return start(message)
    if cmd == 'stop':
        stop()
        return {'ok': True}
    if cmd == 'status':
        return status()
    return {'ok': False, 'error': 'unknown command'}


def main():
    while True:
        message = read_message()
        if message is None:
            break
        try:
            write_message(handle(message))
        except Exception as exc:
            write_message({'ok': False, 'error': str(exc)})


if __name__ == '__main__':
    main()
