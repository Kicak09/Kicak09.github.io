// chords.js — tryb „Akordy”: jak zagrać bieżący akord, krok po kroku dla początkujących.
//  • gitara: chwyt wyszukany na gryfie (najchętniej w pozycji otwartej; barré, gdy trzeba), z numerami palców,
//  • pianino: bas lewą ręką i akord prawą (przewrót najbliżej poprzedniego), z numerami palców.

import { noteToPc } from '../src/lib/chordTools.js';
import { pianoFingers } from './instruments.js';
import { shapeFromLibrary, formShapes } from './guitarShapes.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/* ═════════════ gitara: wyszukiwanie chwytu ═════════════ */

const cache = new Map();

/**
 * Najwygodniejszy chwyt akordu. info: { tones:[nazwy], root, bass } (z chordTones), open: [midi strun od najniższej].
 * → { frets:[-1 tłumiona | 0 pusta | n], fingers:[0 | 1–4], barre: { fret, from, to } | null, base } | null
 * Zasady: najniższa grana struna to bas akordu; tłumione tylko struny basowe (bez dziur w środku);
 * rozpiętość do 4 progów; najwyżej 4 palce (barré liczy się jako jeden); wszystkie dźwięki akordu
 * (przy 4 i więcej dźwiękach kwinta może wypaść).
 */
export function guitarChord(info, open, { frets = 12 } = {}) {
  const key = `${info.tones.join(',')}/${info.bass || ''}|${open.join(',')}|${frets}`;
  if (cache.has(key)) return cache.get(key);
  // najpierw chwyt, jakiego uczy każdy śpiewnik (tablica wzorców, barré E/A); wyszukiwanie tylko dla reszty
  const known = shapeFromLibrary(info, open, frets);
  if (known) { cache.set(key, known); return known; }
  const pw = powerShapes(info, open, frets);
  if (pw.length) { const best = pw.slice().sort((a, b) => a.frets.find((f) => f >= 0) - b.frets.find((f) => f >= 0))[0]; cache.set(key, best); return best; }
  const out = searchGrip(info, open, frets);
  cache.set(key, out);
  return out;
}

/**
 * Chwyt akordu w pozycji [w0, w1] (progi względem capo): taki, jaki gitarzysta naprawdę złapie w tym miejscu gryfu –
 * chwyt ze śpiewnika, jeśli tam leży, potem przesuwane barré E/A, na końcu wyszukiwanie ograniczone do pozycji.
 * null, gdy w tej pozycji nie ma wygodnego chwytu.
 */
