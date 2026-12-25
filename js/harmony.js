// harmony.js — współbrzmienia do improwizacji: tercje, seksty i trójdźwięki pasujące do bieżącego akordu.
// Zamiast pojedynczych dźwięków: gotowe kształty (dwu- i trójdźwięki) z dźwięków akordu,
// plus ozdobniki sus2/sus4 (podniesienie/obniżenie tercji) tam, gdzie mieszczą się w tonacji.

import { noteToPc, parseChord, chordTones, INTERVALS } from '../src/lib/chordTools.js';

export const HARMONY_MODES = [
  { value: 'off', label: 'Wyłączone – pojedyncze dźwięki', short: 'wył.' },
  { value: 'thirds', label: 'Tercje – dwudźwięki na sąsiednich strunach', short: 'tercje' },
  { value: 'sixths', label: 'Seksty – dwudźwięki przez jedną strunę', short: 'seksty' },
  { value: 'triads', label: 'Trójdźwięki – akord na 3 strunach', short: 'trójdźwięki' },
];

export function nextHarmonyMode(v) {
  const i = HARMONY_MODES.findIndex((m) => m.value === v);
  return HARMONY_MODES[(i + 1) % HARMONY_MODES.length].value;
}

const DEG = { 0: '1', 1: 'b2', 2: '2', 3: 'b3', 4: '3', 5: '4', 6: 'b5', 7: '5', 8: 'b6', 9: '6', 10: 'b7', 11: '7' };
const pcOf = (m) => ((m % 12) + 12) % 12;

function info(chord) {
  const p = parseChord(chord);
  const r = noteToPc(p.root);
  return {
    r,
    tones: new Set(chordTones(chord).tones.map(noteToPc)),
    triad: [...new Set(INTERVALS[p.triad].map((i) => (r + i) % 12))],
    thirdIv: INTERVALS[p.triad].find((i) => i === 3 || i === 4) ?? null,
  };
}

/** Ozdobniki: tercja akordu → sekunda (sus2) lub kwarta (sus4) na tej samej strunie / tym samym miejscu. */
function ornamentsFor(notes, ci, scalePcs, place) {
  const out = [];
  if (ci.thirdIv === null) return out;
  for (const n of notes) {
    if (pcOf(n.pc - ci.r) !== ci.thirdIv) continue;
    for (const [iv, label] of [[2, 'sus2'], [5, 'sus4']]) {
      const pc = (ci.r + iv) % 12;
      if (scalePcs && !scalePcs.has(pc)) continue;
      const o = place(n, pc);
      if (o) out.push({ ...o, pc, label });
    }
  }
  return out;
}

/**
 * Kształty na gryfie. midis: MIDI pustych strun (od najniższej), capo, frets, scalePcs: Set dźwięków tonacji.
 * Zwraca { shapes: [{ notes:[{s,f,midi,pc,deg}] }], ornaments: [{s,f,midi,pc,label}] }.
 */
