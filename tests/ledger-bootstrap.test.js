'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openStartupLedger, openAcceptanceLedger, initializeAcceptanceLedger,
  assertLedgerMounted, BOOTSTRAP_MARKER, ACCEPTANCE } = require('../driver/acceptance-ledger.js');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-bootstrap-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, filename: path.join(directory, 'acceptance.sqlite'),
    marker: path.join(directory, BOOTSTRAP_MARKER) };
}

test('fresh opt-in initializes once; either flag reopens accepted IDs', t => {
  const { directory, filename, marker } = fixture(t);
  for (const flag of ['0', 'true', '']) {
    assert.throws(() => openStartupLedger(filename, flag));
    assert.deepEqual(fs.readdirSync(directory), []);
  }
  let ledger = openStartupLedger(filename, '1', 2);
  assert.equal(ledger.snapshot().used, 0);
  assert.equal(ledger.reserve('accepted-before-restart'), ACCEPTANCE.ACCEPTED);
  ledger.close();
  assert.equal(fs.statSync(filename).mode & 0o777, 0o600);
  assert.equal(fs.statSync(marker).mode & 0o777, 0o600);
  const markerBefore = fs.readFileSync(marker);
  for (const flag of ['1', '0']) {
    ledger = openStartupLedger(filename, flag, 2);
    assert.equal(ledger.snapshot().used, 1);
    assert.equal(ledger.reserve('accepted-before-restart'), ACCEPTANCE.DUPLICATE);
    ledger.close();
    assert.deepEqual(fs.readFileSync(marker), markerBefore);
  }
});

test('missing database after initialization or interrupted marker never creates history', t => {
  const { filename, marker } = fixture(t);
  openStartupLedger(filename, '1').close();
  const before = fs.readFileSync(marker);
  fs.unlinkSync(filename);
  for (const flag of ['1', '0']) {
    assert.throws(() => openStartupLedger(filename, flag), /initialization refused/);
    assert.equal(fs.existsSync(filename), false);
    assert.deepEqual(fs.readFileSync(marker), before);
  }
});

test('foreign contents and journal alone refuse bootstrap without changes', t => {
  const { directory, filename } = fixture(t);
  for (const file of ['foreign', 'acceptance.sqlite-journal']) {
    const target = path.join(directory, file);
    fs.writeFileSync(target, 'preserve');
    assert.throws(() => openStartupLedger(filename, '1'));
    assert.equal(fs.readFileSync(target, 'utf8'), 'preserve');
    assert.equal(fs.existsSync(filename), false);
    fs.unlinkSync(target);
  }
});

test('empty, corrupt and wrong-schema databases are not reset', t => {
  const { directory, filename, marker } = fixture(t);
  for (const content of ['', 'not SQLite']) {
    fs.writeFileSync(filename, content);
    assert.throws(() => openStartupLedger(filename, '1'));
    assert.equal(fs.readFileSync(filename, 'utf8'), content);
    assert.equal(fs.existsSync(marker), false);
  }
  fs.unlinkSync(filename);
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE accepted(seq INTEGER PRIMARY KEY,digest TEXT,accepted_at INTEGER); PRAGMA user_version=1;');
  db.close();
  assert.throws(() => openStartupLedger(filename, '1'));
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(fs.readdirSync(directory), ['acceptance.sqlite']);
});

test('validated legacy ledger gets marker without changing acceptance history', t => {
  const { filename, marker } = fixture(t);
  initializeAcceptanceLedger(filename);
  const previous = openAcceptanceLedger(filename);
  previous.reserve('legacy-id');
  previous.close();
  assert.equal(fs.existsSync(marker), false);
  const migrated = openStartupLedger(filename, '0');
  assert.equal(migrated.reserve('legacy-id'), ACCEPTANCE.DUPLICATE);
  migrated.close();
  assert.equal(fs.existsSync(marker), true);
});

test('symlink, hard link and corrupt marker fail closed', t => {
  const { directory, filename, marker } = fixture(t);
  fs.symlinkSync('/missing-fixture', filename);
  assert.throws(() => openStartupLedger(filename, '1'));
  assert.equal(fs.lstatSync(filename).isSymbolicLink(), true);
  fs.unlinkSync(filename);
  initializeAcceptanceLedger(filename);
  fs.linkSync(filename, marker);
  assert.throws(() => openStartupLedger(filename, '1'));
  fs.unlinkSync(marker);
  fs.writeFileSync(marker, 'invalid');
  assert.throws(() => openStartupLedger(filename, '1'), /Invalid ledger initialization marker/);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'invalid');
  assert.equal(fs.readdirSync(directory).length, 2);
});

test('mount guard requires exact ledger directory, not root or a nested mount', () => {
  const filename = '/var/lib/kasm-driver/acceptance.sqlite';
  const mount = target => '36 25 0:32 / ' + target + ' rw - ext4 /dev/fixture rw';
  assert.doesNotThrow(() => assertLedgerMounted(filename, mount('/var/lib/kasm-driver')));
  for (const target of ['/', '/var/lib', '/var/lib/kasm-driver/nested']) {
    assert.throws(() => assertLedgerMounted(filename, mount(target)), /Persistent ledger mount required/);
  }
});
