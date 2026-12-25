// parts.js — partie 2. i 3. gitary: propozycje linii melodycznych dla sekcji utworu.
// Wszystko liczone w dźwiękach brzmiących (MIDI); progi bezwzględne (od siodełka), tab pokazuje je względem capo.
//
// Partia: { role, variant, seed, name, notes: [{ t, d, m, s, f, swell? }] }
//   t, d – początek i długość w uderzeniach od początku przebiegu sekcji; m – MIDI; s – struna (0 = najgrubsza); f – próg.
// Kontekst sekcji (sectionCtx):
//   { chords: [brzmiące akordy], bars: [[indeksy akordów w takcie]], beats, compound, key (brzmiąca), window: [p0, p1],
//     open: [MIDI pustych strun], capo, frets, bpm }

import { chordTones, scaleNotes, noteToPc, keyPrefersFlats, parseChord } from '../src/lib/chordTools.js';

export const ROLES = [
  { value: 'riff', label: 'Riff / melodia', short: 'Riff', hint: 'Krótki motyw sekcji – pytanie i odpowiedź, powtórka, rozwinięcie.' },
  { value: 'delay', label: 'Linia pod delay', short: 'Delay', hint: 'Równe ósemki z dźwiękiem pedałowym – delay ósemka z kropką dopowie resztę.' },
  { value: 'swell', label: 'Swelle i pady', short: 'Swelle', hint: 'Długie dwudźwięki wysoko na gryfie, wprowadzane gałką głośności.' },
  { value: 'harm', label: 'Harmonia', short: 'Harmonia', hint: 'Druga linia w tercjach albo sekstach – do 1. gitary (góra jej akordów) albo do drugiej gitary prowadzącej.' },
];
export const GUITARS = [['g2', 'Gitara 2'], ['g3', 'Gitara 3']];

const VARIANTS = {
  riff: [
    ['Pytanie i odpowiedź', 'Dwa takty pytają, dwa odpowiadają – koniec na podstawie akordu.'],
    ['Motyw i sekwencja', 'Ten sam rytm i kształt przesunięty po akordach – łatwo zapamiętać.'],
    ['Oszczędnie', 'Mało dźwięków, dużo powietrza – zostawia miejsce wokalowi.'],
  ],
  delay: [
    ['Ósemki z pedałem', 'Górny głos idzie po akordach, co drugi dźwięk stoi w miejscu.'],
    ['Arpeggio w dół', 'Trzy dźwięki akordu z góry na dół – kaskada z delayem.'],
    ['Arpeggio w górę', 'Od dołu do góry – narasta, dobre przed refrenem.'],
  ],
  swell: [
    ['Tercja + kwinta', 'Pełne, ciepłe brzmienie akordu.'],
    ['Kwinta + nona', 'Otwarte, „ambientowe” – bez tercji, z noną.'],
    ['Podstawa + nona', 'Sus2 – lekko napięte, „szkliste” brzmienie.'],
  ],
  harm: [
    ['Tercje wyżej', 'Klasyczna druga linia – tercję nad melodią, w tonacji.'],
    ['Seksty niżej', 'Szerzej i ciemniej – sekstę pod melodią.'],
    ['Oktawa wyżej', 'Ta sama melodia oktawę wyżej – mocniej, bez zmiany harmonii.'],
  ],
};

/* ───── narzędzia ───── */

/** Delay „ósemka z kropką” w uderzeniach: w 4/4 uderzenie = ćwierćnuta (0,75), w 6/8 uderzenie = ósemka (1,5). */
export const delayBeats = (compound) => (compound ? 1.5 : 0.75);
export const delayMs = (bpm, compound) => (bpm ? Math.round((60000 / bpm) * delayBeats(compound)) : null);

/** Dźwięk pedałowy sekcji: należy do największej liczby akordów; przy remisie kwinta tonacji, potem tonika. Wspólny dla partii i sceny. */
export function pedalPc(chords, key) {
  const sets = chords.map((ch) => { try { return chordTones(ch).tones.map(noteToPc); } catch { return []; } }).filter((x) => x.length);
  if (!sets.length) return null;
  const cnt = new Map();
  sets.forEach((t) => new Set(t).forEach((pc) => cnt.set(pc, (cnt.get(pc) || 0) + 1)));
  const tonic = noteToPc(key.replace(/m$/, ''));
  const pref = (pc) => (pc === (tonic + 7) % 12 ? 0 : pc === tonic ? 1 : 2);
  const [pc, n] = [...cnt].sort((a, b) => b[1] - a[1] || pref(a[0]) - pref(b[0]))[0];
  return { pc, all: n === sets.length };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];
