'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../extension/protocol');
const { createRouter } = require('../extension/core');

function browserEvent() {
  const listeners=[];
  return {addListener:fn=>listeners.push(fn),removeListener:fn=>{const i=listeners.indexOf(fn);if(i>=0)listeners.splice(i,1);},emit:(...args)=>[...listeners].forEach(fn=>fn(...args)),count:()=>listeners.length};
}

function harness() {
  const identities = [{ name: 'ChatGPT 1', cookieStoreId: 'firefox-container-1', color: 'blue', icon: 'fingerprint' },
    { name: 'ChatGPT 2', cookieStoreId: 'firefox-container-2', color: 'orange', icon: 'fingerprint' }];
  const tabs = new Map([
    [11, { id: 11, cookieStoreId: 'firefox-container-1', url: 'https://chatgpt.com/', title: 'ChatGPT', status: 'complete' }],
    [22, { id: 22, cookieStoreId: 'firefox-container-2', url: 'https://chatgpt.com/', title: 'ChatGPT', status: 'complete' }],
    [33, { id: 33, cookieStoreId: 'firefox-default', url: 'https://chatgpt.com/' }],
    [44, { id: 44, cookieStoreId: 'firefox-container-1', url: 'https://example.com/' }]
  ]);
  const calls = [];
  let nextContainer = 3;
  let nextTab = 100;
  const browser = {
    contextualIdentities: {
      query: async ({ name } = {}) => identities.filter(item => name === undefined || item.name === name),
      create: async args => {
        calls.push(['createContainer', args]);
        await Promise.resolve();
        const item = { ...args, cookieStoreId: `firefox-container-${nextContainer++}` };
        identities.push(item); return item;
      },
      update: async (id, args) => { const item = identities.find(item => item.cookieStoreId === id); Object.assign(item, args); return item; }
    },
    tabs: {
      onActivated:browserEvent(),onUpdated:browserEvent(),onRemoved:browserEvent(),onDetached:browserEvent(),onReplaced:browserEvent(),
      captureTab:async (tabId,options)=>{calls.push(['capture',tabId,options]);return 'data:image/jpeg;base64,/9j/2Q==';},
      get: async id => { if (!tabs.has(id)) throw Error('missing'); return { ...tabs.get(id) }; },
      query: async ({ cookieStoreId }) => [...tabs.values()].filter(tab => tab.cookieStoreId === cookieStoreId),
      create: async args => { calls.push(['createTab', args]); const item = { ...args, id: nextTab++ }; tabs.set(item.id, item); return item; },
      update: async (id, args) => { calls.push(['updateTab', id, args]); Object.assign(tabs.get(id), args); return { ...tabs.get(id) }; },
      remove: async id => { calls.push(['removeTab', id]); tabs.delete(id); },
      executeScript: async (id, args) => { calls.push(['inject', id, args]); return [{ documentToken: 'document-1', url: tabs.get(id).url }]; },
      sendMessage: async (id, args) => { calls.push(['send', id, args]); return { ok: true, result: { text: 'fixture' } }; }
    }
  };
  let clock = 1000;
  const router = createRouter(browser, protocol, { now: () => clock });
  return { browser, router, calls, identities, tabs, tick: value => { clock = value; } };
}

const request = (cmd, fields = {}) => ({ id: 'test-command', cmd, container: 'ChatGPT 1', deadline: 10000, ...fields });

test('concurrent ensure calls create a named identity once and update intentionally', async () => {
  const h = harness();
  const result = await Promise.all([
    h.router.dispatch(request('containers.ensure', { container: 'New container', color: 'green' })),
    h.router.dispatch(request('containers.ensure', { id: 'second', container: 'New container', icon: 'briefcase' }))
  ]);
  assert.equal(h.calls.filter(call => call[0] === 'createContainer').length, 1);
  assert.equal(result[0].cookieStoreId, result[1].cookieStoreId);
  assert.equal(result[1].icon, 'briefcase');
  assert.equal(result[1].color, 'green');
});

test('ambiguous names fail instead of selecting an arbitrary cookie store', async () => {
  const h = harness();
  h.identities.push({ ...h.identities[0], cookieStoreId: 'firefox-container-5' });
  await assert.rejects(h.router.dispatch(request('tabs.create', { url: 'https://chatgpt.com/' })), { code: 'CONTAINER_AMBIGUOUS' });
  assert.equal(h.calls.length, 0);
});

