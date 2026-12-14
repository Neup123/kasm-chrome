'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {readCredentials}=require('../scripts/amo-credentials');
const {authenticationReason,signingDiagnostic}=require('../scripts/signing-diagnostics');
const {checkAuthentication}=require('../scripts/amo-auth-check');
const issuer='user:123456:789',secret='aB'.repeat(32);
const credentials={issuer,secret};

test('AMO credential preflight trims outer whitespace only, preserves case, rejects malformed or missing values safely',()=>{
  assert.deepEqual(readCredentials({AMO_JWT_ISSUER:' '+issuer+'\r\n',AMO_JWT_SECRET:secret+'\n'}),{...credentials,trimmed:true});
  assert.deepEqual(readCredentials({AMO_JWT_ISSUER:issuer,AMO_JWT_SECRET:secret}),{...credentials,trimmed:false});
  for(const [key,value] of [['ISSUER','"'+issuer+'"'],['ISSUER','eyJ.invalid.token'],['ISSUER','user:123 456:789'],['SECRET','"'+secret+'"'],['SECRET',secret.slice(1)],['SECRET',secret.slice(0,32)+' '+secret.slice(32)],['SECRET',''],['ISSUER','']]){
    const env={AMO_JWT_ISSUER:issuer,AMO_JWT_SECRET:secret,['AMO_JWT_'+key]:value};
    assert.throws(()=>readCredentials(env),e=>!e.message.includes(secret)&&!e.message.includes(issuer)&&/AMO_CREDENTIAL_INPUT_INVALID|Signing blocked/.test(e.message));
  }
});
test('AMO authentication diagnostic retains only exact known reason codes and never raw body',()=>{
  const reasons=[
    ['Unknown JWT iss (issuer).','UNKNOWN_ISSUER'],
    ['Error decoding signature.','SIGNATURE_DECODE_FAILED'],
    ['User has not read developer agreement.','DEVELOPER_AGREEMENT_REQUIRED'],
    ['User account is disabled.','ACCOUNT_DISABLED'],
    ['JWT exp (expiration) is too long.','TOKEN_LIFETIME'],
    ['Signature has expired.','SIGNATURE_EXPIRED']
  ];
  for(const [detail,code] of reasons){
    const body=JSON.stringify({detail,private:secret,issuer},null,2);
    assert.equal(authenticationReason(body),code);
    const line=signingDiagnostic({status:1,stderr:'WebExtError: Upload failed: Unauthorized\n'+body+'\n    at private/path'},17);
    assert.match(line,new RegExp('auth_reason='+code+'$'));
    assert.ok(!line.includes(secret)&&!line.includes(issuer)&&!line.includes(detail));
  }
  for(const body of ['not json',JSON.stringify({detail:secret}),JSON.stringify({detail:['Unknown JWT iss (issuer).']}),JSON.stringify({detail:'Unknown JWT iss (issuer).',private:'x'.repeat(17000)})])assert.equal(authenticationReason(body),'UNCLASSIFIED');
});
test('read-only check uses the real pinned web-ext JWT signer, exact AMO host, GET, and never follows redirects',async()=>{
  let calls=0;
  const result=await checkAuthentication(credentials,{fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,'https://addons.mozilla.org/api/v5/addons/upload/?page_size=1');
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.body,undefined);
    assert.ok(options.signal instanceof AbortSignal);
    const [scheme,jwt]=options.headers.Authorization.split(' ');
    assert.equal(scheme,'JWT');
    const [h,p,s]=jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(h,'base64url')).alg,'HS256');
    const payload=JSON.parse(Buffer.from(p,'base64url'));
    assert.equal(payload.iss,issuer);assert.ok(Math.abs(payload.iat-Math.floor(Date.now()/1000))<10);
    assert.ok(payload.exp>payload.iat&&payload.exp-payload.iat<=300);
    assert.equal(s,crypto.createHmac('sha256',secret).update(h+'.'+p).digest('base64url'));
    return new Response(JSON.stringify({results:[{private:secret}]}),{status:200});
  }});
  assert.equal(calls,1);
  assert.deepEqual(result,{ok:true,line:'AMO_AUTH_CHECK http=200 result=AUTHENTICATED_UPLOAD_LIST'});
});
test('read-only check reports rejection safely, bounds bodies and suppresses transport errors',async()=>{
  for(const [status,body,reason] of [[401,JSON.stringify({detail:'Unknown JWT iss (issuer).',private:secret}),'UNKNOWN_ISSUER'],[403,JSON.stringify({detail:'User has not read developer agreement.'}),'DEVELOPER_AGREEMENT_REQUIRED'],[401,'x'.repeat(17000),'UNCLASSIFIED'],[503,secret,'UNCLASSIFIED']]){
    const r=await checkAuthentication(credentials,{fetchImpl:async()=>new Response(body,{status})});
    assert.equal(r.ok,false);assert.equal(r.line,'AMO_AUTH_CHECK http='+status+' result=REJECTED auth_reason='+reason);
  }
  const r=await checkAuthentication(credentials,{fetchImpl:async()=>{throw Error(secret);}});
  assert.deepEqual(r,{ok:false,line:'AMO_AUTH_CHECK http=unknown result=LOCAL_OR_TRANSPORT_FAILURE'});
});

