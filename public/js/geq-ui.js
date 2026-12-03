// EQ grafico a 31 cursori verticali: negli slot effetto (GEQ e TruEQ, uno o due lati)
// e come EQ di bus e Main LR.
// Si può trascinare in orizzontale sopra i cursori per "disegnare" la curva.

import { fxParamAddress } from './fx.js';
import { fromNorm, toNorm, formatValue, bandHz } from './params.js';
import { doubleTap, TAP_SLOP_PX } from './controls.js';
import { RTA_BINS, binFreq, freqBin } from './dsp.js';
import { rtaPref } from './graphs.js';

const RTA_FLOOR = -80;
const HOT_DB = 9; // banda più forte di così rispetto alla mediana: segnata (candidata al feedback)


const clamp = v => Math.min(1, Math.max(0, v));
export const GEQ_CODES = new Set(['GEQ', 'GEQ2', 'TEQ', 'TEQ2']);

/** Frequenze leggibili: '1k25' -> '1.25k'. */
const freqLabel = label => label.replace(/ [AB]$/, '').replace(/^(\d+)k(\d+)$/, '$1.$2k');

/**
 * Banchi di un effetto GEQ nello slot `slot`. `params` è l'elenco dei parametri dell'effetto
 * (31 bande + livello, ripetuto per il lato B negli effetti doppi).
 */
export function fxGeqBanks(slot, params) {
  const sides = params.length > 32 ? [['A', 0], ['B', 32]] : [['', 0]];
  const at = i => ({ address: fxParamAddress(slot, i), spec: params[i] });
  return sides.map(([side, offset]) => ({
    title: side ? `Lato ${side}` : 'EQ grafico',
    bands: Array.from({ length: 31 }, (_, i) => at(offset + i)),
    level: at(offset + 31),
  }));
}

/**
 * Spettro del mixer dietro i cursori: una barra per banda (il livello più alto dei punti dell'RTA
 * che cadono nel suo terzo d'ottava), che sale e scende morbida. La banda che sporge molto sulle
 * altre si colora: di solito è quella che fischia. Restituisce il pulsante RTA.
 */
function attachRta(scope, cols, freqs, rta, source) {
  const bins = freqs.map(f => {
    const lo = f * 2 ** (-1 / 6), hi = f * 2 ** (1 / 6);
    const list = [];
    for (let i = 0; i < RTA_BINS; i++) if (binFreq(i) >= lo && binFreq(i) < hi) list.push(i);
    return list.length ? list : [Math.min(RTA_BINS - 1, Math.max(0, Math.round(freqBin(f))))];
  });
  const bars = cols.map(col => {
    const bar = document.createElement('div');
    bar.className = 'geq-rta';
    col.querySelector('.geq-track').prepend(bar);
    return bar;
  });
  const target = new Float32Array(cols.length).fill(RTA_FLOOR);
  const shown = new Float32Array(cols.length).fill(RTA_FLOOR);
  let release = null;
  let running = false;
  let lastData = 0;
  let hot = -1;

  const onSpectrum = spectrum => {
    lastData = performance.now();
    bins.forEach((list, b) => { target[b] = Math.max(RTA_FLOOR, ...list.map(i => spectrum[i])); });
  };
  const draw = () => {
    if (!running) return;
    requestAnimationFrame(draw);
    const stale = performance.now() - lastData > 1000;
    for (let b = 0; b < cols.length; b++) {
      const goal = stale ? RTA_FLOOR : target[b];
      shown[b] += (goal - shown[b]) * (goal > shown[b] ? 0.45 : 0.18);
      bars[b].style.setProperty('--rta', ((shown[b] - RTA_FLOOR) / -RTA_FLOOR).toFixed(3));
    }
    const sorted = [...shown].sort((a, c) => a - c);
    const median = sorted[sorted.length >> 1];
    let top = 0;
    for (let b = 1; b < cols.length; b++) if (shown[b] > shown[top]) top = b;
    const next = shown[top] - median > HOT_DB && shown[top] > RTA_FLOOR + 30 ? top : -1;
    if (next !== hot) {
      cols[hot]?.classList.remove('hot');
      cols[next]?.classList.add('hot');
      hot = next;
    }
  };

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn ghost geq-rta-btn';
  btn.textContent = 'RTA';
  btn.title = 'Mostra lo spettro del suono dietro i cursori';
  const setOn = on => {
    btn.setAttribute('aria-pressed', String(on));
    release?.();
    release = null;
    target.fill(RTA_FLOOR);
    shown.fill(RTA_FLOOR);
    bars.forEach(bar => bar.style.setProperty('--rta', 0));
    cols[hot]?.classList.remove('hot');
    hot = -1;
    running = on;
    if (on) {
      release = rta.request(source, onSpectrum, () => 3, { focus: true });
      requestAnimationFrame(draw);
    }
  };
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    rtaPref.set(on);
    setOn(on);
  });
  setOn(rtaPref.get());
  scope.add(() => {
    running = false;
    release?.();
  });
  return btn;
}

