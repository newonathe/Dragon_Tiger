// ui/live.js — the live round-loop screen (speed-critical: tap -> paint < 150ms) with the
// Prompt 6 guardrails wired in (limit enforcement, tilt detection, cool-off, lock view).
//
// CRITICAL PATH: a result tap runs only pure/synchronous work — engine.settleRound, an
// in-memory tally update, text-node updates, and a SYNCHRONOUS guardrail evaluation —
// then fires db.appendRound WITHOUT awaiting it. IndexedDB never blocks the tap.
//
// CONCURRENCY: db.appendRound is atomic and IDB-serialized (Prompt 2). Detection logic
// lives in lib/guardrails.js (pure); this module owns the interventions.

import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';
import * as guardrails from '../lib/guardrails.js';

const HIT_TARGET = engine.CONSTANTS.P_WIN;     // 0.462651 -> 46.27% target line
const DT_EDGE = engine.CONSTANTS.DT_EDGE;       // 0.037349

export function isDevMode() {
  try {
    return /(?:^|[?&])dev=1/.test(location.search) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('dtc-dev') === '1');
  } catch (_) { return false; }
}

function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
function fmtNum(n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }); }
function fmtSigned(n) { return (n >= 0 ? '+' : '') + fmtNum(n); }
function fmtPct(n) { return `${(n * 100).toFixed(2)}%`; }

/**
 * Render the live screen. opts = { thresholds?, now? } lets tests inject guardrail
 * thresholds (short cool-off/intervention timers) and a clock. Returns a controller.
 */