test('tabs are created in exact container and inventory excludes other origins and stores', async () => {
  const h = harness();
  const created = await h.router.dispatch(request('tabs.create', { container: 'ChatGPT 2', url: 'https://chatgpt.com/' }));
  assert.equal(created.cookieStoreId, 'firefox-container-2');
  assert.equal(h.calls[0][1].cookieStoreId, 'firefox-container-2');
  const listed = await h.router.dispatch(request('tabs.list'));
  assert.deepEqual(listed.map(tab => tab.tabId), [11]);
});

test('cross-container, default-store, and outside-origin tab actions are rejected', async () => {
  const h = harness();
  for (const tabId of [22, 33]) {
    await assert.rejects(h.router.dispatch(request('tabs.click', { tabId, selector: 'button' })), { code: 'CONTAINER_MISMATCH' });
  }
  await assert.rejects(h.router.dispatch(request('tabs.close', { tabId: 44 })), { code: 'URL_FORBIDDEN' });
  assert.equal(h.calls.length, 0);
});

test('packaged DOM commands bind to a document token and preserve explicit deadline', async () => {
  const h = harness();
  const result = await h.router.dispatch(request('tabs.readText', { tabId: 11 }));
  assert.equal(result.text, 'fixture');
  assert.deepEqual(h.calls.filter(c => c[0] === 'inject').map(c => c[2].file), ['/protocol.js', '/content.js']);
  const sent = h.calls.find(c => c[0] === 'send')[2];
  assert.equal(sent.documentToken, 'document-1');
  assert.equal(sent.expectedUrl, 'https://chatgpt.com/');
  assert.equal(sent.command.deadline, 10000);
});

test('navigation during injection is rejected before any DOM action', async () => {
  const h = harness();
  const inject = h.browser.tabs.executeScript;
  h.browser.tabs.executeScript = async (id, args) => {
    const result = await inject(id, args);
    if (args.file === '/content.js') h.tabs.get(id).url = 'https://chatgpt.com/c/changed';
    return result;
  };
  await assert.rejects(h.router.dispatch(request('tabs.click', { tabId: 11, selector: 'button' })), { code: 'TARGET_CHANGED' });
  assert.equal(h.calls.some(c => c[0] === 'send'), false);
});

test('pending navigation, expired commands, and stale connections cannot mutate tabs', async () => {
  const h = harness();
  h.tabs.get(11).pendingUrl = 'https://chatgpt.com/c/new';
  await assert.rejects(h.router.dispatch(request('tabs.close', { tabId: 11 })), { code: 'TARGET_CHANGED' });
  await assert.rejects(h.router.dispatch(request('tabs.close', { tabId: 11, deadline: 999 })), { code: 'COMMAND_EXPIRED' });
  await assert.rejects(h.router.dispatch(request('tabs.close', { tabId: 11 }), { isCurrent: () => false }), { code: 'CONNECTION_CHANGED' });
  assert.equal(h.calls.length, 0);
});

test('all tab commands require a named container and arbitrary source is forbidden', async () => {
  const h = harness();
  await assert.rejects(h.router.dispatch({ id: 'a', cmd: 'tabs.list', deadline: 10000 }), { code: 'INVALID_COMMAND' });
  await assert.rejects(h.router.dispatch(request('tabs.eval', { tabId: 11, code: 'document.cookie' })), { code: 'REMOTE_CODE_FORBIDDEN' });
  assert.equal(h.calls.length, 0);
});

test('commands queued behind an ongoing action check connection ownership again before starting', async () => {
  const h = harness();
  const query = h.browser.contextualIdentities.query;
  let release;
  let firstQuery = true;
  h.browser.contextualIdentities.query = async args => {
    if (firstQuery) { firstQuery = false; await new Promise(resolve => { release = resolve; }); }
    return query(args);
  };
  const first = h.router.dispatch(request('tabs.list'));
  let live = true;
  const second = h.router.dispatch(request('tabs.close', { id: 'second', tabId: 11 }), { isCurrent: () => live });
  const rejected = assert.rejects(second, { code: 'CONNECTION_CHANGED' });
  await new Promise(resolve => setImmediate(resolve));
  live = false;
  release();
  await first;
  await rejected;
  assert.equal(h.calls.some(c => c[0] === 'removeTab'), false);
});

test('new commands route only to explicit named container and document', async()=>{
  for(const [cmd,fields] of [['tabs.setEffort',{effort:'High'}],['tabs.approve',{service:'GitHub'}],['tabs.key',{key:'Escape'}]]) {
    const h=harness();
    await assert.rejects(h.router.dispatch(request(cmd,{tabId:22,...fields})),{code:'CONTAINER_MISMATCH'});
    assert.equal(h.calls.length,0);
    await h.router.dispatch(request(cmd,{tabId:11,...fields}));
    const sent=h.calls.find(c=>c[0]==='send');
    assert.equal(sent[1],11); assert.equal(sent[2].command.cmd,cmd);
    assert.equal(sent[2].expectedUrl,'https://chatgpt.com/');
  }
});

