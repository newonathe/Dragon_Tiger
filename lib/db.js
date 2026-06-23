// lib/db.js — thin, dependency-free Promise wrapper over native IndexedDB.
//
// ===================== NO NETWORK. ON-DEVICE ONLY. =====================
// This module never makes a network request. All data is stored locally in
// IndexedDB and never leaves the device. The user can export it (exportAllJson)
// or wipe it (clearAllData).
//
// ========================= CONCURRENCY MODEL ===========================
// The one field that MUST stay consistent under concurrent writes is the
// running balance. We never let the caller compute it and never derive it by
// reading "the last round" (Date.now() collisions make round ordering
// ambiguous). Instead the authoritative cumulative balance is maintained on the
// SESSION row (`currentBalance`), and appendRound reads it + writes the new
// round + writes the updated session ALL INSIDE ONE readwrite transaction over
// both stores. IndexedDB serializes overlapping readwrite transactions, so N
// concurrent appendRound calls run one-at-a-time and no update is lost.
//
// TRANSACTION RULE: inside runTx() you may ONLY await promisified IDB requests
// (issued synchronously in the await continuation). Awaiting any non-IDB promise
// would let the transaction auto-commit and throw TransactionInactiveError.
// =======================================================================
//
// ========================= UPGRADE STRATEGY ============================
// migrate() switches on event.oldVersion and applies additive steps in order
// (v0->1 creates the stores/indexes; a future v1->2 would add fields/indexes).
// Every step guards with objectStoreNames.contains(...) so re-running is safe.
// We also set db.onversionchange to close this connection when another tab needs
// to upgrade, preventing a multi-tab "blocked" deadlock, and surface onblocked.
// To bump: raise DB_VERSION and add an `if (oldVersion < N) {...}` branch.
// =======================================================================

import { CONSTANTS } from './engine.js'; // single source of truth for game math

const DEFAULT_DB_NAME = 'dtc';
const DB_VERSION = 1;

const STORES = Object.freeze({ SESSIONS: 'sessions', ROUNDS: 'rounds', SETTINGS: 'settings' });

const TABLE_TYPES = Object.freeze(new Set(['STANDARD_11_1', 'SA_8_1', 'LIGHTNING']));
const SIDES = Object.freeze(new Set(['DRAGON', 'TIGER']));
const BET_SIDES = Object.freeze(new Set(['DRAGON', 'TIGER', 'TIE', 'NONE']));
const RESULTS = Object.freeze(new Set(['DRAGON', 'TIGER', 'TIE']));
const SESSION_STATUS = Object.freeze(new Set(['active', 'ended', 'locked']));

// Module-level singleton connection (set by initDb).
let _db = null;
let _dbName = DEFAULT_DB_NAME;

// ----------------------------- low-level helpers -----------------------------

function requireDb() {
  if (!_db) throw new Error('db not initialized — call initDb() first');
  return _db;
}

/** Resolve/reject from a single IDBRequest. */
function promisifyRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IDB request failed'));
  });
}

/**
 * Run `fn(tx)` inside a transaction and resolve with fn's return value when the
 * transaction COMMITS (tx.oncomplete). If fn throws, the transaction is aborted
 * and the promise rejects. fn may be async but must only await promisified IDB
 * requests on this same transaction (see TRANSACTION RULE above).
 */
function runTx(storeNames, mode, fn) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = requireDb().transaction(storeNames, mode);
    } catch (err) {
      reject(err);
      return;
    }
    let result;
    let settled = false;
    const finish = (cb, val) => { if (!settled) { settled = true; cb(val); } };
    tx.oncomplete = () => finish(resolve, result);
    tx.onerror = () => finish(reject, tx.error || new Error('transaction error'));
    tx.onabort = () => finish(reject, tx.error || new Error('transaction aborted'));
    // Invoke fn SYNCHRONOUSLY so its first IDB request is issued in the same tick the
    // transaction was created, while it is guaranteed active (safest across engines).
    let pending;
    try {
      pending = Promise.resolve(fn(tx));
    } catch (err) {
      try { tx.abort(); } catch (_) { /* already inactive */ }
      finish(reject, err);
      return;
    }
    pending
      .then((r) => { result = r; })       // commit fires tx.oncomplete -> resolve(result)
      .catch((err) => {
        try { tx.abort(); } catch (_) { /* already inactive */ }
        finish(reject, err);
      });
  });
}

/** RFC4122 v4 UUID. Prefers crypto.randomUUID; falls back where it is absent. */
function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0'));
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

/** Round to cents to avoid floating-point drift on maintained money fields. */
function round2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

