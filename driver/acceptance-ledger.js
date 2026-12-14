'use strict';

// Single append-only transition: absent -> accepted. Acceptance is not success.
// Commit the ID digest before any browser dispatch; never store the payload.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const DEFAULT_LEDGER_PATH = '/var/lib/kasm-driver/acceptance.sqlite';
const DEFAULT_CAPACITY = 1_000_000;
const ACCEPTANCE = Object.freeze({ ACCEPTED: 'accepted', DUPLICATE: 'duplicate', FULL: 'full' });
// Operational state is derived, not persisted as a second state machine.
const LEDGER_STATE = Object.freeze({ AVAILABLE: 'available', FULL: 'full', UNAVAILABLE: 'unavailable' });

function configure(db, memory = false) {
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA;');
  if (db.prepare('PRAGMA synchronous').get().synchronous !== 3 ||
      (!memory && db.prepare('PRAGMA journal_mode').get().journal_mode !== 'delete'))
    throw new Error('Ledger durability settings unavailable');
}

function initializeSchema(db) {
  db.exec('BEGIN IMMEDIATE; CREATE TABLE accepted (seq INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64), accepted_at INTEGER NOT NULL) STRICT; PRAGMA user_version=1; COMMIT;');
}

// Explicit one-time provisioning only. O_EXCL refuses an existing path, even
// an empty or corrupt file. Runtime startup never invokes this function.
function initializeAcceptanceLedger(filename) {
  if (typeof filename !== 'string' || !filename || filename === ':memory:')
    throw new Error('Invalid ledger initialization path');
  let db;
  try {
    fs.closeSync(fs.openSync(filename, 'wx', 0o600));
    db = new DatabaseSync(filename, { timeout: 1000, allowExtension: false });
    configure(db);
    initializeSchema(db);
  } catch {
    // Leave uncertain/partial storage intact for operator inspection.
    throw new Error('Ledger initialization refused or failed');
  } finally { db?.close(); }
}

function openAcceptanceLedger(filename, capacity = DEFAULT_CAPACITY) {
  if (typeof filename !== 'string' || !filename || !Number.isSafeInteger(capacity) || capacity < 1)
    throw new Error('Invalid command ledger configuration');
  const memory = filename === ':memory:';
  let db;
  try {
    if (!memory && !fs.statSync(filename).isFile()) throw new Error('Ledger file missing or invalid');
    db = new DatabaseSync(filename, { timeout: 1000, allowExtension: false });
    configure(db, memory);
    if (memory) initializeSchema(db);
    if (db.prepare('PRAGMA user_version').get().user_version !== 1 ||
        db.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw new Error('Invalid command ledger');
    if (filename !== ':memory:') fs.chmodSync(filename, 0o600);
    const lookup = db.prepare('SELECT 1 AS found FROM accepted WHERE digest=?');
    const size = db.prepare('SELECT COALESCE(MAX(seq),0) AS size FROM accepted');
    const used = () => size.get().size;
    const atCapacity = count => count >= capacity;
    const insert = db.prepare('INSERT INTO accepted(digest,accepted_at) VALUES (?,?)');
    const digest = id => createHash('sha256').update(id).digest('hex');
    let closed = false;
    return {
      has(id) { return Boolean(lookup.get(digest(id))); },
      snapshot() {
        const count = used();
        return { state: atCapacity(count) ? LEDGER_STATE.FULL : LEDGER_STATE.AVAILABLE, used: count, capacity };
      },
      reserve(id) {
        const key = digest(id);
        db.exec('BEGIN IMMEDIATE');
        try {
          let result;
          if (lookup.get(key)) result = ACCEPTANCE.DUPLICATE;
          else if (atCapacity(used())) result = ACCEPTANCE.FULL;
          else {
            if (insert.run(key, Date.now()).changes !== 1) throw new Error('Ledger insert failed');
            result = ACCEPTANCE.ACCEPTED;
          }
          db.exec('COMMIT');
          return result;
        } catch (error) {
          try { db.exec('ROLLBACK'); } catch { /* never dispatch after an uncertain commit */ }
          throw error;
        }
      },
      close() { if (!closed) { db.close(); closed = true; } },
    };
  } catch {
    try { db?.close(); } catch {}
    throw new Error('Command acceptance ledger could not be opened safely');
  }
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--initialize')
      throw new Error('Explicit initialization argument required');
    initializeAcceptanceLedger(DEFAULT_LEDGER_PATH);
    process.stdout.write('PASS: new private command acceptance ledger initialized\n');
  } catch {
    process.stderr.write('Command acceptance ledger initialization refused or failed; do not overwrite existing history.\n');
    process.exitCode = 1;
  }
}

module.exports = { openAcceptanceLedger, initializeAcceptanceLedger, ACCEPTANCE, LEDGER_STATE, DEFAULT_CAPACITY, DEFAULT_LEDGER_PATH };