test('safe shape report uses only fixed categories, counts and flags, even for malformed inputs',()=>{
  const reports=[];
  const report=line=>reports.push(line);
  const env={AMO_JWT_ISSUER:' '+issuer+'\r\n',AMO_JWT_SECRET:secret+'\n'};
  assert.deepEqual(readCredentials(env,{report}),{...credentials,trimmed:true});
  assert.equal(reports.pop(),'AMO_CREDENTIAL_SHAPE issuer_prefix_class=AMO_USER issuer_raw_length=18 issuer_trimmed_length=15 issuer_outer_whitespace=true issuer_internal_whitespace=false issuer_format_valid=true secret_class=HEX secret_raw_length=65 secret_trimmed_length=64 secret_outer_whitespace=true secret_internal_whitespace=false secret_format_valid=true');
  const malformed=[
    ['eyJ.synthetic.jwt',secret,'JWT_LIKE','HEX'],
    ['not-an-issuer-private',secret,'OTHER','HEX'],
    ['user:12 34:56','malformed-secret-private','AMO_USER','OTHER'],
    ['',secret,'EMPTY','HEX'],
    [issuer,'','AMO_USER','EMPTY']
  ];
  for(const [i,s,prefix,kind] of malformed){
    assert.throws(()=>readCredentials({AMO_JWT_ISSUER:i,AMO_JWT_SECRET:s},{report}));
    const line=reports.pop();
    assert.match(line,new RegExp('issuer_prefix_class='+prefix+' '));
    assert.match(line,new RegExp('secret_class='+kind+' '));
    for(const value of [i,s,issuer,secret])if(value)assert.ok(!line.includes(value));
    assert.match(line,/^AMO_CREDENTIAL_SHAPE issuer_prefix_class=(EMPTY|AMO_USER|JWT_LIKE|OTHER) issuer_raw_length=\d+ issuer_trimmed_length=\d+ issuer_outer_whitespace=(true|false) issuer_internal_whitespace=(true|false) issuer_format_valid=(true|false) secret_class=(EMPTY|HEX|OTHER) secret_raw_length=\d+ secret_trimmed_length=\d+ secret_outer_whitespace=(true|false) secret_internal_whitespace=(true|false) secret_format_valid=(true|false)$/);
  }
  assert.equal(reports.length,0);
});

test('both actual entrypoints emit safe shape before rejecting invalid inputs',()=>{
  const {spawnSync}=require('node:child_process');
  const path=require('node:path');
  const root=path.resolve(__dirname,'..');
  for(const script of ['sign-extension.js','amo-auth-check.js']){
    const bad='not-an-issuer-private';
    const result=spawnSync(process.execPath,[path.join(root,'scripts',script)],{
      cwd:root,env:{...process.env,AMO_JWT_ISSUER:' '+bad+'\n',AMO_JWT_SECRET:secret},
      encoding:'utf8',timeout:5000
    });
    assert.equal(result.status,1);
    assert.match(result.stdout,/^AMO_CREDENTIAL_SHAPE issuer_prefix_class=OTHER /);
    assert.match(result.stdout,/issuer_outer_whitespace=true issuer_internal_whitespace=false issuer_format_valid=false/);
    assert.match(result.stderr,/AMO_CREDENTIAL_INPUT_INVALID field=issuer/);
    for(const value of [bad,secret])assert.ok(!(result.stdout+result.stderr).includes(value));
    assert.ok(!result.stdout.includes('Submitting the source'));
    assert.ok(!result.stdout.includes('AMO_AUTH_CHECK'));
  }
});

test('actual auth-only entrypoint trims both inputs and emits shape plus safe result without network',()=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {spawnSync}=require('node:child_process');
  const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'kasm-auth-shape-'));
  try{
    const preload=path.join(tmp,'mock-fetch.cjs');
    fs.writeFileSync(preload,[
      "const assert=require('node:assert/strict');",
      "const crypto=require('node:crypto');",
      "globalThis.fetch=async (url,options)=>{",
      "  assert.equal(url,'https://addons.mozilla.org/api/v5/addons/upload/?page_size=1');",
      "  assert.equal(options.method,'GET');",
      "  const [h,p,s]=options.headers.Authorization.slice(4).split('.');",
      "  assert.equal(JSON.parse(Buffer.from(p,'base64url')).iss,'user:123456:789');",
      "  assert.equal(s,crypto.createHmac('sha256','aB'.repeat(32)).update(h+'.'+p).digest('base64url'));",
      "  return new Response(JSON.stringify({detail:'Unknown JWT iss (issuer).',private:'aB'.repeat(32)}),{status:401});",
      "};"
    ].join('\n'));
    const result=spawnSync(process.execPath,['--require',preload,path.join(root,'scripts/amo-auth-check.js')],{
      cwd:root,env:{...process.env,AMO_JWT_ISSUER:' '+issuer+'\r\n',AMO_JWT_SECRET:secret+'\n'},
      encoding:'utf8',timeout:10000
    });
    assert.equal(result.status,1);
    assert.match(result.stdout,/^AMO_CREDENTIAL_SHAPE issuer_prefix_class=AMO_USER issuer_raw_length=18 issuer_trimmed_length=15 issuer_outer_whitespace=true/);
    assert.match(result.stdout,/secret_class=HEX secret_raw_length=65 secret_trimmed_length=64 secret_outer_whitespace=true/);
    assert.equal(result.stderr.trim(),'AMO_AUTH_CHECK http=401 result=REJECTED auth_reason=UNKNOWN_ISSUER');
    for(const value of [issuer,secret])assert.ok(!(result.stdout+result.stderr).includes(value));
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
