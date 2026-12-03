// Effetto vetro: barre, finestre e pannelli semitrasparenti e sfocati sopra uno sfondo colorato.
// Si sceglie in Impostazioni → Aspetto (o nella schermata di benvenuto). Spento di base: la sfocatura
// pesa sulla grafica, per questo la schermata di benvenuto lo consiglia solo ai dispositivi potenti.
// Con il contrasto alto, o con "Riduci trasparenza" del sistema, resta spento (style.css).
// Applicato anche da theme-boot.js prima del primo disegno.

const KEY = 'airdesk.glass';
export const GLASS = [['off', 'Spento'], ['on', 'Attivo']];

export const currentGlass = () => {
  try { return localStorage.getItem(KEY) === 'on' ? 'on' : 'off'; } catch { return 'off'; }
};

const reduceQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-transparency: reduce)') : null;

export function applyGlass(choice = currentGlass()) {
  // "Riduci trasparenza" del sistema vince sempre
  document.documentElement.dataset.glass = choice === 'on' && !reduceQuery?.matches ? 'on' : 'off';
}
reduceQuery?.addEventListener?.('change', () => applyGlass());

export function setGlass(choice) {
  try { localStorage.setItem(KEY, choice); } catch { /* non disponibile */ }
  applyGlass(choice);
}

/** Il dispositivo regge la sfocatura senza scatti? (stima: processori, memoria, supporto del browser) */
export function glassRecommended() {
  const css = (p, v) => !!globalThis.CSS?.supports?.(p, v);
  const blur = css('backdrop-filter', 'blur(2px)') || css('-webkit-backdrop-filter', 'blur(2px)');
  if (!blur) return false;
  if (reduceQuery?.matches) return false;
  const cores = navigator.hardwareConcurrency || 2;
  const memory = navigator.deviceMemory; // solo Chrome/Android; Safari non lo dice
  return cores >= 6 && (memory === undefined || memory >= 4);
}
