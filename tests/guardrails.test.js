// tests/guardrails.test.js — Prompt 6: limit enforcement, tilt detection, cool-off,
// Reality summary. Pure detectors tested directly; interventions tested through the
// live controller against a throwaway DB (short timers injected via opts).

import { test } from './harness.js';
import { assert, assertEqual, assertClose } from './assert.js';
import * as g from '../lib/guardrails.js';
import { renderLive } from '../ui/live.js';
import { populateReality } from '../ui/banner.js';
import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';

const STD = 'STANDARD_11_1';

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

async function makeLive(sessionFields, liveOpts) {
  const session = await db.createSession({
    startBankroll: 1000, unit: 10, tableType: STD,
    stopLossUnits: 100, winGoalUnits: 100, timeLimitMin: null, ...sessionFields,
  });
  const mount = document.createElement('div');
  const ctrl = renderLive(mount, session, liveOpts || {});
  await ctrl.ready;
  return { session, mount, ctrl };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loseRound(ctrl, stake) { ctrl.setStake(stake); return ctrl.recordResult('TIGER'); } // bet DRAGON loses

// ----------------------------- pure: checkLimits -----------------------------

test('checkLimits: stop-loss (inclusive), and not before', () => {
  const s = { startBankroll: 1000, unit: 10, stopLossUnits: 2, winGoalUnits: 100, timeLimitMin: null, startTs: 0 };
  assertEqual(g.checkLimits(s, 980, 0).reason, 'stop_loss'); // net -2 units
  assertEqual(g.checkLimits(s, 990, 0), null);               // net -1, not yet
});

test('checkLimits: win-goal (inclusive)', () => {
  const s = { startBankroll: 1000, unit: 10, stopLossUnits: 100, winGoalUnits: 2, timeLimitMin: null, startTs: 0 };
  assertEqual(g.checkLimits(s, 1020, 0).reason, 'win_goal');
  assertEqual(g.checkLimits(s, 1010, 0), null);
});

test('checkLimits: a 0 stop-loss/win-goal does NOT lock (invalid limit, not "lock now")', () => {
  const s0 = { startBankroll: 1000, unit: 10, stopLossUnits: 0, winGoalUnits: 0, timeLimitMin: null, startTs: 0 };
  assertEqual(g.checkLimits(s0, 1000, 0), null);
  assertEqual(g.checkLimits(s0, 500, 0), null);   // still no stop-loss with a 0 limit
  assertEqual(g.checkLimits(s0, 5000, 0), null);  // still no win-goal with a 0 limit
});

test('checkLimits: time limit', () => {
  const s = { startBankroll: 1000, unit: 10, stopLossUnits: 100, winGoalUnits: 100, timeLimitMin: 1, startTs: 0 };
  assertEqual(g.checkLimits(s, 1000, 60000).reason, 'time_limit');
  assertEqual(g.checkLimits(s, 1000, 59999), null);
});

// ----------------------------- pure: tilt detectors -----------------------------

test('detectBetEscalation: stake rise after >=2 losses flags; otherwise not', () => {
  assert(g.detectBetEscalation([{ stake: 10, pnl: -10 }, { stake: 10, pnl: -10 }, { stake: 20, pnl: -20 }]));
  assert(!g.detectBetEscalation([{ stake: 10, pnl: -10 }, { stake: 10, pnl: -10 }, { stake: 10, pnl: -10 }]), 'no rise');
  assert(!g.detectBetEscalation([{ stake: 10, pnl: 10 }, { stake: 10, pnl: -10 }, { stake: 20, pnl: -20 }]), 'only 1 prior loss');
  assert(!g.detectBetEscalation([{ stake: 10, pnl: -10 }, { stake: 20, pnl: -20 }]), 'too few rounds');
});

test('detectCadenceSpike: fires on fast recent play, not on steady play', () => {
  const steady = Array.from({ length: 15 }, (_, i) => i * 25000); // even 25s spacing
  assert(!g.detectCadenceSpike(steady), 'steady play should not spike');

  const fast = [0, 60000, 120000, 180000, 240000]; // 5 slow rounds (60s apart)
  for (let k = 1; k <= 10; k++) fast.push(240000 + k * 2000); // then 10 fast rounds (2s apart)
  assert(g.detectCadenceSpike(fast), 'fast recent play should spike');

  assert(!g.detectCadenceSpike([0, 1000, 2000]), 'too few rounds');
});

test('detectLimitNudge: dormant detector flags repeated upward edits', () => {
  assert(g.detectLimitNudge(2));
  assert(!g.detectLimitNudge(1));
});

// ----------------------------- pure: reality summary -----------------------------

test('summarizeReality: Kelly 0% text + correct actual-vs-expected', () => {
  const s = g.summarizeReality({ actualPnl: -50, expectedPnl: -37.349, totalWagered: 1000, hands: 10 });
  assertEqual(s.kellyNote, engine.kellyFraction().explanation);
  assert(/0%/.test(s.kellyNote));
  assertEqual(s.kellyPct, 0);
  assertEqual(s.actualPnl, -50);
  assertClose(s.expectedPnl, -37.35, 1e-9);
  assertClose(s.vsExpected, -12.65, 1e-9); // -50 - (-37.349)
});

// ----------------------------- integration: limit locks -----------------------------

test('integration: crossing stop-loss locks with reason stop_loss and disables recording', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ stopLossUnits: 2 });
    ctrl.recordResult('TIGER'); // bet DRAGON, lose -10 -> 990
    assert(!ctrl.isLocked(), 'not locked after 1 loss');
    ctrl.recordResult('TIGER'); // -> 980 = net -2 units
    assert(ctrl.isLocked(), 'locked at stop-loss');
    assertEqual(ctrl.recordResult('DRAGON'), null, 'recording disabled after lock');
    await ctrl.flush(); await sleep(20);
    assertEqual(await db.getActiveSession(), null, 'locked session is not active');
    const s = (await db.listSessions(10))[0];
    assertEqual(s.status, 'locked');
    assertEqual(s.endReason, 'stop_loss');
    ctrl.destroy();
  });
});

