// Cartelle dei layer (come i "summing stack" di Logic): nella pagina dei canali i canali di un layer si
// raccolgono in una sola strip con un volume unico che li muove tutti insieme, mantenendo le differenze
// tra loro. Toccando il nome la cartella si apre e mostra le singole strip subito dopo.
// Non è un bus né un DCA: non ha effetti né un'uscita propria, alza e abbassa i fader dei canali.

import { draggable, faderMarks, pressAndHold } from './ui.js';
import { faderToDb, dbToFader, formatDb, ZERO_DB } from './mixer.js';
import { soloAddress } from './model.js';
import { sendAddress } from './params.js';
import { haptic } from './haptics.js';
import { t } from './i18n.js';

const OPEN_KEY = 'airdesk.stacksOpen';
const MAX_DB = 10;
const METER_FLOOR = -60;
const FOLDER_SVG = '<svg class="ch-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2h8.8A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';

const loadOpen = () => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')); } catch { return new Set(); } };
const saveOpen = set => { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...set])); } catch { /* niente storage */ } };

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

/**
 * Sposta tutti i fader di `delta` dB rispetto ai valori di partenza (`from`, posizioni 0-1).
 * Chi è a -∞ resta a -∞; nessuno supera +10 dB. Restituisce le nuove posizioni.
 */
export function shiftFaders(from, target) {
  const top = Math.max(...from);
  if (top <= 0) return from.map(() => target); // tutti a -∞: partono insieme
  if (target <= 0) return from.map(() => 0);
  const delta = faderToDb(target) - faderToDb(top);
  return from.map(v => {
    if (v <= 0) return 0;
    const db = Math.min(MAX_DB, faderToDb(v) + delta);
    return db <= -90 ? 0 : dbToFader(db);
  });
}

/**
 * Quali layer diventano cartelle e con quali canali: un canale sta in una cartella sola (la prima),
 * solo ingressi e bus, tutti dello stesso gruppo del primo; servono almeno due canali.
 */
export function planStacks(layers, byId, links = null) {
  const taken = new Set();
  const plan = [];
  for (const l of layers) {
    if (l.folder === false) continue;
    const members = l.strips.map(id => byId.get(id))
      .filter(s => s && ['input', 'bus'].includes(s.group) && !(links?.isLinked(s) && !links.isPrimary(s)) && !taken.has(s.id));
    const group = members[0]?.group;
    const same = members.filter(s => s.group === group);
    if (same.length < 2) continue;
    same.forEach(s => taken.add(s.id));
    plan.push({ layer: l, group, members: same });
  }
  return plan;
}

