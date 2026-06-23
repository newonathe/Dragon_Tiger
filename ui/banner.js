// ui/banner.js — the persistent "Reality" banner enhancement + transparency panel.
//
// The banner markup and its verbatim copy live in index.html so the banner is present on
// every screen even before JS runs. This module wires the "Why this app can't help you
// win" panel and, on open, fills it with the live lifetime numbers (actual vs expected
// P&L) and the Kelly truth. It NEVER hides or removes the banner — the Reality message
// can never be permanently dismissed (a hard requirement of DESIGN_CONTRACT.md).

import * as db from '../lib/db.js';
import * as guardrails from '../lib/guardrails.js';

let _wired = false;

function fmtNum(n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }); }
function fmtSigned(n) { return (n >= 0 ? '+' : '') + fmtNum(n); }

/**
 * Fill `container` with the Kelly explanation and lifetime actual-vs-expected P&L.
 * Pulls lifetime stats from the DB; degrades to a clear message if storage is unavailable.
 * Exported so it can be unit-tested directly.
 */
export async function populateReality(container) {
  if (!container) return;
  let summary;
  try {
    const lifetime = await db.getLifetimeStats();
    summary = guardrails.summarizeReality(lifetime);
  } catch (_) {
    summary = guardrails.summarizeReality(null); // still shows the Kelly truth
  }

  container.innerHTML = '';
  const title = document.createElement('h3');
  title.textContent = 'The honest numbers';
  container.append(title);

  const kelly = document.createElement('p');
  kelly.className = 'reality-kelly';
  kelly.textContent = `Optimal stake: ${summary.kellyPct * 100}% — ${summary.kellyNote}`;
  container.append(kelly);

  const rows = [
    ['Lifetime hands', String(summary.hands)],
    ['Total wagered', fmtNum(summary.totalWagered)],
    ['Actual P&L', fmtSigned(summary.actualPnl)],
    ['Expected P&L (house edge)', fmtNum(summary.expectedPnl)],
    ['Actual vs expected', `${fmtSigned(summary.vsExpected)} (luck, not skill — it averages to the house edge)`],
  ];
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'preview__row';
    const a = document.createElement('span'); a.className = 'preview__k'; a.textContent = k;
    const b = document.createElement('span'); b.className = 'preview__v'; b.textContent = v;
    row.append(a, b);
    container.append(row);
  }
}

export function initRealityBanner() {
  if (_wired) return;            // idempotent: safe to call on every screen render
  _wired = true;

  const moreBtn = document.getElementById('reality-more-btn');
  const closeBtn = document.getElementById('reality-close-btn');
  const panel = document.getElementById('reality-panel');
  if (!moreBtn || !panel) return; // banner text still shows even if wiring fails

  const open = () => {
    panel.hidden = false;
    moreBtn.setAttribute('aria-expanded', 'true');
    // Populate live numbers each time it opens (so they reflect the latest play).
    populateReality(document.getElementById('reality-dynamic'));
    const heading = document.getElementById('reality-panel-title');
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus(); }
  };
  const close = () => {
    panel.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.focus();
  };

  moreBtn.addEventListener('click', () => {
    if (panel.hidden) open(); else close();
  });
  if (closeBtn) closeBtn.addEventListener('click', close);

  // Esc closes the panel (but the banner itself remains).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) close();
  });
}
