# Dragon Tiger Companion — Claude Code Build Prompt Sequence (MVP)

A right-sized adaptation of the VibeCoding Phase-5 prompt framework for a **deliberately simple app**: an offline-first PWA, no backend, no accounts, no network, no casino integration. Execute the prompts **in order** in Claude Code. Each is self-contained, tells Claude Code to find problems before coding, and carries its own test specification.

---

## 0. Scope decision (why this isn't 15 enterprise groups)

The research established the MVP is a self-contained, on-device tool. That removes most enterprise prompt groups entirely:

| Phase-5 enterprise group | Applies here? | Why |
|---|---|---|
| 1. Repo & tooling | **Yes (trimmed)** | Static PWA scaffold; **zero runtime dependencies** |
| 2. Database migrations | No | No server DB; on-device IndexedDB with versioned stores instead |
| 3. Backend infra / middleware | No | No server |
| 4. Auth & authorization | No | No accounts; nothing to protect server-side |
| 5–6. Business logic / state machines | **Folded in** | Becomes the math + decision engine (Prompt 3) |
| 7. Feature APIs | **Yes, as client modules** | Prompts 4–7 |
| 8. Admin interface | No | No admin |
| 9. User UI | **Yes** | Prompts 4–7 |
| 10. E2E tests | **Yes (trimmed)** | Per-prompt test specs + a final integration pass |
| 11. Performance | **Folded in** | One hard target: <150 ms critical-path tap |
| 12–13. Security hardening / testing (server, OWASP injection/IDOR/ZAP) | Mostly N/A | No server, no network, no user input crossing a trust boundary. The only real security posture is **no data exfiltration** (Prompt 1) |
| 14. Coverage completion | **Yes** | Math module must be exhaustively unit-tested |
| 15. Production deploy (DB, TLS, secrets) | **Trimmed** | Deploy = host static files or open locally; no secrets, no DB |

Net: **7 sequential prompts + a final integration/quality pass.**

---

## 1. The Design Contract (paste this as `DESIGN_CONTRACT.md` first)

> Every prompt references this file. It is the equivalent of CLAUDE.md and is binding.

