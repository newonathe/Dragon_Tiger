// tests/engine.test.js — Prompt 3 math engine tests. Exhaustive, exact values.
// Epsilon 1e-4 for floats per the spec; exact equality for integers/strings/sign.

import { test } from './harness.js';
import { assert, assertEqual, assertClose, assertThrows } from './assert.js';
import * as engine from '../lib/engine.js';
import { CONSTANTS } from '../lib/engine.js';

const STD = 'STANDARD_11_1';
const SA = 'SA_8_1';
const LT = 'LIGHTNING';
const EPS = 1e-4;

// ----------------------------- houseEdgeFor -----------------------------

test('houseEdgeFor: main, tie (per payout), suited, side', () => {
  assertClose(engine.houseEdgeFor('MAIN', STD), 0.037349, EPS);
  assertClose(engine.houseEdgeFor('DRAGON', STD), 0.037349, EPS);   // alias of main
  assertClose(engine.houseEdgeFor('TIGER', SA), 0.037349, EPS);     // main edge same on every table
  assertClose(engine.houseEdgeFor('TIE', STD), 0.1036, EPS);        // 11:1
  assertClose(engine.houseEdgeFor('TIE', SA), 0.3277, EPS);         // 8:1
  assertClose(engine.houseEdgeFor('TIE', LT), 0.1036, EPS);         // assumed 11:1
  assertClose(engine.houseEdgeFor('SUITED_TIE', STD), 0.1398, EPS);
  assertClose(engine.houseEdgeFor('BIG', STD), 0.0769, EPS);
  assertClose(engine.houseEdgeFor('SIDE', STD), 0.0769, EPS);
});

test('houseEdgeFor: throws on unknown betType or tableType', () => {
  assertThrows(() => engine.houseEdgeFor('NONSENSE', STD));
  assertThrows(() => engine.houseEdgeFor('MAIN', 'NOPE'));
});

// ----------------------------- expected loss -----------------------------

test('perRoundExpectedLoss: main edge, plus Lightning fee', () => {
  assertClose(engine.perRoundExpectedLoss(100, STD), 0.037349 * 100, EPS);            // 3.7349
  assertClose(engine.perRoundExpectedLoss(100, LT), (0.037349 + 0.20) * 100, EPS);    // 23.7349
});

test('expectedLossPerHour(100, STANDARD_11_1, 240) ≈ 896.376; default pace = 240', () => {
  assertClose(engine.expectedLossPerHour(100, STD, 240), 0.037349 * 100 * 240, EPS);  // 896.376
  assertClose(engine.expectedLossPerHour(100, STD), 896.376, EPS);                    // default 240
});

test('expectedLossPerHour: LIGHTNING costs more than STANDARD at the same stake', () => {
  const std = engine.expectedLossPerHour(100, STD, 240);
  const lt = engine.expectedLossPerHour(100, LT, 240);
  assert(lt > std, 'Lightning should have higher expected loss/hour');
  assertClose(lt, (0.037349 + 0.20) * 100 * 240, EPS);                                // 5696.376
});

// ----------------------------- Kelly -----------------------------

test('kellyFraction: f* <= 0 and recommendedStakePct is exactly 0', () => {
  const k = engine.kellyFraction();
  assertEqual(k.recommendedStakePct, 0);
  assert(k.fStar <= 0, 'f* must be <= 0');
  assertClose(k.fStar, -0.074699, EPS); // P_WIN - (P_LOSE + P_TIE)
  assert(/0%/.test(k.explanation), 'explanation should state 0%');
});

// ----------------------------- suggestUnit -----------------------------

test('suggestUnit: clamps pct to [0.01, 0.02], default 0.02', () => {
  assertEqual(engine.suggestUnit(5000, 0.02), 100);
  assertEqual(engine.suggestUnit(5000, 0.05), 100); // clamps down to 0.02
  assertEqual(engine.suggestUnit(5000, 0.005), 50); // clamps up to 0.01
  assertEqual(engine.suggestUnit(5000), 100);       // default 0.02
  assertClose(engine.suggestUnit(5000, 0.015), 75, EPS); // in-range
  assertThrows(() => engine.suggestUnit(0));        // invalid bankroll
});

// ----------------------------- riskOfRuin -----------------------------

test('riskOfRuin: in (0,1), increases as unit grows, documented approximation', () => {
  const r100 = engine.riskOfRuin(5000, 100);
  assert(r100 > 0 && r100 < 1, 'RoR must be strictly between 0 and 1');
  const r200 = engine.riskOfRuin(5000, 200);
  const r50 = engine.riskOfRuin(5000, 50);
  assert(r200 > r100, 'larger unit => higher risk of ruin');
  assert(r50 < r100, 'smaller unit => lower risk of ruin');
  assertEqual(engine.riskOfRuin(0, 100), 1);     // already ruined
  assertThrows(() => engine.riskOfRuin(5000, 0)); // unit must be > 0
});