/**
 * Cursori dell'EQ grafico. banks: [{ title, bands: [{ address, spec }] × 31, level: { address, spec } | null }].
 * rta: { manager, source } per mostrare lo spettro dietro i cursori (bus e Main LR).
 */
export function geqControls(scope, banks, { rta = null } = {}) {
  const root = document.createElement('div');
  root.className = 'geq';
  for (const { title: titleText, bands: bandList, level: levelBand } of banks) {
    const bank = document.createElement('div');
    bank.className = 'geq-bank';
    const head = document.createElement('div');
    head.className = 'geq-head';
    const title = document.createElement('strong');
    title.textContent = titleText;
    const flat = document.createElement('button');
    flat.type = 'button';
    flat.className = 'btn ghost geq-flat';
    flat.textContent = 'Azzera';
    const tools = document.createElement('div');
    tools.className = 'geq-tools';
    tools.append(flat);
    head.append(title, tools);

    const sliders = document.createElement('div');
    sliders.className = 'geq-sliders';
    const bands = [];
    let tapResetAt = -1e9; // il dblclick che alcuni telefoni aggiungono dopo il doppio tocco non va ripetuto
    const all = levelBand ? [...bandList, levelBand] : bandList;
    for (let i = 0; i < all.length; i++) {
      const { spec, address } = all[i];
      const col = document.createElement('div');
      col.className = `geq-band${i === 31 ? ' level' : ''}`;
      col.innerHTML = '<div class="geq-track"><div class="geq-fill"></div><div class="geq-thumb"></div></div><span class="geq-label"></span>';
      col.querySelector('.geq-label').textContent = i === 31 ? 'Liv.' : freqLabel(spec.label);
      const render = v => {
        col.style.setProperty('--v', v);
        col.title = `${i === 31 ? 'Livello' : `${freqLabel(spec.label)} Hz`}: ${formatValue(spec, v)}`;
      };
      render(scope.get(address, spec));
      scope.on(address, render);
      col.addEventListener('dblclick', e => { if (e.timeStamp - tapResetAt > 700) scope.set(address, spec, toNorm(spec, 0)); });
      (i === 31 ? bank : sliders).append(col);
      bands.push({ col, spec, address });
    }
    const level = levelBand ? bands[31].col : null;

    // trascinamento: la banda sotto il dito prende il valore dell'altezza del dito
    const paint = (e, list) => {
      for (const b of list) {
        const r = b.col.querySelector('.geq-track').getBoundingClientRect();
        if (e.clientX < r.left - 2 || e.clientX > r.right + 2) continue;
        const v = clamp(1 - (e.clientY - r.top) / r.height);
        const db = Math.round(fromNorm(b.spec, v) * 2) / 2; // passi da 0.5 dB
        scope.set(b.address, b.spec, toNorm(b.spec, db));
      }
    };
    // doppio tocco su un cursore: 0 dB (col mouse c'è il dblclick sulla banda)
    const bandAt = (e, list) => list.find(b => {
      const r = b.col.querySelector('.geq-track').getBoundingClientRect();
      return e.clientX >= r.left - 2 && e.clientX <= r.right + 2;
    });
    const drag = (el, list) => {
      let active = false;
      let down = null;
      const tap = doubleTap();
      el.addEventListener('pointerdown', e => {
        const b = bandAt(e, list);
        if (tap.down(e) && b) {
          tapResetAt = e.timeStamp;
          return scope.set(b.address, b.spec, toNorm(b.spec, 0));
        }
        active = true;
        down = { x: e.clientX, y: e.clientY };
        el.setPointerCapture?.(e.pointerId);
        paint(e, list);
      });
      el.addEventListener('pointermove', e => { if (active) paint(e, list); });
      const end = e => {
        active = false;
        if (down) tap.up(e, Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_SLOP_PX);
        down = null;
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    };
    drag(sliders, bands.slice(0, 31));
    if (level) drag(level, [bands[31]]);
    if (rta?.manager && rta.source != null) {
      const list = bands.slice(0, 31);
      tools.prepend(attachRta(scope, list.map(b => b.col), list.map(b => bandHz(b.spec.label)), rta.manager, rta.source));
    }
    flat.addEventListener('click', () => bands.slice(0, 31).forEach(b => scope.set(b.address, b.spec, toNorm(b.spec, 0))));

    const body = document.createElement('div');
    body.className = 'geq-body';
    const scale = document.createElement('div');
    scale.className = 'geq-scale';
    scale.innerHTML = '<span>+15</span><span>0</span><span>-15</span>';
    body.append(scale, sliders);
    if (level) body.append(level);
    bank.prepend(head);
    bank.append(body);
    root.append(bank);
  }
  const hint = document.createElement('p');
  hint.className = 'eq-hint';
  hint.textContent = 'Trascina sopra i cursori per disegnare la curva. Doppio tocco su un cursore: 0 dB.';
  root.append(hint);
  return root;
}
