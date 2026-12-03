'use strict';

// Single append-only transition: absent -> accepted. Acceptance is not success.
// Commit the ID digest before any browser dispatch; never store the payload.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const DEFAULT_LEDGER_PATH = '/var/lib/kasm-driver/acceptance.sqlite';
const DEFAULT_CAPACITY = 1_000_000;
const ACCEPTANCE = Object.freeze({ ACCEPTED: 'accepted', DUPLICATE: 'duplicate', FULL: 'full' });

function openAcceptanceLedger(filename, capacity = DEFAULT_CAPACITY) {
  if (typeof filename !== 'string' || !filename || !Number.isSafeInteger(capacity) || capacity < 1)
    throw new Error('Invalid command ledger configuration');
  const fresh = filename === ':memory:' || !fs.existsSync(filename);
  let db;
  try {
    db = new DatabaseSync(filename, { timeout: 1000, allowExtension: false });
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA;');
    if (fresh) {
      db.exec('BEGIN IMMEDIATE; CREATE TABLE accepted (seq INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64), accepted_at INTEGER NOT NULL) STRICT; PRAGMA user_version=1; COMMIT;');
    }
    if (db.prepare('PRAGMA user_version').get().user_version !== 1 ||
        db.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw new Error('Invalid command ledger');
    if (filename !== ':memory:') fs.chmodSync(filename, 0o600);
    const lookup = db.prepare('SELECT 1 AS found FROM accepted WHERE digest=?');
    const size = db.prepare('SELECT COALESCE(MAX(seq),0) AS size FROM accepted');
    const insert = db.prepare('INSERT INTO accepted(digest,accepted_at) VALUES (?,?)');
    const digest = id => createHash('sha256').update(id).digest('hex');
    let closed = false;
    return {
      has(id) { return Boolean(lookup.get(digest(id))); },
      reserve(id) {
        const key = digest(id);
        db.exec('BEGIN IMMEDIATE');
        try {
          let result;
          if (lookup.get(key)) result = ACCEPTANCE.DUPLICATE;
          else if (size.get().size >= capacity) result = ACCEPTANCE.FULL;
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

module.exports = { openAcceptanceLedger, ACCEPTANCE, DEFAULT_CAPACITY, DEFAULT_LEDGER_PATH };
