// lib/engine.js — math + honest decision engine. PURE, side-effect-free functions.
//
// This is the single source of truth for the game math from DESIGN_CONTRACT.md.
// Every function here is deterministic: no I/O, no network, no Date, no randomness,
// no mutation of inputs. Functions throw on invalid input (that is still "pure").
//
// ============================ NO PREDICTION ============================
// There is NO logic anywhere that forecasts the next outcome or claims one of
// Dragon / Tiger is "more likely". They are mathematically identical at a 3.73%
// house edge; history has ZERO predictive power. recommendBet always returns the
// same lowest-edge advice regardless of any past results.
// =======================================================================
//
// ============== NUMBERS: known imprecisions (used verbatim) ============
// - P_WIN + P_TIE + P_LOSE = 1.000001 (the half-probabilities are rounded up).
// - DT_EDGE 0.037349 is the truncation of the exact 0.0373495 (=0.5*P_TIE).
// - TIE/suited edges are 4-dp roundings of P_TIE*payout-(1-P_TIE).
// These are used exactly as given in DESIGN_CONTRACT.md; all are within 1e-4.
// =======================================================================

export const CONSTANTS = Object.freeze({
  P_WIN: 0.462651,
  P_TIE: 0.074699,
  P_LOSE: 0.462651,
  DT_EDGE: 0.037349,
  TIE_EDGE: Object.freeze({ 8: 0.3277, 9: 0.2530, 10: 0.1783, 11: 0.1036, 12: 0.0289 }),
  SUITED_TIE_EDGE: 0.1398,
  SIDE_EDGE: 0.0769,
  LIGHTNING_FEE: 0.20,
  DEFAULT_ROUNDS_PER_HOUR: 240,
});

const {
  P_WIN, P_TIE, P_LOSE, DT_EDGE, TIE_EDGE,
  SUITED_TIE_EDGE, SIDE_EDGE, LIGHTNING_FEE, DEFAULT_ROUNDS_PER_HOUR,
} = CONSTANTS;

export const TABLE_TYPES = Object.freeze(['STANDARD_11_1', 'SA_8_1', 'LIGHTNING']);
const TABLE_SET = new Set(TABLE_TYPES);
const BET_SIDES = new Set(['DRAGON', 'TIGER', 'TIE', 'NONE']);
const RESULTS = new Set(['DRAGON', 'TIGER', 'TIE']);

// ----------------------------- internal helpers -----------------------------

function assertTableType(tableType) {
  if (!TABLE_SET.has(tableType)) {
    throw new Error(`engine: unknown tableType ${JSON.stringify(tableType)}`);
  }
}
function assertNonNegNumber(x, name) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) {
    throw new Error(`engine: ${name} must be a non-negative finite number (got ${JSON.stringify(x)})`);
  }
}
function assertPosNumber(x, name) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0) {
    throw new Error(`engine: ${name} must be a positive finite number (got ${JSON.stringify(x)})`);
  }
}

/**
 * Tie-bet payout (to 1) by table type. The contract specifies STANDARD_11_1 -> 11
 * and SA_8_1 -> 8. LIGHTNING is not specified; we assume the Evolution base of 11:1
 * (multipliers ignored — the app never recommends Tie anyway). Documented assumption.
 */
function tiePayoutFor(tableType) {
  switch (tableType) {
    case 'STANDARD_11_1': return 11;
    case 'SA_8_1': return 8;
    case 'LIGHTNING': return 11;
    default: throw new Error(`engine: unknown tableType ${JSON.stringify(tableType)}`);
  }
}

/** Map any recognized bet label to a canonical edge category. null = unknown. */
function betCategory(betType) {
  switch (betType) {
    case 'MAIN': case 'DRAGON': case 'TIGER': case 'DRAGON_OR_TIGER': return 'MAIN';
    case 'TIE': return 'TIE';
    case 'SUITED_TIE': return 'SUITED_TIE';
    case 'BIG': case 'SMALL': case 'SUIT': case 'SIDE': return 'SIDE';
    default: return null;
  }
}

