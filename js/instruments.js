// instruments.js — wizualizacja skali i dźwięków akordowych na gryfie gitary i klawiaturze (SVG)

import { noteToPc, formatChord } from '../src/lib/chordTools.js';

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DEG = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

/** Nazwa dźwięku wg ustawień notacji (H/B, solmizacja) albo stopień względem refRoot. */
export function noteLabel(note, chordSettings, mode = 'notes', refRoot = null) {
  if (mode === 'none') return '';
  if (mode === 'degrees' || chordSettings.notation === 'nashville') {
    if (!refRoot) return note;
    return DEG[((noteToPc(note) - noteToPc(refRoot)) % 12 + 12) % 12];
  }
  try { return formatChord(note, { ...chordSettings, complexity: 'full' }); } catch { return note; }
}

/** MIDI strun pustych: najniższa struna w okolicy E2, kolejne najbliżej powyżej poprzedniej. */
export function stringMidis(tuning) {
  const out = [];
  tuning.forEach((n, i) => {
    const pc = noteToPc(n);
    if (i === 0) { let m = 36 + pc; if (m < 38) m += 12; out.push(tuning.length === 4 ? m - 12 : m); return; }
    let m = out[i - 1] + 1;
    while (((m % 12) + 12) % 12 !== pc) m++;
    out.push(m);
  });
  return out;
}

// Zbiory dźwięków do wyróżnienia: pryma akordu > dźwięki akordu > skala główna > pozostałe dźwięki skali
function sets(opts) {
  const main = opts.main || opts.scale;
  const mainPcs = new Set(main.map(noteToPc));
  const extraPcs = new Set(opts.scale.map(noteToPc).filter((pc) => !mainPcs.has(pc)));
  return {
    mainPcs, extraPcs,
    tonePcs: new Set(opts.tones.map(noteToPc)),
    rootPc: opts.root ? noteToPc(opts.root) : null,
    tonicPc: opts.tonic ? noteToPc(opts.tonic) : null,
    highlightChordTones: opts.highlightChordTones,
  };
}

function classify(pc, o) {
  let cls = null;
  if (pc === o.rootPc) cls = 'root';
  else if (o.highlightChordTones && o.tonePcs.has(pc)) cls = 'tone';
  else if (o.mainPcs.has(pc)) cls = 'scale';
  else if (o.extraPcs.has(pc)) cls = 'scale2';
  if (cls && pc === o.tonicPc) cls += ' tonic';
  return cls;
}

function dotR(cls, big) {
  const base = cls.startsWith('scale2') ? 0.74 : cls.startsWith('scale') ? 0.88 : 1;
  return big * base;
}

/** Podpis kropki: nazwa wg ustawień albo (capo) nazwa w chwytach; puste kółka – mniejszym drukiem. */
function labelOf(pc, name, opts) {
  if (opts.labelFor && opts.labels !== 'degrees' && opts.labels !== 'none') return opts.labelFor(pc, name);
  return noteLabel(name, opts.chordSettings, opts.labels, opts.refRoot);
}

function nameForPc(pc, names) {
  return names.find((n) => noteToPc(n) === pc);
}

/* ───── dopasowanie do ekranu: rysunek zawsze mieści się w szerokości, bez przewijania ───── */
const MIN_FRET_PX = 44, MIN_WHITE_PX = 20;
/**
 * Ile progów zmieści się czytelnie w szerokości (px). Gdy cały gryf się nie mieści – wycinek
 * wokół pozycji sekcji/ćwiczenia (window [w0, w1]); przy siodełku od progu 0.
 * → { from, frets } do fretboardSVG.
 */
export function fitFrets(widthPx, total, window = null) {
  const slots = Math.max(5, Math.floor((widthPx - 30) / MIN_FRET_PX)); // kolumny razem z pustymi strunami
  if (slots >= total + 1) return { from: 0, frets: total };
  const [w0, w1] = window || [0, 4];
  let start = Math.max(1, Math.round((w0 + w1) / 2 - (slots - 1) / 2));
  let end = start + slots - 1;
  if (end > total) { end = total; start = Math.max(1, end - slots + 1); }
  // od siodełka tylko wtedy, gdy cała pozycja się mieści – inaczej wycinek, żeby nie uciąć jej końca
  if (start <= 2 && (!window || window[1] <= slots - 1)) return { from: 0, frets: Math.min(total, slots - 1) };
  return { from: start, frets: end };
}
/** Ile oktaw klawiatury zmieści się czytelnie (najmniej 2, najwięcej tyle, ile w ustawieniach). */
export function fitOctaves(widthPx, octaves) {
  const fit = Math.floor((widthPx - 4) / (7 * MIN_WHITE_PX));
  return Math.min(octaves, Math.max(2, fit));
}

/**
 * opts: { scale:[nazwy], tones:[nazwy], root, refRoot, labels, chordSettings, tuning:[nazwy],
 *         frets, from, capo, leftHanded, highlightChordTones }
 * from – pierwszy pokazany próg (wycinek gryfu na wąskim ekranie); 0 = od siodełka.
 */