export function guitarShapes(chord, mode, { midis, capo = 0, frets = 12, scalePcs = null }) {
  if (!chord || !mode || mode === 'off') return { shapes: [], ornaments: [] };
  const ci = info(chord);
  const n = midis.length;
  const pos = (s, f) => { const midi = midis[s] + f; return { s, f, midi, pc: pcOf(midi), deg: DEG[pcOf(midi - ci.r)] }; };
  const fretsOn = (s, pcs) => { const out = []; for (let f = capo; f <= frets; f++) if (pcs.has(pcOf(midis[s] + f))) out.push(f); return out; };
  const shapes = [];
  // rozpiętość chwytu (puste struny liczą się tylko w pozycji przy siodełku/capo)
  const span = (fs) => {
    const fr = fs.filter((f) => f > capo);
    if (!fr.length) return 0;
    if (fr.length < fs.length && Math.max(...fr) > capo + 4) return 99;
    return Math.max(...fr) - Math.min(...fr);
  };

  if (mode === 'thirds' || mode === 'sixths') {
    const ivs = mode === 'thirds' ? [3, 4] : [8, 9];
    const pairs = mode === 'thirds' ? [[n - 3, n - 2], [n - 2, n - 1]] : [[n - 4, n - 2], [n - 3, n - 1]];
    for (const [a, b] of pairs) {
      if (a < 0) continue;
      for (const fa of fretsOn(a, ci.tones)) for (const fb of fretsOn(b, ci.tones)) {
        if (span([fa, fb]) > 3) continue;
        const A = pos(a, fa), B = pos(b, fb);
        if (ivs.includes(B.midi - A.midi)) shapes.push({ notes: [A, B] });
      }
    }
  } else if (mode === 'triads') {
    const triad = new Set(ci.triad);
    for (const set of [[n - 3, n - 2, n - 1], [n - 4, n - 3, n - 2]]) {
      if (set[0] < 0) continue;
      const opts = set.map((s) => fretsOn(s, triad));
      for (const f0 of opts[0]) for (const f1 of opts[1]) for (const f2 of opts[2]) {
        const fs = [f0, f1, f2];
        if (span(fs) > 3) continue;
        const notes = set.map((s, i) => pos(s, fs[i]));
        if (new Set(notes.map((x) => x.pc)).size !== triad.size) continue;
        shapes.push({ notes });
      }
    }
  }
  // ozdobniki na tej samej strunie, najbliżej tercji
  const seen = new Set();
  const ornaments = [];
  for (const sh of shapes) {
    for (const o of ornamentsFor(sh.notes, ci, scalePcs, (note, pc) => {
      let best = null;
      for (let f = Math.max(capo, note.f - 3); f <= Math.min(frets, note.f + 3); f++) {
        if (pcOf(midis[note.s] + f) === pc && (!best || Math.abs(f - note.f) < Math.abs(best.f - note.f))) best = { s: note.s, f, midi: midis[note.s] + f };
      }
      return best;
    })) {
      const k = `${o.s}:${o.f}`;
      if (!seen.has(k)) { seen.add(k); ornaments.push(o); }
    }
  }
  return { shapes, ornaments };
}

/**
 * Kształty na klawiaturze (prawa ręka, górny rejestr). low/high: zakres MIDI.
 * Zwraca { shapes: [{ notes:[{midi,pc,deg}] }], ornaments: [{midi,pc,label}] }.
 */
export function pianoShapes(chord, mode, { low, high, scalePcs = null }) {
  if (!chord || !mode || mode === 'off') return { shapes: [], ornaments: [] };
  const ci = info(chord);
  const N = (midi) => ({ midi, pc: pcOf(midi), deg: DEG[pcOf(midi - ci.r)] });
  const shapes = [];
  if (mode === 'thirds' || mode === 'sixths') {
    const ivs = mode === 'thirds' ? [3, 4] : [8, 9];
    for (let m = low; m <= high; m++) {
      if (!ci.tones.has(pcOf(m))) continue;
      for (const iv of ivs) if (m + iv <= high && ci.tones.has(pcOf(m + iv))) shapes.push({ notes: [N(m), N(m + iv)] });
    }
  } else if (mode === 'triads') {
    const triad = new Set(ci.triad);
    for (let m = low; m <= high; m++) {
      if (!triad.has(pcOf(m))) continue;
      const v = [m];
      while (v.length < triad.size) { let x = v[v.length - 1] + 1; while (!triad.has(pcOf(x)) || v.some((y) => pcOf(y) === pcOf(x))) x++; v.push(x); }
      if (v[v.length - 1] <= high) shapes.push({ notes: v.map(N) });
    }
  }
  const seen = new Set();
  const ornaments = [];
  for (const sh of shapes) {
    for (const o of ornamentsFor(sh.notes, ci, scalePcs, (note, pc) => {
      const up = note.midi + pcOf(pc - note.pc), down = up - 12;
      const midi = Math.abs(up - note.midi) <= Math.abs(note.midi - down) ? up : down;
      return midi >= low && midi <= high ? { midi } : null;
    })) {
      if (!seen.has(o.midi)) { seen.add(o.midi); ornaments.push(o); }
    }
  }
  return { shapes, ornaments };
}
