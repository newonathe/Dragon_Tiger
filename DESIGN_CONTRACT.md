# DESIGN_CONTRACT.md — Dragon Tiger Companion

## What this app IS

A personal, on-device bankroll-discipline and optimal-bet-selection tool that runs ALONGSIDE any Dragon Tiger table at any casino. It helps the user lose the least and stop on time. It is a calculator + journal + guardrail. Nothing more.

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
Expected loss per hour = houseEdge _ avgStake _ roundsPerHour.
Risk of ruin (even-money approximation, label it as an approximation because ties make
the main bet not strictly even-money): RoR = ((1-e)/(1+e))^(bankroll/unit), e=0.037349.
Kelly fraction f* = (b*p - q)/b with even money b=1. For this game f\* <= 0 => optimal
stake is 0%. The engine returns 0% and explains why.

## Default user-facing copy (use verbatim where noted)

Reality banner: "This game can't be beaten. No bet is +EV. Optimal stake = 0%.
This app helps you lose slower and stop on time — it can't help you win."
