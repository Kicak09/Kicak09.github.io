// pianoEditor.js — rdzeń edytora partii pianina (bez DOM): dźwięki obu rąk, chwyt sekcji z przewrotami,
// wzory lewej i prawej ręki, Dokończ. Partia: { role: 'piano', notes: [{ t, d, m, h: 'r' | 'l' }] } – czas w uderzeniach sekcji.

import { chordTones, keyPrefersFlats, noteToPc } from '../src/lib/chordTools.js';
import { pianoVoicing, leftHandVoicing } from './instruments.js';
import { sectionSpans } from './parts.js';

const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;
const pcOf = (m) => ((m % 12) + 12) % 12;
export const RH_RANGE = [60, 84], LH_RANGE = [36, 60];

const clone = (p) => ({ ...p, notes: (p?.notes || []).map((n) => ({ ...n })) });
const sortN = (notes) => notes.sort((a, b) => a.t - b.t || b.m - a.m);
export const handNotes = (part, h) => (part?.notes || []).filter((n) => n.h === h);
export const colAt = (part, t, h) => (part?.notes || []).filter((n) => near(n.t, t) && (!h || n.h === h));
export const pOnsets = (part, h) => [...new Set((part?.notes || []).filter((n) => !h || n.h === h).map((n) => +n.t.toFixed(4)))].sort((a, b) => a - b);
export const sectionLen = (ctx) => ctx.bars.length * ctx.beats;

/** Akord w chwili t: { t, d, chord, ci, bar } (sekcja dzielona jak w prowadzeniu). */
export function spanAt(ctx, t) {
  const sp = sectionSpans(ctx);
  return sp.find((x) => t >= x.t - EPS && t < x.t + x.d - EPS) || sp[sp.length - 1];
}
export function chordInfoOf(ctx, chord) {
  try { const t = chordTones(chord, keyPrefersFlats(ctx.key)); return { ...t, root: t.root || t.tones[0], tones: t.tones }; } catch { return null; }
}
/** Klasy dźwięków akordu: { root, pcs:Set }. */
export function chordPcs(ctx, chord) {
  const info = chordInfoOf(ctx, chord); if (!info) return null;
  return { root: noteToPc(info.bass || info.root), pcs: new Set(info.tones.map(noteToPc)) };
}

/** Wstaw dźwięk ręki h: ta sama wysokość w tej chwili – zamiana; wcześniejsza ta sama wysokość – skrócona; kolumna ręki – jedna długość. */
export function placeP(part, ctx, { t, d, m, h }) {
  const p = clone(part);
  const end = Math.min(sectionLen(ctx), t + d); d = Math.max(EPS * 10, end - t);
  p.notes = p.notes.filter((n) => !(near(n.t, t) && n.m === m));
  for (const n of p.notes) {
    if (n.m === m && n.t < t - EPS && n.t + n.d > t + EPS) n.d = t - n.t;
    if (n.m === m && n.t > t + EPS && n.t < t + d - EPS) n.cut = true;
    if (near(n.t, t) && n.h === h) n.d = d;
  }
  p.notes = p.notes.filter((n) => !n.cut);
  p.notes.push({ t, d, m, h });
  sortN(p.notes);
  return p;
}
/** Wstaw cały chwyt (kolumna ręki h zastąpiona). */
export function placeChord(part, ctx, { t, d, ms, h }) {
  let p = removeP(part, t, h);
  for (const m of ms) p = placeP(p, ctx, { t, d, m, h });
  return p;
}
export function removeP(part, t, h, m = null) {
  const p = clone(part);
  p.notes = p.notes.filter((n) => !(near(n.t, t) && n.h === h && (m === null || n.m === m)));
  return p;
}
export function setDurP(part, ctx, t, h, d) {
  const p = clone(part);
  const end = Math.min(sectionLen(ctx), t + d);
  for (const n of p.notes) if (near(n.t, t) && n.h === h) n.d = Math.max(EPS * 10, end - t);
  return p;
}
/** Przesuń kolumnę ręki o półtony (Shift: oktawa). */
export function shiftP(part, t, h, semi) {
  const p = clone(part);
  for (const n of p.notes) if (near(n.t, t) && n.h === h) n.m += semi;
  return p;
}
export function nextTP(part, ctx, t, h, dflt) {
  const col = colAt(part, t, h);
  const step = col.length ? Math.max(...col.map((n) => n.d)) : dflt;
  const nx = pOnsets(part, h).find((x) => x > t + EPS);
  const to = Math.min(t + step, nx ?? Infinity);
  return to >= sectionLen(ctx) - EPS ? t : to;
}
export function prevTP(part, t, h, dflt) {
  const pv = pOnsets(part, h).filter((x) => x < t - EPS);
  return Math.max(0, pv.length ? Math.max(pv[pv.length - 1], t - dflt) : t - dflt);
}