test('integration: crossing win-goal locks with reason win_goal', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { ctrl } = await makeLive({ winGoalUnits: 2 });
    ctrl.recordResult('DRAGON'); // +10 -> 1010
    ctrl.recordResult('DRAGON'); // +10 -> 1020 = net +2
    assert(ctrl.isLocked());
    await ctrl.flush(); await sleep(20);
    assertEqual((await db.listSessions(10))[0].endReason, 'win_goal');
    ctrl.destroy();
  });
});

test('integration: exceeding the time limit locks with reason time_limit', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    let session;
    const live = await (async () => {
      session = await db.createSession({ startBankroll: 1000, unit: 10, tableType: STD, stopLossUnits: 100, winGoalUnits: 100, timeLimitMin: 1 });
      const mount = document.createElement('div');
      const ctrl = renderLive(mount, session, { now: () => session.startTs + 61000 });
      await ctrl.ready;
      return ctrl;
    })();
    live.recordResult('DRAGON'); // now = start + 61s > 60s limit
    assert(live.isLocked(), 'locked at time limit');
    await live.flush(); await sleep(20);
    assertEqual((await db.listSessions(10))[0].endReason, 'time_limit');
    live.destroy();
  });
});

// ----------------------------- integration: tilt flags + auto-lock -----------------------------

test('integration: stake rise after 2 losses flags; 3 flags auto-lock with reason tilt', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { ctrl } = await makeLive(
      { startBankroll: 10000, unit: 10, stopLossUnits: 1000, winGoalUnits: 1000 },
      { thresholds: { interventionLockMs: 0 } } // no countdown timer in tests
    );
    loseRound(ctrl, 10); loseRound(ctrl, 10);
    loseRound(ctrl, 20); // rise after 2 losses -> flag 1
    assertEqual(ctrl.getFlagCount(), 1);
    assert(ctrl.isInterventionOpen());
    ctrl.dismissIntervention();

    loseRound(ctrl, 20);
    loseRound(ctrl, 40); // flag 2
    assertEqual(ctrl.getFlagCount(), 2);
    ctrl.dismissIntervention();

    loseRound(ctrl, 40);
    loseRound(ctrl, 80); // flag 3 -> auto-lock
    assert(ctrl.isLocked(), 'auto-locked at 3 flags');
    await ctrl.flush(); await sleep(20);
    assertEqual((await db.listSessions(10))[0].endReason, 'tilt');
    ctrl.destroy();
  });
});

// ----------------------------- integration: cool-off -----------------------------

test('integration: cool-off disables recording for its duration then re-enables', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { ctrl } = await makeLive({}, { thresholds: { coolOffMs: 40, interventionLockMs: 0 } });
    ctrl.startCoolOff();
    assert(ctrl.isCoolingOff() && ctrl.isRecordingDisabled(), 'recording disabled during cool-off');
    assertEqual(ctrl.recordResult('DRAGON'), null, 'taps ignored during cool-off');
    await sleep(80);
    assert(!ctrl.isCoolingOff() && !ctrl.isRecordingDisabled(), 're-enabled after cool-off');
    assert(typeof ctrl.recordResult('DRAGON') === 'number', 'taps work again after cool-off');
    ctrl.destroy();
  });
});

// ----------------------------- integration: reality panel population -----------------------------

test('integration: Reality panel shows Kelly 0% and lifetime actual-vs-expected', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const { session, ctrl } = await makeLive({ startBankroll: 1000, unit: 10 });
    ctrl.recordResult('TIGER'); // lose -10
    ctrl.recordResult('TIGER'); // lose -10
    await ctrl.flush();
    ctrl.destroy();

    const container = document.createElement('div');
    await populateReality(container);
    const text = container.textContent;
    assert(/0%/.test(text), 'shows Kelly 0%');
    assert(text.includes(engine.kellyFraction().explanation), 'shows the Kelly explanation');
    // lifetime: 2 losing rounds of 10 -> actual -20, wagered 20, expected -3.73%*20 = -0.7470
    const lifetime = await db.getLifetimeStats();
    assertClose(lifetime.actualPnl, -20, 1e-9);
    assertClose(lifetime.expectedPnl, -engine.CONSTANTS.DT_EDGE * 20, 1e-9);
    assert(text.includes('-20'), 'shows actual lifetime P&L');
    void session;
  });
});
