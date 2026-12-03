// Prove automatiche dell'interfaccia: l'app vera (public/) in jsdom, collegata al simulatore
// tramite il ponte, su porte di prova (simulatore 10031, ponte 8097) per non disturbare nulla.
// Uso: cd tools/test && npm install && npm test

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import WS from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SIM_PORT = 10031;
const BRIDGE_PORT = 8097;
const { startSimulator } = await import(`${ROOT}/server/simulator.js`);
const { startBridge } = await import(`${ROOT}/server/bridge.js`);
const sim = startSimulator({ port: SIM_PORT });
const bridge = startBridge({ port: BRIDGE_PORT, host: '127.0.0.1', quiet: true, mixerPort: SIM_PORT });
const simValue = a => sim.state.get(a)?.value;
// altezza finta di un fader (jsdom non impagina): 300 px come li vede il dito
const tall = el => {
  Object.defineProperty(el, 'clientHeight', { value: 300 });
  el.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width: 50, height: 300, right: 50, bottom: 300 });
};
// valore del fader di un canale come lo mostra l'app (posizione del cursore)
const mixerValue = a => Number(w.document.querySelector(`.strip[data-id=ch${Number(a.match(/^\/ch\/(\d\d)\/mix\/fader$/)[1])}] .fader-cap`).style.getPropertyValue('--v'));

// --- finestra jsdom con quello che manca rispetto a un browser ---------------------------------
const html = fs.readFileSync(`${ROOT}/public/index.html`, 'utf8').replace(/<script type="module"[^>]*><\/script>/, '');
const dom = new JSDOM(html, { url: `http://localhost:${BRIDGE_PORT}/`, pretendToBeVisual: true });
const w = dom.window;
const errors = [];
w.addEventListener('error', e => errors.push(e.message));
process.on('unhandledRejection', e => errors.push(String(e)));
w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
w.HTMLDialogElement.prototype.close = function () { if (this.open) { this.open = false; this.dispatchEvent(new w.Event('close')); } };
w.Element.prototype.setPointerCapture = () => {};
w.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
w.HTMLCanvasElement.prototype.getContext = () => ctx;
for (const k of ['window', 'document', 'location', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLElement', 'Option', 'navigator', 'getComputedStyle', 'MutationObserver'])
  Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
globalThis.WebSocket = WS;
w.localStorage.setItem('xair.lastIp', '127.0.0.1');
w.localStorage.setItem('xair.lang', 'it'); // le prove controllano i testi italiani

// controller MIDI finto (Web MIDI non esiste in jsdom)
const midiInput = { name: 'Controller di prova', onmidimessage: null };
Object.defineProperty(w.navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([['1', midiInput]]), onstatechange: null }), configurable: true });
let midiClock = 0;
const midiSend = (...data) => midiInput.onmidimessage?.({ data: Uint8Array.from(data), timeStamp: (midiClock += 1000) });

// sintesi vocale finta: si registra cosa direbbe la guida vocale
const spoken = [];
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.speechSynthesis = { speak: u => spoken.push(u.text), cancel() {}, getVoices: () => [], pending: false, addEventListener() {} };

await import(`${ROOT}/public/js/app.js`);

// --- strumenti ---------------------------------------------------------------------------------
const $ = s => w.document.querySelector(s);
const $$ = s => [...w.document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(cond, ms = 8000, what = 'condizione') {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`tempo scaduto: ${what}`);
    await sleep(50);
  }
}
// MouseEvent senza pointerType: per l'app vale come un dito (zona morta e doppio tocco attivi)
const pointer = (el, type, y, x = 10) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
const near = (a, b, tol = 0.005) => Math.abs(a - b) < tol;
const drag = async (el, from, to, x = 10, gap = 0) => {
  pointer(el, 'pointerdown', from);
  if (x !== 10) pointer(el, 'pointermove', from, x);
  for (let y = from - 2; y >= to; y -= 2) {
    pointer(el, 'pointermove', y, x);
    if (gap) await sleep(gap); // movimenti su più fotogrammi, come un dito vero
  }
  await sleep(60);
  pointer(el, 'pointerup', to, x);
};
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}
const assert = (c, msg) => { if (!c) throw new Error(msg); };

// --- prove ------------------------------------------------------------------------------------
await test('connessione al simulatore', async () => {
  await until(() => $('#status').dataset.status === 'online', 8000, 'stato online');
  await until(() => $('.strip[data-id=ch1] .scribble').textContent !== 'Ch 1', 8000, 'nomi dei canali');
});

await test('primo avvio: prima lingua, aspetto (anche effetto vetro) e licenza, poi il tutorial', async () => {
  for (let i = 0; i < 25 && !$('dialog.welcome')?.open; i++) await sleep(100);
  const welcome = $('dialog.welcome');
  assert(welcome?.open, 'benvenuto non aperto al primo avvio');
  assert(!$('dialog.tour'), 'il tutorial non deve partire prima del benvenuto');
  assert($('#welcome-title').textContent === 'Prima di iniziare', `titolo: ${$('#welcome-title').textContent}`);
  const labels = $$('.welcome .choice-label').map(e => e.textContent);
  for (const l of ['Lingua', 'Tema', 'Effetto vetro', 'Dimensione']) assert(labels.includes(l), `manca ${l}`);
  const glassBtn = v => $$('.welcome .segmented button').find(b => b.dataset.value === v && b.closest('.choice').querySelector('.choice-label').textContent === 'Effetto vetro');
  glassBtn('on').click();
  assert(w.document.documentElement.dataset.glass === 'on' && w.localStorage.getItem('airdesk.glass') === 'on', 'vetro non acceso');
  glassBtn('off').click();
  assert(w.document.documentElement.dataset.glass === 'off', 'vetro non spento');
  // pagine fino alla fine (la licenza c'è solo se le licenze sono accese)
  for (let i = 0; i < 3 && $('dialog.welcome'); i++) $('.welcome-next').click();
  assert(!$('dialog.welcome'), 'benvenuto non chiuso');
  assert(w.localStorage.getItem('airdesk.welcome') === 'done', 'benvenuto non segnato come visto');
});

await test('tutorial: al primo avvio, si scorre fino alla fine e non riappare', async () => {
  // il tutorial aspetta la fine dell'apertura animata (al massimo 1,8 s)
  for (let i = 0; i < 25 && !$('dialog.tour')?.open; i++) await sleep(100);
  const tour = $('dialog.tour');
  assert(tour?.open, 'tutorial non aperto al primo avvio');
  const title = () => $('#tour-title').textContent;
  assert(title() === 'Benvenuto in AirDesk', `primo passo: ${title()}`);
  assert($('.tour-back').hidden, 'Indietro visibile al primo passo');
  $('.tour-next').click();
  assert(title() === 'Collegati al mixer', `secondo passo: ${title()}`);
  $('.tour-back').click();
  assert(title() === 'Benvenuto in AirDesk', 'Indietro non torna al passo precedente');
  const seen = [];
  for (let i = 0; i < 20 && $('dialog.tour'); i++) {
    seen.push(title());
    $('.tour-next').click();
  }
  assert(!$('dialog.tour'), 'il tutorial non si chiude alla fine');
  assert(seen.length === 10 && seen.at(-1) === 'Tutto pronto', `passi: ${seen.join(' / ')}`);
  assert(w.localStorage.getItem('xair.tour') === 'done', 'tutorial non segnato come visto');
  assert(!$('#connect-dialog').open, 'finestra di connessione aperta anche se c\'è già un mixer');
});

await test('tutorial: si rivede da Impostazioni e si salta', async () => {
  $('#settings-btn').click();
  [...$$('.settings-dialog button')].find(b => b.textContent === 'Rivedi il tutorial').click();
  assert($('dialog.tour')?.open && !$('dialog.settings-dialog').open, 'tutorial non riaperto');
  $('.tour-skip').click();
  assert(!$('dialog.tour'), 'Salta non chiude il tutorial');
});

await test('fader: trascinamento arriva al mixer', async () => {
  const fader = $('.strip[data-id=ch1] .fader');
  tall(fader);
  const before = simValue('/ch/01/mix/fader');
  pointer(fader, 'pointerdown', 200);
  for (let y = 198; y >= 150; y -= 2) pointer(fader, 'pointermove', y);
  await sleep(60); // un fotogramma per applicare l'ultimo movimento
  pointer(fader, 'pointerup', 150);
  await until(() => Math.abs(simValue('/ch/01/mix/fader') - before) > 0.1, 3000, 'valore nel simulatore');
  assert($('.strip[data-id=ch1] .db-val').textContent !== '', 'testo dB vuoto');
});

await test('vibrazione: scatti trascinando il fader, deciso a 0 dB, spenta non vibra', async () => {
  const { startHaptics, setHaptics, hapticStep, haptic } = await import(`${ROOT}/public/js/haptics.js`);
  const taps = [];
  startHaptics({ haptic: async ({ strong }) => { taps.push(strong); } });
  // passi: leggero; arrivare o attraversare il punto di riferimento: deciso; lasciarlo: leggero
  const one = (a, b) => { taps.length = 0; hapticStep(a, b, [10]); return taps[0]; };
  await sleep(30);
  assert(one(8, 9) === false, 'passo normale');
  await sleep(30);
  assert(one(9, 10) === true, 'arrivo a 0 dB');
  await sleep(30);
  assert(one(10, 11) === false, 'lascia 0 dB');
  await sleep(30);
  assert(one(13, 7) === true, 'attraversa 0 dB di corsa');
  // trascinamento vero del fader
  taps.length = 0;
  const fader = $('.strip[data-id=ch4] .fader');
  tall(fader);
  pointer(fader, 'pointerdown', 200);
  for (let y = 198; y >= 120; y -= 2) { pointer(fader, 'pointermove', y); await sleep(30); }
  pointer(fader, 'pointerup', 120);
  assert(taps.length >= 3, `scatti durante il trascinamento: ${taps.length}`);
  // spenta
  setHaptics('off');
  taps.length = 0;
  await sleep(30);
  haptic(true);
  assert(taps.length === 0, 'spenta vibra ancora');
  setHaptics('on');
  startHaptics(null);
});