/* ───── chwyty ───── */
/** Chwyt prawej ręki dla akordu: zwarty, blisko poprzedniego (prowadzenie głosów); inv – przesunięcie przewrotu (±), open – układ szeroki (drop 2). */
export function rhChord(ctx, chord, { prev = null, inv = 0, open = false } = {}) {
  const info = chordInfoOf(ctx, chord); if (!info) return [];
  let v = pianoVoicing(info, prev && prev.length ? prev : null, { octaves: 4, startOctave: 2 }).notes;
  for (let i = 0; i < Math.abs(inv); i++) v = inv > 0 ? [...v.slice(1), v[0] + 12] : [v[v.length - 1] - 12, ...v.slice(0, -1)];
  if (open && v.length >= 3) { const k = v.length - 2; v = [v[k] - 12, ...v.filter((_, i) => i !== k)]; }
  while (v.length && v[0] < RH_RANGE[0] - 5) v = v.map((m) => m + 12);
  while (v.length && v[v.length - 1] > RH_RANGE[1] + 5) v = v.map((m) => m - 12);
  return v.sort((a, b) => a - b);
}
/** Przewrót chwytu w kolumnie: +1 – najniższy dźwięk o oktawę w górę, −1 – najwyższy w dół. */
export function invertCol(part, t, h, dir) {
  const p = clone(part);
  const col = p.notes.filter((n) => near(n.t, t) && n.h === h).sort((a, b) => a.m - b.m);
  if (col.length < 2) return p;
  if (dir > 0) col[0].m += 12; else col[col.length - 1].m -= 12;
  const ms = new Set();
  p.notes = p.notes.filter((n) => !(near(n.t, t) && n.h === h) || (!ms.has(n.m) && ms.add(n.m)));
  sortN(p.notes);
  return p;
}
/** Przewrót chwytu (0 – postać zasadnicza, 1, 2…) i nazwa najwyższego dźwięku (melodia chwytu). */
export function inversionOf(ctx, chord, ms) {
  const info = chordInfoOf(ctx, chord); if (!info || !ms.length) return null;
  const v = [...ms].sort((a, b) => a - b);
  const tones = info.tones.map(noteToPc);
  const k = tones.indexOf(pcOf(v[0]));
  return { inv: k < 0 ? null : k, top: v[v.length - 1] };
}

/* ───── wzory ───── */
export const LH_PATTERNS = [
  ['pad', 'Pad', 'M4 18 H56'],
  ['oct', 'Oktawy', 'M8 8 V28 M20 8 V28 M32 8 V28 M44 8 V28'],
  ['p5', 'Pryma–kwinta', 'M4 26 L12 12 L20 26 L28 12 L36 26 L44 12 L52 26'],
  ['arp', 'Arpeggio', 'M6 30 L54 8'],
  ['pump', 'Pompa', 'M6 28 h4 M18 20 h4 M30 28 h4 M42 20 h4'],
];
export const RH_PATTERNS = [
  ['chords', 'Akordy', 'M10 8 V28 M26 8 V28 M42 8 V28'],
  ['arp', 'Arpeggio', 'M6 30 L54 8'],
  ['ost', 'Ostinato', 'M4 18 h10 M22 18 h10 M40 18 h10'],
  ['mel', 'Melodia', 'M4 24 L16 12 L28 20 L40 8 L54 16'],
];

