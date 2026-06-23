// ui/setup.js — "New Session" screen + its pure validation/preview/start logic.
//
// Exposes pure, testable functions (validateSetup, buildPreview) and an async
// startSession (validate -> single-active guard -> db.createSession -> set state ->
// route to live), plus renderSetup which wires the DOM. No inline handlers (CSP).

import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';

const DEFAULT_RPH = engine.CONSTANTS.DEFAULT_ROUNDS_PER_HOUR; // 240
const DEFAULT_UNIT_PCT = 0.02;

const TABLE_LABELS = {
  STANDARD_11_1: 'Standard (Tie 11:1)',
  SA_8_1: 'SA (Tie 8:1)',
  LIGHTNING: 'Lightning (20% fee)',
};

// ----------------------------- pure helpers -----------------------------

function toNum(v) {
  if (v === '' || v === null || v === undefined) return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}
function isPos(n) { return Number.isFinite(n) && n > 0; }

/**
 * Validate setup inputs. Returns { ok, errors:[{field,message}], warnings:[string] }.
 * Errors BLOCK starting; warnings are allowed (e.g. unit > 2% of bankroll).
 */
export function validateSetup(params = {}) {
  const bankroll = toNum(params.bankroll);
  const unit = toNum(params.unit);
  const stopLossUnits = toNum(params.stopLossUnits);
  const winGoalUnits = toNum(params.winGoalUnits);
  const tableType = params.tableType;
  const hasTimeLimit = !(params.timeLimitMin === '' || params.timeLimitMin == null);
  const timeLimitMin = hasTimeLimit ? toNum(params.timeLimitMin) : null;

  const errors = [];
  const warnings = [];

  if (!isPos(bankroll)) errors.push({ field: 'bankroll', message: 'Enter a starting bankroll greater than 0.' });
  if (!engine.TABLE_TYPES.includes(tableType)) errors.push({ field: 'tableType', message: 'Choose a table type.' });
  if (!isPos(unit)) errors.push({ field: 'unit', message: 'Enter a unit size greater than 0.' });
  else if (isPos(bankroll) && unit > bankroll) errors.push({ field: 'unit', message: 'Unit cannot be larger than your bankroll.' });
  if (!isPos(stopLossUnits)) errors.push({ field: 'stopLossUnits', message: 'Enter a stop-loss (in units) greater than 0.' });
  if (!isPos(winGoalUnits)) errors.push({ field: 'winGoalUnits', message: 'Enter a win-goal (in units) greater than 0.' });
  if (hasTimeLimit && !isPos(timeLimitMin)) errors.push({ field: 'timeLimitMin', message: 'Time limit must be blank or greater than 0 minutes.' });

  if (isPos(bankroll) && isPos(unit) && unit > DEFAULT_UNIT_PCT * bankroll) {
    warnings.push('Your unit is more than 2% of your bankroll. A larger flat unit loses your bankroll faster and raises the risk of ruin.');
  }
  if (isPos(bankroll) && isPos(unit) && isPos(stopLossUnits) && stopLossUnits * unit > bankroll) {
    warnings.push('Your stop-loss in money (stop-loss x unit) is larger than your bankroll — you could lose everything before reaching it.');
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Compute the honest preview numbers from the engine. Never throws on partial input:
 * returns { valid:false, ... } until bankroll, unit and tableType are valid. The Kelly
 * note is always available (it needs no inputs).
 */
export function buildPreview(params = {}) {
  const bankroll = toNum(params.bankroll);
  const unit = toNum(params.unit);
  const tableType = params.tableType;
  const rphRaw = toNum(params.roundsPerHour);
  const roundsPerHour = isPos(rphRaw) ? rphRaw : DEFAULT_RPH;

  const kelly = engine.kellyFraction();
  const out = {
    valid: false,
    roundsPerHour,
    kellyNote: kelly.explanation,
    kellyPct: kelly.recommendedStakePct,
  };
  if (isPos(bankroll) && isPos(unit) && engine.TABLE_TYPES.includes(tableType)) {
    out.valid = true;
    out.perRoundExpectedLoss = engine.perRoundExpectedLoss(unit, tableType);
    out.expectedLossPerHour = engine.expectedLossPerHour(unit, tableType, roundsPerHour);
    out.riskOfRuin = engine.riskOfRuin(bankroll, unit);
  }
  return out;
}

/**
 * Validate, guard against a pre-existing active session, persist via db.createSession,
 * set state, and route to the live screen. Returns {ok, session?, errors?, warnings?}.
 * Navigation happens ONLY after the DB write resolves.
 */
export async function startSession(params = {}) {
  const v = validateSetup(params);
  if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings };

  const existing = await db.getActiveSession();
  if (existing) {
    return {
      ok: false,
      errors: [{ field: '_form', message: 'You already have an active session. End it before starting a new one.' }],
      warnings: v.warnings,
      existing,
    };
  }

  const session = await db.createSession({
    startBankroll: toNum(params.bankroll),
    unit: toNum(params.unit),
    tableType: params.tableType,
    stopLossUnits: toNum(params.stopLossUnits),
    winGoalUnits: toNum(params.winGoalUnits),
    timeLimitMin: (params.timeLimitMin === '' || params.timeLimitMin == null) ? null : toNum(params.timeLimitMin),
  });
  state.setSession(session);
  state.navigate('live');
  return { ok: true, session, warnings: v.warnings };
}

// ----------------------------- formatting -----------------------------

function fmtNum(n) {
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
}
function fmtPct(n) {
  return `${(n * 100).toFixed(2)}%`;
}

// ----------------------------- DOM -----------------------------

function field(mount, { id, label, hint, type = 'number', value = '', inputmode = 'decimal', min = '0' }) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const lab = document.createElement('label');
  lab.setAttribute('for', id);
  lab.textContent = label;
  const input = document.createElement('input');
  input.type = type;
  input.id = id;
  input.name = id;
  input.value = value;
  if (type === 'number') { input.inputMode = inputmode; input.min = min; input.step = 'any'; }
  input.setAttribute('aria-describedby', `${id}-msg`);
  const msg = document.createElement('p');
  msg.id = `${id}-msg`;
  msg.className = 'field__msg';
  if (hint) { msg.textContent = hint; msg.classList.add('field__hint'); }
  wrap.append(lab, input, msg);
  mount.append(wrap);
  return { wrap, input, msg };
}