export function guitarChordNear(info, open, win, { frets = 15 } = {}) {
  const [w0, w1] = win;
  const key = `near|${info.tones.join(',')}/${info.bass || ''}|${open.join(',')}|${frets}|${w0}-${w1}`;
  if (cache.has(key)) return cache.get(key);
  const lo = Math.max(1, w0 - 1), hi = w1 + 1;
  const fits = (fr) => {
    const f = fr.filter((x) => x > 0);
    if (fr.includes(0) && w0 > 3) return false; // puste struny tylko przy siodełku
    if (!f.length) return w0 <= 3;
    return Math.min(...f) >= lo && Math.max(...f) <= hi;
  };
  let out = null;
  const home = guitarChord(info, open, { frets: Math.max(12, frets) });
  if (home && fits(home.frets)) out = home;
  if (!out) {
    const mid = (w0 + w1) / 2, f0 = (g) => g.frets.find((f) => f >= 0);
    const all = powerShapes(info, open, frets);
    out = all.filter((g) => fits(g.frets)).sort((a, b) => Math.abs(f0(a) - mid) - Math.abs(f0(b) - mid))[0] || null;
    if (all.length) { cache.set(key, out); return out; } // power chord: tylko kształt X5, bez wyszukiwania
  }
  if (!out) {
    const mid = (w0 + w1) / 2;
    const dist = (fr) => { const f = fr.filter((x) => x > 0); return Math.abs((Math.min(...f) + Math.max(...f)) / 2 - mid); };
    const forms = formShapes(info, open, frets).filter((sh) => fits(sh.frets)).sort((a, b) => dist(a.frets) - dist(b.frets));
    out = forms[0] || null;
  }
  // wyszukiwanie osobno dla każdej pozycji ręki – najtańszy chwyt, który mieści się w ramce
  const inPos = (anyBass) => {
    let best = null;
    for (let p = Math.max(anyBass ? 1 : 0, w0 - 1); p <= Math.max(0, Math.min(frets - 3, w1 - 1)); p++) {
      const g = searchGrip(info, open, frets, p, p, anyBass);
      if (g && fits(g.frets) && (!best || g.cost < best.cost)) best = g;
    }
    return best;
  };
  if (!out) {
    // wysoko na gryfie także chwyt w przewrocie (np. D jako xx777 10) – często wygodniejszy niż pełny z prymą w basie
    const hard = (g) => {
      const f = g.frets.filter((x) => x > 0), low = g.frets.find((x) => x >= 0);
      let h = f.length >= 5 && Math.max(...f) - Math.min(...f) >= 3 ? 3 : 0;
      if (f.length && low > 0 && low - Math.min(...f) >= 2) h += 3; // bas wyżej niż reszta palców (xx6454) – niewygodny wyciąg
      return h;
    };
    const a = inPos(false);
    const b = inPos(true);
    const sa = a ? a.cost + hard(a) : Infinity, sb = b ? b.cost + 1 + hard(b) : Infinity;
    out = sa <= sb ? a : b;
    if (out && hard(out)) out = null; // tylko niewygodny chwyt – lepiej żaden (gryf pokaże same dźwięki akordu)
  }
  cache.set(key, out);
  return out;
}

/** Power chord (X5): pryma na strunie E, A albo D, kwinta i oktawa obok – tak jak gra go każdy gitarzysta. */
export function powerShapes(info, open, frets = 15) {
  const pcs = [...new Set(info.tones.map(noteToPc))], root = noteToPc(info.root || info.tones[0]);
  if (pcs.length !== 2 || !pcs.includes((root + 7) % 12) || open.length !== 6 || info.bass && noteToPc(info.bass) !== root) return [];
  const out = [];
  for (let k = 0; k < 3; k++) {
    for (let r = (root - open[k] % 12 + 120) % 12; r + 2 <= frets; r += 12) {
      const fr = [-1, -1, -1, -1, -1, -1];
      fr[k] = r; fr[k + 1] = r + 2; fr[k + 2] = r + (k + 2 === 4 ? 3 : 2);
      const fingers = fr.map((f, i) => (f < 0 ? 0 : i === k ? 1 : i === k + 1 ? 3 : 4));
      if (r === 0) { fingers[k] = 0; fingers[k + 1] = 1; fingers[k + 2] = 2; }
      out.push({ frets: fr, fingers, barre: null, base: r <= 3 ? 1 : r });
    }
  }
  return out;
}