test('coordinate commands preserve document routing and container isolation',async()=>{
  for(const [cmd,fields] of [['tabs.inspectAt',{x:1,y:2}],['tabs.clickAt',{x:1,y:2,inspectionId:'a'.repeat(32)}],['tabs.mapInteractive',{}]]) {
    const h=harness();
    await assert.rejects(h.router.dispatch(request(cmd,{tabId:22,...fields})),{code:'CONTAINER_MISMATCH'});
    await h.router.dispatch(request(cmd,{tabId:11,...fields}));
    assert.equal(h.calls.find(c=>c[0]==='send')[2].command.cmd,cmd);
  }
});

function screenshotHarness() {
  const h=harness(),tab=h.tabs.get(11);
  Object.assign(tab,{active:true,windowId:7,status:'complete'});
  const send=h.browser.tabs.sendMessage;
  h.browser.tabs.sendMessage=async (id,message)=>{
    if(message.command.cmd!=='tabs.screenshot') return send(id,message);
    h.calls.push(['send',id,message]);
    return {ok:true,result:{viewport:{width:1024,height:768},scrollX:0,scrollY:0}};
  };
  return {...h,tab,shot:fields=>h.router.dispatch(request('tabs.screenshot',{tabId:11,...fields}))};
}

test('mode commands use the existing exact container and document route',async()=>{
  const h=harness();
  for(const [cmd,fields] of [['tabs.getMode',{}],['tabs.setMode',{mode:'Work'}]]){
    await h.router.dispatch(request(cmd,{tabId:11,...fields}));
    const sent=h.calls.filter(call=>call[0]==='send').at(-1);
    assert.equal(sent[1],11);assert.equal(sent[2].command.cmd,cmd);assert.equal(sent[2].documentToken,'document-1');
  }
  await assert.rejects(h.router.dispatch(request('tabs.setMode',{tabId:22,mode:'Chat'})),{code:'CONTAINER_MISMATCH'});
});

test('native screenshot works unattended with exact tab ID, including an inactive tab and after the former grant duration',async()=>{
  const h=screenshotHarness();
  const expected={mimeType:'image/jpeg',dataUrl:'data:image/jpeg;base64,/9j/2Q==',viewport:{width:1024,height:768},scale:0.5};
  assert.deepEqual(await h.shot({scale:0.5}),expected);
  h.tab.active=false;h.tick(901001);
  assert.deepEqual(await h.shot({scale:0.5,deadline:1000000}),expected);
  assert.deepEqual(h.calls.filter(c=>c[0]==='capture'),[['capture',11,{format:'jpeg',quality:70,scale:0.5}],['capture',11,{format:'jpeg',quality:70,scale:0.5}]]);
  assert.equal(h.calls.filter(c=>c[0]==='send').length,4);
  assert.ok(!h.calls.some(c=>c[0]==='updateTab'));
  assert.equal(h.router.authorizeScreenshot,undefined);
  assert.equal(h.browser.tabs.onUpdated.count(),0);
  assert.equal(h.browser.tabs.onRemoved.count(),0);
  assert.equal(h.browser.tabs.onDetached.count(),0);
});

test('screenshot rejects wrong stores, outside origins, private, unloaded and discarded targets before capture',async()=>{
  const h=screenshotHarness();
  for(const [tabId,code] of [[22,'CONTAINER_MISMATCH'],[33,'CONTAINER_MISMATCH'],[44,'URL_FORBIDDEN'],[999,'TAB_NOT_FOUND']])
    await assert.rejects(h.shot({tabId}),{code});
  for(const [change,code] of [[{incognito:true},'TAB_FORBIDDEN'],[{status:'loading'},'SCREENSHOT_TARGET_CHANGED'],[{discarded:true},'SCREENSHOT_TARGET_CHANGED'],[{pendingUrl:'https://example.com/'},'TARGET_CHANGED']]){
    const x=screenshotHarness();Object.assign(x.tab,change);await assert.rejects(x.shot(),{code});assert.equal(x.calls.length,0);
  }
  assert.equal(h.calls.length,0);
});

