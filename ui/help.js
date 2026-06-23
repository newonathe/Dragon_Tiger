// ui/help.js — "How to use" page. Honest by design: explains what the app does and,
// just as plainly, what it cannot do. No tips for "winning" (there are none).

import * as state from '../lib/state.js';

export function renderHelp(mount) {
  if (!mount) return;
  mount.innerHTML = '';

  const h1 = document.createElement('h1');
  h1.textContent = 'How to use';
  mount.append(h1);

  const back = document.createElement('button');
  back.type = 'button'; back.className = 'btn'; back.textContent = '← Home';
  back.addEventListener('click', () => state.navigate('home'));
  mount.append(back);

  const sections = [
    ['What this app is', [
      'A personal discipline tool you run ALONGSIDE a real Dragon Tiger table. It is a calculator, a journal, and a set of guardrails.',
      'It helps you lose slower (flat bets on the lowest-edge option) and stop on time (stop-loss, win-goal, time limit, tilt warnings).',
    ]],
    ['What it is NOT', [
      'It cannot help you win. The game cannot be beaten — no bet has positive expected value and the optimal stake is 0%.',
      'It never predicts the next result, never reads "patterns" or "streaks", and never suggests a system. Anything that claims to is lying.',
      'It does not place bets or connect to any casino. You play at the table; you record what happened here.',
    ]],
    ['1. Start a session', [
      'Tap "New Session". Enter your bankroll, pick the table type, and set a unit (tap "Suggest 2%" for a safe default).',
      'Set a stop-loss and win-goal (in units) and an optional time limit. You will see the true expected cost before you start — read it.',
    ]],
    ['2. Record each round', [
      'The screen shows the only sensible bet: Dragon or Tiger, flat. Pick one side and stay consistent.',
      'After each hand at the table, set "I bet" and your stake (defaults to your unit), then tap the RESULT — Dragon, Tiger, or Tie.',
      'Your balance, net units, win rate, and actual-vs-expected P&L update instantly. Be honest about your real stakes — that is what lets the guardrails help.',
    ]],
    ['3. The guardrails', [
      'When you hit your stop-loss, win-goal, or time limit, the session locks. Walk away — that is the win.',
      'If you start chasing losses (raising your bet after losses, or speeding up), you get a warning and can take a 60-second cool-off. Three warnings lock the session.',
      'You cannot raise your own limits mid-session. That is on purpose.',
    ]],
    ['4. The honest numbers', [
      'Open "Why this app can\'t help you win" from the red banner (always available) for the Kelly truth and your lifetime actual-vs-expected P&L.',
      'In "Stats & history", your actual P&L is plotted against the dashed house-edge line. Over time it converges DOWN to that line. Being above it is luck, not skill.',
    ]],
    ['Your data & privacy', [
      'Everything stays on this device. There are no network calls of any kind — nothing is uploaded, ever.',
      'You can export all your data as JSON, or clear everything, from "Stats & history".',
    ]],
    ['If gambling is causing harm', [
      'Please reach out for support in your country (for example, the U.S. National Problem Gambling Helpline: 1-800-522-4700).',
    ]],
  ];

  for (const [title, paras] of sections) {
    const card = document.createElement('section');
    card.className = 'card';
    const h = document.createElement('h2'); h.textContent = title;
    card.append(h);
    for (const p of paras) {
      const el = document.createElement('p');
      el.textContent = p;
      card.append(el);
    }
    mount.append(card);
  }

  const back2 = document.createElement('button');
  back2.type = 'button'; back2.className = 'btn btn--block'; back2.textContent = '← Back to Home';
  back2.addEventListener('click', () => state.navigate('home'));
  mount.append(back2);
}
