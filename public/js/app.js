import { WebSocketTransport } from './transport-ws.js';
import { UdpTransport } from './transport-udp.js';
import { Capacitor, registerPlugin } from '../vendor/capacitor-core.js';
import { Mixer } from './mixer.js';
import { buildStrips, stripAddresses, COLORS, MUTE_GROUPS, settingsAddresses } from './model.js';
import { createStrip, startMeterLoop, applyColor } from './ui.js';
import { stripParams } from './params.js';
import { createEditor, hasProcessing } from './editor.js';
import { fxAddresses, FX_SLOTS } from './fx.js';
import { createFxRack, fxInsertAddress } from './fx-rack.js';
import { createRouting } from './routing.js';
import { applyTheme } from './theme.js';
import { createView, createViewPanel, alignFaders } from './view.js';
import { createMeterPage } from './meters.js';
import { Links } from './link.js';
import { createMonitor } from './monitor.js';
import { createScenes } from './scenes.js';
import { createSetlist } from './setlist.js';
import { createPin } from './pin.js';
import { createMidi } from './midi.js';
import { nativeMidiAccess } from './midi-native.js';
import { OfflineTransport, SwitchTransport, OFFLINE_IP, LAST_MIX_KEY, VIRTUAL_MODEL_KEY } from './offline.js';
import { setModel, modelFor, MODEL_LIST } from './models.js';
import { captureScene } from './scenes.js';
import { createSettings } from './settings.js';
import { Rta } from './rta.js';
import { FeedbackMonitor } from './feedback.js';
import { startTour, tourDone } from './tour.js';
import { startWelcome, welcomeDone } from './welcome.js';
import { applyGlass } from './glass.js';
import { startLiquidGlass } from './liquid-glass.js';
import { startPerfWatch } from './perf.js';
import { createFeedbackUI } from './feedback-ui.js';
import { createLayers } from './layers.js';
import { createStacks } from './stacks.js';
import { createFocus } from './focus.js';
import { startVoiceGuide } from './speech.js';
import { splashDone } from './splash.js';
import { compatNotice } from './compat.js';
import { initMoreMenu } from './more-menu.js';
import { createLicense } from './license.js';
import { LICENSE_CONFIG } from './license-config.js';
import { createAccount } from './account.js';
import { ask, notify } from './dialogs.js';
import { initPcLink, loadPcKeys } from './pc-link.js';
import { startHaptics, haptic } from './haptics.js';
import { ICONS, iconSvg, guessIcon, iconChoice, setIconChoice } from './icons.js';
import { createHistoryButtons, createLock, keepScreenAwake } from './stage.js';
import { announce, applyAppearance } from './a11y.js';
import { startTranslation, collectStrings, protectText, t, lang } from './i18n.js';

const LAST_IP_KEY = 'xair.lastIp';
const TAB_KEY = 'xair.tab';

const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* non disponibile */ }
  },
};

startTranslation();
if (new URLSearchParams(location.search).has('i18n-collect')) window.__i18nCollect = collectStrings;
applyTheme();
applyGlass();
applyAppearance();
// Nell'app (Android) si parla al mixer in UDP nativo; nel browser tramite il ponte Node.
const native = Capacitor.isNativePlatform();
const udpPlugin = native ? registerPlugin('XAirUdp') : null;
// Licenza: prova di 14 giorni, poi account (fino a 3 dispositivi). Verifica offline: vedi license.js.
// Identità del dispositivo dal sistema: Portachiavi / ANDROID_ID nelle app, identità del computer
// dall'app per computer (il ponte risponde solo a chi è sullo stesso computer).
const platform = native ? Capacitor.getPlatform() : 'web';
const hardwareId = native
  ? () => udpPlugin.deviceKey().then(r => r?.id ?? null)
  : () => fetch('/device-id', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => d?.id ?? null);
