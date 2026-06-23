// tests/assert.js — tiny, dependency-free assertion helpers.
// Used by every *.test.js. No network, no libraries.

export class AssertionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AssertionError';
  }
}

/** Assert a value is truthy. */
export function assert(cond, message = 'Expected value to be truthy') {
  if (!cond) throw new AssertionError(message);
}

/** Strict equality (===). */
export function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new AssertionError(
      message || `Expected ${format(actual)} === ${format(expected)}`
    );
  }
}

/** Numeric closeness within +/- epsilon. For floating-point game math. */
export function assertClose(actual, expected, epsilon = 1e-9, message) {
  if (typeof actual !== 'number' || Number.isNaN(actual)) {
    throw new AssertionError(message || `Expected a number, got ${format(actual)}`);
  }
  if (Math.abs(actual - expected) > epsilon) {
    throw new AssertionError(
      message || `Expected ${actual} to be within ${epsilon} of ${expected} (diff ${Math.abs(actual - expected)})`
    );
  }
}

/** Assert that fn throws. Optionally match the error message against a string/RegExp. */
export function assertThrows(fn, match, message) {
  let threw = false;
  let err;
  try { fn(); } catch (e) { threw = true; err = e; }
  if (!threw) throw new AssertionError(message || 'Expected function to throw');
  if (match instanceof RegExp && !match.test(String(err && err.message))) {
    throw new AssertionError(message || `Error message ${format(err && err.message)} did not match ${match}`);
  }
  if (typeof match === 'string' && !String(err && err.message).includes(match)) {
    throw new AssertionError(message || `Error message ${format(err && err.message)} did not include ${format(match)}`);
  }
  return err;
}

/** Like assertThrows but for async functions/promises. */
export async function assertRejects(fn, match, message) {
  let threw = false;
  let err;
  try { await fn(); } catch (e) { threw = true; err = e; }
  if (!threw) throw new AssertionError(message || 'Expected promise to reject');
  if (match instanceof RegExp && !match.test(String(err && err.message))) {
    throw new AssertionError(message || `Error message ${format(err && err.message)} did not match ${match}`);
  }
  if (typeof match === 'string' && !String(err && err.message).includes(match)) {
    throw new AssertionError(message || `Error message ${format(err && err.message)} did not include ${format(match)}`);
  }
  return err;
}

function format(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
}
