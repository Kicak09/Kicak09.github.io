// windowControls.js — przyciski okna: pełny ekran (Windows, przeglądarka, iPad) i zamknięcie programu (Windows).

const ICONS = {
  fs: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"/></svg>',
  fsExit: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/></svg>',
};

const IS_DESKTOP = () => !!window.desktop;
const canFullscreen = () => IS_DESKTOP() || !!document.fullscreenEnabled;
let fsOn = false;

/** HTML przycisków; pusty, gdy na tym urządzeniu nie ma czego pokazać (np. iPhone). */
export function windowControlsHTML() {
  if (!canFullscreen() && !IS_DESKTOP()) return '';
  return `<span class="win-ctrl">${canFullscreen() ? '<button class="btn ghost win-btn" data-win="fs"></button>' : ''}${
    IS_DESKTOP() ? `<button class="btn ghost win-btn win-close" data-win="close" title="Zamknij program" aria-label="Zamknij program">${ICONS.close}</button>` : ''}</span>`;
}

/** Odświeża ikonę pełnego ekranu we wszystkich przyciskach (po każdym renderze widoku). */
export function refreshWindowControls() {
  document.querySelectorAll('[data-win="fs"]').forEach((b) => {
    b.innerHTML = fsOn ? ICONS.fsExit : ICONS.fs;
    const t = fsOn ? 'Wyjdź z pełnego ekranu' : 'Pełny ekran';
    b.title = IS_DESKTOP() ? `${t} (F11)` : t;
    b.setAttribute('aria-label', t);
  });
}

export function initWindowControls() {
  const top = document.getElementById('win-ctrl-top');
  if (top) top.innerHTML = windowControlsHTML();
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-win]');
    if (!b) return;
    if (b.dataset.win === 'close') { window.desktop?.close(); return; }
    if (IS_DESKTOP()) { fsOn = await window.desktop.toggleFullscreen(); refreshWindowControls(); return; }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { /* przeglądarka odmówiła */ }
  });
  document.addEventListener('fullscreenchange', () => { fsOn = !!document.fullscreenElement; refreshWindowControls(); });
  if (IS_DESKTOP()) {
    window.desktop.onFullscreen((v) => { fsOn = v; refreshWindowControls(); });
    window.desktop.isFullscreen().then((v) => { fsOn = v; refreshWindowControls(); });
  }
  refreshWindowControls();
}
