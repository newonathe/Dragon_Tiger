// lib/state.js — in-memory current-session + navigation state with subscribe/notify.
//
// This is VOLATILE (memory only). The durable source of truth is IndexedDB (lib/db.js):
// on startup app.js rehydrates the active session from the DB, so a reload never loses
// an in-progress session. No network, no persistence here by design.
//
// Shape: { screen: 'home'|'setup'|'live'|'dashboard'|'locked', session: <session|null> }
// Screens subscribe and re-render on change. setState merges a patch and notifies.

let _state = Object.freeze({ screen: 'home', session: null });
const _subscribers = new Set();

export function getState() {
  return _state;
}

export function setState(patch) {
  _state = Object.freeze({ ..._state, ...patch });
  for (const fn of _subscribers) {
    try { fn(_state); } catch (err) { console.error('state subscriber error:', err); }
  }
  return _state;
}

export function subscribe(fn) {
  _subscribers.add(fn);
  return () => _subscribers.delete(fn);
}

// --- convenience actions (thin wrappers over setState) ---

/** Navigate to a screen. */
export function navigate(screen) {
  return setState({ screen });
}

/** Set the current (active) session. */
export function setSession(session) {
  return setState({ session });
}

/** Clear the current session (e.g. after it ends). */
export function clearSession() {
  return setState({ session: null });
}

/** TEST-ONLY: reset to initial state between tests. */
export function resetForTests() {
  _state = Object.freeze({ screen: 'home', session: null });
}