```markdown
# DESIGN_CONTRACT.md — Dragon Tiger Companion

## What this app IS
A personal, on-device bankroll-discipline and optimal-bet-selection tool that runs
ALONGSIDE any Dragon Tiger table at any casino. It helps the user lose the least and
stop on time. It is a calculator + journal + guardrail. Nothing more.

## What this app MUST NEVER DO (hard prohibitions — reject any task that asks for these)
- NEVER predict, forecast, or hint at the next outcome (Dragon/Tiger/Tie).
- NEVER implement card counting "edges", pattern/road "signals", streak/trend
  "predictions", ML on histories, RNG/seed analysis, or anything implying the game
  can be beaten. These are mathematically worthless and would mislead the user.
- If results history ("roads") is displayed, it is READ-ONLY history with a permanent,
  non-dismissable label: "History only. This has ZERO power to predict the next round."
- NEVER recommend Tie, Suited Tie, or any side bet as a play (only ever to warn).
- NEVER automate, scrape, script-inject, or integrate with any casino client. No
  placing bets, no reading the casino's DOM, no screen automation.
- NEVER make a network request at runtime. No fetch/XHR/WebSocket to any origin.
  No analytics, no telemetry, no remote fonts, no CDNs at runtime. Fully offline.
- NEVER transmit user data anywhere. All data stays on-device. User can export/delete.

## What this app MUST ALWAYS DO
- ALWAYS recommend the lowest-house-edge bet: Dragon OR Tiger (3.73%). Flat staking only.
- ALWAYS keep a persistent, always-reachable "Reality" panel stating: the game cannot
  be beaten; no bet has positive expected value; the optimal Kelly stake is 0%; this app
  reduces how fast you lose and enforces your limits — it cannot make you win.
- ALWAYS enforce the user's session limits: stop-loss, win-goal, time/round limit.
- ALWAYS run tilt / loss-chasing detection and intervene (warn -> cool-off -> lockout).
- ALWAYS show honest stats: actual cumulative P&L vs the -3.73% expected line.

## Tech constraints
- Pure client-side PWA. Vanilla HTML + CSS + JavaScript (ES modules). NO frameworks,
  NO build step required, ZERO third-party runtime dependencies. (This is intentional:
  nothing to install means nothing to hallucinate and full offline portability.)
- Persistence: native IndexedDB (hand-written thin wrapper) for sessions/rounds;
  localStorage only for tiny settings flags. No external DB library.
- Offline-first: a service worker caches the full app shell. App must work with the
  network fully disabled, including first interaction after install.
- Testing: a tiny dependency-free in-browser test harness (assert + a test runner page).
  The math module must be unit-tested exhaustively with exact expected numbers.
- Accessibility/UX: large tap targets (>=48px), one-tap critical path, high contrast,
  works one-handed on a phone. Visuals can be plain but must be intuitive and must
  surface everything the user needs to know.

## The exact game math (8 decks) — single source of truth
Dragon/Tiger main bet: P(win)=0.462651, P(tie)=0.074699, P(lose)=0.462651.
  On a tie, the main bet loses HALF. House edge = 0.037349 (3.73%).
Tie bet probability = 6448/86320 = 0.074699. House edge by payout:
  8:1 -> 0.3277 | 9:1 -> 0.2530 | 10:1 -> 0.1783 | 11:1 -> 0.1036 | 12:1 -> 0.0289.
Suited Tie: P=0.016867, pays 50:1 -> house edge 0.1398.
Big/Small and Suit (a 7 auto-loses): house edge 0.0769 each.
Table types to support: STANDARD_11_1 (Evolution), SA_8_1 (8:1 Tie),
  LIGHTNING (Evolution Lightning: a fixed 20% fee per bet funds 2x-8x multipliers;
  treat the 20% fee as an added per-round cost in all EV/loss math).
Round pace: ~25s per round, ~15s betting window => ~240 rounds/hour default.
Expected loss per hour = houseEdge * avgStake * roundsPerHour.
Risk of ruin (even-money approximation, label it as an approximation because ties make
  the main bet not strictly even-money): RoR = ((1-e)/(1+e))^(bankroll/unit), e=0.037349.
Kelly fraction f* = (b*p - q)/b with even money b=1. For this game f* <= 0 => optimal
  stake is 0%. The engine returns 0% and explains why.

## Default user-facing copy (use verbatim where noted)
Reality banner: "This game can't be beaten. No bet is +EV. Optimal stake = 0%.
  This app helps you lose slower and stop on time — it can't help you win."
```

---

## PROMPT 1 — Project scaffold + offline PWA shell + no-exfiltration guarantee

