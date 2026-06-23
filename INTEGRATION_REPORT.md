# Integration Report — Dragon Tiger Companion (Prompt 7)

Final feature pass (dashboard + read-only roads + how-to page) plus a whole-app
integration walk. Verified in a real browser served over `http://localhost:8137`
(via `python tools/serve.py`), Chromium engine.

## What was verified

### Full flow (new session → live → guardrails → lock → dashboard → export)
Walked in the running app, single clean run:
- **New Session** form → validate → `db.createSession` → routes to **live**.
- **Live**: optimistic one-tap recording; tap→paint measured ~2 ms (budget 150 ms); `db.appendRound` off the critical path.
- **Guardrails**: 2 losses on a 2-unit stop-loss → session **locked** (`endReason: stop_loss`), recording controls removed, only End / Export / View-stats / Reality remain.
- **Dashboard** (reached from the lock view): Lifetime summary correct (2 hands, wagered 20, **Actual −20**, **Expected −0.75** = −3.73%×20, win-rate framed as *expected ~46.27%*), P&L canvas chart present, session history list present.
- **Session detail** → read-only **Roads** bead plate with the verbatim caption and **zero** buttons/inputs/links.
- **Export** button wired to `exportAllJson` (downloads JSON); **Clear** is a two-step in-DOM hard confirm.

### Offline, end to end (the headline integration fix)
With the origin server **fully stopped** (`curl` → connection refused), a reload:
- Loaded the shell (banner + home), `serviceWorker.controller` active, cache `dtc-v2`.
- Rendered the **setup**, **live**, and **Reality** screens — all of which import `lib/guardrails.js` — and a tap updated the balance (510 after a +10 win on 500).
- **Root cause fixed:** `lib/guardrails.js` (added in Prompt 6) and the new `ui/help.js` were **missing from the service-worker `APP_SHELL`**, so the app would have broken offline after Prompt 6. Both are now precached and `CACHE_VERSION` was bumped to `dtc-v2` so existing installs re-cache.

### No prediction · no network · no data egress
- **No prediction:** `engine.recommendBet` returns a constant `DRAGON_OR_TIGER` regardless of any input and never claims a side is "more likely" (unit-tested). The Roads view is raw history only — no derived big-eye/small/cockroach roads, no streak highlighting, no "next"/bet affordance (unit-tested: caption present, 0 interactive elements).
- **No network:** automated scan (derived from `APP_SHELL`) of every shipped JS module finds no `XMLHttpRequest`/`WebSocket`/`EventSource`/`sendBeacon`, no absolute cross-origin URL literal, and **no analytics/tracking identifiers** (gtag/GA/mixpanel/segment/amplitude/fbq/posthog/datadog…). The page CSP sets `connect-src 'none'` as a browser-enforced backstop; the SW refuses any cross-origin request.
- **No data egress:** all storage is IndexedDB on-device; the only outbound action is the user-initiated Export (a local file download). All dynamic DOM uses `textContent`/`createElement` — no `innerHTML` with dynamic data (no XSS sink).

### Tests
**72/72 passing** at `/tests/test.html`:
| Suite | Tests | Covers |
|---|---|---|
| shell | 7 | banner copy, CSP, no-egress + no-analytics scan, SW guard, installable manifest, real PNG icons |
| db | 9 | stores/indexes, session lifecycle, atomic running balance under 50 concurrent appends, export/clear |
| engine | 15 | every function + every branch (see below) |
| setup | 13 | validation, preview matches engine, persistence/routing, live >2% warning |
| live | 6 | optimistic tap, persistence, no-lost-update, bet-side toggle, <150 ms sync budget |
| guardrails | 14 | limit locks, escalation/cadence/nudge detectors, 3-flag auto-lock, cool-off, Reality summary |
| dashboard | 8 | P&L series, drawdown, road cells, roads caption/no-affordance, summary, clear-confirm, export validity |

**`engine.js` coverage — every function + the targeted branches:**
- All 9 functions exercised: `recommendBet`, `houseEdgeFor`, `perRoundExpectedLoss`, `expectedLossPerHour`, `kellyFraction`, `suggestUnit`, `riskOfRuin`, `settleRound`, `warnIfBadBet`.
- **`settleRound` every branch:** Dragon/Tiger win, lose, tie (half-loss); Tie-bet win (11:1 and 8:1), Tie-bet lose; `NONE`; Lightning fee on win/lose/tie/none (`+80 / −120 / −70 / 0`); input-validation throws.
- **`houseEdgeFor` every branch:** MAIN (= DT_EDGE on every table), TIE-by-payout (11 → 0.1036, 8 → 0.3277), SUITED_TIE, SIDE, and the unknown-betType / unknown-tableType throws.

## What I found (and fixed)
1. **Offline break (HIGH):** `guardrails.js` not precached — fixed (added to `APP_SHELL`, bumped cache to `dtc-v2`), then verified offline.
2. **No dashboard navigation:** added "Stats & history" + "How to use" buttons on Home and a "View stats & history" button on the lock view.
3. **Stale router case:** replaced `renderDashboardPlaceholder` with the real `renderDashboard`; added a `help` route.
4. **Dashboard P&L precision:** `buildPnlSeries` no longer rounds the series (rounding is a display-only concern), so the expected line is exactly `−3.73% × wagered`.

## Honest framing choices (anti-"system working")
- Hit rate is labeled the **expected** win rate (~46.27%), not a target to beat.
- The chart's dashed red line is the house edge; an honest note states actual P&L **converges down** to it and being above it is variance, not skill.
- A `win_goal` lock reads as discipline, not an edge; the lifetime aggregate (which trends to the loss) is the prominent number.

## Remaining gaps / limitations (honest)
- **Roads residual risk:** any results grid can tempt pattern-hunting. Mitigated (read-only, permanent caption, no derived roads, no affordances) but not eliminated; it is opt-in (only in a session's detail view).
- **Cumulative-P&L chart ordering for same-millisecond rounds (cosmetic):** rounds recorded within the same `Date.now()` ms are returned by the `by_session_ts` index in primary-key (uuid) order, not insertion order, so the chart line's sub-order within such a cluster can wobble. Totals, endpoints, and the convergence message are unaffected. A precise fix needs a stored monotonic sequence (a Prompt-2 schema change deliberately avoided); left as cosmetic.
- **In-memory tilt-flag count resets on reload** (documented bypass); hard limits persist in the DB.
- **`startSession` single-active guard is TOCTOU** (UI disables the button, so not reachable in practice).
- **Cadence detection measures *recording* speed, not *play* speed** — advisory by design; the hard limits are the reliable backstop.
- **Time-limit periodic check** depends on the live screen being mounted; an idle user with the app backgrounded is caught on the next round or when the tab is foregrounded.
- The app **cannot enforce against a determined user** (can ignore modals, set huge limits, or stop recording). This is stated plainly in-app — by design, since a false sense of control is itself harmful.