export function fretboardSVG(opts) {
  const { tuning, frets = 15, capo = 0, leftHanded = false } = opts;
  const from = Math.max(0, Math.min(opts.from || 0, frets - 1));
  const off = from > 0 ? from - 1 : 0; // linia progu, od której zaczyna się rysunek
  const o = sets(opts);
  const allNames = [...opts.tones, ...opts.scale, ...(opts.shapeTones || [])];
  const midis = stringMidis(tuning);
  const nStr = tuning.length;
  // strGap: większy odstęp strun, gdy gryf ma wolną wysokość (telefon w pionie) – wyższy gryf i większe kropki
  const fw = 58, sh = Math.max(34, Math.min(72, opts.strGap || 34)), left = 40, top = opts.window && opts.windowLabel ? 36 : 22, R = 14.5 * Math.min(1.3, sh / 34);
  const W = left + fw * (frets - off + 0.4) + 6, H = top + sh * (nStr - 1) + 42;
  const x = (f) => {
    const pos = f === 0 ? left - 20 : left + fw * (f - off - 0.5);
    return leftHanded ? W - pos : pos;
  };
  const xLine = (f) => (leftHanded ? W - (left + fw * (f - off)) : left + fw * (f - off));
  const capoIn = capo > off; // capo w pokazanym wycinku
  const y = (s) => top + sh * (nStr - 1 - s); // wysoka struna u góry

  let g = '';
  // tło niedostępnych progów (poniżej capo)
  if (capo > 0 && capoIn) {
    const a = xLine(off), b = xLine(capo);
    g += `<rect x="${Math.min(a, b)}" y="${top - 8}" width="${Math.abs(b - a)}" height="${sh * (nStr - 1) + 16}" class="fb-muted"/>`;
  }
  // pozycja ćwiczenia (lekcje): podświetlony zakres progów
  if (opts.window) {
    const [w0, w1] = opts.window;
    const a = w0 === 0 && off === 0 ? xLine(0) - 34 : xLine(Math.max(off, w0 - 1)), b = xLine(Math.min(w1, frets));
    g += `<rect x="${Math.min(a, b)}" y="${top - 13}" width="${Math.abs(b - a)}" height="${sh * (nStr - 1) + 26}" rx="8" class="fb-window"/>`;
    if (opts.windowLabel) g += `<text x="${Math.min(a, b) + 6}" y="${top - 17}" class="fb-wlabel">${esc(opts.windowLabel)}</text>`;
  }
  // następna pozycja (sekcja za 1–2 takty): przerywana ramka – widać, dokąd przesunąć rękę
  if (opts.nextWindow) {
    const [w0, w1] = opts.nextWindow;
    if (w1 > off && w0 <= frets) {
      const a = w0 === 0 && off === 0 ? xLine(0) - 34 : xLine(Math.max(off, w0 - 1)), b = xLine(Math.min(w1, frets));
      g += `<rect x="${Math.min(a, b)}" y="${top - 13}" width="${Math.abs(b - a)}" height="${sh * (nStr - 1) + 26}" rx="8" class="fb-nextwin"/>`;
      if (opts.nextWindowLabel) g += `<text x="${Math.max(a, b) - 6}" y="${top - 17}" class="fb-wlabel fb-nwlabel">${esc(opts.nextWindowLabel)}</text>`;
    }
  }
  // markery progów
  // (markery progów wstawiane niżej, gdy wiadomo, gdzie są kropki)
  const inlayAt = g.length;
  // progi
  for (let f = off; f <= frets; f++) {
    g += `<line x1="${xLine(f)}" y1="${top}" x2="${xLine(f)}" y2="${top + sh * (nStr - 1)}" class="${f === 0 ? 'fb-nut' : 'fb-fret'}"/>`;
    // numery progów jak w tabach: przy capo liczone od capo (capo = nowe siodełko); progi przed capo bez numeru
    if (f > off && f > capo) g += `<text x="${x(f)}" y="${H - 6}" class="fb-num${opts.window && f >= opts.window[0] && f <= opts.window[1] ? ' in' : ''}">${f - capo}</text>`;
  }
  // capo
  if (capo > 0 && capoIn) g += `<rect x="${xLine(capo) - 5}" y="${top - 10}" width="10" height="${sh * (nStr - 1) + 20}" rx="4" class="fb-capo"/>`;
  // struny
  for (let s = 0; s < nStr; s++) {
    g += `<line x1="${xLine(off)}" y1="${y(s)}" x2="${xLine(frets)}" y2="${y(s)}" class="fb-string" stroke-width="${1 + (nStr - 1 - s) * 0.35}"/>`;
  }
  // dźwięki
  const taken = new Map(); // struna*100 + próg → promień kropki (markery progów nie wystają spod kropek)
  for (let s = 0; s < nStr; s++) {
    for (let f = off > 0 ? Math.max(capo, off + 1) : capo; f <= frets; f++) {
      const midi = midis[s] + f;
      const pc = ((midi % 12) + 12) % 12;
      let cls = classify(pc, o);
      if (!cls) continue;
      const name = nameForPc(pc, allNames) || '';
      const label = labelOf(pc, name, opts);
      const cx = f === capo && capo > 0 && capoIn ? xLine(capo) + (leftHanded ? 20 : -20) : x(f); // „puste” struny za capo — jak przed siodełkiem
      const inGrip = opts.grip && opts.grip[s] === f && /^(root|tone)/.test(cls);
      // chwyt: struna wciśnięta albo nie grana – bez kropki na pustej strunie (tam stoi „×” albo palec dalej)
      if (opts.grip && f === capo && opts.grip[s] !== capo) continue;
      const out = !inGrip && opts.window && opts.dimOutside && (f < opts.window[0] || f > opts.window[1]) ? ' out' : '';
      // poza pozycją: „reszta skali” tym samym znakiem co skala (przygaszona kropka z literą), nie maleńkim kółkiem
      if (out && cls.startsWith('scale2')) cls = cls.replace('scale2', 'scale');
      // chwyt akordu w pozycji: jego dźwięki pełne, pozostałe dźwięki akordu tylko jako obwódka (do improwizacji)
      const gripCls = (opts.grip || opts.gripNone) && !out && /^(root|tone)/.test(cls) ? (inGrip ? ' grip' : ' loose') : '';
      if (!(f === capo && capo > 0)) taken.set(s * 100 + f, dotR(cls, R));
      g += `<g class="fb-dot ${cls}${out}${gripCls}" data-midi="${midi}" data-s="${s}"><circle cx="${cx}" cy="${y(s)}" r="${dotR(cls, R)}"/>`
        + (label ? `<text x="${cx}" y="${y(s) + (cls.startsWith('scale2') ? 3.5 : 5)}">${label}</text>` : '') + '</g>';
    }
  }
  // chwyt: struny nie grane – „×” przed chwytem
  if (opts.grip) {
    const fr = opts.grip.filter((f) => f > 0), f0 = fr.length ? Math.min(...fr) : 1;
    const gx = (f0 <= 1 || f0 - 1 <= off) && off === 0 ? xLine(0) - 22 : xLine(Math.max(off, f0 - 1)) - 14;
    for (let s = 0; s < nStr; s++) if (opts.grip[s] < 0) g += `<text x="${leftHanded ? W - gx : gx}" y="${y(s) + 6}" class="fb-mute">×</text>`;
  }
  // markery progów: prawdziwe progi 3/5/7/9/12… liczone od siodełka (capo ich nie przesuwa),
  // małe jasne romby między strunami – inne niż kropki skali; pominięte tam, gdzie zasłoniłaby je kropka
  {
    const mid = top + sh * (nStr - 1) / 2, d = 4;
    const free = (f, cy) => { for (let s = 0; s < nStr; s++) { const r = taken.get(s * 100 + f); if (r && Math.abs(y(s) - cy) < r + d + 1.5) return false; } return true; };
    const dia = (f, cy) => (free(f, cy) ? `<path d="M${x(f)} ${cy - d}l${d} ${d}l${-d} ${d}l${-d} ${-d}z" class="fb-inlay"/>` : '');
    let inl = '';
    for (const f of [3, 5, 7, 9, 15, 17, 19, 21]) if (f <= frets && f > off) inl += dia(f, mid);
    if (frets >= 12 && off < 12) inl += dia(12, mid - sh) + dia(12, mid + sh);
    g = g.slice(0, inlayAt) + inl + g.slice(inlayAt);
  }
  // współbrzmienia: kształty połączone linią + ozdobniki sus
  const vis = (n) => n.f <= frets && (off === 0 || n.f > off);
  const shapes = (opts.shapes || []).filter((sh) => sh.notes.every(vis));
  if (shapes.length) {
    const cxOf = (f) => (f === capo && capo > 0 ? xLine(capo) + (leftHanded ? 20 : -20) : x(f));
    g += shapeLayer(shapes, (opts.ornaments || []).filter(vis), (n) => [cxOf(n.f), y(n.s)], R, allNames, opts);
  }
  return `<svg class="fretboard${shapes.length ? ' has-shapes' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gryf gitary">${g}</svg>`;
}

