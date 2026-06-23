// ui/home.js — home screen. Entry point to start a new session.
//
// Builds DOM with createElement (no innerHTML with untrusted data, no inline handlers —
// script-src 'self' forbids inline scripts anyway).

import { navigate } from '../lib/state.js';

export function renderHome(mount, { version } = {}) {
  if (!mount) return;
  mount.innerHTML = '';

  const h1 = document.createElement('h1');
  h1.textContent = 'Dragon Tiger Companion';
  mount.appendChild(h1);

  const tagline = document.createElement('p');
  tagline.className = 'muted';
  tagline.textContent =
    'A discipline and bankroll tool that runs alongside the table. It helps you lose slower and stop on time.';
  mount.appendChild(tagline);

  // Offline status pill (updated by app.js once SW registration resolves).
  const statusCard = document.createElement('div');
  statusCard.className = 'card';
  const status = document.createElement('span');
  status.id = 'offline-status';
  status.className = 'status status--off';
  status.textContent = 'Checking offline readiness…';
  statusCard.appendChild(status);
  mount.appendChild(statusCard);

  // Coming-soon card listing what later prompts add. Buttons are present but disabled
  // so the critical-path layout is visible without pretending features exist.
  const card = document.createElement('div');
  card.className = 'card';

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'btn btn--primary btn--block';
  startBtn.textContent = 'New Session';
  startBtn.addEventListener('click', () => navigate('setup'));
  card.appendChild(startBtn);

  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = 'Set your bankroll, unit, stop-loss, win-goal and time limit. You will see the true expected cost before you start.';
  card.appendChild(note);

  const statsBtn = document.createElement('button');
  statsBtn.type = 'button';
  statsBtn.className = 'btn btn--block';
  statsBtn.textContent = 'Stats & history';
  statsBtn.addEventListener('click', () => navigate('dashboard'));
  card.appendChild(statsBtn);

  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'btn btn--block';
  helpBtn.textContent = 'How to use';
  helpBtn.addEventListener('click', () => navigate('help'));
  card.appendChild(helpBtn);

  mount.appendChild(card);

  if (version) {
    const v = document.createElement('p');
    v.className = 'muted';
    v.style.fontSize = '0.8rem';
    v.textContent = `Scaffold ${version} · runs fully offline · no data leaves your device`;
    mount.appendChild(v);
  }
}