// ----------------------------- settleRound -----------------------------

test('settleRound: contract cases on STANDARD_11_1', () => {
  assertEqual(engine.settleRound('DRAGON', 'DRAGON', 100, STD), 100);   // win
  assertEqual(engine.settleRound('DRAGON', 'TIGER', 100, STD), -100);   // lose
  assertEqual(engine.settleRound('DRAGON', 'TIE', 100, STD), -50);      // tie = half loss
  assertEqual(engine.settleRound('TIGER', 'TIGER', 100, STD), 100);     // win other side
  assertEqual(engine.settleRound('TIE', 'TIE', 100, STD), 1100);        // tie bet wins 11:1
  assertEqual(engine.settleRound('TIE', 'DRAGON', 100, STD), -100);     // tie bet loses
  assertEqual(engine.settleRound('NONE', 'DRAGON', 100, STD), 0);       // observed, no bet
});

test('settleRound: SA_8_1 tie bet pays 8:1', () => {
  assertEqual(engine.settleRound('TIE', 'TIE', 100, SA), 800);
});

test('settleRound: LIGHTNING subtracts the 20% fee on EVERY bet round', () => {
  assertEqual(engine.settleRound('DRAGON', 'DRAGON', 100, LT), 80);   // +100 - 20 fee
  assertEqual(engine.settleRound('DRAGON', 'TIGER', 100, LT), -120);  // -100 - 20 fee
  assertEqual(engine.settleRound('DRAGON', 'TIE', 100, LT), -70);     // -50 - 20 fee
  assertEqual(engine.settleRound('NONE', 'DRAGON', 100, LT), 0);      // no bet => no fee
});

test('settleRound: validates inputs', () => {
  assertThrows(() => engine.settleRound('PURPLE', 'DRAGON', 100, STD));
  assertThrows(() => engine.settleRound('DRAGON', 'PURPLE', 100, STD));
  assertThrows(() => engine.settleRound('DRAGON', 'DRAGON', -1, STD));
  assertThrows(() => engine.settleRound('DRAGON', 'DRAGON', 100, 'NOPE'));
});

// ----------------------------- recommendBet / no prediction -----------------------------

test('recommendBet: always DRAGON_OR_TIGER, never claims one side is more likely', () => {
  for (const tt of ['STANDARD_11_1', 'SA_8_1', 'LIGHTNING']) {
    const rec = engine.recommendBet(tt);
    assertEqual(rec.side, 'DRAGON_OR_TIGER');
    assert(!/more likely/i.test(rec.note), 'note must not claim a side is more likely');
    assert(/identical/i.test(rec.note), 'note should say the two sides are identical');
  }
  // No prediction: the recommendation does not vary (there is no history input at all).
  assertEqual(engine.recommendBet(STD).side, engine.recommendBet(STD).side);
  assertThrows(() => engine.recommendBet('NOPE'));
});

// ----------------------------- warnIfBadBet -----------------------------

test('warnIfBadBet: flags Tie/Suited/side with the edge, null for Dragon/Tiger/None', () => {
  assert(/10\.36/.test(engine.warnIfBadBet('TIE', STD)), 'TIE on STANDARD should quote 10.36%');
  assert(/32\.77/.test(engine.warnIfBadBet('TIE', SA)), 'TIE on SA_8_1 should quote 32.77%');
  assert(/13\.98/.test(engine.warnIfBadBet('SUITED_TIE', STD)), 'suited tie should quote 13.98%');
  assert(/7\.69/.test(engine.warnIfBadBet('BIG', STD)), 'side bet should quote 7.69%');
  assertEqual(engine.warnIfBadBet('DRAGON', STD), null);
  assertEqual(engine.warnIfBadBet('TIGER', STD), null);
  assertEqual(engine.warnIfBadBet('NONE', STD), null);
});

// ----------------------------- constants sanity -----------------------------

test('CONSTANTS match the contract and tie edges are internally consistent', () => {
  assertEqual(CONSTANTS.DT_EDGE, 0.037349);
  assertEqual(CONSTANTS.LIGHTNING_FEE, 0.20);
  // Each Tie edge should equal P_TIE*payout - (1 - P_TIE) in magnitude (within 1e-4).
  for (const payout of [8, 9, 10, 11, 12]) {
    const derived = (1 - CONSTANTS.P_TIE) - CONSTANTS.P_TIE * payout; // house edge (positive)
    assertClose(CONSTANTS.TIE_EDGE[payout], derived, EPS,
      `TIE_EDGE[${payout}] (${CONSTANTS.TIE_EDGE[payout]}) should match derived ${derived}`);
  }
});