/** Warstwa współbrzmień: linia łącząca dźwięki kształtu, kropki (pryma złota), ozdobniki sus2/sus4. */
function shapeLayer(shapes, ornaments, at, R, allNames, opts) {
  let out = '';
  for (const o of ornaments) {
    const [cx, cy] = at(o);
    out += `<g class="sh-orn" data-midi="${o.midi}"><circle cx="${cx}" cy="${cy}" r="${R * 0.72}"/><text x="${cx}" y="${cy + 3.5}">${o.label === 'sus2' ? '2' : '4'}</text></g>`;
  }
  for (const sh of shapes) {
    const pts = sh.notes.map(at);
    const midis = sh.notes.map((n) => n.midi).join(',');
    out += `<g class="sh" data-shape="${midis}"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" class="sh-line"/>`;
    sh.notes.forEach((n, i) => {
      const [cx, cy] = pts[i];
      const name = nameForPc(n.pc, allNames) || '';
      const label = opts.labels === 'degrees' ? n.deg : noteLabel(name, opts.chordSettings, opts.labels, opts.refRoot);
      out += `<circle cx="${cx}" cy="${cy}" r="${R}" class="sh-dot${n.deg === '1' ? ' root' : ''}"/>`
        + (label ? `<text x="${cx}" y="${cy + 4}" class="sh-lbl">${label}</text>` : '');
    });
    out += '</g>';
  }
  return out;
}

const WHITE = [0, 2, 4, 5, 7, 9, 11];
const BLACK_AFTER = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 }; // pc czarnego → indeks białego po lewej

/* ───── chwyty na klawiaturę ───── */