await test('fader: i valori in arrivo non lo fanno saltare mentre lo si tiene', async () => {
  const fader = $('.strip[data-id=ch2] .fader');
  tall(fader);
  pointer(fader, 'pointerdown', 200);
  pointer(fader, 'pointermove', 140);
  await sleep(60);
  const shown = $('.strip[data-id=ch2] .db-val').textContent;
  // un altro dispositivo (qui: il simulatore) manda un valore diverso mentre il dito è sul fader
  const sock = (await import('node:dgram')).default.createSocket('udp4');
  const { encode } = await import(`${ROOT}/server/osc.js`);
  sock.send(encode('/ch/02/mix/fader', [{ type: 'f', value: 0.1 }]), SIM_PORT, '127.0.0.1');
  await sleep(300);
  sock.close();
  assert($('.strip[data-id=ch2] .db-val').textContent === shown, 'il fader è saltato');
  pointer(fader, 'pointerup', 140);
});

await test('schede senza errori', async () => {
  for (const g of ['bus', 'dca', 'fx', 'routing', 'meters', 'input']) {
    $(`.topbar .tab[data-group=${g}]`).click();
    await sleep(100);
  }
  assert($('#strips').dataset.group === 'input', 'scheda finale');
});

await test('Vista: nascondere e rimostrare canali', async () => {
  $('#view-btn').click();
  assert(!$('.view-channels').hidden, 'sezione Canali nascosta nel mixer principale');
  $$('.view-dialog .view-picks .toggle')[2].click();
  assert($('.strip[data-id=ch3]').classList.contains('user-hidden'), 'ch3 non nascosto');
  $('.view-all').click();
  assert(!$$('#strips .strip.user-hidden').length, 'canali ancora nascosti');
  $('.view-close').click();
});

await test('pannello canale: preset e schede', async () => {
  $('.strip[data-id=ch1] .scribble').click();
  assert(!$('.editor').hidden, 'pannello chiuso');
  assert($('.editor .preset-select'), 'menu dei preset mancante');
  for (const t of $$('.editor-tabs .tab')) { t.click(); await sleep(50); }
  $('.editor .close').click();
});

await test('doppio tocco: punto dell\'EQ grafico a 0 dB', async () => {
  $('.strip[data-id=ch1] .scribble').click();
  $('.editor-tabs .tab[data-tab=eq]').click();
  await sleep(100);
  await until(() => !near(simValue('/ch/01/eq/2/g'), 0.5, 0.01), 3000, 'banda 2 già a 0 dB');
  const node = $$('.editor .eq-node:not(.hp)')[1];
  const at = { bubbles: true, clientX: 50, clientY: 50, button: 0 };
  for (let i = 0; i < 2; i++) {
    node.dispatchEvent(new w.MouseEvent('pointerdown', at));
    $('.editor .eq-graph').dispatchEvent(new w.MouseEvent('pointerup', at));
  }
  await until(() => near(simValue('/ch/01/eq/2/g'), 0.5, 0.01), 3000, 'banda 2 a 0 dB');
  $('.editor .close').click();
});

await test('EQ grafico di bus e main: si sceglie il tipo e si azzera', async () => {
  for (const [id, base] of [['bus1', '/bus/1'], ['lr', '/lr']]) {
    $(`.strip[data-id=${id}] .scribble`).click();
    $('.editor-tabs .tab[data-tab=eq]').click();
    await sleep(50);
    const peq = $('.editor .eq-peq'), geq = $('.editor .eq-geq');
    assert(peq && geq, `${id}: viste EQ mancanti`);
    assert(!peq.hidden && geq.hidden, `${id}: all'inizio deve vedersi il parametrico`);
    const pick = label => [...$$('.editor .segmented button')].find(b => b.textContent === label);
    pick('Grafico').click();
    await until(() => simValue(`${base}/eq/mode`) === 1, 3000, `${id}: modo nel simulatore`);
    await until(() => peq.hidden && !geq.hidden, 3000, `${id}: vista grafica`);
    assert(geq.querySelectorAll('.geq-band').length === 31, `${id}: bande ${geq.querySelectorAll('.geq-band').length}`);
    assert(geq.querySelectorAll('.geq-rta').length === 31 && geq.querySelector('.geq-rta-btn'), `${id}: RTA dietro i cursori mancante`);
    sim.state.set(`${base}/geq/1k`, { type: 'f', value: 0.8 });
    geq.querySelector('.geq-flat').click();
    await until(() => near(simValue(`${base}/geq/1k`), 0.5, 0.01), 3000, `${id}: banda 1k azzerata`);
    pick('Parametrico').click();
    await until(() => simValue(`${base}/eq/mode`) === 0 && !peq.hidden, 3000, `${id}: ritorno al parametrico`);
    $('.editor .close').click();
  }
});

await test('sistema vecchio: avviso con un solo tasto, niente avviso sui sistemi nuovi', async () => {
  const { needsUpdate, compatNotice } = await import(`${ROOT}/public/js/compat.js`);
  const oldEngine = () => false, newEngine = () => true;
  assert(needsUpdate(oldEngine) && !needsUpdate(newEngine) && !needsUpdate(null), 'rilevamento sbagliato');
  await compatNotice(newEngine);
  assert(!$('dialog.ask-dialog'), 'avviso mostrato su un sistema nuovo');
  const closed = compatNotice(oldEngine);
  const dlg = $('dialog.ask-dialog');
  assert(dlg?.open, 'avviso non mostrato');
  assert(dlg.querySelector('[value=cancel]').hidden, 'tasto Annulla visibile');
  dlg.querySelector('[value=ok]').click();
  await closed;
});

await test('monitor: entra ed esce', async () => {
  $('#monitor-btn').click();
  assert(!$('.monitor-view').hidden, 'monitor non aperto');
  $('.mon-view').click();
  assert($('.view-channels').hidden, 'Canali del mixer principale visibili nel monitor');
  $('.view-close').click();
  $('.mon-exit').click();
  assert($('.monitor-view').hidden, 'monitor non chiuso');
});

await test('monitor: QR del musicista con bus e canali, che riporta allo stesso mix', async () => {
  const { parseLink } = await import(`${ROOT}/public/js/pc-link.js`);
  $('#monitor-btn').click();
  $('.mon-qr').click();
  const dlg = $('#mon-qr-dialog');
  assert(dlg.open, 'finestra del QR non aperta');
  await until(() => dlg.querySelector('.share-qr svg'), 3000, 'QR disegnato');
  assert(/Bus|Mix/.test(dlg.querySelector('h2').textContent), 'titolo senza il bus');
  dlg.querySelector('.mon-qr-close').click();
  $('.mon-exit').click();
  // il testo del QR: lo stesso che legge il telefono del musicista
  const { linkText } = await import(`${ROOT}/public/js/pc-link.js`);
  const text = linkText(['192.168.1.10', '10.0.0.2'], 'ABCD2345', { bus: 3, ch: ['ch1', 'ch2', 'rtn1', 'xx9'] });
  assert(text.length < 80, `QR troppo lungo: ${text}`);
  const pc = parseLink(text.replace('ABCD2345', 'abcd2345'));
  assert(pc?.kind === 'pc' && pc.key === 'ABCD2345' && pc.ips.length === 2, 'QR del computer letto male');
  assert(pc.mon?.bus === 3 && pc.mon.ch.join() === 'ch1,ch2,rtn1', `bus o canali letti male: ${pc.mon?.ch}`);
  const mx = parseLink('airdesk://mixer?ip=192.168.1.50&mon=2');
  assert(mx?.kind === 'mixer' && mx.ips[0] === '192.168.1.50' && mx.mon.bus === 2, 'QR del mixer letto male');
  assert(!parseLink('airdesk://pc?ip=192.168.1.10&mon=2') && !parseLink('https://example.com') && !parseLink('airdesk://mixer?ip=999.1.1.1'), 'QR sbagliati accettati');
  assert(parseLink('airdesk://mixer?ip=192.168.1.50&mon=9').mon === null, 'bus fuori dai limiti accettato');
});

await test('annulla e ripeti: un trascinamento è un solo passo', async () => {
  const fader = $('.strip[data-id=ch3] .fader');
  tall(fader);
  const before = simValue('/ch/03/mix/fader');
  await drag(fader, 200, 120, 10, 25);
  await until(() => Math.abs(simValue('/ch/03/mix/fader') - before) > 0.1, 3000, 'trascinamento nel simulatore');
  const after = simValue('/ch/03/mix/fader');
  assert(!$('#undo-btn').disabled, 'Annulla disattivato');
  $('#undo-btn').click();
  await until(() => near(simValue('/ch/03/mix/fader'), before), 3000, 'valore di partenza dopo Annulla');
  assert(!$('#redo-btn').disabled, 'Ripeti disattivato');
  $('#redo-btn').click();
  await until(() => near(simValue('/ch/03/mix/fader'), after), 3000, 'valore finale dopo Ripeti');
  // da tastiera
  w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  await until(() => near(simValue('/ch/03/mix/fader'), before), 3000, 'Ctrl+Z');
  assert($('#redo-btn').disabled === false, 'Ripeti dopo Ctrl+Z');
});