```
Read DESIGN_CONTRACT.md fully before doing anything; it is binding.

ANTI-SYCOPHANCY: Before writing any code, list every architectural, correctness, offline,
or privacy issue you see with the plan below. Report problems first. Do not just agree.

TASK: Scaffold an offline-first PWA called "Dragon Tiger Companion" with ZERO third-party
runtime dependencies (vanilla HTML/CSS/JS ES modules). This app has no third-party runtime
packages by design — confirm you are installing none, so there is nothing to audit or fabricate.

Create this structure:
  /index.html            -- app shell, mounts the UI, links manifest + registers SW
  /styles.css            -- base styles; large tap targets (>=48px); high contrast; mobile-first
  /app.js                -- entry module; imports the modules built in later prompts (stub imports OK now)
  /lib/db.js             -- (stub now) IndexedDB wrapper - Prompt 2
  /lib/engine.js         -- (stub now) math + decision engine - Prompt 3
  /lib/state.js          -- (stub now) in-memory session state - Prompt 4
  /ui/                   -- (stubs now) screens built in Prompts 4-7
  /manifest.webmanifest  -- name, icons (use simple inline SVG-based PNG placeholders), display:standalone
  /service-worker.js     -- cache the full app shell; cache-first for app assets; OFFLINE must fully work
  /tests/test.html       -- a dependency-free test runner page (loads /tests/*.test.js, prints pass/fail)
  /tests/assert.js       -- tiny assert helpers (assertEqual, assertClose(actual,expected,epsilon), assertThrows)
  /README.md             -- what it is, the honest disclaimer, how to run (just open index.html or host static)

HARD REQUIREMENTS:
- Persistent "Reality" banner component rendered on every screen, using the verbatim banner
  copy from DESIGN_CONTRACT.md, with a button opening a fuller "Why this app can't help you win"
  panel. It must NOT be dismissable permanently.
- NO runtime network calls anywhere. Add a code comment in service-worker.js and app.js asserting
  this. The service worker must NEVER cache or fetch a cross-origin URL.
- App must load and be interactive with the network disabled after first load.
- Include a Content-Security-Policy <meta> that forbids external connections:
  default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline';
  script-src 'self'. (Document why connect-src 'none' enforces the no-exfiltration rule.)

TEST SPECIFICATION (add to /tests as feasible, and state manual checks):
- App shell renders with the Reality banner present.
- Service worker registers; after registration, reloading with DevTools "Offline" still loads the app.
- Grep check: no occurrence of fetch(/XMLHttpRequest/WebSocket/ pointing at any non-'self' origin.
- CSP meta present and matches the rule above.
- Lighthouse PWA "installable" criteria met (manifest + SW + icons).

Deliver the files, then report: (a) problems you found, (b) anything you stubbed, (c) how you
verified offline works.
```

---

## PROMPT 2 — On-device data layer (native IndexedDB) + data model

```
Read DESIGN_CONTRACT.md. Prior prompt built the PWA shell and stub /lib/db.js.

ANTI-SYCOPHANCY: First identify data-model, concurrency, versioning, and data-loss risks in
the plan below. Report them before coding.

TASK: Implement /lib/db.js as a thin, dependency-free Promise wrapper over native IndexedDB.
Database "dtc", version 1, with object stores:

  sessions: keyPath "id" (string, uuid via crypto.randomUUID)
    fields: startTs, endTs|null, startBankroll, unit, stopLossUnits, winGoalUnits,
            timeLimitMin|null, tableType ("STANDARD_11_1"|"SA_8_1"|"LIGHTNING"), status
            ("active"|"ended"|"locked"), endReason|null
    index: by_startTs
  rounds: keyPath "id" (uuid)
    fields: sessionId, ts, recommendedSide ("DRAGON"|"TIGER"), betSide
            ("DRAGON"|"TIGER"|"TIE"|"NONE"), stake, result ("DRAGON"|"TIGER"|"TIE"),
            pnl, runningBalance
    indexes: by_session, by_session_ts
  settings: keyPath "key" (single-row config: defaultUnitPct, tiltThresholds, lastTableType)

Expose async functions ONLY (no leaking IDB objects):
  initDb(), createSession(obj), getActiveSession(), endSession(id, reason),
  lockSession(id, reason), appendRound(obj), getRounds(sessionId),
  getSessionStats(sessionId) -> {hands, actualPnl, expectedPnl, hitRate, tied, won, lost},
  listSessions(limit), exportAllJson(), clearAllData().

REQUIREMENTS:
- Include an onupgradeneeded path that creates all stores/indexes; write it so future versions
  can add migrations. Document the upgrade strategy in comments.
- All writes that must stay consistent (append round + update running balance) happen in a single
  readwrite transaction.
- exportAllJson returns the full DB as a JSON blob the UI can download. clearAllData wipes everything
  after an explicit confirm (the confirm UI is later; the function just does the wipe).
- No external libraries.

TEST SPECIFICATION (/tests/db.test.js, runnable in test.html):
- initDb creates all three stores and indexes.
- createSession then getActiveSession returns it; endSession sets status/endReason and getActiveSession
  returns null.
- appendRound x N then getRounds returns N in ts order; getSessionStats sums pnl correctly and computes
  hitRate = won/(won+lost) ignoring ties.
- exportAllJson round-trips (parse -> same counts). clearAllData empties all stores.
- Concurrent appendRound calls do not corrupt runningBalance (simulate 50 rapid appends).

Deliver db.js + tests. Report problems found and how concurrency is guaranteed.
```

