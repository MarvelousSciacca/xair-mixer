// Icone degli strumenti accanto al nome del canale: disegni originali a linea sottile (24×24, colore del
// testo), nello spirito delle icone minimal delle DAW. Ogni canale ha l'icona scelta dal nome
// ("Cassa", "Kick", "Chit 1"…) oppure quella scelta a mano nella finestra Nome e colore.
// Le scelte a mano restano su questo dispositivo (airdesk.icons: id strip -> id icona | 'none').

const S = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const F = 'fill="currentColor" stroke="none"';

/** [id, nome, disegno] in ordine di scelta. */
export const ICONS = [
  ['mic', 'Voce', `<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M9 6.5h6M9 9h6M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>`],
  ['choir', 'Cori', `<rect x="4" y="4" width="5" height="9" rx="2.5"/><rect x="15" y="4" width="5" height="9" rx="2.5"/><path d="M6.5 13v7M17.5 13v7M4.5 20h4M15.5 20h4"/>`],
  ['kick', 'Cassa', `<circle cx="12" cy="11.5" r="8"/><circle cx="12" cy="11.5" r="3.2"/><path d="M12 3.5v1.6M12 17.9v1.6M4 11.5h1.6M18.4 11.5h1.6M6.4 5.9l1.1 1.1M16.5 16l1.1 1.1M17.6 5.9l-1.1 1.1M7.5 16l-1.1 1.1M6.8 18l-2 3.5M17.2 18l2 3.5"/>`],
  ['snare', 'Rullante', `<ellipse cx="12" cy="12.5" rx="8" ry="2.5"/><path d="M4 12.5v5.5c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-5.5M7.5 14.6v5.2M12 15v5.5M16.5 14.6v5.2M14.5 10.5L20 3M9.5 10.5L4 3"/>`],
  ['tom', 'Tom', `<ellipse cx="12" cy="9" rx="7" ry="2.3"/><path d="M5 9v7c0 1.3 3.1 2.3 7 2.3s7-1 7-2.3V9M12 18.3V22"/>`],
  ['hihat', 'Hi-hat', `<path d="M3.5 8.5c2.5-1.6 14.5-1.6 17 0M3.5 11c2.5 1.6 14.5 1.6 17 0M12 6.5V4M12 12.5V21M8.5 21h7"/>`],
  ['cymbal', 'Piatti', `<path d="M3 10.5c3-2.4 15-2.4 18 0-3 1.2-15 1.2-18 0zM12 9V7M12 11.5V20M12 20l-4 2M12 20l4 2"/>`],
  ['drums', 'Batteria', `<circle cx="12" cy="15" r="5.5"/><circle cx="12" cy="15" r="1.5"/><ellipse cx="6" cy="6.5" rx="3.5" ry="1.6"/><ellipse cx="18" cy="6.5" rx="3.5" ry="1.6"/><path d="M6 8.1v2M18 8.1v2"/>`],
  ['perc', 'Percussioni', `<ellipse cx="12" cy="4.8" rx="4.5" ry="1.6"/><path d="M7.5 4.8c-.6 5 .2 10 1.5 16h6c1.3-6 2.1-11 1.5-16M8.4 12h7.2"/>`],
  ['bass', 'Basso', `<g transform="rotate(40 12 12) translate(0 1.2)"><path d="M10.9-.8h2.4v4.6h-2.4zM9.4 0h1.5M9.4 1.5h1.5M9.4 3h1.5M11 3.8V13M13 3.8V13"/><path d="M11 13c-.4-1.7-1.6-2.6-2.5-2.2-.9.4-.5 1.9 0 2.6-1.5.9-2.2 2.4-1.7 4.4.5 2.1 2.6 2.9 5.2 2.9s4.6-.8 5.1-2.9c.5-2-.3-3.6-1.6-4.4.5-1 .9-2.7 0-3.1-.9-.4-2.2.8-2.5 2.7z"/><path d="M10.2 15.8h1.8M12 16.8h1.8M10.6 18.8h2.8"/></g>`],
  ['guitar', 'Chitarra', `<path d="M11.2 1.5h2.6l.6 3.3h-3.8zM11 4.8h2v7.7M11 12.5V4.8"/><path d="M11 12.5c-.4-2-1.9-3-2.9-2.5-1 .5-.5 2.2.1 3-1.7 1-2.6 2.8-2 5.2.6 2.4 3 3.4 5.8 3.4s5.2-1 5.8-3.4c.6-2.4-.3-4.2-1.8-5 .6-1.2 1-3.2 0-3.6-1-.4-2.5.9-3 2.9z"/><path d="M10 15h4M10 17h4M10.4 19.2h3.2"/><circle cx="15.6" cy="18.4" r=".7" ${F}/>`],
  ['acoustic', 'Chitarra acustica', `<path d="M12.5 11.5L19 5M17.4 3.2l3.4 3.4M18.6 3l.8-.8M20.9 5.3l.8-.8M12.5 11.5c-1.7-1.7-4.4-1.5-5.6.4-.7 1.1-2.1 1-3 1.9-1.9 1.9-1 5 .8 6.7 1.7 1.8 4.8 2.7 6.7.8.9-.9.8-2.3 1.9-3 1.9-1.2 2.1-3.9.4-5.6z"/><circle cx="9.6" cy="14.4" r="1.6"/><path d="M5.8 17l1.4 1.4"/>`],
  ['amp', 'Ampli', `<rect x="3.5" y="5" width="17" height="15" rx="2"/><circle cx="12" cy="14" r="3.8"/><path d="M3.5 8.5h17"/><circle cx="7" cy="6.8" r=".5" ${F}/><circle cx="9.5" cy="6.8" r=".5" ${F}/>`],
  ['keys', 'Tastiera', `<rect x="2.5" y="6.5" width="19" height="11" rx="1.5"/><path d="M6.3 12v5.5M10.1 12v5.5M13.9 12v5.5M17.7 12v5.5"/><path d="M5.3 6.5h2v5.5h-2zM9.1 6.5h2v5.5h-2zM12.9 6.5h2v5.5h-2zM16.7 6.5h2v5.5h-2z" ${F}/>`],
  ['piano', 'Pianoforte', `<path d="M4 20V8a4 4 0 0 1 8 0c0 3 8 3.5 8 8.5V20zM4 16.5h16"/><path d="M7 16.5V20M10 16.5V20M13 16.5V20M16 16.5V20"/>`],
  ['synth', 'Synth', `<rect x="2.5" y="4.5" width="19" height="15" rx="1.5"/><circle cx="6.5" cy="8.5" r="1.3"/><circle cx="10.5" cy="8.5" r="1.3"/><path d="M14 7.5v2M17 7.5v2M2.5 12.5h19M7 12.5v7M11.5 12.5v7M16 12.5v7"/>`],
  ['organ', 'Organo', `<rect x="4" y="9" width="3" height="12" rx="1.5"/><rect x="8.5" y="5" width="3" height="16" rx="1.5"/><rect x="13" y="3" width="3" height="18" rx="1.5"/><rect x="17.5" y="7" width="3" height="14" rx="1.5"/>`],
  ['sax', 'Sax', `<path d="M6.5 2.8L9.5 4c1.3.6 2 1.6 2 3v8.5c0 2.8 1.7 4.5 3.9 4.5s3.8-1.5 3.8-4V13.5M16.8 13.5h4.8"/><circle cx="9.9" cy="8.6" r=".75" ${F}/><circle cx="9.9" cy="11.1" r=".75" ${F}/><circle cx="9.9" cy="13.6" r=".75" ${F}/>`],
  ['trumpet', 'Tromba', `<path d="M2.5 10.5v3M2.5 12H16M16 10.5l5.5-3v9L16 13.5zM8 12V8.5M10.5 12V8.5M13 12V8.5M7.2 8.5h1.6M9.7 8.5h1.6M12.2 8.5h1.6M6 12v2.8a1.7 1.7 0 0 0 1.7 1.7H14"/>`],
  ['trombone', 'Trombone', `<path d="M4.5 14.5H15M4.5 18H15M4.5 14.5a1.75 1.75 0 0 0 0 3.5M15 14.5V9.5M15 18v2.5M15 9.5h1.5M16.5 8l5-3v8.5l-5-3z"/>`],
  ['flute', 'Flauto', `<g transform="rotate(-35 12 12)"><rect x="1.5" y="10.8" width="21" height="2.4" rx="1.2"/><circle cx="5" cy="12" r=".9"/><circle cx="10" cy="12" r=".6" ${F}/><circle cx="12.5" cy="12" r=".6" ${F}/><circle cx="15" cy="12" r=".6" ${F}/><circle cx="17.5" cy="12" r=".6" ${F}/></g>`],
  ['violin', 'Archi', `<circle cx="12" cy="2.6" r="1.1"/><path d="M12 3.7v4.8M12 8.5c-1.8-1-4.5-.6-4.5 1.8 0 1.6 1.5 2 1.5 3.2S7 15.3 7 17.3c0 2.6 2.3 4.2 5 4.2s5-1.6 5-4.2c0-2-2-2.8-2-4s1.5-1.6 1.5-3.2c0-2.4-2.7-2.8-4.5-1.8zM9.7 13.3c.6.4.6 1.6 0 2.2M14.3 13.3c-.6.4-.6 1.6 0 2.2M10.6 16.4h2.8"/>`],
  ['accordion', 'Fisarmonica', `<rect x="2.5" y="5" width="5" height="14" rx="1"/><rect x="16.5" y="5" width="5" height="14" rx="1"/><path d="M7.5 5l2.25 2.5L12 5l2.25 2.5L16.5 5M7.5 19l2.25-2.5L12 19l2.25-2.5L16.5 19M9.75 7.5v9M14.25 7.5v9"/><circle cx="5" cy="9" r=".6" ${F}/><circle cx="5" cy="12" r=".6" ${F}/><circle cx="5" cy="15" r=".6" ${F}/>`],
  ['dj', 'DJ', `<rect x="2.5" y="4.5" width="19" height="15" rx="2"/><circle cx="10" cy="12" r="5"/><circle cx="10" cy="12" r="1"/><path d="M18 7v6.5l-2.5 2"/>`],
  ['laptop', 'Computer', `<rect x="5" y="5" width="14" height="10" rx="1.2"/><path d="M2.5 18.5h19l-1.5-3.5H4z"/>`],
  ['playback', 'Base', `<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M10 9v6l5-3z"/>`],
  ['click', 'Click', `<path d="M9 3h6l4 18H5z"/><path d="M12 16L16.5 6.5M8 16h8"/>`],
  ['reverb', 'Riverbero', `<circle cx="5" cy="12" r="1.5"/><path d="M9 8.5a5 5 0 0 1 0 7M12.5 6a8.5 8.5 0 0 1 0 12M16 3.5a12 12 0 0 1 0 17"/>`],
  ['delay', 'Delay', `<circle cx="5.5" cy="12" r="3"/><circle cx="13" cy="12" r="2.2" opacity=".7"/><circle cx="19" cy="12" r="1.5" opacity=".45"/>`],
  ['fx', 'Effetti', `<rect x="5" y="2.5" width="14" height="19" rx="2"/><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="12" cy="16.5" r="2.2"/>`],
  ['wedge', 'Monitor', `<path d="M3 19L7.5 6H21v13z"/><circle cx="14" cy="12.5" r="3.2"/>`],
  ['iem', 'In-ear', `<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3" y="14" width="4" height="6.5" rx="1.5"/><rect x="17" y="14" width="4" height="6.5" rx="1.5"/>`],
  ['speaker', 'Casse', `<rect x="6" y="2.5" width="12" height="19" rx="2"/><circle cx="12" cy="14.5" r="3.8"/><circle cx="12" cy="7" r="1.6"/>`],
  ['talk', 'Talkback', `<path d="M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-9L6 20.5v-4H4A1.5 1.5 0 0 1 2.5 15V7A1.5 1.5 0 0 1 4 5.5z"/><path d="M7 10h10M7 13h6"/>`],
  ['line', 'Linea', `<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1.1" ${F}/><circle cx="15.5" cy="10" r="1.1" ${F}/><circle cx="12" cy="15.5" r="1.1" ${F}/>`],
];
const BY_ID = new Map(ICONS.map(i => [i[0], i]));