await test('mute: Annulla lo riaccende', async () => {
  const mute = $('.strip[data-id=ch6] .mute');
  const before = simValue('/ch/06/mix/on');
  mute.click();
  await until(() => simValue('/ch/06/mix/on') !== before, 3000, 'mute nel simulatore');
  $('#undo-btn').click();
  await until(() => simValue('/ch/06/mix/on') === before, 3000, 'mute annullato');
});

await test('movimento fine: dito allontanato di lato', async () => {
  const fader = $('.strip[data-id=ch4] .fader');
  tall(fader);
  const before = simValue('/ch/04/mix/fader');
  await drag(fader, 200, 150, 210); // 50 px in su, 200 px di lato: un quinto della corsa normale
  await until(() => !near(simValue('/ch/04/mix/fader'), before, 0.001), 3000, 'movimento nel simulatore');
  const delta = simValue('/ch/04/mix/fader') - before;
  assert(delta > 0.015 && delta < 0.06, `spostamento ${delta.toFixed(3)} invece di circa 0.03`);
  assert(!fader.classList.contains('fine'), 'segnale "fine" rimasto dopo il rilascio');
});

await test('doppio tocco: fader a 0 dB', async () => {
  const fader = $('.strip[data-id=ch5] .fader');
  await drag(fader, 200, 100);
  await until(() => !near(simValue('/ch/05/mix/fader'), 0.75), 3000, 'fader spostato');
  for (let i = 0; i < 2; i++) {
    pointer(fader, 'pointerdown', 100);
    pointer(fader, 'pointerup', 100);
  }
  await until(() => near(simValue('/ch/05/mix/fader'), 0.75), 3000, 'fader a 0 dB');
});

await test('blocco: ferma la tastiera e si sblocca tenendo premuto', async () => {
  $('#lock-btn').click();
  assert(!$('#lock-overlay').hidden && w.document.body.classList.contains('locked'), 'non bloccato');
  const before = simValue('/ch/03/mix/fader');
  w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
  await sleep(200);
  assert(near(simValue('/ch/03/mix/fader'), before), 'Ctrl+Y ha agito con i comandi bloccati');
  const pill = $('#unlock-btn');
  pointer(pill, 'pointerdown', 10);
  await sleep(300);
  pointer(pill, 'pointerup', 10);
  assert(!$('#lock-overlay').hidden, 'sbloccato con un tocco breve');
  pointer(pill, 'pointerdown', 10);
  await sleep(950);
  assert($('#lock-overlay').hidden && !w.document.body.classList.contains('locked'), 'non sbloccato tenendo premuto');
});

// messaggi diretti al simulatore, come da un altro dispositivo
const { encode: oscEncode } = await import(`${ROOT}/server/osc.js`);
const udp = (await import('node:dgram')).default.createSocket('udp4');
const simSend = (address, type, value) => udp.send(oscEncode(address, value === undefined ? [] : [{ type, value }]), SIM_PORT, '127.0.0.1');
// tenere premuto il nome della strip (da tastiera: F2) apre nome, colore e icona
const holdName = strip => strip.querySelector('.scribble').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
const confirmAsk = () => $('dialog.ask-dialog[open] button[type=submit]').click();

await test('copia/incolla: gate ed EQ da un canale all\'altro, mai la +48V', async () => {
  simSend('/ch/09/gate/thr', 'f', 0.31);
  simSend('/ch/09/eq/2/g', 'f', 0.8);
  simSend('/headamp/09/phantom', 'i', 1);
  simSend('/headamp/10/phantom', 'i', 0);
  await sleep(400);
  $('.strip[data-id=ch9] .scribble').click();
  $('.editor .ed-copy').click();
  assert($('.editor .ed-paste').disabled, 'Incolla attivo sullo stesso canale');
  $('.editor .next').click();
  assert(!$('.editor .ed-paste').disabled, 'Incolla disattivato sul canale successivo');
  $('.editor .ed-paste').click();
  assert($('dialog.paste-dialog[open]'), 'finestra Incolla non aperta');
  confirmAsk();
  await until(() => near(simValue('/ch/10/gate/thr'), 0.31) && near(simValue('/ch/10/eq/2/g'), 0.8), 3000, 'gate ed EQ incollati');
  assert(simValue('/headamp/10/phantom') === 0, '+48V incollata');
  $('#undo-btn').click(); // un solo passo annulla tutto l'incolla
  await until(() => !near(simValue('/ch/10/gate/thr'), 0.31) && !near(simValue('/ch/10/eq/2/g'), 0.8), 3000, 'incolla annullato');
  $('.editor .close').click();
});

await test('canali protetti: lo snapshot non tocca il canale protetto', async () => {
  simSend('/-snap/save', 'i', 1);
  await sleep(200);
  simSend('/-snap/01/name', 's', 'Prova');
  await sleep(200);
  const f7 = $('.strip[data-id=ch7] .fader'), f8 = $('.strip[data-id=ch8] .fader');
  [f7, f8].forEach(f => tall(f));
  const snap7 = simValue('/ch/07/mix/fader'), snap8 = simValue('/ch/08/mix/fader');
  await drag(f7, 250, 150);
  await drag(f8, 250, 150);
  await until(() => !near(simValue('/ch/07/mix/fader'), snap7) && !near(simValue('/ch/08/mix/fader'), snap8), 3000, 'fader spostati');
  const moved7 = simValue('/ch/07/mix/fader');
  $('#scenes-btn').click();
  $('.scenes-dialog .tab[data-tab=safe]').click();
  [...$$('.sc-safe-groups .toggle')].find(b => b.textContent === $('.strip[data-id=ch7] .scribble').textContent).click();
  assert($('.sc-safe-note').textContent.includes($('.strip[data-id=ch7] .scribble').textContent), 'nota dei protetti mancante');
  $('.scenes-dialog .tab[data-tab=snap]').click();
  await until(() => !$$('.sc-row')[0].querySelector('.btn').disabled, 3000, 'snapshot 1 caricabile');
  $$('.sc-row')[0].querySelector('.btn').click();
  confirmAsk();
  await until(() => near(simValue('/ch/08/mix/fader'), snap8), 3000, 'ch8 tornato allo snapshot');
  await sleep(1200);
  assert(near(simValue('/ch/07/mix/fader'), moved7), `ch7 protetto cambiato (${simValue('/ch/07/mix/fader')} invece di ${moved7})`);
  $('.scenes-dialog .sc-close').click();
});

await test('scaletta: brani in ordine, Successivo e pedale (anche a schermo bloccato)', async () => {
  for (const [slot, value, name] of [[2, 0.3, 'Brano B'], [3, 0.6, 'Brano C']]) {
    simSend('/ch/03/mix/fader', 'f', value);
    await sleep(150);
    simSend('/-snap/save', 'i', slot);
    await sleep(150);
    simSend(`/-snap/${String(slot).padStart(2, '0')}/name`, 's', name);
    await sleep(150);
  }
  $('#scenes-btn').click();
  $('.scenes-dialog .tab[data-tab=setlist]').click();
  const pick = $('.sl-pick');
  await until(() => [...pick.options].some(o => o.value === '3'), 3000, 'snapshot nella scelta');
  for (const v of ['2', '3']) {
    pick.value = v;
    $('.sl-add .btn').click();
  }
  assert($$('.sl-item').length === 2, `brani in scaletta: ${$$('.sl-item').length}`);
  $('.scenes-dialog .sc-close').click();
  const bar = $('.setlist-bar');
  assert(!bar.hidden && $('.sl-now').textContent === 'Scaletta: 2 brani', `barra: ${$('.sl-now').textContent}`);
  simSend('/ch/03/mix/fader', 'f', 0.9);
  await sleep(200);
  $('.sl-go').click();
  await until(() => near(simValue('/ch/03/mix/fader'), 0.3), 3000, 'primo brano caricato senza domande');
  assert(!$('dialog.ask-dialog[open]'), 'la scaletta non deve chiedere conferma');
  assert($('.sl-now').textContent === '1/2 · Brano B' && $('.sl-next').textContent === 'Poi: Brano C', `barra: ${$('.sl-now').textContent} / ${$('.sl-next').textContent}`);
  await sleep(1300);
  $('#lock-btn').click();
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
  await until(() => near(simValue('/ch/03/mix/fader'), 0.6), 3000, 'pedale a schermo bloccato');
  assert($('.sl-go').disabled && $('.sl-next').textContent === 'Ultimo brano', 'ultimo brano non riconosciuto');
  $('#unlock-btn').click();
  assert($('#lock-overlay').hidden, 'non sbloccato');
});

await test('layer: nuova pagina con i canali scelti, nell\'ordine scelto', async () => {
  $('.tab-add').click();
  assert($('dialog.layer-dialog[open]'), 'finestra del layer non aperta');
  $('.ly-name').value = 'Voci';
  const pick = id => [...$$('.ly-pick')].find(b => b.textContent === $(`.strip[data-id=${id}] .scribble`).textContent).click();
  pick('ch13'); pick('ch2'); pick('bus1'); pick('dca1');
  $('.layer-dialog .ly-save').click();
  const tab = $('.tab-layer');
  assert(tab && tab.textContent === 'Voci', 'scheda del layer mancante');
  assert($('#strips').dataset.group === 'layer', 'layer non aperto');
  const shown = $$('#strips .strip.in-layer').sort((a, b) => a.style.order - b.style.order).map(e => e.dataset.id);
  assert(shown.join() === 'ch13,ch2,bus1,dca1', `ordine sbagliato: ${shown}`);
  assert(w.localStorage.getItem('xair.layers').includes('Voci'), 'layer non salvato');
  // secondo tocco sulla scheda aperta: modifica, poi elimina
  tab.click();
  assert($('dialog.layer-dialog[open]'), 'modifica non aperta');
  $('.ly-delete').click();
  assert(!$('.tab-layer') && $('#strips').dataset.group === 'input', 'layer non eliminato');
});