// ----------------------------- decision logic -----------------------------

/**
 * The ONLY recommendation this app ever makes: bet Dragon OR Tiger, flat. They are
 * identical (3.73% edge); the user picks one and stays consistent for tracking. The
 * note never claims one side is more likely and never implies the game is beatable.
 */
export function recommendBet(tableType) {
  assertTableType(tableType);
  let note =
    'Bet Dragon OR Tiger and stake flat. They are mathematically identical ' +
    '(house edge 3.73%) — pick one and stay consistent for your own tracking. ' +
    'It is the lowest-edge bet. Never bet Tie or any side bet. No bet is +EV and ' +
    'no outcome can be predicted from history.';
  if (tableType === 'LIGHTNING') {
    note += ' On Lightning, the fixed 20% per-bet fee makes every round cost more — your expected loss is higher here.';
  } else if (tableType === 'SA_8_1') {
    note += ' This table pays Tie only 8:1 (even worse for Tie) — still never bet Tie.';
  }
  return { side: 'DRAGON_OR_TIGER', note };
}

/**
 * PURE house edge of a bet type (a fraction of the wager). Does NOT include the
 * Lightning per-bet fee (that is a separate per-round cost applied in the loss/settle
 * functions, to avoid double-counting). Tie edge depends on the table's Tie payout.
 */
export function houseEdgeFor(betType, tableType) {
  assertTableType(tableType);
  const cat = betCategory(betType);
  switch (cat) {
    case 'MAIN': return DT_EDGE;                       // 0.037349 on every table
    case 'TIE': return TIE_EDGE[tiePayoutFor(tableType)];
    case 'SUITED_TIE': return SUITED_TIE_EDGE;
    case 'SIDE': return SIDE_EDGE;
    default: throw new Error(`engine: unknown betType ${JSON.stringify(betType)}`);
  }
}

/**
 * Expected LOSS for one round of flat Dragon/Tiger play at this stake (a positive
 * number). = main edge * stake, PLUS the Lightning fee (a per-round cost paid every
 * round you bet) when applicable.
 */
export function perRoundExpectedLoss(stake, tableType) {
  assertNonNegNumber(stake, 'stake');
  assertTableType(tableType);
  const edgeCost = houseEdgeFor('MAIN', tableType) * stake;
  const lightningFee = tableType === 'LIGHTNING' ? LIGHTNING_FEE * stake : 0;
  return edgeCost + lightningFee;
}

/** Expected loss per hour at this stake/table/pace (positive number). */
export function expectedLossPerHour(stake, tableType, roundsPerHour = DEFAULT_ROUNDS_PER_HOUR) {
  assertNonNegNumber(roundsPerHour, 'roundsPerHour');
  return perRoundExpectedLoss(stake, tableType) * roundsPerHour;
}

/**
 * Kelly fraction f* = (b*p - q)/b with b=1, p=P_WIN, q=(P_LOSE+P_TIE). Treating a tie
 * as a full loss is a conservative approximation; the exact value differs but the SIGN
 * is robustly negative for this game. f* <= 0 => the optimal stake is 0%.
 */
export function kellyFraction() {
  const b = 1;
  const p = P_WIN;
  const q = P_LOSE + P_TIE; // tie counted as a loss (approximation)
  const fStar = (b * p - q) / b; // = -0.074699
  const recommendedStakePct = fStar > 0 ? fStar : 0; // clamp to exactly 0
  return {
    fStar,
    recommendedStakePct,
    explanation: 'Optimal Kelly stake is 0% because every bet here is negative-EV.',
  };
}

/** Suggested unit = bankroll * pct, with pct clamped to [0.01, 0.02] (default 0.02). */
export function suggestUnit(bankroll, pct = 0.02) {
  assertPosNumber(bankroll, 'bankroll');
  let p = (typeof pct === 'number' && Number.isFinite(pct)) ? pct : 0.02;
  p = Math.min(0.02, Math.max(0.01, p));
  return bankroll * p;
}