---

## PROMPT 3 — Math + decision engine (the mathematical heart — test exhaustively)

```
Read DESIGN_CONTRACT.md. This is the most important module. USE EXTENDED THINKING: correctness here
is the whole point of the app, and a wrong number would actively mislead a user about money.

ANTI-SYCOPHANCY: Before coding, scrutinise the math in DESIGN_CONTRACT.md and the plan below for ANY
numerical error, rounding issue, or edge case. Report all issues first.

TASK: Implement /lib/engine.js as PURE, side-effect-free functions. It encodes the single-source-of-truth
math from DESIGN_CONTRACT.md and the honest decision logic. It must contain NO prediction logic of any
kind (reject any temptation to "suggest" Dragon vs Tiger based on history — they are identical at 3.73%).

Constants (use exactly):
  P_WIN=0.462651, P_TIE=0.074699, P_LOSE=0.462651
  DT_EDGE=0.037349
  TIE_EDGE = {8:0.3277, 9:0.2530, 10:0.1783, 11:0.1036, 12:0.0289}
  SUITED_TIE_EDGE=0.1398, SIDE_EDGE=0.0769
  LIGHTNING_FEE=0.20, DEFAULT_ROUNDS_PER_HOUR=240

Functions:
  recommendBet(tableType) -> always { side: "DRAGON_OR_TIGER", note: "<lowest-edge explanation>" }.
     (Dragon and Tiger are mathematically identical; the app tells the user to pick either and stay
      consistent for their own tracking. It never claims one is more likely.)
  houseEdgeFor(betType, tableType) -> returns the correct edge; Tie depends on tableType payout
     (STANDARD_11_1 -> 11, SA_8_1 -> 8); LIGHTNING adds the 20% fee effect to per-round cost.
  perRoundExpectedLoss(stake, tableType) -> houseEdge(main) * stake, plus Lightning fee handling.
  expectedLossPerHour(stake, tableType, roundsPerHour=DEFAULT) -> edge*stake*roundsPerHour.
  kellyFraction() -> computes f*=(b*p - q)/b with b=1, p=P_WIN, q=P_LOSE+P_TIE effective; returns a
     number that is <= 0, and a clamped recommendedStakePct = 0. Include an explanation string:
     "Optimal Kelly stake is 0% because every bet here is negative-EV."
  suggestUnit(bankroll, pct) -> bankroll*pct, with pct constrained to [0.01, 0.02]; default 0.02.
  riskOfRuin(bankroll, unit) -> ((1-DT_EDGE)/(1+DT_EDGE))^(bankroll/unit); clearly documented as an
     approximation (ties make the main bet not strictly even money). Clamp inputs sanely.
  settleRound(betSide, result, stake, tableType) -> pnl for one round, applying:
     win -> +stake (minus Lightning fee if LIGHTNING); lose -> -stake; tie when betSide is DRAGON/TIGER
     -> -stake/2; bet on TIE and result TIE -> +stake*payout; etc. Return exact pnl.
  warnIfBadBet(betSide, tableType) -> returns a warning string for TIE/SUITED_TIE/side bets quoting the
     edge, else null.

TEST SPECIFICATION (/tests/engine.test.js — exhaustive, exact values, use assertClose epsilon 1e-4):
- houseEdgeFor("TIE","STANDARD_11_1") == 0.1036; ("TIE","SA_8_1") == 0.3277; main == 0.037349.
- expectedLossPerHour(100,"STANDARD_11_1",240) closeTo 0.037349*100*240 (=896.376).
- kellyFraction().recommendedStakePct === 0 and f* <= 0.
- suggestUnit(5000,0.02)==100; suggestUnit(5000,0.05) clamps to 0.02 -> 100; suggestUnit(5000,0.005)
  clamps to 0.01 -> 50.
- settleRound: ("DRAGON","DRAGON",100,std)=+100; ("DRAGON","TIGER",100,std)=-100;
  ("DRAGON","TIE",100,std)=-50; ("TIE","TIE",100,STANDARD_11_1)=+1100; LIGHTNING win applies 20% fee.
- riskOfRuin(5000,100) returns a value in (0,1) and increases as unit grows; document the approximation.
- recommendBet never returns a single side as "more likely"; warnIfBadBet flags TIE with its edge.

Deliver engine.js + tests. Report any numbers you believe are imprecise and your justification.
```