/** Dźwięki wzoru dla jednego akordu [{ t, d, m }]. pq – uderzeń na ćwierćnutę. */
function patternSpan(ctx, sp, hand, kind, state) {
  const pq = ctx.compound ? 2 : 1, e = pq / 2, out = [];
  const info = chordInfoOf(ctx, sp.chord); if (!info) return out;
  const push = (t, d, m) => { if (t < sp.t + sp.d - EPS) out.push({ t, d: Math.min(d, sp.t + sp.d - t), m }); };
  const beat = ctx.compound ? 3 : 1;     // 6/8: puls na ćwierćnutę z kropką
  if (hand === 'l') {
    const lv = leftHandVoicing(info, { startOctave: 2, prevBass: state.bass ?? null });
    state.bass = lv.bass;
    const b = lv.bass, fifth = lv.bass + 7;
    if (kind === 'pad') { push(sp.t, sp.d, b); for (const m of lv.notes) push(sp.t, sp.d, m); }
    if (kind === 'oct') for (let t = sp.t; t < sp.t + sp.d - EPS; t += beat) { push(t, beat, b); push(t, beat, b + 12); }
    if (kind === 'p5') { let i = 0; for (let t = sp.t; t < sp.t + sp.d - EPS; t += beat, i++) push(t, beat, i % 2 ? fifth : b); }
    if (kind === 'arp') { const third = lv.notes.find((m) => m > b + 12) ?? b + 12; const seq = [b, fifth, b + 12, third, b + 12, fifth]; let i = 0; for (let t = sp.t; t < sp.t + sp.d - EPS; t += e, i++) push(t, e, seq[i % seq.length]); }
    if (kind === 'pump') for (let t = sp.t; t < sp.t + sp.d - EPS; t += e) push(t, e, b);
    return out;
  }
  const v = rhChord(ctx, sp.chord, { prev: state.rh });
  state.rh = v;
  if (!v.length) return out;
  if (kind === 'chords') {
    const step = ctx.compound ? 3 : 2;
    for (let t = sp.t; t < sp.t + sp.d - EPS; t += step) for (const m of v) push(t, step, m);
  }
  if (kind === 'arp') { const seq = [...v, v[0] + 12, ...[...v].reverse().slice(1, -1)]; let i = 0; for (let t = sp.t; t < sp.t + sp.d - EPS; t += e, i++) push(t, e, seq[i % seq.length]); }
  if (kind === 'ost') { const a = v[v.length - 1], c = v[v.length - 2] ?? v[0]; let i = 0; for (let t = sp.t; t < sp.t + sp.d - EPS; t += e, i++) push(t, e, i % 2 ? c : a); }
  if (kind === 'mel') {
    // prosta linia z dźwięków akordu (i kroków skali między nimi): ćwierćnuty, na końcu akordu dłużej
    const pcs = new Set(info.tones.map(noteToPc));
    const pool = []; for (let m = 64; m <= 81; m++) if (pcs.has(pcOf(m))) pool.push(m);
    let cur = state.mel ?? v[v.length - 1];
    let i = 0;
    for (let t = sp.t; t < sp.t + sp.d - EPS; t += beat, i++) {
      const left = sp.t + sp.d - t;
      const dir = (Math.floor(t / (ctx.beats * 2)) % 2 ? -1 : 1) * (i % 3 === 2 ? -1 : 1);
      const nx = dir > 0 ? pool.find((m) => m > cur) ?? pool[pool.length - 2] : [...pool].reverse().find((m) => m < cur) ?? pool[1];
      cur = i === 0 ? pool.reduce((a, m) => (Math.abs(m - cur) < Math.abs(a - cur) ? m : a), pool[0]) : nx;
      const d = left <= beat * 2 + EPS ? left : beat;
      push(t, d, cur);
      if (d >= left - EPS) break;
    }
    state.mel = cur;
  }
  return out;
}

/** Wzór ręki h na takty [b0, b1] (zastępuje to, co ta ręka miała w tych taktach). */
export function applyPattern(part, ctx, h, kind, b0, b1) {
  const a = b0 * ctx.beats, z = (b1 + 1) * ctx.beats;
  const p = clone(part);
  p.notes = p.notes.filter((n) => n.h !== h || n.t < a - EPS || n.t >= z - EPS).map((n) => (n.h === h && n.t < a && n.t + n.d > a ? { ...n, d: a - n.t } : n));
  const state = {};
  // poprzedni chwyt (prowadzenie głosów od tego, co już gra przed zakresem)
  const before = p.notes.filter((n) => n.h === h && n.t < a - EPS);
  if (before.length) { const lt = before[before.length - 1].t; const col = before.filter((n) => near(n.t, lt)).map((n) => n.m); if (h === 'r') state.rh = col; else state.bass = Math.min(...col); }
  for (const sp of sectionSpans(ctx)) {
    if (sp.t < a - EPS || sp.t >= z - EPS) continue;
    for (const n of patternSpan(ctx, sp, h, kind, state)) p.notes.push({ ...n, h });
  }
  sortN(p.notes);
  return p;
}

/** Dokończ: akordy bez dźwięków danej ręki dostają wzór (lewa – pad, prawa – akordy). */
export function fillP(part, ctx, { lh = 'pad', rh = 'chords' } = {}) {
  let p = clone(part);
  for (const [h, kind] of [['l', lh], ['r', rh]]) {
    const state = {};
    for (const sp of sectionSpans(ctx)) {
      const has = p.notes.some((n) => n.h === h && n.t < sp.t + sp.d - EPS && n.t + n.d > sp.t + EPS);
      const notes = patternSpan(ctx, sp, h, kind, state);   // zawsze liczony – prowadzenie głosów idzie dalej
      if (!has) for (const n of notes) p.notes.push({ ...n, h });
    }
  }
  sortN(p.notes);
  return p;
}

/** Odcinki poza zasięgiem dłoni (więcej niż decyma w jednej kolumnie ręki). */
export function stretchAt(part, t, h) {
  const col = colAt(part, t, h).map((n) => n.m);
  return col.length > 1 && Math.max(...col) - Math.min(...col) > 14;
}