const minorKey = (k) => /m$/.test(k);
const tonicOf = (k) => k.replace(/m$/, '');

/** Akordy sekcji na osi czasu: [{ t, d, chord, bar }]. Takt dzielony jak w prowadzeniu (reszta do pierwszego akordu). */
export function sectionSpans(ctx) {
  const out = [];
  ctx.bars.forEach((bar, b) => {
    const base = Math.floor(ctx.beats / bar.length);
    let t = b * ctx.beats;
    bar.forEach((ci, j) => {
      const d = Math.max(1, base + (j === 0 ? ctx.beats - base * bar.length : 0));
      out.push({ t, d, chord: ctx.chords[ci], ci, bar: b });
      t += d;
    });
  });
  return out;
}
export const sectionLength = (ctx) => ctx.bars.length * ctx.beats;

export function chordInfo(name, key) {
  try {
    const t = chordTones(name, keyPrefersFlats(key));
    const root = noteToPc(parseChord(name).root);
    const pcs = t.tones.map(noteToPc);
    const third = pcs.find((p) => [3, 4].includes((p - root + 12) % 12));
    const fifth = pcs.find((p) => [6, 7, 8].includes((p - root + 12) % 12));
    return { pcs: new Set(pcs), root, third: third ?? root, fifth: fifth ?? (root + 7) % 12, ninth: (root + 2) % 12 };
  } catch { return null; }
}

export function scalePcs(key) {
  return new Set(scaleNotes(tonicOf(key), minorKey(key) ? 'naturalMinor' : 'major').map(noteToPc));
}
/** Dźwięki skali w zakresie MIDI, rosnąco. */
function scaleRange(key, lo, hi) {
  const pcs = scalePcs(key);
  const out = [];
  for (let m = lo; m <= hi; m++) if (pcs.has(((m % 12) + 12) % 12)) out.push(m);
  return out;
}
/** Zakres MIDI wygodny w pozycji: od struny `fromString` na pierwszym progu okna do najcieńszej na ostatnim. */
function windowRange(ctx, fromString, [w0, w1]) {
  const lo = ctx.open[Math.min(fromString, ctx.open.length - 1)] + Math.max(ctx.capo || 0, w0);
  const hi = ctx.open[ctx.open.length - 1] + Math.min(ctx.frets, w1 + 1);
  return [lo, Math.max(lo + 7, hi)];
}
const strongAt = (ctx, t) => {
  const inBar = t % ctx.beats;
  return ctx.compound ? inBar % 3 === 0 : inBar === 0 || (ctx.beats === 4 && inBar === 2);
};
const spanAt = (spans, t) => spans.find((s) => t >= s.t - 1e-6 && t < s.t + s.d - 1e-6) || spans[spans.length - 1];
/** Indeks w puli najbliższy dźwiękowi z podanych klas (od indeksu i, szukaj ±range). */
function nearestIdx(pool, i, pcs, range = 4) {
  for (let k = 0; k <= range; k++) {
    for (const j of k ? [i + k, i - k] : [i]) if (j >= 0 && j < pool.length && pcs.has(pool[j] % 12)) return j;
  }
  return Math.max(0, Math.min(pool.length - 1, i));
}

/* ───── rytmy (jeden takt) ───── */

function rhythmLib(beats, compound) {
  if (compound) {
    const n = beats;
    return {
      main: [[[0, 2], [2, 1], [3, 1], [4, 2]], [[0, 1], [1, 1], [2, 1], [3, 3]], [[0, 3], [3, 1], [4, 1], [5, 1]], [[1, 1], [2, 1], [3, 2], [5, 1]]].map((r) => r.filter(([t]) => t < n)),
      sparse: [[[0, 3], [3, 3]], [[0, 2], [3, 3]]].map((r) => r.filter(([t]) => t < n)),
      end: [[[0, 1], [1, 1], [2, n - 2]], [[0, 3], [3, n - 3]], [[0, n]]].map((r) => r.filter(([t, d]) => t < n && d > 0)),
    };
  }
  if (beats === 3) {
    return {
      main: [[[0, 1], [1, 0.5], [1.5, 1.5]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 1]], [[0.5, 0.5], [1, 1], [2, 1]], [[0, 1.5], [1.5, 0.5], [2, 1]]],
      sparse: [[[0, 2], [2, 1]], [[0, 3]]],
      end: [[[0, 1], [1, 2]], [[0, 0.5], [0.5, 0.5], [1, 2]], [[0, 3]]],
    };
  }
  if (beats === 4) {
    return {
      main: [
        [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5]],
        [[0, 0.5], [0.5, 0.5], [1, 1], [2.5, 0.5], [3, 1]],
        [[0.5, 0.5], [1, 0.5], [1.5, 1], [2.5, 0.5], [3, 1]],
        [[0, 1.5], [1.5, 0.5], [2, 0.5], [2.5, 1.5]],
        [[0, 0.5], [0.5, 1], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 1]],
      ],
      sparse: [[[0, 2], [2, 1], [3, 1]], [[0, 1.5], [1.5, 2.5]], [[0.5, 1.5], [2, 2]], [[0, 3], [3, 1]]],
      end: [[[0, 1], [1, 0.5], [1.5, 2.5]], [[0, 0.5], [0.5, 0.5], [1, 3]], [[0, 2], [2, 2]], [[0.5, 0.5], [1, 0.5], [1.5, 2.5]]],
    };
  }
  const q = Array.from({ length: beats }, (_, i) => [i, 1]);
  return { main: [q], sparse: [[[0, beats]]], end: [[...q.slice(0, -2), [beats - 2, 2]].filter(([t]) => t >= 0)] };
}

