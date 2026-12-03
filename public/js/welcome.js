// Primo avvio, prima del tutorial: lingua e aspetto (tema, effetto vetro, dimensione), poi la licenza.
// Ogni scelta si vede subito e si cambia quando si vuole in Impostazioni. Mostrata una volta sola
// (airdesk.welcome); chi aveva già visto il tutorial non la vede.

import { segmented } from './settings.js';
import { THEMES, setTheme, currentTheme } from './theme.js';
import { GLASS, currentGlass, setGlass, glassRecommended } from './glass.js';
import { UI_SIZES, currentUiSize, setUiSize } from './a11y.js';
import { LANGS, lang, setLang, t } from './i18n.js';
import { TRIAL_DAYS } from './license.js';

const DONE_KEY = 'airdesk.welcome';

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

export const welcomeDone = (storage, tourDone) => storage.get(DONE_KEY) === 'done' || tourDone;

/**
 * Mostra la schermata di benvenuto; onClose() alla fine (di solito parte il tutorial).
 * license/account: null se le licenze sono spente (la pagina della licenza non c'è).
 */
export function startWelcome({ storage, license = null, account = null, onLanguage, onClose = () => {} }) {
  const dialog = h('dialog', 'welcome');
  dialog.setAttribute('aria-labelledby', 'welcome-title');
  dialog.innerHTML = `
    <div class="welcome-count"></div>
    <h2 id="welcome-title"></h2>
    <p class="welcome-sub"></p>
    <div class="welcome-page"></div>
    <div class="welcome-actions">
      <button class="btn ghost welcome-back" type="button">Indietro</button>
      <span class="spacer"></span>
      <button class="btn welcome-next" type="button"></button>
    </div>`;
  document.body.append(dialog);
  const $ = sel => dialog.querySelector(sel);

  // --- pagina 1: aspetto -------------------------------------------------------------------------
  const look = () => {
    const page = h('div', 'welcome-look');
    const langBox = segmented('Lingua', LANGS, lang, id => {
      if (id === lang) return;
      setLang(id, onLanguage); // l'app si ricarica nella nuova lingua e questa schermata riappare
    });
    langBox.querySelector('.segmented').setAttribute('translate', 'no');
    const recommended = glassRecommended();
    const glassNote = h('p', 'fx-note', recommended
      ? 'Consigliato su questo dispositivo. Se i fader scattano, spegnilo in Impostazioni.'
      : 'Questo dispositivo potrebbe rallentare: meglio lasciarlo spento.');
    page.append(
      langBox,
      segmented('Tema', THEMES, currentTheme(), setTheme),
      segmented('Effetto vetro', GLASS, currentGlass(), setGlass),
      glassNote,
      segmented('Dimensione', UI_SIZES, currentUiSize(), setUiSize),
    );
    return page;
  };

  // --- pagina 2: licenza ---------------------------------------------------------------------------
  const licence = () => {
    const page = h('div', 'welcome-license');
    const s = license.state();
    const text = h('p', 'welcome-text');
    const actions = h('div', 'welcome-license-actions');
    const signIn = h('button', 'btn ghost', 'Ho già una licenza');
    signIn.type = 'button';
    signIn.addEventListener('click', () => account.open());
    if (s.kind === 'licensed' || s.kind === 'renew') {
      text.textContent = t('AirDesk è attivo su questo dispositivo ({0}).', s.email ?? '');
    } else if (s.kind === 'expired' && s.noTrial) {
      text.textContent = 'Nel browser non c’è la prova gratuita: accedi con l’email con cui hai comprato AirDesk, oppure scarica l’app. Il mixer virtuale è sempre libero.';
      signIn.textContent = 'Accedi';
      actions.append(signIn);
    } else if (s.kind === 'expired') {
      text.textContent = 'La prova gratuita su questo dispositivo è già finita. Accedi con l’email con cui hai comprato AirDesk. Il mixer virtuale è sempre libero.';
      signIn.textContent = 'Accedi';
      actions.append(signIn);
    } else {
      text.textContent = t('Hai {0} giorni di prova gratuita, con tutte le funzioni. Partono quando ti colleghi per la prima volta a un mixer; il mixer virtuale è sempre libero.', s.daysLeft ?? TRIAL_DAYS);
      actions.append(signIn);
    }
    page.append(text, actions);
    return page;
  };

  const pages = [
    { title: 'Prima di iniziare', sub: 'Scegli come vuoi vedere AirDesk. Puoi cambiare tutto quando vuoi in Impostazioni.', build: look },
    ...(license ? [{ title: 'La tua licenza', sub: '', build: licence }] : []),
  ];
  let index = 0;
  let closed = false;

  function render() {
    const p = pages[index];
    $('.welcome-count').textContent = pages.length > 1 ? t('{0} di {1}', index + 1, pages.length) : '';
    $('#welcome-title').textContent = p.title;
    $('.welcome-sub').textContent = p.sub;
    $('.welcome-sub').hidden = !p.sub;
    $('.welcome-page').replaceChildren(p.build());
    $('.welcome-back').hidden = index === 0;
    $('.welcome-next').textContent = index === pages.length - 1 ? 'Inizia' : 'Avanti';
    $('.welcome-next').focus();
  }

  function close() {
    if (closed) return;
    closed = true;
    storage.set(DONE_KEY, 'done');
    unsubscribe?.();
    dialog.close();
    dialog.remove();
    onClose();
  }

  // la licenza cambia (accesso fatto dalla finestra dell'account): la pagina si aggiorna
  const unsubscribe = license?.onChange?.(() => { if (!closed && pages[index]?.build === licence) render(); });

  $('.welcome-next').addEventListener('click', () => (index === pages.length - 1 ? close() : (index++, render())));
  $('.welcome-back').addEventListener('click', () => { index = Math.max(0, index - 1); render(); });
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); }); // Esc: avanti con le scelte di base

  dialog.showModal();
  render();
  return { close };
}
