#!/usr/bin/env python3
"""Request normal WM close for the exact configured ESR profile; never force quit.

Only the Kasm session user and explicit local operator invocation are supported.
A failure MUST prevent the caller from proceeding with planned container stop.
"""
import json
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
import time

def run(args):
    return subprocess.check_output(args, text=True, timeout=2)

def selected_profile():
    spec = importlib.util.spec_from_file_location('selector', Path(__file__).with_name('select-esr-profile.py'))
    selector = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(selector)
    args = selector.select('/home/kasm-user', os.environ.get('KASM_FIREFOX_PROFILE', ''),
                           os.environ.get('APP_ARGS', ''), os.environ.get('KASM_ALLOW_DOWNGRADE', '0'))
    return os.fsencode(args.split()[1])

def parents():
    profile = selected_profile()
    matches = []
    for p in Path('/proc').iterdir():
        if not p.name.isdigit():
            continue
        try:
            if p.stat().st_uid != os.getuid():
                continue
            exe = (p/'exe').resolve().name
            args = (p/'cmdline').read_bytes().split(b'\0')
            if exe in ('firefox', 'firefox-bin', 'firefox-esr') and b'-contentproc' not in args:
                if b'-profile' not in args or args[args.index(b'-profile')+1:args.index(b'-profile')+2] != [profile]:
                    raise RuntimeError('Unexpected Firefox parent outside configured profile; refusing')
                matches.append(int(p.name))
        except (OSError, ValueError):
            pass
    return matches

def main():
    if os.getuid() != 1000:
        raise RuntimeError('Expected Kasm session UID 1000')
    root = Path('/tmp/kasm-firefox-shutdown-current').read_text().strip()
    if not re.fullmatch(r'/tmp/kasm-firefox-shutdown\.[A-Za-z0-9]{8}', root):
        raise RuntimeError('Invalid startup receipt directory')
    directory = Path(root)
    if directory.is_symlink() or directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077:
        raise RuntimeError('Invalid startup receipt ownership or mode')
    if (directory/'hold').exists():
        raise RuntimeError('Existing shutdown hold; refusing duplicate close')
    original = parents()
    if len(original) != 1:
        raise RuntimeError('Expected exactly one isolated Firefox parent')
    pid = original[0]
    boot = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
    # Require normal top-level windows owned by the exact parent. No title
    # matching, no input events, no direct dialog close or dismissal.
    windows = []
    for line in run(['wmctrl', '-lp']).splitlines():
        fields = line.split(None, 4)
        if len(fields) < 4 or fields[2] != str(pid):
            continue
        wid = fields[0]
        if not re.fullmatch(r'0x[0-9a-fA-F]+', wid):
            raise RuntimeError('Invalid window identifier')
        props = run(['xprop', '-id', wid, '_NET_WM_WINDOW_TYPE', 'WM_CLASS'])
        if '_NET_WM_WINDOW_TYPE_NORMAL' in props and re.search(r'WM_CLASS.*"(?:firefox|Firefox|firefox-esr)"', props):
            windows.append(wid)
    if not windows:
        raise RuntimeError('No verified normal Firefox windows; no close sent')
    hold = directory/'hold'
    if (directory/'exit').exists():
        raise RuntimeError('Unexpected prior exit receipt; refusing stale success')
    # Single writer: local hook reserves hold, launcher observes it after
    # foreground return. On failure hold remains; operator must reconcile.
    if parents() != original or Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19] != boot:
        raise RuntimeError('Firefox process changed before close; refusing')
    with hold.open('x') as out:
        out.write(str(pid))
    print('SHUTDOWN REQUEST '+json.dumps({'pid':pid,'windows':windows,'requestedMs':time.time_ns()//1000000}),flush=True)
    for wid in windows:
        subprocess.run(['wmctrl','-ic',wid], check=True, timeout=2)
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
        receipt=directory/'exit'
        if receipt.is_file() and not parents() and not Path('/proc',str(pid)).exists():
            code=receipt.read_text().strip()
            if code != '0':
                raise RuntimeError('Firefox foreground exit was not zero')
            print('SHUTDOWN VERIFIED '+json.dumps({'pid':pid,'exit':0,'remainingParents':[],'observedMs':time.time_ns()//1000000}),flush=True)
            return
        time.sleep(.05)
    raise RuntimeError('Normal window close did not produce verified Firefox exit within 8s; no forced action')

if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('SHUTDOWN NOT VERIFIED: '+str(e),file=sys.stderr,flush=True)
        sys.exit(1)
