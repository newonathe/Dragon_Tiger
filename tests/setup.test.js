// tests/setup.test.js — Prompt 4: New Session screen + state.
// Pure functions (validateSetup, buildPreview) tested directly; persistence/routing
// tested via startSession against a throwaway DB; one DOM test for the Suggest button.

import { test } from './harness.js';
import { assert, assertEqual, assertClose } from './assert.js';
import * as setup from '../ui/setup.js';
import * as state from '../lib/state.js';
import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';

const STD = 'STANDARD_11_1';
const LT = 'LIGHTNING';

const VALID = {
  bankroll: 5000, unit: 100, tableType: STD,
  stopLossUnits: 10, winGoalUnits: 10, timeLimitMin: 60,
};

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

// ----------------------------- validateSetup -----------------------------

test('validateSetup: valid input passes with no errors', () => {
  const v = setup.validateSetup(VALID);
  assert(v.ok, 'valid input should pass');
  assertEqual(v.errors.length, 0);
});

test('validateSetup: blocks invalid inputs with clear messages', () => {
  const cases = [
    [{ ...VALID, unit: 6000 }, 'unit', /larger than your bankroll/i],   // unit > bankroll
    [{ ...VALID, bankroll: -5 }, 'bankroll', /greater than 0/i],        // negative
    [{ ...VALID, bankroll: '' }, 'bankroll', /greater than 0/i],        // empty
    [{ ...VALID, unit: 0 }, 'unit', /greater than 0/i],                 // zero unit
    [{ ...VALID, stopLossUnits: '' }, 'stopLossUnits', /stop-loss/i],   // missing stop-loss
    [{ ...VALID, winGoalUnits: 0 }, 'winGoalUnits', /win-goal/i],       // zero win-goal
    [{ ...VALID, tableType: 'ROULETTE' }, 'tableType', /table type/i],  // bad table
    [{ ...VALID, timeLimitMin: -3 }, 'timeLimitMin', /minutes/i],       // bad time limit
  ];
  for (const [params, field, re] of cases) {
    const v = setup.validateSetup(params);
    assert(!v.ok, `expected ${field} case to be blocked`);
    const err = v.errors.find((e) => e.field === field);
    assert(err, `expected an error on field ${field}`);
    assert(re.test(err.message), `message for ${field} should match ${re}, got "${err.message}"`);
  }
});

test('validateSetup: empty time limit is allowed (no time limit)', () => {
  assert(setup.validateSetup({ ...VALID, timeLimitMin: '' }).ok);
  assert(setup.validateSetup({ ...VALID, timeLimitMin: null }).ok);
});

test('validateSetup: unit > 2% of bankroll is a WARNING, not a block', () => {
  const v = setup.validateSetup({ ...VALID, bankroll: 1000, unit: 50 }); // 5% > 2%
  assert(v.ok, 'over-2% unit must still be allowed');
  assert(v.warnings.some((w) => /2%/.test(w)), 'should warn about >2% unit');
});

// ----------------------------- buildPreview -----------------------------

test('buildPreview: numbers match engine outputs exactly', () => {
  const p = setup.buildPreview({ bankroll: 5000, unit: 100, tableType: STD });
  assert(p.valid);
  assertClose(p.expectedLossPerHour, engine.expectedLossPerHour(100, STD, 240), 1e-9);
  assertClose(p.perRoundExpectedLoss, engine.perRoundExpectedLoss(100, STD), 1e-9);
  assertClose(p.riskOfRuin, engine.riskOfRuin(5000, 100), 1e-9);
  assertEqual(p.kellyPct, 0);
  assertEqual(p.kellyNote, engine.kellyFraction().explanation);
});

test('buildPreview: LIGHTNING expected loss/hour exceeds STANDARD for the same stake', () => {
  const std = setup.buildPreview({ bankroll: 5000, unit: 100, tableType: STD });
  const lt = setup.buildPreview({ bankroll: 5000, unit: 100, tableType: LT });
  assert(lt.expectedLossPerHour > std.expectedLossPerHour, 'Lightning should cost more per hour');
});

test('buildPreview: invalid/partial input does not throw, returns valid:false', () => {
  const p = setup.buildPreview({ bankroll: '', unit: '', tableType: STD });
  assertEqual(p.valid, false);
  assertEqual(p.kellyPct, 0); // Kelly note still available
});

// ----------------------------- startSession (persistence + routing) -----------------------------

test('startSession: persists a session and routes to the live screen', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const res = await setup.startSession(VALID);
    assert(res.ok, 'startSession should succeed for valid input');
    const active = await db.getActiveSession();
    assert(active, 'an active session should be persisted');
    assertEqual(active.id, res.session.id);
    assertEqual(state.getState().screen, 'live');
    assertEqual(state.getState().session.id, res.session.id);
  });
});

test('startSession: invalid input does not persist or route', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const res = await setup.startSession({ ...VALID, unit: 99999 }); // unit > bankroll
    assertEqual(res.ok, false);
    assert((res.errors || []).length > 0);
    assertEqual(await db.getActiveSession(), null);
    assertEqual(state.getState().screen, 'home'); // unchanged
  });
});

test('startSession: refuses to create a second active session', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const first = await setup.startSession(VALID);
    assert(first.ok);
    const second = await setup.startSession(VALID);
    assertEqual(second.ok, false);
    assert(second.existing, 'should report the existing active session');
    assertEqual((await db.listSessions(10)).length, 1, 'only one session should exist');
  });
});

// ----------------------------- DOM: Suggest button -----------------------------

test('renderSetup: "Suggest" fills the unit with 2% of bankroll', () => {
  const mount = document.createElement('div');
  setup.renderSetup(mount);
  const bankrollInput = mount.querySelector('input[name="bankroll"]');
  const unitInput = mount.querySelector('input[name="unit"]');
  const suggestBtn = mount.querySelector('button[data-action="suggest"]');
  assert(bankrollInput && unitInput && suggestBtn, 'setup form fields should render');

  bankrollInput.value = '5000';
  suggestBtn.click();
  assertEqual(unitInput.value, '100'); // 2% of 5000
});

test('renderSetup: a >2% unit shows a live warning while typing (before submit)', () => {
  const mount = document.createElement('div');
  setup.renderSetup(mount);
  const bankroll = mount.querySelector('input[name="bankroll"]');
  const unit = mount.querySelector('input[name="unit"]');
  bankroll.value = '1000';
  unit.value = '50'; // 5% of bankroll => warning, but not a block
  unit.dispatchEvent(new Event('input', { bubbles: true }));
  const warn = mount.querySelector('#form-warn');
  assert(/2%/.test(warn.textContent), 'live >2% warning should appear without submitting');
});

test('renderSetup: submitting invalid input shows an inline error and does not navigate', () => {
  state.resetForTests();
  const mount = document.createElement('div');
  setup.renderSetup(mount);
  mount.querySelector('input[name="bankroll"]').value = '100';
  mount.querySelector('input[name="unit"]').value = '200'; // unit > bankroll
  mount.querySelector('input[name="stopLossUnits"]').value = '5';
  mount.querySelector('input[name="winGoalUnits"]').value = '5';
  const form = mount.querySelector('form');
  form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  const unitMsg = mount.querySelector('#unit-msg');
  assert(/larger than your bankroll/i.test(unitMsg.textContent), 'unit error should show inline');
  assertEqual(state.getState().screen, 'home'); // did not route
});