const license = createLicense({ storage, config: LICENSE_CONFIG, platform, lang, hardwareId });
const licenseReady = license.init();
const account = createAccount({ license, platform, buyUrl: LICENSE_CONFIG.buyUrl });
document.body.classList.toggle('native-app', native);
const realTransport = native ? new UdpTransport(udpPlugin) : new WebSocketTransport();
// telefono collegato a un computer (pc-link.js): i codici salvati, prima di ricollegarsi all'avvio
if (native) loadPcKeys(realTransport, storage);
// "Lavora senza mixer": un mixer virtuale al posto di quello vero (gli indirizzi si danno più sotto)
const offline = new OfflineTransport({ storage, addresses: [], strips: [] });
const transport = new SwitchTransport(realTransport, offline);
const mixer = new Mixer(transport);
keepScreenAwake(mixer, udpPlugin);
startVoiceGuide(udpPlugin);
startHaptics(udpPlugin);
const strips = buildStrips();
// Modello X Air: dal mixer a ogni collegamento (/xinfo); prima di saperlo vale l'XR18 (il più completo)
setModel('XR18');
// Prima i parametri del mixer principale, poi quelli di elaborazione.
const allAddresses = [
  ...strips.flatMap(stripAddresses),
  ...MUTE_GROUPS,
  ...strips.flatMap(s => stripParams(s).map(p => p.address)),
  ...fxAddresses(),
];
const links = new Links(mixer, strips);
// nomi dati dall'utente (canali, bus, DCA, snapshot): restano come li ha scritti, in ogni lingua
for (const a of allAddresses) if (/\/name$/.test(a)) mixer.on(a, protectText);
allAddresses.push(...links.addresses(), ...settingsAddresses(), ...FX_SLOTS.map(fxInsertAddress));
offline.addresses = allAddresses;
offline.strips = strips;
const rta = new Rta(mixer);
const feedback = new FeedbackMonitor(mixer, rta, strips);
const editor = createEditor(mixer, strips, { rta, feedback, links });

// --- strip --------------------------------------------------------------------

const stripsEl = document.getElementById('strips');
const mainEl = document.getElementById('main-strip');
const stripEls = new Map();
let stacks = null; // cartelle dei layer (stacks.js), create dopo le schede
for (const s of strips) {
  const el = createStrip(mixer, s, { onEdit: openEditor, onProcess: editor.open, editable: hasProcessing(s), links });
  stripEls.set(s.id, el);
  (s.group === 'main' ? mainEl : stripsEl).append(el);
}
startMeterLoop(mixer);

// Interruttori dei mute group, nella scheda DCA.
const muteGroupsEl = document.createElement('div');
muteGroupsEl.className = 'strip strip-dca mute-groups';
muteGroupsEl.innerHTML = '<div class="mg-title">Mute group</div>';
MUTE_GROUPS.forEach((address, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mg-btn';
  b.textContent = `MG ${i + 1}`;
  b.setAttribute('aria-label', `Mute group ${i + 1}`);
  mixer.on(address, on => {
    b.classList.toggle('active', !!on);
    b.setAttribute('aria-pressed', String(!!on));
  });
  b.addEventListener('click', () => mixer.set(address, mixer.get(address, 0) ? 0 : 1, 'i'));
  muteGroupsEl.append(b);
});
stripsEl.append(muteGroupsEl);

// --- scheda Effetti ---------------------------------------------------------------------

createFxRack({
  mixer,
  container: document.querySelector('.mixer'),
  onSends: slot => selectFaderTarget(6 + slot),
  onEditReturn: slot => editor.open(strips.find(s => s.id === `rtn${slot}`), 'eq'),
});

// --- fader sulle mandate ("sends on fader") ----------------------------------------------

const faderTarget = document.getElementById('fader-target');
const sendBanner = document.getElementById('send-banner');
for (let n = 1; n <= 10; n++) {
  const fallback = n <= 6 ? `Bus ${n}` : `FX ${n - 6}`;
  const option = new Option(fallback, n);
  faderTarget.add(option);
  mixer.on(n <= 6 ? `/bus/${n}/config/name` : `/fxsend/${n - 6}/config/name`, name => {
    option.text = name || fallback;
    if (Number(faderTarget.value) === n) setFaderTarget(n);
  });
}
function setFaderTarget(n) {
  for (const s of strips) stripEls.get(s.id).setSend?.(n);
  stacks?.setSend(n);
  const target = n === null ? null : n <= 6 ? `bus${n}` : `fxsend${n - 6}`;
  for (const [id, el] of stripEls) el.classList.toggle('send-target', id === target);
  document.body.classList.toggle('sends-on-fader', n !== null);
  sendBanner.textContent = n === null ? '' : `I fader dei canali regolano le mandate verso ${faderTarget.selectedOptions[0].text}`;
  announce(n === null ? 'I fader dei canali tornano al Main LR' : sendBanner.textContent);
}
/** Sceglie dove agiscono i fader dei canali: null = Main LR, 1-6 bus, 7-10 effetti. */
function selectFaderTarget(n) {
  faderTarget.value = n === null ? '' : String(n);
  if (n !== null) showTab('input');
  setFaderTarget(n);
}
faderTarget.addEventListener('change', () => selectFaderTarget(faderTarget.value ? Number(faderTarget.value) : null));

