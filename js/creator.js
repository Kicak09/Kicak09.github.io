// creator.js — kreator własnej partii: kafelki (miejsca w takcie) + dźwięki, które pasują do akordu.
// Czysta logika (bez DOM): miejsca, kandydaci na gryfie, dźwięk polecany, motywy, harmonia, zamiana na partię.

import { sectionSpans, chordInfo, scalePcs } from './parts.js';

const pcOf = (m) => ((m % 12) + 12) % 12;
const EPS = 1e-6;

/** Gęstość: ile kafelków w takcie. */
export const DENSITY = [['calm', 'Spokojnie'], ['mid', 'Średnio'], ['dyn', 'Dynamicznie']];

/** Miejsca na dźwięki w sekcji: [{ t, d, bar, ci, chord }]. Nigdy nie przechodzą przez zmianę akordu. */
export function crSlots(ctx, density = 'mid') {
  const size = density === 'calm' ? Infinity : density === 'dyn' ? (ctx.compound ? 1 : 0.5) : ctx.compound ? 3 : 2;
  const out = [];
  for (const sp of sectionSpans(ctx)) {
    for (let t = sp.t; t < sp.t + sp.d - EPS; t += Math.min(size, sp.d)) {
      out.push({ t, d: Math.min(size, sp.t + sp.d - t), bar: sp.bar, ci: sp.ci, chord: sp.chord, head: Math.abs(t - sp.t) < EPS });
    }
  }
  return out;
}

/** Miejsca harmonii: jedno na każdy dźwięk melodii (z nutą melodii w `mel`). */
export function harmSlots(ctx, source) {
  const spans = sectionSpans(ctx);
  return (source?.notes || []).map((n) => {
    const sp = spans.find((s) => n.t >= s.t - EPS && n.t < s.t + s.d - EPS) || spans[spans.length - 1];
    return { t: n.t, d: n.d, bar: sp.bar, ci: sp.ci, chord: sp.chord, mel: n.m, head: Math.abs(n.t - sp.t) < EPS };
  });
}

/** Ostatni próg w kreatorze: cały gryf gitary (19–22 progi), niezależnie od tego, ile pokazuje scena. */
const topFret = (ctx) => Math.min(22, Math.max(ctx.frets || 15, 19));

/** Zakres progów: pozycja sekcji (co najmniej 5 progów) albo cały gryf (od capo do końca gryfu). */
export function fretRange(ctx, full) {
  const capo = ctx.capo || 0;
  const top = topFret(ctx);
  if (full) return [capo, top];
  let [a, b] = ctx.window;
  a = Math.max(capo, a); b = Math.min(top, b);
  while (b - a < 5) { if (b < top) b++; else if (a > capo) a--; else break; }
  return [a, b];
}

/**
 * Dźwięki przejściowe dla akordu: skala tonacji bez dźwięków, które z nim zgrzytają –
 * pół tonu nad dźwiękiem akordu (C nad G, F nad Em) i obok dźwięku spoza tonacji (D i C przy H-dur w e-moll).
 */
export function passingPcs(ctx, ci) {
  const sc = scalePcs(ctx.key);
  const chrom = [...ci.pcs].filter((pc) => !sc.has(pc));
  const out = new Set();
  for (const pc of sc) {
    if (ci.pcs.has(pc)) continue;
    if (ci.pcs.has((pc + 11) % 12)) continue;
    if (chrom.some((c) => { const d = (pc - c + 12) % 12; return d === 1 || d === 11; })) continue;
    out.add(pc);
  }
  return out;
}
/** Przejście ma sens tylko na krótkim kafelku (do półtorej miary) – długo trzymany dźwięk spoza akordu zgrzyta. */
const shortSlot = (slot) => slot.d <= 1.5 + EPS;
/** Słaba część taktu: w 4/4 nie na „raz” i nie na „trzy” (w 6/8 – nie na 1 i 4). */
const weakAt = (ctx, t) => { const x = ((t % ctx.beats) + ctx.beats) % ctx.beats; return Math.abs(x / (ctx.compound ? 3 : 2) - Math.round(x / (ctx.compound ? 3 : 2))) > EPS; };
/** Przejście (dźwięk spoza akordu) tylko na krótkim kafelku, na słabej części, nie na zmianie akordu. */
export const passOk = (ctx, slot) => shortSlot(slot) && !slot.head && weakAt(ctx, slot.t);

