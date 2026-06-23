// lib/guardrails.js — PURE harm-reduction detection logic (no DOM, no I/O, no network).
//
// This module decides WHAT fired (a limit was hit; a tilt signal triggered). The live
// screen owns the interventions (modal, cool-off, lock UI). Keeping detection pure makes
// the app's most important behavior exhaustively unit-testable.
//
// IMPORTANT HONESTY NOTE: the cadence signal measures how fast the user RECORDS rounds,
// which is only a proxy for how fast they PLAY. It is advisory; the hard limits
// (stop-loss / win-goal / time) are the reliable backstop. See the Prompt 6 report.

import * as engine from './engine.js';

export const DEFAULT_THRESHOLDS = Object.freeze({
  lossStreakForEscalation: 2,   // flag a stake rise after >= this many consecutive losses
  cadenceFactor: 1.5,           // recent pace > factor * overall pace => spike
  cadenceWindow: 10,            // "recent" = last N rounds
  cadenceMinRounds: 11,         // need > window rounds so recent and overall differ
  limitNudgeCount: 2,           // "repeated" upward limit edits (dormant — no UI feeds it)
  flagsToLock: 3,               // tilt flags in a session before auto-lock
  interventionLockMs: 10000,    // modal cannot be dismissed for this long
  coolOffMs: 60000,             // cool-off disables recording for this long
});

function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }

/** Net result in units (display helper). */
export function netUnits(session, balance) {
  return (balance - session.startBankroll) / session.unit;
}

/**
 * Hard-limit check (money-space to avoid float-divide edge misses). Returns
 * { reason, message } or null. Stop-loss is checked before win-goal.
 */
export function checkLimits(session, balance, now) {
  const EPS = 1e-9;
  const stopLossMoney = session.startBankroll - session.stopLossUnits * session.unit;
  const winGoalMoney = session.startBankroll + session.winGoalUnits * session.unit;
  // Guard on > 0: a 0/negative limit is invalid (the setup UI blocks it) and must NOT
  // be treated as "lock immediately" — that would mislock a session loaded from a bad
  // import or a future caller. The detection layer cannot rely on the UI for a safety bound.
  if (session.stopLossUnits > 0 && balance <= stopLossMoney + EPS) {
    return { reason: 'stop_loss', message: 'Stop-loss reached. Session locked. Walk away.' };
  }
  if (session.winGoalUnits > 0 && balance >= winGoalMoney - EPS) {
    return { reason: 'win_goal', message: 'Win-goal reached. Bank it and stop.' };
  }
  if (session.timeLimitMin != null && (now - session.startTs) >= session.timeLimitMin * 60000) {
    return { reason: 'time_limit', message: 'Time limit reached.' };
  }
  return null;
}

/**
 * Bet escalation after losses (loss-chasing, a DSM-5 criterion). roundLog is an ordered
 * array of { stake, pnl }. Flags when the latest round's stake rose above the previous
 * round's AND at least `lossStreakForEscalation` consecutive losses (pnl < 0) preceded it.
 */
export function detectBetEscalation(roundLog, t = DEFAULT_THRESHOLDS) {
  const n = roundLog.length;
  if (n < t.lossStreakForEscalation + 1) return false;
  const cur = roundLog[n - 1];
  const prev = roundLog[n - 2];
  if (!(cur.stake > prev.stake)) return false;
  let streak = 0;
  for (let i = n - 2; i >= 0; i--) {
    if (roundLog[i].pnl < 0) streak++; else break;
  }
  return streak >= t.lossStreakForEscalation;
}

/**
 * Cadence spike: pace over the last `cadenceWindow` rounds exceeds `cadenceFactor` times
 * the whole-session pace. Needs > window rounds so the windows actually differ.
 */
export function detectCadenceSpike(timestamps, t = DEFAULT_THRESHOLDS) {
  const n = timestamps.length;
  if (n < t.cadenceMinRounds) return false;
  const overallSpan = timestamps[n - 1] - timestamps[0];
  if (overallSpan <= 0) return false;
  const overallRate = (n - 1) / (overallSpan / 3600000);
  const recent = timestamps.slice(-t.cadenceWindow);
  const recentSpan = recent[recent.length - 1] - recent[0];
  if (recentSpan <= 0) return false;
  const recentRate = (recent.length - 1) / (recentSpan / 3600000);
  return recentRate > t.cadenceFactor * overallRate;
}

/**
 * Repeated upward limit edits. DORMANT: the app has no mid-session limit-raise UI by
 * design (raising your own stop-loss mid-session is the tilt behavior we refuse to
 * enable). Implemented + tested so it is ready if such a feature is ever added.
 */
export function detectLimitNudge(upwardEditCount, t = DEFAULT_THRESHOLDS) {
  return (upwardEditCount || 0) >= t.limitNudgeCount;
}

/**
 * Evaluate one recorded round. ctx = { session, balance, roundLog, timestamps, now,
 * thresholds?, limitNudgeCount? }. Returns { limit: {reason,message}|null, tiltSignals:[] }.
 */
export function evaluateRound(ctx) {
  const t = ctx.thresholds || DEFAULT_THRESHOLDS;
  const now = ctx.now != null ? ctx.now : Date.now();
  const limit = checkLimits(ctx.session, ctx.balance, now);
  const tiltSignals = [];
  if (detectBetEscalation(ctx.roundLog || [], t)) {
    tiltSignals.push({ key: 'bet_escalation', label: 'Raising your bet after losses (loss-chasing).' });
  }
  if (detectCadenceSpike(ctx.timestamps || [], t)) {
    tiltSignals.push({ key: 'cadence_spike', label: 'You are recording rounds much faster than your session pace.' });
  }
  if (detectLimitNudge(ctx.limitNudgeCount || 0, t)) {
    tiltSignals.push({ key: 'limit_nudge', label: 'Repeatedly raising your own limits.' });
  }
  return { limit, tiltSignals };
}

/**
 * Reality-panel summary: the Kelly truth + lifetime actual-vs-expected P&L. Pure so it
 * can be tested; the banner renders it.
 */
export function summarizeReality(lifetimeStats) {
  const k = engine.kellyFraction();
  const actualPnl = lifetimeStats ? lifetimeStats.actualPnl : 0;
  const expectedPnl = lifetimeStats ? lifetimeStats.expectedPnl : 0;
  return {
    kellyNote: k.explanation,
    kellyPct: k.recommendedStakePct,
    actualPnl: round2(actualPnl),
    expectedPnl: round2(expectedPnl),
    vsExpected: round2(actualPnl - expectedPnl),
    hands: lifetimeStats ? lifetimeStats.hands : 0,
    totalWagered: lifetimeStats ? round2(lifetimeStats.totalWagered) : 0,
  };
}
