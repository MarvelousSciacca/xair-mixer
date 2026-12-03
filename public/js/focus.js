// Modalità Focus: la pianta del palco. Ogni strumento è un'icona messa dove sta sul palco e collegata a
// un canale (si apre il suo pannello) o a un layer (si apre la pagina del layer). In "Modifica" si
// aggiungono, si spostano trascinandoli (o con le frecce) e si cambiano. Fuori da "Modifica":
// - lo strumento si illumina quando il suo canale suona (più è forte, più si accende);
// - M e S sotto l'icona: mute e solo senza aprire niente;
// - un tocco apre in basso la barra del volume (fader grande, M, S, "Apri canale"); i layer si aprono subito.
// Si collegano ingressi, bus (spie e in-ear), Main LR e DCA. Resta su questo dispositivo.

import { ICONS, iconSvg, iconName, guessIcon } from './icons.js';
import { haptic } from './haptics.js';
import { announce } from './a11y.js';
import { t } from './i18n.js';
import { ask } from './dialogs.js';
import { faderToDb, dbToFader, formatDb, ZERO_DB } from './mixer.js';
import { soloAddress } from './model.js';

const KEY = 'airdesk.stage';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const uid = () => Math.random().toString(36).slice(2, 9);

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

export function loadStage(storage = localStorage) {
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? '{}');
    return { items: Array.isArray(v.items) ? v.items.filter(i => i && i.id && ICONS.some(x => x[0] === i.icon)) : [] };
  } catch { return { items: [] }; }
}
function saveStage(stage, storage = localStorage) {
  try { storage.setItem(KEY, JSON.stringify(stage)); } catch { /* non disponibile */ }
}

// zone del palco (x, y da 0 a 1; y = 0 fondo palco, 1 bordo verso il pubblico)
const ZONES = [
  [['kick', 'snare', 'tom', 'hihat', 'cymbal', 'drums', 'perc'], 0.5, 0.2],
  [['bass'], 0.22, 0.32],
  [['guitar', 'acoustic', 'amp'], 0.78, 0.46],
  [['keys', 'piano', 'synth', 'organ'], 0.16, 0.58],
  [['sax', 'trumpet', 'trombone', 'flute', 'violin', 'accordion'], 0.84, 0.62],
  [['mic', 'choir'], 0.5, 0.76],
  [['playback', 'dj', 'laptop', 'click', 'line', 'talk'], 0.9, 0.14],
  [['wedge', 'iem'], 0.5, 0.95],
  [['speaker'], 0.05, 0.95],
];
const zoneOf = icon => ZONES.find(z => z[0].includes(icon)) ?? [[], 0.5, 0.5];

// posto libero più vicino a quello voluto (gli strumenti non si sovrappongono)
// gap: distanza minima in larghezza e altezza del palco (dipende dalla forma dello schermo)
function freeSpot(items, want, [GAP_X, GAP_Y] = [0.095, 0.15]) {
  const busy = p => items.some(i => Math.abs(i.x - p.x) < GAP_X && Math.abs(i.y - p.y) < GAP_Y);
  for (let r = 0; r < 12; r++) {
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1], [0, -1], [2, 0], [-2, 0], [2, 1], [-2, 1]]) {
      const p = { x: clamp(want.x + dx * GAP_X * (r + 1) * (dx || dy ? 1 : 0), 0.06, 0.94), y: clamp(want.y + dy * GAP_Y * (r + 1), 0.1, 0.9) };
      if (!busy(p)) return p;
    }
  }
  return { x: clamp(want.x, 0.06, 0.94), y: clamp(want.y, 0.1, 0.9) };
}