test('screenshot invalidates an in-flight image on target navigation, removal or detach and cleans up listeners',async()=>{
  for(const emit of [h=>h.browser.tabs.onUpdated.emit(11,{status:'loading'}),h=>h.browser.tabs.onRemoved.emit(11),
    h=>h.browser.tabs.onDetached.emit(11),h=>h.browser.tabs.onUpdated.emit(11,{url:h.tab.url}),h=>h.browser.tabs.onUpdated.emit(11,{discarded:true})]){
    const h=screenshotHarness();
    h.browser.tabs.captureTab=async id=>{assert.equal(id,11);emit(h);return 'data:image/jpeg;base64,/9j/2Q==';};
    await assert.rejects(h.shot(),{code:'SCREENSHOT_TARGET_CHANGED'});
    for(const name of ['onUpdated','onRemoved','onDetached'])assert.equal(h.browser.tabs[name].count(),0);
    h.browser.tabs.captureTab=async()=> 'data:image/jpeg;base64,/9j/2Q==';
    assert.equal((await h.shot()).mimeType,'image/jpeg');
  }
});

test('unrelated tab activation and events cannot retarget explicit native capture',async()=>{
  const h=screenshotHarness();
  h.browser.tabs.captureTab=async id=>{
    assert.equal(id,11);h.tab.active=false;
    h.browser.tabs.onActivated.emit({tabId:22,windowId:7});
    h.browser.tabs.onUpdated.emit(22,{status:'loading'});
    h.browser.tabs.onRemoved.emit(22);
    return 'data:image/jpeg;base64,/9j/2Q==';
  };
  assert.equal((await h.shot()).mimeType,'image/jpeg');
  assert.ok(!h.calls.some(c=>c[0]==='updateTab'));
});

test('screenshot rejects document change, changed geometry and sensitive preflight',async()=>{
  for(const [phase,code] of [['before','SCREENSHOT_SENSITIVE_PAGE'],['after','TARGET_CHANGED'],['scroll','SCREENSHOT_TARGET_CHANGED']]){
    const h=screenshotHarness();
    let count=0;const send=h.browser.tabs.sendMessage;
    h.browser.tabs.sendMessage=async (...args)=>{
      count++;
      if(phase==='before'||(phase==='after'&&count===2)) return {ok:false,error:{code,message:'guard failed'}};
      const response=await send(...args);
      if(phase==='scroll'&&count===2)response.result.scrollY=10;
      return response;
    };
    await assert.rejects(h.shot(),{code});
    assert.equal(h.calls.filter(c=>c[0]==='capture').length,phase==='before'?0:1);
    assert.equal(h.browser.tabs.onUpdated.count(),0);
  }
});

test('screenshot rejects oversize, invalid and native-denied image results without returning pixels',async()=>{
  for(const [image,code] of [['data:image/jpeg;base64,'+'A'.repeat(protocol.LIMITS.maxMessageBytes),'SCREENSHOT_TOO_LARGE'],
    ['data:image/png;base64,AAAA','SCREENSHOT_INVALID_IMAGE'],['data:image/jpeg;base64,invalid!','SCREENSHOT_INVALID_IMAGE']]){
    const h=screenshotHarness();h.browser.tabs.captureTab=async()=>image;
    await assert.rejects(h.shot(),{code});
  }
  const h=screenshotHarness();
  h.browser.tabs.captureTab=async()=>{throw Error('private native message');};
  await assert.rejects(h.shot(),{code:'SCREENSHOT_CAPTURE_FAILED'});
  assert.equal(h.browser.tabs.onUpdated.count(),0);
  h.browser.tabs.captureTab=async()=> 'data:image/jpeg;base64,/9j/2Q==';
  assert.equal((await h.shot()).mimeType,'image/jpeg');
});

test('screenshot discards capture if command expires or connection changes',async()=>{
  for(const kind of ['deadline','connection']){
    const h=screenshotHarness();let current=true;
    h.browser.tabs.captureTab=async()=>{
      if(kind==='deadline')h.tick(10001);else current=false;
      return 'data:image/jpeg;base64,/9j/2Q==';
    };
    await assert.rejects(h.router.dispatch(request('tabs.screenshot',{tabId:11}),{isCurrent:()=>current}),{code:kind==='deadline'?'COMMAND_EXPIRED':'CONNECTION_CHANGED'});
    assert.equal(h.browser.tabs.onUpdated.count(),0);
  }
});

test('screenshot refuses missing capture or invalidation APIs without a fallback',async()=>{
  for(const missing of ['captureTab','onUpdated','onRemoved','onDetached']){
    const h=screenshotHarness();delete h.browser.tabs[missing];
    await assert.rejects(h.shot(),{code:'SCREENSHOT_UNAVAILABLE'});
    assert.equal(h.calls.length,0);
  }
});