export function renderSetup(mount) {
  if (!mount) return;
  mount.innerHTML = '';

  let tableType = 'STANDARD_11_1';

  const h1 = document.createElement('h1');
  h1.textContent = 'New Session';
  mount.append(h1);

  const form = document.createElement('form');
  form.noValidate = true;
  form.className = 'setup-form';
  mount.append(form);

  // Bankroll
  const bankroll = field(form, { id: 'bankroll', label: 'Starting bankroll', hint: 'Total money you are willing to risk this session.' });

  // Table type — large toggle buttons (>=48px), one-tap.
  const ttWrap = document.createElement('fieldset');
  ttWrap.className = 'field';
  const legend = document.createElement('legend');
  legend.textContent = 'Table type';
  ttWrap.append(legend);
  const ttGroup = document.createElement('div');
  ttGroup.className = 'toggle-group';
  ttWrap.append(ttGroup);
  form.append(ttWrap);
  const ttButtons = {};
  for (const tt of engine.TABLE_TYPES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn toggle';
    b.textContent = TABLE_LABELS[tt] || tt;
    b.setAttribute('aria-pressed', String(tt === tableType));
    b.dataset.table = tt;
    b.addEventListener('click', () => {
      tableType = tt;
      for (const [k, btn] of Object.entries(ttButtons)) btn.setAttribute('aria-pressed', String(k === tt));
      update();
    });
    ttButtons[tt] = b;
    ttGroup.append(b);
  }

  // Unit + suggest
  const unit = field(form, { id: 'unit', label: 'Unit size (flat bet per round)', hint: 'Tip: 2% of bankroll or less.' });
  const suggestBtn = document.createElement('button');
  suggestBtn.type = 'button';
  suggestBtn.className = 'btn';
  suggestBtn.dataset.action = 'suggest';
  suggestBtn.textContent = 'Suggest 2%';
  unit.wrap.insertBefore(suggestBtn, unit.msg);
  suggestBtn.addEventListener('click', () => {
    const b = toNum(bankroll.input.value);
    if (!isPos(b)) { bankroll.msg.textContent = 'Enter a bankroll first.'; bankroll.msg.className = 'field__msg field__error'; return; }
    unit.input.value = String(Math.round(engine.suggestUnit(b, DEFAULT_UNIT_PCT) * 100) / 100);
    update();
  });

  const stopLoss = field(form, { id: 'stopLossUnits', label: 'Stop-loss (in units)', hint: 'Lock the session when you are down this many units.' });
  const winGoal = field(form, { id: 'winGoalUnits', label: 'Win-goal (in units)', hint: 'Lock the session when you are up this many units.' });
  const timeLimit = field(form, { id: 'timeLimitMin', label: 'Time limit (minutes, optional)', hint: 'Leave blank for no time limit.' });

  // Honest cost preview
  const preview = document.createElement('section');
  preview.className = 'card preview';
  preview.setAttribute('aria-live', 'polite');
  const previewTitle = document.createElement('h2');
  previewTitle.textContent = 'The true cost of these settings';
  const previewBody = document.createElement('div');
  previewBody.className = 'preview__body';
  preview.append(previewTitle, previewBody);
  form.append(preview);

  // Non-blocking warnings, shown LIVE as the user types (e.g. unit > 2%). Kept
  // separate from blocking errors so neither clobbers the other.
  const formWarn = document.createElement('div');
  formWarn.className = 'form-msg';
  formWarn.id = 'form-warn';
  formWarn.setAttribute('aria-live', 'polite');
  form.append(formWarn);

  // Form-level (blocking) errors, shown on submit.
  const formMsg = document.createElement('div');
  formMsg.className = 'form-msg';
  formMsg.id = 'form-msg';
  formMsg.setAttribute('aria-live', 'assertive');
  form.append(formMsg);

  // Start
  const startBtn = document.createElement('button');
  startBtn.type = 'submit';
  startBtn.className = 'btn btn--primary btn--block';
  startBtn.textContent = 'Start session';
  form.append(startBtn);

  const inputs = { bankroll, unit, stopLoss, winGoal, timeLimit };

  function readParams() {
    return {
      bankroll: bankroll.input.value,
      unit: unit.input.value,
      tableType,
      stopLossUnits: stopLoss.input.value,
      winGoalUnits: winGoal.input.value,
      timeLimitMin: timeLimit.input.value,
    };
  }

  function renderPreview() {
    const p = buildPreview(readParams());
    previewBody.innerHTML = '';
    const rows = [];
    if (p.valid) {
      rows.push(['Expected loss / hour', `~${fmtNum(p.expectedLossPerHour)} (${fmtNum(unit.input.value)}/round x ${p.roundsPerHour} rounds)`]);
      rows.push(['Expected loss / round', `~${fmtNum(p.perRoundExpectedLoss)}`]);
      rows.push(['Risk of ruin (rough, optimistic est.)', fmtPct(p.riskOfRuin)]);
    } else {
      rows.push(['Expected loss / hour', '—']);
      rows.push(['Risk of ruin', '—']);
    }
    rows.push(['Optimal stake (Kelly)', `${p.kellyPct * 100}% — ${p.kellyNote}`]);
    for (const [k, v] of rows) {
      const row = document.createElement('div');
      row.className = 'preview__row';
      const dt = document.createElement('span'); dt.className = 'preview__k'; dt.textContent = k;
      const dd = document.createElement('span'); dd.className = 'preview__v'; dd.textContent = v;
      row.append(dt, dd);
      previewBody.append(row);
    }
  }

  function renderWarnings(warnings) {
    formWarn.innerHTML = '';
    for (const w of warnings) {
      const el = document.createElement('p');
      el.className = 'form-msg__warn';
      el.textContent = `Warning: ${w}`;
      formWarn.append(el);
    }
  }

  function clearFieldErrors() {
    for (const f of Object.values(inputs)) {
      f.msg.textContent = f.msg.dataset.hint || '';
      f.msg.className = 'field__msg field__hint';
    }
  }

  // Stash original hints so we can restore them after clearing errors.
  for (const f of Object.values(inputs)) f.msg.dataset.hint = f.msg.textContent;

  function showErrors(errors) {
    clearFieldErrors();
    let formLevel = [];
    for (const e of errors) {
      const f = inputs[e.field] || (e.field === 'stopLossUnits' ? inputs.stopLoss : null)
        || (e.field === 'winGoalUnits' ? inputs.winGoal : null)
        || (e.field === 'timeLimitMin' ? inputs.timeLimit : null);
      if (f) { f.msg.textContent = e.message; f.msg.className = 'field__msg field__error'; }
      else formLevel.push(e.message);
    }
    formMsg.innerHTML = '';
    for (const m of formLevel) {
      const el = document.createElement('p');
      el.className = 'form-msg__error';
      el.textContent = m;
      formMsg.append(el);
    }
  }

  function update() {
    renderPreview();
    // Surface non-blocking warnings (e.g. unit > 2%) live, not just on submit.
    renderWarnings(validateSetup(readParams()).warnings);
  }

  // Live preview on any input change.
  for (const f of Object.values(inputs)) f.input.addEventListener('input', update);

  async function handleStart() {
    startBtn.disabled = true; // guard against double-submit
    try {
      const params = readParams();
      const v = validateSetup(params);
      if (!v.ok) { showErrors(v.errors); renderWarnings(v.warnings); return; }
      const res = await startSession(params);
      if (!res.ok) { showErrors(res.errors || []); renderWarnings(res.warnings || []); return; }
      // success: app.js router (subscribed to state) renders the live screen.
    } catch (err) {
      showErrors([{ field: '_form', message: `Could not start session: ${err && err.message ? err.message : err}` }]);
    } finally {
      startBtn.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); handleStart(); });

  update(); // initial preview (shows Kelly note + dashes)
}
