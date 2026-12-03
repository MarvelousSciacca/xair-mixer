// Componenti dell'interfaccia: channel strip, fader, pan e meter.

import { iconFor, iconSvg, onIcons } from './icons.js';
import { ZERO_DB, faderToDb, dbToFader, formatDb } from './mixer.js';
import { COLORS, soloAddress } from './model.js';
import { sendAddress } from './params.js';
import { createStripSections } from './strip-sections.js';
import { fineFactor, doubleTap, TAP_SLOP_PX } from './controls.js';
import { srRange, FADER_STEPS_DB, nearestStep } from './a11y.js';
import { haptic } from './haptics.js';

const FADER_MARKS = [10, 5, 0, -5, -10, -20, -30, -50, -Infinity];
const METER_FLOOR = -60;
const PEAK_HOLD_MS = 1200;
const METER_HTML = '<div class="meter" aria-hidden="true"><div class="meter-cover"></div><div class="meter-peak"></div></div>';
const PROC = [
  { key: 'gate', tab: 'gate', addr: 'gate/on', text: 'G', name: 'Gate' },
  { key: 'dyn', tab: 'dyn', addr: 'dyn/on', text: 'C', name: 'Compressore' },
  { key: 'eqBands', tab: 'eq', addr: 'eq/on', text: 'EQ', name: 'EQ' },
];

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

// --- meter -------------------------------------------------------------------

const meterRegistry = new Set();

export function startMeterLoop(mixer) {
  // Il mixer manda i meter ~20 volte al secondo: si scrive nel DOM solo ciò che è cambiato davvero
  // (posizioni arrotondate a 1/200), così i fotogrammi restano liberi per i fader.
  const frame = () => {
    const now = performance.now();
    for (const m of meterRegistry) {
      if (!m.el.isConnected) continue;
      const db = mixer.meters[m.index];
      const pos = Math.round(clamp((db - METER_FLOOR) / -METER_FLOOR) * 200) / 200;
      if (pos !== m.pos) {
        m.pos = pos;
        m.cover.style.transform = `scaleY(${1 - pos})`;
      }
      if (pos >= m.peak || now - m.peakTime > PEAK_HOLD_MS) {
        m.peakTime = now;
        if (pos !== m.peak) {
          m.peak = pos;
          m.peakEl.style.transform = `translateY(${(1 - pos) * 100}%)`;
        }
        const clip = db >= -0.5;
        if (clip !== m.clip) {
          m.clip = clip;
          m.peakEl.classList.toggle('clip', clip);
        }
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function registerMeter(el, index) {
  meterRegistry.add({
    el,
    index,
    cover: el.querySelector('.meter-cover'),
    peakEl: el.querySelector('.meter-peak'),
    pos: -1,
    peak: -1,
    peakTime: 0,
    clip: false,
  });
}

/** Meter singolo (indice in /meters/1) aggiornato dal ciclo comune: usato dalla pagina Meter. */
export function createMeter(index) {
  const holder = document.createElement('div');
  holder.innerHTML = METER_HTML;
  const el = holder.firstChild;
  registerMeter(el, index);
  return el;
}

// --- trascinamento generico (fader e pan) --------------------------------------

export function draggable(el, { getValue, setValue, axis, length, reset, onGrab = () => {}, onRelease = () => {} }) {
  let start = null;
  // i movimenti arrivano anche a 120-240 al secondo: si applica solo l'ultimo di ogni fotogramma
  let next = null;
  let raf = 0;
  const tap = doubleTap();
  const apply = () => {
    raf = 0;
    if (next !== null) setValue(next);
    next = null;
  };
  const along = e => (axis === 'y' ? -e.clientY : e.clientX);
  const across = e => (axis === 'y' ? e.clientX : e.clientY);
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (tap.down(e)) return setValue(reset);
    el.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, at: along(e), side: across(e), v: getValue(), len: length(), slop: e.pointerType === 'mouse' ? 0 : TAP_SLOP_PX, moved: false };
    el.classList.add('dragging');
    onGrab();
  });
  el.addEventListener('pointermove', e => {
    if (!start) return;
    const pos = along(e);
    if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < start.slop) return;
    start.moved = true;
    const fine = e.shiftKey ? 0.2 : fineFactor(Math.abs(across(e) - start.side));
    // movimento relativo: cambiando la finezza a metà corsa il valore non salta
    start.v = clamp(start.v + ((pos - start.at) / start.len) * fine);
    start.at = pos;
    el.classList.toggle('fine', fine < 1);
    next = start.v;
    raf ||= requestAnimationFrame(apply);
  });
  const end = e => {
    if (!start) return;
    if (raf) {
      cancelAnimationFrame(raf);
      apply();
    }
    tap.up(e, start.moved);
    start = null;
    el.classList.remove('dragging', 'fine');
    onRelease();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => setValue(reset));
  el.addEventListener('wheel', e => {
    e.preventDefault();
    setValue(clamp(getValue() - Math.sign(e.deltaY) * (e.shiftKey ? 0.002 : 0.01)));
  }, { passive: false });
  el.addEventListener('keydown', e => {
    const steps = { ArrowUp: 0.01, ArrowRight: 0.01, ArrowDown: -0.01, ArrowLeft: -0.01, PageUp: 0.1, PageDown: -0.1 };
    if (e.key in steps) setValue(clamp(getValue() + steps[e.key]));
    else if (e.key === 'Home') setValue(reset);
    else return;
    e.preventDefault();
  });
}

