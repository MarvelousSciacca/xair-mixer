// Suggerimenti: un riquadro in basso con un consiglio e uno o due pulsanti per seguirlo subito
// ("Spegni effetto vetro", "Passa a Concerto"…). Non blocca niente: si può ignorare e sparisce da solo.
// Uno alla volta; ognuno ha un id e non si ripete prima di `again` millisecondi (anche dopo un riavvio).
// Si sente con uno scatto aptico e lo screen reader lo legge.

import { haptic } from './haptics.js';
import { announce } from './a11y.js';
import { t } from './i18n.js';

const KEY = 'airdesk.hints';
let current = null;

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') || {}; } catch { return {}; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* non disponibile */ } };

/** Un suggerimento con questo id si può mostrare ora? */
export function hintAllowed(id, again) {
  const last = read()[id];
  return !last || Date.now() - last >= again;
}

/**
 * Mostra un suggerimento. actions: [{ label, run, primary }]; l'ultima chiude e basta se non ha run.
 * again: dopo quanto può ricomparire (ms). Restituisce false se non è il momento.
 */
export function showHint({ id, title, text, icon = '', actions = [], again = 24 * 3600_000, ms = 20_000, remember = true, replace = false }) {
  if (replace && current) { current.remove(); current = null; }
  if (current || (remember && !hintAllowed(id, again))) return false;
  if (remember) write({ ...read(), [id]: Date.now() });
  const box = h('div', 'hint-card');
  box.setAttribute('role', 'status');
  if (icon) {
    const art = h('span', 'hint-art');
    art.innerHTML = icon; // SVG interno (icons.js), mai testo esterno
    box.append(art);
  }
  const body = h('div', 'hint-body');
  if (title) body.append(h('strong', 'hint-title', title));
  body.append(h('p', 'hint-text', text));
  const row = h('div', 'hint-actions');
  function close() {
    if (!box.isConnected) return;
    box.classList.add('leaving');
    setTimeout(() => box.remove(), 200);
    clearTimeout(timer);
    if (current === box) current = null;
  }
  for (const a of actions) {
    const b = h('button', a.primary ? 'btn' : 'btn ghost', a.label);
    b.type = 'button';
    b.addEventListener('click', () => { haptic(); a.run?.(); close(); });
    row.append(b);
  }
  box.append(body, row);
  document.body.append(box);
  current = box;
  haptic(true);
  announce(title ? `${t(title)}. ${t(text)}` : t(text));
  const timer = setTimeout(close, ms);
  return true;
}