// --- schede ---------------------------------------------------------------------

const tabs = document.querySelectorAll('.topbar .tab');
let meterPage = null; // la pagina Meter chiede l'RTA al mixer solo quando è visibile
/** group: scheda fissa, oppure 'layer' con l'id del layer personalizzato. */
function showTab(group, layerId = null) {
  if (group === 'layer' && !layers.show(layerId)) group = 'input';
  stripsEl.dataset.group = group;
  document.body.dataset.tab = group;
  document.querySelectorAll('.topbar .tab[data-group]').forEach(t => t.setAttribute('aria-selected',
    String(t.dataset.group === group && (group !== 'layer' || t.dataset.layer === layerId))));
  storage.set(TAB_KEY, group === 'layer' ? `layer:${layerId}` : group);
  meterPage?.setVisible(group === 'meters');
  requestAnimationFrame(() => alignFaders());
}
tabs.forEach(t => t.addEventListener('click', () => showTab(t.dataset.group)));
// frecce sinistra/destra tra le schede (come nelle schede di sistema)
document.querySelector('.topbar .tabs').addEventListener('keydown', e => {
  const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!dir) return;
  const all = [...document.querySelectorAll('.topbar .tabs [role=tab]')];
  const i = all.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  all[(i + dir + all.length) % all.length].focus();
});
// cartelle dei layer nella pagina dei canali (volume unico, si aprono per vedere i canali)
stacks = createStacks({ mixer, strips, stripEls, stripsEl, links, onEditLayer: id => layers.edit(id) });
const layers = createLayers({
  mixer, strips, stripEls, stripsEl, links,
  tabsEl: document.querySelector('.topbar .tabs'),
  onSelect: id => showTab(id ? 'layer' : 'input', id),
  onChange: list => stacks.refresh(list),
});
// con l'effetto vetro la scelta attiva di schede e selettori è una lente che scivola (e si trascina)
startLiquidGlass();
// effetto vetro su un dispositivo che fa fatica: consiglia di spegnerlo (perf.js)
startPerfWatch();
createRouting({ mixer, strips, container: document.querySelector('.mixer') });
meterPage = createMeterPage({ mixer, strips, rta, container: document.querySelector('.mixer') });
const view = createView({ mixerEl: document.querySelector('.mixer'), stripsEl });
const viewPanel = createViewPanel(view, { channels: strips.filter(s => s.group === 'input'), mixer, links });
document.getElementById('view-btn').addEventListener('click', () => viewPanel.open({ channels: true }));
const savedTab = storage.get(TAB_KEY) ?? '';
if (savedTab.startsWith('layer:')) showTab('layer', savedTab.slice(6));
else showTab(['bus', 'dca', 'fx', 'routing', 'meters'].includes(savedTab) ? savedTab : 'input');

// --- annulla, blocco ------------------------------------------------------------

createHistoryButtons(mixer, { undoBtn: document.getElementById('undo-btn'), redoBtn: document.getElementById('redo-btn') });
createLock({
  lockBtn: document.getElementById('lock-btn'),
  overlay: document.getElementById('lock-overlay'),
  unlockBtn: document.getElementById('unlock-btn'),
});

// --- stato connessione --------------------------------------------------------------