function isFiniteNumber(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

// ----------------------------- schema / lifecycle -----------------------------

function migrate(db, oldVersion, upgradeTx) {
  // v0 -> 1: create all stores and indexes.
  if (oldVersion < 1) {
    if (!db.objectStoreNames.contains(STORES.SESSIONS)) {
      const s = db.createObjectStore(STORES.SESSIONS, { keyPath: 'id' });
      s.createIndex('by_startTs', 'startTs', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.ROUNDS)) {
      const r = db.createObjectStore(STORES.ROUNDS, { keyPath: 'id' });
      r.createIndex('by_session', 'sessionId', { unique: false });
      r.createIndex('by_session_ts', ['sessionId', 'ts'], { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
      db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
    }
  }
  // Future migrations go here, e.g.:
  // if (oldVersion < 2) {
  //   const s = upgradeTx.objectStore(STORES.SESSIONS);
  //   if (!s.indexNames.contains('by_status')) s.createIndex('by_status', 'status');
  // }
  void upgradeTx;
}

/**
 * Open (and upgrade if needed) the database. Idempotent: returns the existing
 * connection if already open for the same name. Pass a custom name for tests so
 * production data in "dtc" is never touched.
 */
export async function initDb(dbName = DEFAULT_DB_NAME) {
  if (_db && _dbName === dbName) return true;
  if (_db && _dbName !== dbName) closeDb();
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is unavailable in this environment');
  }
  _dbName = dbName;
  _db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = (event) => {
      migrate(req.result, event.oldVersion, req.transaction);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('failed to open database'));
    req.onblocked = () => reject(new Error('database open blocked by another connection'));
  });
  // Let another tab upgrade us instead of deadlocking on "blocked".
  _db.onversionchange = () => { closeDb(); };
  return true;
}

/** Close the connection (so deleteDatabase/upgrades are not blocked). */
export function closeDb() {
  if (_db) { try { _db.close(); } catch (_) { /* noop */ } }
  _db = null;
}

/** Introspect the live schema (stores + indexes). Useful for tests/diagnostics. */
export async function getSchema() {
  const db = requireDb();
  const stores = [...db.objectStoreNames].sort();
  const indexes = {};
  if (stores.length) {
    const tx = db.transaction(stores, 'readonly');
    for (const name of stores) indexes[name] = [...tx.objectStore(name).indexNames].sort();
    tx.abort(); // read-only introspection; nothing to commit
  }
  return { stores, indexes };
}

// ----------------------------- sessions -----------------------------

/**
 * Create and persist a new (active) session. Lifecycle fields are managed here:
 * status='active', endTs/endReason=null, plus maintained currentBalance and
 * roundCount. Returns the stored session object (a plain object, no IDB leak).
 */
export async function createSession(obj = {}) {
  const startBankroll = obj.startBankroll;
  const unit = obj.unit;
  if (!isFiniteNumber(startBankroll) || startBankroll <= 0) {
    throw new Error('createSession: startBankroll must be a positive number');
  }
  if (!isFiniteNumber(unit) || unit <= 0) {
    throw new Error('createSession: unit must be a positive number');
  }
  if (!TABLE_TYPES.has(obj.tableType)) {
    throw new Error(`createSession: invalid tableType ${JSON.stringify(obj.tableType)}`);
  }
  for (const k of ['stopLossUnits', 'winGoalUnits']) {
    if (!isFiniteNumber(obj[k]) || obj[k] < 0) {
      throw new Error(`createSession: ${k} must be a non-negative number`);
    }
  }
  if (obj.timeLimitMin != null && (!isFiniteNumber(obj.timeLimitMin) || obj.timeLimitMin <= 0)) {
    throw new Error('createSession: timeLimitMin must be null or a positive number');
  }

  const session = {
    id: typeof obj.id === 'string' && obj.id ? obj.id : uuid(),
    startTs: isFiniteNumber(obj.startTs) ? obj.startTs : Date.now(),
    endTs: null,
    startBankroll,
    unit,
    stopLossUnits: obj.stopLossUnits,
    winGoalUnits: obj.winGoalUnits,
    timeLimitMin: obj.timeLimitMin != null ? obj.timeLimitMin : null,
    tableType: obj.tableType,
    status: 'active',
    endReason: null,
    // Maintained fields (extension to the spec) — required for atomic running balance.
    currentBalance: round2(startBankroll),
    roundCount: 0,
  };

  await runTx(STORES.SESSIONS, 'readwrite', (tx) =>
    promisifyRequest(tx.objectStore(STORES.SESSIONS).add(session))
  );
  return session;
}

