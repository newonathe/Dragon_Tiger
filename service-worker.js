// service-worker.js — offline cache for the Dragon Tiger Companion app shell.
//
// ===================== NO CROSS-ORIGIN NETWORK. EVER. =====================
// This service worker ONLY caches and serves SAME-ORIGIN app-shell assets.
// It NEVER fetches, caches, or responds to a cross-origin URL. There is no
// analytics, telemetry, remote font, or CDN request of any kind. Every fetch
// the browser routes here is checked: if it is not same-origin, this worker
// does not touch it (see the origin guard in the fetch handler). Combined with
// the page's connect-src 'none' CSP, user data has no network egress path.
// ==========================================================================

// Bump CACHE_VERSION whenever any shell asset changes, or users keep stale code
// forever (cache-first never re-checks the network for precached files). The
// activate handler deletes every cache whose name is not the current one.
const CACHE_VERSION = 'dtc-v2';
const CACHE_NAME = `${CACHE_VERSION}`;

// The COMPLETE app shell. Every asset the app needs offline MUST be listed here.
// If you add a JS module, icon, or stylesheet, add it here too or it will be
// missing offline. All paths are relative to this script's location (scope root),
// so the app works whether hosted at "/" or in a subdirectory.
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './lib/db.js',
  './lib/engine.js',
  './lib/state.js',
  './lib/guardrails.js',
  './ui/banner.js',
  './ui/home.js',
  './ui/setup.js',
  './ui/live.js',
  './ui/dashboard.js',
  './ui/help.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon-180.png',
];

// Precache the shell on install. (This runs in the SW context, which is NOT bound
// by the page's <meta> connect-src 'none' — same-origin precaching works fine.)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// On activate, delete any old version caches and take control of open pages.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// Cache-first for same-origin GETs. Cross-origin and non-GET requests are ignored
// entirely (we never respondWith for them, so the browser handles them normally —
// and the page CSP blocks cross-origin connections anyway).
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Only ever handle GET. Never intercept POST/PUT/etc.
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // HARD GUARD: refuse anything not on our own origin. We never fetch or cache
  // a cross-origin URL. If somehow a cross-origin request reaches us, we bail out.
  if (url.origin !== self.location.origin) return;

  // Navigation requests: cache-first for precached routes, else go to the NETWORK,
  // and ONLY fall back to the cached app shell when the network is unavailable
  // (offline). This keeps deep links / reloads working offline without hijacking
  // genuinely separate same-origin pages (e.g. /tests/test.html) while online.
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match(req).then((hit) =>
        hit || fetch(req).catch(() => caches.match('./index.html'))
      )
    );
    return;
  }

  event.respondWith(cacheFirst(req));
});

// Cache-first with a same-origin-only network fallback. Successful same-origin
// "basic" responses are added to the cache; opaque (cross-origin) responses are
// NEVER cached. Offline failures resolve to a clear 503, never a network leak.
async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;

  try {
    const res = await fetch(req); // same-origin only (guarded above)
    // Cache only successful, same-origin, non-opaque responses.
    if (res && res.ok && res.type === 'basic') {
      const copy = res.clone();
      const cache = await caches.open(CACHE_NAME);
      cache.put(req, copy);
    }
    return res;
  } catch (_err) {
    return new Response('Offline and not in cache.', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}
