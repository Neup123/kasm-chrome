const { test } = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../extension/protocol');
const base = {id:'query-test',container:'test',tabId:1,selector:'button'};
for (const cmd of ['tabs.query','tabs.queryAll']) {
  test(cmd + ' validates selectors and rejects executable payloads', () => {
    assert.equal(protocol.validateCommand({...base,cmd}).selector,'button');
    assert.throws(() => protocol.validateCommand({...base,cmd,selector:''}));
    assert.throws(() => protocol.validateCommand({...base,cmd,code:'1+1'}));
  });
}

test('wait and scroll command fields are bounded', () => {
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.waitFor',condition:'present'}).condition,'present');
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.waitFor',condition:'arbitrary'}));
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.scroll',deltaY:100001}));
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.scroll',deltaY:-40}).deltaX,0);
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.scrollIntoView',selector:''}));
  for(const cmd of ['tabs.listLinks','tabs.listImages']) {
    const {selector,...fields}=base;
    assert.equal(protocol.validateCommand({...fields,cmd}).cmd,cmd);
    assert.throws(()=>protocol.validateCommand({...fields,cmd,script:'1'}));
  }
});

test('hover, focus and keyboard sequence validation', () => {
  for (const cmd of ['tabs.hover','tabs.focus']) {
    assert.equal(protocol.validateCommand({...base,cmd}).selector,'button');
    assert.throws(()=>protocol.validateCommand({...base,cmd,selector:''}));
  }
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.key',key:'Space'}).key,'Space');
  assert.deepEqual(protocol.validateCommand({...base,cmd:'tabs.keySequence',keys:['Ctrl+A','Shift+Tab','Insert']}).keys,['Ctrl+A','Shift+Tab','Insert']);
  for(const keys of [[],Array(17).fill('Enter'),['Ctrl+Ctrl+A'],['F12'],['A']]) {
    assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.keySequence',keys}));
  }
});

test('rectangular screenshots validate scale and element selector without arbitrary rectangles',()=>{
  const {selector,...fields}=base;
  assert.equal(protocol.validateCommand({...fields,cmd:'tabs.screenshotFullPage',scale:0.5}).scale,0.5);
  assert.throws(()=>protocol.validateCommand({...fields,cmd:'tabs.screenshotFullPage',rect:{x:0,y:0,width:1,height:1}}));
  assert.throws(()=>protocol.validateCommand({...fields,cmd:'tabs.screenshotElement'}));
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.screenshotElement',scale:2}));
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.screenshotElement'}).selector,'button');
});

test('metadata and frame inventory permit only scoped tab fields',()=>{
  const {selector,...fields}=base;
  for(const cmd of ['tabs.pageMetadata','tabs.listFrames']){
    assert.equal(protocol.validateCommand({...fields,cmd}).cmd,cmd);
    for(const extra of [{frameId:1},{script:'1'},{selector:'iframe'}])
      assert.throws(()=>protocol.validateCommand({...fields,cmd,...extra}));
  }
});