const statusEl = document.getElementById('status');
const lostBanner = document.getElementById('lost-banner');
const STATUS_TEXT = {
  disconnected: 'Non connesso',
  connecting: 'Connessione…',
  online: 'Connesso',
  lost: 'Mixer non risponde',
};
// versione breve per i telefoni in verticale (la barra non ha posto per la frase intera)
const STATUS_SHORT = { disconnected: 'Offline', connecting: 'Attendi…', online: 'Online', lost: 'Perso' };
let wasOnline = false;
let spokenStatus = 'disconnected';
mixer.onStatus((status, info) => {
  const virtual = transport.isOffline && status !== 'disconnected';
  if (info?.model) setModel(info.model);
  if (status === 'online' && !virtual) {
    license.startTrial(); // la prova parte al primo mixer vero
    const s = license.state();
    const today = new Date().toDateString();
    if (s.kind === 'trial' && s.daysLeft <= 3 && storage.get('airdesk.trialNote') !== today) {
      storage.set('airdesk.trialNote', today);
      notify(t('Prova gratuita: {0} giorni rimasti', s.daysLeft));
    }
    // troppo tempo senza internet: un avviso al giorno, al collegamento (mai a metà concerto)
    if (s.kind === 'licensed' && s.renewIn && storage.get('airdesk.renewNote') !== today) {
      storage.set('airdesk.renewNote', today);
      notify(t('Collega il dispositivo a internet entro {0} giorni per rinnovare la licenza.', s.renewIn));
    }
  }
  // l'ultimo mix visto sul mixer vero: da lì parte il lavoro senza mixer
  if (wasOnline && status !== 'online') saveLastMix();
  wasOnline = status === 'online' && !transport.isOffline;
  statusEl.dataset.status = status;
  const name = virtual ? '' : info ? `${info.name} · ${info.model}` : mixer.ip ?? '';
  statusEl.querySelector('.status-text').textContent = virtual ? 'Senza mixer' : STATUS_TEXT[status];
  statusEl.querySelector('.status-short').textContent = virtual ? 'Virtuale' : STATUS_SHORT[status];
  document.body.classList.toggle('no-mixer', virtual);
  statusEl.title = `${STATUS_TEXT[status]}${name && status !== 'disconnected' ? ` · ${name}` : ''}`;
  statusEl.querySelector('.status-name').textContent = status === 'disconnected' ? '' : name;
  // lo screen reader dice i cambi di stato; "Mixer non risponde" interrompe, è urgente
  if (status !== spokenStatus) {
    spokenStatus = status;
    announce(virtual ? 'Lavori senza mixer' : `${STATUS_TEXT[status]}${status === 'online' && name ? `, ${name}` : ''}`, { urgent: status === 'lost' });
  }
  document.body.classList.toggle('offline', status !== 'online');
  // connessione persa: barra arancione su tutto (anche nel monitor), fader attenuati, vibrazione forte
  const lost = status === 'lost' && !virtual;
  if (lost && !document.body.classList.contains('lost')) [0, 180, 360].forEach(ms => setTimeout(() => haptic(true), ms));
  document.body.classList.toggle('lost', lost);
  lostBanner.hidden = !lost;
  // pulsante pieno solo quando c'è da collegarsi: da connessi diventa un tasto come gli altri
  document.getElementById('connect-btn').classList.toggle('ghost', status === 'online');
});
document.getElementById('lost-connect').addEventListener('click', () => document.getElementById('connect-btn').click());
let bridgeWasDown = false;
transport.onStatus = s => {
  // senza mixer il ponte non serve: se cade o torna (rete che cambia) l'app non si muove
  if (transport.isOffline) {
    document.body.classList.remove('bridge-down');
    if (s === 'closed') bridgeWasDown = true;
    return;
  }
  document.body.classList.toggle('bridge-down', s === 'closed');
  // Il ponte è ripartito dopo un'interruzione: nuova sessione UDP, si rilegge tutto.
  if (s === 'open' && bridgeWasDown && mixer.ip) mixer.resubscribe();
  if (s === 'closed') bridgeWasDown = true;
};

// --- finestra connessione --------------------------------------------------------------

const connectDialog = document.getElementById('connect-dialog');
const foundList = document.getElementById('found-list');
const ipInput = document.getElementById('ip-input');

function saveLastMix() {
  if (transport.isOffline) return;
  const scene = captureScene(mixer, allAddresses, 'Ultimo mix');
  if (Object.keys(scene.params).length > 100) storage.set(LAST_MIX_KEY, JSON.stringify(scene));
}
setInterval(() => { if (mixer.status === 'online') saveLastMix(); }, 60_000);

