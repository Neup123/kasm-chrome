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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['status', 'command', 'spec'])
    args = parser.parse_args()
    attempted = False
    try:
        base = os.environ['DRIVER_API_URL'].rstrip('/')
        url = urlsplit(base)
        if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError('DRIVER_API_URL must be an HTTPS API base URL.')
        if url.path != '/agent-driver/v1':
            raise ValueError('DRIVER_API_URL must end with /agent-driver/v1.')
        key = Path(os.environ['DRIVER_API_KEY_FILE']).read_text().strip()
        if not key:
            raise ValueError('API key file is empty.')
        if args.operation == 'command':
            body = json.load(sys.stdin)
            if not isinstance(body, dict):
                raise ValueError('Command JSON must be an object.')
            if body.get('id') is None:
                body['id'] = str(uuid.uuid4())
                print('Generated request ID: ' + body['id'], file=sys.stderr, flush=True)
            if not isinstance(body['id'], str) or not body['id']:
                raise ValueError('Command ID must be a nonempty string.')
            data = json.dumps(body).encode()
            endpoint = '/commands'
        else:
            data = None
            endpoint = '/status' if args.operation == 'status' else '/openapi.json'
        request = urllib.request.Request(base + endpoint, data=data,
            headers={'X-API-Key': key, 'Content-Type': 'application/json', 'Accept': 'application/json'})
        opener = urllib.request.build_opener(NoRedirect)
        attempted = True
        try:
            response = opener.open(request, timeout=70)
        except urllib.error.HTTPError as error:
            if error.code in (301,302,303,307,308):
                error.close()
                print('API request refused: unexpected redirect; key was not forwarded.', file=sys.stderr)
                if args.operation == 'command':
                    print('Command outcome may be unknown. Inspect actual state; do not retry under a new ID.', file=sys.stderr)
                return 1
            response = error
        with response:
            result = json.load(response)
            status = response.status
        if not isinstance(result, dict):
            raise ValueError('API returned an invalid response.')
        if args.operation == 'command':
            if type(result.get('ok')) is not bool:
                raise ValueError('API returned an invalid command response.')
            if result['ok']:
                if status != 200 or result.get('id') != body['id'] or 'result' not in result:
                    raise ValueError('API returned an uncorrelated command response.')
            elif (result.get('id') not in (None, body['id']) or
                  not isinstance(result.get('error'), dict)):
                raise ValueError('API returned an invalid error response.')
        elif args.operation == 'status' and status == 200:
            if result.get('ok') is not True or not isinstance(result.get('result'), dict):
                raise ValueError('API returned invalid status diagnostics.')
        print(json.dumps(result, indent=2, ensure_ascii=False))
        if args.operation == 'command' and (status >= 500 or status in (409, 422)):
            print('Command outcome may be unknown. Inspect actual state; do not retry under a new ID.', file=sys.stderr)
        return 0 if status == 200 and result.get('ok', True) else 1
    except (KeyError, OSError, ValueError, urllib.error.URLError, http.client.HTTPException):
        if attempted and args.operation == 'command':
            print('Command outcome may be unknown. Inspect actual state; do not retry under a new ID. No raw network error was printed.', file=sys.stderr)
        else:
            print('API request failed. Check the configured HTTPS URL, mounted key file, request JSON and connection. No secret or raw network error was printed.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
