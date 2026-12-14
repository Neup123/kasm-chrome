'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {signingDiagnostic}=require('../scripts/signing-diagnostics');

const secret='synthetic-secret-never-log';
const fakeIssuer='user:123456:789';
const fakeSecret='aB'.repeat(32);
const raw=`{ "detail": "${secret}", "url": "https://example.invalid/${secret}" }`;
const cases=[
  ['Upload failed: Unauthorized','HTTP_401','UPLOAD',401],
  ['Getting details failed: Forbidden','HTTP_403','DETAILS',403],
  ['Submission failed (2): Bad Request','HTTP_400','SUBMIT_VERSION',400],
  ['Submission failed (2): Conflict','HTTP_409','SUBMIT_VERSION',409],
  ['Submission failed (1): 429','HTTP_429','CREATE_ADDON',429],
  ['Upload failed: Service Unavailable.','HTTP_503','UPLOAD',503],
  ['Upload failed: 503.','HTTP_503','UPLOAD',503],
  ['Upload failed: Not a known status','AMO_RESPONSE_UNCLASSIFIED','UPLOAD','unknown'],
  ['Validation failed:','VALIDATION_FAILED','VALIDATION','unknown'],
  ['Validation: timeout exceeded.','VALIDATION_TIMEOUT','VALIDATION','unknown'],
  [`Approval: timeout exceeded. When approved the signed XPI file can be downloaded from https://example.invalid/${secret}`,'APPROVAL_TIMEOUT','APPROVAL','unknown'],
  ['fetch failed','FETCH_FAILED','TRANSPORT','unknown'],
  [`Unexpected ${secret}`,'UNCLASSIFIED','UNKNOWN','unknown']
];
for(const [header,code,stage,http] of cases){
  test(`signing diagnostic ${header.split(':')[0].split(' ')[0]} ${code} ${stage} ${http}`,()=>{
    const result=signingDiagnostic({status:1,stdout:secret,stderr:`\nWebExtError: ${header}\n${raw}\n at ${secret}`},808);
    assert.equal(result,`AMO_SIGN_FAILURE code=${code} stage=${stage} http=${http} child_exit=1 elapsed_ms=808`+([401,403].includes(http)?" auth_reason=UNCLASSIFIED":""));
    assert.ok(!result.includes(secret));
  });
}

test('signing diagnostic distinguishes process errors and never prints error details',()=>{
  assert.equal(signingDiagnostic({status:null,error:{code:'ETIMEDOUT',message:secret}},950000),'AMO_SIGN_FAILURE code=SPAWN_ETIMEDOUT stage=PROCESS http=unknown child_exit=unknown elapsed_ms=950000');
  assert.match(signingDiagnostic({status:null,error:{code:secret,message:secret}},1),/code=SPAWN_ERROR stage=PROCESS/);
  assert.match(signingDiagnostic({status:null,signal:secret},1),/code=CHILD_SIGNAL stage=PROCESS/);
  assert.match(signingDiagnostic({status:1,stderr:`UsageError: ${secret}`},1),/code=CLI_USAGE_ERROR stage=CLI/);
  assert.match(signingDiagnostic({status:1,stderr:secret,stdout:'WebExtError: Upload failed: Unauthorized'},1),/code=UNCLASSIFIED stage=UNKNOWN/);
});

test('signing diagnostic does not infer a duplicate version from a bad request or response body',()=>{
  const diagnostic=signingDiagnostic({status:1,stderr:'WebExtError: Submission failed (2): Bad Request\n{"version":["already exists"]}\nWebExtError: Upload failed: Conflict'},2);
  assert.equal(diagnostic,'AMO_SIGN_FAILURE code=HTTP_400 stage=SUBMIT_VERSION http=400 child_exit=1 elapsed_ms=2');
});

test('real signing wrapper reports a simulated CLI failure without leaking output or creating a signed package',()=>{
  const fs=require('node:fs');
  const os=require('node:os');
  const path=require('node:path');
  const {spawnSync}=require('node:child_process');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kasm-sign-test-'));
  try{
    fs.mkdirSync(path.join(root,'scripts'));
    for(const name of ['sign-extension.js','signing-diagnostics.js','amo-credentials.js']){
      fs.copyFileSync(path.resolve(__dirname,'../scripts',name),path.join(root,'scripts',name));
    }
    const bin=path.join(root,'node_modules/web-ext/bin');
    fs.mkdirSync(bin,{recursive:true});
    fs.writeFileSync(path.join(bin,'web-ext.js'),[
      "if(process.env.WEB_EXT_API_KEY!=='user:123456:789'||process.env.WEB_EXT_API_SECRET!=='aB'.repeat(32))process.exit(19);",
      "console.log(process.env.WEB_EXT_API_KEY);",
      "console.error('WebExtError: Upload failed: Unauthorized');",
      "console.error(JSON.stringify({detail:process.env.WEB_EXT_API_SECRET,url:'https://example.invalid/private'}));",
      "process.exit(1);"
    ].join('\n'));
    const r=spawnSync(process.execPath,[path.join(root,'scripts/sign-extension.js')],{
      cwd:root,env:{...process.env,AMO_JWT_ISSUER:' '+fakeIssuer+'\n',AMO_JWT_SECRET:fakeSecret+'\r\n'},encoding:'utf8'
    });
    assert.equal(r.status,1);
    assert.match(r.stderr,/AMO_SIGN_FAILURE code=HTTP_401 stage=UPLOAD http=401 child_exit=1 elapsed_ms=\d+/);
    assert.match(r.stderr,/captured remote output was not printed/);
    assert.match(r.stdout,/AMO_CREDENTIAL_SHAPE issuer_prefix_class=AMO_USER issuer_raw_length=17 issuer_trimmed_length=15 issuer_outer_whitespace=true issuer_internal_whitespace=false issuer_format_valid=true secret_class=HEX secret_raw_length=66 secret_trimmed_length=64 secret_outer_whitespace=true secret_internal_whitespace=false secret_format_valid=true/);
    for(const value of [secret,fakeIssuer,fakeSecret,'example.invalid','WebExtError:']){
      assert.ok(!(r.stdout+r.stderr).includes(value));
    }
    assert.ok(!fs.existsSync(path.join(root,'artifacts/kasm-agent-signed.xpi')));
    assert.ok(!fs.existsSync(path.join(root,'artifacts/signed-artifact.json')));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
