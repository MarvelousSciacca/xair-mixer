// Lente di vetro sulle scelte singole (solo con l'effetto vetro acceso, vedi glass.js e css/glass.css):
// schede (barra in alto, pagine del canale, scene) e selettori a pulsanti (.segmented, ovunque).
// L'opzione scelta è una lente: dentro, le scritte sotto si vedono ingrandite; cambiando scelta la lente
// scivola con una molla, si allunga nel verso del movimento, scompone la luce (prisma) e si assesta.
// Tenendo premuta l'opzione scelta la lente si solleva e si trascina sulle altre: dove la lasci, lì sceglie.
// startLiquidGlass() la aggancia da sola a ogni gruppo, anche a quelli creati dopo (finestre, editor).
// Le scritte ingrandite sono copie (aria-hidden) messe esattamente sopra quelle vere: niente filtri
// SVG, così funziona anche su iPhone. Ferma, la lente non consuma niente (nessuna animazione attiva).

const MAG = 1.14;           // ingrandimento dentro la lente
const STIFF = 420, DAMP = 32; // molla (per secondo)
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const GROUPS = '.tabs, .editor-tabs, .segmented';
const isSelected = el => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true';

function liquid(tabsEl, { onPick = t => t.click() } = {}) {
  const root = document.documentElement;
  tabsEl.classList.add('has-lens');
  const lens = document.createElement('div');
  lens.className = 'tab-lens';
  lens.setAttribute('aria-hidden', 'true');
  const ghosts = document.createElement('div');
  ghosts.className = 'tab-lens-ghosts';
  lens.append(ghosts);
  tabsEl.append(lens);

  const on = () => root.dataset.glass === 'on' && root.dataset.contrast !== 'more';
  const realTabs = () => [...tabsEl.children].filter(t => t.tagName === 'BUTTON' && !t.classList.contains('tab-add') && t.offsetWidth > 0);
  const selected = () => realTabs().find(isSelected);

  // posizione attuale e obiettivo (coordinate interne della barra, che può scorrere)
  const s = { x: 0, y: 0, w: 0, h: 0, vx: 0, vw: 0, lift: 0, vlift: 0, mag: MAG };
  const goal = { x: 0, w: 0, lift: 0, mag: MAG };
  let raf = 0, last = 0, placed = false;

  function rebuildGhosts() {
    ghosts.replaceChildren();
    ghosts.style.width = `${tabsEl.scrollWidth}px`;
    ghosts.style.height = `${tabsEl.clientHeight}px`;
    for (const t of realTabs()) {
      const g = document.createElement('span');
      g.className = 'tab-ghost';
      if (isSelected(t)) g.classList.add('sel');
      // copia del contenuto (testo e icone), senza id doppi
      for (const n of t.childNodes) {
        const c = n.cloneNode(true);
        if (c.nodeType === 1) { c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(x => x.removeAttribute('id')); }
        g.append(c);
      }
      g.setAttribute('translate', 'no'); // copia di un testo già tradotto
      const cs = getComputedStyle(t);
      // proprietà una per una: Safari non dà la scorciatoia "font" calcolata
      Object.assign(g.style, {
        left: `${t.offsetLeft}px`, top: `${t.offsetTop}px`, width: `${t.offsetWidth}px`, height: `${t.offsetHeight}px`,
        boxSizing: 'border-box',
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
        letterSpacing: cs.letterSpacing, lineHeight: cs.lineHeight, paddingLeft: cs.paddingLeft, paddingRight: cs.paddingRight,
      });
      ghosts.append(g);
    }
  }

  // la scritta vera che sta sotto la lente si nasconde: la mostra la lente, ingrandita
  let under = null;
  function hideUnder() {
    const t = nearest(s.x + s.w / 2);
    if (t === under) return;
    under?.classList.remove('under-lens');
    under = t;
    under?.classList.add('under-lens');
  }

  // la lente è larga quanto la sua scelta (mai sopra quelle accanto); le parole lunghe si ingrandiscono
  // meno, quanto basta per restare dentro
  function lensWidth(t) { return t.offsetWidth; }
  function magFor(t) {
    const r = document.createRange?.();
    r?.selectNodeContents(t);
    const text = r?.getBoundingClientRect?.().width || 0;
    return text ? Math.max(1.02, Math.min(MAG, (t.offsetWidth - 14) / text)) : MAG;
  }

  // spazio del gruppo: dalla prima all'ultima scelta, in verticale la sua altezza interna
  function bounds() {
    const tabs = realTabs();
    const first = tabs[0], lastT = tabs.at(-1);
    return {
      left: first ? first.offsetLeft : 0,
      right: lastT ? lastT.offsetLeft + lastT.offsetWidth : tabsEl.scrollWidth,
      top: 0,
      bottom: tabsEl.clientHeight || s.y + s.h,
    };
  }

  function draw() {
    hideUnder();
    // allungata, schiacciata o sollevata, la lente non deve mai uscire dal gruppo (verrebbe tagliata)
    const b = bounds();
    const roomX = Math.max(0, Math.min(s.x - b.left, b.right - s.x - s.w));
    const roomY = Math.max(0, Math.min(s.y - b.top, b.bottom - s.y - s.h));
    const maxSx = 1 + (2 * roomX) / Math.max(1, s.w);
    const maxSy = 1 + (2 * roomY) / Math.max(1, s.h);
    const sx = Math.min(maxSx, 1 + Math.min(0.28, Math.abs(s.vx) / 2600) + s.lift * 0.06);
    const sy = Math.min(maxSy, 1 - Math.min(0.14, Math.abs(s.vx) / 5200) + s.lift * 0.06);
    lens.style.width = `${s.w}px`;
    lens.style.height = `${s.h}px`;
    lens.style.transform = `translate(${s.x}px, ${s.y}px) scale(${sx}, ${sy})`;
    lens.style.setProperty('--lift', s.lift.toFixed(3));
    // prisma: mentre la lente corre la luce si scompone, rosso da una parte e blu dall'altra
    const speed = Math.min(1, Math.abs(s.vx) / 900);
    const prism = Math.min(1, speed + s.lift * 0.35);
    const d = (speed * 3.2 + s.lift * 0.8) * Math.sign(s.vx || 1);
    lens.style.setProperty('--prism', prism.toFixed(3));
    ghosts.style.textShadow = prism > 0.02
      ? `${(-d).toFixed(2)}px 0 rgba(255, 40, 90, ${(0.75 * prism).toFixed(2)}), ${d.toFixed(2)}px 0 rgba(40, 170, 255, ${(0.75 * prism).toFixed(2)})`
      : '';
    s.mag += (goal.mag - s.mag) * 0.25;
    const m = s.mag + s.lift * 0.04;
    ghosts.style.transformOrigin = `${s.x + s.w / 2}px ${s.y + s.h / 2}px`;
    // le copie ingrandite intorno al centro della lente (e compensando l'allungamento della lente)
    ghosts.style.transform = `translate(${-s.x}px, ${-s.y}px) scale(${m / sx}, ${m / sy})`;
  }

  function step(now) {
    const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
    last = now;
    const spring = (k, v, g) => {
      const a = STIFF * (goal[g] - s[k]) - DAMP * s[v];
      s[v] += a * dt;
      s[k] += s[v] * dt;
    };
    spring('x', 'vx', 'x');
    spring('w', 'vw', 'w');
    spring('lift', 'vlift', 'lift');
    draw();
    const still = Math.abs(goal.x - s.x) < 0.3 && Math.abs(goal.w - s.w) < 0.3 && Math.abs(goal.lift - s.lift) < 0.005
      && Math.abs(s.vx) < 4 && Math.abs(s.vlift) < 0.02;
    if (still) {
      Object.assign(s, { x: goal.x, w: goal.w, lift: goal.lift, mag: goal.mag, vx: 0, vw: 0, vlift: 0 });
      draw();
      raf = 0;
      return;
    }
    raf = requestAnimationFrame(step);
  }
  const animate = () => {
    if (reduceMotion()) { Object.assign(s, { x: goal.x, w: goal.w, lift: goal.lift, mag: goal.mag, vx: 0, vw: 0, vlift: 0 }); draw(); return; }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
  };

  /** Lente sulla scheda scelta (subito la prima volta, poi con la molla). */
  function follow({ jump = false } = {}) {
    if (!on()) return;
    const t = selected();
    lens.hidden = !t;
    if (!t) return;
    rebuildGhosts();
    const b = bounds();
    goal.w = Math.min(lensWidth(t), b.right - b.left);
    goal.mag = magFor(t);
    // centrata sulla scelta, ma sempre dentro il gruppo (la prima e l'ultima non escono dal bordo)
    goal.x = Math.min(b.right - goal.w, Math.max(b.left, t.offsetLeft + (t.offsetWidth - goal.w) / 2));
    s.y = t.offsetTop;
    s.h = t.offsetHeight;
    if (jump || !placed) {
      placed = true;
      Object.assign(s, { x: goal.x, w: goal.w, mag: goal.mag, vx: 0, vw: 0 });
      draw();
    } else animate();
  }

  // --- trascinamento: si parte dalla scheda scelta ------------------------------------------------
  let drag = null;
  let suppressClick = 0; // il clic che segue un trascinamento non deve aprire la scheda su cui è partito
  tabsEl.addEventListener('click', e => {
    if (performance.now() < suppressClick) { e.stopPropagation(); e.preventDefault(); }
  }, { capture: true });
  tabsEl.addEventListener('pointerdown', e => {
    if (!on() || e.button !== 0) return;
    const t = e.target.closest('button');
    if (!t || t.parentElement !== tabsEl || t !== selected()) return;
    drag = { id: e.pointerId, x0: e.clientX, off: e.clientX - (tabsEl.getBoundingClientRect().left - tabsEl.scrollLeft + s.x), moved: false };
    goal.lift = 1;
    animate();
  });
  tabsEl.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < 6) return;
    if (!drag.moved) { drag.moved = true; tabsEl.setPointerCapture?.(e.pointerId); }
    const left = tabsEl.getBoundingClientRect().left - tabsEl.scrollLeft;
    const b = bounds();
    const min = b.left;
    const max = Math.max(min, b.right - s.w);
    goal.x = Math.min(max, Math.max(min, e.clientX - left - drag.off));
    // la larghezza segue la scheda sotto il centro della lente
    const under = nearest(goal.x + s.w / 2);
    if (under) { goal.w = Math.min(lensWidth(under), b.right - b.left); goal.mag = magFor(under); }
    animate();
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    goal.lift = 0;
    if (moved) {
      const t = nearest(goal.x + s.w / 2);
      if (t && t !== selected()) onPick(t);
      else follow();
      suppressClick = performance.now() + 350;
    } else animate();
  };
  tabsEl.addEventListener('pointerup', end);
  tabsEl.addEventListener('pointercancel', end);

  function nearest(cx) {
    let best = null, bestD = Infinity;
    for (const t of realTabs()) {
      const d = Math.abs(t.offsetLeft + t.offsetWidth / 2 - cx);
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  // --- quando seguire ------------------------------------------------------------------------------
  new MutationObserver(list => {
    if (list.every(m => lens.contains(m.target))) return;
    if (!tabsEl.contains(lens)) tabsEl.append(lens); // il gruppo è stato riempito di nuovo (innerHTML = '')
    follow();
  }).observe(tabsEl, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed'] });
  // cambia misura o diventa visibile (finestra che si apre, scheda che si mostra): si rimisura
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => follow({ jump: true })).observe(tabsEl);
  follow({ jump: true });
  return { follow, el: tabsEl };
}

// --- aggancio automatico ---------------------------------------------------------------------------
const live = new Set();
const seen = new WeakSet();
function attachAll(root = document) {
  const found = root.matches?.(GROUPS) ? [root] : [];
  for (const el of [...found, ...(root.querySelectorAll?.(GROUPS) ?? [])]) {
    if (seen.has(el) || el.closest('.tab-lens')) continue;
    seen.add(el);
    live.add(liquid(el));
  }
}
const refresh = () => {
  for (const l of live) {
    if (!l.el.isConnected) live.delete(l);
    else l.follow({ jump: true });
  }
};

export function startLiquidGlass() {
  attachAll();
  new MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) attachAll(n);
  }).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['data-glass', 'data-contrast', 'data-theme', 'data-ui-size'] });
  window.addEventListener('resize', refresh);
  document.fonts?.ready?.then(refresh);
}
