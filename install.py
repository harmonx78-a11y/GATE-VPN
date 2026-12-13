import io
import json
import os
import platform
import shutil
import sys
import urllib.request
import zipfile

EXT_ID = 'ojopihcokcgbeadnkogmcjeebkknlodc'
HOST_NAME = 'com.vlessgate.xray'
WIN = os.name == 'nt'
HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser('~')

ASSETS = {
    ('Windows', 'AMD64'): 'windows-64',
    ('Windows', 'ARM64'): 'windows-arm64-v8a',
    ('Linux', 'x86_64'): 'linux-64',
    ('Linux', 'aarch64'): 'linux-arm64-v8a',
    ('Darwin', 'x86_64'): 'macos-64',
    ('Darwin', 'arm64'): 'macos-arm64-v8a',
}

LINUX_DIRS = [
    '.config/google-chrome', '.config/chromium', '.config/microsoft-edge',
    '.config/BraveSoftware/Brave-Browser', '.config/vivaldi',
]
MAC_DIRS = [
    'Library/Application Support/Google/Chrome', 'Library/Application Support/Chromium',
    'Library/Application Support/Microsoft Edge', 'Library/Application Support/BraveSoftware/Brave-Browser',
]
REGISTRY_KEYS = [
    r'Software\Google\Chrome\NativeMessagingHosts',
    r'Software\Microsoft\Edge\NativeMessagingHosts',
    r'Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
]


def ensure_xray():
    target = os.path.join(HERE, 'bin', 'xray.exe' if WIN else 'xray')
    if os.path.isfile(target):
        print('xray-core: найден в host/bin')
        return
    found = shutil.which('xray')
    if found:
        print(f'xray-core: найден в системе ({found})')
        return
    asset = ASSETS.get((platform.system(), platform.machine()))
    if not asset:
        sys.exit(f'Нет сборки xray для {platform.system()} {platform.machine()}. Положи xray в host/bin вручную.')
    url = f'https://github.com/XTLS/Xray-core/releases/latest/download/Xray-{asset}.zip'
    print(f'xray-core: скачиваю {url}')
    data = urllib.request.urlopen(url, timeout=180).read()
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(os.path.dirname(target))
    if not WIN:
        os.chmod(target, 0o755)
    print('xray-core: установлен в host/bin')


def write_launcher():
    script = os.path.join(HERE, 'host.py')
    if WIN:
        path = os.path.join(HERE, 'host.bat')
        with open(path, 'w') as f:
            f.write(f'@echo off\r\n"{sys.executable}" "{script}"\r\n')
    else:
        path = os.path.join(HERE, 'host.sh')
        with open(path, 'w') as f:
            f.write(f'#!/bin/sh\nexec "{sys.executable}" "{script}"\n')
        os.chmod(path, 0o755)
    return path


def manifest_for(launcher):
    return {
        'name': HOST_NAME,
        'description': 'GATE: запуск xray-core для расширения',
        'path': launcher,
        'type': 'stdio',
        'allowed_origins': [f'chrome-extension://{EXT_ID}/'],
    }


def register(launcher):
    manifest = manifest_for(launcher)
    if WIN:
        import winreg
        path = os.path.join(HERE, f'{HOST_NAME}.json')
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(manifest, f, indent=2)
        for key in REGISTRY_KEYS:
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, f'{key}\\{HOST_NAME}') as handle:
                winreg.SetValue(handle, '', winreg.REG_SZ, path)
        print('Хост зарегистрирован: Chrome, Edge, Brave')
        return

    bases = MAC_DIRS if platform.system() == 'Darwin' else LINUX_DIRS
    targets = [os.path.join(HOME, b) for b in bases if os.path.isdir(os.path.join(HOME, b))]
    if not targets:
        targets = [os.path.join(HOME, bases[0])]
    for base in targets:
        folder = os.path.join(base, 'NativeMessagingHosts')
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, f'{HOST_NAME}.json'), 'w', encoding='utf-8') as f:
            json.dump(manifest, f, indent=2)
        print(f'Хост зарегистрирован: {base}')


def pause():
    if WIN:
        try:
            input('Нажми Enter, чтобы закрыть окно...')
        except EOFError:
            pass


if __name__ == '__main__':
    try:
        ensure_xray()
        register(write_launcher())
        print('Готово. Полностью перезапусти браузер.')
    except SystemExit as exc:
        print(exc)
    except Exception as exc:
        print(f'Ошибка: {exc}')
    pause()