/**
 * Tocco e pressione lunga sullo stesso pulsante: un tocco fa onTap, tenendo premuto (senza muovere il dito,
 * così scorrere la pagina non fa niente) fa onLong con uno scatto aptico; anche il doppio tocco fa onLong.
 * Per riconoscere il doppio tocco, il tocco singolo col dito o col mouse aspetta un attimo (DOUBLE_MS);
 * da tastiera (Invio) è immediato. Maiusc+Invio, F2 o il tasto menu = pressione lunga.
 */
const DOUBLE_MS = 260;
export function pressAndHold(el, { onTap, onLong, ms = 500 }) {
  let timer = 0, start = null, fired = false, pending = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; start = null; el.classList.remove('pressing'); };
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    fired = false;
    start = { x: e.clientX, y: e.clientY };
    el.classList.add('pressing');
    timer = setTimeout(() => { fired = true; cancel(); haptic(true); onLong(); }, ms);
  });
  el.addEventListener('pointermove', e => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); // sta scorrendo
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('click', e => {
    if (fired) { fired = false; e.preventDefault(); return; } // il clic che chiude la pressione lunga
    if (pending) { clearTimeout(pending); pending = 0; haptic(true); onLong(); return; } // doppio tocco
    if (e.detail === 0) { onTap(e); return; } // tastiera o screen reader: subito
    pending = setTimeout(() => { pending = 0; onTap(e); }, DOUBLE_MS);
  });
  el.addEventListener('dblclick', e => e.preventDefault()); // lo gestisce il clic qui sopra
  el.addEventListener('keydown', e => {
    if (e.key === 'F2' || e.key === 'ContextMenu' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault();
      onLong();
    }
  });
}

// --- channel strip -----------------------------------------------------------

