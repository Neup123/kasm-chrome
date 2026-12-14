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