/** Funkcje dźwięków akordu względem prymy: tercja/sus, septyma/seksta, kwinta, napięcia (9, 11). */
function chordRoles(info) {
  const root = noteToPc(info.root);
  const list = [...new Set(info.tones.map(noteToPc))].map((pc) => ({ pc, iv: (pc - root + 12) % 12 }));
  const has = (iv) => list.some((t) => t.iv === iv);
  const hasThird = has(3) || has(4);
  const role = (iv) => {
    if (iv === 0) return 'root';
    if (iv === 3 || iv === 4) return 'third';
    if (!hasThird && (iv === 2 || iv === 5)) return 'sus';       // sus2 / sus4 zastępuje tercję
    if (iv === 9 && !has(10) && !has(11)) return 'seventh';     // seksta (C6) lub zmn. septyma
    if (iv === 10 || iv === 11) return 'seventh';
    if (iv === 6 || iv === 8) return 'fifthAlt';                 // kwinta zmniejszona / zwiększona – charakter akordu
    if (iv === 7) return 'fifth';
    return 'tension';                                            // 9, 11, 13
  };
  return { root, list: list.map((t) => ({ ...t, role: role(t.iv) })) };
}
const ROLE_ORDER = ['third', 'sus', 'seventh', 'fifthAlt', 'tension', 'fifth', 'root'];
const byRole = (list) => [...list].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));

/** Bas w oknie [lo, hi]; przy poprzednim basie – oktawa najbliżej niego (krokowe prowadzenie basu). */
function placeBass(pc, lo, hi, prevBass, core = null) {
  if (core && prevBass == null) [lo, hi] = core;
  const opts = [];
  for (let m = lo; m <= hi; m++) if (((m % 12) + 12) % 12 === pc) opts.push(m);
  if (!opts.length) return lo + ((pc - lo) % 12 + 12) % 12;
  if (prevBass == null) return opts[0];
  // najbliżej poprzedniego basu, ale bez schodzenia na skraj zakresu (poza rdzeniem – kara)
  const cost = (m) => Math.abs(m - prevBass) + (core ? 2 * Math.max(0, core[0] - m, m - core[1]) : 0);
  return opts.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

/**
 * Chwyt na klawiaturę: bas (lewa ręka) i akord w pozycji zwartej (prawa ręka).
 * Zasady: prawa ręka maks. 4 dźwięki i najwyżej oktawa; gdy bas gra prymę, a akord ma 4+ dźwięki – pryma
 * wypada z prawej ręki, potem kwinta; żadnej sekundy na samym dole; prawa ręka co najmniej kwintę nad basem.
 * Przewrót dobierany tak, by ręka ruszała się jak najmniej względem poprzedniego chwytu.
 * info: { tones:[nazwy], root, bass } (z chordTones), prev: [midi] | null.
 */
export function pianoVoicing(info, prev, { octaves = 3, startOctave = 3, prevBass = null } = {}) {
  const low = 12 * (startOctave + 1), high = low + 12 * octaves;
  const { root, list } = chordRoles(info);
  const bassName = info.bass || info.root;
  const bassPc = noteToPc(bassName);
  const split = octaves >= 2;
  // klawiatura od C2 (4+ oktawy): rejestry jak u pianisty – bas E2–D#3 (płynnie C2–E3), prawa ręka wokół E4
  const full = split && startOctave <= 2 && low + 12 * octaves >= 84;
  const bass = !split ? null : full ? placeBass(bassPc, 36, 52, prevBass, [40, 51]) : placeBass(bassPc, low, low + 11, prevBass);
  let rh = list.filter((t) => !(split && t.pc === bassPc && t.pc !== root));   // bas z ukośnika nie dublowany w prawej…
  if (rh.length < 3) rh = list;                                                  // …chyba że zostałyby tylko dwa dźwięki
  if (rh.length >= 4 && split && bassPc === root) rh = rh.filter((t) => t.role !== 'root');
  while (rh.length > 4) {
    const drop = ['fifth', 'tension', 'root'].map((r) => rh.findIndex((t) => t.role === r)).find((i) => i >= 0);
    rh.splice(drop ?? rh.length - 1, 1);
  }
  const pcs = rh.map((t) => t.pc);
  const bassIsThird = list.some((t) => t.role === 'third' && t.pc === bassPc) && bassPc !== root;
  const lowV = full ? Math.max(53, bass + (bassIsThird ? 8 : 10)) : split ? Math.max(low + 5, (bass ?? low) + 7) : low;  // prawa ręka min. kwintę nad basem
  const target = full ? 64 : split ? low + 17 : low + 6;
  let best = null;
  // pełna klawiatura: prawa ręka w strefie komfortu – najniższy dźwięk G3–F4, najwyższy do E5 (bez dziury między rękami)
  const topMax = full ? 77 : high;
  for (let m = lowV; m <= high - 1; m++) {
    if (!pcs.includes(((m % 12) + 12) % 12)) continue;
    const v = pcs.map((pc) => m + ((pc - m) % 12 + 12) % 12).sort((x, y) => x - y);
    if (v[v.length - 1] > high) continue;
    if (full && v[v.length - 1] > topMax + 2) continue;
    if (full && bassIsThird && v[0] % 12 === bassPc) continue; // tercja z basu zdublowana na dole prawej ręki brzmi ciężko
    const mean = v.reduce((x, y) => x + y, 0) / v.length;
    let cost = Math.abs(mean - target) * 0.35;
    if (prev && prev.length) {
      const pm = prev.reduce((x, y) => x + y, 0) / prev.length;
      cost = Math.abs(mean - pm) + v.reduce((acc, x) => acc + Math.min(...prev.map((y) => Math.abs(x - y))), 0) * 0.5
        + Math.abs(mean - target) * 0.15;
    }
    // sekunda mała w chwycie prawej ręki to klaster (Am9: B–C) – na dole i u góry najgorzej
    for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] === 1) cost += i === 1 ? 9 : i === v.length - 1 ? 6 : 4;
    if (full) cost += Math.max(0, v[0] - 65) + Math.max(0, v[v.length - 1] - topMax) * 2;
    if (full) {
      cost += Math.max(0, Math.abs(mean - 64) - 4);                   // grawitacja rejestru: ręka nie wędruje w górę
      if (bass != null) cost += Math.max(0, v[0] - bass - 19) * 1.2 + Math.max(0, v[0] - bass - 22) * 2.5; // dziura między rękami  // odstęp bas – prawa ręka do ok. decymy/duodecymy
      if (prev && prev.length) cost += 0.5 * Math.max(0, Math.abs(v[v.length - 1] - Math.max(...prev)) - 4); // górny głos śpiewa płynnie
      if (bass != null && v[0] % 12 === bass % 12 && bassPc !== root) cost += list.some((t) => t.role === 'third' && t.pc === bassPc) ? 9 : 2; // tercja z basu oktawę wyżej brzmi ciężko
      const sev = list.find((t) => t.role === 'seventh' && t.iv === 11);
      if (bass != null && sev && v[0] % 12 === sev.pc && v[0] - bass < 15 && bassPc === root) cost += 6; // maj7 tuż nad basem trze // zdublowany bas z ukośnika nie na dole prawej ręki
      const thirdPc = list.find((t) => t.role === 'third')?.pc;
      if (v.length >= 4 && thirdPc != null && v[0] % 12 === thirdPc) cost -= 1.5; // akordy z noną: 3-5-7-9 od tercji
    }
    if (!best || cost < best.cost) best = { cost, v };
  }
  return { bass, bassName, notes: best ? best.v : [], names: info.tones, hand: 'split' };
}

