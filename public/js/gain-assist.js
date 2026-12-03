// Gain automatico, fatto con prudenza: MISURA, PROPONE, e cambia il gain solo dopo una conferma.
// Niente regolazione continua (che con i monitor aperti potrebbe innescare feedback):
//  1. il musicista suona/canta forte come nel pezzo più forte; l'app ascolta l'ingresso per 6 secondi;
//  2. dal picco misurato calcola il gain che lo porta a TARGET_DB, con dei limiti (suggestGain);
//  3. mostra prima e dopo; con "Applica" il gain sale/scende in modo morbido, con "Ripristina" torna com'era
//     (ed è comunque nella cronologia di Annulla).
//
// Livello misurato: /meters/2 = gli ingressi fisici dopo il preamp (prima di EQ, compressore e fader),
// indice = presa - 1. Se il mixer non lo manda (da verificare sull'hardware) si usa il meter del canale.

import { SPEC, fromNorm, toNorm } from './params.js';
import { haptic } from './haptics.js';
import { announce } from './a11y.js';
import { t } from './i18n.js';

export const TARGET_DB = -12;   // picchi del pezzo più forte: 12 dB di margine prima della saturazione
export const LISTEN_MS = 6000;
export const MAX_RAISE_DB = 12; // in una volta non alza mai più di così (i monitor salgono con il gain)
export const CLIP_DB = -1;      // a questo livello il segnale satura: il picco vero non si sa
export const SIGNAL_DB = -60;   // sotto: niente segnale
const INPUT_METERS = '/meters/2';
const pad2 = n => String(n).padStart(2, '0');
const round = db => Math.round(db * 2) / 2;
const fmt = db => `${db > 0 ? '+' : ''}${db.toFixed(Math.abs(db % 1) > 0.01 ? 1 : 0)} dB`;

/**
 * Decide il nuovo gain da una misura. samples: livelli in dB (uno per pacchetto di meter, ~20 al secondo).
 * Restituisce { status, gain, peak, delta, capped, atMax }:
 *  'none'  niente segnale o troppo poco (meno di 1 s): non cambia niente;
 *  'clip'  saturava: abbassa di 10 dB e chiede di ripetere;
 *  'ok'    già giusto (entro 2 dB);
 *  'set'   nuovo gain proposto.
 */
export function suggestGain({ samples, gain, min = SPEC.gain.min, max = SPEC.gain.max }) {
  const live = samples.filter(l => l > SIGNAL_DB);
  const peak = samples.length ? Math.max(...samples) : -128;
  if (live.length < 20 || peak <= SIGNAL_DB) return { status: 'none', gain, peak, delta: 0 };
  if (peak >= CLIP_DB) {
    const next = round(Math.max(min, gain - 10));
    return { status: 'clip', gain: next, peak, delta: next - gain };
  }
  let delta = TARGET_DB - peak;
  if (Math.abs(delta) < 2) return { status: 'ok', gain, peak, delta: 0 };
  const capped = delta > MAX_RAISE_DB;
  if (capped) delta = MAX_RAISE_DB;
  const next = round(Math.min(max, Math.max(min, gain + delta)));
  if (next === gain) return { status: 'ok', gain, peak, delta: 0, atMax: next >= max };
  return { status: 'set', gain: next, peak, delta: next - gain, capped, atMax: next >= max && delta > 0 };
}

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

