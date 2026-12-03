// Pannello di modifica del canale: Ingresso (preamp), Gate, EQ, Compressore.

import { SPEC, paramMap, sendAddress, geqAddress, GEQ_BANDS } from './params.js';
import { Scope, knob, toggle, choice, bitToggle } from './controls.js';
import { ZERO_DB } from './mixer.js';
import { AUTOMIX, rtaSource } from './model.js';
import { fxControls } from './fx-ui.js';
import { eqGraph, dynGraph, BAND_COLORS } from './graphs.js';
import { eqTypePicker, bandTitle } from './eq-ui.js';
import { geqControls } from './geq-ui.js';
import { presetMenu } from './presets.js';
import { isCut } from './dsp.js';
import { applyColor } from './ui.js';
import { copyStrip, pasteStrip, clipboardSource } from './clipboard.js';
import { announce } from './a11y.js';
import { markInputOptions, currentModel } from './models.js';
import { openGainAssist } from './gain-assist.js';

const TABS = [
  // l'Aux ha solo la scelta Aux In / USB: sui modelli senza USB non c'è niente da mostrare
  { id: 'input', label: 'Ingresso', has: s => s.headamp || s.preamp || s.insert || (s.source && (s.source !== 'aux' || currentModel().usb)) },
  { id: 'gate', label: 'Gate', has: s => s.gate },
  { id: 'eq', label: 'EQ', has: s => s.eqBands },
  { id: 'dyn', label: 'Compressore', has: s => s.dyn },
  { id: 'sends', label: 'Mandate', has: s => s.sends || s.lrAssign },
  { id: 'groups', label: 'Gruppi', has: s => s.groups || s.automix },
  { id: 'fx', label: 'Effetto', has: s => s.fx },
];

// Nome della destinazione di una mandata: 1-6 bus, 7-10 effetti.
const sendTarget = n => (n <= 6
  ? { address: `/bus/${n}/config/name`, label: `Bus ${n}` }
  : { address: `/fxsend/${n - 6}/config/name`, label: `FX ${n - 6}` });

export const hasProcessing = strip => TABS.some(t => t.has(strip));

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function section(title, ...children) {
  const sec = h('section', 'ed-section');
  if (title) sec.append(h('h3', null, title));
  const body = h('div', 'ed-row');
  body.append(...children);
  sec.append(body);
  return sec;
}