await test('tap tempo: il delay segue il tempo battuto', async () => {
  const { TapTempo } = await import(`${ROOT}/public/js/tap.js`);
  const t = new TapTempo();
  assert(t.tap(0) === null && t.tap(500) === 500 && t.tap(1000) === 500 && t.tap(1600) === 1600 / 3, 'media degli intervalli');
  assert(t.tap(5000) === null, 'una pausa lunga deve ricominciare');
  $('.topbar .tab[data-group=fx]').click();
  const tap = await (async () => { await until(() => $('.fx-tap'), 3000, 'pulsante Tap'); return $('.fx-tap'); })();
  const card = tap.closest('.fx-card');
  assert(card && /Delay/i.test(card.textContent), 'Tap fuori da un delay');
  const slot = $$('.fx-card').indexOf(card) + 1;
  for (let i = 0; i < 4; i++) {
    tap.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    if (i < 3) await sleep(500);
  }
  const expected = (500 - 1) / (3000 - 1); // Tempo: 1..3000 ms lineare
  await until(() => Math.abs(simValue(`/fx/${slot}/par/02`) - expected) < 0.01, 3000, `tempo del delay (${simValue(`/fx/${slot}/par/02`)})`);
  assert(/Tap · 1[12]\d BPM/.test(tap.textContent), `BPM mostrati: ${tap.textContent}`);
  $('.topbar .tab[data-group=input]').click();
});

await test('PIN: la schermata monitor bloccata si lascia solo col PIN giusto', async () => {
  const answer = async value => {
    await until(() => $('dialog.ask-dialog[open] .ask-input'), 3000, 'richiesta del PIN');
    const field = $('dialog.ask-dialog[open] .ask-input');
    assert(field.type === 'password', 'PIN visibile mentre si scrive');
    field.value = value;
    confirmAsk();
    await sleep(100);
  };
  $('#settings-btn').click();
  [...$$('.settings-dialog button')].find(b => b.textContent === 'Imposta PIN').click();
  await answer('1234');
  await answer('1234');
  await until(() => [...$$('.settings-dialog button')].some(b => b.textContent === 'Cambia PIN'), 3000, 'PIN salvato');
  assert(!w.localStorage.getItem('xair.pin').includes('1234'), 'PIN salvato in chiaro');
  $('.settings-dialog .st-close').click();
  $('#monitor-btn').click();
  await until(() => !$('.monitor-view').hidden, 3000, 'monitor aperto');
  $('.mon-lock').click();
  assert($('.monitor-view').classList.contains('locked'), 'monitor non bloccato');
  assert($('.mon-hint').textContent.includes('PIN'), `avviso: ${$('.mon-hint').textContent}`);
  $('.mon-exit').click();
  await answer('0000');
  assert(!$('.monitor-view').hidden, 'uscito con il PIN sbagliato');
  $('.mon-exit').click();
  await answer('1234');
  await until(() => $('.monitor-view').hidden, 3000, 'uscita col PIN giusto');
  // pulizia: togli il PIN
  $('#settings-btn').click();
  [...$$('.settings-dialog button')].find(b => b.textContent === 'Togli il PIN').click();
  await answer('1234');
  await until(() => [...$$('.settings-dialog button')].some(b => b.textContent === 'Imposta PIN'), 3000, 'PIN tolto');
  $('.settings-dialog .st-close').click();
});

await test('MIDI: impara fader, mute e brano precedente della scaletta', async () => {
  $('#settings-btn').click();
  [...$$('.settings-dialog button')].find(b => b.textContent === 'Controller MIDI attivo').click();
  await until(() => $('.settings-dialog').textContent.includes('Collegati: Controller di prova'), 3000, 'controller visto');
  const learn = () => {
    if (!$('dialog.settings-dialog').open) $('#settings-btn').click();
    [...$$('.settings-dialog button')].find(b => b.textContent === 'Impara').click();
    assert(!$('.midi-learn').hidden && !$('dialog.settings-dialog').open, 'modalità Impara non partita');
  };
  // fader
  learn();
  const f5 = $('.strip[data-id=ch5] .fader');
  tall(f5);
  await drag(f5, 250, 200);
  assert($('.midi-learn').textContent.includes('fader'), `avviso: ${$('.midi-learn').textContent}`);
  midiSend(0xb0, 7, 100);
  assert($('.midi-learn').hidden, 'collegamento non salvato');
  midiSend(0xb0, 7, 64);
  await until(() => near(simValue('/ch/05/mix/fader'), 64 / 127, 0.01), 3000, 'fader mosso dal MIDI');
  // mute con una nota (si inverte a ogni pressione, il rilascio non conta)
  learn();
  $('.strip[data-id=ch5] .mute').click();
  const before = simValue('/ch/05/mix/on');
  await until(() => simValue('/ch/05/mix/on') !== before, 3000, 'mute dal tocco');
  midiSend(0x90, 36, 100);
  assert($('.midi-learn').hidden, 'nota non collegata');
  const muted = simValue('/ch/05/mix/on');
  midiSend(0x90, 36, 100);
  midiSend(0x80, 36, 0);
  await until(() => simValue('/ch/05/mix/on') === 1 - muted, 3000, 'mute invertito dalla nota');
  midiSend(0x90, 36, 100);
  await until(() => simValue('/ch/05/mix/on') === muted, 3000, 'mute rimesso dalla nota');
  // azione della scaletta: mentre si impara il pulsante non deve cambiare brano
  learn();
  const now = $('.sl-now').textContent;
  $('.sl-prev').click();
  assert($('.sl-now').textContent === now, 'il pulsante ha cambiato brano durante Impara');
  midiSend(0xc0, 5);
  assert($('.midi-learn').hidden, 'program change non collegato');
  midiSend(0xc0, 5);
  await until(() => near(simValue('/ch/03/mix/fader'), 0.3), 3000, 'brano precedente dal MIDI');
  $('#settings-btn').click();
  const items = $$('.midi-list li').map(li => li.textContent);
  assert(items.length === 3 && items.some(t => t.includes('Program 5') && t.includes('precedente')), `collegamenti: ${items.join(' | ')}`);
  $('.settings-dialog .st-close').click();
});

await test('accessibilità: nomi e stati per gli screen reader', async () => {
  $('.topbar .tab[data-group=input]').click();
  const strip = $('.strip[data-id=ch9]');
  const name = strip.querySelector('.scribble').textContent;
  assert(strip.getAttribute('role') === 'group' && strip.getAttribute('aria-label').includes(name), `gruppo della strip: ${strip.getAttribute('aria-label')}`);
  const mute = strip.querySelector('.mute');
  assert(mute.getAttribute('aria-label') === `Mute ${strip.getAttribute('aria-label')}`, `etichetta mute: ${mute.getAttribute('aria-label')}`);
  const was = mute.getAttribute('aria-pressed');
  mute.click();
  await until(() => mute.getAttribute('aria-pressed') !== was, 3000, 'stato del mute letto');
  mute.click();
  await until(() => mute.getAttribute('aria-pressed') === was, 3000, 'mute ripristinato');
  // ogni comando raggiungibile ha un nome: niente pulsanti muti per lo screen reader
  const unnamed = $$('button, select, input').filter(el => !el.closest('[hidden], dialog:not([open]), [aria-hidden="true"]')
    && !el.disabled && !(el.getAttribute('aria-label') || el.textContent.trim() || el.title || el.labels?.length || el.closest('label')));
  assert(!unnamed.length, `comandi senza nome: ${unnamed.slice(0, 5).map(el => el.outerHTML.slice(0, 80)).join(' | ')}`);
  // il fader non si legge come una fila di numeri della scala
  assert(strip.querySelector('.fader-scale').getAttribute('aria-hidden') === 'true', 'scala del fader letta');
});

await test('accessibilità: fader, pan e manopole si regolano come cursori (VoiceOver/TalkBack)', async () => {
  const strip = $('.strip[data-id=ch9]');
  const range = strip.querySelector('.fader .sr-range');
  assert(range?.type === 'range' && range.getAttribute('aria-label').startsWith('Fader, '), `cursore del fader: ${range?.getAttribute('aria-label')}`);
  // lo screen reader porta il cursore a uno scatto: il mixer riceve il dB corrispondente
  const target = Number(range.max) - 20; // scatti da 1 dB vicino allo zero, il massimo è +10 dB: -10 dB
  range.value = String(target);
  range.dispatchEvent(new w.Event('input', { bubbles: true }));
  await until(() => near(simValue('/ch/09/mix/fader'), 0.5, 0.01), 3000, 'fader a -10 dB nel simulatore');
  assert(range.getAttribute('aria-valuetext') === '-10.0 dB', `valore letto: ${range.getAttribute('aria-valuetext')}`);
  // mentre il dito è sul fader, il cursore nascosto non comanda
  pointer(strip.querySelector('.fader'), 'pointerdown', 100);
  range.value = '0';
  range.dispatchEvent(new w.Event('input', { bubbles: true }));
  pointer(strip.querySelector('.fader'), 'pointerup', 100);
  await sleep(200);
  assert(near(simValue('/ch/09/mix/fader'), 0.5, 0.01), 'il cursore nascosto ha mosso il fader durante il tocco');
  assert(range.value === String(target), 'cursore nascosto non riallineato');
  // pan: "al centro", "25 a sinistra"
  const pan = strip.querySelector('.pan .sr-range');
  pan.value = '15';
  pan.dispatchEvent(new w.Event('input', { bubbles: true }));
  await until(() => pan.getAttribute('aria-valuetext') === '25 a sinistra', 3000, `pan letto: ${pan.getAttribute('aria-valuetext')}`);
  pan.value = '20';
  pan.dispatchEvent(new w.Event('input', { bubbles: true }));
  // manopola del guadagno della banda 2 nell'EQ (pannello aperto da tastiera o screen reader: focus sul nome)
  strip.querySelector('.scribble').focus();
  strip.querySelector('.scribble').click();
  assert(w.document.activeElement === $('.editor .close'), 'il focus non entra nel pannello');
  [...$$('.editor-tabs .tab')].find(x => x.textContent === 'EQ').click();
  const gain = $$('.eq-band')[1].querySelector('.eq-gain .sr-range');
  assert(gain.getAttribute('aria-label') === 'Guadagno, banda 2', `etichetta manopola: ${gain.getAttribute('aria-label')}`);
  gain.value = '75';
  gain.dispatchEvent(new w.Event('input', { bubbles: true }));
  await until(() => near(simValue('/ch/09/eq/2/g'), 0.75, 0.01), 3000, 'guadagno EQ nel simulatore');
  assert(gain.getAttribute('aria-valuetext').startsWith('+7.5'), `guadagno letto: ${gain.getAttribute('aria-valuetext')}`);
  gain.value = '50';
  gain.dispatchEvent(new w.Event('input', { bubbles: true }));
  $('.editor .close').click();
  assert(w.document.activeElement === strip.querySelector('.scribble'), 'alla chiusura il focus non torna alla strip');
});