/** Dźwięki na gryfie dla miejsca: podstawa akordu, reszta akordu, przejście (tylko krótkie kafelki). */
export function candidates(ctx, slot, [f0, f1], allowPass = passOk(ctx, slot)) {
  const ci = chordInfo(slot.chord, ctx.key); if (!ci) return [];
  const pass = allowPass ? passingPcs(ctx, ci) : new Set();
  const out = [];
  ctx.open.forEach((o, s) => {
    for (let f = f0; f <= f1; f++) {
      const m = o + f, pc = pcOf(m);
      const kind = pc === ci.root ? 'root' : ci.pcs.has(pc) ? 'tone' : pass.has(pc) ? 'scale' : null;
      if (kind) out.push({ s, f, m, kind });
    }
  });
  return out;
}

/** Środek wygodnego zakresu, gdy nie ma jeszcze poprzedniego dźwięku: struna H w pozycji sekcji. */
function homeMidi(ctx) {
  const w = ctx.window, mid = (w[0] + w[1]) / 2;
  return ctx.open[Math.max(0, ctx.open.length - 2)] + mid;
}
/** Najniższy dźwięk linii prowadzącej: struna G na pierwszym progu pozycji sekcji – niżej to już rejestr basu i 1. gitary. */
const floorMidi = (ctx) => ctx.open[Math.max(0, ctx.open.length - 3)] + Math.max(ctx.capo || 0, ctx.window[0]);

/**
 * Dźwięk polecany: akord, blisko poprzedniego (płynnie), w pozycji, na cienkich strunach, bez stania w miejscu.
 * opt: { dir: kierunek frazy (+1 w górę, −1 w dół), cadence: Set klas dźwięków na koniec frazy, scale: czy wolno przejście }
 */
export function recommend(ctx, cands, prev, opt = {}) {
  const ref = prev?.m ?? homeMidi(ctx);
  const refF = prev?.f ?? (ctx.window[0] + ctx.window[1]) / 2;
  const floor = floorMidi(ctx), n = ctx.open.length;
  let best = null, bc = Infinity;
  for (const c of cands) {
    if (c.kind === 'mel') continue;
    const dm = Math.abs(c.m - ref);
    if (c.kind === 'scale' && (!opt.scale || dm > 2 || dm === 0)) continue;   // przejście tylko krokiem
    let cost = dm + (dm === 0 ? (opt.dir !== undefined ? 9 : 5) : 0) + (c.f < ctx.window[0] - 1 || c.f > ctx.window[1] + 1 ? 3 : 0) + Math.abs(c.f - refF) * 0.15;
    if (c.m < floor) cost += 6;                          // nie schodź w bas
    if (c.s < n - 3) cost += 4;                          // trzy cienkie struny
    if (opt.dir && dm > 0 && Math.sign(c.m - ref) !== opt.dir) cost += 2.5;
    if (opt.cadence && !opt.cadence.has(pcOf(c.m))) cost += 4;
    if (c.kind === 'scale') cost += 0.5;
    if (opt.back !== undefined && c.m === opt.back) cost += 4;   // bez przeskakiwania tam i z powrotem
    if (cost < bc) { bc = cost; best = c; }
  }
  return best;
}

/** Ten sam dźwięk na gryfie: pozycja najbliższa poprzedniemu progowi (w zakresie). */
export function posFor(ctx, m, refF, [f0, f1]) {
  let best = null, bc = Infinity;
  ctx.open.forEach((o, s) => {
    const f = m - o;
    if (f < f0 || f > f1) return;
    const c = Math.abs(f - refF);
    if (c < bc) { bc = c; best = { s, f, m }; }
  });
  return best;
}

