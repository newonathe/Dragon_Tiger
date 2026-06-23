// ui/dashboard.js — stats & history dashboard (Prompt 7).
//
// Honest by construction: the dominant visual is actual cumulative P&L plotted against
// the -3.73% house-edge line, which actual converges DOWN to over time. Nothing here
// projects the future or implies a "system": hit rate is framed as the EXPECTED win
// rate (variance, not a target you beat), and a win-goal lock is framed as discipline,
// not an edge. The optional Roads view is strictly read-only with a permanent caption.

import * as db from '../lib/db.js';
import * as engine from '../lib/engine.js';
import * as state from '../lib/state.js';

const DT_EDGE = engine.CONSTANTS.DT_EDGE;     // 0.037349
const HIT_TARGET = engine.CONSTANTS.P_WIN;    // 0.462651
const ROADS_CAPTION = 'History only. This has ZERO power to predict the next round.';

function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
function fmtNum(n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }); }
function fmtSigned(n) { return (n >= 0 ? '+' : '') + fmtNum(n); }
function fmtPct(n) { return `${(n * 100).toFixed(2)}%`; }

// ----------------------------- pure data helpers (tested) -----------------------------

/**
 * Cumulative actual P&L vs expected (-DT_EDGE * cumulative wagered) at each round.
 * Returns [{ i, actual, expected }]. NONE rounds add 0 to wagered.
 */
export function buildPnlSeries(rounds) {
  let cumPnl = 0;
  let cumWagered = 0;
  const points = [];
  for (let i = 0; i < rounds.length; i++) {
    cumPnl += rounds[i].pnl;
    if (rounds[i].betSide !== 'NONE') cumWagered += rounds[i].stake;
    // Keep full precision here; rounding is a display concern (fmtNum at render time).
    points.push({ i: i + 1, actual: cumPnl, expected: -DT_EDGE * cumWagered });
  }
  return points;
}

/** Biggest drawdown of cumulative P&L from its running high-water mark. */
export function computeDrawdown(rounds) {
  let cum = 0;
  let peak = 0;
  let maxDD = 0;
  for (const r of rounds) {
    cum += r.pnl;
    if (cum > peak) peak = cum;
    if (peak - cum > maxDD) maxDD = peak - cum;
  }
  return round2(maxDD);
}

/** The bead-plate cells = the raw result sequence. No derived/predictive roads. */
export function buildRoadCells(rounds) {
  return rounds.map((r) => r.result);
}

// ----------------------------- chart (canvas, no libraries) -----------------------------

