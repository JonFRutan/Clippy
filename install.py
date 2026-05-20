#!/usr/bin/env python3
"""
Clippy installer — Windows and Linux.

  python install.py          # install / re-install
  python install.py --stop   # stop and remove auto-start
"""

import argparse
import os
import platform
import shutil
import subprocess
import sys
import venv

WINDOWS   = platform.system() == 'Windows'
IS_FROZEN = getattr(sys, 'frozen', False)   # True when bundled with PyInstaller

# ── Paths ─────────────────────────────────────────────────────────────────────

if IS_FROZEN:
    BUNDLE_DIR  = sys._MEIPASS
    INSTALL_DIR = (
        os.path.join(os.environ.get('APPDATA', os.path.expanduser('~')), 'Clippy')
        if WINDOWS else
        os.path.expanduser('~/.local/share/clippy')
    )
else:
    BUNDLE_DIR  = os.path.dirname(os.path.abspath(__file__))
    INSTALL_DIR = os.path.dirname(os.path.abspath(__file__))

VENV_DIR   = os.path.join(INSTALL_DIR, '.venv')
SERVER_DIR = os.path.join(INSTALL_DIR, 'server')
SERVER_PY  = os.path.join(SERVER_DIR, 'server.py')
EXT_DIR    = os.path.join(INSTALL_DIR, 'extension')

_scripts   = 'Scripts' if WINDOWS else 'bin'
_pyexe     = 'python.exe' if WINDOWS else 'python'
_pypwexe   = 'pythonw.exe' if WINDOWS else 'python'   # pythonw = no console on Windows
PYTHON_EXE  = os.path.join(VENV_DIR, _scripts, _pyexe)
PYTHONW_EXE = os.path.join(VENV_DIR, _scripts, _pypwexe)
PIP_EXE     = os.path.join(VENV_DIR, _scripts, 'pip.exe' if WINDOWS else 'pip')

TASK_NAME  = 'Clippy'
SVC_NAME   = 'clippy.service'
SVC_DIR    = os.path.expanduser('~/.config/systemd/user')

# imageio-ffmpeg ships a bundled ffmpeg binary in its wheel — no system install needed.
PIP_PKGS   = ['flask', 'flask-cors', 'yt-dlp', 'imageio-ffmpeg']

# ── Helpers ───────────────────────────────────────────────────────────────────

def run(cmd: list, **kw) -> subprocess.CompletedProcess:
    print(f'  $ {" ".join(str(c) for c in cmd)}')
    return subprocess.run(cmd, check=True, **kw)


def ask(prompt: str, default_yes: bool = True) -> bool:
    hint = '[Y/n]' if default_yes else '[y/N]'
    try:
        ans = input(f'{prompt} {hint} ').strip().lower()
        if not ans:
            return default_yes
        return ans in ('y', 'yes')
    except (EOFError, KeyboardInterrupt):
        print()
        return False

# ── Step 0: extract PyInstaller bundle ────────────────────────────────────────

def extract_bundle():
    """Copy server + extension from the PyInstaller temp dir to a stable location."""
    if not IS_FROZEN:
        return
    print(f'Installing Clippy to {INSTALL_DIR} …')
    os.makedirs(INSTALL_DIR, exist_ok=True)
    for subdir in ('server', 'extension'):
        src = os.path.join(BUNDLE_DIR, subdir)
        dst = os.path.join(INSTALL_DIR, subdir)
        if os.path.exists(dst):
            shutil.rmtree(dst)
        shutil.copytree(src, dst)
    print()

# ── Step 1: Python venv + packages ────────────────────────────────────────────

def make_venv() -> bool:
    print('Clippy needs a few Python packages:')
    for pkg in PIP_PKGS:
        print(f'  • {pkg}')
    print()
    if not ask('Install them now?'):
        print('Skipped — the server will not work without these packages.\n')
        return False
    print(f'\nCreating Python environment in {VENV_DIR} …')
    venv.create(VENV_DIR, with_pip=True, clear=False)
    run([PIP_EXE, 'install', '-q', '--upgrade', 'pip'])
    run([PIP_EXE, 'install', '-q'] + PIP_PKGS)
    print()
    return True