export function createEditor(mixer, strips, { rta = null, feedback = null, links = null } = {}) {
  const editable = strips.filter(hasProcessing);
  const root = h('div', 'editor');
  root.hidden = true;
  root.innerHTML = `
    <div class="editor-panel" role="dialog" aria-modal="true" aria-labelledby="editor-name">
      <header class="editor-head">
        <button class="icon-btn prev" type="button" aria-label="Canale precedente">‹</button>
        <div class="editor-title"><span class="chip" aria-hidden="true"></span><strong class="name" id="editor-name"></strong><span class="sub"></span></div>
        <button class="icon-btn next" type="button" aria-label="Canale successivo">›</button>
        <div class="ed-clip">
          <button class="btn ghost ed-copy" type="button" aria-label="Copia" title="Copia le impostazioni di questo canale"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg><span class="btn-text">Copia</span></button>
          <button class="btn ghost ed-paste" type="button" aria-label="Incolla" disabled><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 11h6M9 15h4"/></svg><span class="btn-text">Incolla</span></button>
        </div>
        <nav class="editor-tabs" role="tablist" aria-label="Pagine del canale"></nav>
        <button class="icon-btn close" type="button" aria-label="Chiudi">✕</button>
      </header>
      <div class="editor-body"></div>
    </div>`;
  document.body.append(root);

  const $ = sel => root.querySelector(sel);
  const body = $('.editor-body');
  const tabsEl = $('.editor-tabs');
  let scope = null;
  let current = null;
  let tab = 'input'; // la prima pagina della traccia: preset, sorgente, preamp

  const builders = {
    input(sc, s, params) {
      const p = a => params.get(a);
      const parts = [];
      // preset dello strumento: low cut, gate, compressore ed EQ in un colpo solo
      if (s.preamp && s.eqBands === 4) {
        const sec = section('Preset', presetMenu(sc, s, params, 'channel'));
        sec.append(h('p', 'fx-note', 'Un punto di partenza per mixare: imposta low cut, gate, compressore ed EQ. Poi rifinisci a orecchio con il segnale vero.'));
        parts.push(sec);
      }
      if (s.source) parts.push(sourceSection(sc, s, params));
      if (s.headamp) {
        const ha = `/headamp/${String(s.headamp).padStart(2, '0')}`;
        const phantom = toggle(sc, `${ha}/phantom`, SPEC.phantom, { className: 'warn' });
        phantom.dataset.mic = String(s.headamp); // +48V solo sugli ingressi microfonici del modello
        // gain automatico: misura, propone e cambia solo dopo conferma (gain-assist.js); non con la sorgente USB
        const auto = h('button', 'btn ghost gain-auto-btn', 'Gain automatico');
        auto.type = 'button';
        auto.addEventListener('click', () => openGainAssist(mixer, s, { links }));
        if (s.source) {
          const usb = () => { auto.hidden = !!mixer.get(`${s.base}/preamp/rtnsw`, 0); };
          usb();
          sc.on(`${s.base}/preamp/rtnsw`, usb);
        }
        const pre = section('Preamp', knob(sc, `${ha}/gain`, p(`${ha}/gain`), { big: true }), phantom, auto);
        pre.dataset.input = String(s.headamp);
        parts.push(pre);
        // XR12: i canali 13-16 non hanno una presa loro, prendono uno degli ingressi 1-12
        const note = h('p', 'fx-note', 'Questo canale non ha una presa sua: prende l\'ingresso scelto in Sorgente. Il guadagno si regola sul canale con lo stesso numero dell\'ingresso.');
        note.dataset.noInput = String(s.headamp);
        parts.push(note);
      }
      if (s.preamp) {
        parts.push(section('Fase e Low Cut',
          toggle(sc, `${s.base}/preamp/invert`, SPEC.invert),
          toggle(sc, `${s.base}/preamp/hpon`, SPEC.hpon),
          knob(sc, `${s.base}/preamp/hpf`, SPEC.hpf, { label: 'Frequenza' })));
      }
      if (s.insert) {
        parts.push(section('Insert FX',
          toggle(sc, `${s.base}/insert/on`, SPEC.insertOn),
          choice(sc, `${s.base}/insert/sel`, SPEC.insertSlot)));
      }
      if (!s.eqBands) return parts;
      const graph = eqGraph(sc, s, { rta, feedback });
      const box = h('div', 'graph-box');
      box.append(graph.el);
      return [...parts, box];
    },

    gate(sc, s) {
      const a = k => `${s.base}/gate/${k}`;
      const g = SPEC.gate;
      return dynLayout(dynGraph(sc, s, 'gate'), [
        section(null, toggle(sc, a('on'), g.on, { className: 'big' }), choice(sc, a('mode'), g.mode)),
        section('Parametri', ...['thr', 'range', 'attack', 'hold', 'release'].map(k => knob(sc, a(k), g[k]))),
        section('Filtro sidechain',
          toggle(sc, a('filter/on'), g['filter/on'], { label: 'Filtro' }),
          choice(sc, a('filter/type'), g['filter/type'], { label: 'Tipo' }),
          knob(sc, a('filter/f'), g['filter/f'], { label: 'Frequenza' })),
      ]);
    },

    dyn(sc, s) {
      const a = k => `${s.base}/dyn/${k}`;
      const d = SPEC.dyn;
      return dynLayout(dynGraph(sc, s, 'dyn'), [
        section(null,
          toggle(sc, a('on'), d.on, { className: 'big' }),
          toggle(sc, a('auto'), d.auto, { label: 'Auto time' }),
          choice(sc, a('mode'), d.mode), choice(sc, a('det'), d.det), choice(sc, a('env'), d.env)),
        section('Parametri', ...['thr', 'ratio', 'knee', 'mgain', 'attack', 'hold', 'release', 'mix'].map(k => knob(sc, a(k), d[k]))),
        section('Filtro sidechain',
          toggle(sc, a('filter/on'), d['filter/on'], { label: 'Filtro' }),
          choice(sc, a('filter/type'), d['filter/type'], { label: 'Tipo' }),
          knob(sc, a('filter/f'), d['filter/f'], { label: 'Frequenza' })),
      ]);
    },

    sends(sc, s, params) {
      const parts = [];
      if (s.lrAssign) parts.push(section('Uscita', toggle(sc, `${s.base}/mix/lr`, SPEC.lr, { label: 'Main LR' })));
      if (s.sends) {
        const grid = h('div', 'send-grid');
        for (let n = 1; n <= s.sends; n++) {
          const target = sendTarget(n);
          const card = h('div', `send-card${n > 6 ? ' fx' : ''}`);
          const title = h('div', 'send-title', target.label);
          sc.on(target.address, name => { title.textContent = name || target.label; });
          const tap = `${s.base}/mix/${String(n).padStart(2, '0')}/tap`;
          card.append(title,
            knob(sc, sendAddress(s, n), SPEC.send, { label: 'Livello', reset: ZERO_DB, context: `mandata ${target.label}` }),
            choice(sc, tap, params.get(tap), { label: `Prelievo ${target.label}` }));
          grid.append(card);
        }
        const sec = h('section', 'ed-section');
        sec.append(h('h3', null, 'Mandate'), grid);
        parts.push(sec);
      }
      return parts;
    },

    groups(sc, s) {
      const dca = `${s.base}/grp/dca`;
      const mute = `${s.base}/grp/mute`;
      const parts = [];
      if (links?.pair(s)) {
        const btn = h('button', 'toggle big');
        btn.type = 'button';
        const render = () => {
          btn.textContent = `Link stereo ${links.pairLabel(s)}`;
          btn.setAttribute('aria-pressed', String(links.isLinked(s)));
        };
        render();
        sc.add(links.onChange(render));
        btn.addEventListener('click', () => links.setLinked(s, !links.isLinked(s)));
        const info = h('p', 'fx-note', 'Attivando il link, le impostazioni del primo canale vengono copiate sul secondo e da lì in poi si muovono insieme. Il pan diventa bilanciamento.');
        parts.push(section('Stereo', btn), info);
      }
      if (s.automix) parts.push(automixSection(sc, s));
      if (!s.groups) return parts;
      return [
        ...parts,
        section('DCA', ...[0, 1, 2, 3].map(i =>
          bitToggle(sc, dca, SPEC.dcaMask, i, { label: `DCA ${i + 1}`, labelAddress: `/dca/${i + 1}/config/name` }))),
        section('Mute group', ...[0, 1, 2, 3].map(i =>
          bitToggle(sc, mute, SPEC.muteMask, i, { label: `Mute ${i + 1}` }))),
      ];
    },

    fx(sc, s) {
      const { type, note, grid } = fxControls(mixer, sc, s.fx);
      return [section(`Slot FX ${s.fx}`, type), note, grid];
    },

    eq(sc, s, params) {
      const columns = [];
      const graph = eqGraph(sc, s, {
        rta,
        feedback,
        onSelect: i => columns.forEach((c, j) => c.classList.toggle('selected', i === j)),
      });
      const box = h('div', 'graph-box');
      box.append(graph.el);

      const bands = h('div', 'eq-bands');
      for (let i = 0; i < s.eqBands; i++) {
        const b = `${s.base}/eq/${i + 1}`;
        const col = h('div', 'eq-band');
        col.style.setProperty('--c', BAND_COLORS[i]);
        const typeSpec = params.get(`${b}/type`);
        col.append(
          bandTitle(sc, `${b}/f`, params.get(`${b}/f`), i + 1),
          eqTypePicker(sc, `${b}/type`, typeSpec),
          knob(sc, `${b}/f`, params.get(`${b}/f`), { label: 'Freq.', context: `banda ${i + 1}` }),
          Object.assign(knob(sc, `${b}/g`, SPEC.eqG, { label: 'Guadagno', context: `banda ${i + 1}` }), { className: 'knob eq-gain' }),
          knob(sc, `${b}/q`, SPEC.eqQ, { label: 'Q', context: `banda ${i + 1}` }));
        // i filtri di taglio non hanno guadagno
        sc.on(`${b}/type`, t => col.classList.toggle('cut', isCut(typeSpec.options[t])));
        col.classList.toggle('cut', isCut(typeSpec.options[sc.get(`${b}/type`, typeSpec)]));
        col.addEventListener('pointerdown', () => {
          graph.select(i);
          columns.forEach((c, j) => c.classList.toggle('selected', i === j));
        });
        columns.push(col);
        bands.append(col);
      }
      columns[0].classList.add('selected');
      const presets = presetMenu(sc, s, params, 'eq');
      const head = section(null, toggle(sc, `${s.base}/eq/on`, SPEC.eqOn, { label: 'EQ attivo', className: 'big' }), presets);
      const hint = h('p', 'eq-hint', 'Trascina i punti sul grafico: in orizzontale la frequenza, in verticale il guadagno. Due dita o la rotella del mouse cambiano la larghezza della banda (Q). Doppio tocco: guadagno a zero.');
      if (!s.geq) return [head, box, hint, bands];

      // Bus e Main LR: al posto del parametrico, un EQ grafico a 31 bande (per le casse e le spie).
      const mode = `${s.base}/eq/mode`;
      head.querySelector('.ed-row').insertBefore(choice(sc, mode, SPEC.eqMode), presets);
      const peq = h('div', 'eq-peq');
      peq.append(box, hint, bands);
      const geq = h('div', 'eq-geq');
      geq.append(
        h('p', 'fx-note', 'Grafico: 31 cursori, uno per frequenza, come un EQ da rack. TrueEQ è uguale ma corregge l’effetto delle bande vicine, così la curva suona come la disegni.'),
        geqControls(sc, [{
          title: '31 bande',
          bands: GEQ_BANDS.map(b => ({ address: geqAddress(s, b), spec: params.get(geqAddress(s, b)) })),
          level: null,
        }], { rta: rta && { manager: rta, source: rtaSource(s) } }));
      const show = m => {
        peq.hidden = !!m;
        presets.hidden = !!m;
        geq.hidden = !m;
      };
      show(sc.get(mode, SPEC.eqMode));
      sc.on(mode, show);
      return [head, peq, geq];
    },
  };

  // Sorgente: preamp analogico o ritorno USB dal computer (per registrare e poi riascoltare).
  function sourceSection(sc, s, params) {
    const sw = `${s.base}/preamp/rtnsw`;
    const analog = h('div', 'src-group');
    const usb = h('div', 'src-group');
    if (s.source === 'ch') analog.append(markInputOptions(choice(sc, `${s.base}/config/insrc`, params.get(`${s.base}/config/insrc`))));
    usb.dataset.need = 'usb'; // XR12 e XR16 non hanno l'interfaccia audio USB
    usb.append(choice(sc, `${s.base}/config/rtnsrc`, params.get(`${s.base}/config/rtnsrc`)));
    usb.append(knob(sc, `${s.base}/preamp/rtntrim`, SPEC.rtntrim));
    sc.on(sw, v => {
      analog.classList.toggle('inactive', !!v);
      usb.classList.toggle('inactive', !v);
    });
    const swChoice = choice(sc, sw, SPEC.rtnsw);
    swChoice.dataset.need = 'usb';
    const sec = section('Sorgente', swChoice, analog, usb);
    if (s.source === 'aux') sec.dataset.need = 'usb'; // senza USB l'Aux prende solo Aux In: niente da scegliere
    if (s.source === 'aux') sec.append(h('p', 'fx-note', 'Con "Analogico" il canale riceve l\'ingresso Aux In; con "USB" una coppia di ritorni dal computer.'));
    return sec;
  }

  // Automix: i microfoni dello stesso gruppo si abbassano a vicenda quando uno parla.
  function automixSection(sc, s) {
    const sec = section('Automix',
      choice(sc, `${s.base}/automix/group`, SPEC.amixGroup, { label: 'Gruppo' }),
      knob(sc, `${s.base}/automix/weight`, SPEC.amixWeight),
      toggle(sc, AUTOMIX.enable.X, SPEC.amixEnable, { label: 'Automix X attivo' }),
      toggle(sc, AUTOMIX.enable.Y, SPEC.amixEnable, { label: 'Automix Y attivo' }));
    sec.append(h('p', 'fx-note', 'Metti nello stesso gruppo i microfoni parlati (conferenze, talk): il mixer abbassa quelli che non parlano. Il peso dà più o meno precedenza al canale. X e Y si attivano per tutto il mixer.'));
    return sec;
  }

  function dynLayout(graph, controls) {
    const wrap = h('div', 'dyn-layout');
    const box = h('div', 'graph-box square');
    box.append(graph);
    const side = h('div', 'dyn-controls');
    side.append(...controls);
    wrap.append(box, side);
    return [wrap];
  }

  function render() {
    scope?.dispose();
    scope = new Scope(mixer);
    const s = current;

    // Intestazione: nome e colore aggiornati in tempo reale.
    const name = $('.name');
    $('.sub').textContent = s.label;
    scope.on(`${s.base}/config/name`, n => { name.textContent = n || s.label; });
    name.textContent = mixer.get(`${s.base}/config/name`) || s.label;
    scope.on(`${s.base}/config/color`, c => applyColor($('.editor-title'), c));

    renderClip();

    const available = TABS.filter(t => t.has(s));
    if (!available.some(t => t.id === tab)) tab = available[0].id;
    tabsEl.innerHTML = '';
    for (const t of available) {
      const b = h('button', 'tab', t.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.tab = t.id;
      b.setAttribute('aria-selected', String(t.id === tab));
      b.addEventListener('click', () => {
        tab = t.id;
        render();
        tabsEl.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
      });
      tabsEl.append(b);
    }

    body.innerHTML = '';
    body.dataset.tab = tab;
    body.append(...builders[tab](scope, s, paramMap(s)));
  }

  // Copia/Incolla: Incolla è attivo quando c'è un altro canale copiato.
  const pasteBtn = $('.ed-paste');
  function renderClip() {
    const clip = clipboardSource();
    pasteBtn.disabled = !clip || clip.from === current;
    pasteBtn.title = clip ? `Incolla le impostazioni copiate da ${clip.name}` : 'Prima copia un canale';
  }
  $('.ed-copy').addEventListener('click', () => {
    copyStrip(mixer, current);
    renderClip();
  });
  pasteBtn.addEventListener('click', () => pasteStrip(mixer, current));

  let opener = null; // chi ha aperto il pannello: alla chiusura il focus torna lì
  function open(strip, wantTab) {
    const wasHidden = root.hidden;
    current = strip;
    if (wantTab) tab = wantTab;
    root.hidden = false;
    render();
    if (wasHidden) {
      opener = document.activeElement;
      // il focus entra nel pannello: lo screen reader legge il nome del canale
      $('.close').focus({ preventScroll: true });
    }
  }

  function close() {
    if (root.hidden) return;
    root.hidden = true;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
    scope?.dispose();
    scope = null;
    body.innerHTML = '';
  }

  function step(dir) {
    // salta i canali nascosti perché secondi di una coppia in link stereo
    const visible = editable.filter(s => !(links?.isLinked(s) && !links.isPrimary(s)) || s === current);
    const i = visible.indexOf(current);
    const next = visible[(i + dir + visible.length) % visible.length];
    open(next);
    announce(mixer.get(`${next.base}/config/name`) || next.label);
  }

  $('.close').addEventListener('click', close);
  $('.prev').addEventListener('click', () => step(-1));
  $('.next').addEventListener('click', () => step(1));
  root.addEventListener('pointerdown', e => { if (e.target === root) close(); });
  document.addEventListener('keydown', e => {
    if (root.hidden) return;
    if (e.key === 'Escape') close();
    // Tab resta dentro il pannello
    if (e.key === 'Tab') {
      const items = [...root.querySelectorAll('button:not([disabled]), select, input, [tabindex="0"]')].filter(x => x.offsetParent !== null || x.classList.contains('sr-range'));
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  return { open, close };
}
