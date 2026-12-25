/* Okładki śpiewników – jak wydania nutowe (Urtext): matowe pole koloru i kremowa etykieta z tytułem.
   Bez grzbietu, wzorów i piktogramów: tożsamość niosą kolor, inicjał i tytuł. */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 8 matowych kolorów o zbliżonej jasności (heban, granat, butelkowa zieleń, bordo, ochra, oliwka, grafit, papier). */
export const COVER_COLORS = ['#1f1d1a', '#2a3f5c', '#2f4a3b', '#6b2b26', '#9a7434', '#5d5a45', '#4a4540', '#e6dcc6'];
export const COVER_NAMES = { '#1f1d1a': 'Heban', '#2a3f5c': 'Granat', '#2f4a3b': 'Zieleń', '#6b2b26': 'Bordo', '#9a7434': 'Ochra', '#5d5a45': 'Oliwka', '#4a4540': 'Grafit', '#e6dcc6': 'Papier' };
const PAPER = '#e6dcc6';

const hex2rgb = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** Kolor zapisany przez starszą wersję – najbliższy z nowej palety. */
function nearest(col) {
  if (COVER_COLORS.includes(col)) return col;
  if (!/^#[0-9a-f]{6}$/i.test(col || '')) return null;
  const [r, g, b] = hex2rgb(col);
  let best = COVER_COLORS[0], bd = Infinity;
  for (const c of COVER_COLORS) { const [x, y, z] = hex2rgb(c); const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const initialOf = (name) => (String(name || '?').trim().match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase();

/** Okładka zapisana w śpiewniku albo domyślna – stała dla danego śpiewnika (z jego id). */
export function coverOf(book) {
  const def = book?.id === 'moje' ? { color: '#9a7434' } : { color: COVER_COLORS[1 + (hash(book?.id || 'x') % 6)] };
  const saved = book?.cover || {};
  return {
    color: nearest(saved.color) || def.color,
    initial: String(saved.initial || '').trim().slice(0, 2) || initialOf(book?.name),
    sub: String(saved.sub || '').trim(),
    no: String(saved.no || '').trim(),
  };
}

/** Okładka. size: 'sm' (lista, sam inicjał) | 'md' (nagłówek, inicjał na etykiecie) | 'lg' (pełna). */
export function coverHTML(book, { size = 'md', cover = null, count = '' } = {}) {
  const c = cover || coverOf(book);
  const sub = c.sub || count;
  return `<span class="cov cov-${size}${c.color === PAPER ? ' paper' : ''}" style="--cv:${esc(c.color)}" data-i="${esc(c.initial)}" aria-hidden="true">`
    + `<span class="cov-kind">Śpiewnik</span>`
    + `<span class="cov-lbl"><span class="cov-t">${esc(size === 'lg' ? book?.name || '' : c.initial)}</span>${sub ? `<span class="cov-s">${esc(sub)}</span>` : ''}</span>`
    + `${c.no ? `<span class="cov-no">Nº ${esc(c.no)}</span>` : ''}</span>`;
}