/** Krok skali w górę/w dół (steps: ±2 = tercja, ±5 = seksta). */
function diatonic(m, steps, key) {
  const sc = scalePcs(key);
  let x = m, n = Math.abs(steps);
  const dir = Math.sign(steps);
  if (!sc.has(pcOf(m))) { // melodia poza skalą – licz od najbliższego dźwięku skali
    x = m - dir; while (!sc.has(pcOf(x))) x -= dir;
  }
  while (n > 0) { x += dir; if (sc.has(pcOf(x))) n--; }
  return x;
}

export const HARM_OPTS = [['3 wyżej', 2], ['3 niżej', -2], ['6 niżej', -5], ['6 wyżej', 5]];
const CONS = new Set([3, 4, 8, 9]);   // tercje i seksty

/**
 * Dźwięk harmonii zawsze w wybranym interwale (tercja zostaje tercją, seksta sekstą), po tej samej stronie melodii.
 * Jedyna poprawka: przy akordzie spoza tonacji dźwięk skali pół tonu od jego dźwięku przechodzi na dźwięk akordu (G → G# przy E-dur w a-moll).
 */
export function harmNote(ctx, slot, steps) {
  let m = diatonic(slot.mel, steps, ctx.key);
  const ci = chordInfo(slot.chord, ctx.key);
  if (ci && !ci.pcs.has(pcOf(m))) {
    const sc = scalePcs(ctx.key);
    for (const pc of ci.pcs) {
      if (sc.has(pc)) continue;
      const d = (pc - pcOf(m) + 12) % 12;
      if (d === 1 || d === 11) { const x = m + (d === 1 ? 1 : -1); if (CONS.has(Math.abs(x - slot.mel) % 12)) m = x; break; }
    }
  }
  return m;
}

/** Harmonia: dźwięki do melodii w miejscu (tylko te, które pasują do akordu; gdy żaden – tercje ze skali). */
export function harmCandidates(ctx, slot, [f0, f1], steps = null) {
  const ci = chordInfo(slot.chord, ctx.key);
  const opts = HARM_OPTS.map(([label, st]) => ({ label, st, m: harmNote(ctx, slot, st) }));
  let fit = opts.filter((o) => ci?.pcs.has(pcOf(o.m)) || o.st === steps);   // wybrany interwał zawsze widać
  if (!fit.length) fit = opts.slice(0, 2);
  const out = [];
  ctx.open.forEach((o, s) => {
    for (let f = f0; f <= f1; f++) {
      const m = o + f;
      if (m === slot.mel) out.push({ s, f, m, kind: 'mel', label: 'melodia' });
      const h = fit.find((x) => x.m === m);
      if (h) out.push({ s, f, m, kind: 'tone', label: h.label });
    }
  });
  return out;
}

/** Poprzedni zagrany dźwięk przed miejscem k. */
export function prevNote(vals, k) {
  for (let i = k - 1; i >= 0; i--) if (vals[i] && typeof vals[i] === 'object') return vals[i];
  return null;
}

export const MOTIFS = [
  ['up', 'Schodki w górę', 'M6 30 L22 22 L38 14 L54 6'],
  ['down', 'Schodki w dół', 'M6 6 L22 14 L38 22 L54 30'],
  ['wave', 'Fala', 'M6 22 L22 8 L38 22 L54 8'],
  ['long', 'Długi i krótkie', 'M6 18 L30 18 M38 10 L44 10 M50 26 L56 26'],
  ['copy', 'Jak takt 1', 'M6 24 L18 12 L30 24 M34 24 L46 12 L58 24'],
];

/** Dźwięki akordu w zakresie (rosnąco). */
function chordPool(ctx, slot, range) {
  return [...new Set(candidates(ctx, slot, range).filter((c) => c.kind !== 'scale').map((c) => c.m))].sort((a, b) => a - b);
}
function stepIn(pool, cur, dir) {
  if (dir > 0) return pool.find((m) => m > cur) ?? pool.filter((m) => m < cur).pop() ?? cur;
  if (dir < 0) return [...pool].reverse().find((m) => m < cur) ?? pool.find((m) => m > cur) ?? cur;
  return pool.reduce((a, m) => (Math.abs(m - cur) < Math.abs(a - cur) ? m : a), pool[0] ?? cur);
}

