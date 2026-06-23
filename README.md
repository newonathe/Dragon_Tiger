# Dragon Tiger Companion

An **offline-first PWA** that runs *alongside* a Dragon Tiger table. It is a calculator,
journal, and guardrail. It has one honest purpose: help you **lose slower and stop on
time**.

> **It cannot help you win.** This game can't be beaten. No bet is +EV. The optimal
> stake is 0%. Anything that claims to predict the next round — yours or anyone's — is
> lying to you. This app never predicts, never signals, never recommends a side bet as a
> play, and never sends your data anywhere.

The app is **feature-complete** (Prompts 1–7): offline app shell + service worker,
on-device IndexedDB storage, the math/decision engine, the New Session screen, the live
one-tap round loop, the harm-reduction guardrails (stop-loss / win-goal / time limit +
tilt detection + cool-off + lock), the stats & history dashboard (with a read-only Roads
view), a **How to use** page, and a dependency-free test harness. From the home screen:
**New Session**, **Stats & history**, and **How to use**. The "Why this app can't help
you win" panel is always reachable from the red banner.

## Zero third-party runtime dependencies — by design

There is **nothing to `npm install`**. The app is vanilla HTML + CSS + JavaScript (ES
modules). No frameworks, no bundler, no CDN, no remote fonts. The only Python file
(`tools/make_icons.py`) is an *authoring* tool that emits the static PNG icons; it is
never shipped or loaded at runtime and uses only the Python standard library. So there
are **no runtime packages to audit, update, or fabricate.**

## Privacy: no data ever leaves your device

- **No network calls at runtime.** No `fetch`, `XMLHttpRequest`, `WebSocket`,
  `EventSource`, or `sendBeacon` anywhere in the app code.
- **Enforced by the browser, not just by us:** the page sets a Content-Security-Policy
  with `connect-src 'none'`, which blocks *every* scripted network connection to *any*
  origin. User data has no egress path. We also set `form-action 'self'` and
  `base-uri 'self'` because `connect-src` alone does not block form-based exfiltration.
- **The service worker only ever touches same-origin app-shell files.** It never fetches
  or caches a cross-origin URL.
- Data persists locally (IndexedDB, from Prompt 2). You will be able to export it as JSON
  or wipe it entirely.

## How to run

Service workers and ES modules require a **secure context**. They do **not** work when you
double-click `index.html` (the `file://` protocol): the service worker won't register and
module imports may be blocked by CORS. Serve the folder over `http://localhost` instead:

```sh
# from this folder — any static server works; Python needs no extra packages
python -m http.server 8000
# then open http://localhost:8000/
```

Other options: `npx serve` (downloads a dev-only tool), the VS Code "Live Server"
extension, or any static host (GitHub Pages, Netlify, etc.). For production hosting, also
send the same CSP as an **HTTP response header** — a `<meta>` CSP is parsed late and is
strictly weaker than a header.

### Install as an app (PWA)

Open the localhost URL in Chrome/Edge and use the install icon in the address bar (or
"Add to Home Screen" on mobile). After the first successful load, the service worker
caches the shell and the app works fully offline.

### First-load-offline caveat (honest)

"Works offline" means **after the first successful online (or localhost) load**. A hosted
PWA physically cannot serve from cache before its service worker has installed, which
needs one network-available load. From then on, every reload and interaction works with
the network fully disabled.

## Run the tests

With the static server running, open:

```
http://localhost:8000/tests/test.html
```

It prints pass/fail for the scaffold checks (Reality banner present, CSP correct, no
cross-origin egress, manifest installable, real PNG icons). The test page intentionally
uses `connect-src 'self'` (not `'none'`) so it can read the app's own source to assert
these — it is a dev tool and not part of the shipped shell. New test files are registered
in `tests/run-tests.js`.

### Manual checks

- **Offline:** load the app once over localhost, open DevTools → Network → check
  "Offline", reload. The app should fully load and be interactive.
- **Installable:** DevTools → Application → Manifest shows no errors; Lighthouse PWA audit
  reports the installability criteria met (manifest + service worker + icons).

## Project structure

```
index.html            App shell; CSP meta; static Reality banner; registers SW via app.js
styles.css            High-contrast, mobile-first, >=48px tap targets
app.js                Entry module; SW registration; no-network assertion; renders home
service-worker.js     Versioned cache-first shell cache; same-origin-only; offline nav
manifest.webmanifest  name/icons/standalone for installability
lib/db.js             IndexedDB wrapper (sessions/rounds/settings; atomic running balance)
lib/engine.js         math + decision engine (single source of truth for the game math)
lib/guardrails.js     pure harm-reduction detection (limits + tilt signals)
lib/state.js          Minimal pub/sub state (expanded in Prompt 4)
ui/banner.js          Reality banner "Why" panel wiring (banner itself is in HTML)
ui/home.js            Placeholder home screen
ui/setup.js           New Session screen (validation + honest cost preview)
ui/live.js            live round loop + guardrails (limits/tilt/cool-off/lock)
ui/dashboard.js       stats & history, P&L-vs-expected chart, read-only Roads, export/clear
ui/help.js            How to use page
tests/                Dependency-free test harness + Prompt-1 shell tests
icons/                Generated PNG + SVG app icons
tools/make_icons.py   Authoring-time icon generator (stdlib only; not shipped)
```

## What it will never do

Predict outcomes · count cards · read "roads"/streaks as signals · recommend Tie/side
bets as a play · automate or read a casino client · make a network request · transmit your
data. See `DESIGN_CONTRACT.md` — it is binding.