/** Finestra del gain automatico per una strip con preamp (e la sua coppia se è in link stereo). */
export function openGainAssist(mixer, strip, { links = null } = {}) {
  const sockets = [strip.headamp];
  const pair = links?.isLinked(strip) ? links.pair(strip) : null;
  if (pair) sockets.push((pair.a === strip ? pair.b : pair.a).headamp);
  const address = `/headamp/${pad2(strip.headamp)}/gain`;
  const gainNow = () => round(fromNorm(SPEC.gain, mixer.get(address, toNorm(SPEC.gain, 0))));
  const name = mixer.get(`${strip.base}/config/name`, '') || strip.label;

  const dialog = h('dialog', 'ask-dialog gain-dialog');
  dialog.setAttribute('aria-labelledby', 'gain-title');
  const title = h('h2', null, t('Gain automatico'));
  title.id = 'gain-title';
  const who = h('p', 'gain-who', name);
  const text = h('p', 'ask-message');
  const meter = h('div', 'gain-meter');
  meter.setAttribute('aria-hidden', 'true');
  const fill = h('span', 'gain-meter-fill');
  const peakMark = h('span', 'gain-meter-peak');
  const target = h('span', 'gain-meter-target');
  meter.append(target, fill, peakMark);
  const time = h('div', 'gain-time');
  time.setAttribute('aria-hidden', 'true');
  time.append(h('span'));
  const result = h('div', 'gain-result');
  const note = h('p', 'fx-note gain-note');
  const actions = h('div', 'dialog-actions');
  dialog.append(title, who, text, meter, time, result, note, actions);
  document.body.append(dialog);

  // posizione sul meter: da -60 a 0 dB
  const pos = db => `${Math.max(0, Math.min(1, (db + 60) / 60)) * 100}%`;
  target.style.left = pos(TARGET_DB - 6);
  target.style.width = `${(6 / 60) * 100}%`;

  let release = null, offMeters = null, timer = 0, raf = 0, fallback = 0, samples = [], before = null;
  const usingInputs = { yes: false };
  const stopListening = () => {
    release?.(); release = null;
    offMeters?.(); offMeters = null;
    clearTimeout(timer);
    clearInterval(fallback);
    cancelAnimationFrame(raf);
  };
  const buttons = list => {
    actions.replaceChildren(...list.map(([label, run, cls = 'btn ghost']) => {
      const b = h('button', cls, t(label));
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    }));
    actions.querySelector('.btn:not(.ghost)')?.focus();
  };
  const show = (what) => {
    dialog.dataset.step = what;
  };

  function intro() {
    show('intro');
    text.textContent = t('Chiedi al musicista di suonare o cantare forte, come nel pezzo più forte della serata. Tocca Ascolta: misuro per 6 secondi. Il gain cambia solo quando confermi.');
    note.textContent = t('Il gain alza anche le mandate ai monitor: se un monitor fischia, abbassalo prima.');
    result.textContent = '';
    buttons([['Annulla', () => dialog.close()], ['Ascolta', listen, 'btn']]);
  }

  function listen() {
    show('listen');
    samples = [];
    text.textContent = t('Sto ascoltando… suonate forte!');
    note.textContent = '';
    result.textContent = '';
    haptic(true);
    announce(t('Sto ascoltando… suonate forte!'));
    let peak = -128;
    const take = level => {
      samples.push(level);
      peak = Math.max(peak, level);
      fill.style.width = pos(level);
      peakMark.style.left = pos(peak);
      meter.classList.toggle('clip', peak >= CLIP_DB);
    };
    // ingressi fisici (dopo il preamp); se in 1,5 s non arrivano, il meter del canale
    release = mixer.subscribeMeters(INPUT_METERS);
    offMeters = mixer.onMeters(INPUT_METERS, values => {
      usingInputs.yes = true;
      take(Math.max(...sockets.map(n => values[n - 1] ?? -128)));
    });
    const started = performance.now();
    usingInputs.yes = false;
    fallback = setInterval(() => {
      if (usingInputs.yes) return clearInterval(fallback);
      if (performance.now() - started > 1500) take(Math.max(...strip.meters.map(i => mixer.meters[i] ?? -128)));
    }, 50);
    const tick = () => {
      const p = Math.min(1, (performance.now() - started) / LISTEN_MS);
      time.style.setProperty('--p', p.toFixed(3));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    timer = setTimeout(() => { stopListening(); decide(); }, LISTEN_MS);
    buttons([['Stop', () => { stopListening(); intro(); }]]);
  }

  function decide() {
    const now = gainNow();
    const r = suggestGain({ samples, gain: now });
    haptic(true);
    show(r.status);
    const peakText = `${t('Picco misurato')}: ${r.peak > -128 ? fmt(round(r.peak)).replace(' dB', ' dBFS') : '—'}`;
    if (r.status === 'none') {
      text.textContent = t('Non ho sentito abbastanza segnale. Controlla che il musicista suoni durante l’ascolto, il cavo, e il +48V se è un microfono a condensatore.');
      result.textContent = '';
      note.textContent = peakText;
      buttons([['Chiudi', () => dialog.close()], ['Riprova', listen, 'btn']]);
    } else if (r.status === 'ok') {
      text.textContent = r.atMax ? t('Il gain è già al massimo: il segnale è debole. Controlla il microfono, il cavo o il +48V.') : t('Il gain è già giusto, non serve cambiarlo.');
      result.textContent = '';
      note.textContent = peakText;
      buttons([['Riprova', listen], ['Chiudi', () => dialog.close(), 'btn']]);
    } else {
      text.textContent = r.status === 'clip'
        ? t('Il segnale satura: il picco vero non si può misurare. Abbasso di 10 dB; poi ripeti la prova.')
        : r.capped ? t('Il segnale è basso. Per sicurezza alzo al massimo 12 dB alla volta: dopo, ripeti la prova.')
          : t('Ecco il gain consigliato per avere margine nei passaggi più forti.');
      result.replaceChildren(h('span', 'gain-from', fmt(now)), h('span', 'gain-arrow', '→'), h('strong', 'gain-to', fmt(r.gain)));
      result.setAttribute('aria-label', `${t('Gain')} ${fmt(now)} → ${fmt(r.gain)}`);
      note.textContent = r.delta > 6
        ? `${peakText}. ${t('Alzando il gain salgono anche monitor ed effetti di questo canale: tieni d’occhio il feedback.')}`
        : peakText;
      buttons([['Annulla', () => dialog.close()], ['Applica', () => apply(now, r.gain), 'btn']]);
    }
    announce(`${text.textContent} ${result.getAttribute('aria-label') ?? ''}`);
  }

  // cambio morbido (circa mezzo secondo) per non dare un colpo nell'impianto
  function ramp(from, to, done) {
    const t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / 500);
      const db = from + (to - from) * (1 - (1 - p) ** 2);
      mixer.set(address, toNorm(SPEC.gain, p < 1 ? db : to));
      if (p < 1) raf = requestAnimationFrame(step);
      else done?.();
    };
    raf = requestAnimationFrame(step);
  }

  function apply(from, to) {
    before = from;
    buttons([]);
    ramp(from, to, () => {
      haptic(true);
      show('done');
      text.textContent = t('Fatto. Ricontrolla a orecchio e con il meter mentre suonano.');
      note.textContent = '';
      buttons([[`${t('Ripristina')} ${fmt(before)}`, () => ramp(gainNow(), before, () => dialog.close())], ['Chiudi', () => dialog.close(), 'btn']]);
      announce(text.textContent);
    });
  }

  dialog.addEventListener('close', () => { stopListening(); dialog.remove(); });
  intro();
  dialog.showModal();
  return dialog;
}
