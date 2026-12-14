'use strict';

// Single append-only transition: absent -> accepted. Acceptance is not success.
// Commit the ID digest before any browser dispatch; never store the payload.
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_LEDGER_PATH = '/var/lib/kasm-driver/acceptance.sqlite';
const DEFAULT_CAPACITY = 1_000_000;
const BOOTSTRAP_MARKER = '.ledger-initialized';
const MARKER_CONTENT = 'kasm-driver-ledger-v1\n';
const ACCEPTED_SCHEMA = 'CREATE TABLE accepted (seq INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64), accepted_at INTEGER NOT NULL) STRICT';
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
  db.exec(`BEGIN IMMEDIATE; ${ACCEPTED_SCHEMA}; PRAGMA user_version=1; COMMIT;`);
}

// Exclusive low-level initialization. The startup guard is the only runtime
// caller; an existing file is never overwritten, even if empty or corrupt.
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
    if (!memory) {
      const info = fs.lstatSync(filename);
      if (!info.isFile() || info.size === 0 || info.nlink !== 1) throw new Error('Ledger file missing or invalid');
    }
    db = new DatabaseSync(filename, { timeout: 1000, allowExtension: false });
    configure(db, memory);
    if (memory) initializeSchema(db);
    if (db.prepare('PRAGMA user_version').get().user_version !== 1 ||
        db.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw new Error('Invalid command ledger');
    const schema = db.prepare('SELECT name, type, tbl_name, sql FROM sqlite_schema ORDER BY name').all();
    if (schema.length !== 2 || schema[0].name !== 'accepted' || schema[0].type !== 'table' ||
        schema[0].tbl_name !== 'accepted' || schema[0].sql !== ACCEPTED_SCHEMA ||
        schema[1].name !== 'sqlite_autoindex_accepted_1' || schema[1].type !== 'index' ||
        schema[1].tbl_name !== 'accepted' || schema[1].sql !== null)
      throw new Error('Unexpected command ledger schema');
    if (!memory) fs.chmodSync(filename, 0o600);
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

// Bootstrap states: empty + explicit first-deployment opt-in -> durable
// marker -> exclusive SQLite initialization -> valid ledger. A valid ledger
// is reopened with either flag. Foreign contents, marker without database,
// invalid schema or interrupted initialization refuse startup; never repair.
function assertLedgerMounted(filename, mountInfo = fs.readFileSync('/proc/self/mountinfo', 'utf8')) {
  const directory = path.dirname(filename);
  if (!mountInfo.split('\n').some(line => line.split(' ')[4] === directory))
    throw new Error('Persistent ledger mount required');
}

function syncDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function writeBootstrapMarker(directory) {
  const fd = fs.openSync(path.join(directory, BOOTSTRAP_MARKER), 'wx', 0o600);
  try {
    fs.writeFileSync(fd, MARKER_CONTENT);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  syncDirectory(directory);
}

function openStartupLedger(filename, bootstrap, capacity = DEFAULT_CAPACITY) {
  if (bootstrap !== '0' && bootstrap !== '1') throw new Error('Invalid first-start ledger opt-in');
  const directory = path.dirname(filename);
  const basename = path.basename(filename);
  const marker = path.join(directory, BOOTSTRAP_MARKER);
  if (!fs.lstatSync(directory).isDirectory() || fs.realpathSync(directory) !== path.resolve(directory))
    throw new Error('Invalid ledger directory');
  const entries = fs.readdirSync(directory);
  const allowed = new Set([basename, basename + '-journal', BOOTSTRAP_MARKER]);
  for (const entry of entries) {
    if (!allowed.has(entry)) throw new Error('Unexpected contents in ledger volume');
    const info = fs.lstatSync(path.join(directory, entry));
    if (!info.isFile() || info.nlink !== 1) throw new Error('Unexpected ledger file type');
  }
  if (entries.includes(BOOTSTRAP_MARKER)) {
    if (fs.statSync(marker).size !== Buffer.byteLength(MARKER_CONTENT) ||
        fs.readFileSync(marker, 'utf8') !== MARKER_CONTENT)
      throw new Error('Invalid ledger initialization marker');
  }
  if (!entries.includes(basename)) {
    if (entries.length || bootstrap !== '1') throw new Error('Missing ledger; initialization refused');
    writeBootstrapMarker(directory);
    if (fs.readdirSync(directory).some(entry => entry !== BOOTSTRAP_MARKER))
      throw new Error('Unexpected contents during ledger initialization');
    initializeAcceptanceLedger(filename);
    syncDirectory(directory);
  }
  const ledger = openAcceptanceLedger(filename, capacity);
  try {
    // Migrate an existing, validated v1 ledger created by the former explicit
    // initializer. Never create a database on a nonempty volume.
    if (!fs.existsSync(marker)) writeBootstrapMarker(directory);
    return ledger;
  } catch (error) {
    ledger.close();
    throw error;
  }
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--initialize')
      throw new Error('Explicit initialization argument required');
    assertLedgerMounted(DEFAULT_LEDGER_PATH);
    openStartupLedger(DEFAULT_LEDGER_PATH, '1').close();
    process.stdout.write('PASS: private command acceptance ledger ready\n');
  } catch {
    process.stderr.write('Command acceptance ledger initialization refused or failed; do not overwrite existing history.\n');
    process.exitCode = 1;
  }
}

module.exports = { openAcceptanceLedger, initializeAcceptanceLedger, openStartupLedger, assertLedgerMounted, BOOTSTRAP_MARKER, ACCEPTANCE, LEDGER_STATE, DEFAULT_CAPACITY, DEFAULT_LEDGER_PATH };