/**
 * Return the current active session, or null. If more than one is active (which
 * the app layer should prevent), returns the most recently started and warns.
 */
export async function getActiveSession() {
  const all = await runTx(STORES.SESSIONS, 'readonly', (tx) =>
    promisifyRequest(tx.objectStore(STORES.SESSIONS).getAll())
  );
  const active = all.filter((s) => s.status === 'active').sort((a, b) => b.startTs - a.startTs);
  if (active.length > 1) {
    console.warn(`getActiveSession: ${active.length} active sessions found; returning the most recent.`);
  }
  return active[0] || null;
}

async function _setSessionEnded(id, status, reason) {
  if (typeof id !== 'string' || !id) throw new Error('session id is required');
  return runTx(STORES.SESSIONS, 'readwrite', async (tx) => {
    const store = tx.objectStore(STORES.SESSIONS);
    const session = await promisifyRequest(store.get(id));
    if (!session) throw new Error(`session ${id} not found`);
    session.status = status;
    session.endReason = reason != null ? reason : null;
    session.endTs = Date.now();
    await promisifyRequest(store.put(session));
    return session;
  });
}

/** Mark a session ended (user stopped). */
export async function endSession(id, reason) {
  return _setSessionEnded(id, 'ended', reason);
}

/** Lock a session (guardrail stop: stop-loss / win-goal / time / tilt). */
export async function lockSession(id, reason) {
  return _setSessionEnded(id, 'locked', reason);
}

// ----------------------------- rounds -----------------------------

/**
 * Append a round and update the session's running balance ATOMICALLY in one
 * transaction. The DB OWNS runningBalance: any caller-supplied runningBalance is
 * ignored and overwritten with the computed value. Safe under concurrency.
 */
export async function appendRound(obj = {}) {
  if (typeof obj.sessionId !== 'string' || !obj.sessionId) {
    throw new Error('appendRound: sessionId is required');
  }
  if (!SIDES.has(obj.recommendedSide)) {
    throw new Error(`appendRound: invalid recommendedSide ${JSON.stringify(obj.recommendedSide)}`);
  }
  if (!BET_SIDES.has(obj.betSide)) {
    throw new Error(`appendRound: invalid betSide ${JSON.stringify(obj.betSide)}`);
  }
  if (!RESULTS.has(obj.result)) {
    throw new Error(`appendRound: invalid result ${JSON.stringify(obj.result)}`);
  }
  if (!isFiniteNumber(obj.stake) || obj.stake < 0) {
    throw new Error('appendRound: stake must be a non-negative number');
  }
  if (!isFiniteNumber(obj.pnl)) {
    throw new Error('appendRound: pnl must be a finite number');
  }

  return runTx([STORES.SESSIONS, STORES.ROUNDS], 'readwrite', async (tx) => {
    const sessions = tx.objectStore(STORES.SESSIONS);
    const rounds = tx.objectStore(STORES.ROUNDS);

    const session = await promisifyRequest(sessions.get(obj.sessionId));
    if (!session) throw new Error(`appendRound: session ${obj.sessionId} not found`);

    const newBalance = round2(session.currentBalance + obj.pnl);
    const record = {
      id: typeof obj.id === 'string' && obj.id ? obj.id : uuid(),
      sessionId: obj.sessionId,
      ts: isFiniteNumber(obj.ts) ? obj.ts : Date.now(),
      recommendedSide: obj.recommendedSide,
      betSide: obj.betSide,
      stake: obj.stake,
      result: obj.result,
      pnl: obj.pnl,
      runningBalance: newBalance, // authoritative; overrides any caller value
    };

    await promisifyRequest(rounds.add(record)); // .add => fails loudly on duplicate id
    session.currentBalance = newBalance;
    session.roundCount = (session.roundCount || 0) + 1;
    await promisifyRequest(sessions.put(session));
    return record;
  });
}

/** All rounds for a session, ascending by ts (via the by_session_ts index). */
export async function getRounds(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('getRounds: sessionId is required');
  return runTx(STORES.ROUNDS, 'readonly', (tx) => {
    const idx = tx.objectStore(STORES.ROUNDS).index('by_session_ts');
    // [sessionId] .. [sessionId, []] captures every [sessionId, ts]; an empty
    // array sorts after all numbers/strings in IDB key order.
    const range = IDBKeyRange.bound([sessionId], [sessionId, []]);
    return promisifyRequest(idx.getAll(range));
  });
}