function searchGrip(info, open, frets, pFrom, pTo, anyBass = false) {
  const pcs = new Set(info.tones.map(noteToPc));
  const rootPc = noteToPc(info.root || info.tones[0]);
  const bassPc = noteToPc(info.bass || info.root || info.tones[0]);
  const fifth = (rootPc + 7) % 12;
  const required = [...pcs].filter((pc) => pcs.size < 4 || pc !== fifth);
  pcs.add(bassPc); // bas spoza akordu (Am/G) też wolno zagrać
  const n = open.length;
  const minSounding = new Set(info.tones.map(noteToPc)).size <= 2 ? 2 : Math.min(n, n >= 6 ? 4 : 3);
  let best = null;

  for (let p = pFrom ?? 0; p <= (pTo ?? Math.max(0, Math.min(frets - 3, 10))); p++) {
    const lo = Math.max(1, p), hi = p === 0 ? 4 : p + 3;
    const choices = open.map((o) => {
      const a = [-1];
      if (pcs.has(o % 12) && !(pFrom >= 3)) a.push(0); // wysoko na gryfie bez pustych strun
      for (let f = lo; f <= Math.min(hi, frets); f++) if (pcs.has((o + f) % 12)) a.push(f);
      return a;
    });
    const cur = new Array(n);
    const walk = (s) => {
      if (s === n) { evaluate(cur.slice(), p); return; }
      for (const f of choices[s]) {
        // tłumione tylko od dołu: po pierwszej granej strunie już bez tłumienia
        if (f === -1 && s > 0 && cur[s - 1] !== -1) continue;
        cur[s] = f;
        walk(s + 1);
      }
    };
    walk(0);
  }

  function evaluate(fr, p) {
    const sounding = fr.map((f, s) => (f >= 0 ? s : -1)).filter((s) => s >= 0);
    if (sounding.length < (anyBass ? (pcs.size <= 2 ? 2 : 3) : minSounding)) return;
    const lowPc = (open[sounding[0]] + fr[sounding[0]]) % 12;
    if (!anyBass && lowPc !== bassPc) return;
    if (anyBass) {
      // przewrót tylko na 3–4 strunach i tylko z dźwiękiem trójdźwięku w basie (nie 9, 6, 7, sus);
      // pełny chwyt (5–6 strun) i slash-akord – zawsze z właściwym basem
      const iv = (lowPc - rootPc + 12) % 12;
      if (bassPc !== rootPc || sounding.length >= 5) { if (lowPc !== bassPc) return; }
      else if (![0, 3, 4, 7, 6, 8].includes(iv) || !pcs.has(lowPc)) return;
      if ((iv === 6 || iv === 8) && !pcs.has((rootPc + iv) % 12)) return;
    }
    const have = new Set(sounding.map((s) => (open[s] + fr[s]) % 12));
    if (!required.every((pc) => have.has(pc))) return;
    const fretted = sounding.filter((s) => fr[s] > 0);
    const fing = fingering(fr, fretted);
    if (!fing) return;
    const span = fretted.length ? Math.max(...fretted.map((s) => fr[s])) - Math.min(...fretted.map((s) => fr[s])) : 0;
    if (span > 3) return;
    const opens = sounding.filter((s) => fr[s] === 0).length;
    const muted = n - sounding.length;
    const minF = fretted.length ? Math.min(...fretted.map((s) => fr[s])) : 0;
    const maxF = fretted.length ? Math.max(...fretted.map((s) => fr[s])) : 0;
    // puste struny pomagają w pozycji otwartej (ręka przy siodełku); wysoko na gryfie dają dziwne, trudne chwyty
    const openCost = maxF <= 3 ? -0.35 * opens : 3 * opens;
    // pusta struna wciśnięta między chwytane wysoko (x21402) – tak nikt nie gra
    let holes = 0;
    if (maxF >= 4) for (let k = 1; k < sounding.length - 1; k++) { const s = sounding[k]; if (fr[s] === 0 && fr[sounding[0]] > 0 && sounding.slice(k + 1).some((t) => fr[t] > 0)) holes++; }
    // palec 1 na dwóch strunach z pustą pod nim (x10331) – fizycznie niemożliwe bez barré
    if (!fing.barre && fretted.some((a) => fretted.some((b) => b > a + 1 && fr[a] === fr[b] && fing.fingers[a] === fing.fingers[b] && sounding.some((t) => t > a && t < b && fr[t] === 0)))) return;
    const cost = minF * 0.6 + holes * 4 + (fing.barre ? (fing.barre.to - fing.barre.from >= 3 ? 1 : 0.8) : 0) + muted * 0.45 + openCost + span * 0.6
      + (span >= 3 ? 1.5 : 0) + (have.has(fifth) || pcs.size < 3 ? 0 : 0.8) + fing.count * 0.35;
    if (!best || cost < best.cost) best = { cost, frets: fr, fingers: fing.fingers, barre: fing.barre, base: maxF <= 4 || (opens && maxF <= 5) ? 1 : minF };
  }

  return best && { frets: best.frets, fingers: best.fingers, barre: best.barre, base: best.base, cost: best.cost };
}