// Prova finita e niente licenza: il mixer vero non si comanda (il virtuale sì). Eccezione: il monitor
// bloccato del musicista aperto da QR, che regola solo il suo mix; uscendone ci si scollega.
// Una prova che finisce durante il concerto non interrompe niente: si controlla solo al collegamento.
let musicianOnly = false;
// appena attivata la licenza ci si collega al mixer che era stato bloccato
license.onChange(s => {
  const ip = storage.get(LAST_IP_KEY);
  if (s.kind === 'licensed' && ip && mixer.status === 'disconnected') { musicianOnly = false; mixer.connect(ip, allAddresses); }
});
const blocked = (ip, opts = {}) => ip !== OFFLINE_IP && !opts.monitor && !license.canControl();
async function connectTo(ip, opts = {}) {
  if (blocked(ip, opts)) {
    connectDialog.close();
    account.open();
    return;
  }
  musicianOnly = ip !== OFFLINE_IP && !license.canControl();
  if (ip !== OFFLINE_IP) storage.set(LAST_IP_KEY, ip); // il mixer virtuale non riparte da solo
  connectDialog.close();
  await mixer.connect(ip, allAddresses);
}

async function scan() {
  foundList.innerHTML = '<li class="hint">Ricerca in corso…</li>';
  let mixers = [];
  try {
    mixers = await transport.discover();
  } catch (err) {
    foundList.innerHTML = '<li class="hint"></li>';
    foundList.firstChild.textContent = err.message; // come testo, mai come HTML
    return;
  }
  foundList.innerHTML = '';
  if (!mixers.length) {
    foundList.innerHTML = '<li class="hint">Nessun mixer trovato. Controlla che sia sulla stessa rete o inserisci l’IP.</li>';
    return;
  }
  for (const m of mixers) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'found';
    btn.innerHTML = `<strong></strong><span></span>`;
    btn.querySelector('strong').textContent = m.name;
    btn.querySelector('span').textContent = `${m.model} · ${m.ip} · firmware ${m.version}`;
    btn.addEventListener('click', () => connectTo(m.ip));
    li.append(btn);
    foundList.append(li);
  }
}

// Da collegati la finestra mostra prima il mixer in uso; la ricerca di altri sta dietro "Cambia mixer".
const currentRow = document.getElementById('current-mixer');
const changeBtn = document.getElementById('change-mixer');
function showSearch(on) {
  connectDialog.classList.toggle('searching', on);
  changeBtn.hidden = on;
  if (on) scan();
}
document.getElementById('connect-btn').addEventListener('click', () => {
  ipInput.value = storage.get(LAST_IP_KEY) ?? '';
  const linked = mixer.status !== 'disconnected';
  currentRow.hidden = !linked;
  if (linked) {
    const virtual = transport.isOffline;
    currentRow.dataset.status = mixer.status;
    document.getElementById('current-name').textContent = virtual ? t('Mixer virtuale') : mixer.info?.name ?? mixer.ip ?? '';
    document.getElementById('current-detail').textContent = virtual ? '' : [mixer.info?.model, mixer.ip].filter(Boolean).join(' · ');
  }
  connectDialog.showModal();
  showSearch(!linked);
});
document.getElementById('scan-btn').addEventListener('click', () => showSearch(true));
changeBtn.addEventListener('click', () => showSearch(true));
document.getElementById('disconnect-btn').addEventListener('click', async () => {
  // sul palco un tocco per sbaglio spegnerebbe il controllo del mixer: si chiede conferma
  const ok = await ask({
    title: t('Disconnettere il mixer?'),
    message: t('L’app smette di controllare il mixer. L’audio non cambia: il mixer continua a suonare come ora.'),
    confirmText: t('Disconnetti'),
    danger: true,
  });
  if (!ok) return;
  mixer.disconnect();
  connectDialog.close();
});
document.getElementById('ip-form').addEventListener('submit', e => {
  e.preventDefault();
  const ip = ipInput.value.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) connectTo(ip);
  else ipInput.setCustomValidity(t('Inserisci un indirizzo IP, es. 192.168.1.50'));
  ipInput.reportValidity();
});
ipInput.addEventListener('input', () => ipInput.setCustomValidity(''));
document.getElementById('offline-btn').addEventListener('click', () => connectTo(OFFLINE_IP));
// Modello del mixer virtuale: mostra solo le prese che ha quel mixer
const offlineModel = document.getElementById('offline-model');
for (const m of MODEL_LIST) offlineModel.add(new Option(m.label, m.id));
offlineModel.value = modelFor(storage.get(VIRTUAL_MODEL_KEY)).id;
offlineModel.addEventListener('change', () => {
  storage.set(VIRTUAL_MODEL_KEY, offlineModel.value);
  if (transport.isOffline && mixer.status !== 'disconnected') setModel(offlineModel.value);
});
// telefono: collegati tramite computer; app per computer: condividi con telefoni
initMoreMenu();
const pcLink = initPcLink({
  native, realTransport, storage, mixer, connectTo, connectDialog,
  isOffline: () => transport.isOffline,
  // QR del musicista inquadrato: monitor di quel bus, bloccato (monitorView è creato più sotto)
  openMonitor: mon => monitorView.enter(mon.bus, { locked: true, channels: mon.ch }),
});