/**
 * Risk of ruin, even-money APPROXIMATION: ((1-e)/(1+e))^(bankroll/unit), e=DT_EDGE.
 *
 * WARNING (read DESIGN_CONTRACT + engine report): this is the textbook lifetime
 * risk-of-ruin formula for an ADVANTAGE player. Applied to this NEGATIVE-EV game it is
 * OPTIMISTIC and understates the real risk — with continued play, ruin actually trends
 * toward certainty. It is also an approximation because ties make the main bet not
 * strictly even-money. Present it to users as a rough lower bound, never as "your real
 * risk". Returned value is clamped to [0, 1].
 */
export function riskOfRuin(bankroll, unit) {
  assertPosNumber(unit, 'unit');
  if (typeof bankroll !== 'number' || !Number.isFinite(bankroll)) {
    throw new Error('engine: bankroll must be a finite number');
  }
  if (bankroll <= 0) return 1; // already ruined
  const base = (1 - DT_EDGE) / (1 + DT_EDGE);
  const ror = Math.pow(base, bankroll / unit);
  return Math.min(1, Math.max(0, ror));
}

/**
 * Exact P&L for one round (no rounding here; db.js rounds the running balance).
 *   Dragon/Tiger bet: win -> +stake; lose -> -stake; result TIE -> -stake/2 (half loss).
 *   Tie bet: result TIE -> +stake*payout; otherwise -> -stake.
 *   NONE (observed, no bet) -> 0.
 * LIGHTNING: a 20% per-bet fee is subtracted on EVERY round a bet is placed (not only
 * on wins) — it is a cost of playing, paid at bet time regardless of outcome.
 */
export function settleRound(betSide, result, stake, tableType) {
  assertNonNegNumber(stake, 'stake');
  assertTableType(tableType);
  if (!BET_SIDES.has(betSide)) throw new Error(`engine: invalid betSide ${JSON.stringify(betSide)}`);
  if (!RESULTS.has(result)) throw new Error(`engine: invalid result ${JSON.stringify(result)}`);

  let base;
  if (betSide === 'NONE') {
    base = 0;
  } else if (betSide === 'DRAGON' || betSide === 'TIGER') {
    if (result === betSide) base = stake;          // win
    else if (result === 'TIE') base = -stake / 2;  // main bet loses half on a tie
    else base = -stake;                            // lost to the other side
  } else { // betSide === 'TIE'
    base = result === 'TIE' ? stake * tiePayoutFor(tableType) : -stake;
  }

  const fee = (tableType === 'LIGHTNING' && betSide !== 'NONE') ? LIGHTNING_FEE * stake : 0;
  return base - fee;
}

/**
 * Returns a warning string for bad bets (Tie / Suited Tie / side bets), quoting the
 * house edge, or null for the recommended Dragon/Tiger bet and for NONE. Used to
 * discourage — never to recommend — these bets.
 */
export function warnIfBadBet(betSide, tableType) {
  assertTableType(tableType);
  const cat = betCategory(betSide);
  if (cat === 'MAIN' || betSide === 'NONE') return null;
  if (cat === 'TIE') {
    const e = houseEdgeFor('TIE', tableType);
    return `Tie is a bad bet: house edge ${(e * 100).toFixed(2)}% (vs 3.73% for Dragon/Tiger). Never bet Tie as a play.`;
  }
  if (cat === 'SUITED_TIE') {
    return `Suited Tie is a bad bet: house edge ${(SUITED_TIE_EDGE * 100).toFixed(2)}%. Never bet it as a play.`;
  }
  if (cat === 'SIDE') {
    return `That side bet has a house edge of ${(SIDE_EDGE * 100).toFixed(2)}% (vs 3.73% for Dragon/Tiger). Avoid it.`;
  }
  return null; // unknown label: stay silent rather than warn incorrectly
}