/* ───── generatory ───── */

function genRiff(ctx, rnd, variant) {
  const spans = sectionSpans(ctx);
  const lib = rhythmLib(ctx.beats, ctx.compound);
  const [lo, hi] = windowRange(ctx, ctx.open.length - 3, ctx.window);   // od struny G – niżej gra bas i 1. gitara
  const pool = scaleRange(ctx.key, lo, hi);
  const nb = ctx.bars.length;
  const rA = pick(rnd, variant === 2 ? lib.sparse : lib.main);
  const rB = pick(rnd, variant === 2 ? lib.sparse : lib.main);
  const rEnd = pick(rnd, lib.end);
  const notes = [];
  let idx = Math.floor(pool.length * (0.35 + rnd() * 0.3));
  let dir = rnd() < 0.5 ? 1 : -1;
  let motif = null; let motifStart = 0;
  for (let b = 0; b < nb; b++) {
    const u = b % 4;
    const last = b === nb - 1 || u === 3;
    const r = last ? rEnd : u === 1 ? (variant === 1 ? rA : rB) : rA;
    const repeat = (variant === 1 && u > 0 && !last) || (u === 2 && variant !== 2);
    if (u === 0) motif = [];
    r.forEach(([t0, d], k) => {
      const t = b * ctx.beats + t0;
      const sp = spanAt(spans, t);
      const ci = chordInfo(sp.chord, ctx.key);
      const strong = strongAt(ctx, t) || Math.abs(sp.t - t) < 1e-6;
      if (repeat && motif && motif.length > k && k > 0) {
        idx += motif[k]; // ten sam kształt co w motywie (sekwencja po akordach)
      } else if (k === 0 && repeat && b % 4 !== 0) {
        idx = nearestIdx(pool, motifStart + (variant === 1 ? (b % 4) * (dir > 0 ? 1 : -1) : 0), ci ? ci.pcs : new Set(), 3);
      } else if (k > 0 || b > 0) {
        if (rnd() < 0.3) dir = -dir;
        idx += dir * (rnd() < 0.72 ? 1 : 2);
      }
      if (idx < 1) { idx = 1; dir = 1; }
      if (idx > pool.length - 2) { idx = pool.length - 2; dir = -1; }
      const endNote = last && k === r.length - 1;
      if (ci && endNote) {
        const target = b === nb - 1 ? new Set([ci.root]) : new Set([ci.third, ci.fifth]);
        idx = nearestIdx(pool, idx, target, 5);
      } else if (ci && strong) idx = nearestIdx(pool, idx, ci.pcs, 3);
      if (u === 0 && k === 0) motifStart = idx;
      if (u === 0 && motif) motif.push(k ? idx - (notes.length ? pool.indexOf(notes[notes.length - 1].m) : idx) : 0);
      const dur = endNote ? (b + 1) * ctx.beats - t : d;
      // długi dźwięk (oszczędny wariant) – zawsze dźwięk akordu, żeby nie wisiał obcy
      if (ci && dur >= 1.5 && !ci.pcs.has(pool[idx] % 12)) idx = nearestIdx(pool, idx, ci.pcs, 3);
      notes.push({ t, d: dur, m: fitChord(pool[idx], ci, ctx.key) });
    });
  }
  return notes;
}