// --- editor nome/colore ---------------------------------------------------------------

const editDialog = document.getElementById('edit-dialog');
const iconPicker = document.getElementById('icon-picker');
const editName = document.getElementById('edit-name');
const swatches = document.getElementById('swatches');
let editing = null;

COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.title = c.name;
  b.setAttribute('aria-label', `Colore ${c.name}`);
  b.dataset.index = i;
  applyColor(b, i);
  b.addEventListener('click', () => {
    swatches.querySelectorAll('.swatch').forEach(s => s.setAttribute('aria-pressed', String(s === b)));
  });
  swatches.append(b);
});

// icona: "Automatica" (dal nome, si aggiorna mentre scrivi), "Nessuna" o una delle icone
function iconButton(choice, svg, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-choice';
  b.dataset.choice = choice;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = svg;
  b.addEventListener('click', () => {
    iconPicker.querySelectorAll('.icon-choice').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    haptic();
  });
  return b;
}
iconPicker.append(
  iconButton('auto', '', t('Automatica (dal nome)')),
  iconButton('none', '<span class="icon-none" aria-hidden="true"></span>', t('Nessuna icona')),
  ...ICONS.map(([id, label]) => iconButton(id, iconSvg(id), t(label))));
const autoIcon = () => {
  const b = iconPicker.querySelector('[data-choice="auto"]');
  const guess = guessIcon(editName.value || editing?.label);
  b.innerHTML = `${guess ? iconSvg(guess) : ''}<span class="icon-auto">${t('Auto')}</span>`;
};
editName.addEventListener('input', autoIcon);

function openEditor(strip) {
  editing = strip;
  const choice = iconChoice(strip.id);
  iconPicker.querySelectorAll('.icon-choice').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.choice === choice)));
  document.getElementById('edit-title').textContent = strip.label;
  editName.value = mixer.get(`${strip.base}/config/name`, '');
  const color = mixer.get(`${strip.base}/config/color`, 0);
  swatches.querySelectorAll('.swatch').forEach(s => s.setAttribute('aria-pressed', String(Number(s.dataset.index) === color)));
  autoIcon();
  editDialog.showModal();
  // si apre per rinominare: cursore nel nome, già tutto selezionato (si scrive sopra)
  editName.focus();
  editName.select();
}

document.getElementById('edit-cancel').addEventListener('click', () => editDialog.close());
document.getElementById('edit-form').addEventListener('submit', e => {
  if (e.submitter?.value !== 'save' || !editing) return;
  mixer.set(`${editing.base}/config/name`, editName.value.slice(0, 12), 's');
  const selected = swatches.querySelector('[aria-pressed="true"]');
  if (selected) mixer.set(`${editing.base}/config/color`, Number(selected.dataset.index), 'i');
  const icon = iconPicker.querySelector('[aria-pressed="true"]')?.dataset.choice ?? 'auto';
  if (icon !== iconChoice(editing.id)) setIconChoice(editing.id, icon);
});

// --- rilevatore feedback ------------------------------------------------------------

createFeedbackUI({ mixer, monitor: feedback, editor, storage });

// --- modalità monitor (in-ear) -------------------------------------------------------------

const pin = createPin(storage);
const monitorView = createMonitor({ mixer, strips, links, editor, storage, view, viewPanel, pin, musicianQr: pcLink.showMonitorQr,
  onExit: () => { if (musicianOnly) { musicianOnly = false; mixer.disconnect(); account.open(); } } });
document.getElementById('monitor-btn').addEventListener('click', () => monitorView.enter());

// --- modalità Focus: pianta del palco ----------------------------------------------------------
const focusView = createFocus({ mixer, strips, links, editor, layers, onLayer: id => showTab('layer', id) });
document.getElementById('focus-btn').addEventListener('click', () => focusView.enter());

// --- scene, snapshot e impostazioni -------------------------------------------------------------