test('screenshot does not capture after navigation during packaged preflight, including same-URL reload',async()=>{
  const h=screenshotHarness();const send=h.browser.tabs.sendMessage;
  h.browser.tabs.sendMessage=async (...args)=>{h.browser.tabs.onUpdated.emit(11,{status:'loading'});return send(...args);};
  await assert.rejects(h.shot(),{code:'SCREENSHOT_TARGET_CHANGED'});
  assert.ok(!h.calls.some(c=>c[0]==='capture'));
});

test('broad manifest permission does not permit content injection into a changed outside-origin tab',async()=>{
  const h=harness();const inject=h.browser.tabs.executeScript;
  h.browser.tabs.executeScript=async (id,options)=>{
    const result=await inject(id,options);
    if(options.file==='/protocol.js')h.tabs.get(id).url='https://example.com/';
    return result;
  };
  await assert.rejects(h.router.dispatch(request('tabs.readText',{tabId:11})),{code:'URL_FORBIDDEN'});
  assert.deepEqual(h.calls.filter(c=>c[0]==='inject').map(c=>c[2].file),['/protocol.js']);
});

test('rectangular screenshots use native explicit-tab document rectangle without scrolling',async()=>{
  for(const cmd of ['tabs.screenshotFullPage','tabs.screenshotElement']){
    const h=screenshotHarness();
    const rect=cmd.endsWith('FullPage')?{x:0,y:0,width:1024,height:2400}:{x:10,y:500,width:100,height:50};
    h.browser.tabs.sendMessage=async()=>({ok:true,result:{viewport:{width:1024,height:768},scrollX:0,scrollY:0,rect}});
    const fields=cmd.endsWith('Element')?{selector:'#box'}:{};
    const result=await h.router.dispatch(request(cmd,{tabId:11,scale:0.5,...fields}));
    assert.deepEqual(result.rect,rect);
    assert.deepEqual(h.calls.filter(c=>c[0]==='capture'),[['capture',11,{format:'jpeg',quality:70,scale:0.5,rect}]]);
    assert.ok(!h.calls.some(c=>c[0]==='updateTab'));
    assert.equal(h.browser.tabs.onUpdated.count(),0);
  }
});
test('rectangular screenshot rejects changed geometry and oversized areas',async()=>{
  const h=screenshotHarness();
  let n=0;
  h.browser.tabs.sendMessage=async()=>({ok:true,result:{viewport:{width:1024,height:768},scrollX:0,scrollY:0,rect:{x:0,y:0,width:100,height:100+(n++)}}});
  await assert.rejects(h.router.dispatch(request('tabs.screenshotElement',{tabId:11,selector:'#box'})),{code:'SCREENSHOT_TARGET_CHANGED'});
  const huge=screenshotHarness();
  huge.browser.tabs.sendMessage=async()=>({ok:true,result:{viewport:{width:1024,height:768},scrollX:0,scrollY:0,rect:{x:0,y:0,width:10000,height:10000}}});
  await assert.rejects(huge.router.dispatch(request('tabs.screenshotFullPage',{tabId:11})),{code:'SCREENSHOT_VIEWPORT_TOO_LARGE'});
  assert.equal(huge.calls.filter(c=>c[0]==='capture').length,0);
});

test('image extraction injects its helper only in the named target and refuses navigation during injection', async () => {
  const h=harness();
  await assert.rejects(h.router.dispatch(request('tabs.extractImage',{tabId:22,selector:'img'})),{code:'CONTAINER_MISMATCH'});
  assert.equal(h.calls.length,0);
  await h.router.dispatch(request('tabs.extractImage',{tabId:11,selector:'img'}));
  assert.deepEqual(h.calls.filter(c=>c[0]==='inject').map(c=>c[2].file),['/protocol.js','/image-extraction.js','/content.js']);
  const sent=h.calls.find(c=>c[0]==='send');
  assert.equal(sent[1],11);
  assert.equal(sent[2].command.selector,'img');
  assert.equal(sent[2].documentToken,'document-1');
  const moved=harness(),inject=moved.browser.tabs.executeScript;
  moved.browser.tabs.executeScript=async(id,args)=>{
    const result=await inject(id,args);
    if(args.file==='/image-extraction.js') moved.tabs.get(id).url='https://chatgpt.com/c/changed';
    return result;
  };
  await assert.rejects(moved.router.dispatch(request('tabs.extractImage',{tabId:11,selector:'img'})),{code:'TARGET_CHANGED'});
  assert.equal(moved.calls.some(c=>c[0]==='send'),false);
});
