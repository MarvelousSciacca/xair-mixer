// Modelli della famiglia X Air. Dentro hanno lo stesso motore (16 canali, Aux, 4 effetti, 6 bus, Main LR)
// e gli stessi comandi OSC: cambiano solo le prese sul retro. Il modello arriva dal mixer (/xinfo);
// nel mixer virtuale lo sceglie l'utente.
//
// Cosa cambia nell'interfaccia (senza ricostruire niente): un foglio di stile nasconde gli elementi
// marcati con data-input (ingresso che non c'è), data-no-input (avviso mostrato solo se l'ingresso manca), data-mic (+48V dove non c'è un preamp microfonico),
// data-aux-out (uscita Aux che non c'è) e data-need="usb" / "ultranet".
// Dati dai manuali Behringer (XR12: bus 1-2 su Aux out, 3-6 sottogruppi; XR16: bus 1-4 su Aux out):
// da confermare su un XR12/XR16 vero, soprattutto la numerazione degli ingressi in /config/insrc.

export const MODELS = {
  XR18: { id: 'XR18', label: 'XR18 / X18 / MR18', inputs: 16, mics: 16, auxOut: 6, usb: true, ultranet: true },
  XR16: { id: 'XR16', label: 'XR16', inputs: 16, mics: 8, auxOut: 4, usb: false, ultranet: false },
  XR12: { id: 'XR12', label: 'XR12 / MR12', inputs: 12, mics: 4, auxOut: 2, usb: false, ultranet: false },
};
export const MODEL_LIST = Object.values(MODELS);

/** Profilo dal nome che dà il mixer ("XR18", "X18", "MR18", "XR16", "XR12", "MR12"…); sconosciuto = XR18. */
export function modelFor(name) {
  const n = String(name ?? '').toUpperCase();
  if (/12/.test(n)) return MODELS.XR12;
  if (/16/.test(n)) return MODELS.XR16;
  return MODELS.XR18;
}

let current = MODELS.XR18;
const listeners = new Set();
export const currentModel = () => current;
export const onModel = cb => { listeners.add(cb); cb(current); return () => listeners.delete(cb); };

const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

function css(m) {
  const sel = [
    ...range(m.inputs + 1, 18).map(n => `[data-input="${n}"]`),
    ...range(1, m.inputs).map(n => `[data-no-input="${n}"]`), // avvisi "questo canale non ha un ingresso suo"
    ...range(m.mics + 1, 18).map(n => `[data-mic="${n}"]`),
    ...range(m.auxOut + 1, 6).map(n => `[data-aux-out="${n}"]`),
    ...(m.usb ? [] : ['[data-need~="usb"]']),
    ...(m.ultranet ? [] : ['[data-need~="ultranet"]']),
  ];
  return sel.length ? `${sel.join(',\n')} { display: none !important; }` : '';
}

/** Gli ingressi oltre quelli del modello non si possono scegliere nei menu (iOS ignora display:none sulle option). */
function disableOptions(root = document) {
  for (const o of root.querySelectorAll('option[data-input]')) o.disabled = Number(o.dataset.input) > current.inputs;
}

export function setModel(nameOrProfile) {
  const m = typeof nameOrProfile === 'object' ? nameOrProfile : modelFor(nameOrProfile);
  if (m === current && document.getElementById('model-style')) return;
  current = m;
  if (typeof document !== 'undefined') {
    let style = document.getElementById('model-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'model-style';
      document.head.append(style);
    }
    style.textContent = css(m);
    document.body.dataset.model = m.id;
    disableOptions();
  }
  listeners.forEach(cb => cb(m));
}

/** Marca le voci "In N" di un menu di ingressi, così seguono il modello. */
export function markInputOptions(el) {
  el.querySelectorAll('option').forEach((o, i) => {
    o.dataset.input = String(i + 1);
    o.disabled = i + 1 > current.inputs;
  });
  el.querySelectorAll('.segmented button').forEach((b, i) => { b.dataset.input = String(i + 1); });
  return el;
}