---

## PROMPT 4 — Session setup screen (bankroll, unit, limits, table type)

```
Read DESIGN_CONTRACT.md. Uses /lib/db.js (Prompt 2) and /lib/engine.js (Prompt 3).

ANTI-SYCOPHANCY: Identify validation, persistence, and UX-failure problems with the plan first.

TASK: Build /lib/state.js (in-memory current-session state with subscribe/notify) and a "New Session"
screen in /ui/ that:
- Inputs: starting bankroll; table type (STANDARD_11_1 / SA_8_1 / LIGHTNING); unit size with a
  "suggest" button calling engine.suggestUnit (default 2% of bankroll, editable but warns if >2%);
  stop-loss (in units), win-goal (in units), optional time limit (minutes).
- On start: validate (bankroll>0, unit>0, unit<=bankroll, limits sane), create the session via
  db.createSession, set state, route to the live screen.
- Show, before starting, a preview from engine: expected loss/hour at this unit/table, risk-of-ruin
  for these settings, and the Kelly note (optimal stake 0%). The user sees the true cost up front.
- Reality banner present (from Prompt 1).

TEST SPECIFICATION:
- Invalid inputs blocked with clear messages (unit>bankroll, negative, empty).
- "Suggest unit" fills 2% of bankroll; entering >2% shows a warning but is allowed.
- Starting persists a session (getActiveSession returns it) and routes to live screen.
- Preview numbers match engine outputs for the chosen inputs.
- LIGHTNING selection visibly increases expected loss/hour vs STANDARD for same stake.

Deliver state.js + the setup UI + tests. Report problems found.
```

---

## PROMPT 5 — Live round loop: one-tap input + instant recommendation + logging (critical path)

```
Read DESIGN_CONTRACT.md. This is the speed-critical screen (a few seconds before betting closes).
PERFORMANCE TARGET: from tap to updated UI must be <150ms; never block the tap on IndexedDB.

ANTI-SYCOPHANCY: Identify latency, race-condition, and mis-tap risks first. Report them.

TASK: Build the live session screen in /ui/:
- Top: the recommendation from engine.recommendBet — large, unmissable: "BET DRAGON or TIGER
  (flat <unit>)". Plus a one-line "why": lowest edge 3.73%; never Tie. If tableType pays Tie 8:1,
  still never recommend it; if LIGHTNING, show the 20% fee reminder.
- Primary one-tap controls to RECORD THE RESULT of the round just played: three big buttons
  DRAGON / TIGER / TIE. A small toggle lets the user record which side THEY bet (defaults to the
  recommended Dragon/Tiger and the flat unit) so pnl is correct; keep it one-tap for the common case.
- On tap: synchronously (a) compute pnl via engine.settleRound, (b) update running balance + the
  on-screen counters optimistically, then (c) asynchronously db.appendRound. If the async write
  fails, surface a non-blocking error and reconcile.
- Live readouts: current balance, net units, hands played, hit rate vs 46.27% target line, and
  expected-vs-actual P&L (actual minus the -3.73% expected). Expected loss/hour ticks based on
  actual pace (rounds/hour measured from timestamps).
- Reality banner present.

TEST SPECIFICATION:
- Tapping DRAGON/TIGER/TIE updates balance and counters instantly; a round row is persisted.
- pnl matches engine.settleRound for win/lose/tie and for LIGHTNING fee.
- Rapid taps (10 in 3s) all persist with a correct final runningBalance (no lost updates).
- "Which side I bet" toggle changes pnl correctly (e.g., recommended DRAGON but user bet TIGER).
- Measured tap->paint under 150ms (log a performance.now() delta in dev mode).

Deliver the live screen + tests. Report problems and your race-condition handling.
```

