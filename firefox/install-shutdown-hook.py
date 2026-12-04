#!/usr/bin/env python3
"""Adapt the Kasm foreground application loop without replacing its launcher."""
from pathlib import Path

p = Path('/dockerstartup/custom_startup.sh')
s = p.read_text()
old = '        while true\n        do\n'
assert s.count(old) == 1, 'Unsupported Kasm startup loop'
new = '''        umask 077
        shutdown_dir=$(mktemp -d /tmp/kasm-firefox-shutdown.XXXXXXXX)
        printf '%s\\n' "$shutdown_dir" > /tmp/kasm-firefox-shutdown-current
        while true
        do
            if [ -f "$shutdown_dir/hold" ]; then
                sleep 0.2
                continue
            fi
'''
s = s.replace(old, new)
old = '                $START_COMMAND $ARGS $URL\n'
assert s.count(old) == 1, 'Unsupported Kasm foreground launch'
new = '''                rm -f "$shutdown_dir/exit"
                $START_COMMAND $ARGS $URL
                shutdown_rc=$?
                printf '%s\\n' "$shutdown_rc" > "$shutdown_dir/exit"
'''
p.write_text(s.replace(old, new))
