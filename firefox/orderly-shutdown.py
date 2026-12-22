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

def process_snapshot():
    """Only numeric process lineage and matching profile flags; no argv logging."""
    profile = selected_profile()
    lineage = {}
    browsers = {}
    for p in Path('/proc').iterdir():
        if not p.name.isdigit():
            continue
        try:
            pid = int(p.name)
            fields = (p/'stat').read_text().rsplit(')', 1)[1].split()
            lineage[pid] = int(fields[1])
            if p.stat().st_uid != os.getuid():
                continue
            exe = (p/'exe').resolve(strict=True).name
            if exe not in ('firefox', 'firefox-bin', 'firefox-esr'):
                continue
            args = (p/'cmdline').read_bytes().split(b'\0')
            explicit = b'-profile' in args
            exact = explicit and args[args.index(b'-profile')+1:args.index(b'-profile')+2] == [profile]
            browsers[pid] = (exact, explicit, b'-contentproc' in args)
        except (OSError, ValueError, IndexError):
            pass
    return lineage, browsers

def select_parent(lineage, browsers):
    matches = [pid for pid, (exact, _, child) in browsers.items() if exact and not child]
    if len(matches) != 1:
        raise RuntimeError('Expected exactly one Firefox parent with the configured profile')
    parent = matches[0]
    for pid in browsers:
        if pid == parent:
            continue
        # Firefox also has native helpers without -contentproc. Do not equate
        # executable name with browser parent; require actual ancestry.
        current, visited = pid, set()
        while current != parent and current not in visited and current in lineage:
            visited.add(current)
            current = lineage[current]
        if current != parent:
            raise RuntimeError('Unexpected independent Firefox process; refusing (pid=%d ppid=%d)' %
                               (pid, lineage.get(pid, -1)))
    return parent

def parents():
    lineage, browsers = process_snapshot()
    return [select_parent(lineage, browsers)]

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
    # The bridge can become ready before the window manager publishes its
    # normal-window properties. Wait briefly without weakening ownership.
    deadline = time.monotonic() + 5
    while True:
        if parents() != original or Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19] != boot:
            raise RuntimeError('Firefox process changed while waiting for windows; refusing')
        windows = []
        owned_count = 0
        type_count = 0
        for line in run(['wmctrl', '-lp']).splitlines():
            fields = line.split(None, 4)
            if len(fields) < 4 or fields[2] != str(pid):
                continue
            owned_count += 1
            wid = fields[0]
            if not re.fullmatch(r'0x[0-9a-fA-F]+', wid):
                raise RuntimeError('Invalid window identifier')
            props = run(['xprop', '-id', wid, '_NET_WM_WINDOW_TYPE', 'WM_CLASS'])
            normal = '_NET_WM_WINDOW_TYPE_NORMAL' in props
            type_count += int(normal)
            # The exact verified Firefox executable, profile, parent PID and
            # normal window type establish identity. WM_CLASS is a configurable
            # application label, not a process identity or security boundary.
            if normal:
                windows.append(wid)
        if windows:
            break
        if time.monotonic() >= deadline:
            raise RuntimeError('No verified normal Firefox windows; no close sent (owned=%d normal=%d)' % (owned_count, type_count))
        time.sleep(.1)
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
        if receipt.is_file() and not process_snapshot()[1] and not Path('/proc',str(pid)).exists():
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