/** Akord spoza skali (np. E7 w a-moll – gis): dźwięk skali o pół tonu od jego dźwięku przechodzi na dźwięk akordu. */
function fitChord(m, ci, key) {
  if (!ci) return m;
  const sp = scalePcs(key);
  for (const pc of ci.pcs) {
    if (sp.has(pc)) continue;
    const x = ((m % 12) + 12) % 12;
    if (x === (pc + 11) % 12) return m + 1;
    if (x === (pc + 1) % 12) return m - 1;
  }
  return m;
}

/** Linia 1. gitary (rytmicznej): górny dźwięk jej akordów – po jednym na akord, płynnie prowadzony. Źródło dla harmonii. */
export function g1Line(ctx) {
  const spans = sectionSpans(ctx);
  const [lo, hi] = windowRange(ctx, ctx.open.length - 3, ctx.window);
  let top = Math.round((lo + hi) / 2) + 2;
  const notes = [];
  for (const sp of spans) {
    const ci = chordInfo(sp.chord, ctx.key); if (!ci) continue;
    // górny głos prowadzony płynnie; tercja akordu (jego „kolor”) chętniej niż stanie w miejscu – linia się rusza
    let best = top, bc = 1e9;
    for (let m = top - 5; m <= top + 5; m++) {
      const pc = ((m % 12) + 12) % 12;
      if (!ci.pcs.has(pc) || m < lo || m > hi) continue;
      const c = Math.abs(m - top) + (pc === ci.third ? 0 : 2) + (m === top && notes.length ? 1.5 : 0);
      if (c < bc) { bc = c; best = m; }
    }
    top = best;
    notes.push({ t: sp.t, d: sp.d, m: top });
  }
  return { role: 'g1', notes: assignFrets(notes, ctx) };
}

function genDelay(ctx, rnd, variant) {
  const spans = sectionSpans(ctx);
  const g = ctx.compound ? 1 : 0.5;
  const [lo, hi] = windowRange(ctx, ctx.open.length - 3, [ctx.window[0], ctx.window[1] + 2]);
  // dźwięk pedałowy: ten, który należy do największej liczby akordów sekcji
  const best = pedalPc(spans.map((sp) => sp.chord), ctx.key)?.pc ?? noteToPc(tonicOf(ctx.key));
  const notes = [];
  let top = hi - 3 - Math.floor(rnd() * 3);
  const below = (m, pcs, gap = 1) => { let x = m - gap; while (x > lo - 5 && !pcs.has(x % 12)) x--; return x; };
  for (const sp of spans) {
    const ci = chordInfo(sp.chord, ctx.key); if (!ci) continue;
    // górny głos – dźwięk akordu najbliżej poprzedniego (płynne prowadzenie)
    let t0 = top; let bestD = 99;
    for (let m = top - 4; m <= top + 4; m++) if (ci.pcs.has(m % 12) && m <= hi && Math.abs(m - top) < bestD) { bestD = Math.abs(m - top); t0 = m; }
    top = t0;
    const mid = below(top, ci.pcs);
    const low = below(mid, ci.pcs);
    // pedał spoza akordu (C nad G) rozmywa się z delayem – wtedy najbliższy mu dźwięk akordu
    const pedPc = ci.pcs.has(best) ? best : [...ci.pcs].sort((a, b) => Math.min((a - best + 12) % 12, (best - a + 12) % 12) - Math.min((b - best + 12) % 12, (best - b + 12) % 12))[0];
    let ped = top - 1; while (ped > lo - 5 && ped % 12 !== pedPc) ped--;
    // pedał równy górnemu albo środkowemu głosowi daje stojące „G-G-G” – wtedy niższy dźwięk akordu
    if (ped === top || ped === mid || ped < lo - 5) ped = low;
    const pattern = variant === 0 ? [top, ped, mid, ped] : variant === 1 ? [top, mid, low, mid] : [low, mid, top, mid];
    const n = Math.round(sp.d / g);
    for (let i = 0; i < n; i++) notes.push({ t: sp.t + i * g, d: g, m: pattern[i % pattern.length] });
  }
  return notes;
}

