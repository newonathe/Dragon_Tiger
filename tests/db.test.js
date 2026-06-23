// tests/db.test.js — Prompt 2 data-layer tests.
// Each test runs against a UNIQUE throwaway database that is deleted afterward,
// so the real "dtc" database (and the user's data) is never touched.

import { test } from './harness.js';
import { assert, assertEqual, assertClose } from './assert.js';
import * as db from '../lib/db.js';
import { CONSTANTS } from '../lib/engine.js';

/** Open a uniquely-named test DB, run the body, then close + delete it. */
async function withTestDb(fn) {
  const name = 'dtc-test-' + Math.random().toString(36).slice(2) + '-' + Date.now();
  await db.initDb(name);
  try {
    await fn(name);
  } finally {
    db.closeDb();
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}

function baseSession(overrides = {}) {
  return {
    startBankroll: 1000,
    unit: 20,
    stopLossUnits: 10,
    winGoalUnits: 10,
    timeLimitMin: 60,
    tableType: 'STANDARD_11_1',
    ...overrides,
  };
}

test('initDb creates all three stores and the required indexes', async () => {
  await withTestDb(async () => {
    const { stores, indexes } = await db.getSchema();
    for (const s of ['sessions', 'rounds', 'settings']) {
      assert(stores.includes(s), `missing object store: ${s}`);
    }
    assert(indexes.sessions.includes('by_startTs'), 'sessions missing by_startTs');
    assert(indexes.rounds.includes('by_session'), 'rounds missing by_session');
    assert(indexes.rounds.includes('by_session_ts'), 'rounds missing by_session_ts');
  });
});

test('createSession then getActiveSession returns it; endSession clears active', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession());
    assertEqual(s.status, 'active');
    assertEqual(s.currentBalance, 1000);

    const active = await db.getActiveSession();
    assert(active, 'expected an active session');
    assertEqual(active.id, s.id);

    await db.endSession(s.id, 'manual');
    const after = await db.getActiveSession();
    assertEqual(after, null, 'no session should be active after endSession');

    const listed = (await db.listSessions(10))[0];
    assertEqual(listed.status, 'ended');
    assertEqual(listed.endReason, 'manual');
    assert(typeof listed.endTs === 'number', 'endTs should be set');
  });
});

test('lockSession sets status=locked with reason and clears active', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession());
    await db.lockSession(s.id, 'stop_loss');
    assertEqual(await db.getActiveSession(), null);
    const listed = (await db.listSessions(10))[0];
    assertEqual(listed.status, 'locked');
    assertEqual(listed.endReason, 'stop_loss');
  });
});

test('createSession rejects invalid input', async () => {
  await withTestDb(async () => {
    let threw = 0;
    for (const bad of [
      { ...baseSession(), startBankroll: 0 },
      { ...baseSession(), unit: -5 },
      { ...baseSession(), tableType: 'ROULETTE' },
    ]) {
      try { await db.createSession(bad); } catch (_) { threw += 1; }
    }
    assertEqual(threw, 3, 'all three invalid sessions should be rejected');
  });
});

test('appendRound x N: getRounds is ts-ordered and getSessionStats is correct', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession({ startBankroll: 1000 }));
    const base = { sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON', stake: 100 };
    await db.appendRound({ ...base, ts: 1, result: 'DRAGON', pnl: 100 });  // win
    await db.appendRound({ ...base, ts: 2, result: 'TIGER', pnl: -100 });  // loss
    await db.appendRound({ ...base, ts: 3, result: 'TIE', pnl: -50 });     // tie (half loss)

    const rounds = await db.getRounds(s.id);
    assertEqual(rounds.length, 3);
    assertEqual(rounds.map((r) => r.ts).join(','), '1,2,3'); // ascending ts order
    assertEqual(rounds.map((r) => r.runningBalance).join(','), '1100,1000,950');

    const stats = await db.getSessionStats(s.id);
    assertEqual(stats.hands, 3);
    assertEqual(stats.won, 1);
    assertEqual(stats.lost, 1);
    assertEqual(stats.tied, 1);
    assertEqual(stats.actualPnl, -50);
    assertEqual(stats.totalWagered, 300);
    assertClose(stats.hitRate, 0.5, 1e-9);
    assertClose(stats.expectedPnl, -CONSTANTS.DT_EDGE * 300, 1e-4); // -11.2047
  });
});

test('appendRound overrides any caller-supplied runningBalance', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession({ startBankroll: 500 }));
    const r = await db.appendRound({
      sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON',
      stake: 50, result: 'DRAGON', pnl: 50, runningBalance: 999999, // bogus
    });
    assertEqual(r.runningBalance, 550, 'DB must compute runningBalance, not trust the caller');
  });
});

test('appendRound rejects a round for a non-existent session', async () => {
  await withTestDb(async () => {
    let threw = false;
    try {
      await db.appendRound({
        sessionId: 'does-not-exist', recommendedSide: 'DRAGON', betSide: 'DRAGON',
        stake: 10, result: 'DRAGON', pnl: 10,
      });
    } catch (_) { threw = true; }
    assert(threw, 'appending to a missing session should reject');
  });
});

test('exportAllJson round-trips; clearAllData empties every store', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession());
    for (let i = 0; i < 4; i++) {
      await db.appendRound({
        sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON',
        stake: 10, result: i % 2 ? 'TIGER' : 'DRAGON', pnl: i % 2 ? -10 : 10, ts: i,
      });
    }
    await db.setSetting('lastTableType', 'STANDARD_11_1');

    const json = await db.exportAllJson();
    const parsed = JSON.parse(json);
    assertEqual(parsed.sessions.length, 1);
    assertEqual(parsed.rounds.length, 4);
    assertEqual(parsed.settings.length, 1);

    await db.clearAllData();
    assertEqual((await db.listSessions(10)).length, 0);
    assertEqual((await db.getRounds(s.id)).length, 0);
    const after = JSON.parse(await db.exportAllJson());
    assertEqual(after.sessions.length, 0);
    assertEqual(after.rounds.length, 0);
    assertEqual(after.settings.length, 0);
  });
});

test('50 concurrent appendRound calls do not corrupt runningBalance (no lost updates)', async () => {
  await withTestDb(async () => {
    const s = await db.createSession(baseSession({ startBankroll: 1000 }));
    const N = 50;
    // Fire all appends concurrently; each adds exactly +1.
    await Promise.all(Array.from({ length: N }, () => db.appendRound({
      sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON',
      stake: 1, result: 'DRAGON', pnl: 1,
    })));

    const rounds = await db.getRounds(s.id);
    assertEqual(rounds.length, N, 'all rounds should persist');

    // With atomic, serialized appends the running balances must be EXACTLY the
    // complete set {1001..1050} — no duplicates (a race) and no gaps (a lost update).
    const balances = new Set(rounds.map((r) => r.runningBalance));
    assertEqual(balances.size, N, 'duplicate runningBalance => lost update (race)');
    let okRange = true;
    for (let v = 1001; v <= 1000 + N; v++) if (!balances.has(v)) okRange = false;
    assert(okRange, 'running balances must be the contiguous set 1001..1050');

    const stats = await db.getSessionStats(s.id);
    assertEqual(stats.actualPnl, N);
    assertEqual(stats.won, N);
    const active = await db.getActiveSession();
    assertEqual(active.currentBalance, 1000 + N, 'session currentBalance must equal start + sum(pnl)');
  });
});