export function renderLive(mount, session, opts = {}) {
  if (!mount || !session) return null;
  mount.innerHTML = '';

  const thresholds = { ...guardrails.DEFAULT_THRESHOLDS, ...(opts.thresholds || {}) };
  const nowFn = opts.now || (() => Date.now());

  // ---- in-memory tally (display source of truth) ----
  let balance = session.currentBalance;
  let hands = session.roundCount || 0;
  let won = 0, lost = 0, tied = 0, totalWagered = 0;
  let betSide = 'DRAGON';
  const tsList = [];
  const roundLog = [];          // { stake, pnl } for tilt detection
  const pending = [];
  let failedWrites = 0;
  let reconciling = false;
  let baselineLoaded = false;

  // ---- guardrail state ----
  let locked = false;
  let coolingOff = false;
  let interventionOpen = false;
  let flagCount = 0;
  const limitNudgeCount = 0;    // dormant: no mid-session limit-raise UI by design
  let interventionEl = null;
  let interventionCountdownIv = null;
  const timers = [];
  let timeTimer = null;
  let destroyed = false;

  const controller = { lastSyncMs: 0, lastTapMs: 0 };

  // ---- DOM ----
  const rec = engine.recommendBet(session.tableType);

  const hero = document.createElement('section');
  hero.className = 'card live-hero';
  const heroBig = document.createElement('p');
  heroBig.className = 'live-hero__big';
  heroBig.textContent = `BET DRAGON or TIGER  (flat ${fmtNum(session.unit)})`;
  const heroWhy = document.createElement('p');
  heroWhy.className = 'live-hero__why muted';
  heroWhy.textContent = rec.note;
  hero.append(heroBig, heroWhy);
  if (session.tableType === 'LIGHTNING') {
    const fee = document.createElement('p');
    fee.className = 'live-hero__fee';
    fee.textContent = 'Lightning: a 20% fee is charged every round you bet — your loss is larger here.';
    hero.append(fee);
  }
  mount.append(hero);

  // Bet-side toggle
  const betWrap = document.createElement('div');
  betWrap.className = 'bet-toggle';
  const betLabel = document.createElement('span');
  betLabel.className = 'bet-toggle__label';
  betLabel.textContent = 'I bet:';
  betWrap.append(betLabel);
  const betButtons = {};
  for (const [val, label] of [['DRAGON', 'Dragon'], ['TIGER', 'Tiger'], ['TIE', 'Tie'], ['NONE', 'No bet']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn toggle bet-toggle__btn';
    b.textContent = label;
    b.dataset.bet = val;
    b.setAttribute('aria-pressed', String(val === betSide));
    b.addEventListener('click', () => setBetSide(val));
    betButtons[val] = b;
    betWrap.append(b);
  }
  mount.append(betWrap);

  // Stake input (defaults to the flat unit). Recording your actual stake is what lets the
  // guardrails detect bet escalation / loss-chasing; flat-unit is the recommendation.
  const stakeWrap = document.createElement('div');
  stakeWrap.className = 'field stake-field';
  const stakeLabel = document.createElement('label');
  stakeLabel.setAttribute('for', 'stake-input');
  stakeLabel.textContent = 'Stake this round';
  const stakeInput = document.createElement('input');
  stakeInput.type = 'number';
  stakeInput.id = 'stake-input';
  stakeInput.name = 'stake';
  stakeInput.inputMode = 'decimal';
  stakeInput.min = '0';
  stakeInput.step = 'any';
  stakeInput.value = String(session.unit);
  stakeWrap.append(stakeLabel, stakeInput);
  mount.append(stakeWrap);

  // Result buttons
  const resultHeading = document.createElement('h2');
  resultHeading.className = 'result-heading';
  resultHeading.textContent = 'Tap the result of the round just played';
  mount.append(resultHeading);

  const resultRow = document.createElement('div');
  resultRow.className = 'result-buttons';
  const resultButtons = {};
  for (const rr of ['DRAGON', 'TIGER', 'TIE']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `result-btn result-btn--${rr.toLowerCase()}`;
    b.textContent = rr;
    b.disabled = true;
    b.addEventListener('click', () => recordResult(rr));
    resultButtons[rr] = b;
    resultRow.append(b);
  }
  mount.append(resultRow);

  const lastResult = document.createElement('p');
  lastResult.className = 'last-result';
  lastResult.setAttribute('aria-live', 'polite');
  mount.append(lastResult);

  const coolOffEl = document.createElement('p');
  coolOffEl.className = 'cooloff';
  coolOffEl.setAttribute('aria-live', 'polite');
  mount.append(coolOffEl);

  const errorEl = document.createElement('p');
  errorEl.className = 'live-error';
  errorEl.setAttribute('aria-live', 'assertive');
  mount.append(errorEl);

  // Readouts
  const readouts = document.createElement('section');
  readouts.className = 'card readouts';
  const r = {};
  for (const [key, label] of [
    ['balance', 'Balance'],
    ['netUnits', 'Net units'],
    ['hands', 'Hands played'],
    ['hitRate', `Hit rate (target ${fmtPct(HIT_TARGET)})`],
    ['av6', 'Actual vs expected P&L'],
    ['pace', 'Expected loss / hour (at your pace)'],
  ]) {
    const row = document.createElement('div');
    row.className = 'preview__row';
    const k = document.createElement('span'); k.className = 'preview__k'; k.textContent = label;
    const v = document.createElement('span'); v.className = 'preview__v'; v.textContent = '—';
    row.append(k, v);
    readouts.append(row);
    r[key] = v;
  }
  mount.append(readouts);

  let devMeter = null;
  if (isDevMode()) {
    devMeter = document.createElement('p');
    devMeter.className = 'muted dev-meter';
    mount.append(devMeter);
  }

  const endBtn = document.createElement('button');
  endBtn.type = 'button';
  endBtn.className = 'btn btn--block';
  endBtn.textContent = 'End session';
  endBtn.addEventListener('click', endSession);
  mount.append(endBtn);

  // ---- helpers ----
  function currentStake() {
    const v = Number(stakeInput.value);
    return (Number.isFinite(v) && v > 0) ? v : session.unit;
  }

  function paceRph() {
    if (tsList.length < 2) return engine.CONSTANTS.DEFAULT_ROUNDS_PER_HOUR;
    const spanMs = tsList[tsList.length - 1] - tsList[0];
    if (spanMs <= 0) return engine.CONSTANTS.DEFAULT_ROUNDS_PER_HOUR;
    return (tsList.length - 1) / (spanMs / 3600000);
  }

  function getDisplay() {
    const actualPnl = round2(balance - session.startBankroll);
    const expectedPnl = -DT_EDGE * totalWagered;
    const decided = won + lost;
    return {
      balance, hands, won, lost, tied, totalWagered,
      netUnits: round2((balance - session.startBankroll) / session.unit),
      actualPnl, expectedPnl,
      vsExpected: round2(actualPnl - expectedPnl),
      hitRate: decided > 0 ? won / decided : 0,
      paceRph: paceRph(),
      expectedLossPerHour: engine.expectedLossPerHour(currentStake(), session.tableType, paceRph()),
    };
  }

  function renderReadouts() {
    const d = getDisplay();
    r.balance.textContent = fmtNum(d.balance);
    r.netUnits.textContent = `${fmtSigned(d.netUnits)} u`;
    r.hands.textContent = String(d.hands);
    r.hitRate.textContent = d.won + d.lost > 0 ? fmtPct(d.hitRate) : '—';
    r.av6.textContent = `${fmtSigned(d.actualPnl)} actual vs ${fmtNum(d.expectedPnl)} expected (${fmtSigned(d.vsExpected)} vs the house-edge line)`;
    r.pace.textContent = `~${fmtNum(d.expectedLossPerHour)} (${Math.round(d.paceRph)}/hr)`;
  }

  function setBetSide(val) {
    betSide = val;
    for (const [k, b] of Object.entries(betButtons)) b.setAttribute('aria-pressed', String(k === val));
  }

  function setRecordingEnabled(on) {
    for (const b of Object.values(resultButtons)) b.disabled = !(on && baselineLoaded);
    for (const b of Object.values(betButtons)) b.disabled = !on;
    stakeInput.disabled = !on;
  }

  // ---- the speed-critical tap ----
  function recordResult(result) {
    if (!baselineLoaded || locked || coolingOff || interventionOpen) return null;
    const t0 = performance.now();
    const ts = nowFn();
    const stake = betSide === 'NONE' ? 0 : currentStake();
    const recommendedSide = (betSide === 'DRAGON' || betSide === 'TIGER') ? betSide : 'DRAGON';
    const pnl = engine.settleRound(betSide, result, stake, session.tableType);

    // (a)+(b) optimistic, synchronous update
    balance = round2(balance + pnl);
    hands += 1;
    totalWagered = round2(totalWagered + stake);
    if (result === 'TIE') tied += 1;
    else if (betSide === 'DRAGON' || betSide === 'TIGER') { if (betSide === result) won += 1; else lost += 1; }
    else if (betSide === 'TIE') lost += 1;
    tsList.push(ts);
    roundLog.push({ stake, pnl });
    lastResult.textContent = `Recorded: ${result} — bet ${betSide}${stake ? ` (${fmtNum(stake)})` : ''} -> ${fmtSigned(pnl)}`;
    renderReadouts();
    flashButton(resultButtons[result]);
    controller.lastSyncMs = performance.now() - t0;

    // (c) async persist — NOT awaited on the critical path
    const p = db.appendRound({ sessionId: session.id, recommendedSide, betSide, stake, result, pnl, ts })
      .catch((err) => { failedWrites += 1; onWriteError(err); })
      .finally(() => {
        const i = pending.indexOf(p);
        if (i >= 0) pending.splice(i, 1);
        maybeReconcile();
      });
    pending.push(p);

    // (d) guardrails — synchronous on the optimistic state (after every recorded round)
    evaluateGuardrails(ts);

    requestAnimationFrame(() => {
      controller.lastTapMs = performance.now() - t0;
      if (devMeter) devMeter.textContent = `tap->paint ${controller.lastTapMs.toFixed(1)}ms (sync ${controller.lastSyncMs.toFixed(1)}ms)`;
    });
    return pnl;
  }

  function evaluateGuardrails(now) {
    const res = guardrails.evaluateRound({ session, balance, roundLog, timestamps: tsList, now, thresholds, limitNudgeCount });
    if (res.limit) { doLock(res.limit.reason, res.limit.message); return; }
    if (res.tiltSignals.length > 0) {
      flagCount += 1;
      if (flagCount >= thresholds.flagsToLock) {
        doLock('tilt', 'Repeated tilt warnings. Session locked to protect you.');
      } else {
        showIntervention(res.tiltSignals);
      }
    }
  }

  function flashButton(btn) {
    if (!btn) return;
    btn.classList.add('tapped');
    requestAnimationFrame(() => requestAnimationFrame(() => btn.classList.remove('tapped')));
  }

  function onWriteError(err) {
    errorEl.textContent = `A round failed to save (${err && err.message ? err.message : err}). It will be reconciled.`;
  }

  async function maybeReconcile() {
    if (pending.length > 0 || failedWrites === 0 || reconciling) return;
    reconciling = true;
    try {
      const stats = await db.getSessionStats(session.id);
      if (pending.length === 0) {
        balance = round2(session.startBankroll + stats.actualPnl);
        hands = stats.hands; won = stats.won; lost = stats.lost; tied = stats.tied; totalWagered = stats.totalWagered;
        if (!locked) renderReadouts();
        errorEl.textContent = `${failedWrites} round(s) failed to save and were not counted. Display reconciled to saved data.`;
        failedWrites = 0;
      }
    } catch (_) {
      // keep failedWrites set; a later settled write retries
    } finally {
      reconciling = false;
    }
  }

  // ---- tilt intervention ----
  function showIntervention(signals) {
    if (interventionOpen || locked) return;
    interventionOpen = true;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'tilt-modal';
    const box = document.createElement('div');
    box.className = 'modal';
    const h = document.createElement('h2');
    h.textContent = 'Take a breath';
    const list = document.createElement('ul');
    for (const s of signals) { const li = document.createElement('li'); li.textContent = s.label; list.append(li); }
    const note = document.createElement('p');
    note.textContent = 'These are signs of loss-chasing. The game cannot be beaten — stepping away protects your money.';
    const coolBtn = document.createElement('button');
    coolBtn.type = 'button'; coolBtn.className = 'btn btn--primary'; coolBtn.textContent = 'Take a 60s cool-off';
    coolBtn.addEventListener('click', () => { dismissIntervention(); startCoolOff(); });
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button'; dismissBtn.className = 'btn'; dismissBtn.textContent = 'I understand';
    dismissBtn.disabled = true;
    dismissBtn.addEventListener('click', dismissIntervention);
    box.append(h, list, note, coolBtn, dismissBtn);
    overlay.append(box);
    mount.append(overlay);
    interventionEl = overlay;
    // Non-dismissable for interventionLockMs, with a countdown.
    let remaining = Math.ceil(thresholds.interventionLockMs / 1000);
    const tick = () => {
      remaining -= 1;
      if (remaining > 0) { dismissBtn.textContent = `I understand (${remaining})`; }
      else { dismissBtn.disabled = false; dismissBtn.textContent = 'I understand'; }
    };
    if (thresholds.interventionLockMs > 0) {
      dismissBtn.textContent = `I understand (${remaining})`;
      interventionCountdownIv = setInterval(() => {
        tick();
        if (remaining <= 0 && interventionCountdownIv) { clearInterval(interventionCountdownIv); interventionCountdownIv = null; }
      }, 1000);
      timers.push(setTimeout(() => { dismissBtn.disabled = false; }, thresholds.interventionLockMs));
    } else {
      dismissBtn.disabled = false;
    }
  }

  function dismissIntervention() {
    interventionOpen = false;
    if (interventionCountdownIv) { clearInterval(interventionCountdownIv); interventionCountdownIv = null; }
    if (interventionEl) { interventionEl.remove(); interventionEl = null; }
    const m = mount.querySelector('#tilt-modal');
    if (m) m.remove();
  }

  function startCoolOff() {
    if (locked) return;
    coolingOff = true;
    setRecordingEnabled(false);
    const secs = Math.round(thresholds.coolOffMs / 1000);
    coolOffEl.textContent = `Cool-off: recording paused${secs ? ` for ~${secs}s` : ''}. Use the time to step away.`;
    const t = setTimeout(() => {
      coolingOff = false;
      if (!locked) { setRecordingEnabled(true); coolOffEl.textContent = ''; }
    }, thresholds.coolOffMs);
    timers.push(t);
  }

  // ---- lock ----
  function doLock(reason, message) {
    if (locked) return;
    locked = true;
    clearTimers();
    renderLockView(message);
    // Persist after this round's write settles (ordering), then mark DB locked. Stay
    // locked in the UI even if persistence fails (fail-safe).
    Promise.resolve(flush())
      .then(() => db.lockSession(session.id, reason))
      .catch((err) => console.error('lockSession failed (UI stays locked):', err));
  }

  function renderLockView(message) {
    mount.innerHTML = '';
    const card = document.createElement('section');
    card.className = 'card lock-view';
    const h = document.createElement('h1'); h.className = 'lock-view__title'; h.textContent = 'Session locked';
    const m = document.createElement('p'); m.className = 'lock-view__msg'; m.textContent = message;
    const d = getDisplay();
    const sum = document.createElement('p'); sum.className = 'muted';
    sum.textContent = `Final: balance ${fmtNum(d.balance)}, net ${fmtSigned(d.netUnits)} units over ${d.hands} hands. Actual ${fmtSigned(d.actualPnl)} vs expected ${fmtNum(d.expectedPnl)}.`;
    card.append(h, m, sum);
    const endB = document.createElement('button');
    endB.type = 'button'; endB.className = 'btn btn--block'; endB.textContent = 'End session';
    endB.addEventListener('click', endSession);
    const expB = document.createElement('button');
    expB.type = 'button'; expB.className = 'btn btn--block'; expB.textContent = 'Export data';
    expB.addEventListener('click', exportData);
    const statsB = document.createElement('button');
    statsB.type = 'button'; statsB.className = 'btn btn--block'; statsB.textContent = 'View stats & history';
    statsB.addEventListener('click', () => { destroy(); state.navigate('dashboard'); });
    const reality = document.createElement('p');
    reality.className = 'muted';
    reality.textContent = 'The "Why this app can\'t help you win" panel is always available in the banner above.';
    card.append(endB, expB, statsB, reality);
    mount.append(card);
  }

  async function exportData() {
    try {
      const json = await db.exportAllJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'dragon-tiger-companion-export.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      errorEl.textContent = `Export failed: ${err && err.message ? err.message : err}`;
    }
  }

  function clearTimers() {
    for (const t of timers) clearTimeout(t);
    timers.length = 0;
    if (timeTimer) { clearInterval(timeTimer); timeTimer = null; }
    if (interventionCountdownIv) { clearInterval(interventionCountdownIv); interventionCountdownIv = null; }
  }

  function destroy() {
    destroyed = true;
    clearTimers();
  }

  async function endSession() {
    try {
      await flush();
      if (!locked) await db.endSession(session.id, 'manual');
      destroy();
      state.clearSession();
      state.navigate('home');
    } catch (err) {
      errorEl.textContent = `Could not end session: ${err && err.message ? err.message : err}`;
    }
  }

  async function flush() {
    while (pending.length) await Promise.allSettled(pending.slice());
  }

  // Periodic time-limit enforcement (an idle user past their limit still gets locked).
  function startTimeLimitTimer() {
    if (session.timeLimitMin == null) return;
    timeTimer = setInterval(() => {
      if (destroyed || locked || !hero.isConnected || state.getState().screen !== 'live') {
        clearInterval(timeTimer); timeTimer = null; return;
      }
      const lim = guardrails.checkLimits(session, balance, nowFn());
      if (lim && lim.reason === 'time_limit') doLock(lim.reason, lim.message);
    }, 1000);
  }

  // ---- baseline load (before enabling taps) ----
  const ready = db.getSessionStats(session.id).then((stats) => {
    hands = stats.hands; won = stats.won; lost = stats.lost; tied = stats.tied; totalWagered = stats.totalWagered;
    balance = round2(session.startBankroll + stats.actualPnl);
    baselineLoaded = true;
    renderReadouts();
    if (!locked && !coolingOff) for (const b of Object.values(resultButtons)) b.disabled = false;
    startTimeLimitTimer();
  }).catch((err) => {
    errorEl.textContent = `Could not load session stats: ${err && err.message ? err.message : err}`;
  });

  renderReadouts();

  controller.ready = ready;
  controller.recordResult = recordResult;
  controller.setBetSide = setBetSide;
  controller.setStake = (v) => { stakeInput.value = String(v); };
  controller.getDisplay = getDisplay;
  controller.flush = flush;
  controller.isLocked = () => locked;
  controller.getFlagCount = () => flagCount;
  controller.isInterventionOpen = () => interventionOpen;
  controller.isCoolingOff = () => coolingOff;
  controller.isRecordingDisabled = () => locked || coolingOff || interventionOpen;
  controller.startCoolOff = startCoolOff;
  controller.dismissIntervention = dismissIntervention;
  controller.destroy = destroy;
  return controller;
}
