'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../scripts/acceptance-bootstrap.js'),'utf8');

async function run({version='0.1.3',peerVersion=version,baseVersion=peerVersion,existing=false,fixture=true,denied=401}={}){
  const calls=[], logs=[], errors=[];
  let keyReads=0;
  const process={env:{ACCEPTANCE_CI_FIXTURE:fixture?'1':'0'},exitCode:0};
  const fetch=async (url,options={})=>{
    const route=new URL(url).pathname;
    const authorized=!!options.headers?.['X-API-Key'];
    const body=options.body?JSON.parse(options.body):null;
    calls.push({route,authorized,body});
    const result=(status,body)=>({status,json:async()=>body});
    if(route==='/')return result(denied,{});
    if(!authorized)return result(denied,{});
    if(route.endsWith('/status')||route==='/agent-driver/v1'){
      return result(200,{ok:true,result:{bridge:{state:'ready',extensionVersion:route.endsWith('/status')?peerVersion:baseVersion}}});
    }
    assert.equal(route,'/agent-driver/v1/commands');
    const values={'containers.ensure':{cookieStoreId:'firefox-container-1'},'tabs.list':existing?[{tabId:1}]:[],'tabs.create':{tabId:2}};
    assert.ok(Object.hasOwn(values,body.cmd));
    return result(200,{ok:true,result:values[body.cmd]});
  };
  const requireMock=name=>{
    if(name==='node:assert/strict')return assert;
    if(name==='/extension-manifest.json')return {version};
    if(name==='node:fs')return {readFileSync(file,encoding){
      assert.equal(file,'/run/secrets/driver_api_key');
      assert.equal(encoding,'utf8');
      keyReads++;
      return 'synthetic-only';
    }};
    throw new Error('unexpected module');
  };
  try{
    await vm.runInNewContext(source,{require:requireMock,fetch,process,AbortSignal:{timeout:()=>undefined},
      setTimeout:fn=>fn(),console:{log:s=>logs.push(s),error:s=>errors.push(s)}});
  }catch(error){errors.push(error.message);process.exitCode=1;}
  return {calls,logs,errors,exitCode:process.exitCode,keyReads};
}
const commands=r=>r.calls.filter(c=>c.body).map(c=>c.body);
test('bootstrap follows reviewed 0.1.3 and 0.1.4 source versions',async()=>{
  for(const version of ['0.1.3','0.1.4']){
    const r=await run({version});
    assert.equal(r.exitCode,0);
    assert.deepEqual(commands(r).map(c=>c.cmd),['containers.ensure','tabs.list','tabs.create']);
    assert.equal(commands(r)[2].url,'http://driver:8080/fixtures/session');
    assert.ok(r.logs.some(s=>s.includes('authenticated '+version+' bridge ready')));
  }
});
test('bootstrap refuses wrong ready peer before any browser command',async()=>{
  const r=await run({version:'0.1.4',peerVersion:'0.1.3'});
  assert.equal(r.exitCode,1);
  assert.equal(r.calls.length,120);
  assert.equal(commands(r).length,0);
  assert.match(r.errors[0],/Reviewed extension 0\.1\.4 bridge not ready/);
});
test('bootstrap refuses mismatched authenticated base version',async()=>{
  const r=await run({version:'0.1.4',baseVersion:'0.1.3'});
  assert.equal(r.exitCode,1);
  assert.equal(commands(r).length,0);
});
test('bootstrap fails closed for invalid reviewed manifest version',async()=>{
  for(const version of [null,'','not-a-version']){
    const r=await run({version});
    assert.equal(r.exitCode,1);
    assert.equal(r.keyReads,0);
    assert.equal(r.calls.length,0);
  }
});
test('bootstrap preserves existing tabs and authentication checks',async()=>{
  const r=await run({version:'0.1.4',existing:true});
  assert.equal(r.exitCode,0);
  assert.deepEqual(commands(r).map(c=>c.cmd),['containers.ensure','tabs.list']);
  const denied=await run({version:'0.1.4',denied:200});
  assert.equal(denied.exitCode,1);
  assert.equal(commands(denied).length,0);
});
