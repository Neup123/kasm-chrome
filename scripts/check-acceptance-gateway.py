# Disposable local Nginx routing probe; synthetic upstreams only.
# Requires Python 3, nginx and openssl; no Docker, deployed access or real secrets.
import base64, hashlib, http.client, http.server, pathlib, socket, ssl, subprocess, tempfile, threading, time

source = (pathlib.Path(__file__).resolve().parents[1] / 'firefox' / 'acceptance-gateway.conf').read_text()
key = 'synthetic-api-key-only'
password = 'synthetic-browser-password-only'
basic = 'Basic ' + base64.b64encode(('kasm_user:' + password).encode()).decode()
seen = []
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self): self.handle_request()
    def do_POST(self): self.handle_request()
    def handle_request(self):
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        seen.append((self.server.role, self.path, self.command, self.headers.get('X-Forwarded-Proto'), self.headers.get('Upgrade'), data))
        status = 200 if self.server.role == 'browser' or self.headers.get('X-API-Key') == key else 401
        self.send_response(status); self.end_headers(); self.wfile.write(self.server.role.encode())

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); return s.getsockname()[1]

def request(p, path, headers=None, method='GET', body=None):
    c = http.client.HTTPConnection('127.0.0.1', p, timeout=4)
    try:
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse(); return r.status, r.read(), r.getheader('WWW-Authenticate')
    finally: c.close()

with tempfile.TemporaryDirectory(prefix='gateway-probe-') as name:
    d = pathlib.Path(name); d.chmod(0o755)
    # Same SSHA representation as the Compose init, synthetic inputs only.
    salt = bytes(range(16)); digest = hashlib.sha1(password.encode() + salt).digest()
    (d/'htpasswd').write_text('kasm_user:{SSHA}' + base64.b64encode(digest + salt).decode() + '\n')
    (d/'htpasswd').chmod(0o444)
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=synthetic-browser','-keyout',str(d/'key.pem'),'-out',str(d/'cert.pem')], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    driver = http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler); driver.role='driver'
    browser = http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler); browser.role='browser'
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain(d/'cert.pem',d/'key.pem'); browser.socket=tls.wrap_socket(browser.socket,server_side=True)
    for srv in (driver,browser): threading.Thread(target=srv.serve_forever,daemon=True).start()
    p1,p2=port(),port()
    replacements={'listen 80;':f'listen 127.0.0.1:{p1};','listen 8081;':f'listen 127.0.0.1:{p2};','http://driver:8080':f'http://127.0.0.1:{driver.server_port}','https://firefox:6901':f'https://127.0.0.1:{browser.server_port}','/run/gateway-auth/htpasswd':str(d/'htpasswd')}
    for old,new in replacements.items():
        assert old in source; source=source.replace(old,new)
    (d/'gateway.conf').write_text(source)
    (d/'nginx.conf').write_text(f'pid {d}/nginx.pid; error_log {d}/error.log; events {{}} http {{ access_log off; include {d}/gateway.conf; }}\n')
    args=['nginx','-p',str(d),'-c',str(d/'nginx.conf')]
    subprocess.run(args+['-t'],check=True)
    proc=subprocess.Popen(args+['-g','daemon off;'])
    count=0
    try:
        for _ in range(50):
            try: request(p1,'/'); break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('gateway did not start')
        def check(p,label,path,headers,status,role=None,upstream=None,method='GET',body=None):
            global count
            before=len(seen); r=request(p,path,headers,method,body)
            assert r[0]==status,(label,r)
            if role is None:
                assert len(seen)==before,(label,seen[before:]); assert r[2] and r[2].startswith('Basic '),(label,r)
            else:
                assert r[1]==role.encode() and len(seen)==before+1,(label,r,seen[before:])
                assert seen[-1][:4]==(role,upstream or path,method,'https'),(label,seen[-1])
                if body is not None: assert seen[-1][5]==body.encode()
                if headers and headers.get('Upgrade'): assert seen[-1][4]==headers['Upgrade']
            count+=1; print(f'PASS listener={1 if p==p1 else 2} {label}: HTTP {status}; upstream={role or "none"}')
        for p in (p1,p2):
            api={'X-API-Key':key}; auth={'Authorization':basic}
            check(p,'root unauthenticated','/',{},401)
            check(p,'API key not browser auth','/',api,401)
            check(p,'browser wrong password','/',{'Authorization':'Basic '+base64.b64encode(b'kasm_user:wrong').decode()},401)
            check(p,'SSHA browser auth','/',auth,200,'browser')
            check(p,'API alias no key','/agent-driver/v1',{},401,'driver','/agent-driver/v1/status')
            check(p,'API alias with key','/agent-driver/v1?probe=1',api,200,'driver','/agent-driver/v1/status?probe=1')
            check(p,'status wrong key','/agent-driver/v1/status',{'X-API-Key':'wrong'},401,'driver')
            check(p,'browser auth not API auth','/agent-driver/v1/status',auth,401,'driver')
            check(p,'status with key','/agent-driver/v1/status',api,200,'driver')
            check(p,'command body forwarding','/agent-driver/v1/commands',api,200,'driver',method='POST',body='{"fixture":true}')
            for path in ('/ws','/fixtures/session','/healthz','/agent-driver/v1evil'):
                check(p,'private path unauth '+path,path,api,401)
                check(p,'private path browser route '+path,path,auth,200,'browser')
            check(p,'browser websocket header routing','/ws',{**auth,'Upgrade':'websocket','Connection':'Upgrade'},200,'browser')
            for path in ('/agent-driver/v1/../../ws','/agent-driver/v1/%2e%2e/%2e%2e/ws','/%77s','//ws'):
                check(p,'normalized private route '+path,path,api,401)
        print(f'PASS total={count}; two loopback listeners; real nginx, synthetic upstreams')
    finally:
        proc.terminate(); proc.wait(timeout=10)
        for srv in (driver,browser): srv.shutdown(); srv.server_close()