function genSwell(ctx, rnd, variant) {
  const spans = sectionSpans(ctx);
  const lo = ctx.open[ctx.open.length - 3] + Math.max(ctx.capo || 0, 5), hi = ctx.open[ctx.open.length - 1] + Math.min(ctx.frets, 15);
  const notes = [];
  let prev = null;
  for (const sp of spans) {
    const ci = chordInfo(sp.chord, ctx.key); if (!ci) continue;
    // nona spoza tonacji (np. na iii albo v) brzmi obco – wtedy zamiast niej podstawa / tercja
    const ninth = scalePcs(ctx.key).has(ci.ninth) ? ci.ninth : null;
    const [pa, pb] = variant === 0 ? [ci.third, ci.fifth] : variant === 1 ? [ci.fifth, ninth ?? ci.root] : [ci.root, ninth ?? ci.third];
    let bestPair = null; let cost = 1e9;
    for (let a = lo; a <= hi; a++) {
      if (a % 12 !== pa && a % 12 !== pb) continue;
      const other = a % 12 === pa ? pb : pa;
      for (let b = a + 2; b <= Math.min(hi, a + 10); b++) {
        if (b % 12 !== other) continue;
        const c = prev ? Math.abs(a - prev[0]) + Math.abs(b - prev[1]) : Math.abs((a + b) / 2 - (lo + hi) / 2) + rnd() * 2;
        if (c < cost) { cost = c; bestPair = [a, b]; }
      }
    }
    if (!bestPair) continue;
    const same = prev && prev[0] === bestPair[0] && prev[1] === bestPair[1] && notes.length;
    if (same) { notes[notes.length - 1].d += sp.d; notes[notes.length - 2].d += sp.d; }
    else bestPair.forEach((m) => notes.push({ t: sp.t, d: sp.d, m, swell: true }));
    prev = bestPair;
  }
  return notes;
}

function genHarm(ctx, source, variant, rnd = Math.random) {
  if (!source?.notes?.length) return [];
  const spans = sectionSpans(ctx);
  const full = scaleRange(ctx.key, 30, 100);
  const top = ctx.open[ctx.open.length - 1] + Math.min(ctx.frets, 15);
  const bottom = ctx.open[0] + (ctx.capo || 0);
  // „Nowe propozycje”: co dwa takty los wybiera, czy długie dźwięki idą w tercji, czy w sekście (ta sama strona melodii)
  const alt = Array.from({ length: Math.ceil(spans.length / 2) + 8 }, () => rnd() < 0.35);
  const CONS = new Set([3, 4, 8, 9]);   // tercje i seksty – na mocnej części taktu tylko one
  return source.notes.map((n) => {
    let m;
    if (variant === 2) {
      m = n.m + 12;
      if (m > top) m = n.m - 12 >= bottom ? n.m - 12 : n.m;   // za wysoko na gryf – oktawa niżej (albo unisono)
    } else {
      let i = full.indexOf(n.m);
      if (i < 0) i = full.findIndex((x) => x > n.m) - 1;
      const bar = Math.floor(n.t / ctx.beats);
      const up = variant === 0;
      const useSixth = n.d >= 1.5 && alt[Math.floor(bar / 2)];
      const step = up ? (useSixth ? 5 : 2) : (useSixth ? -2 : -5);   // tercja / seksta nad albo pod melodią
      m = full[Math.max(0, Math.min(full.length - 1, i + step))];
      const ci = chordInfo(spanAt(spans, n.t).chord, ctx.key);
      if (ci && strongAt(ctx, n.t) && !ci.pcs.has(m % 12)) {
        // szukaj dźwięku akordu w tercji / sekście od melodii, po tej samej stronie
        const cands = [];
        for (let x = n.m - 10; x <= n.m + 10; x++) {
          const iv = Math.abs(x - n.m);
          if ((up ? x > n.m : x < n.m) && CONS.has(iv) && ci.pcs.has(((x % 12) + 12) % 12)) cands.push(x);
        }
        if (cands.length) m = cands.sort((a, b) => Math.abs(a - m) - Math.abs(b - m))[0];
      }
      m = fitChord(m, ci, ctx.key);
    }
    return { t: n.t, d: n.d, m, ...(n.swell ? { swell: true } : {}) };
  });
}

/** Struny i progi: blisko okna pozycji i poprzedniego dźwięku; dźwięki naraz – na różnych strunach. */
export function assignFrets(notes, ctx, win = ctx.window) {
  let prevF = (win[0] + win[1]) / 2, prevS = null;
  const sorted = [...notes].sort((a, b) => a.t - b.t || a.m - b.m);
  const used = new Map(); // t → zajęte struny
  for (const n of sorted) {
    let best = null; let bestC = 1e9;
    const taken = used.get(n.t) || new Set();
    ctx.open.forEach((o, s) => {
      const f = n.m - o;
      if (f < (ctx.capo || 0) || f > ctx.frets || taken.has(s)) return;
      let c = Math.abs(f - prevF) + (f < win[0] - 1 || f > win[1] + 1 ? 4 : 0) + (prevS !== null ? 0.6 * Math.abs(s - prevS) : 0);
      if (f === (ctx.capo || 0) && n.d >= 1) c += 0.5; // pusta struna (od capo) – lepiej przyciśnięta w delayu
      if (c < bestC) { bestC = c; best = { s, f }; }
    });
    if (!best) {
      // poza gryfem: oktawa w dół / w górę, aż da się zagrać
      const s = ctx.open.length - 1;
      let m = n.m;
      while (m - ctx.open[s] > ctx.frets) m -= 12;
      while (m - ctx.open[0] < (ctx.capo || 0)) m += 12;
      n.m = m;
      best = { s: m - ctx.open[s] >= (ctx.capo || 0) ? s : 0, f: 0 };
      best.f = m - ctx.open[best.s];
    }
    n.s = best.s; n.f = best.f; prevF = best.f; prevS = best.s;
    taken.add(best.s); used.set(n.t, taken);
  }
  return sorted;
}

