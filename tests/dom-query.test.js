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
