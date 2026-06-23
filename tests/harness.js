// tests/harness.js — minimal dependency-free test registry + runner.
// Test files import { test } and register cases at import time; run-tests.js calls
// runAll() and renders results. Supports sync and async test bodies.

const _tests = [];

/** Register a test. fn may be sync or return a promise. */
export function test(name, fn) {
  _tests.push({ name, fn });
}

/** Run all registered tests in order. Returns {passed, failed, results}. */
export async function runAll() {
  const results = [];
  let passed = 0;
  let failed = 0;
  for (const t of _tests) {
    try {
      await t.fn();
      results.push({ name: t.name, ok: true });
      passed++;
    } catch (err) {
      results.push({ name: t.name, ok: false, error: err && err.message ? err.message : String(err) });
      failed++;
    }
  }
  return { passed, failed, total: _tests.length, results };
}