/** Strumenti di partenza dai canali con un nome riconoscibile (Cassa, Basso, Voce 1…). */
export function stageFromChannels(strips, nameOf, links = null, aspect = 1.6) {
  // aspect = larghezza / altezza del palco: in verticale (telefono) gli strumenti si distanziano di più in
  // larghezza e meno in altezza, così vanno su più righe invece di accavallarsi
  const gap = aspect >= 1 ? [0.095, 0.18] : [Math.min(0.2, 0.095 / aspect * 0.9), Math.max(0.07, 0.15 * aspect)];
  const items = [];
  const perZone = new Map();
  for (const s of strips) {
    const input = s.group === 'input' && (s.headamp || s.id === 'aux');
    const output = s.group === 'main' || s.id.startsWith('bus'); // Main e bus (spie, in-ear)
    if (!input && !output) continue;
    if (links?.isLinked(s) && !links.isPrimary(s)) continue; // la coppia stereo è uno strumento solo
    const name = nameOf(s);
    const icon = guessIcon(name) ?? (s.group === 'main' ? 'speaker' : null);
    if (!icon || (output && !['wedge', 'iem', 'speaker'].includes(icon))) continue;
    const zone = zoneOf(icon);
    const n = perZone.get(zone) ?? 0;
    perZone.set(zone, n + 1);
    // nella stessa zona si allargano a destra e a sinistra; se il posto è occupato si cerca il più vicino libero
    const side = n % 2 ? 1 : -1;
    const want = { x: zone[1] + side * Math.ceil(n / 2) * gap[0], y: zone[2] };
    const spot = freeSpot(items, want, gap);
    items.push({ id: uid(), icon, name, ...spot, target: { type: 'strip', id: s.id } });
  }
  return items;
}

/**
 * strips/links/mixer: il mixer; editor: pannello dei canali; layers: { list(), show via onLayer(id) }.
 */