function panLabel(v) {
  const p = Math.round((v - 0.5) * 200);
  return p === 0 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.abs(p)}`;
}

export function applyColor(el, index) {
  const c = COLORS[index] ?? COLORS[0];
  el.style.setProperty('--strip-color', c.hex);
  el.classList.toggle('inverted', c.inverted);
  // 'Spento' e 'Bianco' non distinguono il canale: nessun filo colorato sotto il nome (css/ottava.css)
  el.classList.toggle('no-color', c.hex === '#3a3d44' || c.hex === '#e5e7eb');
}

/**
 * Crea una channel strip. Se la strip ha mandate, el.setSend(n) collega il fader alla mandata n
 * ("sends on fader"); el.setSend(null) lo riporta al fader principale.
 */
/** Le tacche della scala del fader (+10 … -∞), uguali per tutte le strip. */
export function faderMarks() {
  return FADER_MARKS.map(db => {
    const pos = dbToFader(db);
    const text = Number.isFinite(db) ? (db > 0 ? `+${db}` : `${db}`) : '-∞';
    return `<span class="mark${db === 0 ? ' zero' : ''}${[10, 0, -10, -30, -Infinity].includes(db) ? ' major' : ''}" style="--p:${pos}">${text}</span>`;
  }).join('');
}

export function createStrip(mixer, strip, { onEdit, onProcess, editable, links = null }) {
  const el = document.createElement('div');
  el.className = `strip strip-${strip.group}`;
  el.dataset.id = strip.id;
  // per gli screen reader ogni strip è un gruppo col nome del canale
  el.setAttribute('role', 'group');

  const marks = faderMarks();

  el.innerHTML = `
    <button class="scribble" type="button" title="Tocca per le impostazioni del canale; tieni premuto o tocca due volte per nome e colore"></button>
    <div class="proc">${PROC.filter(p => strip[p.key]).map(p =>
      `<button class="proc-btn" type="button" data-tab="${p.tab}" data-addr="${p.addr}" data-name="${p.name}">${p.text}</button>`).join('')}</div>
    ${strip.pan
      ? `<div class="pan">
           <div class="pan-track"><div class="pan-fill"></div></div><span class="pan-val" aria-hidden="true">C</span>
         </div>`
      : '<div class="pan pan-none"></div>'}
    <div class="fader-area">
      <div class="meters">${strip.meters.map(() => METER_HTML).join('')}${strip.linkMeter !== undefined ? METER_HTML.replace('"meter"', '"meter link-only"') : ''}</div>
      <div class="fader">
        <div class="fader-scale" aria-hidden="true">${marks}</div>
        <div class="fader-slot"></div>
        <div class="fader-cap"></div>
      </div>
    </div>
    <div class="db" aria-hidden="true"><span class="db-val">-∞</span></div>
    <div class="buttons">
      ${strip.solo ? '<button class="solo" type="button" aria-pressed="false" title="Solo">S</button>' : ''}
      <button class="mute" type="button" aria-pressed="false" title="Mute">M</button>
    </div>
    <span class="label" aria-hidden="true">${strip.label}</span>`;

  const $ = sel => el.querySelector(sel);
  const base = strip.base;
  // sezioni in miniatura (preamp, gate, compressore, EQ, mandate): visibili secondo la "Vista"
  $('.proc').after(createStripSections(mixer, strip, { onProcess }));

  // Nome e colore. Il nome va anche nelle etichette lette dagli screen reader ("Mute Voce 1"…).
  const scribble = $('.scribble');
  const nameFor = [];
  const channelName = () => {
    const name = mixer.get(`${base}/config/name`);
    const label = links?.isLinked(strip) ? links.pairLabel(strip) : strip.label;
    return name && name !== strip.label ? `${name} (${label})` : label;
  };
  const renderNames = () => {
    const n = channelName();
    el.setAttribute('aria-label', n);
    scribble.setAttribute('aria-label', editable ? `Impostazioni di ${n}` : `Nome e colore: ${n}`);
    if (editable) scribble.setAttribute('aria-description', 'Tieni premuto per nome e colore');
    nameFor.forEach(f => f(n));
  };
  // nome con l'icona dello strumento davanti (icons.js: dal nome o scelta a mano)
  const renderScribble = () => {
    const name = mixer.get(`${base}/config/name`) || strip.label;
    const icon = iconFor(strip.id, name);
    scribble.innerHTML = icon ? iconSvg(icon) : '';
    const text = document.createElement('span');
    text.className = 'scribble-name';
    text.textContent = name;
    scribble.append(text);
    scribble.classList.toggle('has-icon', !!icon);
  };
  mixer.on(`${base}/config/name`, () => {
    renderScribble();
    renderNames();
  });
  onIcons(renderScribble);
  renderScribble();
  mixer.on(`${base}/config/color`, c => applyColor(el, c));
  applyColor(el, 0);
  // tocco: impostazioni del canale; tenendo premuto: nome, colore e icona.
  // In basso resta solo l'etichetta del canale: lì il dito scorre la pagina senza aprire niente.
  pressAndHold(scribble, { onTap: () => (editable ? onProcess(strip) : onEdit(strip)), onLong: () => onEdit(strip) });
  // Canale che suona dal ritorno USB del computer invece che dall'ingresso: segnalato sulla strip.
  if (strip.source) mixer.on(`${base}/preamp/rtnsw`, usb => el.classList.toggle('usb-source', !!usb));

  // Pulsanti Gate / Comp / EQ: accesi se attivi, aprono il pannello di elaborazione.
  el.querySelectorAll('.proc-btn').forEach(btn => {
    const addr = `${base}/${btn.dataset.addr}`;
    const describe = n => btn.setAttribute('aria-label',
      `${btn.dataset.name} ${mixer.get(addr) ? 'attivo' : 'spento'}, ${n}: apri`);
    nameFor.push(describe);
    mixer.on(addr, on => {
      btn.classList.toggle('active', !!on);
      describe(channelName());
    });
    btn.addEventListener('click', () => onProcess(strip, btn.dataset.tab));
  });
  const label = $('.label');

  // Fader
  const fader = $('.fader');
  const cap = $('.fader-cap');
  const dbText = $('.db-val');
  let faderAddr = null;
  let offFader = null;
  let faderWhat = 'Fader';
  const faderSr = srRange(fader, {
    label: `Fader ${strip.label}`,
    steps: FADER_STEPS_DB.length - 1,
    index: () => nearestStep(FADER_STEPS_DB, faderToDb(mixer.get(faderAddr, 0))),
    pick: i => faderAddr && mixer.set(faderAddr, dbToFader(FADER_STEPS_DB[i])),
    text: () => (faderAddr ? `${formatDb(faderToDb(mixer.get(faderAddr, 0)))} dB` : 'non disponibile'),
    detents: [0, FADER_STEPS_DB.indexOf(0)], // vibrazione decisa a -∞ e a 0 dB
  });
  const faderLabel = n => faderSr.setLabel(`${faderWhat}, ${n}`);
  nameFor.push(faderLabel);
  const showFader = v => {
    cap.style.setProperty('--v', v);
    const db = formatDb(faderToDb(v));
    if (dbText.textContent !== db) dbText.textContent = db;
    faderSr.sync();
  };
  const bindFader = (address, what = 'Fader') => {
    offFader?.();
    faderAddr = address;
    faderWhat = what;
    faderLabel(channelName());
    offFader = address ? mixer.on(address, showFader) : null;
    if (!address) showFader(0);
  };
  bindFader(strip.fader);
  if (strip.sends) {
    el.setSend = n => {
      const available = n === null || n <= strip.sends;
      el.classList.toggle('send-mode', n !== null && available);
      el.classList.toggle('send-na', !available);
      bindFader(n === null ? strip.fader : available ? sendAddress(strip, n) : null,
        n === null ? 'Fader' : `Mandata ${n <= 6 ? `Bus ${n}` : `FX ${n - 6}`}`);
    };
  }
  draggable(fader, {
    axis: 'y',
    reset: ZERO_DB,
    // misure come le vede il dito (anche con l'interfaccia ingrandita)
    length: () => fader.getBoundingClientRect().height - cap.getBoundingClientRect().height,
    getValue: () => mixer.get(faderAddr, 0),
    setValue: v => faderAddr && mixer.set(faderAddr, v),
    // mentre il dito è sul fader, i valori in arrivo dal mixer (in ritardo) non lo fanno saltare indietro
    onGrab: () => faderAddr && mixer.hold(faderAddr),
    onRelease: () => faderAddr && mixer.release(faderAddr),
  });

  // Pan (in link stereo diventa il bilanciamento della coppia)
  const linked = () => !!links?.isLinked(strip);
  let renderPan = () => {};
  if (strip.pan) {
    const pan = $('.pan');
    const panAddr = `${base}/mix/pan`;
    const getPan = () => (linked() ? links.balance(strip) : mixer.get(panAddr, 0.5));
    const panSpeech = v => {
      const p = Math.round((v - 0.5) * 200);
      return p === 0 ? 'al centro' : `${Math.abs(p)} a ${p < 0 ? 'sinistra' : 'destra'}`;
    };
    const panSr = srRange(pan, {
      label: `Pan ${strip.label}`,
      steps: 40, // scatti del 5%
      index: () => Math.round(getPan() * 40),
      pick: i => (linked() ? links.setBalance(strip, i / 40) : mixer.set(panAddr, i / 40)),
      text: () => panSpeech(getPan()),
      detents: [20], // vibrazione decisa al centro
    });
    nameFor.push(n => panSr.setLabel(`${linked() ? 'Bilanciamento' : 'Pan'}, ${n}`));
    renderPan = () => {
      const v = getPan();
      pan.style.setProperty('--pan', v);
      $('.pan-val').textContent = linked() ? `BAL ${panLabel(v)}` : panLabel(v);
      panSr.sync();
    };
    mixer.on(panAddr, renderPan);
    const partner = links?.pair(strip);
    if (partner) mixer.on(`${(partner.a === strip ? partner.b : partner.a).base}/mix/pan`, renderPan);
    renderPan();
    draggable(pan, {
      axis: 'x',
      reset: 0.5,
      length: () => pan.getBoundingClientRect().width * 1.5,
      getValue: getPan,
      setValue: v => (linked() ? links.setBalance(strip, v) : mixer.set(panAddr, v)),
    });
  }

  // Link stereo: la strip dispari rappresenta la coppia, quella pari viene nascosta.
  if (links?.pair(strip)) {
    const updateLink = () => {
      const on = linked();
      el.classList.toggle('linked', on && links.isPrimary(strip));
      el.classList.toggle('linked-hidden', on && !links.isPrimary(strip));
      label.textContent = on ? links.pairLabel(strip) : strip.label;
      renderPan();
      renderNames();
    };
    links.onChange(updateLink);
    updateLink();
  }

  // Mute (mix/on = 0 significa canale spento)
  const mute = $('.mute');
  const onAddr = strip.on;
  nameFor.push(n => mute.setAttribute('aria-label', `Mute ${n}`));
  mixer.on(onAddr, on => {
    mute.classList.toggle('active', !on);
    mute.setAttribute('aria-pressed', String(!on));
    el.classList.toggle('muted', !on);
  });
  mute.addEventListener('click', () => mixer.set(onAddr, mixer.get(onAddr, 1) ? 0 : 1, 'i'));

  // Solo
  if (strip.solo) {
    const solo = $('.solo');
    const soloAddr = soloAddress(strip);
    nameFor.push(n => solo.setAttribute('aria-label', `Solo ${n}`));
    mixer.on(soloAddr, v => {
      solo.classList.toggle('active', !!v);
      solo.setAttribute('aria-pressed', String(!!v));
    });
    solo.addEventListener('click', () => mixer.set(soloAddr, mixer.get(soloAddr, 0) ? 0 : 1, 'i'));
  }

  el.querySelectorAll('.meter').forEach((m, i) => registerMeter(m, [...strip.meters, strip.linkMeter][i]));
  renderNames();
  return el;
}