# ── Step 2: auto-start ────────────────────────────────────────────────────────

def setup_windows_autostart():
    # pythonw.exe suppresses the console window when launched at login.
    cmd_str = f'"{PYTHONW_EXE}" "{SERVER_PY}"'
    run([
        'schtasks', '/create',
        '/tn', TASK_NAME,
        '/tr', cmd_str,
        '/sc', 'onlogon',
        '/ru', os.environ.get('USERNAME', ''),
        '/f',
    ])
    run(['schtasks', '/run', '/tn', TASK_NAME])
    print()
    print('  Clippy server is now running and will start automatically at login.')


def setup_linux_autostart():
    unit = f"""\
[Unit]
Description=Clippy yt-dlp clip server
After=network-online.target

[Service]
ExecStart={PYTHON_EXE} {SERVER_PY}
Restart=on-failure
RestartSec=5
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=default.target
"""
    os.makedirs(SVC_DIR, exist_ok=True)
    unit_path = os.path.join(SVC_DIR, SVC_NAME)
    with open(unit_path, 'w') as f:
        f.write(unit)
    print(f'Wrote {unit_path}')
    run(['systemctl', '--user', 'daemon-reload'])
    run(['systemctl', '--user', 'enable', SVC_NAME])
    run(['systemctl', '--user', 'start',  SVC_NAME])
    result = subprocess.run(
        ['systemctl', '--user', 'is-active', SVC_NAME],
        capture_output=True, text=True,
    )
    status = result.stdout.strip()
    print(f'\n  {"✓  Clippy server is running!" if status == "active" else "⚠  Service may not have started — check: systemctl --user status clippy"}')


def setup_autostart():
    if not os.path.isfile(PYTHON_EXE):
        print('⚠  Python environment not found — skipping auto-start setup.')
        return
    if WINDOWS:
        setup_windows_autostart()
    else:
        setup_linux_autostart()

# ── Step 3: remove ────────────────────────────────────────────────────────────

def remove_windows_autostart():
    for cmd in (
        ['schtasks', '/end',    '/tn', TASK_NAME],
        ['schtasks', '/delete', '/tn', TASK_NAME, '/f'],
    ):
        try:
            run(cmd)
        except subprocess.CalledProcessError:
            pass
    print('Clippy auto-start removed.')


def remove_linux_autostart():
    for action in ('stop', 'disable'):
        try:
            run(['systemctl', '--user', action, SVC_NAME])
        except subprocess.CalledProcessError:
            pass
    print('Clippy service stopped and disabled.')


def remove_autostart():
    if WINDOWS:
        remove_windows_autostart()
    else:
        remove_linux_autostart()

# ── Final instructions ─────────────────────────────────────────────────────────

def print_instructions():
    print()
    print('Load the Chrome extension:')
    print('  1. Open  chrome://extensions/')
    print('  2. Enable Developer mode  (top-right toggle)')
    print('  3. Click "Load unpacked" and select:')
    print(f'       {EXT_DIR}')
    print()
    if WINDOWS:
        print('Server management:')
        print(f'  schtasks /query /tn {TASK_NAME}    # check status')
        print(f'  schtasks /end   /tn {TASK_NAME}    # stop')
        print(f'  schtasks /run   /tn {TASK_NAME}    # start')
        print( '  python install.py --stop            # remove auto-start')
    else:
        print('Server management:')
        print('  systemctl --user status  clippy')
        print('  systemctl --user restart clippy')
        print('  journalctl --user -u clippy -f')
        print('  python install.py --stop')

# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description='Clippy installer')
    parser.add_argument('--stop', action='store_true', help='Stop and remove auto-start')
    args = parser.parse_args()

    print('=== Clippy installer ===\n')

    if args.stop:
        remove_autostart()
    else:
        extract_bundle()
        make_venv()
        setup_autostart()
        print_instructions()
        print('\nThe Clippy server will start automatically at every login.')

    if IS_FROZEN:
        print()
        input('Press Enter to close…')


if __name__ == '__main__':
    main()