/** Palce: kolejno od najniższego progu; barré pierwszym palcem, gdy bez niego brakuje palców. */
function fingering(fr, fretted) {
  const fingers = fr.map(() => 0);
  if (!fretted.length) return { fingers, barre: null, count: 0 };
  const minF = Math.min(...fretted.map((s) => fr[s]));
  const order = (list) => list.slice().sort((a, b) => fr[a] - fr[b] || a - b);
  // kolejne palce; po przeskoku o 2+ progi pomijamy palec, jeśli starczy palców na resztę
  const assign = (list, start) => {
    let prev = start - 1, prevFret = minF;
    const sorted = order(list);
    for (const [i, s] of sorted.entries()) {
      let f = prev + 1;
      const remaining = sorted.length - i - 1;
      if (fr[s] - prevFret >= 2 && f + 1 + remaining <= 4) f++;
      if (f > 4) return false;
      fingers[s] = f; prev = f; prevFret = fr[s];
    }
    return true;
  };
  const top = fr.length - 1;
  const atMin = fretted.filter((s) => fr[s] === minF);
  // mini-barré: najniższy próg na kilku najwyższych strunach obok siebie (małe F, Ab) – jeden palec zamiast dwóch
  const topBlock = atMin.length >= 2 && atMin.includes(top) && atMin.every((s, i, a) => i === 0 || s === a[i - 1] + 1);
  if (!topBlock && fretted.length <= 4 && assign(fretted, 1)) return { fingers, barre: null, count: fretted.length };
  // barré: pierwszy palec na najniższym progu od najniższej takiej struny w górę (bez pustych strun powyżej)
  if (atMin.length >= 2) {
    const from = Math.min(...atMin);
    let ok = true;
    for (let s = from; s <= top; s++) if (fr[s] < minF) ok = false;
    const rest = fretted.filter((s) => fr[s] > minF);
    fingers.fill(0);
    if (ok && rest.length <= 3) {
      atMin.forEach((s) => { fingers[s] = 1; });
      if (assign(rest, 2)) return { fingers, barre: { fret: minF, from, to: top }, count: rest.length + 1 };
    }
  }
  fingers.fill(0);
  if (fretted.length <= 4 && assign(fretted, 1)) return { fingers, barre: null, count: fretted.length };
  return null;
}

/* ═════════════ pianino: palce ═════════════ */

/** Palce prawej ręki dla dźwięków od najniższego – wg przewrotu (np. 1. przewrót: 1-2-5). */
export function rightHandFingers(notes) {
  return pianoFingers(notes, 'right');
}

/* ═════════════ rysunki ═════════════ */

/**
 * Diagram chwytu (pionowy, jak w śpiewnikach): struny pionowo, progi poziomo.
 * opts: { name, open (midi), shape, leftHanded, noteName(pc)→tekst, small, capo }
 */