/** SVG dell'icona (stringa), o '' se non esiste. */
export function iconSvg(id, className = 'ch-icon') {
  const icon = BY_ID.get(id);
  return icon ? `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" ${S}>${icon[2]}</svg>` : '';
}
export const iconName = id => BY_ID.get(id)?.[1] ?? '';

// --- scelta automatica dal nome (italiano, inglese, spagnolo, francese, tedesco e sigle comuni) -------
const RULES = [
  ['click', /\b(click|clk|metro)/],
  ['kick', /\b(kick|kik|cassa|bd|bass ?drum|grancassa|bombo|grosse caisse)|\bk(in|out)\b/],
  ['snare', /\b(snare|sn|snr|rull|caja|cc\b|caisse claire)/],
  ['tom', /\b(tom|floor|ft\b|timbal)/],
  ['hihat', /\b(hh|hat|hi-?hat|charl)/],
  ['cymbal', /\b(oh|over|ride|crash|piatt|cymb|cym|becken)/],
  ['drums', /\b(drum|batt|kit|schlagzeug|bateria)/],
  ['perc', /\b(perc|conga|bongo|cajon|shaker|tamb|djemb)/],
  ['playback', /\b(play|backing ?track|bt\b|seq|bas[ei]\b|clip|track|pista)/],
  ['bass', /\b(bass|basso|bajo|bs\b|bas\b|basse)/],
  ['acoustic', /\b(ac(ou|u|o)?s?t?i?c?\.? ?(gtr|git|guit|chit)|acu|acou|acust|nylon|chit ?ac|gtr ?ac)/],
  ['guitar', /\b(gtr|guit|chit|git|elg|e-?git|guitare)/],
  ['amp', /\b(amp)/],
  ['piano', /\b(piano|pno|pf\b|grand|flügel)/],
  ['organ', /\b(organ|orgel|orgue|hammond|b3\b)/],
  ['synth', /\b(synth|syn\b|moog|pad\b)/],
  ['keys', /\b(key|tast|kbd|kb\b|rhodes|wurli|ep\b|clav)/],
  ['sax', /\b(sax)/],
  ['trombone', /\b(trombon|tbn|posaun)/],
  ['flute', /\b(flaut|flute|fl\b|flote|piccolo)/],
  ['accordion', /\b(fisa|accord|akkord|acordeon)/],
  ['trumpet', /\b(tromb|trump|tpt|brass|fiat|horn|trompet)/],
  ['violin', /\b(viol|vln|vla|cello|archi|string|cuerd|geige)/],
  ['dj', /\b(dj|turnt|vinyl|vinil)/],
  ['laptop', /\b(pc|mac|laptop|computer|usb|daw)\b/],
  ['reverb', /\b(rev|verb|plate|hall|room)/],
  ['delay', /\b(dly|delay|echo|eco)/],
  ['fx', /\b(fx|eff)/],
  ['talk', /\b(talk|tb\b|regia|com\b)/],
  ['choir', /\b(cori|coro|choir|bv|bvox|backing|chor|chœur|coros)/],
  ['mic', /\b(voc|vox|voce|voz|voix|stimme|lead|vo\b|sing|cant|mc\b|speech|mic|parl|pres|spk)/],
  ['iem', /\b(iem|ear|cuff|phones|kopfh)/],
  ['wedge', /\b(mon|wedge|spia|spie|foldback|retour)/],
  ['speaker', /\b(main|lr\b|pa\b|sub|fill|casse)/],
];