/**
 * Chwyt lewej ręki (prawa wolna do improwizacji): bas + 1–3 dźwięki nad nim, wybrane z kandydatów.
 * Zasady pianistów: granice najniższych interwałów (tercja nie niżej niż ok. C3, sekunda nie niżej niż E3),
 * bas zawsze w rejestrze E2–D#3 (nie skacze o oktawę), tercja/sus obowiązkowa, pryma przy akordzie z ukośnikiem,
 * septyma w akordzie septymowym, dźwięk z nazwy (add9, 6, 4) zostaje, rozpiętość dłoni do nony/decymy.
 * Wzorce, które z tego wychodzą: 1-5-10 (G2 D3 B3), 1-7-10 (G2 F3 B3), 1-4-8 (sus4), 1-5-9 (add9).
 */
// najniższy dopuszczalny dolny dźwięk pary dla interwału (w półtonach): Low Interval Limits
const LIL = { 1: 52, 2: 51, 3: 48, 4: 46, 5: 40, 6: 47, 8: 40, 9: 40, 10: 38, 11: 40 };
export function leftHandVoicing(info, { startOctave = 3, prevBass = null, prev = null, reach = 14 } = {}) {
  const low = 12 * (startOctave + 1);
  const { root, list } = chordRoles(info);
  const bassName = info.bass || info.root;
  const bassPc = noteToPc(bassName);
  const bass = startOctave <= 2 ? placeBass(bassPc, 36, 52, prevBass, [40, 51]) : placeBass(bassPc, low, low + 11, prevBass);
  const upper = list.filter((t) => t.pc !== bassPc);
  if (bassPc !== root && !upper.some((t) => t.role === 'root')) upper.push({ pc: root, iv: 0, role: 'root' });
  const slash = bassPc !== root;
  // septyma w akordzie septymowym prawie obowiązkowa; przy ukośniku pryma ważniejsza niż sus2 (sus2 brzmi jak add9)
  const weight = { third: 8, sus: 8, root: slash ? 8 : 0.2, seventh: 6, fifthAlt: 2.2, tension: 3, fifth: 0.8, oct: 0 };
  const wOf = (t) => (t.role === 'sus' && t.iv === 2 && slash ? 5 : weight[t.role] ?? 1);
  // każdy dźwięk w każdej oktawie w zasięgu dłoni
  const opts = upper.map((t) => { const a = []; for (let m = bass + 1; m <= bass + 16; m++) if (((m % 12) + 12) % 12 === t.pc) a.push({ m, t }); return a; });
  // oktawa basu (1-5-8, 1-4-8) – wypełnia chwyt, gdy tercji nie ma (sus) albo leży wysoko
  if (bassPc === root) opts.push([{ m: bass + 12, t: { pc: -1, role: 'oct' } }]); // przy ukośniku bas (np. tercja) się nie dubluje
  let best = null;
  const pick = [];
  const score = () => {
    if (!pick.length) return;
    const v = pick.map((x) => x.m).sort((a, b) => a - b), all = [bass, ...v];
    for (let i = 1; i < all.length; i++) {
      const d = all[i] - all[i - 1];
      if (d === 0) return;
      if (d < 12 && all[i - 1] < (LIL[d] ?? 0)) return;
    }
    const span = v[v.length - 1] - bass;
    if (span > 16) return;
    const used = new Set(pick.map((x) => x.t.pc));
    let cost = upper.reduce((acc, t) => acc + (used.has(t.pc) ? 0 : wOf(t)), 0) + (used.has(-1) ? 0.1 : 0);
    cost += Math.max(0, span - reach) * 0.8 + [0, 0.9, 0.6, 2.2][v.length]; // jeden dźwięk nad basem brzmi pusto, trzy dźwięki nad basem to już pełna dłoń amatora
    for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] <= 2) cost += v[i - 1] >= 55 ? 0.4 : 2.5; // zbitka nisko mętnieje
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    cost += Math.abs(mean - 54) * 0.05;
    if (prev?.length) cost += v.reduce((acc, x) => acc + Math.min(...prev.map((y) => Math.abs(x - y))), 0) * 0.08;
    if (!best || cost < best.cost) best = { cost, v };
  };
  const walk = (i) => {
    if (i === opts.length) { score(); return; }
    walk(i + 1);
    if (pick.length >= 3) return;
    for (const o of opts[i]) { pick.push(o); walk(i + 1); pick.pop(); }
  };
  walk(0);
  return { bass, bassName, notes: best ? best.v : [], names: info.tones, hand: 'left' };
}