/** Jedna propozycja. source – partia 2. gitary (dla harmonii). */
export function makePart(ctx, role, variant, seed, source = null) {
  const rnd = rng(seed * 7919 + variant * 104729 + 17);
  const notes = role === 'riff' ? genRiff(ctx, rnd, variant)
    : role === 'delay' ? genDelay(ctx, rnd, variant)
      : role === 'swell' ? genSwell(ctx, rnd, variant)
        : genHarm(ctx, source, variant, rnd);
  const win = role === 'swell' ? [Math.max(ctx.capo || 0, 5), 15] : ctx.window;
  const [name, desc] = VARIANTS[role][variant];
  return { role, variant, seed, name, desc, notes: assignFrets(notes, ctx, win) };
}

/** Trzy propozycje dla roli (dla harmonii – trzy sposoby na tę samą linię). */
export function proposals(ctx, role, seed, source = null) {
  return [0, 1, 2].map((v) => makePart(ctx, role, v, seed + v, source));
}

/* ───── edycja ───── */

/** Dźwięk o krok skali w górę / w dół (dir ±1), na tej samej strunie gdy się da. */
export function stepNote(n, dir, ctx) {
  const full = scaleRange(ctx.key, 30, 100);
  let i = full.indexOf(n.m);
  if (i < 0) i = full.findIndex((x) => x > n.m) - (dir > 0 ? 1 : 0);
  const m = full[Math.max(0, Math.min(full.length - 1, i + dir))];
  const f = m - ctx.open[n.s];
  if (f >= (ctx.capo || 0) && f <= ctx.frets) return { ...n, m, f };
  const [x] = assignFrets([{ ...n, m }], ctx, [n.f - 3, n.f + 3]);
  return x;
}
/** Najbliższy dźwięk akordu w tym miejscu. */
export function snapToChord(n, ctx) {
  const ci = chordInfo(spanAt(sectionSpans(ctx), n.t).chord, ctx.key); if (!ci) return n;
  for (const dd of [0, -1, 1, -2, 2, -3, 3]) {
    const m = n.m + dd;
    if (ci.pcs.has(((m % 12) + 12) % 12)) {
      const f = m - ctx.open[n.s];
      if (f >= (ctx.capo || 0) && f <= ctx.frets) return { ...n, m, f };
      return assignFrets([{ ...n, m }], ctx, [n.f - 3, n.f + 3])[0];
    }
  }
  return n;
}

/** Wskazówki do partii: na czym ląduje, ustawienie delaya, technika. */
export function partTips(part, ctx) {
  const tips = [];
  const spans = sectionSpans(ctx);
  if (part.role === 'delay' && ctx.bpm) {
    tips.push(`Delay: ósemka z kropką ≈ ${delayMs(ctx.bpm, ctx.compound)} ms, 2–3 powtórzenia, mix ok. 30%`);
  }
  if (part.role === 'swell') tips.push('Uderz z gałką głośności na zero i otwieraj ją po uderzeniu (albo pedał głośności). Dużo pogłosu.');
  if (part.role === 'riff' || part.role === 'harm') {
    const last = part.notes[part.notes.length - 1];
    if (last) {
      const ci = chordInfo(spanAt(spans, last.t).chord, ctx.key);
      if (ci) {
        const what = last.m % 12 === ci.root ? 'podstawie' : last.m % 12 === ci.third ? 'tercji' : last.m % 12 === ci.fifth ? 'kwincie' : 'dźwięku spoza akordu';
        tips.push(`Kończy na ${what} akordu ${spanAt(spans, last.t).chord}`);
      }
    }
    const frets = part.notes.map((n) => n.f);
    if (frets.length) tips.push(`Pozycja: progi ${Math.min(...frets) - (ctx.capo || 0)}–${Math.max(...frets) - (ctx.capo || 0)}${ctx.capo ? ' (od capo)' : ''}`);
  }
  return tips;
}