/** Dźwięki do kroków skali w zakresie (dźwięki akordu + przejścia bez zgrzytów), rosnąco. */
function stepPool(ctx, slot, range) {
  return [...new Set(candidates(ctx, slot, range, true).map((c) => c.m))].filter((m) => m >= floorMidi(ctx)).sort((a, b) => a - b);
}

/** Motyw na cały takt miejsca k. Zwraca nowe vals (kopię) albo null, gdy się nie da. */
export function applyMotif(ctx, slots, vals, k, kind, range) {
  const bar = slots[k]?.bar; if (bar === undefined) return null;
  const idx = slots.map((s, i) => (s.bar === bar ? i : -1)).filter((i) => i >= 0);
  const out = [...vals];
  const prev = prevNote(vals, idx[0]);
  let refF = prev?.f ?? (ctx.window[0] + ctx.window[1]) / 2;
  const put = (i, m) => { const p = posFor(ctx, m, refF, range); if (p) { out[i] = p; refF = p.f; } };
  if (kind === 'copy') {
    // kontur taktu 1 (kierunki ruchu) przeniesiony na akordy tego taktu
    const first = slots.map((s, i) => (s.bar === 0 ? i : -1)).filter((i) => i >= 0);
    const src = first.map((i) => vals[i]);
    if (bar === 0 || !src.some((v) => v && typeof v === 'object')) return null;
    let cur = prev?.m ?? homeMidi(ctx), last = null;
    idx.forEach((i, j) => {
      const v = src[j % src.length];
      if (!v || typeof v !== 'object') { out[i] = v ?? null; return; }
      const dir = last === null ? 0 : Math.sign(v.m - last);
      last = v.m;
      cur = j === 0 ? stepIn(chordPool(ctx, slots[i], range), v.m, 0) : stepIn(chordPool(ctx, slots[i], range), cur, dir);
      put(i, cur);
    });
    return out;
  }
  // schodki: krok skali (na krótkim, słabym kafelku), na mocnym – najbliższy dźwięk akordu w tym kierunku; zawsze w pokazanym zakresie
  let cur = Math.max(floorMidi(ctx), prev?.m ?? homeMidi(ctx));
  let dir = kind === 'down' ? -1 : 1;
  idx.forEach((i, j) => {
    const sl = slots[i];
    const chordP = chordPool(ctx, sl, range).filter((m) => m >= floorMidi(ctx));
    if (!chordP.length) return;
    if (kind === 'long' && idx.length >= 3 && j % 3 === 1) { out[i] = 'tie'; return; }
    const pool = passOk(ctx, sl) ? stepPool(ctx, sl, range) : chordP;
    if (j === 0) {
      // start kawałek niżej/wyżej, żeby było dokąd iść
      const span = Math.min(7, (pool[pool.length - 1] - pool[0]) / 2);
      cur = stepIn(chordP, cur + (kind === 'up' ? -span : kind === 'down' ? span : 0), 0);
    } else {
      if (kind === 'wave' || kind === 'long') dir = j % 2 ? -1 : 1;
      let nx = stepIn(pool, cur, dir);
      if (kind === 'wave' && j % 2 === 0) nx = stepIn(pool, nx, dir);   // fala: dwa kroki w górę, jeden w dół
      if ((dir > 0 && nx <= cur) || (dir < 0 && nx >= cur)) { dir = -dir; nx = stepIn(pool, cur, dir); }   // koniec zakresu – zawróć
      cur = nx;
    }
    put(i, cur);
  });
  return out;
}

/** Kierunek i koniec frazy (4 takty): dwa takty w górę, dwa w dół; ostatni kafelek frazy – podstawa albo tercja. */
export function phraseOpt(ctx, slots, i) {
  const sl = slots[i], nb = Math.max(...slots.map((s) => s.bar)) + 1;
  const len = Math.min(4, nb), p = sl.bar % len;
  const last = i === slots.length - 1 || (slots[i + 1].bar !== sl.bar && (p === len - 1 || sl.bar === nb - 1));
  const ci = chordInfo(sl.chord, ctx.key);
  return { dir: len > 1 ? (p < len / 2 ? 1 : -1) : 0, cadence: last && ci ? new Set([ci.root, ci.third]) : null, scale: passOk(ctx, sl) };
}

