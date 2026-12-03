// Finestre di conferma e di inserimento testo (al posto di confirm/prompt, che non funzionano
// in tutte le versioni app).

import { announce } from './a11y.js';
import { haptic } from './haptics.js';
import { t } from './i18n.js';

/**
 * ask({ title, message, input, confirmText, danger, requireText }) -> Promise<string|true|null>
 * input: valore iniziale di un campo di testo (se presente restituisce il testo).
 * hold: per confermare si tiene premuto il pulsante finché la barra non è piena (azioni pericolose);
 *   scatti aptici mentre si riempie, uno deciso alla fine. Lasciando prima, la barra torna indietro.
 * info: solo un avviso, senza Annulla.
 */
export function ask({ title, message = '', input = null, confirmText = 'Continua', danger = false, hold = false, maxLength = 32, secret = false, info = false }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask-dialog';
    dialog.innerHTML = `
      <form method="dialog">
        <h2></h2>
        <p class="ask-message"></p>
        <input class="ask-input" autocomplete="off" hidden>
        <div class="dialog-actions">
          <button class="btn ghost" type="button" value="cancel">Annulla</button>
          <button class="btn" type="submit" value="ok"></button>
        </div>
      </form>`;
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('.ask-message').textContent = message;
    const field = dialog.querySelector('.ask-input');
    const ok = dialog.querySelector('[value="ok"]');
    ok.textContent = confirmText;
    if (info) dialog.querySelector('[value="cancel"]').hidden = true; // solo un avviso: un tasto
    if (danger) ok.classList.add('danger');
    if (input !== null) {
      field.hidden = false;
      field.maxLength = maxLength;
      field.value = input ?? '';
      if (secret) { // PIN: cifre nascoste, tastierino numerico sui telefoni
        field.type = 'password';
        field.inputMode = 'numeric';
        field.autocomplete = 'off';
      }
    }
    let result = null;
    let held = false;
    if (hold) holdToConfirm(ok, () => { held = true; result = true; dialog.close(); });
    dialog.querySelector('[value="cancel"]').addEventListener('click', () => dialog.close());
    dialog.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      if (ok.disabled || (hold && !held)) return; // con "hold" il clic o Invio non bastano
      result = input !== null ? field.value.trim() : true;
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    if (!field.hidden) field.focus();
  });
}

/** Breve messaggio in basso. */
export function notify(text, { error = false, ms = 3500 } = {}) {
  const el = document.createElement('div');
  el.className = `notice${error ? ' error' : ''}`;
  el.textContent = text;
  el.setAttribute('aria-hidden', 'true'); // letto dallo screen reader tramite announce()
  document.body.append(el);
  announce(text, { urgent: error });
  setTimeout(() => el.remove(), ms);
}

// --- conferma tenendo premuto ---------------------------------------------------------------------
const HOLD_MS = 1600;

/** Il pulsante si riempie mentre lo si tiene premuto (dito, mouse, Spazio o Invio); pieno = onDone. */
function holdToConfirm(btn, onDone) {
  btn.classList.add('hold-btn');
  const label = btn.textContent;
  btn.textContent = '';
  const fill = document.createElement('span');
  fill.className = 'hold-fill';
  fill.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'hold-label';
  text.textContent = label;
  btn.append(fill, text);
  btn.setAttribute('aria-description', t('Tieni premuto per confermare'));
  let start = 0, raf = 0, ticks = 0, done = false;
  const set = p => btn.style.setProperty('--p', p.toFixed(3));
  const step = now => {
    const p = Math.min(1, (now - start) / HOLD_MS);
    set(p);
    const tick = Math.floor(p * 8); // otto scatti leggeri lungo la barra
    if (tick > ticks) { ticks = tick; haptic(); }
    if (p >= 1) {
      done = true;
      btn.classList.add('held');
      haptic(true);
      setTimeout(onDone, 120);
      return;
    }
    raf = requestAnimationFrame(step);
  };
  const begin = e => {
    if (done || start) return;
    e?.preventDefault?.();
    start = performance.now();
    ticks = 0;
    btn.classList.add('holding');
    haptic();
    raf = requestAnimationFrame(step);
  };
  const end = () => {
    if (done || !start) return;
    cancelAnimationFrame(raf);
    start = 0;
    btn.classList.remove('holding');
    set(0); // la barra torna indietro (transizione in CSS)
  };
  btn.addEventListener('pointerdown', e => { if (e.button === 0) { btn.setPointerCapture?.(e.pointerId); begin(e); } });
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('lostpointercapture', end);
  btn.addEventListener('contextmenu', e => e.preventDefault()); // pressione lunga: niente menu del sistema
  btn.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) begin(e); else if (e.key === ' ' || e.key === 'Enter') e.preventDefault(); });
  btn.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') end(); });
}
