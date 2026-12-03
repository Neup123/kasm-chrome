#!/usr/bin/env python3
"""Disposable ESR acceptance only: refusal and no forced fallback.

Uses the real Firefox process and X11 window discovery. The ignored-close
case is an injected WM transport control, not a native Firefox veto.
Never run against a live profile or a real user's desktop.
"""
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

HOOK = '/opt/kasm-driver/orderly-shutdown.py'
spec = importlib.util.spec_from_file_location('orderly_shutdown', HOOK)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)


def main():
    assert os.getuid() == 1000
    assert len(hook.parents()) == 1
    pid = hook.parents()[0]
    start = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
    directory = Path('/tmp/kasm-firefox-shutdown-current').read_text().strip()
    hold, receipt = Path(directory, 'hold'), Path(directory, 'exit')
    assert not hold.exists() and not receipt.exists()
    wmctrl = shutil.which('wmctrl')
    assert wmctrl
    windows = []
    for line in hook.run([wmctrl, '-lp']).splitlines():
        fields = line.split(None, 4)
        if len(fields) < 4 or fields[2] != str(pid):
            continue
        wid = fields[0]
        props = hook.run(['xprop', '-id', wid, '_NET_WM_WINDOW_TYPE', 'WM_CLASS'])
        if '_NET_WM_WINDOW_TYPE_NORMAL' in props and re.search(r'WM_CLASS.*"(?:firefox|Firefox|firefox-esr)"', props):
            assert props.splitlines()[0].endswith(' = _NET_WM_WINDOW_TYPE_NORMAL'), props
            windows.append(wid)
    assert windows, 'No real normal Firefox window to use as control'

    def alive():
        assert hook.parents() == [pid]
        assert Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19] == start
        assert not receipt.exists()

    def invoke(env=None):
        result = subprocess.run([sys.executable, HOOK], env=env, text=True,
                                capture_output=True, timeout=20)
        print(result.stdout + result.stderr, end='', flush=True)
        assert result.returncode == 1, result.returncode
        assert 'SHUTDOWN VERIFIED' not in result.stdout
        alive()
        return result.stdout + result.stderr

    def set_type(wid, value):
        subprocess.run(['xprop', '-id', wid, '-f', '_NET_WM_WINDOW_TYPE',
                        '32a', '-set', '_NET_WM_WINDOW_TYPE', value],
                       check=True, timeout=2)
        assert hook.run(['xprop', '-id', wid, '_NET_WM_WINDOW_TYPE']).strip().endswith(' = ' + value)

    # Change only normal-window metadata, never interact with a dialog.
    changed = []
    try:
        for wid in windows:
            changed.append(wid)
            set_type(wid, '_NET_WM_WINDOW_TYPE_DIALOG')
        result = invoke()
        assert 'No verified normal Firefox windows; no close sent' in result
        assert 'SHUTDOWN REQUEST' not in result
        assert not hold.exists()
    finally:
        for wid in changed:
            set_type(wid, '_NET_WM_WINDOW_TYPE_NORMAL')
    print(f'PASS REFUSAL invalid-window pid={pid} windows={windows} no-hold no-exit same-process', flush=True)

    # Forward real enumeration but swallow only normal close requests, to
    # reproduce an ignored WM request without clicking consent or a veto dialog.
    with tempfile.TemporaryDirectory(prefix='ci-ignored-close-') as tmp:
        shim = Path(tmp, 'wmctrl')
        log = Path(tmp, 'requests')
        shim.write_text('#!/bin/sh\n'
                        'if [ "$1" = "-ic" ]; then\n'
                        '  printf "%s\\n" "$2" >> "$CI_CLOSE_LOG"\n'
                        '  exit 0\n'
                        'fi\n'
                        'exec "$CI_REAL_WMCTRL" "$@"\n')
        shim.chmod(0o700)
        env = dict(os.environ, PATH=tmp + ':' + os.environ['PATH'],
                   CI_REAL_WMCTRL=wmctrl, CI_CLOSE_LOG=str(log))
        began = time.monotonic()
        result = invoke(env)
        elapsed = time.monotonic() - began
        assert elapsed >= 8, elapsed
        assert 'Normal window close did not produce verified Firefox exit within 8s; no forced action' in result
        assert hold.read_text() == str(pid)
        assert sorted(log.read_text().splitlines()) == sorted(windows)
        initial = log.read_text()
        second = invoke(env)
        assert 'File exists' in second
        assert log.read_text() == initial, 'Repeated invocation issued another close'
        alive()
        # Explicit test-only reconciliation of our own synthetic hold.
        hold.unlink()
        assert not hold.exists()
    print(f'PASS REFUSAL ignored-close pid={pid} elapsed={elapsed:.3f}s hold-retained duplicate-refused no-exit same-process', flush=True)


if __name__ == '__main__':
    main()
