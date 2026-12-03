// Quando consigliare di cambiare modalità al rilevatore di feedback (Soundcheck ↔ Concerto).
// Funzione pura, provata in tools/test/feedback.mjs. levels: livello del Main (dB) un campione al secondo,
// il più recente in fondo (al massimo 5 minuti).

export const MUSIC_DB = -24;   // sopra: nel Main c'è musica (o comunque segnale pieno)
export const QUIET_DB = -40;   // sotto: silenzio, al massimo qualche voce lontana

const tail = (list, n) => list.slice(-n);

/**
 * Restituisce 'to-show' (in Soundcheck ma si suona), 'soundcheck-long' (Soundcheck da troppo),
 * 'to-soundcheck' (feedback in Concerto prima di suonare) oppure null.
 */
export function feedbackSituation({ enabled, mode, levels = [], soundcheckFor = 0, alert = false }) {
  if (!enabled) return null;
  if (mode === 'soundcheck') {
    // 40 secondi di musica nell'ultimo minuto
    const lastMinute = tail(levels, 60);
    if (lastMinute.length >= 60 && lastMinute.filter(l => l > MUSIC_DB).length >= 40) return 'to-show';
    if (soundcheckFor > 25 * 60_000) return 'soundcheck-long';
    return null;
  }
  // in Concerto: feedback arrivato senza musica da almeno 5 minuti (prima del concerto, non tra due brani)
  if (alert && levels.length >= 300) {
    const music = levels.filter(l => l > MUSIC_DB).length;
    // prima del fischio (gli ultimi secondi li alza il feedback stesso) era silenzio
    const quietBefore = tail(levels.slice(0, -5), 20).filter(l => l < QUIET_DB).length >= 15;
    if (music <= 10 && quietBefore) return 'to-soundcheck';
  }
  return null;
}
