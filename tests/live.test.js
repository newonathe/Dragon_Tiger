// tests/live.test.js — Prompt 5: live round loop.
// Renders the live screen against a throwaway DB and drives it via the returned
// controller (the same recordResult the buttons call). Verifies optimistic update,
// persistence, pnl correctness, no-lost-updates under rapid taps, the bet-side toggle,
// and the <150ms synchronous tap budget.

import { test } from './harness.js';
import { assert, assertEqual, assertClose } from './assert.js';
import { renderLive } from '../ui/live.js';
import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';

async function withTestDb(fn) {
  const name = 'dtc-test-' + Math.random().toString(36).slice(2) + '-' + Date.now();
  await db.initDb(name);
  try { await fn(name); }
  finally {
    db.closeDb();
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}

async function makeLive({ tableType = 'STANDARD_11_1', unit = 100, bankroll = 1000 } = {}) {
  const session = await db.createSession({
    startBankroll: bankroll, unit, tableType, stopLossUnits: 10, winGoalUnits: 10, timeLimitMin: null,
  });
  const mount = document.createElement('div');
  const ctrl = renderLive(mount, session);
  await ctrl.ready;
  return { session, mount, ctrl };
}

test('live: a tap updates balance + counters synchronously and persists a round', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ unit: 100, bankroll: 1000 });
    const before = ctrl.getDisplay().balance;
    const pnl = ctrl.recordResult('DRAGON'); // bet DRAGON (default) wins
    const after = ctrl.getDisplay();
    assertEqual(pnl, 100);
    assertEqual(after.balance, before + 100, 'balance updates synchronously, before any await');
    assertEqual(after.hands, 1);
    assertEqual(after.won, 1);
    await ctrl.flush();
    const rounds = await db.getRounds(session.id);
    assertEqual(rounds.length, 1, 'one round persisted');
    assertEqual(rounds[0].pnl, 100);
    assertEqual(rounds[0].result, 'DRAGON');
    assertEqual(rounds[0].betSide, 'DRAGON');
    assertEqual(rounds[0].runningBalance, 1100);
  });
});

test('live: persisted pnl matches engine.settleRound for win/lose/tie incl. LIGHTNING fee', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ tableType: 'LIGHTNING', unit: 100, bankroll: 5000 });
    const results = ['DRAGON', 'TIGER', 'TIE']; // bet DRAGON throughout
    const got = results.map((r) => ctrl.recordResult(r));
    const expected = results.map((r) => engine.settleRound('DRAGON', r, 100, 'LIGHTNING'));
    assertEqual(got.join(','), expected.join(','), 'returned pnl matches engine (tap order)');
    assertEqual(expected.join(','), '80,-120,-70', 'Lightning win/lose/tie pnl');
    await ctrl.flush();
    const rounds = await db.getRounds(session.id);
    // The 3 taps share one ms, so persisted order is by uuid, not tap order; compare as
    // a sorted multiset.
    const sortNum = (a, b) => a - b;
    assertEqual(
      rounds.map((r) => r.pnl).sort(sortNum).join(','),
      [80, -120, -70].sort(sortNum).join(','),
      'persisted pnl set matches'
    );
  });
});

test('live: 10 rapid taps all persist with a correct final running balance (no lost updates)', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ unit: 10, bankroll: 1000 });
    for (let i = 0; i < 10; i++) ctrl.recordResult('DRAGON'); // 10 wins of +10
    assertEqual(ctrl.getDisplay().balance, 1100, 'optimistic balance correct synchronously');
    await ctrl.flush();
    const rounds = await db.getRounds(session.id);
    assertEqual(rounds.length, 10, 'all 10 rounds persisted');
    // The 10 taps share one ms, so getRounds order (by [sessionId, ts] then uuid) is not
    // commit order. The robust no-lost-update invariant is that the running balances are
    // EXACTLY the contiguous set {1010..1100} (no duplicate = no race, no gap = no lost
    // update), the max equals start + sum, and the DB/display converge.
    const balances = new Set(rounds.map((r) => r.runningBalance));
    assertEqual(balances.size, 10, 'duplicate running balance => a lost update (race)');
    for (let v = 1010; v <= 1100; v += 10) assert(balances.has(v), `missing running balance ${v}`);
    const stats = await db.getSessionStats(session.id);
    assertEqual(1000 + stats.actualPnl, 1100, 'DB total correct');
    assertEqual(ctrl.getDisplay().balance, 1100, 'display converges with DB');
  });
});

test('live: "which side I bet" toggle changes pnl correctly', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ unit: 100, bankroll: 1000 });
    ctrl.setBetSide('TIGER');              // user bets Tiger
    const pnl = ctrl.recordResult('DRAGON'); // result Dragon -> Tiger bet loses
    assertEqual(pnl, -100);
    await ctrl.flush();
    const rounds = await db.getRounds(session.id);
    assertEqual(rounds[0].betSide, 'TIGER');
    assertEqual(rounds[0].recommendedSide, 'TIGER');
    assertEqual(rounds[0].pnl, -100);
  });
});

test('live: betSide NONE records a zero-stake observation (pnl 0, no wager)', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ unit: 100, bankroll: 1000 });
    ctrl.setBetSide('NONE');
    const pnl = ctrl.recordResult('TIGER');
    assertEqual(pnl, 0);
    await ctrl.flush();
    const rounds = await db.getRounds(session.id);
    assertEqual(rounds[0].stake, 0);
    assertEqual(rounds[0].betSide, 'NONE');
    const stats = await db.getSessionStats(session.id);
    assertEqual(stats.totalWagered, 0);
  });
});

test('live: synchronous tap handler completes well under the 150ms budget', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { ctrl } = await makeLive({ unit: 10, bankroll: 1000 });
    // The synchronous handler (engine.settleRound + tally + text updates) is the real
    // budget-relevant work; db.appendRound is off the critical path. This is typically
    // <1ms. (The rAF-measured tap->paint is logged in dev mode and was ~3ms in the
    // visible app; it is NOT asserted here because requestAnimationFrame is throttled
    // in a backgrounded/non-painting test tab, which would make it non-deterministic.)
    ctrl.recordResult('DRAGON');
    assert(ctrl.lastSyncMs < 150, `sync tap took ${ctrl.lastSyncMs}ms, budget 150ms`);
    assert(ctrl.lastSyncMs < 16, `sync tap should be well under one frame, was ${ctrl.lastSyncMs}ms`);
  });
});