await test('accessibilità: annunci a voce, dimensione e contrasto', async () => {
  $('#lock-btn').click();
  await sleep(150);
  const live = $$('[aria-live]').map(el => el.textContent).join(' | ');
  assert(live.includes('Comandi bloccati'), `annuncio del blocco: ${live}`);
  $('#lock-overlay').hidden = true; // sblocco rapido per la prova
  w.document.body.classList.remove('locked');
  $('#settings-btn').click();
  const pick = (group, text) => $$(`[aria-label="${group}"] button`).find(b => b.textContent === text);
  assert(pick('Dimensione', 'Più grande'), 'scelta Dimensione assente');
  pick('Dimensione', 'Più grande').click();
  assert(w.document.documentElement.style.zoom === '1.3', `zoom: ${w.document.documentElement.style.zoom}`);
  pick('Dimensione', 'Normale').click();
  assert(!w.document.documentElement.style.zoom, 'zoom non tolto');
  pick('Contrasto', 'Alto').click();
  assert(w.document.documentElement.dataset.contrast === 'more', 'contrasto alto non applicato');
  pick('Contrasto', 'Automatico').click();
  $$('dialog[open]').forEach(d => d.close());
});

await test('guida vocale: legge tasti, valori e avvisi; spenta tace', async () => {
  $('#settings-btn').click();
  const pick = (group, text) => $$(`[aria-label="${group}"] button`).find(b => b.textContent === text);
  assert(pick('Guida vocale', 'Attiva'), 'scelta Guida vocale assente');
  pick('Guida vocale', 'Attiva').click();
  assert(spoken.at(-1) === 'Guida vocale attiva', `conferma: ${spoken.at(-1)}`);
  $$('dialog[open]').forEach(d => d.close());
  const strip = $('.strip[data-id=ch1]');
  strip.querySelector('.mute').click();
  await sleep(150);
  assert(/^Mute .*, (attivo|spento)$/.test(spoken.at(-1)), `tasto mute: ${spoken.at(-1)}`);
  strip.querySelector('.mute').click();
  await sleep(150);
  const range = strip.querySelector('.fader .sr-range');
  range.value = String(Number(range.value) - 1);
  range.dispatchEvent(new w.Event('input', { bubbles: true }));
  await sleep(100);
  assert(/^Fader, .*dB$/.test(spoken.at(-1)), `valore del fader: ${spoken.at(-1)}`);
  $('#lock-btn').click();
  await sleep(150);
  assert(spoken.slice(-3).some(x => x.includes('bloccat')), `avviso blocco: ${spoken.slice(-3)}`);
  $('#lock-overlay').hidden = true;
  w.document.body.classList.remove('locked');
  $('#settings-btn').click();
  pick('Guida vocale', 'Spenta').click();
  $$('dialog[open]').forEach(d => d.close());
  const n = spoken.length;
  strip.querySelector('.solo').click();
  await sleep(150);
  strip.querySelector('.solo').click();
  assert(spoken.length === n, `spenta parla ancora: ${spoken.slice(n)}`);
});

await test('senza mixer: l\'app resta ferma (niente "mixer perso" né schermo oscurato)', async () => {
  $('#connect-btn').click();
  $('#offline-btn').click();
  await until(() => $('#status .status-text').textContent === 'Senza mixer' && $('#status').dataset.status === 'online', 5000, 'mixer virtuale collegato');
  const seen = new Set();
  const dimmed = [];
  const watch = setInterval(() => {
    seen.add($('#status').dataset.status);
    if (w.document.body.classList.contains('offline')) dimmed.push(Date.now());
  }, 100);
  await sleep(10_000); // più del controllo di presenza (8 s)
  clearInterval(watch);
  assert(seen.size === 1 && seen.has('online'), `stato cambiato: ${[...seen].join(', ')}`);
  assert(!dimmed.length, 'mixer oscurato durante il lavoro senza mixer');
  // di nuovo sul mixer simulato
  $('#connect-btn').click();
  $('#ip-input').value = '127.0.0.1';
  $('#ip-form').requestSubmit();
  await until(() => $('#status .status-text').textContent !== 'Senza mixer' && $('#status').dataset.status === 'online', 5000, 'di nuovo sul mixer');
});

await test('senza mixer: si lavora sul mixer virtuale e poi si invia il lavoro al mixer', async () => {
  const simName = simValue('/ch/01/config/name');
  const simFader = simValue('/ch/04/mix/fader');
  $('#connect-btn').click();
  $('#offline-btn').click();
  await until(() => $('#status .status-text').textContent === 'Senza mixer' && $('#status').dataset.status === 'online', 5000, 'mixer virtuale collegato');
  assert(!$('#connect-dialog').open, 'finestra di connessione rimasta aperta');
  await until(() => $('.strip[data-id=ch1] .scribble').textContent === simName, 5000, 'parte dall\'ultimo mix del mixer');
  const f4 = $('.strip[data-id=ch4] .fader');
  tall(f4);
  await drag(f4, 250, 120);
  const work = mixerValue('/ch/04/mix/fader');
  await sleep(800);
  assert(near(simValue('/ch/04/mix/fader'), simFader), 'il mixer vero è cambiato lavorando senza mixer');
  assert(JSON.parse(w.localStorage.getItem('xair.offline')).params['/ch/04/mix/fader'][1] === work, 'lavoro non salvato sul dispositivo');
  // effetto: cambiando tipo, i parametri diventano quelli del nuovo effetto (come sul mixer)
  const { OfflineTransport } = await import(`${ROOT}/public/js/offline.js`);
  const { fxParams } = await import(`${ROOT}/public/js/fx.js`);
  const store = new Map();
  const vt = new OfflineTransport({ storage: { get: k => store.get(k) ?? null, set: (k, v) => store.set(k, v) }, addresses: ['/fx/1/type', ...Array.from({ length: 64 }, (_, i) => `/fx/1/par/${String(i + 1).padStart(2, '0')}`)], strips: [] });
  const got = new Map();
  vt.onMessage = m => got.set(m.address, m.args[0]?.value);
  await vt.connect();
  vt.send('/fx/1/type', [{ type: 'i', value: 10 }]);
  for (let i = 1; i <= 64; i++) vt.send(`/fx/1/par/${String(i).padStart(2, '0')}`);
  await sleep(10);
  const used = [...got.values()].filter(v => typeof v === 'number' && !Number.isNaN(v)).length;
  assert(used === fxParams(10).params.length, `parametri del delay virtuale: ${used} invece di ${fxParams(10).params.length}`);
  // torna al mixer vero
  $('#connect-btn').click();
  $('#ip-input').value = '127.0.0.1';
  $('#ip-form').requestSubmit();
  await until(() => $('#status .status-text').textContent !== 'Senza mixer' && $('#status').dataset.status === 'online', 5000, 'di nuovo sul mixer');
  await until(() => near(mixerValue('/ch/04/mix/fader'), simFader), 5000, 'valori del mixer vero');
  $('.topbar .tab[data-group=input]').click();
  $('#scenes-btn').click();
  $('.scenes-dialog .tab[data-tab=file]').click();
  assert(!$('.sc-offline').hidden && !$('.sc-send-work').disabled, 'Invia al mixer non disponibile');
  $('.sc-send-work').click();
  await until(() => $('dialog.ask-dialog[open]'), 3000, 'conferma');
  confirmAsk();
  await until(() => near(simValue('/ch/04/mix/fader'), work), 8000, 'lavoro arrivato al mixer');
  $('.scenes-dialog .sc-close').click();
});

