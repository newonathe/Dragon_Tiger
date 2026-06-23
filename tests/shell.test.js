// tests/shell.test.js — Prompt 1 scaffold tests.
// These fetch the app's own source files (same-origin) and assert the contract's
// hard requirements: Reality banner present, CSP correct, no cross-origin egress,
// manifest installable. Run via tests/test.html over http://localhost.

import { test } from './harness.js';
import { assert, assertEqual } from './assert.js';

// Verbatim Reality banner copy from DESIGN_CONTRACT.md.
const REALITY_COPY =
  "This game can't be beaten. No bet is +EV. Optimal stake = 0%. " +
  "This app helps you lose slower and stop on time — it can't help you win.";

// The five CSP directives mandated verbatim by the contract (extra hardening allowed).
const REQUIRED_CSP = {
  'default-src': ["'self'"],
  'connect-src': ["'none'"],
  'img-src': ["'self'", 'data:'],
  'style-src': ["'self'", "'unsafe-inline'"],
  'script-src': ["'self'"],
};

async function fetchText(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  return res.text();
}

function parseCsp(content) {
  const map = {};
  for (const part of content.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    map[tokens[0].toLowerCase()] = tokens.slice(1);
  }
  return map;
}

test('index.html contains the verbatim Reality banner copy', async () => {
  const html = await fetchText('../index.html');
  assert(html.includes(REALITY_COPY), 'Reality banner verbatim copy not found in index.html');
});

test('index.html has a Reality banner element that is not dismissable by markup', async () => {
  const html = await fetchText('../index.html');
  assert(/id=["']reality-banner["']/.test(html), '#reality-banner element missing');
  // It must not ship hidden; "Why" button must reference the panel.
  assert(/aria-controls=["']reality-panel["']/.test(html), 'Why button does not control the reality panel');
});

test('CSP meta is present and includes every contract-mandated directive (verbatim values)', async () => {
  const html = await fetchText('../index.html');
  const m = html.match(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i);
  assert(m, 'CSP meta tag not found');
  // The attribute value contains single quotes ('self', 'none'), so capture up to
  // the matching delimiter quote — do NOT stop at the first apostrophe.
  const contentMatch = m[0].match(/content\s*=\s*("|')([\s\S]*?)\1/i);
  assert(contentMatch, 'CSP meta has no content attribute');
  const csp = parseCsp(contentMatch[2]);
  for (const [directive, sources] of Object.entries(REQUIRED_CSP)) {
    assert(csp[directive], `CSP missing directive: ${directive}`);
    assertEqual(
      csp[directive].join(' '),
      sources.join(' '),
      `CSP directive ${directive} = "${(csp[directive] || []).join(' ')}", expected "${sources.join(' ')}"`
    );
  }
  // connect-src 'none' is the no-exfiltration linchpin — assert it explicitly.
  assertEqual(csp['connect-src'].join(' '), "'none'", "connect-src must be 'none'");
});

test('no cross-origin network egress in any shipped JS module', async () => {
  // Derive the file list from the service worker's APP_SHELL so EVERY shipped JS
  // module is scanned and the list cannot drift as later prompts add modules.
  const swSrc = await fetchText('../service-worker.js');
  const arrMatch = swSrc.match(/APP_SHELL\s*=\s*\[([\s\S]*?)\]/);
  assert(arrMatch, 'Could not locate APP_SHELL in service-worker.js');
  const shellJs = (arrMatch[1].match(/["'`]([^"'`]+)["'`]/g) || [])
    .map((s) => s.slice(1, -1))
    .filter((p) => p.endsWith('.js'))
    .map((p) => p.replace(/^\.\//, '../'));     // './ui/x.js' -> '../ui/x.js' (test runs in /tests/)
  // service-worker.js does not precache itself; scan it explicitly too.
  const files = Array.from(new Set(['../service-worker.js', ...shellJs]));
  // Sanity: the ui screen stubs must be in scope (regression guard for the gap this fixes).
  for (const must of ['../ui/setup.js', '../ui/live.js', '../ui/dashboard.js', '../app.js']) {
    assert(files.includes(must), `egress scan is missing ${must}`);
  }
  // Check for actual API USAGE (constructor / call forms), so that documentation
  // comments that merely NAME these APIs to assert their absence don't false-positive.
  // We do NOT ban bare fetch(): the service worker legitimately fetches SAME-ORIGIN
  // assets. Cross-origin egress is instead caught by the absolute-URL-literal check
  // below and, at runtime, by connect-src 'none'.
  const bannedUsage = [
    /\bnew\s+XMLHttpRequest\b/,
    /\bnew\s+WebSocket\b/,
    /\bnew\s+EventSource\b/,
    /\.sendBeacon\s*\(/,
  ];
  // Any absolute http(s)/ws(s) URL string literal would be a cross-origin target.
  const absoluteUrlLiteral = /["'`](?:https?|wss?):\/\//;
  // Zero analytics/tracking: no known analytics library identifiers anywhere.
  const analytics = [/gtag\s*\(/, /googletagmanager/i, /google-analytics/i, /\bga\s*\(/, /mixpanel/i, /segment\.(?:io|com)/i, /amplitude/i, /\bfbq\s*\(/, /_paq\b/, /posthog/i, /datadog/i];
  for (const f of files) {
    const src = await fetchText(f);
    for (const re of bannedUsage) {
      assert(!re.test(src), `${f} uses a banned network API matching ${re}`);
    }
    assert(!absoluteUrlLiteral.test(src), `${f} contains an absolute (cross-origin) URL literal`);
    for (const re of analytics) {
      assert(!re.test(src), `${f} references an analytics/tracking identifier matching ${re}`);
    }
  }
});

test('service worker refuses cross-origin and registers from app.js', async () => {
  const sw = await fetchText('../service-worker.js');
  assert(sw.includes('self.location.origin'), 'SW lacks same-origin guard');
  assert(/url\.origin\s*!==\s*self\.location\.origin/.test(sw), 'SW missing cross-origin bail-out');
  assert(sw.includes('addAll'), 'SW does not precache an app shell');
  const app = await fetchText('../app.js');
  assert(/serviceWorker/.test(app) && /\.register\(/.test(app), 'app.js does not register the service worker');
});

test('manifest is installable (standalone, name, 192 + 512 icons)', async () => {
  const text = await fetchText('../manifest.webmanifest');
  const m = JSON.parse(text);
  assertEqual(m.display, 'standalone', 'manifest display must be standalone');
  assert(typeof m.name === 'string' && m.name.length > 0, 'manifest missing name');
  assert(typeof m.start_url === 'string', 'manifest missing start_url');
  assert(Array.isArray(m.icons), 'manifest missing icons array');
  const sizes = m.icons.map((i) => i.sizes);
  assert(sizes.includes('192x192'), 'manifest missing 192x192 icon');
  assert(sizes.includes('512x512'), 'manifest missing 512x512 icon');
  assert(m.icons.some((i) => /maskable/.test(i.purpose || '')), 'manifest missing a maskable icon');
});

test('icon assets are reachable and are real PNGs', async () => {
  for (const [path, sig] of [
    ['../icons/icon-192.png', '\x89PNG'],
    ['../icons/icon-512.png', '\x89PNG'],
  ]) {
    const res = await fetch(path, { cache: 'no-store' });
    assert(res.ok, `icon ${path} not reachable (${res.status})`);
    const buf = new Uint8Array(await res.arrayBuffer());
    // PNG magic number: 89 50 4E 47
    assert(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
      `${path} is not a valid PNG`);
  }
});
