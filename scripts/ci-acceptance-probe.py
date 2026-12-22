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

    def invoke(*args, environment=None):
        return subprocess.run([sys.executable, '/source/client.py', *args], env=env if environment is None else environment,
                              capture_output=True, text=True, timeout=90)

    def cli(*args):
        result = invoke(*args)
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
        # Exercise the actual readiness gate through HTTPS on both sides
        # of recreation. No command dispatch is necessary for either result.
        ledger = status['ledger']
        remaining = ledger['capacity'] - ledger['used']
        assert remaining > 0
        assert cli('readiness', '--minimum-remaining', str(remaining))['result'] == status
        refused = invoke('readiness', '--minimum-remaining', str(remaining + 1))
        assert refused.returncode == 1
        assert json.loads(refused.stdout)['result'] == status
        assert 'Ledger headroom is below the requested minimum' in refused.stderr
        assert cli('status')['result']['ledger'] == ledger
        print('PASS: actual Python readiness gate checks exact headroom without consuming ledger; phase=' + phase,
              file=sys.stderr)
        if phase == 'before':
            # Real HTTPS negative controls: an untrusted certificate and an
            # incorrect API key must both fail without consuming ledger IDs.
            untrusted = dict(env)
            untrusted.pop('SSL_CERT_FILE', None)
            untrusted.pop('SSL_CERT_DIR', None)
            bad_tls = invoke('status', environment=untrusted)
            assert bad_tls.returncode == 1 and not bad_tls.stdout.strip()
            wrong_key_path = '/tmp/ci-acceptance-invalid-key-' + uuid.uuid4().hex
            try:
                fd = os.open(wrong_key_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                with os.fdopen(fd, 'w') as stream:
                    stream.write(uuid.uuid4().hex)
                denied = invoke('status', environment=dict(env, DRIVER_API_KEY_FILE=wrong_key_path))
                assert denied.returncode == 1
                rejection = json.loads(denied.stdout)
                assert rejection['ok'] is False and rejection['error']['code'] == 'UNAUTHORIZED'
            finally:
                Path(wrong_key_path).unlink(missing_ok=True)
            assert cli('status')['result']['ledger'] == status['ledger']
            print('PASS: actual Python CLI refuses untrusted TLS and wrong API key; ledger unchanged', file=sys.stderr)
            # A deliberately incorrect baseline must refuse before dispatch.
            invalid = invoke('acceptance-before', '--probe-id', str(uuid.uuid4()),
                             '--expected-version', version, '--expected-used',
                             str(status['ledger']['used'] + 1))
            assert invalid.returncode == 1 and not invalid.stdout.strip()
            assert 'Unexpected ledger baseline' in invalid.stderr
            assert cli('status')['result']['ledger'] == status['ledger']
            print('PASS: actual Python CLI refuses incorrect baseline; ledger unchanged', file=sys.stderr)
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
