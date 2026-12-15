#!/usr/bin/env python3
"""Disposable CI HTTPS adapter: exercise the unchanged production CLI against the real driver."""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import threading
import time
import uuid


BASE = '/agent-driver/v1'


class FixtureProxy(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def forward(self):
        # No arbitrary forwarding, no browser commands other than the read probe.
        if (self.command, self.path) not in (
            ('GET', BASE + '/status'), ('POST', BASE + '/commands')
        ):
            self.send_error(404)
            return
        body = None
        if self.command == 'POST':
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 4096:
                self.send_error(400)
                return
            body = self.rfile.read(length)
            parsed = json.loads(body)
            if set(parsed) != {'cmd', 'id'} or parsed['cmd'] != 'containers.list':
                self.send_error(403)
                return
        connection = http.client.HTTPConnection('driver', 8080, timeout=65)
        try:
            connection.request(self.command, self.path, body, {
                'X-API-Key': self.headers.get('X-API-Key', ''),
                'Content-Type': 'application/json',
            })
            response = connection.getresponse()
            payload = response.read()
            self.send_response(response.status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        finally:
            connection.close()

    do_GET = forward
    do_POST = forward


def main():
    if os.environ.get('CI') != 'true':
        raise SystemExit('Disposable CI only')
    phase, version = sys.argv[1:3]
    assert phase in ('before', 'after')
    root = Path('/fixture')
    server = ThreadingHTTPServer(('127.0.0.1', 0), FixtureProxy)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(root / 'cert.pem', root / 'tls-key.pem')
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    env = dict(os.environ, DRIVER_API_URL=f'https://127.0.0.1:{server.server_port}{BASE}',
               DRIVER_API_KEY_FILE=str(root / 'key'), SSL_CERT_FILE=str(root / 'cert.pem'),
               NO_PROXY='127.0.0.1', no_proxy='127.0.0.1')

    def cli(*args):
        result = subprocess.run([sys.executable, '/source/client.py', *args], env=env,
                                capture_output=True, text=True, timeout=90)
        if result.returncode:
            raise RuntimeError('Actual Python CLI failed: ' + result.stderr.strip())
        return json.loads(result.stdout)

    try:
        # Poll only the non-consuming status endpoint while Firefox reconnects.
        for _ in range(120):
            try:
                status = cli('status')['result']
                if status['bridge'] == {'state': 'ready', 'extensionVersion': version} and status['pendingCommands'] == 0:
                    break
            except (RuntimeError, OSError, KeyError, ValueError):
                pass
            time.sleep(1)
        else:
            raise RuntimeError('Native Firefox bridge did not become ready')
        if phase == 'before':
            probe_id = str(uuid.uuid4())
            used = status['ledger']['used']
        else:
            receipt = json.loads((root / 'python-probe-before.json').read_text())
            assert receipt['ok'] is True and receipt['phase'] == 'before'
            assert receipt['extensionVersion'] == version
            assert status['ledger']['capacity'] == receipt['capacity']
            probe_id, used = receipt['probeId'], receipt['used']
        # Actual CLI HTTPS validation, key-file handling, JSON transport,
        # exact HTTP duplicate code, and counter checks are all exercised.
        summary = cli('acceptance-' + phase, '--probe-id', probe_id,
                      '--expected-version', version, '--expected-used', str(used))
        assert summary == {'ok': True, 'phase': phase, 'probeId': probe_id,
                           'used': used + 1, 'capacity': status['ledger']['capacity'],
                           'extensionVersion': version}
        print(json.dumps(summary))
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


if __name__ == '__main__':
    main()