---

## PROMPT 6 — Guardrails + tilt/responsible-gambling engine + transparency panel

```
Read DESIGN_CONTRACT.md. Builds on Prompts 3-5. This encodes the harm-reduction core.
USE EXTENDED THINKING: these interventions are the app's main reason to exist.

ANTI-SYCOPHANCY: Identify false-positive/false-negative risks in the detection rules and any way the
guardrails could be trivially ignored. Report first.

TASK: Add a guardrail module and wire it into the live loop:
- LIMIT ENFORCEMENT (checked after every recorded round):
   * stop-loss hit (net <= -stopLossUnits) -> lock session (db.lockSession, reason "stop_loss"),
     show a full-screen lock: "Stop-loss reached. Session locked. Walk away."
   * win-goal hit (net >= +winGoalUnits) -> lock with "Win-goal reached. Bank it and stop."
   * time limit exceeded -> lock with "Time limit reached."
   A locked session disables all recording controls; only "End session" / "Export" / "Reality" remain.
- TILT / LOSS-CHASING DETECTION (evidence-based signals; thresholds in settings, sensible defaults):
   * Bet escalation after losses: stake increases on the round following a loss, especially after a
     losing streak (loss-chasing is a DSM-5 criterion for gambling disorder). Default: flag if stake
     rises after >=2 consecutive losses.
   * Cadence spike: rounds-per-hour over the last 10 rounds exceeds ~1.5x the session's running pace.
   * Repeated limit nudging: user re-edits limits upward mid-session.
   On a flag: a non-dismissable-for-10s intervention modal naming the behaviour, then offer a 60s
   cool-off timer that disables recording. Three flags in a session -> auto-lock with reason "tilt".
- TRANSPARENCY ("Reality") PANEL (reachable from the banner everywhere): states plainly that the game
  cannot be beaten; no bet is +EV; optimal Kelly stake is 0% (show engine.kellyFraction explanation);
  shows lifetime actual P&L vs expected; links to responsible-gambling help text. The app NEVER nudges
  the user to keep playing.

TEST SPECIFICATION:
- Crossing stop-loss/win-goal/time limit each locks the session with the correct reason and disables
  recording.
- Stake rise after 2 losses triggers a tilt flag; 3 flags auto-lock.
- Cadence spike detection fires on simulated fast play and not on steady play.
- Cool-off disables recording for its duration and re-enables after.
- Reality panel shows Kelly 0% text and correct expected-vs-actual numbers.

Deliver the guardrail module + tests. Report false-positive risks and how a user could bypass (and
why that's acceptable for a personal tool that can't truly enforce against a determined user).
```

---

## PROMPT 7 — Stats & history dashboard + honest actual-vs-expected + read-only roads + final integration