function drawPnlChart(canvas, points) {
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  if (points.length === 0) {
    ctx.fillStyle = '#c3c9d6';
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText('No rounds recorded yet.', 12, H / 2);
    return;
  }

  const pad = 28;
  const xs = points.map((p) => p.i);
  const ys = points.flatMap((p) => [p.actual, p.expected]).concat([0]);
  const minX = 1;
  const maxX = Math.max(...xs, 2);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  if (minY === maxY) { minY -= 1; maxY += 1; }
  const xOf = (x) => pad + ((x - minX) / (maxX - minX)) * (W - 2 * pad);
  const yOf = (y) => H - pad - ((y - minY) / (maxY - minY)) * (H - 2 * pad);

  // zero baseline
  ctx.strokeStyle = '#3a4150';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pad, yOf(0)); ctx.lineTo(W - pad, yOf(0)); ctx.stroke();

  const line = (key, color, dashed) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    points.forEach((p, idx) => {
      const x = xOf(p.i); const y = yOf(p[key]);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // expected (the house-edge line you cannot beat) — dashed red; actual — solid blue
  line('expected', '#ff5a4d', true);
  line('actual', '#5db0ff', false);
}

// ----------------------------- roads (read-only) -----------------------------

/**
 * Render a READ-ONLY bead plate of results with the permanent non-dismissable caption.
 * No streak highlighting, no derived roads, no "next"/bet affordance.
 */
export function renderRoads(container, rounds) {
  container.innerHTML = '';
  const caption = document.createElement('p');
  caption.className = 'roads-caption';
  caption.textContent = ROADS_CAPTION;
  container.append(caption);

  const cells = buildRoadCells(rounds);
  if (cells.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No results recorded for this session.';
    container.append(empty);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'roads-grid';
  for (const c of cells) {
    const cell = document.createElement('span');
    cell.className = `road-cell road-cell--${c.toLowerCase()}`;
    cell.textContent = c === 'DRAGON' ? 'D' : c === 'TIGER' ? 'T' : '=';
    cell.setAttribute('aria-label', c);
    grid.append(cell);
  }
  container.append(grid);
}

// ----------------------------- screen -----------------------------

function summaryCard(title, stats, drawdown) {
  const card = document.createElement('section');
  card.className = 'card';
  const h = document.createElement('h2'); h.textContent = title;
  card.append(h);
  const rows = [
    ['Hands played', String(stats.hands)],
    ['Total wagered', fmtNum(stats.totalWagered)],
    ['Actual P&L', fmtSigned(stats.actualPnl)],
    ['Expected loss (house edge)', fmtNum(Math.abs(stats.expectedPnl))],
    ['Win rate (expected ~' + fmtPct(HIT_TARGET) + ')', stats.won + stats.lost > 0 ? fmtPct(stats.hitRate) : '—'],
    ['Biggest drawdown', fmtNum(drawdown)],
  ];
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'preview__row';
    const a = document.createElement('span'); a.className = 'preview__k'; a.textContent = k;
    const b = document.createElement('span'); b.className = 'preview__v'; b.textContent = v;
    row.append(a, b);
    card.append(row);
  }
  return card;
}

function honestNote(stats) {
  const p = document.createElement('p');
  p.className = 'muted dash-honest';
  if (stats.hands === 0) {
    p.textContent = 'No play yet. Remember: every bet here is negative-EV; the best result is not playing.';
  } else if (stats.actualPnl > stats.expectedPnl) {
    p.textContent = 'You are currently above the house-edge line. That is variance (luck), not a system — over time actual P&L converges DOWN to the dashed expected line. You cannot stay above it.';
  } else {
    p.textContent = 'Your actual P&L is tracking at or below the house-edge line — exactly what the math predicts. No bet here is +EV.';
  }
  return p;
}

async function orderedLifetimeRounds() {
  const sessions = (await db.listSessions(1000)).slice().sort((a, b) => a.startTs - b.startTs);
  let all = [];
  for (const s of sessions) all = all.concat(await db.getRounds(s.id));
  return all;
}

export async function renderDashboard(mount) {
  if (!mount) return;
  mount.innerHTML = '';

  const h1 = document.createElement('h1');
  h1.textContent = 'Stats & history';
  mount.append(h1);

  const backBtn = document.createElement('button');
  backBtn.type = 'button'; backBtn.className = 'btn'; backBtn.textContent = '← Home';
  backBtn.addEventListener('click', () => state.navigate('home'));
  mount.append(backBtn);

  const body = document.createElement('div');
  body.id = 'dash-body';
  mount.append(body);

  const loading = document.createElement('p');
  loading.className = 'muted'; loading.textContent = 'Loading…';
  body.append(loading);

  let lifetime, lifetimeRounds, sessions;
  try {
    [lifetime, lifetimeRounds, sessions] = await Promise.all([
      db.getLifetimeStats(),
      orderedLifetimeRounds(),
      db.listSessions(100),
    ]);
  } catch (err) {
    body.innerHTML = '';
    const e = document.createElement('p'); e.className = 'field__error';
    e.textContent = `Could not load stats: ${err && err.message ? err.message : err}`;
    body.append(e);
    return;
  }

  body.innerHTML = '';
  body.append(summaryCard('Lifetime', lifetime, computeDrawdown(lifetimeRounds)));

  // Lifetime chart
  const chartCard = document.createElement('section');
  chartCard.className = 'card';
  const chartTitle = document.createElement('h2');
  chartTitle.textContent = 'Actual P&L vs the house-edge line';
  const canvas = document.createElement('canvas');
  canvas.className = 'pnl-chart';
  canvas.width = Math.min(520, Math.max(280, (mount.clientWidth || 360) - 32));
  canvas.height = 180;
  const legend = document.createElement('p');
  legend.className = 'muted chart-legend';
  legend.innerHTML = '';
  legend.append(document.createTextNode('Solid = your actual P&L · Dashed red = expected (-3.73% of everything wagered).'));
  chartCard.append(chartTitle, canvas, legend, honestNote(lifetime));
  body.append(chartCard);
  drawPnlChart(canvas, buildPnlSeries(lifetimeRounds));

  // Session history
  const histCard = document.createElement('section');
  histCard.className = 'card';
  const histTitle = document.createElement('h2'); histTitle.textContent = 'Session history';
  histCard.append(histTitle);
  if (sessions.length === 0) {
    const none = document.createElement('p'); none.className = 'muted'; none.textContent = 'No sessions yet.';
    histCard.append(none);
  } else {
    const list = document.createElement('div');
    list.className = 'session-list';
    for (const s of sessions) {
      const net = round2(((s.currentBalance != null ? s.currentBalance : s.startBankroll) - s.startBankroll));
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'btn session-row';
      const reason = s.status === 'active' ? 'active' : (s.endReason || s.status);
      row.textContent = `${new Date(s.startTs).toLocaleString()} — ${s.tableType} · net ${fmtSigned(net)} · ${reason}`;
      row.addEventListener('click', () => renderSessionDetail(detail, s));
      list.append(row);
    }
    histCard.append(list);
  }
  body.append(histCard);

  const detail = document.createElement('section');
  detail.id = 'session-detail';
  body.append(detail);

  // Data controls
  const controls = document.createElement('section');
  controls.className = 'card';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button'; exportBtn.className = 'btn btn--block'; exportBtn.textContent = 'Export data (JSON)';
  exportBtn.addEventListener('click', exportData);
  controls.append(exportBtn);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button'; clearBtn.className = 'btn btn--block'; clearBtn.dataset.action = 'clear';
  clearBtn.textContent = 'Clear all data';
  const confirmWrap = document.createElement('div');
  confirmWrap.className = 'confirm-wrap'; confirmWrap.hidden = true;
  const confirmMsg = document.createElement('p');
  confirmMsg.className = 'form-msg__warn';
  confirmMsg.textContent = 'This permanently deletes ALL sessions and rounds on this device. This cannot be undone.';
  const yesBtn = document.createElement('button');
  yesBtn.type = 'button'; yesBtn.className = 'btn'; yesBtn.dataset.action = 'clear-confirm'; yesBtn.textContent = 'Yes, delete everything';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button'; cancelBtn.className = 'btn'; cancelBtn.textContent = 'Cancel';
  confirmWrap.append(confirmMsg, yesBtn, cancelBtn);
  clearBtn.addEventListener('click', () => { confirmWrap.hidden = false; clearBtn.disabled = true; });
  cancelBtn.addEventListener('click', () => { confirmWrap.hidden = true; clearBtn.disabled = false; });
  yesBtn.addEventListener('click', async () => {
    yesBtn.disabled = true;
    try { await db.clearAllData(); renderDashboard(mount); }
    catch (err) { confirmMsg.textContent = `Clear failed: ${err && err.message ? err.message : err}`; yesBtn.disabled = false; }
  });
  controls.append(clearBtn, confirmWrap);
  body.append(controls);
}

async function renderSessionDetail(container, session) {
  container.innerHTML = '';
  const rounds = await db.getRounds(session.id);
  const stats = await db.getSessionStats(session.id);

  const card = document.createElement('section');
  card.className = 'card';
  const h = document.createElement('h2');
  h.textContent = `Session detail — ${new Date(session.startTs).toLocaleString()}`;
  card.append(h, summaryCardInner(stats, computeDrawdown(rounds)));

  const canvas = document.createElement('canvas');
  canvas.className = 'pnl-chart';
  canvas.width = 320; canvas.height = 160;
  card.append(canvas);

  const roads = document.createElement('div');
  roads.className = 'roads';
  card.append(roads);
  container.append(card);

  drawPnlChart(canvas, buildPnlSeries(rounds));
  renderRoads(roads, rounds);
}

function summaryCardInner(stats, drawdown) {
  const frag = document.createElement('div');
  const rows = [
    ['Hands', String(stats.hands)],
    ['Total wagered', fmtNum(stats.totalWagered)],
    ['Actual P&L', fmtSigned(stats.actualPnl)],
    ['Expected loss', fmtNum(Math.abs(stats.expectedPnl))],
    ['Win rate', stats.won + stats.lost > 0 ? fmtPct(stats.hitRate) : '—'],
    ['Biggest drawdown', fmtNum(drawdown)],
  ];
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'preview__row';
    const a = document.createElement('span'); a.className = 'preview__k'; a.textContent = k;
    const b = document.createElement('span'); b.className = 'preview__v'; b.textContent = v;
    row.append(a, b);
    frag.append(row);
  }
  return frag;
}

async function exportData() {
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
}