/** Dokończ: puste miejsca dostają dźwięk polecany – płynnie, z kierunkiem frazy; harmonia w jednym, stałym interwale. */
export function fillRest(ctx, slots, vals, range, { harm = false, steps = 2 } = {}) {
  const out = [...vals];
  slots.forEach((sl, i) => {
    if (out[i] !== null && out[i] !== undefined) return;
    const prev = prevNote(out, i);
    if (harm) {
      const m = harmNote(ctx, sl, steps);
      const rf = prev?.f ?? (ctx.window[0] + ctx.window[1]) / 2;
      // poza pozycją: najpierw ta sama nuta na innej strunie, potem o oktawę (strona melodii bez zmian), dopiero potem dalej na gryfie
      const side = (x) => (steps > 0 ? x > sl.mel : x < sl.mel);
      const p = posFor(ctx, m, rf, range) || [m - 12, m + 12].filter(side).map((x) => posFor(ctx, x, rf, range)).find(Boolean)
        || posFor(ctx, m, rf, [ctx.capo || 0, topFret(ctx)]);
      out[i] = p || 'rest';
      return;
    }
    let pi = i - 1; while (pi >= 0 && !(out[pi] && typeof out[pi] === 'object')) pi--;
    const back = pi > 0 ? prevNote(out, pi)?.m : undefined;
    const r = recommend(ctx, candidates(ctx, sl, range), prev, { ...phraseOpt(ctx, slots, i), back });
    out[i] = r ? { s: r.s, f: r.f, m: r.m } : 'rest';
  });
  return out;
}

/** Kafelki → partia (przedłużenia doklejają się do poprzedniego dźwięku). */
export function toPart(slots, vals, { role = 'riff', name = 'Moja linia' } = {}) {
  const notes = [];
  slots.forEach((sl, i) => {
    const v = vals[i];
    if (v && typeof v === 'object') {
      notes.push({ t: sl.t, d: sl.d, m: v.m, s: v.s, f: v.f });
      for (const x of v.more || []) notes.push({ t: sl.t, d: sl.d, m: x.m, s: x.s, f: x.f });   // współbrzmienie: kilka dźwięków naraz
    } else if (v === 'tie' && notes.length) {
      // przedłużenie – wszystkie dźwięki, które kończą się na początku kafelka (także całe współbrzmienie)
      for (const l of notes) if (Math.abs(l.t + l.d - sl.t) < EPS) l.d += sl.d;
    }
  });
  return { role, variant: -1, seed: 0, name, notes, edited: true };
}

/** Czy partię da się wiernie pokazać na kafelkach (każdy dźwięk zaczyna się i kończy na granicy kafelka; współbrzmienia na różnych strunach). */
export function fitsGrid(part, slots) {
  const starts = slots.map((s) => s.t), ends = slots.map((s) => s.t + s.d);
  const on = (arr, x) => arr.some((y) => Math.abs(y - x) < EPS);
  const notes = part?.notes || [];
  // kilka dźwięków naraz – tylko na różnych strunach i z tą samą długością
  const byT = new Map();
  for (const n of notes) { const k = n.t.toFixed(3); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(n); }
  const chordsOk = [...byT.values()].every((g) => new Set(g.map((n) => n.s)).size === g.length && g.every((n) => Math.abs(n.d - g[0].d) < EPS));
  return notes.every((n) => on(starts, n.t) && on(ends, n.t + n.d)) && chordsOk;
}

/** Partia → kafelki (dźwięk zaczynający się w miejscu; trwający dalej – przedłużenie). */
export function fromPart(part, slots) {
  return slots.map((sl) => {
    const at = (part?.notes || []).filter((x) => Math.abs(x.t - sl.t) < EPS).sort((a, b) => b.m - a.m);
    if (at.length) { const [n, ...rest] = at; return { m: n.m, s: n.s, f: n.f, ...(rest.length ? { more: rest.map((x) => ({ m: x.m, s: x.s, f: x.f })) } : {}) }; }
    return (part?.notes || []).some((x) => x.t < sl.t - EPS && x.t + x.d > sl.t + EPS) ? 'tie' : null;
  });
}
