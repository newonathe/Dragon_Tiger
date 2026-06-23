// app.js — entry module for Dragon Tiger Companion.
//
// ============================ NO RUNTIME NETWORK CALLS ============================
// This module, and every module it imports, makes ZERO network requests. There is
// NO fetch(), XMLHttpRequest, WebSocket, EventSource, or navigator.sendBeacon
// anywhere in this app's runtime code. User data never leaves the device. This is
// enforced three ways: (1) we simply never write such code; (2) the page CSP sets
// connect-src 'none', so the browser blocks any connection attempt; (3) the service
// worker only ever touches same-origin app-shell assets (see service-worker.js).
// The single registration call below talks only to the same-origin SW script.
// =================================================================================

import { initRealityBanner } from './ui/banner.js';
import { renderHome } from './ui/home.js';
import { renderSetup } from './ui/setup.js';
import { renderLive } from './ui/live.js';
import { renderDashboard } from './ui/dashboard.js';
import { renderHelp } from './ui/help.js';
import * as db from './lib/db.js';
import * as state from './lib/state.js';

const APP_VERSION = '0.4.0';

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return { ok: false, reason: 'unsupported' };
  if (!window.isSecureContext) return { ok: false, reason: 'insecure-context' };
  try {
    const reg = await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
    return { ok: true, reg };
  } catch (err) {
    return { ok: false, reason: 'register-failed', err };
  }
}

function setOfflineStatus(text, ready) {
  const el = document.getElementById('offline-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('status--ok', !!ready);
  el.classList.toggle('status--off', !ready);
}

/**
 * Render the current screen into #main based on state. Subscribed to state changes.
 * Skips a rebuild when the render key is unchanged so the live screen's in-memory
 * tally is not wiped by an unrelated setState (e.g. setSession before navigate). The
 * live key includes the session id so re-entering live with a DIFFERENT session forces
 * a rebuild (rather than keeping a stale screen); other screens key on the name only
 * (their content is updated in place, e.g. the offline-status pill on home).
 */
let _mountedKey = null;
function renderScreen(s) {
  const mount = document.getElementById('main');
  if (!mount) return;
  const key = s.screen === 'live' ? `live:${s.session ? s.session.id : 'none'}` : s.screen;
  if (key === _mountedKey) return;
  _mountedKey = key;
  switch (s.screen) {
    case 'setup': renderSetup(mount); break;
    case 'live': renderLive(mount, s.session); break;
    case 'dashboard': renderDashboard(mount); break;
    case 'help': renderHelp(mount); break;
    case 'home':
    default: renderHome(mount, { version: APP_VERSION }); break;
  }
}

async function main() {
  // Mandatory persistent Reality banner (already in the static HTML; this wires the panel).
  initRealityBanner();

  // Drive all screen rendering off state changes, then paint the initial screen now so
  // there is no blank flash while the DB opens.
  state.subscribe(renderScreen);
  renderScreen(state.getState());

  // Open the DB, then rehydrate any in-progress session (state is volatile; the DB is
  // the source of truth). If a session is active, resume the live screen.
  try {
    await db.initDb();
    const active = await db.getActiveSession();
    if (active) {
      state.setSession(active);
      state.navigate('live');
    }
  } catch (err) {
    console.error('DB init failed:', err);
    // The shell still works offline; sessions just can't persist. Surface it on home.
    setOfflineStatus('Storage unavailable — sessions cannot be saved on this device', false);
  }

  const result = await registerServiceWorker();
  if (result.ok) {
    setOfflineStatus('Offline-ready (service worker active)', true);
  } else if (result.reason === 'insecure-context') {
    setOfflineStatus('Offline disabled: open via http://localhost, not file://', false);
  } else if (result.reason === 'unsupported') {
    setOfflineStatus('Offline unavailable: browser has no service worker support', false);
  } else {
    setOfflineStatus('Offline not yet ready (service worker failed to register)', false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  main().catch((err) => {
    console.error('App init failed:', err);
    const mount = document.getElementById('main');
    if (mount) {
      mount.innerHTML = '';
      const p = document.createElement('p');
      p.textContent = 'Something went wrong starting the app. Reload the page.';
      mount.appendChild(p);
    }
  });
});
