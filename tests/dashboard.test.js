// tests/dashboard.test.js — Prompt 7: dashboard stats, P&L series, drawdown, roads,
// export/clear. Pure helpers tested directly; DOM behavior against a throwaway DB.

import { test } from './harness.js';
import { assert, assertEqual, assertClose } from './assert.js';
import { buildPnlSeries, computeDrawdown, buildRoadCells, renderRoads, renderDashboard } from '../ui/dashboard.js';
import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';

const DT = engine.CONSTANTS.DT_EDGE;
const ROADS_CAPTION = 'History only. This has ZERO power to predict the next round.';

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

function rnd(stake, pnl, result, betSide = 'DRAGON') { return { stake, pnl, result, betSide }; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ----------------------------- pure: P&L series -----------------------------

test('buildPnlSeries: actual = cumulative pnl; expected = -3.73% * cumulative wagered', () => {
  const rounds = [rnd(100, 100, 'DRAGON'), rnd(100, -100, 'TIGER'), rnd(100, -50, 'TIE')];
  const pts = buildPnlSeries(rounds);
  assertEqual(pts.length, 3);
  assertEqual(pts[0].actual, 100);
  assertEqual(pts[2].actual, -50);                 // 100 - 100 - 50
  assertClose(pts[2].expected, -DT * 300, 1e-9);   // wagered 300
  // matches summed pnl
  const summed = rounds.reduce((a, r) => a + r.pnl, 0);
  assertEqual(pts[pts.length - 1].actual, summed);
});

test('buildPnlSeries: NONE rounds add 0 to wagered', () => {
  const pts = buildPnlSeries([rnd(0, 0, 'DRAGON', 'NONE'), rnd(50, 50, 'DRAGON')]);
  assertClose(pts[0].expected, 0, 1e-9);
  assertClose(pts[1].expected, -DT * 50, 1e-9);
});

// ----------------------------- pure: drawdown -----------------------------

test('computeDrawdown: biggest drop from the cumulative high-water mark', () => {
  // cum: +100, +200, +50, +120 -> peak 200, trough 50 -> drawdown 150
  const rounds = [rnd(10, 100, 'DRAGON'), rnd(10, 100, 'DRAGON'), rnd(10, -150, 'TIGER'), rnd(10, 70, 'DRAGON')];
  assertEqual(computeDrawdown(rounds), 150);
  assertEqual(computeDrawdown([]), 0);
  assertEqual(computeDrawdown([rnd(10, 50, 'DRAGON')]), 0); // only ever up
});

// ----------------------------- pure: road cells -----------------------------

test('buildRoadCells: raw result sequence, no derived/predictive transformation', () => {
  const cells = buildRoadCells([rnd(10, 10, 'DRAGON'), rnd(10, -10, 'TIGER'), rnd(10, -5, 'TIE')]);
  assertEqual(cells.join(','), 'DRAGON,TIGER,TIE');
});

// ----------------------------- roads view: caption + no affordance -----------------------------

test('renderRoads: shows the permanent non-predictive caption and has no predictive affordance', () => {
  const c = document.createElement('div');
  renderRoads(c, [rnd(10, 10, 'DRAGON'), rnd(10, -10, 'TIGER'), rnd(10, -5, 'TIE')]);
  assert(c.textContent.includes(ROADS_CAPTION), 'verbatim caption must be present');
  // No buttons / inputs / links => no "predict next" or "bet" affordance.
  assertEqual(c.querySelectorAll('button, input, a, select').length, 0, 'roads must be read-only');
  // No cell labelled as a prediction.
  assert(!/next|predict|streak|bet/i.test(c.textContent.replace(ROADS_CAPTION, '')), 'no predictive language');
  assertEqual(c.querySelectorAll('.road-cell').length, 3);
});

// ----------------------------- integration: dashboard summary -----------------------------

test('dashboard: lifetime summary shows correct actual and expected numbers', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const s = await db.createSession({ startBankroll: 1000, unit: 100, tableType: 'STANDARD_11_1', stopLossUnits: 50, winGoalUnits: 50, timeLimitMin: null });
    await db.appendRound({ sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON', stake: 100, result: 'DRAGON', pnl: 100, ts: 1 });
    await db.appendRound({ sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON', stake: 100, result: 'TIGER', pnl: -100, ts: 2 });

    const mount = document.createElement('div');
    await renderDashboard(mount);
    await sleep(50);
    const text = mount.textContent;
    assert(/Lifetime/.test(text));
    assert(/Hands played/.test(text));
    // actual P&L = 0, wagered 200, expected = -3.73%*200 = -7.47
    const lifetime = await db.getLifetimeStats();
    assertClose(lifetime.actualPnl, 0, 1e-9);
    assertClose(lifetime.expectedPnl, -DT * 200, 1e-9);
    assert(text.includes(ROADS_CAPTION) === false, 'roads only appears in a session detail, not the top summary');
  });
});

// ----------------------------- integration: clear (hard confirm) -----------------------------

test('dashboard: Clear requires confirmation, then empties all stores', async () => {
  await withTestDb(async () => {
    state.resetForTests();
    const s = await db.createSession({ startBankroll: 1000, unit: 100, tableType: 'STANDARD_11_1', stopLossUnits: 50, winGoalUnits: 50, timeLimitMin: null });
    await db.appendRound({ sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON', stake: 100, result: 'DRAGON', pnl: 100, ts: 1 });

    const mount = document.createElement('div');
    await renderDashboard(mount);
    await sleep(50);

    const clearBtn = mount.querySelector('button[data-action="clear"]');
    assert(clearBtn, 'clear button present');
    clearBtn.click(); // reveals confirmation; does NOT delete yet
    await sleep(10);
    assertEqual((await db.listSessions(10)).length, 1, 'nothing deleted before confirm');

    const yesBtn = mount.querySelector('button[data-action="clear-confirm"]');
    assert(yesBtn, 'confirm button present after first click');
    yesBtn.click();
    await sleep(80);
    assertEqual((await db.listSessions(10)).length, 0, 'all sessions cleared after confirm');
    const exported = JSON.parse(await db.exportAllJson());
    assertEqual(exported.rounds.length, 0);
  });
});

// ----------------------------- export validity -----------------------------

test('dashboard data: exportAllJson is valid, parseable JSON with all stores', async () => {
  await withTestDb(async () => {
    const s = await db.createSession({ startBankroll: 1000, unit: 100, tableType: 'STANDARD_11_1', stopLossUnits: 50, winGoalUnits: 50, timeLimitMin: null });
    await db.appendRound({ sessionId: s.id, recommendedSide: 'DRAGON', betSide: 'DRAGON', stake: 100, result: 'DRAGON', pnl: 100, ts: 1 });
    const parsed = JSON.parse(await db.exportAllJson());
    assertEqual(parsed.sessions.length, 1);
    assertEqual(parsed.rounds.length, 1);
    assert(Array.isArray(parsed.settings));
    assert(typeof parsed.exportedAt === 'string');
  });
});