const scenes = createScenes({
  mixer, addresses: allAddresses, strips, onReload: () => mixer.resubscribe(),
  offline: { active: () => transport.isOffline, get hasWork() { return offline.hasWork; }, work: () => offline.work(), reset: () => offline.reset() },
});
document.getElementById('scenes-btn').addEventListener('click', () => scenes.open());
const setlist = createSetlist({ mixer, scenes, storage, mixerEl: document.querySelector('.mixer') });
// Nome leggibile di un parametro per il MIDI: "Voce 1 · fader", "Kick · mute", "Snare · mandata Monitor 2"…
function describeAddress(address) {
  const strip = strips.filter(s => address.startsWith(`${s.base}/`)).sort((a, b) => b.base.length - a.base.length)[0];
  if (!strip) return address;
  const name = mixer.get(`${strip.base}/config/name`) || strip.label;
  const tail = address.slice(strip.base.length + 1);
  const send = tail.match(/^mix\/(\d\d)\/level$/);
  const what = send ? `mandata ${Number(send[1]) <= 6 ? `Bus ${Number(send[1])}` : `FX ${Number(send[1]) - 6}`}`
    : { 'mix/fader': 'fader', fader: 'fader', 'mix/on': 'mute', on: 'mute', 'mix/pan': 'pan' }[tail] ?? tail;
  return `${name} · ${what}`;
}
const midi = createMidi({
  mixer,
  storage,
  describe: describeAddress,
  requestAccess: native ? () => nativeMidiAccess(udpPlugin) : null,
  actions: {
    'setlist-next': { label: 'Scaletta: brano successivo', run: () => setlist.next() },
    'setlist-prev': { label: 'Scaletta: brano precedente', run: () => setlist.prev() },
  },
});
// cambiando lingua l'app si ricarica: chi lavora senza mixer ci ritorna
const RESUME_OFFLINE = 'xair.resumeOffline';
const onLanguage = () => {
  saveLastMix();
  offline.flush();
  try { if (transport.isOffline) sessionStorage.setItem(RESUME_OFFLINE, '1'); } catch { /* non disponibile */ }
};
const settings = createSettings({ account: license.state().kind === 'off' ? null : account, mixer, addresses: allAddresses, onReload: () => mixer.resubscribe(), onTour: () => startTour({ storage }), pin, midi, onLanguage });
document.getElementById('settings-btn').addEventListener('click', () => settings.open());

// --- avvio ------------------------------------------------------------------------

// ?ip=192.168.1.9 nell'indirizzo collega subito a quel mixer (link salvati, prove automatiche)
const urlIp = new URLSearchParams(location.search).get('ip');
let resumeOffline = false;
try { resumeOffline = sessionStorage.getItem(RESUME_OFFLINE) === '1'; sessionStorage.removeItem(RESUME_OFFLINE); } catch { /* non disponibile */ }
const lastIp = resumeOffline ? OFFLINE_IP : /^[\d.]+$/.test(urlIp ?? '') ? urlIp : storage.get(LAST_IP_KEY);
// all'avvio: il monitor bloccato del musicista riparte anche senza licenza (vedi connectTo)
const lockedMonitor = (() => { try { const m = JSON.parse(storage.get('xair.monitor') ?? '{}'); return m.active && m.locked; } catch { return false; } })();
if (lastIp) licenseReady.then(() => {
  if (blocked(lastIp, { monitor: lockedMonitor })) return splashDone.then(() => account.open());
  musicianOnly = lastIp !== OFFLINE_IP && !license.canControl();
  mixer.connect(lastIp, allAddresses);
});
const askConnection = () => {
  if (!lastIp && mixer.status === 'disconnected') document.getElementById('connect-btn').click();
};
// al primo avvio: lingua, aspetto e licenza, poi il tutorial, poi (se serve) la ricerca del mixer;
// ?ip= (link e prove) salta tutto
const tour = () => startTour({ storage, onClose: askConnection });
splashDone.then(compatNotice).then(async () => {
  if (urlIp) return askConnection();
  if (!welcomeDone(storage, tourDone(storage))) {
    await licenseReady;
    const licensing = license.state().kind !== 'off';
    startWelcome({ storage, license: licensing ? license : null, account: licensing ? account : null, onLanguage, onClose: tour });
  } else if (!tourDone(storage)) tour();
  else askConnection();
});