export function chordBoxSVG({ name, open, shape, leftHanded = false, noteName = (pc) => PC_NAMES[pc], small = false, capo = 0 }) {
  const n = open.length;
  // mały diagram (karty sceny): bez nazw dźwięków pod spodem i tylko tyle progów, ile trzeba – większy w tej samej wysokości
  const span = shape ? Math.max(0, ...shape.frets.filter((f) => f > 0).map((f) => f - shape.base + 1)) : 0;
  const sw = 34, fh = 42, rows = small ? Math.max(4, span) : 5, left = 34, top = small ? 46 : 58;
  const W = left + sw * (n - 1) + 40, H = top + fh * rows + (small ? 12 : 40);
  const x = (s) => left + sw * (leftHanded ? n - 1 - s : s);
  let g = `<text x="${W / 2}" y="24" class="cb-name">${esc(name)}</text>`;
  if (!shape) {
    return `<svg class="chord-box${small ? ' small' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Brak chwytu">${g}`
      + `<text x="${W / 2}" y="${H / 2}" class="cb-none">brak wygodnego chwytu</text></svg>`;
  }
  const base = shape.base;
  // progi i struny
  for (let r = 0; r <= rows; r++) g += `<line x1="${left}" x2="${left + sw * (n - 1)}" y1="${top + r * fh}" y2="${top + r * fh}" class="cb-fret${r === 0 && base === 1 ? ' nut' : ''}"/>`;
  for (let s = 0; s < n; s++) g += `<line x1="${x(s)}" x2="${x(s)}" y1="${top}" y2="${top + rows * fh}" class="cb-string"/>`;
  if (base > 1) g += `<text x="${left + sw * (n - 1) + 21}" y="${top + fh / 2 + 6}" class="cb-base" text-anchor="start">${base}</text>`; // po prawej: nie zachodzi na barré
  // capo pokazuje nagłówek sceny – w diagramie napis byłby nieczytelnie mały
  // barré
  if (shape.barre) {
    const y = top + (shape.barre.fret - base + 0.5) * fh;
    const xa = x(shape.barre.from), xb = x(shape.barre.to);
    g += `<rect x="${Math.min(xa, xb) - 14}" y="${y - 14}" width="${Math.abs(xb - xa) + 28}" height="28" rx="14" class="cb-barre"/>`
      + (small ? '' : `<text x="${Math.min(xa, xb) - 2}" y="${y + 6}" class="cb-finger">1</text>`);
  }
  shape.frets.forEach((f, s) => {
    const cx = x(s);
    if (f < 0) { g += `<text x="${cx}" y="${top - 12}" class="cb-mute">×</text>`; return; }
    if (f === 0) g += `<circle cx="${cx}" cy="${top - 18}" r="8" class="cb-open"/>`;
    else if (!(shape.barre && shape.fingers[s] === 1 && f === shape.barre.fret)) {
      const cy = top + (f - base + 0.5) * fh;
      g += `<circle cx="${cx}" cy="${cy}" r="14" class="cb-dot${s === shape.frets.findIndex((v) => v >= 0) ? ' bass' : ''}"/>`
        + (small ? '' : `<text x="${cx}" y="${cy + 6}" class="cb-finger">${shape.fingers[s] || ''}</text>`);
    }
    if (!small) g += `<text x="${cx}" y="${top + rows * fh + 26}" class="cb-note${s === shape.frets.findIndex((v) => v >= 0) ? ' bass' : ''}">${esc(noteName((open[s] + f) % 12))}</text>`;
  });
  return `<svg class="chord-box${small ? ' small' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chwyt ${esc(name)}">${g}</svg>`;
}

const WHITE = [0, 2, 4, 5, 7, 9, 11];
const BLACK_AFTER = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };

/**
 * Klawiatura z chwytem: lewa ręka (bas) i prawa (akord) z numerami palców i nazwami dźwięków.
 * opts: { name, bass (midi|null), notes (midi prawej ręki), next: { bass, notes } | null, noteName(pc), small }
 * Zakres: od C oktawy basu do końca oktawy najwyższego dźwięku.
 */