export function createFocus({ mixer, strips, links, editor, layers, onLayer }) {
  const stage = loadStage();
  const byId = new Map(strips.map(s => [s.id, s]));
  const nameOf = s => mixer.get(`${s.base}/config/name`) || s.label;
  let editing = false;
  // scelta multipla: si tiene premuto uno strumento, poi si toccano gli altri
  const picked = new Set();
  const picking = () => picked.size > 0;

  const root = h('div', 'focus-view');
  root.hidden = true;
  root.innerHTML = `
    <header class="topbar focus-head">
      <div class="brand">Focus <span>Palco</span></div>
      <div class="spacer"></div>
      <button class="btn ghost focus-add" type="button" hidden>+ Strumento</button>
      <button class="toggle focus-edit" type="button" aria-pressed="false">Modifica</button>
      <button class="btn ghost focus-exit" type="button">Esci</button>
      <span class="focus-picked value" aria-live="polite" hidden></span>
      <button class="btn ghost focus-all" type="button" hidden>Tutti</button>
      <button class="btn danger focus-delete" type="button" hidden>Elimina</button>
      <button class="btn focus-done" type="button" hidden>Fine</button>
    </header>
    <div class="stage-wrap">
      <div class="stage" role="group" aria-label="Palco">
        <span class="stage-edge stage-back" aria-hidden="true">Fondo palco</span>
        <span class="stage-edge stage-front" aria-hidden="true">Pubblico</span>
        <div class="stage-items"></div>
        <div class="stage-empty" hidden>
          <p>Disegna il tuo palco: metti ogni strumento al suo posto e collegalo a un canale o a un layer. Poi un tocco sullo strumento lo apre.</p>
          <div class="stage-empty-actions">
            <button class="btn focus-auto" type="button">Crea dai nomi dei canali</button>
            <button class="btn ghost focus-first" type="button">+ Strumento</button>
          </div>
        </div>
      </div>
    </div>
    <p class="focus-tip" aria-live="polite"></p>`;
  document.body.append(root);
  const $ = s => root.querySelector(s);
  const list = $('.stage-items');
  const stageEl = $('.stage');

  const save = () => saveStage(stage);
  const targetLabel = it => {
    if (it.target?.type === 'strip') { const s = byId.get(it.target.id); return s ? (links?.isLinked(s) ? links.pairLabel(s) : s.label) : ''; }
    if (it.target?.type === 'layer') { const l = layers.list().find(x => x.id === it.target.id); return l ? `${t('Layer')} ${l.name}` : ''; }
    return t('Non collegato');
  };

  // --- disegno ------------------------------------------------------------------------------------
  function render() {
    for (const id of picked) if (!stage.items.some(i => i.id === id)) picked.delete(id);
    list.replaceChildren(...stage.items.map(itemEl));
    chrome();
  }
  // tutto tranne gli strumenti: intestazione, suggerimento, segni della scelta multipla
  function chrome() {
    const many = picking();
    $('.stage-empty').hidden = stage.items.length > 0;
    $('.focus-add').hidden = !editing || many;
    $('.focus-edit').hidden = many;
    $('.focus-exit').hidden = many;
    for (const c of ['.focus-picked', '.focus-all', '.focus-delete', '.focus-done']) $(c).hidden = !many;
    $('.focus-picked').textContent = `${picked.size} ${t(picked.size === 1 ? 'selezionato' : 'selezionati')}`;
    $('.focus-all').hidden = !many || picked.size === stage.items.length;
    $('.focus-edit').setAttribute('aria-pressed', String(editing));
    root.classList.toggle('editing', editing);
    root.classList.toggle('picking', many);
    for (const w of list.querySelectorAll('.stage-item')) {
      const on = picked.has(w.dataset.id);
      w.classList.toggle('picked', on);
      const b = w.querySelector('.stage-hit');
      if (many) b.setAttribute('aria-pressed', String(on)); else b.removeAttribute('aria-pressed');
    }
    $('.focus-tip').textContent = many
      ? t('Tocca altri strumenti per sceglierli; trascinane uno per spostarli insieme.')
      : editing
        ? t('Trascina gli strumenti dove stanno sul palco; toccane uno per cambiarlo, tieni premuto per sceglierne più di uno.')
        : stage.items.length ? t('Tocca uno strumento per il suo volume; M e S sull’icona per mute e solo.') : '';
  }
  function togglePick(it) {
    if (picked.has(it.id)) picked.delete(it.id); else picked.add(it.id);
    haptic();
    chrome();
  }
  function startPicking(it) {
    if (!editing) { editing = true; select(null); }
    picked.add(it.id);
    haptic(true);
    chrome();
    announce(t('Scelta multipla: tocca altri strumenti per sceglierli.'));
  }
  function stopPicking() {
    picked.clear();
    chrome();
  }

  function itemEl(it) {
    const wrap = h('div', 'stage-item');
    wrap.dataset.id = it.id;
    wrap.style.left = `${it.x * 100}%`;
    wrap.style.top = `${it.y * 100}%`;
    const b = h('button', 'stage-hit');
    b.type = 'button';
    const art = h('span', 'stage-art');
    art.innerHTML = iconSvg(it.icon, 'stage-icon'); // SVG interno (icons.js)
    const strip = it.target?.type === 'strip' ? byId.get(it.target.id) : null;
    if (strip?.meters?.length) art.append(h('span', 'stage-level'));
    if (strip) wrap.dataset.strip = strip.id;
    if (it.target?.type === 'layer') wrap.classList.add('to-layer');
    if (selected === it.id) wrap.classList.add('selected');
    const name = h('span', 'stage-name', it.name || t(iconName(it.icon)));
    name.setAttribute('translate', 'no'); // nome scelto dall'utente
    const sub = h('span', 'stage-sub', targetLabel(it));
    b.append(art, name, sub);
    b.setAttribute('aria-label', `${name.textContent}, ${sub.textContent}`);
    wrap.append(b);
    // mute e solo a portata di dito, agli angoli dell'icona (non in Modifica)
    if (strip && !editing) {
      if (strip.on) wrap.append(msButton('M', 'mute', strip, name.textContent));
      if (strip.solo) wrap.append(msButton('S', 'solo', strip, name.textContent));
    }
    attachPointer(b, wrap, it);
    return wrap;
  }

  function msButton(text, kind, strip, label) {
    const btn = h('button', `stage-${kind}`, text);
    btn.type = 'button';
    btn.setAttribute('aria-label', `${kind === 'mute' ? 'Mute' : 'Solo'} ${label}`);
    btn.dataset.kind = kind;
    btn.addEventListener('click', () => {
      const a = kind === 'mute' ? strip.on : soloAddress(strip);
      if (kind === 'mute') mixer.set(a, mixer.get(a, 1) ? 0 : 1, 'i');
      else mixer.set(a, mixer.get(a, 0) ? 0 : 1, 'i');
      haptic(true);
      meters();
    });
    return btn;
  }

  // livello, mute e solo degli strumenti collegati a un canale (solo con la vista aperta).
  // --sig: quanto si illumina (da -50 dB spento a -10 dB pieno); --lvl: la barretta del livello.
  let meterTimer = 0;
  function meters() {
    for (const w of list.querySelectorAll('.stage-item[data-strip]')) {
      const s = byId.get(w.dataset.strip);
      if (!s) continue;
      const db = s.meters?.length ? Math.max(...s.meters.map(i => mixer.meters[i] ?? -128)) : -128;
      w.style.setProperty('--lvl', clamp((db + 60) / 60, 0, 1).toFixed(3));
      w.style.setProperty('--sig', clamp((db + 50) / 40, 0, 1).toFixed(3));
      const muted = s.on ? mixer.get(s.on, 1) === 0 : false;
      const solo = s.solo ? !!mixer.get(soloAddress(s), 0) : false;
      w.classList.toggle('muted', muted);
      w.classList.toggle('soloed', solo);
      w.querySelector('.stage-mute')?.setAttribute('aria-pressed', String(muted));
      w.querySelector('.stage-solo')?.setAttribute('aria-pressed', String(solo));
    }
    bar.sync();
  }

  // --- tocco e trascinamento ------------------------------------------------------------------------
  function attachPointer(b, wrap, it) {
    let drag = null, longTimer = 0;
    // tenere premuto (senza muoversi) avvia la scelta multipla, anche fuori da Modifica
    b.addEventListener('contextmenu', e => e.preventDefault());
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, long: false };
      if (editing) b.setPointerCapture?.(e.pointerId);
      clearTimeout(longTimer);
      if (!picking()) longTimer = setTimeout(() => {
        if (!drag || drag.moved) return;
        drag.long = true;
        startPicking(it);
        b.setPointerCapture?.(drag.id);
      }, 450);
    });
    b.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id || !editing) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        clearTimeout(longTimer);
        // si trascina uno strumento scelto: si spostano tutti quelli scelti
        const group = picked.has(it.id) ? stage.items.filter(i => picked.has(i.id)) : [it];
        drag.group = group.map(i => ({ i, x: i.x, y: i.y, el: list.querySelector(`.stage-item[data-id="${i.id}"]`) }));
        drag.group.forEach(g => g.el?.classList.add('dragging'));
        haptic();
      }
      const r = stageEl.getBoundingClientRect();
      const dx = (e.clientX - drag.x0) / (r.width || 1), dy = (e.clientY - drag.y0) / (r.height || 1);
      for (const g of drag.group) {
        g.i.x = clamp(g.x + dx, 0.04, 0.96);
        g.i.y = clamp(g.y + dy, 0.06, 0.94);
        if (g.el) { g.el.style.left = `${g.i.x * 100}%`; g.el.style.top = `${g.i.y * 100}%`; }
      }
    });
    const end = e => {
      clearTimeout(longTimer);
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved) { save(); haptic(true); }
      if (drag.moved || drag.long) b.dataset.dragged = String(Date.now());
      drag.group?.forEach(g => g.el?.classList.remove('dragging'));
      drag = null;
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('click', e => {
      if (Date.now() - Number(b.dataset.dragged || 0) < 300) return; // era un trascinamento o una pressione lunga
      if (picking()) togglePick(it);
      else if (editing && e.shiftKey) startPicking(it); // computer: Maiusc + clic
      else if (editing) edit(it);
      else openTarget(it);
    });
    // con la tastiera, in Modifica, le frecce spostano lo strumento (o tutti quelli scelti)
    b.addEventListener('keydown', e => {
      if (!editing) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const group = picked.has(it.id) ? stage.items.filter(i => picked.has(i.id)) : [it];
      for (const g of group) {
        g.x = clamp(g.x + d[0] * 0.02, 0.04, 0.96);
        g.y = clamp(g.y + d[1] * 0.02, 0.06, 0.94);
        const el = list.querySelector(`.stage-item[data-id="${g.id}"]`);
        if (el) { el.style.left = `${g.x * 100}%`; el.style.top = `${g.y * 100}%`; }
      }
      save();
    });
  }

  function openTarget(it) {
    haptic();
    if (it.target?.type === 'strip') {
      const s = byId.get(it.target.id);
      if (s) { select(selected === it.id ? null : it); return; }
    }
    if (it.target?.type === 'layer' && layers.list().some(l => l.id === it.target.id)) {
      exit();
      onLayer(it.target.id);
      return;
    }
    // non collegato (o il canale/layer non esiste più): si sceglie subito a cosa collegarlo
    edit(it);
  }

  // --- finestra dello strumento --------------------------------------------------------------------
  function edit(it) {
    const isNew = !it;
    const draft = it ? { ...it, target: it.target ? { ...it.target } : null } : { id: uid(), icon: 'mic', name: '', x: 0.5, y: 0.55, target: null };
    const dialog = h('dialog', 'ask-dialog stage-dialog');
    const form = h('form');
    form.method = 'dialog';
    form.append(h('h2', null, t(isNew ? 'Nuovo strumento' : 'Strumento')));
    const nameLabel = h('label', null, t('Nome'));
    const name = h('input');
    name.maxLength = 16;
    name.autocomplete = 'off';
    name.value = draft.name;
    name.placeholder = t(iconName(draft.icon));
    nameLabel.append(name);
    const pickLabel = h('label', null, t('Icona'));
    const picker = h('div', 'icon-picker');
    for (const [id, label] of ICONS) {
      const b = h('button', 'icon-choice');
      b.type = 'button';
      b.dataset.choice = id;
      b.title = t(label);
      b.setAttribute('aria-label', t(label));
      b.setAttribute('aria-pressed', String(id === draft.icon));
      b.innerHTML = iconSvg(id);
      b.addEventListener('click', () => {
        draft.icon = id;
        picker.querySelectorAll('.icon-choice').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        name.placeholder = t(label);
        haptic();
      });
      picker.append(b);
    }
    const linkLabel = h('label', null, t('Collegato a'));
    const link = h('select', 'stage-link');
    link.add(new Option(t('Niente'), ''));
    for (const [title, test] of [
      ['Ingressi', x => x.group === 'input'],
      ['Uscite: spie, in-ear e Main', x => x.group === 'main' || x.id.startsWith('bus')],
      ['Mandate effetti', x => x.id.startsWith('fxsend')],
      ['DCA', x => x.group === 'dca'],
    ]) {
      const og = document.createElement('optgroup');
      og.label = t(title);
      for (const s of strips.filter(test)) {
        if (links?.isLinked(s) && !links.isPrimary(s)) continue;
        const label = links?.isLinked(s) ? links.pairLabel(s) : s.label;
        const n = mixer.get(`${s.base}/config/name`);
        og.append(new Option(n && n !== s.label ? `${label} · ${n}` : label, `strip:${s.id}`));
      }
      if (og.children.length) link.append(og);
    }
    const ls = layers.list();
    if (ls.length) {
      const og = document.createElement('optgroup');
      og.label = t('Layer');
      ls.forEach(l => og.append(new Option(l.name, `layer:${l.id}`)));
      link.append(og);
    }
    link.value = draft.target ? `${draft.target.type}:${draft.target.id}` : '';
    // scegliendo un canale con un nome riconoscibile, nome e icona lo seguono (se non li hai già scelti)
    link.addEventListener('change', () => {
      const [type, id] = link.value.split(':');
      if (type !== 'strip' || name.value) return;
      const s = byId.get(id);
      const guess = s && (guessIcon(nameOf(s)) ?? (s.group === 'main' ? 'speaker' : null));
      if (guess) picker.querySelector(`[data-choice="${guess}"]`)?.click();
      if (s && nameOf(s) !== s.label) name.value = nameOf(s);
    });
    linkLabel.append(link);
    const note = h('p', 'fx-note', ls.length ? '' : t('Per collegare un layer, crealo prima con "+ Layer" nella barra in alto.'));
    const actions = h('div', 'dialog-actions');
    const del = h('button', 'btn ghost danger-text', t('Elimina'));
    del.type = 'button';
    del.hidden = isNew;
    const cancel = h('button', 'btn ghost', t('Annulla'));
    cancel.type = 'button';
    const ok = h('button', 'btn', t(isNew ? 'Aggiungi' : 'Salva'));
    ok.type = 'submit';
    actions.append(del, cancel, ok);
    form.append(nameLabel, pickLabel, picker, linkLabel, note, actions);
    dialog.append(form);
    document.body.append(dialog);
    cancel.addEventListener('click', () => dialog.close());
    del.addEventListener('click', async () => {
      dialog.close();
      const sure = await ask({ title: t('Eliminare lo strumento?'), message: t('Lo togli solo dalla pianta del palco: il canale non cambia.'), confirmText: 'Elimina', danger: true });
      if (!sure) return;
      stage.items = stage.items.filter(x => x.id !== draft.id);
      save();
      render();
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const [type, id] = link.value ? link.value.split(':') : [];
      Object.assign(draft, { name: name.value.trim(), target: type ? { type, id } : null });
      if (isNew) stage.items.push(draft);
      else Object.assign(it, draft);
      save();
      render();
      haptic(true);
      dialog.close();
    });
    dialog.addEventListener('close', () => dialog.remove());
    dialog.showModal();
  }

  // --- barra del volume dello strumento scelto ------------------------------------------------------
  let selected = null;
  const bar = createBar();
  root.append(bar.el);
  function select(it) {
    selected = it?.id ?? null;
    list.querySelectorAll('.stage-item').forEach(w => w.classList.toggle('selected', w.dataset.id === selected));
    bar.show(it);
  }

  function createBar() {
    const el = h('div', 'stage-bar');
    el.hidden = true;
    el.innerHTML = `
      <div class="stage-bar-head"><span class="stage-bar-art"></span><strong class="stage-bar-name" translate="no"></strong><span class="stage-bar-sub"></span></div>
      <div class="stage-fader" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100">
        <div class="stage-fader-track"><div class="stage-fader-fill"></div><div class="stage-fader-zero"></div></div>
        <div class="stage-fader-thumb"></div>
      </div>
      <span class="stage-fader-db value"></span>
      <div class="stage-bar-buttons">
        <button class="stage-mute" type="button" aria-pressed="false">M</button>
        <button class="stage-solo" type="button" aria-pressed="false">S</button>
        <button class="btn ghost stage-open" type="button">Apri canale</button>
        <button class="icon-btn stage-bar-close" type="button" aria-label="Chiudi">✕</button>
      </div>`;
    const q = c => el.querySelector(c);
    const fader = q('.stage-fader');
    let strip = null, current = null, grab = null;
    const value = () => (strip?.fader ? mixer.get(strip.fader, 0) : 0);
    const draw = () => {
      if (!strip) return;
      const v = value();
      fader.style.setProperty('--v', v.toFixed(4));
      const db = formatDb(faderToDb(v));
      q('.stage-fader-db').textContent = `${db} dB`;
      fader.setAttribute('aria-valuenow', String(Math.round(v * 100)));
      fader.setAttribute('aria-valuetext', `${db} dB`);
      const muted = strip.on ? mixer.get(strip.on, 1) === 0 : false;
      q('.stage-mute').setAttribute('aria-pressed', String(muted));
      q('.stage-solo').setAttribute('aria-pressed', String(!!(strip.solo && mixer.get(soloAddress(strip), 0))));
      el.classList.toggle('muted', muted);
    };
    // fader: si trascina da qualsiasi punto (il valore segue lo spostamento, non salta sotto il dito);
    // aggancio morbido a 0 dB con uno scatto aptico
    const setV = v => {
      v = clamp(v, 0, 1);
      if (Math.abs(v - ZERO_DB) < 0.012) v = ZERO_DB;
      const before = value();
      if ((before - ZERO_DB) * (v - ZERO_DB) < 0 || (v === ZERO_DB && before !== ZERO_DB)) haptic(true);
      mixer.set(strip.fader, v, 'f');
      draw();
    };
    fader.addEventListener('pointerdown', e => {
      if (!strip?.fader || e.button !== 0) return;
      fader.setPointerCapture?.(e.pointerId);
      grab = { id: e.pointerId, x: e.clientX, v: value(), w: fader.getBoundingClientRect().width || 300 };
      mixer.hold?.(strip.fader);
      fader.classList.add('dragging');
    });
    fader.addEventListener('pointermove', e => {
      if (!grab || e.pointerId !== grab.id) return;
      setV(grab.v + (e.clientX - grab.x) / grab.w);
    });
    const up = e => {
      if (!grab || e.pointerId !== grab.id) return;
      grab = null;
      mixer.release?.(strip.fader);
      fader.classList.remove('dragging');
    };
    fader.addEventListener('pointerup', up);
    fader.addEventListener('pointercancel', up);
    // doppio tocco: 0 dB
    fader.addEventListener('dblclick', () => strip?.fader && setV(ZERO_DB));
    fader.addEventListener('keydown', e => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!step || !strip?.fader) return;
      e.preventDefault();
      // un passo = 1 dB (sotto -60 dB, un passo fisso)
      const db = faderToDb(value());
      setV(Number.isFinite(db) && db > -60 ? dbToFader(db + step) : value() + step * 0.01);
    });
    q('.stage-mute').addEventListener('click', () => { mixer.set(strip.on, mixer.get(strip.on, 1) ? 0 : 1, 'i'); haptic(true); meters(); });
    q('.stage-solo').addEventListener('click', () => { const a = soloAddress(strip); mixer.set(a, mixer.get(a, 0) ? 0 : 1, 'i'); haptic(true); meters(); });
    q('.stage-open').addEventListener('click', () => { if (strip) editor.open(strip); });
    q('.stage-bar-close').addEventListener('click', () => select(null));
    return {
      el,
      show(it) {
        current = it;
        strip = it?.target?.type === 'strip' ? byId.get(it.target.id) : null;
        el.hidden = !strip;
        if (!strip) return;
        q('.stage-bar-art').innerHTML = iconSvg(it.icon); // SVG interno (icons.js)
        q('.stage-bar-name').textContent = it.name || t(iconName(it.icon));
        q('.stage-bar-sub').textContent = targetLabel(it);
        fader.setAttribute('aria-label', `${t('Volume')} ${q('.stage-bar-name').textContent}`);
        q('.stage-solo').hidden = !strip.solo;
        q('.stage-mute').hidden = !strip.on;
        // il pannello si apre solo per ciò che ha un'elaborazione (i DCA no)
        q('.stage-open').hidden = strip.group === 'dca';
        draw();
        announce(`${q('.stage-bar-name').textContent}: ${t('volume')} ${q('.stage-fader-db').textContent}`);
      },
      sync() { if (current && !el.hidden && !grab) draw(); },
    };
  }

  // tocco sul palco vuoto: chiude la barra
  stageEl.addEventListener('click', e => { if (!e.target.closest('.stage-item')) select(null); });

  // --- pulsanti -----------------------------------------------------------------------------------
  $('.focus-edit').addEventListener('click', () => { editing = !editing; picked.clear(); haptic(); select(null); render(); });
  $('.focus-done').addEventListener('click', () => { stopPicking(); haptic(); });
  $('.focus-all').addEventListener('click', () => { stage.items.forEach(i => picked.add(i.id)); haptic(); chrome(); });
  $('.focus-delete').addEventListener('click', async () => {
    const n = picked.size;
    if (!n) return;
    const sure = await ask({
      title: n === 1 ? t('Eliminare lo strumento?') : `${t('Eliminare gli strumenti selezionati?')} (${n})`,
      message: t('Li togli solo dalla pianta del palco: i canali non cambiano.'),
      confirmText: 'Elimina',
      danger: true,
    });
    if (!sure) return;
    stage.items = stage.items.filter(i => !picked.has(i.id));
    picked.clear();
    save();
    haptic(true);
    render();
    announce(`${n} ${t('strumenti eliminati')}`);
  });
  $('.focus-add').addEventListener('click', () => edit(null));
  $('.focus-first').addEventListener('click', () => { editing = true; render(); edit(null); });
  $('.focus-auto').addEventListener('click', () => {
    const r = stageEl.getBoundingClientRect();
    const items = stageFromChannels(strips, nameOf, links, r.width && r.height ? r.width / r.height : 1.6);
    if (!items.length) {
      announce(t('Nessun canale con un nome riconoscibile: aggiungi gli strumenti a mano.'));
      $('.focus-tip').textContent = t('Nessun canale con un nome riconoscibile: aggiungi gli strumenti a mano.');
      return;
    }
    stage.items = items;
    save();
    editing = true; // appena creati: si sistemano trascinandoli
    haptic(true);
    render();
    announce(`${items.length} ${t('strumenti sul palco')}`);
  });
  $('.focus-exit').addEventListener('click', () => exit());
  root.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]') || editorOpen()) return;
    if (picking()) stopPicking(); else exit();
  });
  const editorOpen = () => !!document.querySelector('.editor:not([hidden])');
  // il nome dei canali cambia: le etichette "Ch 3 · Voce" si aggiornano alla prossima apertura

  function enter() {
    root.hidden = false;
    document.body.classList.add('focus-mode');
    render();
    meterTimer = setInterval(meters, 100);
    $('.focus-exit').focus({ preventScroll: true });
    announce(t('Modalità Focus: pianta del palco'));
  }
  function exit() {
    if (root.hidden) return;
    editor.close?.();
    root.hidden = true;
    editing = false;
    picked.clear();
    select(null);
    clearInterval(meterTimer);
    document.body.classList.remove('focus-mode');
    document.getElementById('focus-btn')?.focus({ preventScroll: true });
  }
  return { enter, exit };
}