await test('MIDI nelle app: messaggi nativi separati e consegnati come Web MIDI', async () => {
  const { splitMidi, nativeMidiAccess } = await import(`${ROOT}/public/js/midi-native.js`);
  const arr = x => splitMidi(x).map(m => [...m].join(','));
  // due CC nello stesso pacchetto, running status, clock in mezzo, SysEx scartato
  assert(arr([0xb0, 7, 100, 0xb0, 8, 1]).join(' ') === '176,7,100 176,8,1', 'due CC');
  assert(arr([0xb0, 7, 100, 8, 1]).join(' ') === '176,7,100 176,8,1', 'running status');
  assert(arr([0x90, 0xf8, 60, 127]).join(' ') === '144,60,127', 'clock in mezzo');
  assert(arr([0xf0, 1, 2, 3, 0xf7, 0xc0, 5]).join(' ') === '192,5', 'sysex + program');
  // plugin finto
  const handlers = {};
  const plugin = {
    addListener: async (ev, cb) => { handlers[ev] = cb; },
    midiStart: async () => ({ inputs: [{ id: 3, name: 'Pad USB' }] }),
  };
  const access = await nativeMidiAccess(plugin);
  assert([...access.inputs.values()].map(i => i.name).join() === 'Pad USB', 'elenco controller');
  const got = [];
  access.inputs.get('3').onmidimessage = e => got.push([...e.data].join(','));
  handlers.midi({ id: 3, data: [0xb0, 1, 64, 2, 65] });
  assert(got.join(' ') === '176,1,64 176,2,65', `messaggi: ${got}`);
  let changed = 0;
  access.onstatechange = () => changed++;
  handlers.midiInputs({ inputs: [{ id: 3, name: 'Pad USB' }, { id: 9, name: 'Tastiera' }] });
  assert(changed === 1 && access.inputs.size === 2, 'controller aggiunto');
  handlers.midiInputs({ inputs: [{ id: 9, name: 'Tastiera' }] });
  assert(access.inputs.size === 1 && access.inputs.has('9'), 'controller tolto');
});

await test('modelli X Air: il mixer virtuale XR12 mostra solo le sue prese, il mixer vero il suo modello', async () => {
  $('#connect-btn').click();
  const pick = $('#offline-model');
  assert([...pick.options].map(o => o.value).join() === 'XR18,XR16,XR12', `modelli: ${[...pick.options].map(o => o.value)}`);
  pick.value = 'XR12';
  pick.dispatchEvent(new w.Event('change'));
  $('#offline-btn').click();
  await until(() => w.document.body.dataset.model === 'XR12', 5000, 'modello XR12');
  const css = $('#model-style').textContent;
  for (const sel of ['[data-input="13"]', '[data-mic="5"]', '[data-aux-out="3"]', '[data-need~="usb"]', '[data-need~="ultranet"]', '[data-no-input="12"]'])
    assert(css.includes(sel), `XR12 deve nascondere ${sel}`);
  for (const sel of ['[data-input="12"]', '[data-mic="4"]', '[data-aux-out="2"]', '[data-no-input="13"]'])
    assert(!css.includes(`${sel},`) && !css.endsWith(sel), `XR12 non deve nascondere ${sel}`);
  // routing: uscite Aux numerate, USB e Ultranet marcati, ingressi 13-16 non sceglibili
  assert($$('.rt-out[data-aux-out]').length === 6, 'righe Aux out non marcate');
  assert($('.rt-out-block[data-need=usb]') && $('.rt-out-block[data-need=ultranet]'), 'blocchi USB/Ultranet non marcati');
  const opts = [...$('.rt-in select').options];
  assert(opts[11].disabled === false && opts[12].disabled === true, 'In 13 sceglibile su XR12');
  // canale 13: niente preamp suo, l'avviso sì; canale 5: guadagno sì, +48V no
  $('.strip[data-id=ch13] .scribble').click();
  $('.editor-tabs .tab[data-tab=input]').click();
  await sleep(50);
  assert($('.editor [data-input="13"]') && $('.editor [data-no-input="13"]'), 'ch13: preamp e avviso non marcati');
  $('.editor .close').click();
  $('.strip[data-id=ch5] .scribble').click();
  $('.editor-tabs .tab[data-tab=input]').click();
  await sleep(50);
  assert($('.editor [data-mic="5"]'), 'ch5: +48V non marcato');
  $('.editor .close').click();
  // di nuovo sul mixer simulato (XR18): tutto visibile
  $('#connect-btn').click();
  $('#ip-input').value = '127.0.0.1';
  $('#ip-form').requestSubmit();
  await until(() => w.document.body.dataset.model === 'XR18' && $('#status .status-text').textContent !== 'Senza mixer', 5000, 'di nuovo XR18');
  assert(!$('#model-style').textContent.includes('data-aux-out'), 'XR18: niente da nascondere');
  assert(!$('.rt-in select').options[15].disabled, 'XR18: In 16 sceglibile');
  w.localStorage.removeItem('airdesk.virtualModel');
});

await test('effetto vetro: la scelta attiva è una lente con le scritte ingrandite, che segue la scheda', async () => {
  // jsdom non impagina: schede larghe 80 px finte
  const ow = Object.getOwnPropertyDescriptor(w.HTMLElement.prototype, 'offsetWidth');
  Object.defineProperty(w.HTMLElement.prototype, 'offsetWidth', { get() { return 80; }, configurable: true });
  w.document.documentElement.dataset.glass = 'on';
  await sleep(50);
  const lens = $('.topbar .tab-lens');
  assert(lens && !lens.hidden, 'lente mancante');
  $('.topbar .tab[data-group=bus]').click();
  await sleep(80);
  const ghosts = [...lens.querySelectorAll('.tab-ghost')];
  assert(ghosts.some(g => g.textContent === 'Bus & FX' && g.classList.contains('sel')), `copie: ${ghosts.map(g => g.textContent)}`);
  assert(lens.getAttribute('aria-hidden') === 'true', 'la lente non deve essere letta dallo screen reader');
  assert($$('.topbar .tab[data-group=bus]').length === 1, 'le copie non devono sembrare schede');
  // anche i selettori a pulsanti (qui: il Tema nelle Impostazioni) e le pagine del canale
  $('#settings-btn').click();
  await sleep(80);
  const theme = $$('.settings-dialog .choice').find(c => c.querySelector('.choice-label')?.textContent === 'Tema');
  assert(theme?.querySelector('.segmented.has-lens .tab-lens .tab-ghost.sel'), 'selettore Tema senza lente');
  $('.settings-dialog .st-close').click();
  $('.strip[data-id=ch1] .scribble').click();
  await sleep(80);
  assert($('.editor-tabs.has-lens .tab-lens'), 'pagine del canale senza lente');
  $('.editor .close').click();
  $('.topbar .tab[data-group=input]').click();
  w.document.documentElement.dataset.glass = 'off';
  Object.defineProperty(w.HTMLElement.prototype, 'offsetWidth', ow);
});

await test('gain automatico: regole prudenti', async () => {
  const { suggestGain, TARGET_DB, MAX_RAISE_DB } = await import(`${ROOT}/public/js/gain-assist.js`);
  const take = (n, db) => Array.from({ length: n }, (_, i) => (i % 10 ? db - 10 : db));
  assert(suggestGain({ samples: take(120, -80), gain: 20 }).status === 'none', 'senza segnale non cambia');
  assert(suggestGain({ samples: take(10, -20), gain: 20 }).status === 'none', 'mezzo secondo di segnale non basta');
  const clip = suggestGain({ samples: take(120, 0), gain: 30 });
  assert(clip.status === 'clip' && clip.gain === 20, 'saturazione: giù di 10 dB');
  assert(suggestGain({ samples: take(120, TARGET_DB - 1), gain: 30 }).status === 'ok', 'già giusto');
  const low = suggestGain({ samples: take(120, -45), gain: 10 });
  assert(low.status === 'set' && low.delta === MAX_RAISE_DB && low.capped, 'molto basso: al massimo +12 dB');
  const high = suggestGain({ samples: take(120, -4), gain: 40 });
  assert(high.status === 'set' && high.gain === 32, 'alto: scende di 8 dB fino a -12 dBFS');
  assert(suggestGain({ samples: take(120, -30), gain: 58 }).gain === 60, 'mai oltre il massimo del preamp');
});

await test('gain automatico: ascolta, propone, applica solo con conferma, ripristina', async () => {
  $('.strip[data-id=ch3] .scribble').click();
  $('.editor-tabs .tab[data-tab=input]').click();
  await sleep(100);
  const before = simValue('/headamp/03/gain');
  $('.editor .gain-auto-btn').click();
  const dlg = $('.gain-dialog');
  assert(dlg?.dataset.step === 'intro', 'finestra mancante');
  [...dlg.querySelectorAll('.btn')].find(b => b.textContent === 'Ascolta').click();
  assert(dlg.dataset.step === 'listen', 'non ascolta');
  await until(() => dlg.dataset.step !== 'listen', 9000, 'fine ascolto');
  assert(near(simValue('/headamp/03/gain'), before), 'il gain non deve cambiare prima della conferma');
  assert(dlg.dataset.step === 'set', `esito inatteso: ${dlg.dataset.step} ${dlg.textContent}`);
  const to = Number($('.gain-to').textContent.replace(/[^\d.+-]/g, ''));
  [...dlg.querySelectorAll('.btn')].find(b => b.textContent === 'Applica').click();
  await until(() => dlg.dataset.step === 'done', 3000, 'applicato');
  await until(() => near(-12 + simValue('/headamp/03/gain') * 72, to, 0.3), 3000, `gain a ${to} dB`);
  [...dlg.querySelectorAll('.btn')].find(b => b.textContent.startsWith('Ripristina')).click();
  await until(() => near(simValue('/headamp/03/gain'), before, 0.004), 3000, 'gain ripristinato');
  await until(() => !$('.gain-dialog'), 2000, 'finestra chiusa');
  $('.editor .close').click();
});

