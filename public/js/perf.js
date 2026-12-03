// Controllo delle prestazioni: con l'effetto vetro acceso misura in silenzio quanto è fluida la grafica
// (intervallo tra un fotogramma e l'altro). Se il dispositivo fa fatica per un po' di seguito, consiglia
// di spegnere il vetro con un suggerimento (hints.js): un tocco e torna la grafica semplice.
//
// Cosa conta come "fatica": in una finestra di 5 s meno di 40 fotogrammi al secondo E più del 20% dei
// fotogrammi oltre 34 ms. Così il risparmio energetico di iPhone (30 fotogrammi al secondo regolari) non
// fa scattare niente: lì i fotogrammi sono lenti ma tutti uguali, non a scatti.
// Servono 3 finestre su 4 di fila; l'app in secondo piano o appena aperta non si misura.

import { currentGlass, setGlass } from './glass.js';
import { showHint, hintAllowed } from './hints.js';

const WINDOW_MS = 5000;
const SLOW_FRAME_MS = 34;
const HINT_ID = 'perf-glass';
const AGAIN_MS = 14 * 24 * 3600_000; // "Lascia così": non lo richiede per due settimane

/** Valuta una finestra di intervalli tra fotogrammi (ms). */
export function strained(deltas, ms = WINDOW_MS) {
  if (deltas.length < 10) return false;
  const fps = deltas.length / (ms / 1000);
  const slow = deltas.filter(d => d > SLOW_FRAME_MS).length / deltas.length;
  return fps < 40 && slow > 0.2;
}

export function startPerfWatch({ now = () => performance.now(), raf = cb => requestAnimationFrame(cb) } = {}) {
  let deltas = [];
  let last = 0;
  let windowStart = 0;
  const history = [];
  let asked = false;
  const startedAt = now();

  function frame(t) {
    raf(frame);
    if (asked || currentGlass() !== 'on' || document.hidden || t - startedAt < 8000) { last = 0; return; }
    if (last) {
      const d = t - last;
      if (d < 250) deltas.push(d); // pause lunghe (app sospesa, finestre di sistema) non contano
    } else windowStart = t;
    last = t;
    if (t - windowStart >= WINDOW_MS) {
      history.push(strained(deltas, t - windowStart));
      if (history.length > 4) history.shift();
      deltas = [];
      windowStart = t;
      if (history.length === 4 && history.filter(Boolean).length >= 3 && hintAllowed(HINT_ID, AGAIN_MS)) {
        asked = showHint({
          id: HINT_ID,
          again: AGAIN_MS,
          title: 'La grafica rallenta',
          text: 'Questo dispositivo fa fatica con l’effetto vetro. Spegnendolo fader e meter tornano fluidi; puoi riaccenderlo in Impostazioni.',
          actions: [
            { label: 'Spegni effetto vetro', primary: true, run: () => setGlass('off') },
            { label: 'Lascia così' },
          ],
          ms: 30_000,
        });
      }
    }
  }
  raf(frame);
  document.addEventListener('visibilitychange', () => { last = 0; });
}
