'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../extension/protocol');

test('origin allowlist rejects lookalikes, alternate ports and credentials', () => {
  for (const url of ['https://chatgpt.com/', 'http://driver:8080/fixtures/session']) assert.equal(protocol.isAllowedUrl(url), true);
  for (const url of ['http://chatgpt.com/', 'https://chatgpt.com.evil.test/', 'https://a.chatgpt.com/', 'https://chatgpt.com:444/', 'https://user@chatgpt.com/', 'http://driver/', 'http://driver:8081/', 'file:///etc/passwd', 'about:blank', 'javascript:alert(1)']) assert.equal(protocol.isAllowedUrl(url), false, url);
});

test('every tab command requires exact container, bounded data and correct fields', () => {
  const base = {id:'test-1',cmd:'tabs.type',tabId:3,container:'ChatGPT 1',selector:'#prompt-textarea',text:'A small test'};
  assert.deepEqual(protocol.validateCommand(base), base);
  for (const changed of [{container:''}, {container:' ChatGPT 1'}, {container:undefined}, {tabId:-1}, {selector:''}, {text:'x'.repeat(protocol.LIMITS.maxTextLength+1)}, {text:123}, {clear:'yes'}]) {
    assert.throws(() => protocol.validateCommand({...base,...changed}), protocol.ProtocolError);
  }
  assert.throws(() => protocol.validateCommand({...base,apiKey:'must-never-forward'}), /Unexpected/);
});

test('arbitrary code cannot use the diagnostic probe command', () => {
  const base={id:'eval-1',cmd:'tabs.eval',container:'ChatGPT 1',tabId:4,probe:'page'};
  assert.equal(protocol.validateCommand(base).probe, 'page');
  for(const key of ['code','script','expression','expr']) assert.throws(()=>protocol.validateCommand({...base,[key]:'fetch("https://evil.test")'}),{code:'REMOTE_CODE_FORBIDDEN'});
  assert.throws(()=>protocol.validateCommand({...base,probe:'cookies'}), protocol.ProtocolError);
});

test('IDs, deadlines and timeouts reject invalid wire values', () => {
  const base={id:'list-1',cmd:'containers.list'};
  for(const change of [{id:'new\nline'},{id:'__bad'},{deadline:NaN},{timeoutMs:60001},{timeoutMs:99},{container:'ChatGPT 1'}]) assert.throws(()=>protocol.validateCommand({...base,...change}),protocol.ProtocolError);
});

test('conversation commands validate bounded explicit controls', () => {
  const base={id:'new-command',container:'ChatGPT 1',tabId:11};
  for(const effort of ['Low','Medium','High']) assert.equal(protocol.validateCommand({...base,cmd:'tabs.setEffort',effort}).effort,effort);
  for(const effort of ['Pro','Extra High',undefined]) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.setEffort',effort}));
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.approve',service:'GitHub'}).service,'GitHub');
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.approve'}).service,undefined);
  for(const service of [' GitHub','GitHub\n','<script>',123]) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.approve',service}));
  for(const key of ['Escape','Enter','ArrowDown','Ctrl+Shift+M']) assert.equal(protocol.validateCommand({...base,cmd:'tabs.key',key}).key,key);
  for(const key of ['F12','M','Ctrl+Ctrl+M','Ctrl+','Ctrl+evil','Ctrl+Shift+M+Enter']) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.key',key}));
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.approve',code:'anything'}));
});

test('viewport commands require bounded coordinates and single-use inspection ID',()=>{
  const base={id:'coord',container:'ChatGPT 1',tabId:11};
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.inspectAt',x:1.5,y:0}).x,1.5);
  for(const x of [-1,NaN,Infinity,32768,'10',undefined]) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.inspectAt',x,y:1}));
  const click={...base,cmd:'tabs.clickAt',x:1,y:2,inspectionId:'a'.repeat(32)};
  assert.deepEqual(protocol.validateCommand(click),click);
  for(const inspectionId of [undefined,'bad','A'.repeat(32)]) assert.throws(()=>protocol.validateCommand({...click,inspectionId}));
  assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.mapInteractive',code:'document.cookie'}));
});

test('mode and screenshot commands require explicit bounded data only',()=>{
  const base={id:'mode-shot',container:'ChatGPT 1',tabId:11};
  assert.deepEqual(protocol.validateCommand({...base,cmd:'tabs.getMode'}),{...base,cmd:'tabs.getMode'});
  for(const mode of protocol.MODES) assert.equal(protocol.validateCommand({...base,cmd:'tabs.setMode',mode}).mode,mode);
  for(const mode of ['Pro','Codex','work','Extra High',undefined]) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.setMode',mode}),{code:'INVALID_COMMAND'});
  assert.equal(protocol.validateCommand({...base,cmd:'tabs.screenshot'}).scale,undefined);
  for(const scale of protocol.SCREENSHOT_SCALES) assert.equal(protocol.validateCommand({...base,cmd:'tabs.screenshot',scale}).scale,scale);
  for(const scale of [0,2,NaN,'0.5',0.3]) assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.screenshot',scale}),{code:'INVALID_COMMAND'});
  for(const extra of [{url:'https://chatgpt.com/'},{windowId:1},{selector:'body'},{code:'anything'}])
    assert.throws(()=>protocol.validateCommand({...base,cmd:'tabs.screenshot',...extra}),{code:'INVALID_COMMAND'});
});