// salva la finestra nome/colore (jsdom non invia i form: evento submit con il pulsante Salva)
const saveEdit = () => {
  const e = new w.Event('submit', { cancelable: true });
  Object.defineProperty(e, 'submitter', { value: $('#edit-form [value=save]') });
  $('#edit-form').dispatchEvent(e);
  $('#edit-dialog').close();
};
await test('icone dei canali: dal nome, scelta a mano, nessuna, spente', async () => {
  const { guessIcon } = await import(`${ROOT}/public/js/icons.js`);
  const cases = { Kick: 'kick', 'Cassa In': 'kick', Snare: 'snare', 'Rull. Sotto': 'snare', 'Tom 2': 'tom', HH: 'hihat', 'OH L': 'cymbal',
    Basso: 'bass', 'Bass DI': 'bass', 'Chit 1': 'guitar', 'Gtr El': 'guitar', 'Chit Ac': 'acoustic', 'Keys L': 'keys', Piano: 'piano',
    'Voce 1': 'mic', 'Lead Vox': 'mic', Cori: 'choir', 'BV 2': 'choir', Sax: 'sax', Click: 'click', 'Base L': 'playback', Reverb: 'reverb', 'Main LR': 'speaker', 'FX 1': 'fx', 'Ch 5': null };
  for (const [name, id] of Object.entries(cases)) assert(guessIcon(name) === id, `${name}: ${guessIcon(name)} invece di ${id}`);
  const strip = $('.strip[data-id=ch1]');
  const name = strip.querySelector('.scribble-name').textContent;
  assert(!!strip.querySelector('.scribble .ch-icon') === !!guessIcon(name), `icona automatica per "${name}"`);
  holdName(strip);
  const pick = c => $(`#icon-picker [data-choice="${c}"]`).click();
  pick('sax');
  saveEdit();
  await sleep(50);
  assert(strip.querySelector('.scribble .ch-icon')?.innerHTML === $('#icon-picker [data-choice="sax"] svg').innerHTML, 'icona scelta a mano');
  holdName(strip); pick('none'); saveEdit(); await sleep(50);
  assert(!strip.querySelector('.scribble .ch-icon'), 'nessuna icona');
  holdName(strip); pick('auto'); saveEdit(); await sleep(50);
  const { setIconsShown } = await import(`${ROOT}/public/js/icons.js`);
  setIconsShown(false);
  assert(!$$('.scribble .ch-icon').length, 'icone spente in Impostazioni');
  setIconsShown(true);
  assert(strip.querySelector('.scribble-name').textContent === name, 'il nome resta');
});

await test('preset e icone: caricando "Tromba" propone nome e icona del canale', async () => {
  $('.strip[data-id=ch14] .scribble').click();
  $('.editor-tabs .tab[data-tab=input]').click();
  await sleep(100);
  const sel = $('.editor .preset-select');
  sel.value = 'trumpet';
  sel.dispatchEvent(new w.Event('change'));
  await until(() => $('dialog.ask-dialog[open]'), 3000, 'conferma del preset');
  confirmAsk();
  await until(() => $('.hint-card .hint-art svg'), 3000, 'proposta di nome e icona');
  const btn = [...$$('.hint-card .btn')].find(b => b.textContent === 'Rinomina');
  assert(btn, 'pulsante Rinomina mancante');
  btn.click();
  await until(() => simValue('/ch/14/config/name') === 'Tromba', 3000, 'nome nel mixer');
  const strip = $('.strip[data-id=ch14]');
  await until(() => strip.querySelector('.scribble-name').textContent === 'Tromba', 3000, 'nome sulla strip');
  const { iconSvg } = await import(`${ROOT}/public/js/icons.js`);
  assert(strip.querySelector('.ch-icon').innerHTML === new w.DOMParser().parseFromString(iconSvg('trumpet'), 'image/svg+xml').documentElement.innerHTML
    || strip.querySelector('.ch-icon').outerHTML.includes('M2.5 10.5v3'), 'icona della tromba');
  // di nuovo lo stesso preset: nome e icona già a posto, nessuna proposta
  await sleep(300);
  sel.value = 'trumpet';
  sel.dispatchEvent(new w.Event('change'));
  await until(() => $('dialog.ask-dialog[open]'), 3000, 'conferma del preset');
  confirmAsk();
  await sleep(300);
  assert(!$('.hint-card:not(.leaving)'), 'nessuna proposta se è già a posto');
  $('.editor .close').click();
});

await test('Focus: pianta del palco dai nomi dei canali, apre canale e layer, salvata sul dispositivo', async () => {
  w.localStorage.removeItem('airdesk.stage');
  $('#focus-btn').click();
  const view = $('.focus-view');
  assert(!view.hidden, 'vista Focus chiusa');
  assert(!$('.stage-empty').hidden, 'palco vuoto: manca l\'invito');
  $('.focus-auto').click();
  const items = $$('.stage-item');
  assert(items.length >= 8, `pochi strumenti creati: ${items.length}`);
  const saved = JSON.parse(w.localStorage.getItem('airdesk.stage'));
  assert(saved.items.length === items.length, 'non salvata sul dispositivo');
  const kick = saved.items.find(i => i.icon === 'kick');
  const voice = saved.items.find(i => i.icon === 'mic');
  assert(kick && voice && kick.y < voice.y, 'batteria in fondo, voci davanti');
  // in Modifica un tocco apre la finestra dello strumento
  assert(view.classList.contains('editing'), 'appena creati si sistemano in Modifica');
  $(`.stage-item[data-id="${kick.id}"] .stage-hit`).click();
  const dlg = $('dialog.stage-dialog[open]');
  assert(dlg && dlg.querySelector('.stage-link').value === `strip:${kick.target.id}`, 'collegamento della cassa');
  dlg.querySelector('.btn.ghost:not(.danger-text)').click();
  // uscite: spie/in-ear dai bus e il Main
  assert(saved.items.some(i => i.icon === 'speaker' && i.target.id === 'lr'), 'Main LR mancante');
  assert(saved.items.some(i => ['wedge', 'iem'].includes(i.icon) && i.target.id.startsWith('bus')), 'spie/in-ear dei bus mancanti');
  // fuori da Modifica: M e S sull'icona, un tocco apre la barra del volume
  $('.focus-edit').click();
  const item = $(`.stage-item[data-id="${kick.id}"]`);
  const ch = kick.target.id.replace('ch', '').padStart(2, '0');
  const wasOn = simValue(`/ch/${ch}/mix/on`);
  item.querySelector('.stage-mute').click();
  await until(() => simValue(`/ch/${ch}/mix/on`) !== wasOn, 3000, 'mute dalla pianta');
  item.querySelector('.stage-mute').click();
  await until(() => simValue(`/ch/${ch}/mix/on`) === wasOn, 3000, 'mute tolto');
  item.querySelector('.stage-hit').click();
  const bar = $('.stage-bar');
  assert(!bar.hidden && item.classList.contains('selected'), 'barra del volume non aperta');
  const fader = bar.querySelector('.stage-fader');
  const before = simValue(`/ch/${ch}/mix/fader`);
  fader.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  await until(() => simValue(`/ch/${ch}/mix/fader`) > before, 3000, 'volume dalla barra');
  assert(bar.querySelector('.stage-fader-db').textContent.endsWith('dB'), 'dB mancanti');
  bar.querySelector('.stage-open').click();
  await sleep(50);
  assert(!$('.editor').hidden, 'il canale non si apre');
  $('.editor .close').click();
  bar.querySelector('.stage-bar-close').click();
  assert(bar.hidden, 'barra non chiusa');
  // collegato a un layer: si apre la pagina del layer
  w.localStorage.setItem('xair.layers', JSON.stringify([{ id: 'drums', name: 'Batteria', strips: ['ch1', 'ch2'] }]));
  w.localStorage.setItem('airdesk.stage', JSON.stringify({ items: [{ id: 'a', icon: 'drums', name: 'Batteria', x: .5, y: .2, target: { type: 'layer', id: 'drums' } }] }));
  const { createFocus } = await import(`${ROOT}/public/js/focus.js`);
  let opened = null;
  const f2 = createFocus({ mixer: { get: () => undefined, meters: [] }, strips: [], links: null, editor: { open() {}, close() {} },
    layers: { list: () => [{ id: 'drums', name: 'Batteria' }] }, onLayer: id => { opened = id; } });
  w.localStorage.setItem('airdesk.stage', JSON.stringify({ items: [{ id: 'a', icon: 'drums', name: 'Batteria', x: .5, y: .2, target: { type: 'layer', id: 'drums' } }] }));
  $('.focus-exit').click();
  f2.enter();
  const views = $$('.focus-view');
  views.at(-1).querySelector('.stage-item .stage-hit')?.click();
  f2.exit();
  assert(opened === 'drums', 'layer non aperto');
  views.at(-1).remove();
  w.localStorage.removeItem('xair.layers');
});