/** Icona suggerita dal nome del canale (o null). */
export function guessIcon(name) {
  const n = String(name ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const [id, re] of RULES) if (re.test(n)) return id;
  return null;
}

// --- scelte a mano e preferenza generale ---------------------------------------------------------
const KEY = 'airdesk.icons';
const SHOW_KEY = 'airdesk.showIcons';
const listeners = new Set();
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') || {}; } catch { return {}; } };

/** 'auto' (dal nome), 'none' o l'id di un'icona. */
export const iconChoice = stripId => read()[stripId] ?? 'auto';
export function setIconChoice(stripId, choice) {
  const all = read();
  if (choice === 'auto') delete all[stripId];
  else all[stripId] = choice;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* non disponibile */ }
  listeners.forEach(cb => cb());
}
export const iconsShown = () => { try { return localStorage.getItem(SHOW_KEY) !== 'off'; } catch { return true; } };
export function setIconsShown(on) {
  try { localStorage.setItem(SHOW_KEY, on ? 'on' : 'off'); } catch { /* non disponibile */ }
  listeners.forEach(cb => cb());
}
export function onIcons(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Icona da mostrare per una strip con questo nome (null = nessuna). */
export function iconFor(stripId, name) {
  if (!iconsShown()) return null;
  const c = iconChoice(stripId);
  if (c === 'none') return null;
  return c === 'auto' ? guessIcon(name) : c;
}
