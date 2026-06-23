// tests/run-tests.js — imports every test module, runs them, renders pass/fail.
//
// Browsers cannot glob "/tests/*.test.js" (no directory listing), so each test file
// must be imported explicitly here. ADD NEW TEST FILES TO THIS LIST as later prompts
// add them (e.g. ./db.test.js in Prompt 2, ./engine.test.js in Prompt 3).
import './shell.test.js';
import './db.test.js';         // Prompt 2
import './engine.test.js';     // Prompt 3
import './setup.test.js';      // Prompt 4
import './live.test.js';       // Prompt 5
import './guardrails.test.js'; // Prompt 6
import './dashboard.test.js';  // Prompt 7

import { runAll } from './harness.js';

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) node.append(c);
  return node;
}

async function main() {
  const root = document.getElementById('results');
  root.textContent = 'Running…';

  const { passed, failed, total, results } = await runAll();

  root.innerHTML = '';
  const summary = el('div', {
    className: 'summary ' + (failed === 0 ? 'ok' : 'fail'),
  }, `${passed}/${total} passed` + (failed ? `, ${failed} FAILED` : ''));
  root.append(summary);

  const ul = el('ul', { className: 'list' });
  for (const r of results) {
    const li = el('li', { className: r.ok ? 'pass' : 'fail' },
      el('span', { className: 'mark' }, r.ok ? '✓' : '✗'),
      ' ',
      el('span', { className: 'name' }, r.name)
    );
    if (!r.ok) li.append(el('pre', { className: 'err' }, r.error));
    ul.append(li);
  }
  root.append(ul);

  // Expose a machine-readable result for automated / headless checks.
  window.__TEST_RESULT__ = { passed, failed, total };
  document.title = `${passed}/${total} passed${failed ? ' — FAIL' : ' — OK'}`;
}

main().catch((err) => {
  const root = document.getElementById('results');
  if (root) root.textContent = 'Test runner crashed: ' + (err && err.message ? err.message : err);
});