/** Palcowanie chwytu (od najniższego dźwięku): wg odstępów, jak w podręcznikach. */
export function pianoFingers(notes, hand = 'right') {
  const v = [...notes].sort((a, b) => a - b);
  const n = v.length;
  if (!n) return [];
  if (n === 1) return [hand === 'right' ? 1 : 5];
  if (n === 2) return hand === 'right' ? [1, v[1] - v[0] > 7 ? 5 : v[1] - v[0] > 4 ? 4 : 3] : [5, 1];
  if (n === 3) {
    const lo = v[1] - v[0], hi = v[2] - v[1];
    if (hand === 'right') return hi >= 5 ? [1, 2, 5] : hi <= 2 ? (lo >= 5 ? [1, 4, 5] : lo <= 2 ? [1, 2, 3] : [1, 3, 4]) : lo <= 2 ? [1, 2, 4] : [1, 3, 5];
    return lo >= 5 ? [5, 2, 1] : [5, 3, 1];
  }
  if (hand === 'right' && n === 4) { const top = v[3] - v[2], low = v[1] - v[0]; return top <= 2 ? [1, 2, 3, 4] : low >= 5 ? [1, 2, 4, 5] : [1, 2, 3, 5]; }
  if (hand === 'right') return [1, 2, 3, 4, 5].slice(0, n);
  return [5, 3, 2, 1].slice(0, n);
}

/** opts: { scale, tones, root, refRoot, labels, chordSettings, octaves, startOctave, highlightChordTones,
 *          voicing: {bass, bassName, notes, names} | null, nextVoicing: (jw.) | null } */