/**
 * Aggregate stats for a session. won/lost count only DECIDED rounds where a
 * Dragon/Tiger bet was placed; ties are excluded from hitRate. expectedPnl uses
 * the main-bet house edge from engine.CONSTANTS (the contract's "-3.73% line");
 * table-specific / Lightning effects are layered in by the engine/dashboard.
 */
function aggregateRounds(rounds) {
  let actualPnl = 0;
  let totalWagered = 0;
  let won = 0;
  let lost = 0;
  let tied = 0;
  for (const r of rounds) {
    actualPnl += r.pnl;
    if (r.betSide !== 'NONE') totalWagered += r.stake;
    if (r.result === 'TIE') {
      tied += 1;
    } else if (r.betSide === 'DRAGON' || r.betSide === 'TIGER') {
      if (r.betSide === r.result) won += 1; else lost += 1;
    } else if (r.betSide === 'TIE') {
      lost += 1; // a tie bet on a non-tie result loses
    }
    // betSide === 'NONE' on a decided round: observed only, not counted in won/lost
  }
  const decided = won + lost;
  return {
    hands: rounds.length,
    actualPnl: round2(actualPnl),
    expectedPnl: -CONSTANTS.DT_EDGE * totalWagered,
    hitRate: decided > 0 ? won / decided : 0,
    tied,
    won,
    lost,
    totalWagered: round2(totalWagered),
  };
}

export async function getSessionStats(sessionId) {
  return aggregateRounds(await getRounds(sessionId));
}

/** Lifetime stats aggregated across ALL sessions' rounds (one readonly pass). */
export async function getLifetimeStats() {
  const rounds = await runTx(STORES.ROUNDS, 'readonly', (tx) =>
    promisifyRequest(tx.objectStore(STORES.ROUNDS).getAll())
  );
  return aggregateRounds(rounds);
}

// ----------------------------- listing / export / wipe -----------------------------

/** Sessions, most-recent first (by startTs), up to `limit` (default 50). */
export async function listSessions(limit = 50) {
  const all = await runTx(STORES.SESSIONS, 'readonly', (tx) =>
    promisifyRequest(tx.objectStore(STORES.SESSIONS).getAll())
  );
  all.sort((a, b) => b.startTs - a.startTs);
  return Number.isFinite(limit) && limit >= 0 ? all.slice(0, limit) : all;
}

/**
 * Full DB snapshot as a JSON STRING (the UI wraps it in a Blob to download).
 * Read in ONE readonly transaction over all stores so the snapshot is consistent
 * (no round can be appended mid-export).
 */
export async function exportAllJson() {
  const { sessions, rounds, settings } = await runTx(
    [STORES.SESSIONS, STORES.ROUNDS, STORES.SETTINGS], 'readonly', async (tx) => ({
      sessions: await promisifyRequest(tx.objectStore(STORES.SESSIONS).getAll()),
      rounds: await promisifyRequest(tx.objectStore(STORES.ROUNDS).getAll()),
      settings: await promisifyRequest(tx.objectStore(STORES.SETTINGS).getAll()),
    })
  );
  return JSON.stringify({
    schemaVersion: DB_VERSION,
    dbName: _dbName,
    exportedAt: new Date().toISOString(),
    sessions,
    rounds,
    settings,
  });
}

/**
 * Wipe every record from all stores in one transaction. DESTRUCTIVE by design —
 * the caller is responsible for the confirm UI (Prompt 7). Keeps the schema.
 */
export async function clearAllData() {
  await runTx([STORES.SESSIONS, STORES.ROUNDS, STORES.SETTINGS], 'readwrite', async (tx) => {
    await promisifyRequest(tx.objectStore(STORES.SESSIONS).clear());
    await promisifyRequest(tx.objectStore(STORES.ROUNDS).clear());
    await promisifyRequest(tx.objectStore(STORES.SETTINGS).clear());
  });
}

// ----------------------------- settings (convenience, used in Prompts 4/6) -----------------------------

/** Read one settings value by key (returns `fallback` if absent). */
export async function getSetting(key, fallback = null) {
  if (typeof key !== 'string' || !key) throw new Error('getSetting: key is required');
  const row = await runTx(STORES.SETTINGS, 'readonly', (tx) =>
    promisifyRequest(tx.objectStore(STORES.SETTINGS).get(key))
  );
  return row ? row.value : fallback;
}

/** Write one settings value by key. */
export async function setSetting(key, value) {
  if (typeof key !== 'string' || !key) throw new Error('setSetting: key is required');
  await runTx(STORES.SETTINGS, 'readwrite', (tx) =>
    promisifyRequest(tx.objectStore(STORES.SETTINGS).put({ key, value }))
  );
  return { key, value };
}