```
Read DESIGN_CONTRACT.md. Final feature prompt; then do a whole-app integration pass.

ANTI-SYCOPHANCY: Identify any place the UI could imply predictive power, any stat that could be
misread as "a system working", and any integration gap between Prompts 1-6. Report first.

TASK A - Dashboard (/ui/):
- Per-session and lifetime: hands played, actual cumulative P&L plotted against the -3.73% expected
  line (a simple canvas/SVG line chart, no libraries), hit rate vs 46.27%, biggest drawdown, total
  wagered, total expected loss. Make the convergence to the house edge visually obvious and honest.
- Session history list (from db.listSessions) with end reasons (incl. stop_loss/win-goal/tilt locks).
- Export data (download exportAllJson) and Clear data (with a hard confirm) buttons.

TASK B - Optional "Roads" history view (only if you add it):
- READ-ONLY Big Road / bead-plate style grid of past results for the current session, with a permanent,
  non-dismissable caption: "History only. This has ZERO power to predict the next round." No derived
  "predictive" roads, no signals, no highlighting of "streaks to bet". If you cannot present it without
  implying prediction, DO NOT build it.

TASK C - Integration pass (the right-sized analog of a code-review checkpoint):
- Walk the full flow: new session -> live recording -> guardrails/tilt -> lock -> dashboard -> export.
- Verify offline still works end to end with network disabled.
- Verify no module performs prediction, no network call exists, no data leaves the device.
- Run all /tests; report coverage of engine.js (target: every function + every branch of settleRound
  and houseEdgeFor).

TEST SPECIFICATION:
- Dashboard P&L line matches summed round pnl; expected line uses -3.73% * wagered.
- Export produces valid JSON; Clear empties all stores after confirm.
- Roads view (if built) shows the non-dismissable not-predictive caption and no predictive affordance.
- Full offline run passes; grep confirms zero cross-origin fetch and zero analytics.

Deliver the dashboard (+ optional roads) + tests + a short INTEGRATION_REPORT.md listing what you
verified, what you found, and any remaining gaps.
```

---

## Sequencing & quality audit (per the framework's review protocol)

| # | Severity | Prompt/Area | Finding | Fix |
|---|---|---|---|---|
| 1 | High | Prompt 3 vs 5/6 | Every downstream screen depends on `engine.js` being numerically exact; a single wrong constant silently corrupts P&L, expected-loss, and tilt math. | Prompt 3 ships first with exhaustive exact-value tests and extended thinking; later prompts consume it, never re-derive math. |
| 2 | High | Prompt 5 critical path | IndexedDB writes are async; blocking the tap on them would blow the <150 ms window and the few-second betting gap. | Optimistic synchronous UI update + counters, async `appendRound` after, with reconcile-on-failure. |
| 3 | Medium | Prompt 2 concurrency | Rapid round logging can interleave read-modify-write on `runningBalance` and lose updates. | Single readwrite transaction per append; 50-rapid-append test asserts integrity. |
| 4 | Medium | Prompt 6 detection | Tilt thresholds risk false positives (annoying) or false negatives (useless). | Thresholds in settings with documented defaults; tests for both firing and not-firing; escalation warn→cool-off→lock. |
| 5 | Medium | Prompt 7 roads | A results grid can subtly imply prediction (the core prohibition). | Read-only, permanent not-predictive caption, no derived/predictive roads; "don't build if you can't present it honestly." |
| 6 | Low | Prompt 1 privacy | "No exfiltration" is easy to assert, hard to guarantee. | CSP `connect-src 'none'`, SW never touches cross-origin, grep test for fetch/analytics. |

**Sequencing check:** 1 (shell) → 2 (data) → 3 (math) → 4 (setup) → 5 (live) → 6 (guardrails) → 7 (dashboard+integration). No prompt assumes anything a prior prompt hasn't built.

---

## How to run the sequence
1. Open Claude Code in an empty folder. Paste **Section 1** as `DESIGN_CONTRACT.md`.
2. Run **Prompt 1**, verify offline works, commit.
3. Run **Prompts 2 → 7 in order**, running `/tests/test.html` after each.
4. Host the folder as static files (or just open `index.html`) — there is no server, no build, no secrets.

Honest reminder baked into the product: this tool makes you lose **slower** and **stop on time**. It cannot make you win, because nothing can. If that's the tool you want, this sequence builds it cleanly.
