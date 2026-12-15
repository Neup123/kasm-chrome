#!/usr/bin/env python3
"""Server-side API client. Reads a key file; never accepts keys in CLI arguments."""
import argparse
import http.client
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request
import uuid
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward the API key to a redirect target.


UNKNOWN_OUTCOME = 'Command outcome may be unknown. Inspect actual state; do not retry under a new ID.'


class UnexpectedRedirect(ValueError):
    pass


def configuration():
    base = os.environ['DRIVER_API_URL'].rstrip('/')
    url = urlsplit(base)
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError('DRIVER_API_URL must be an HTTPS API base URL.')
    if url.path != '/agent-driver/v1':
        raise ValueError('DRIVER_API_URL must end with /agent-driver/v1.')
    key = Path(os.environ['DRIVER_API_KEY_FILE']).read_text().strip()
    if not key:
        raise ValueError('API key file is empty.')
    return base, key


def exchange(base, key, operation, body=None):
    data = json.dumps(body).encode() if body is not None else None
    endpoint = {'command': '/commands', 'status': '/status', 'spec': '/openapi.json'}[operation]
    request = urllib.request.Request(base + endpoint, data=data,
        headers={'X-API-Key': key, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    opener = urllib.request.build_opener(NoRedirect)
    try:
        response = opener.open(request, timeout=70)
    except urllib.error.HTTPError as error:
        if error.code in (301,302,303,307,308):
            error.close()
            raise UnexpectedRedirect('Unexpected redirect') from None
        response = error
    with response:
        result = json.load(response)
        status = response.status
    if not isinstance(result, dict):
        raise ValueError('API returned an invalid response.')
    if operation == 'command':
        if type(result.get('ok')) is not bool:
            raise ValueError('API returned an invalid command response.')
        if result['ok']:
            if status != 200 or result.get('id') != body['id'] or 'result' not in result:
                raise ValueError('API returned an uncorrelated command response.')
        elif (not 400 <= status <= 599 or result.get('id') not in (None, body['id']) or
              not isinstance(result.get('error'), dict)):
            raise ValueError('API returned an invalid error response.')
    elif operation == 'status' and status == 200:
        if result.get('ok') is not True or not isinstance(result.get('result'), dict):
            raise ValueError('API returned invalid status diagnostics.')
    return status, result


class ProbeFailure(ValueError):
    """Only fixed, locally authored diagnostic messages may be exposed."""


def valid_ledger_diagnostics(ledger):
    """Validate the existing driver status contract without changing query exit semantics."""
    if not isinstance(ledger, dict):
        return False
    capacity, used, state = ledger.get('capacity'), ledger.get('used'), ledger.get('state')
    if type(capacity) is not int or capacity < 1:
        return False
    if state == 'unavailable':
        return 'used' in ledger and used is None
    if type(used) is not int or used < 0:
        return False
    return (state == 'available' and used < capacity) or (state == 'full' and used >= capacity)


def readiness_check(result, minimum_remaining):
    """Read-only readiness gate; unlike status, returns failure if unsafe to dispatch."""
    bridge = result.get('bridge')
    if not isinstance(bridge, dict) or bridge.get('state') != 'ready':
        return 'Browser bridge is not ready.'
    pending = result.get('pendingCommands')
    if type(pending) is not int or pending != 0:
        return 'Commands are pending or their count is invalid.'
    ledger = result.get('ledger')
    if not valid_ledger_diagnostics(ledger):
        return 'Ledger diagnostics missing or invalid.'
    if ledger['state'] != 'available':
        return 'Ledger is full or unavailable; preserve existing history.'
    if ledger['capacity'] - ledger['used'] < minimum_remaining:
        return 'Ledger headroom is below the requested minimum; arrange a capacity review.'
    return None


def require_probe(condition, message):
    if not condition:
        raise ProbeFailure(message)


def acceptance_probe(request, phase, probe_id, version, expected_used):
    # The only browser command this checker can send is containers.list.
    # State sequence: ready -> known baseline -> probe accepted (before)
    # or prior probe refused (after) -> verified count -> terminal pass.
    # Any unexpected response terminates immediately; no automatic retries.
    def count():
        status, reply = request('status')
        require_probe(status == 200 and reply.get('ok') is True, 'Status request failed')
        result = reply.get('result')
        require_probe(isinstance(result, dict), 'Invalid status result')
        bridge, ledger = result.get('bridge'), result.get('ledger')
        require_probe(isinstance(bridge, dict) and bridge.get('state') == 'ready'
                      and bridge.get('extensionVersion') == version, 'Bridge not ready or version differs')
        require_probe(type(result.get('pendingCommands')) is int
                      and result['pendingCommands'] == 0, 'Pending commands or invalid count')
        require_probe(valid_ledger_diagnostics(ledger) and ledger['state'] == 'available', 'Ledger not available or invalid counters')
        return ledger['used'], ledger['capacity']

    def command(request_id, duplicate=False):
        status, reply = request('command', {'cmd': 'containers.list', 'id': request_id})
        require_probe(reply.get('id') == request_id, 'Probe response ID differs')
        if duplicate:
            error = reply.get('error')
            require_probe(status == 409 and reply.get('ok') is False and isinstance(error, dict)
                          and error.get('code') == 'DUPLICATE_ID', 'Expected exact duplicate rejection')
        else:
            require_probe(status == 200 and reply.get('ok') is True and isinstance(reply.get('result'), list),
                          'Read probe did not succeed')

    require_probe(phase in ('before', 'after'), 'Invalid acceptance phase')
    baseline, capacity = count()
    require_probe(baseline == expected_used, 'Unexpected ledger baseline; keep clients quiesced')
    # Leave capacity for normal operations; before must also leave room for after.
    required_headroom = 3 if phase == 'before' else 2
    require_probe(capacity - baseline >= required_headroom, 'Insufficient ledger headroom for acceptance; arrange capacity review')
    if phase == 'before':
        print('Probe ID: ' + probe_id, file=sys.stderr, flush=True)
        command(probe_id)
        require_probe(count() == (baseline + 1, capacity), 'Acceptance counter did not increase by one')
    else:
        require_probe(baseline > 0, 'No retained ledger history')
        command(probe_id, duplicate=True)
        require_probe(count() == (baseline, capacity), 'Duplicate consumed capacity')
        fresh_id = str(uuid.uuid4())
        print('Fresh probe ID: ' + fresh_id, file=sys.stderr, flush=True)
        command(fresh_id)
        require_probe(count() == (baseline + 1, capacity), 'Fresh acceptance counter did not increase by one')
    return {'ok': True, 'phase': phase, 'probeId': probe_id,
            'used': baseline + 1, 'capacity': capacity, 'extensionVersion': version}


def run_acceptance(args):
    try:
        require_probe(args.probe_id is not None and str(uuid.UUID(args.probe_id)) == args.probe_id,
                      'Supply a canonical UUID probe ID')
        require_probe(args.expected_version is not None and args.expected_used is not None
                      and args.expected_used >= 0, 'Specify expected version and ledger usage')
        base, key = configuration()
        result = acceptance_probe(lambda operation, body=None: exchange(base, key, operation, body),
                                  args.operation.removeprefix('acceptance-'), args.probe_id,
                                  args.expected_version, args.expected_used)
        print(json.dumps(result, indent=2))
        return 0
    except ProbeFailure as error:
        print('Acceptance refused: ' + str(error) + '. Keep clients quiesced; inspect ledger and probe ID before any new request.', file=sys.stderr)
        return 1
    except (KeyError, OSError, ValueError, urllib.error.URLError, http.client.HTTPException):
        print('Acceptance failed. Keep clients quiesced; inspect ledger and probe ID before any new request. No raw response or secret was printed.', file=sys.stderr)
        return 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['status', 'readiness', 'command', 'spec', 'acceptance-before', 'acceptance-after'])
    parser.add_argument('--probe-id')
    parser.add_argument('--expected-version')
    parser.add_argument('--expected-used', type=int)
    parser.add_argument('--minimum-remaining', type=int, default=None)
    args = parser.parse_args()
    minimum_remaining = getattr(args, 'minimum_remaining', None)
    if minimum_remaining is not None and (args.operation != 'readiness' or minimum_remaining < 1):
        parser.error('--minimum-remaining requires readiness and a positive integer')
    if args.operation.startswith('acceptance-'):
        return run_acceptance(args)
    if any(value is not None for value in (args.probe_id, args.expected_version, args.expected_used)):
        parser.error('Acceptance options require an acceptance operation')
    attempted = False
    try:
        base, key = configuration()
        if args.operation == 'command':
            body = json.load(sys.stdin)
            if not isinstance(body, dict):
                raise ValueError('Command JSON must be an object.')
            if body.get('id') is None:
                body['id'] = str(uuid.uuid4())
                print('Generated request ID: ' + body['id'], file=sys.stderr, flush=True)
            if not isinstance(body['id'], str) or not body['id']:
                raise ValueError('Command ID must be a nonempty string.')
            print('Request ID: ' + json.dumps(body['id'], ensure_ascii=True), file=sys.stderr, flush=True)
        else:
            body = None
        attempted = True
        try:
            status, result = exchange(base, key, 'status' if args.operation == 'readiness' else args.operation, body)
        except UnexpectedRedirect:
            print('API request refused: unexpected redirect; key was not forwarded.', file=sys.stderr)
            if args.operation == 'command':
                print(UNKNOWN_OUTCOME, file=sys.stderr)
            return 1
        print(json.dumps(result, indent=2, ensure_ascii=False))
        if args.operation == 'readiness':
            if status != 200 or result.get('ok') is not True:
                print('Readiness refused: status request failed.', file=sys.stderr)
                return 1
            reason = readiness_check(result['result'], minimum_remaining or 1)
            if reason:
                print('Readiness refused: ' + reason + ' Stop new commands; reconcile uncertain outcomes before resuming.', file=sys.stderr)
                return 1
            return 0
        if args.operation == 'command' and result['ok'] is False:
            print(UNKNOWN_OUTCOME, file=sys.stderr)
        elif args.operation == 'status' and status == 200:
            ledger = result['result'].get('ledger')
            if not isinstance(ledger, dict):
                print('Ledger diagnostics missing; durable replay protection is not confirmed.', file=sys.stderr)
            elif not valid_ledger_diagnostics(ledger):
                print('Ledger diagnostics invalid. Stop new commands; durable replay protection is not confirmed.', file=sys.stderr)
            elif ledger['state'] == 'full':
                print('Ledger full. Stop new commands; arrange a capacity review. Do not delete the ledger.', file=sys.stderr)
            elif ledger['state'] == 'unavailable':
                print('Ledger unavailable. Stop new commands; investigate the existing volume. Do not reset it.', file=sys.stderr)
        return 0 if status == 200 and result.get('ok', True) else 1
    except (KeyError, OSError, ValueError, urllib.error.URLError, http.client.HTTPException):
        if attempted and args.operation == 'command':
            print(UNKNOWN_OUTCOME + ' No raw network error was printed.', file=sys.stderr)
        else:
            print('API request failed. Check the configured HTTPS URL, mounted key file, request JSON and connection. No secret or raw network error was printed.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