export function pianoChordSVG({ name, bass, notes, next = null, noteName = (pc) => PC_NAMES[pc], small = false }) {
  const all = [...(bass !== null && bass !== undefined ? [bass] : []), ...notes];
  if (!all.length) return '';
  let fromOct = Math.floor(Math.min(...all) / 12);
  const toOct = Math.floor(Math.max(...all) / 12);
  // miniatury (taśma akordów): zawsze 3 oktawy – wszystkie w jednej skali, bez drobnych podpisów pod klawiszami
  if (small && toOct - fromOct < 2) fromOct = Math.max(0, toOct - 2);
  const octaves = small ? Math.max(3, toOct - fromOct + 1) : toOct - fromOct + 1;
  const ww = 40, wh = 170, bw = 24, bh = 104, top = small ? 4 : 40;
  const nWhite = octaves * 7;
  const W = nWhite * ww + 2, H = top + wh + (small ? 4 : 34);
  const rh = new Map(notes.slice().sort((a, b) => a - b).map((m, i, arr) => [m, rightHandFingers(arr)[i]]));
  const nextSet = new Set(next ? [...next.notes, ...(next.bass !== null && next.bass !== undefined ? [next.bass] : [])] : []);
  let whites = '', blacks = '', marks = '';
  const mark = (cx, cy, m) => {
    let out = '';
    if (nextSet.has(m) && !(m === bass || rh.has(m))) out += `<circle cx="${cx}" cy="${cy}" r="9" class="pc-next"/>`;
    if (m === bass) out += `<circle cx="${cx}" cy="${cy}" r="15" class="pc-dot lh"/><text x="${cx}" y="${cy + 6}" class="pc-finger">5</text>`;
    else if (rh.has(m)) out += `<circle cx="${cx}" cy="${cy}" r="15" class="pc-dot rh"/><text x="${cx}" y="${cy + 6}" class="pc-finger">${rh.get(m)}</text>`;
    return out;
  };
  const label = (cx, y, m) => (!small && (m === bass || rh.has(m)) ? `<text x="${cx}" y="${y}" class="pc-note${m === bass ? ' lh' : ''}">${esc(noteName(m % 12))}</text>` : '');
  for (let i = 0; i < nWhite; i++) {
    const m = 12 * (fromOct + Math.floor(i / 7)) + WHITE[i % 7];
    const x0 = 1 + i * ww;
    const on = m === bass ? ' lh' : rh.has(m) ? ' rh' : '';
    whites += `<rect x="${x0}" y="${top}" width="${ww}" height="${wh}" rx="4" class="pc-white${on}" data-midi="${m}"/>`;
    marks += mark(x0 + ww / 2, top + wh - 26, m) + label(x0 + ww / 2, top + wh + 24, m);
    if (!small && WHITE[i % 7] === 0) marks += `<text x="${x0 + ww / 2}" y="${top + wh - 52}" class="pc-c">C${fromOct + Math.floor(i / 7) - 1}</text>`;
  }
  for (let o = 0; o < octaves; o++) {
    for (const [pcStr, wi] of Object.entries(BLACK_AFTER)) {
      const m = 12 * (fromOct + o) + Number(pcStr);
      const x0 = 1 + (o * 7 + wi + 1) * ww - bw / 2;
      const on = m === bass ? ' lh' : rh.has(m) ? ' rh' : '';
      blacks += `<rect x="${x0}" y="${top}" width="${bw}" height="${bh}" rx="3" class="pc-black${on}" data-midi="${m}"/>`;
      marks += mark(x0 + bw / 2, top + bh - 22, m) + (on && !small ? `<text x="${x0 + bw / 2}" y="${top - 8}" class="pc-note${m === bass ? ' lh' : ''}">${esc(noteName(m % 12))}</text>` : '');
    }
  }
  // podpisy rąk nad klawiaturą
  const cxOf = (m) => { const oct = Math.floor(m / 12) - fromOct; const pc = m % 12; const wi = WHITE.indexOf(pc); return wi >= 0 ? 1 + (oct * 7 + wi) * ww + ww / 2 : 1 + (oct * 7 + BLACK_AFTER[pc] + 1) * ww; };
  let hands = '';
  if (!small && bass !== null && bass !== undefined) hands += `<text x="${cxOf(bass)}" y="18" class="pc-hand lh">lewa</text>`;
  if (!small && notes.length) hands += `<text x="${(cxOf(Math.min(...notes)) + cxOf(Math.max(...notes))) / 2}" y="18" class="pc-hand rh">prawa</text>`;
  return `<svg class="piano-chord${small ? ' small' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chwyt ${esc(name)} na klawiaturze">${hands}${whites}${blacks}${marks}</svg>`;
}