export function pianoSVG(opts) {
  const { octaves = 3, startOctave = 3 } = opts;
  const o = sets(opts);
  const vo = opts.voicing, nx = opts.nextVoicing;
  // nazwy dźwięków chwytu (np. lewa ręka bez skali) – podpis przy każdym klawiszu chwytu, nie tylko przy basie
  const allNames = [...opts.tones, ...opts.scale, ...(vo ? [vo.bassName, ...(vo.names || [])] : []), ...(nx ? [nx.bassName, ...(nx.names || [])].filter(Boolean) : []), ...(opts.shapeTones || [])];
  const shapes = opts.shapes || [];
  const shapeMidis = new Set(shapes.flatMap((sh) => sh.notes.map((n) => n.midi)));
  // kolor = ręka: lewa (bas, a w trybie „akord + improwizacja” cały akord) – bursztyn, prawa (akord) – niebieski; cyfra = palec
  const held = new Map(); // midi → { hand: 'lh' | 'rh', finger }
  if (vo) {
    const lhNotes = [...(vo.bass !== null && vo.bass !== undefined ? [vo.bass] : []), ...(vo.hand === 'left' ? vo.notes : [])].sort((a, b) => a - b);
    const lf = pianoFingers(lhNotes, 'left');
    lhNotes.forEach((m, i) => held.set(m, { hand: 'lh', finger: lf[i] }));
    if (vo.hand !== 'left') { const rf = pianoFingers(vo.notes, 'right'); [...vo.notes].sort((a, b) => a - b).forEach((m, i) => held.set(m, { hand: 'rh', finger: rf[i] })); }
  }
  // linia basu: oktawa (jaśniejszy bursztyn) i dźwięk przejściowy (puste kółko) – z poziomu 2 / 3
  const bx = opts.bassExtra || {};
  if (bx.octave != null && !held.has(bx.octave)) held.set(bx.octave, { hand: 'lh2', finger: 1 });
  const nextHand = new Map();
  if (nx) {
    if (nx.bass !== null && nx.bass !== undefined) nextHand.set(nx.bass, 'lh');
    nx.notes.forEach((m) => nextHand.set(m, nx.hand === 'left' ? 'lh' : 'rh'));
  }
  // keyH: wyższe klawisze, gdy na ekranie jest miejsce (klawiatura wypełnia wysokość zamiast zostawiać pustkę)
  const ww = 30, wh = Math.round(Math.max(opts.minKeyH || 100, Math.min(260, opts.keyH || 120))), bw = 18, bh = Math.round(wh * 0.62);
  const nWhite = octaves * 7 + 1;
  const W = nWhite * ww + 2, H = wh + 4;
  let whites = '', blacks = '', marks = '';
  const lbl = (pc) => noteLabel(nameForPc(pc, allNames) || '', opts.chordSettings, opts.labels, opts.refRoot);
  const keyPos = new Map(); // midi → [cx, cy] dla warstwy współbrzmień
  const mark = (cx, cy, pc, midi, black) => {
    keyPos.set(midi, [cx, cy]);
    if (shapeMidis.has(midi)) return '';
    if (held.has(midi)) {
      const h = held.get(midi), t = lbl(pc);
      // biały klawisz: nazwa pod czarnymi klawiszami (nie obok nich), palec pod nazwą
      let ly = cy - 17, fy = cy + 6;
      if (black) { fy = bh - 7; ly = Math.max(13, fy - 23); fy = Math.max(fy, ly + 15); } // czarny: nazwa nad palcem, w obrębie klawisza
      else if (ly - 10 < bh + 1) { ly = bh + 12; fy = Math.min(wh - 2, Math.max(fy, ly + 16)); }
      return (t ? `<text x="${cx}" y="${ly}" class="pk-held-lbl">${t}</text>` : '')
        + (h.finger ? `<text x="${cx}" y="${fy}" class="pk-finger${black ? ' bk' : ''}">${h.finger}</text>` : '');
    }
    if (midi === bx.passing) return `<circle cx="${cx}" cy="${cy}" r="8" class="pk-pass"/>`;
    if (opts.dotsFrom != null && midi < opts.dotsFrom) return '';
    if (opts.dotsTo != null && midi > opts.dotsTo) return '';
    const cls = classify(pc, o);
    if (!cls) return '';
    if (opts.onlyTones && cls.startsWith('scale')) return '';
    const label = lbl(pc);
    const out = opts.window && opts.dimOutside && (midi < opts.window[0] || midi > opts.window[1]) ? ' out' : '';
    return `<g class="fb-dot ${cls}${out}${black ? ' bk' : ''}" data-midi="${midi}"><circle cx="${cx}" cy="${cy}" r="${dotR(cls, black ? 9.5 : 11)}"/>`
      + (label ? `<text x="${cx}" y="${cy + 4}">${label}</text>` : '') + '</g>';
  };
  const keyCls = (base, midi) => base + (held.has(midi) ? ` pk-${held.get(midi).hand}` : '');
  // następny chwyt: kółko z przerywaną linią w kolorze ręki
  const nextMark = (cx, midi, y) => (nextHand.has(midi) && !held.has(midi) ? `<circle cx="${cx}" cy="${y}" r="5.5" class="pk-next ${nextHand.get(midi)}"/>` : '');
  for (let i = 0; i < nWhite; i++) {
    const oct = startOctave + Math.floor(i / 7);
    const pc = WHITE[i % 7];
    const midi = 12 * (oct + 1) + pc;
    const x0 = 1 + i * ww;
    whites += `<rect x="${x0}" y="1" width="${ww}" height="${wh}" rx="3" class="${keyCls('pk-white', midi)}" data-midi="${midi}"/>`;
    const mk = mark(x0 + ww / 2, wh - 16, pc, midi, false);
    marks += mk + nextMark(x0 + ww / 2, midi, bh + 10);
    if (pc === 0 && !mk && !held.has(midi)) marks += `<text x="${x0 + ww / 2}" y="${wh - 3}" class="pk-c">C${oct}</text>`;
  }
  for (let o = 0; o < octaves; o++) {
    for (const [pcStr, wi] of Object.entries(BLACK_AFTER)) {
      const pc = Number(pcStr);
      const x0 = 1 + (o * 7 + wi + 1) * ww - bw / 2;
      const midi = 12 * (startOctave + o + 1) + pc;
      blacks += `<rect x="${x0}" y="1" width="${bw}" height="${bh}" rx="2" class="${keyCls('pk-black', midi)}" data-midi="${midi}"/>`;
      marks += mark(x0 + bw / 2, bh - 17, pc, midi, true) // kropka w całości na czarnym klawiszu (także z obwódką „ląduj”) + nextMark(x0 + bw / 2, midi, 9);
    }
  }
  let winRange = null;
  if (opts.window) {
    // rejestr sekcji: od pierwszego do ostatniego białego klawisza w zakresie
    const wIdx = [];
    for (let i = 0; i < nWhite; i++) {
      const m = 12 * (startOctave + Math.floor(i / 7) + 1) + WHITE[i % 7];
      if (m >= opts.window[0] && m <= opts.window[1]) wIdx.push(i);
    }
    if (wIdx.length) {
      const x0 = 1 + wIdx[0] * ww, x1 = 1 + (wIdx.at(-1) + 1) * ww;
      // zakres prawej ręki: klamra nad klawiaturą (jak zasięg ręki w nutach), klawiatura bez nakładki
      marks += `<path d="M${x0 + 0.6} -1.5 V-7 H${x1 - 0.6} V-1.5" class="pk-brace"/>`
        + (opts.windowText ? `<text x="${(x0 + x1) / 2}" y="-11" class="pk-brace-lbl">${esc(opts.windowText)}</text>` : '');
      winRange = [x0, x1];
    }
  }
  if (opts.lhWindow) {
    // scena: zasięg lewej ręki w sekcji – druga klamra „lewa ręka” (nie zachodzi na klamrę prawej ręki)
    const wIdx = [];
    for (let i = 0; i < nWhite; i++) {
      const m = 12 * (startOctave + Math.floor(i / 7) + 1) + WHITE[i % 7];
      if (m >= opts.lhWindow[0] && m <= opts.lhWindow[1]) wIdx.push(i);
    }
    let x0 = wIdx.length ? 1 + wIdx[0] * ww : 0, x1 = wIdx.length ? 1 + (wIdx.at(-1) + 1) * ww : 0;
    if (winRange && x1 > winRange[0] - 4) x1 = winRange[0] - 4;
    if (x1 - x0 >= ww * 2) {
      marks += `<path d="M${x0 + 0.6} -1.5 V-7 H${x1 - 0.6} V-1.5" class="pk-brace lh"/>`
        + (opts.lhWindowText ? `<text x="${(x0 + x1) / 2}" y="-11" class="pk-brace-lbl lh">${esc(opts.lhWindowText)}</text>` : '');
      winRange = winRange || [x0, x1];
    }
  }
  if (opts.nextWindow) {
    const wIdx = [];
    for (let i = 0; i < nWhite; i++) {
      const m = 12 * (startOctave + Math.floor(i / 7) + 1) + WHITE[i % 7];
      if (m >= opts.nextWindow[0] && m <= opts.nextWindow[1]) wIdx.push(i);
    }
    if (wIdx.length) {
      const x0 = 1 + wIdx[0] * ww, x1 = 1 + (wIdx.at(-1) + 1) * ww;
      const lift = winRange && x0 < winRange[1] && x1 > winRange[0] ? 4 : 0;
      marks += `<path d="M${x0 + 0.6} ${-1.5 - lift} V${-6 - lift} H${x1 - 0.6} V${-1.5 - lift}" class="pk-brace next"/>`;
      winRange = winRange || [x0, x0];
    }
  }
  if (opts.zones) {
    // strefy rąk (lewa / prawa) – tło pod klawiszami i podpis u góry
    let zl = '';
    for (const z of opts.zones) {
      const idx = [];
      for (let i = 0; i < nWhite; i++) {
        const m = 12 * (startOctave + Math.floor(i / 7) + 1) + WHITE[i % 7];
        if (m >= z.from && m <= z.to) idx.push(i);
      }
      if (!idx.length) continue;
      const x0 = 1 + idx[0] * ww, x1 = 1 + (idx.at(-1) + 1) * ww;
      zl += `<rect x="${x0 + 1}" y="${wh - 4}" width="${x1 - x0 - 2}" height="6" rx="3" class="pk-zone ${z.cls || ''}"/>`
        + `<text x="${(x0 + x1) / 2}" y="${H + 12}" class="pk-zlabel ${z.cls || ''}">${esc(z.label || '')}</text>`;
    }
    marks += zl;
  }
  if (shapes.length) {
    const orn = (opts.ornaments || []).filter((o) => keyPos.has(o.midi) && !shapeMidis.has(o.midi));
    marks += shapeLayer(shapes.filter((sh) => sh.notes.every((n) => keyPos.has(n.midi))), orn, (n) => keyPos.get(n.midi), 9.5, allNames, opts);
  }
  const Hv = H + (opts.zones ? 18 : 0);
  // crop: [od, do] MIDI – pokaż tylko ten wycinek klawiatury (od białego klawisza do białego)
  let vx = 0, vw = W;
  if (opts.crop) { const r = cropRange(opts.crop, startOctave, nWhite); if (r) { vx = r[0] * ww + 0.5; vw = (r[1] - r[0] + 1) * ww + 1; } } // od krawędzi do krawędzi klawisza – bez skrawka sąsiedniego
  // nad klawiaturą miejsce na klamrę zakresu; białe klawisze poza zakresem lekko przygaszone
  const top = winRange ? (opts.windowText ? 20 : 12) : 0;
  if (opts.window && winRange && opts.dimOutside !== false) whites = whites.replace(/<rect x="([\d.]+)" y="1" width="30" height="(\d+)" rx="3" class="pk-white"/g, (m, x) => (+x < winRange[0] - 0.5 || +x >= winRange[1] - 0.5 ? m.replace('class="pk-white"', 'class="pk-white pk-out"') : m));
  return `<svg class="piano${shapes.length ? ' has-shapes' : ''}${opts.cls ? ` ${opts.cls}` : ''}" viewBox="${vx} ${-top} ${vw} ${Hv + top}" role="img" aria-label="${esc(opts.aria || 'Klawiatura')}">${whites}${blacks}${marks}</svg>`;
}

/** Zakres białych klawiszy (indeksy) dla wycinka klawiatury: od C albo F do E albo H. */
export function cropRange(crop, startOctave = 2, nWhite = 21) {
  const idx = [];
  for (let i = 0; i < nWhite; i++) { const m = 12 * (startOctave + Math.floor(i / 7) + 1) + WHITE[i % 7]; if (m >= crop[0] && m <= crop[1]) idx.push(i); }
  if (!idx.length) return null;
  let a = idx[0], z = idx.at(-1);
  while (a > 0 && ![0, 3].includes(a % 7)) a--;
  while (z < nWhite - 1 && ![2, 6].includes(z % 7)) z++;
  return [a, z];
}
