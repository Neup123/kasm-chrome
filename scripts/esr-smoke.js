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
// A fixture-only test harness, never a production screenshot storage path.
async function captureFixturePair(a,ta,b,tb,phase){
  const targets=[[a.name,ta.tabId,'A'],[b.name,tb.tabId,'B']];
  async function inventory(){
    return (await Promise.all([command('tabs.list',{container:a.name}),command('tabs.list',{container:b.name})]))
      .flat().map(tab=>({tabId:tab.tabId,active:tab.active})).sort((x,y)=>x.tabId-y.tabId);
  }
  const before=await inventory();
  const flags=targets.map(([,id])=>before.find(tab=>tab.tabId===id)?.active);
  assert.ok(flags.every(flag=>typeof flag==='boolean')&&flags.includes(false),'At least one explicitly inactive fixture target is required');
  const shots=[];
  for(const [container,tabId,slot] of targets){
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
    if(process.argv.includes('--save-fixture-shots')){
      assert.ok(['initial','driver-restart','browser-restart','planned-shutdown'].includes(phase));
      const dir='/tmp/esr-smoke-fixture-images';
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(dir+'/'+phase+'-'+slot+'.jpg',bytes);
    }
  }
  assert.notDeepEqual(shots[0],shots[1],'Distinct synthetic fixture content must produce distinct JPEGs');
  assert.deepEqual(await inventory(),before,'Screenshot must not activate a tab');
  const denied=await request('/commands',{cmd:'tabs.screenshot',container:b.name,tabId:ta.tabId});
  assert.equal(denied.body.error?.code,'CONTAINER_MISMATCH');
  console.log('PASS: unattended native JPEG capture on both named fixture tabs, distinct pixels encoded, unchanged activation and wrong-container rejection; phase='+phase+' A_active='+flags[0]+' B_active='+flags[1]);
}
async function main(){
  if(process.argv.includes('--expect-downgrade-block')){
    // The donor socket must be disconnected before evaluating the negative control.
    await until(async()=> (await request('/status')).body.result?.bridge?.state!=='ready','donor bridge disconnected',10000);
    for(let i=0;i<15;i++){
      const r=await request('/commands',{cmd:'containers.list'});
      assert.equal(r.status,503,'Newer-version profile unexpectedly connected without opt-in');
      assert.equal(r.body.error?.code,'BROWSER_UNAVAILABLE');
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    console.log('PASS: newer-version profile without downgrade opt-in returns BROWSER_UNAVAILABLE');
    return;
  }
  await ready();
  console.log('PASS: '+(process.argv.includes('--signed-release')?'signed Release ':'unsigned ESR ')+process.argv[2]+' policy install and live bridge');
  assert.equal((await request('/status',null,false)).status,401);
  console.log('PASS: API authentication');
  const identityPath='/tmp/esr-smoke-identities.json';
  let a,b;
  if(process.argv.includes('--after-restart') || process.argv.includes('--prepare-planned-shutdown')){
    const expected=JSON.parse(fs.readFileSync(identityPath,'utf8'));
    const identities=await command('containers.list');
    a=identities.find(x=>x.name==='ESR test A');
    b=identities.find(x=>x.name==='ESR test B');
    assert.ok(a&&b,'Named containers must survive restart; do not recreate them');
    assert.deepEqual([a.cookieStoreId,b.cookieStoreId],expected,'Container identities must remain unchanged');
    console.log('PASS: same named container identities after restart');
    const tabs=await command('tabs.create',{container:a.name,url:fixture,active:false});
    const tabsB=await command('tabs.create',{container:b.name,url:fixture,active:true});
    assert.match(await read(a.name,tabs.tabId,'Local storage: A'),/Cookie session: A/);
    assert.match(await read(b.name,tabsB.tabId,'Local storage: B'),/Cookie session: B/);
    console.log('PASS: persistent isolation after restart');
    if(process.argv.includes('--prepare-planned-shutdown')){
      await read(a.name,tabs.tabId,'Shutdown marker: unset');
      await read(b.name,tabsB.tabId,'Shutdown marker: unset');
      await command('tabs.type',{container:a.name,tabId:tabs.tabId,selector:'#composer',text:'ESR planned shutdown fixture',clear:true});
      assert.equal((await request('/commands',{id:'ci-durable-read',cmd:'containers.list'})).status,200);
      await command('tabs.click',{id:'ci-durable-mutation',container:a.name,tabId:tabs.tabId,selector:'#send'});
      await read(a.name,tabs.tabId,'Shutdown marker: set; writes: 1');
      console.log('PASS: fresh isolated shutdown marker written at '+Date.now());
      return;
    }
    if(process.argv.includes('--after-planned-shutdown')){
      await read(a.name,tabs.tabId,'Shutdown marker: set; writes: 1');
      await read(b.name,tabsB.tabId,'Shutdown marker: unset; writes: 0');
      await command('tabs.type',{container:a.name,tabId:tabs.tabId,selector:'#composer',text:'ESR planned shutdown fixture',clear:true});
      const beforeReplay=(await request('/status')).body.result.ledger;
      assert.equal(beforeReplay.state,'available');
      assert.ok(beforeReplay.used>2 && beforeReplay.used<beforeReplay.capacity);
      for(const replay of [{id:'ci-durable-read',cmd:'containers.list'},{id:'ci-durable-mutation',cmd:'tabs.click',container:a.name,tabId:tabs.tabId,selector:'#send'}]){
        const denied=await request('/commands',replay);
        assert.equal(denied.status,409);
        assert.equal(denied.body.error?.code,'DUPLICATE_ID');
      }
      assert.deepEqual((await request('/status')).body.result.ledger,beforeReplay,'Rejected IDs and status must not consume capacity');
      await read(a.name,tabs.tabId,'Shutdown marker: set; writes: 1');
      await read(b.name,tabsB.tabId,'Shutdown marker: unset; writes: 0');
      console.log('PASS: durable ID replay rejected after both services recreated; A writes=1 B writes=0');
      const afterReadback=(await request('/status')).body.result.ledger;
      assert.equal(afterReadback.state,'available');
      assert.ok(afterReadback.used>=beforeReplay.used+2);
      assert.deepEqual((await request('/status')).body.result.ledger,afterReadback);
      console.log('PASS: authenticated ledger capacity diagnostics after dual recreation; used='+afterReadback.used+' capacity='+afterReadback.capacity);
      console.log('PASS: orderly shutdown preserved fresh storage marker without reseed');
      await captureFixturePair(a,tabs,b,tabsB,'planned-shutdown');
      return;
    }
    const phase=process.argv.includes('--after-profile-copy')?'initial':process.argv.includes('--after-browser-restart')?'browser-restart':'driver-restart';
    if(process.argv.includes('--after-profile-copy')) console.log('PASS: copied pre-existing profile identities and data, no recreation or reseed');
    await captureFixturePair(a,tabs,b,tabsB,phase);
    return;
  }
  a=await command('containers.ensure',{container:'ESR test A'});
  b=await command('containers.ensure',{container:'ESR test B'});
  assert.notEqual(a.cookieStoreId,b.cookieStoreId);
  fs.writeFileSync(identityPath,JSON.stringify([a.cookieStoreId,b.cookieStoreId]));
  const ta=await command('tabs.create',{container:a.name,url:fixture+'?slot=A',active:false});
  const tb=await command('tabs.create',{container:b.name,url:fixture+'?slot=B',active:true});
  await read(a.name,ta.tabId,'Local storage: A');
  await read(b.name,tb.tabId,'Local storage: B');
  for(const [container,tabId,slot] of [[a.name,ta.tabId,'A'],[b.name,tb.tabId,'B']]){
    await command('tabs.navigate',{container,tabId,url:fixture});
    assert.match(await read(container,tabId,'Local storage: '+slot),new RegExp('Cookie session: '+slot));
  }
  console.log('PASS: independent cookies and localStorage');
  await captureFixturePair(a,ta,b,tb,'initial');
  await command('tabs.type',{container:a.name,tabId:ta.tabId,selector:'#composer',text:'ESR synthetic test',clear:true});
  await command('tabs.click',{container:a.name,tabId:ta.tabId,selector:'#send'});
  await read(a.name,ta.tabId,'Sent placeholder: ESR synthetic test');
  console.log('PASS: type click and readback');
  const scope = {container:a.name,tabId:ta.tabId};
  const click = selector => command('tabs.click',{...scope,selector});
  const text = async selector => (await command('tabs.readText',{...scope,selector})).text;
  assert.equal((await request('/commands',{cmd:'tabs.click',...scope,selector:'.menu'})).body.error?.code,'ELEMENT_AMBIGUOUS');
  await click('#fixture-item .menu');
  await click('#fixture-item .rename');
  await command('tabs.type',{...scope,selector:'#fixture-item .editor',text:'Renamed fixture',clear:true});
  await click('#fixture-item .save');
  assert.equal(await text('#fixture-item .title'),'Renamed fixture');
  for(const [action,forward,back] of [['pin','Pinned; active','Unpinned; active'],['archive','Unpinned; archived','Unpinned; active']]){
    for(const expected of [forward,back]){
      await click('#fixture-item .menu');
      await click('#fixture-item .'+action);
      assert.equal(await text('#fixture-item .state'),expected);
    }
  }
  assert.equal(await text('#fixture-neighbor .title'),'Neighbor fixture');
  assert.equal((await command('tabs.readText',{container:b.name,tabId:tb.tabId,selector:'#fixture-item .title'})).text,'Original fixture');
  console.log('PASS: real ESR rename, pin/unpin, archive/unarchive and neighbor/container isolation');
  const image = await until(async()=>command('tabs.extractImage',{...scope,selector:'#fixture-image'}),'decoded fixture image',30000);
  assert.equal(image.mimeType,'image/png');
  assert.equal(image.encoding,'base64');
  assert.deepEqual([image.width,image.height],[8,6]);
  const png = Buffer.from(image.base64,'base64');
  assert.equal(png.length,image.bytes);
  assert.ok(png.length<=300000);
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal(png.readUInt32BE(16),8);
  assert.equal(png.readUInt32BE(20),6);
  assert.equal((await request('/commands',{cmd:'tabs.extractImage',container:b.name,tabId:ta.tabId,selector:'#fixture-image'})).body.error?.code,'CONTAINER_MISMATCH');
  console.log('PASS: real ESR same-origin PNG extraction, decoded dimensions, bytes and wrong-container rejection');
  // Save only the synthetic fixture response, on the API client filesystem.
  // Exclusive creation in a private temporary directory; no browser downloads,
  // production paths, or image content in logs.
  const path = require('node:path');
  const os = require('node:os');
  const crypto = require('node:crypto');
  const imageDir = fs.mkdtempSync(path.join(os.tmpdir(),'kasm-fixture-png-'));
  try {
    const file = path.join(imageDir,'fixture.png');
    fs.writeFileSync(file,png,{flag:'wx',mode:0o600});
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    assert.equal(stat.size,image.bytes);
    assert.equal(stat.mode & 0o777,0o600);
    const persisted = fs.readFileSync(file);
    assert.deepEqual(persisted,png);
    assert.equal(crypto.createHash('sha256').update(persisted).digest('hex'),
      crypto.createHash('sha256').update(png).digest('hex'));
    assert.equal(persisted.readUInt32BE(16),image.width);
    assert.equal(persisted.readUInt32BE(20),image.height);
    assert.throws(()=>fs.writeFileSync(file,png,{flag:'wx',mode:0o600}),{code:'EEXIST'});
    assert.deepEqual(fs.readFileSync(file),png);
    console.log('PASS: client-side fixture PNG persisted, exact bytes and SHA-256 verified, private permissions and overwrite rejection');
  } finally { fs.rmSync(imageDir,{recursive:true,force:true}); }
  for (const [selector, expected] of [
    ['#nonexistent-fixture-image','ELEMENT_NOT_FOUND'],
    ['#fixture-item, #fixture-image','ELEMENT_AMBIGUOUS'],
    ['#fixture-item','IMAGE_REQUIRED'],
    ['[','INVALID_SELECTOR']
  ]) {
    const rejected = await request('/commands',{cmd:'tabs.extractImage',...scope,selector});
    assert.equal(rejected.body.ok,false);
    assert.equal(rejected.body.error?.code,expected,selector);
    assert.equal(Object.hasOwn(rejected.body,'result'),false,'Failed extraction must not return pixels');
  }
  console.log('PASS: real ESR image extraction rejects missing, ambiguous, non-image and invalid selectors without pixel payload');
  await command('tabs.key',{container:a.name,tabId:ta.tabId,key:'Escape'});
  await read(a.name,ta.tabId,'Key event: Escape');
  for(const [cmd,fields] of [['tabs.approve',{service:'GitHub'}],['tabs.setEffort',{effort:'High'}],['tabs.getMode',{}],['tabs.setMode',{mode:'Chat'}]]) {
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