/* ───── tabulatura ───── */

/**
 * Tab tekstowy (dla zespołu): siatka ósemek (w 6/8 – uderzeń), po `perLine` taktów w wierszu.
 * names – nazwy strun od najgrubszej.
 */
export function partToText(part, ctx, names, { perLine = 4 } = {}) {
  const g = ctx.compound ? 1 : 0.5;
  const cols = Math.round(ctx.beats / g);
  const nb = ctx.bars.length;
  const lines = [];
  const strings = ctx.open.length;
  for (let b0 = 0; b0 < nb; b0 += perLine) {
    const rows = Array.from({ length: strings }, () => '');
    for (let b = b0; b < Math.min(nb, b0 + perLine); b++) {
      const cells = Array.from({ length: strings }, () => Array(cols).fill('---'));
      for (const n of part.notes) {
        const k = Math.round((n.t - b * ctx.beats) / g);
        if (k < 0 || k >= cols) continue;
        const txt = String(n.f - (ctx.capo || 0)) + (n.swell ? '~' : '');
        cells[n.s][k] = (txt + '---').slice(0, 3);
      }
      for (let s = 0; s < strings; s++) rows[s] += '|' + cells[s].join('');
    }
    for (let s = strings - 1; s >= 0; s--) lines.push(`${(names[s] || '').padEnd(2)}${rows[s]}|`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Tab jako SVG: struny poziomo (najcieńsza u góry), numery progów w miejscu w czasie, kreski taktów, akordy nad taktem. */
export function tabSVG(part, ctx, { sel = -1, now = -1, width = 800, chordNames = null, scale = 0.75, noteLabels = null, cls = '', timeOf = null, gap = 18, used = false } = {}) {
  const strings = ctx.open.length;
  // used: tylko struny od najniższej do najwyższej użytej (co najmniej trzy) – bez pustych pasów pod riffem
  let sLo = 0, sHi = strings - 1;
  const us = (part?.notes || []).map((n) => n.s);
  if (used && us.length) {
    sLo = Math.min(...us); sHi = Math.max(...us);
    while (sHi - sLo < Math.min(2, strings - 1)) { if (sHi < strings - 1) sHi++; else sLo--; }
  }
  const len = sectionLength(ctx) || ctx.beats;
  const left = 32, right = 10; // z lewej nazwy strun (≥ 14 px, z odstępem od kratek)
  const bx = Math.min(18, gap + 3), hb = bx / 2, top = (chordNames ? 18 : 0) + hb + 5; // kratka nie dotyka górnej krawędzi // kratka z numerem progu – mniejsza przy gęstych strunach
  // Gęste rytmy (szesnastki) dostają więcej miejsca – kratki z numerami progów nie mogą na siebie nachodzić.
  const ts = [...new Set([...(part?.notes || []), ...(timeOf?.notes || [])].map((n) => n.t))].sort((p, q) => p - q);
  let minDt = Infinity;
  for (let i = 1; i < ts.length; i++) minDt = Math.min(minDt, ts[i] - ts[i - 1]);
  const need = Number.isFinite(minDt) ? Math.ceil(left + right + (len * 28) / minDt) : 0;
  const W = Math.max(320, width, need), H = top + gap * (sHi - sLo) + (noteLabels ? 22 : hb + 3);
  const wide = need > width;
  const x = (t) => left + (t / len) * (W - left - right);
  const y = (s) => top + gap * (sHi - s);
  let g = '';
  for (let s = sLo; s <= sHi; s++) g += `<line x1="${left}" x2="${W - right}" y1="${y(s)}" y2="${y(s)}" class="tb-str"/>`;
  for (let s = sLo; s <= sHi; s++) { const nm = PC_NAMES[ctx.open[s] % 12]; g += `<text x="11" y="${y(s) + 5}" class="tb-sn">${s === strings - 1 ? nm.toLowerCase() : nm}</text>`; }
  for (let b = 0; b <= ctx.bars.length; b++) g += `<line x1="${x(b * ctx.beats)}" x2="${x(b * ctx.beats)}" y1="${y(sHi)}" y2="${y(sLo)}" class="tb-bar"/>`;
  if (chordNames) for (const sp of sectionSpans(ctx)) g += `<text x="${x(sp.t) + 3}" y="12" class="tb-ch">${chordNames[sp.ci ?? 0] ?? ''}</text>`;
  (part?.notes || []).forEach((n, i) => {
    const cx = x(n.t) + hb + 3, cy = y(n.s); // 3 px od kreski taktowej
    const w = Math.max(10, (n.d / len) * (W - left - right) - 7);
    const cls = `tb-n${i === sel ? ' sel' : ''}${i === now ? ' now' : ''}${n.swell ? ' sw' : ''}`;
    g += `<g class="${cls}" data-i="${i}"><rect x="${cx - hb}" y="${cy - hb + 1}" width="${w}" height="${bx - 2}" rx="4" class="tb-len"/>`
      + `<rect x="${cx - hb}" y="${cy - hb}" width="${bx}" height="${bx}" rx="${bx > 15 ? 5 : 4}" class="tb-box"/><text x="${cx}" y="${cy + (bx > 15 ? 4.5 : 4)}"${bx > 15 ? '' : ' style="font-size:11px"'}>${n.f - (ctx.capo || 0)}</text>`
      + (noteLabels?.[i] ? `<text x="${cx}" y="${H - 3}" class="tb-iv">${noteLabels[i]}</text>` : '') + '</g>';
  });
  return `<svg class="tab${cls ? ` ${cls}` : ''}" viewBox="0 0 ${W} ${H}"${wide ? ` style="min-width:${Math.round(W * scale)}px"` : ''} role="img" aria-label="Tabulatura">${g}</svg>`;
}

const PC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/**
 * Wycinek gryfu z dźwiękami partii: gdzie położyć palce. Kółko = dźwięk (nazwa), kolejność widać po podświetleniu w trakcie grania.
 * sel – wybrany dźwięk, now – grany teraz.
 */
export function neckSVG(part, ctx, { sel = -1, now = -1, nameOf = null } = {}) {
  const notes = part?.notes || [];
  const strings = ctx.open.length;
  const fs = notes.map((n) => n.f);
  let a = fs.length ? Math.min(...fs) : ctx.window[0], b = fs.length ? Math.max(...fs) : ctx.window[1];
  a = Math.max(0, a - 1); b = Math.max(b + 1, a + 5);
  const fw = 56, sh = 26, left = 30, top = 14;
  const W = left + (b - a + 1) * fw + 10, H = top + sh * (strings - 1) + 30;
  const xl = (f) => left + (f - a) * fw; // linia progu f (prawa krawędź pola progu f)
  const cx = (f) => xl(f) - fw / 2;
  const y = (s) => top + sh * (strings - 1 - s);
  let g = `<rect x="${left}" y="${top - 8}" width="${xl(b) - left}" height="${sh * (strings - 1) + 16}" rx="6" class="nk-wood"/>`;
  for (let f = a; f <= b; f++) g += `<line x1="${xl(f)}" x2="${xl(f)}" y1="${top - 8}" y2="${top + sh * (strings - 1) + 8}" class="${f === 0 ? 'nk-nut' : 'nk-fret'}"/>`;
  for (let s = 0; s < strings; s++) g += `<line x1="${left}" x2="${xl(b)}" y1="${y(s)}" y2="${y(s)}" class="nk-str" style="stroke-width:${1 + (strings - 1 - s) * 0.35}"/>`;
  for (let f = Math.max(1, a); f <= b; f++) g += `<text x="${cx(f)}" y="${H - 6}" class="nk-num">${f - (ctx.capo || 0) >= 0 ? f - (ctx.capo || 0) : ''}</text>`;
  if (ctx.capo && ctx.capo >= a && ctx.capo <= b) g += `<rect x="${xl(ctx.capo) - 4}" y="${top - 10}" width="8" height="${sh * (strings - 1) + 20}" rx="3" class="nk-capo"/>`;
  const seen = new Map();
  notes.forEach((n, i) => { const k = `${n.s}|${n.f}`; if (!seen.has(k)) seen.set(k, []); seen.get(k).push(i); });
  for (const [k, idx] of seen) {
    const [s, f] = k.split('|').map(Number);
    const n = notes[idx[0]];
    const x = f === (ctx.capo || 0) ? xl(f) - fw * 0.25 : cx(f);
    const cls = `nk-n${idx.includes(sel) ? ' sel' : ''}${idx.includes(now) ? ' now' : ''}${n.swell ? ' sw' : ''}`;
    const label = nameOf ? nameOf(n.m) : PC_NAMES[n.m % 12];
    g += `<g class="${cls}" data-i="${idx[0]}" data-all="${idx.join(',')}"><circle cx="${x}" cy="${y(s)}" r="11"/><text x="${x}" y="${y(s) + 4}">${label}</text></g>`;
  }
  return `<svg class="neck" viewBox="0 0 ${W} ${H}" role="img" aria-label="Dźwięki partii na gryfie">${g}</svg>`;
}