export function createStacks({ mixer, strips, stripEls, stripsEl, links, onEditLayer }) {
  const byId = new Map(strips.map(s => [s.id, s]));
  const order = strips.filter(s => s.group !== 'main').map(s => s.id); // ordine di partenza delle strip
  const open = loadOpen();
  let stacks = [];
  let send = null;
  const nameOf = s => mixer.get(`${s.base}/config/name`) || s.label;

  function build({ layer, group, members }) {
    const el = h('div', `strip strip-stack strip-${group}`);
    el.dataset.stack = layer.id;
    el.setAttribute('role', 'group');
    el.innerHTML = `
      <button class="scribble stack-toggle" type="button" aria-expanded="false"><span class="scribble-name" translate="no"></span><span class="stack-chev" aria-hidden="true">›</span></button>
      <ul class="stack-list" aria-hidden="true"></ul>
      <div class="pan pan-none"></div>
      <div class="fader-area">
        <div class="meters"><div class="meter" aria-hidden="true"><div class="meter-cover"></div><div class="meter-peak"></div></div></div>
        <div class="fader" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100">
          <div class="fader-scale" aria-hidden="true">${faderMarks()}</div>
          <div class="fader-slot"></div>
          <div class="fader-cap"></div>
        </div>
      </div>
      <div class="db" aria-hidden="true"><span class="db-val">-∞</span></div>
      <div class="buttons">
        <button class="solo" type="button" aria-pressed="false">S</button>
        <button class="mute" type="button" aria-pressed="false">M</button>
      </div>
      <span class="label stack-edit" aria-hidden="true"></span>`;
    const $ = s => el.querySelector(s);
    const name = layer.name;
    $('.scribble-name').textContent = name;
    $('.stack-edit').innerHTML = FOLDER_SVG; // SVG fisso, non dati dell'utente
    $('.stack-edit').append(` ${members.length} ${t('canali')}`);
    el.setAttribute('aria-label', `${t('Cartella')} ${name}`);
    const list = $('.stack-list');
    const renderList = () => list.replaceChildren(...members.map(s => h('li', null, nameOf(s))));
    renderList();

    const addr = s => (send === null ? s.fader : s.sends && send <= s.sends ? sendAddress(s, send) : null);
    const live = () => members.filter(addr);
    const values = () => live().map(s => mixer.get(addr(s), 0));
    const cap = $('.fader-cap'), dbText = $('.db-val'), fader = $('.fader');
    const draw = () => {
      const vs = values();
      const v = vs.length ? Math.max(...vs) : 0;
      cap.style.setProperty('--v', v);
      const db = formatDb(faderToDb(v));
      dbText.textContent = db;
      fader.setAttribute('aria-valuenow', String(Math.round(v * 100)));
      fader.setAttribute('aria-valuetext', `${db} dB`);
      const muted = members.every(s => !mixer.get(s.on, 1));
      $('.mute').classList.toggle('active', muted);
      $('.mute').setAttribute('aria-pressed', String(muted));
      el.classList.toggle('muted', muted);
      const soloed = members.some(s => s.solo && mixer.get(soloAddress(s), 0));
      $('.solo').classList.toggle('active', soloed);
      $('.solo').setAttribute('aria-pressed', String(soloed));
    };
    fader.setAttribute('aria-label', `${t('Volume della cartella')} ${name}`);
    $('.mute').setAttribute('aria-label', `Mute ${name}`);
    $('.solo').setAttribute('aria-label', `Solo ${name}`);

    // volume unico: sposta tutti i fader dello stesso numero di dB rispetto a dove erano quando l'hai preso
    let snap = null;
    const apply = target => {
      const ms = snap?.members ?? live();
      const from = snap?.from ?? ms.map(s => mixer.get(addr(s), 0));
      const was = Math.max(0, ...values());
      if (Math.abs(target - ZERO_DB) < 0.008) target = ZERO_DB;
      if ((was - ZERO_DB) * (target - ZERO_DB) < 0 || (target === ZERO_DB && was !== ZERO_DB)) haptic(true);
      shiftFaders(from, target).forEach((v, i) => mixer.set(addr(ms[i]), v));
      draw();
    };
    draggable(fader, {
      axis: 'y',
      reset: ZERO_DB,
      length: () => fader.getBoundingClientRect().height - cap.getBoundingClientRect().height,
      getValue: () => Math.max(0, ...values()),
      setValue: apply,
      onGrab: () => {
        const ms = live();
        snap = { members: ms, from: ms.map(s => mixer.get(addr(s), 0)) };
        ms.forEach(s => mixer.hold(addr(s)));
      },
      onRelease: () => { snap?.members.forEach(s => mixer.release(addr(s))); snap = null; },
    });
    $('.mute').addEventListener('click', () => {
      const anyOn = members.some(s => mixer.get(s.on, 1));
      members.forEach(s => mixer.set(s.on, anyOn ? 0 : 1, 'i'));
      haptic(true);
    });
    $('.solo').addEventListener('click', () => {
      const anySolo = members.some(s => s.solo && mixer.get(soloAddress(s), 0));
      members.filter(s => s.solo).forEach(s => mixer.set(soloAddress(s), anySolo ? 0 : 1, 'i'));
      haptic(true);
    });
    // tocco: apre/chiude la cartella; tenendo premuto: modifica il layer (come il nome dei canali)
    $('.stack-toggle').setAttribute('aria-description', t('Tieni premuto per modificare il layer'));
    pressAndHold($('.stack-toggle'), {
      onTap: () => {
        if (open.has(layer.id)) open.delete(layer.id); else open.add(layer.id);
        saveOpen(open);
        haptic();
        paint();
      },
      onLong: () => onEditLayer(layer.id),
    });
    const offs = [];
    for (const s of members) {
      offs.push(mixer.on(s.fader, draw), mixer.on(s.on, draw), mixer.on(`${s.base}/config/name`, renderList));
      if (s.solo) offs.push(mixer.on(soloAddress(s), draw));
    }
    // meter: il più alto dei canali, solo se la cartella si vede
    const meterCover = $('.meter-cover'), meterPeak = $('.meter-peak');
    let peak = 0, peakAt = 0;
    const meterTick = () => {
      if (!el.offsetParent) return;
      const db = Math.max(-128, ...members.flatMap(s => s.meters.map(i => mixer.meters[i] ?? -128)));
      const pos = Math.min(1, Math.max(0, (db - METER_FLOOR) / -METER_FLOOR));
      meterCover.style.transform = `scaleY(${1 - pos})`;
      const now = performance.now();
      if (pos >= peak || now - peakAt > 1200) { peak = pos; peakAt = now; meterPeak.style.transform = `translateY(${(1 - pos) * 100}%)`; }
      meterPeak.classList.toggle('clip', db >= -0.5);
    };
    const timer = setInterval(meterTick, 50);
    draw();
    return {
      el, layer, members, draw,
      destroy() { clearInterval(timer); offs.forEach(off => off?.()); el.remove(); },
    };
  }

  // classi e posizione: la cartella prende il posto del primo canale; aperta, i canali la seguono
  function paint() {
    const inStack = new Map();
    for (const st of stacks) {
      const isOpen = open.has(st.layer.id);
      st.el.classList.toggle('stack-open', isOpen);
      st.el.querySelector('.stack-toggle').setAttribute('aria-expanded', String(isOpen));
      st.members.forEach((s, i) => inStack.set(s.id, { st, isOpen, last: i === st.members.length - 1 }));
    }
    for (const [id, el] of stripEls) {
      const m = inStack.get(id);
      el.classList.toggle('in-stack', !!m);
      el.classList.toggle('stack-shown', !!m?.isOpen);
      el.classList.toggle('stack-last', !!m?.last);
    }
    // ordine nel contenitore (la pagina del layer usa il suo ordine con CSS, qui conta il DOM)
    const others = [...stripsEl.children].filter(c => !c.dataset.id && !c.dataset.stack);
    const seq = [];
    const placed = new Set();
    for (const id of order) {
      if (placed.has(id)) continue;
      const m = inStack.get(id);
      if (m) {
        seq.push(m.st.el);
        for (const s of m.st.members) { seq.push(stripEls.get(s.id)); placed.add(s.id); }
      } else {
        seq.push(stripEls.get(id));
        placed.add(id);
      }
    }
    seq.forEach(el => el && stripsEl.append(el));
    others.forEach(el => stripsEl.append(el));
    requestAnimationFrame(() => import('./view.js').then(v => v.alignFaders?.()));
  }

  return {
    /** Ridisegna le cartelle dai layer (dopo ogni modifica dei layer). */
    refresh(layers) {
      stacks.forEach(st => st.destroy());
      stacks = planStacks(layers, byId, links).map(build);
      for (const id of [...open]) if (!stacks.some(st => st.layer.id === id)) open.delete(id);
      saveOpen(open);
      paint();
    },
    /** "Fader su mandata": le cartelle regolano le mandate dei loro canali. */
    setSend(n) { send = n; stacks.forEach(st => st.draw()); },
  };
}
