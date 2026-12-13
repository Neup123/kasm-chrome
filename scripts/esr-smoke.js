'use strict';
// Run inside the isolated driver container, with its existing synthetic API key.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const key = fs.readFileSync('/run/secrets/driver_api_key','utf8').trim();
const base = 'http://127.0.0.1:8080/agent-driver/v1';
async function request(path, body, authenticated = true) {
  const headers = {'Content-Type':'application/json'};
  if (authenticated) headers['X-API-Key'] = key;
  const response = await fetch(base+path,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(65000)});
  return {status:response.status,body:await response.json()};
}
async function command(cmd, params={}) {
  const r = await request('/commands',{cmd,...params});
  assert.equal(r.body.ok,true,cmd+' '+(r.body.error?.code||''));
  return r.body.result;
}
async function until(fn, label, ms=120000) {
  const end = Date.now()+ms;
  while(Date.now()<end) {
    try {const v=await fn();if(v)return v;} catch {}
    await new Promise(r=>setTimeout(r,1000));
  }
  throw new Error('Timed out: '+label);
}
async function ready() {
  return until(async()=>{
    const r=await request('/status');
    return r.body.result?.bridge?.state==='ready'&&r.body.result.bridge.extensionVersion===process.argv[2];
  },'policy-installed extension ready');
}
const fixture='http://driver:8080/fixtures/session';
async function read(container,tabId,marker) {
  return until(async()=>{
    const r=await command('tabs.readText',{container,tabId});
    return r.text.includes(marker)&&r.text;
  },marker,30000);
}
async function main(){
  await ready();
  console.log('PASS: '+(process.argv.includes('--signed-release')?'signed Release ':'unsigned ESR ')+process.argv[2]+' policy install and live bridge');
  assert.equal((await request('/status',null,false)).status,401);
  console.log('PASS: API authentication');
  const identityPath='/tmp/esr-smoke-identities.json';
  let a,b;
  if(process.argv.includes('--after-restart')){
    const expected=JSON.parse(fs.readFileSync(identityPath,'utf8'));
    const identities=await command('containers.list');
    a=identities.find(x=>x.name==='ESR test A');
    b=identities.find(x=>x.name==='ESR test B');
    assert.ok(a&&b,'Named containers must survive restart; do not recreate them');
    assert.deepEqual([a.cookieStoreId,b.cookieStoreId],expected,'Container identities must remain unchanged');
    console.log('PASS: same named container identities after restart');
    const tabs=await command('tabs.create',{container:a.name,url:fixture});
    const tabsB=await command('tabs.create',{container:b.name,url:fixture});
    assert.match(await read(a.name,tabs.tabId,'Local storage: A'),/Cookie session: A/);
    assert.match(await read(b.name,tabsB.tabId,'Local storage: B'),/Cookie session: B/);
    console.log('PASS: persistent isolation after restart');
    return;
  }
  a=await command('containers.ensure',{container:'ESR test A'});
  b=await command('containers.ensure',{container:'ESR test B'});
  assert.notEqual(a.cookieStoreId,b.cookieStoreId);
  fs.writeFileSync(identityPath,JSON.stringify([a.cookieStoreId,b.cookieStoreId]));
  const ta=await command('tabs.create',{container:a.name,url:fixture+'?slot=A'});
  const tb=await command('tabs.create',{container:b.name,url:fixture+'?slot=B'});
  await read(a.name,ta.tabId,'Local storage: A');
  await read(b.name,tb.tabId,'Local storage: B');
  for(const [container,tabId,slot] of [[a.name,ta.tabId,'A'],[b.name,tb.tabId,'B']]){
    await command('tabs.navigate',{container,tabId,url:fixture});
    assert.match(await read(container,tabId,'Local storage: '+slot),new RegExp('Cookie session: '+slot));
  }
  console.log('PASS: independent cookies and localStorage');
  // Capture exact explicit tabs without a local gesture, including whichever
  // is inactive. Compare actual synthetic fixture JPEGs, not mock data URLs.
  async function activeInventory(){
    return (await Promise.all([command('tabs.list',{container:a.name}),command('tabs.list',{container:b.name})]))
      .flat().filter(tab=>tab.active).map(tab=>tab.tabId).sort((x,y)=>x-y);
  }
  const activeBefore=await activeInventory();
  const shots=[];
  for(const [container,tabId] of [[a.name,ta.tabId],[b.name,tb.tabId]]){
    const shot=await command('tabs.screenshot',{container,tabId,scale:0.5});
    assert.equal(shot.mimeType,'image/jpeg');
    assert.equal(shot.scale,0.5);
    assert.ok(shot.viewport.width>0&&shot.viewport.height>0);
    assert.match(shot.dataUrl,/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
    const bytes=Buffer.from(shot.dataUrl.split(',')[1],'base64');
    assert.ok(bytes.length>100,'Native JPEG must contain image data');
    assert.deepEqual([...bytes.subarray(0,2)],[0xff,0xd8]);
    assert.deepEqual([...bytes.subarray(-2)],[0xff,0xd9]);
    shots.push(bytes);
  }
  assert.notDeepEqual(shots[0],shots[1],'Distinct synthetic fixture content must produce distinct JPEGs');
  assert.deepEqual(await activeInventory(),activeBefore,'Screenshot must not activate a tab');
  const denied=await request('/commands',{cmd:'tabs.screenshot',container:b.name,tabId:ta.tabId});
  assert.equal(denied.body.error?.code,'CONTAINER_MISMATCH');
  console.log('PASS: unattended native JPEG capture on both named fixture tabs, distinct pixels encoded, unchanged activation and wrong-container rejection');
  await command('tabs.type',{container:a.name,tabId:ta.tabId,selector:'#composer',text:'ESR synthetic test',clear:true});
  await command('tabs.click',{container:a.name,tabId:ta.tabId,selector:'#send'});
  await read(a.name,ta.tabId,'Sent placeholder: ESR synthetic test');
  console.log('PASS: type click and readback');
  await command('tabs.key',{container:a.name,tabId:ta.tabId,key:'Escape'});
  await read(a.name,ta.tabId,'Key event: Escape');
  for(const [cmd,fields] of [['tabs.approve',{service:'GitHub'}],['tabs.setEffort',{effort:'High'}]]) {
    const r=await request('/commands',{cmd,container:a.name,tabId:ta.tabId,...fields});
    assert.equal(r.body.error?.code,'URL_FORBIDDEN');
  }
  for(const [cmd,fields] of [['tabs.inspectAt',{x:1,y:1}],['tabs.clickAt',{x:1,y:1,inspectionId:'a'.repeat(32)}],['tabs.mapInteractive',{}]]) {
    const r=await request('/commands',{cmd,container:a.name,tabId:ta.tabId,...fields});
    assert.equal(r.body.error?.code,'URL_FORBIDDEN');
  }
  console.log('PASS: synthetic key event and ChatGPT-only guard through real Firefox');
  const wrong=await request('/commands',{cmd:'tabs.readText',container:b.name,tabId:ta.tabId});
  assert.equal(wrong.body.error?.code,'CONTAINER_MISMATCH');
  console.log('PASS: wrong-context rejection');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