await test('Focus: tieni premuto per scegliere più strumenti, poi eliminarli o spostarli insieme', async () => {
  w.localStorage.removeItem('airdesk.stage');
  $('#focus-btn').click();
  $('.focus-auto').click();
  $('.focus-edit').click(); // fuori da Modifica: la pressione lunga funziona lo stesso
  const view = $('.focus-view');
  const ev = (el, type) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
  const hits = () => $$('.stage-item .stage-hit');
  const total = hits().length;
  const first = hits()[0];
  ev(first, 'pointerdown');
  await sleep(520);
  ev(first, 'pointerup');
  first.click(); // il clic che segue la pressione lunga non deve togliere la scelta
  assert(view.classList.contains('picking') && view.classList.contains('editing'), 'scelta multipla non avviata');
  assert($$('.stage-item.picked').length === 1, 'il primo strumento non è scelto');
  assert(!$('.focus-delete').hidden && $('.focus-edit').hidden, 'intestazione della scelta mancante');
  hits()[1].click();
  hits()[2].click();
  assert($$('.stage-item.picked').length === 3 && $('.focus-picked').textContent.startsWith('3'), 'tocchi non aggiunti alla scelta');
  hits()[2].click();
  assert($$('.stage-item.picked').length === 2, 'un secondo tocco non toglie lo strumento');
  // le frecce spostano tutti quelli scelti
  const ids = $$('.stage-item.picked').map(e => e.dataset.id);
  const pos = () => JSON.parse(w.localStorage.getItem('airdesk.stage')).items.filter(i => ids.includes(i.id)).map(i => i.x);
  const x0 = pos();
  hits()[0].dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert(pos().every((x, i) => x > x0[i]), 'gli strumenti scelti non si spostano insieme');
  // elimina con conferma
  $('.focus-delete').click();
  await confirmAsk();
  assert(hits().length === total - 2 && !view.classList.contains('picking'), 'eliminazione multipla non riuscita');
  assert(JSON.parse(w.localStorage.getItem('airdesk.stage')).items.length === total - 2, 'eliminazione non salvata');
  // Tutti + Fine
  ev(hits()[0], 'pointerdown'); await sleep(520); ev(hits()[0], 'pointerup');
  $('.focus-all').click();
  assert($$('.stage-item.picked').length === total - 2, 'Tutti non sceglie tutto');
  $('.focus-done').click();
  assert(!view.classList.contains('picking') && $$('.stage-item.picked').length === 0, 'Fine non chiude la scelta');
  $('.focus-exit').click();
});

await test('cartelle dei layer: un volume unico per i canali del layer, si apre per vederli', async () => {
  const { shiftFaders, planStacks } = await import(`${ROOT}/public/js/stacks.js`);
  const { faderToDb, dbToFader } = await import(`${ROOT}/public/js/mixer.js`);
  // sposta tutti dello stesso numero di dB, -∞ resta -∞, niente oltre +10
  const from = [dbToFader(-10), dbToFader(-4), 0];
  const to = shiftFaders(from, dbToFader(2)); // il più alto (-4) va a +2: +6 dB a tutti
  assert(Math.abs(faderToDb(to[0]) + 4) < 0.3 && Math.abs(faderToDb(to[1]) - 2) < 0.3 && to[2] === 0, `spostamento sbagliato: ${to.map(faderToDb)}`);
  assert(shiftFaders(from, 0).every(v => v === 0), 'giù in fondo: tutti a -∞');
  assert(planStacks([{ id: 'x', strips: ['ch1'] }], new Map([['ch1', { id: 'ch1', group: 'input' }]])).length === 0, 'una cartella con un solo canale');
  // crea un layer dalla barra delle schede: in Ingressi diventa una cartella
  $('.tab-add').click();
  const dlg = $('dialog.layer-dialog[open]');
  dlg.querySelector('.ly-name').value = 'Batteria';
  const picks = [...dlg.querySelectorAll('.ly-pick')].filter(b => !b.hidden);
  picks.slice(1, 4).forEach(b => b.click()); // ch2, ch3, ch4
  dlg.querySelector('form').dispatchEvent(Object.assign(new w.Event('submit', { cancelable: true }), { submitter: dlg.querySelector('.ly-save') }));
  $$('.topbar .tab[data-group="input"]')[0].click();
  const stack = $('.strip-stack');
  assert(stack && stack.querySelector('.scribble-name').textContent === 'Batteria', 'cartella mancante');
  const ch2 = $('.strip[data-id="ch2"]');
  assert(ch2.classList.contains('in-stack') && !ch2.classList.contains('stack-shown'), 'i canali del layer non sono nella cartella');
  assert(stack.nextElementSibling === ch2, 'la cartella non prende il posto del primo canale');
  // volume unico: le frecce muovono tutti e tre dello stesso passo
  const dbs = () => [2, 3, 4].map(n => faderToDb(simValue(`/ch/0${n}/mix/fader`)));
  const before = dbs();
  const fader = stack.querySelector('.fader');
  // (giù: uno dei canali può già essere a +10, il massimo)
  for (let i = 0; i < 5; i++) fader.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await until(() => dbs().every((d, i) => d < before[i]), 3000, 'volume della cartella');
  const after = dbs();
  const deltas = after.map((d, i) => d - before[i]);
  assert(Math.max(...deltas) - Math.min(...deltas) < 0.6, `le differenze tra i canali non restano uguali: ${deltas}`);
  // mute di tutta la cartella
  stack.querySelector('.mute').click();
  await until(() => [2, 3, 4].every(n => simValue(`/ch/0${n}/mix/on`) === 0), 3000, 'mute della cartella');
  stack.querySelector('.mute').click();
  await until(() => [2, 3, 4].every(n => simValue(`/ch/0${n}/mix/on`) === 1), 3000, 'mute tolto');
  // si apre
  stack.querySelector('.stack-toggle').click();
  assert(ch2.classList.contains('stack-shown') && stack.querySelector('.stack-toggle').getAttribute('aria-expanded') === 'true', 'la cartella non si apre');
  // senza cartella (scelta nel layer) i canali tornano al loro posto
  stack.querySelector('.stack-toggle').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F2', bubbles: true })); // = tenere premuto
  const dlg2 = $('dialog.layer-dialog[open]');
  dlg2.querySelector('.ly-delete').click();
  assert(!$('.strip-stack') && !ch2.classList.contains('in-stack'), 'eliminando il layer la cartella resta');
  assert($('.strip[data-id="ch1"]').nextElementSibling === ch2, 'ordine dei canali non ripristinato');
});

await test('nome della strip: un tocco apre le impostazioni, tenendo premuto o doppio tocco nome e colore; in basso si scorre', async () => {
  const strip = $('.strip[data-id=ch2]');
  const sc = strip.querySelector('.scribble');
  const ev = type => sc.dispatchEvent(new w.MouseEvent(type, { bubbles: true, button: 0, clientX: 5, clientY: 5 }));
  ev('pointerdown'); await sleep(560); ev('pointerup'); sc.click();
  assert($('#edit-dialog').open, 'tenendo premuto non si apre nome e colore');
  assert($('.editor').hidden, 'il clic dopo la pressione lunga apre anche le impostazioni');
  $('#edit-dialog').close();
  // scorrendo (il dito si muove) non succede niente
  ev('pointerdown');
  sc.dispatchEvent(new w.MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: 5 }));
  await sleep(560); ev('pointerup');
  assert(!$('#edit-dialog').open, 'scorrendo si apre nome e colore');
  sc.click();
  await sleep(30);
  assert(!$('.editor').hidden, 'il tocco non apre le impostazioni');
  $('.editor .close').click();
  assert(strip.querySelector('.label').tagName === 'SPAN', "l'etichetta in basso è ancora un pulsante");
  // doppio tocco (clic veri, con detail): nome e colore, senza aprire le impostazioni
  const tap = n => sc.dispatchEvent(new w.MouseEvent('click', { bubbles: true, detail: n }));
  tap(1); await sleep(80); tap(2); await sleep(350);
  assert($('#edit-dialog').open && $('.editor').hidden, 'il doppio tocco non apre nome e colore');
  $('#edit-dialog').close();
  tap(1); await sleep(350);
  assert(!$('.editor').hidden && !$('#edit-dialog').open, 'il tocco singolo non apre le impostazioni');
  $('.editor .close').click();
});

await test('conferme pericolose: si tiene premuto finché la barra è piena (lasciando prima non succede niente)', async () => {
  const { ask } = await import(`${ROOT}/public/js/dialogs.js`);
  const done = ask({ title: 'Prova', message: 'Tieni premuto', confirmText: 'Tieni premuto per confermare', danger: true, hold: true });
  await sleep(20);
  const btn = $('.ask-dialog .hold-btn');
  assert(btn && btn.querySelector('.hold-fill'), 'pulsante a pressione lunga mancante');
  btn.click();
  $('.ask-dialog form').requestSubmit();
  await sleep(50);
  assert($('.ask-dialog'), 'un clic non deve bastare');
  const down = () => btn.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  const up = () => btn.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true }));
  down(); await sleep(500); up(); await sleep(60);
  assert($('.ask-dialog') && Number(btn.style.getPropertyValue('--p')) === 0, 'lasciando prima la barra torna a zero');
  down(); await sleep(1900);
  assert(await done === true, 'tenendo premuto fino in fondo conferma');
});

await test('prestazioni: consiglia di spegnere il vetro solo se il dispositivo scatta davvero', async () => {
  const { strained } = await import(`${ROOT}/public/js/perf.js`);
  const fill = (n, ms) => Array.from({ length: n }, () => ms);
  assert(!strained(fill(300, 16.7)), '60 fps: va bene');
  assert(!strained(fill(150, 33.3)), '30 fps regolari (risparmio energetico): va bene');
  assert(strained([...fill(60, 16.7), ...fill(60, 60)]), 'a scatti: va segnalato');
});

await test('app senza screen reader: il dito passa oltre i cursori invisibili, con VoiceOver no', async () => {
  const { startVoiceGuide } = await import(`${ROOT}/public/js/speech.js`);
  let on = false;
  startVoiceGuide({ speak: async () => {}, screenReader: async () => ({ on }) });
  await sleep(50);
  const root = w.document.documentElement;
  assert(root.classList.contains('sr-off'), 'cursori invisibili ancora sopra il fader');
  on = true;
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  await sleep(50);
  assert(!root.classList.contains('sr-off'), 'con VoiceOver acceso i cursori devono restare toccabili');
});

await test('nessun errore JavaScript', async () => {
  assert(!errors.length, errors.join(' | '));
});

udp.close();
console.log(failed ? `\n${failed} prove fallite` : '\ntutte le prove passate');
bridge.close();
sim.close();
process.exit(failed ? 1 : 0);
