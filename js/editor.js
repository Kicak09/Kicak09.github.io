// editor.js — rdzeń edytora partii (bez DOM): dźwięki z rytmem i technikami, kursor, takty, schowek.
// Partia to { notes: [{ t, d, m, s, f, tech? }] } – czas i długość w uderzeniach sekcji (jak w całej aplikacji),
// więc to, co powstaje w edytorze, gra odtwarzacz, pokazuje scena i trafia do PDF bez przeliczania.

const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;

/** Wartości rytmiczne w ćwierćnutach: cała … szesnastka. */
export const VALUES = [
  { k: 'w', q: 4, name: 'cała nuta' }, { k: 'h', q: 2, name: 'półnuta' }, { k: 'q', q: 1, name: 'ćwierćnuta' },
  { k: 'e', q: 0.5, name: 'ósemka' }, { k: 's', q: 0.25, name: 'szesnastka' },
];

/** Techniki gitarowe: klucz, skrót klawiszowy, nazwa, znak w tabie. */
export const TECH = [
  { k: 'h', key: 'h', name: 'hammer-on', sign: 'H', link: true },
  { k: 'p', key: 'p', name: 'pull-off', sign: 'P', link: true },
  { k: 's', key: 's', name: 'slide', sign: '/', link: true },
  { k: 'b', key: 'b', name: 'bend (cały ton)', sign: '↑' },
  { k: 'v', key: 'v', name: 'vibrato', sign: '~' },
  { k: 'pm', key: 'm', name: 'palm mute', sign: 'P.M.' },
  { k: 'x', key: 'x', name: 'dźwięk tłumiony', sign: '×' },
  { k: 'lr', key: 'g', name: 'let ring', sign: 'let ring' },
  { k: 'gh', key: '(', name: 'dźwięk duch', sign: '( )' },
];

/** Uderzenia sekcji na ćwierćnutę: w 6/8 uderzeniem jest ósemka. */
export const perQuarter = (ctx) => (ctx.compound ? 2 : 1);
/** Długość wartości w uderzeniach sekcji (z kropką i triolą). */
export function valueBeats(ctx, { q, dot = false, triplet = false }) {
  let d = q * perQuarter(ctx);
  if (dot) d *= 1.5;
  if (triplet) d *= 2 / 3;
  return d;
}
export const sectionBeats = (ctx) => ctx.bars.length * ctx.beats;
export const barOf = (ctx, t) => Math.min(ctx.bars.length - 1, Math.floor((t + EPS) / ctx.beats));

const clone = (p) => ({ ...p, notes: (p?.notes || []).map((n) => ({ ...n, ...(n.tech ? { tech: [...n.tech] } : {}) })) });
const sortN = (notes) => notes.sort((a, b) => a.t - b.t || b.s - a.s);
export const notesAt = (part, t) => (part?.notes || []).filter((n) => near(n.t, t));
/** Początki dźwięków (kolumny) w kolejności. */
export const onsets = (part) => [...new Set((part?.notes || []).map((n) => +n.t.toFixed(4)))].sort((a, b) => a - b);

/**
 * Wstaw dźwięk w kursorze: struna s, próg f (bezwzględny, z capo), wysokość m, długość d.
 * Na tej samej strunie w tej chwili – zamiana; dźwięk wcześniejszy na tej strunie jest skracany do początku nowego;
 * pozostałe dźwięki tej kolumny dostają tę samą długość (jedna kolumna = jedna wartość rytmiczna).
 */
export function placeNote(part, ctx, { t, s, f, m, d }) {
  const p = clone(part);
  const end = Math.min(sectionBeats(ctx), t + d);
  d = Math.max(EPS * 10, end - t);
  p.notes = p.notes.filter((n) => !(near(n.t, t) && n.s === s));
  for (const n of p.notes) {
    if (n.s === s && n.t < t - EPS && n.t + n.d > t + EPS) n.d = t - n.t;       // wcześniejszy na tej strunie – do początku nowego
    if (n.s === s && n.t > t + EPS && n.t < t + d - EPS) n.cut = true;           // późniejszy na tej strunie, przykryty – znika
    if (near(n.t, t)) n.d = d;
  }
  p.notes = p.notes.filter((n) => !n.cut);
  p.notes.push({ t, d, m, s, f });
  sortN(p.notes);
  return p;
}

/** Usuń dźwięk w kursorze (na strunie s) albo całą kolumnę (s = null). */
export function removeAt(part, t, s = null) {
  const p = clone(part);
  p.notes = p.notes.filter((n) => !(near(n.t, t) && (s === null || n.s === s)));
  return p;
}

/** Zmień długość kolumny w chwili t (wszystkie jej dźwięki); nie wychodzi poza sekcję. */
export function setDuration(part, ctx, t, d) {
  const p = clone(part);
  const end = Math.min(sectionBeats(ctx), t + d);
  for (const n of p.notes) if (near(n.t, t)) n.d = Math.max(EPS * 10, end - t);
  return p;
}

/** Przełącz technikę dźwięku w kursorze (t, s); bez dźwięku na strunie – na całej kolumnie. */
export function toggleTech(part, t, s, k) {
  const p = clone(part);
  const hit = p.notes.filter((n) => near(n.t, t) && n.s === s);
  const target = hit.length ? hit : p.notes.filter((n) => near(n.t, t));
  const on = !target.every((n) => n.tech?.includes(k));
  for (const n of target) {
    const set = new Set(n.tech || []);
    if (on) set.add(k); else set.delete(k);
    // wykluczające się: hammer / pull / slide – jedno połączenie z następnym dźwiękiem
    if (on && ['h', 'p', 's'].includes(k)) for (const o of ['h', 'p', 's']) if (o !== k) set.delete(o);
    if (set.size) n.tech = [...set]; else delete n.tech;
  }
  return p;
}

/** Następna chwila kursora: koniec kolumny w t (pusto – o domyślną długość), ale nie dalej niż następna kolumna. */
export function nextT(part, ctx, t, dflt) {
  const col = notesAt(part, t);
  const step = col.length ? Math.max(...col.map((n) => n.d)) : dflt;
  const nx = onsets(part).find((x) => x > t + EPS);
  const to = Math.min(t + step, nx ?? Infinity);
  return to >= sectionBeats(ctx) - EPS ? t : to;
}
/** Poprzednia chwila kursora: najbliższa wcześniejsza kolumna, ale nie dalej niż o domyślną długość. */
export function prevT(part, t, dflt) {
  const pv = onsets(part).filter((x) => x < t - EPS);
  return Math.max(0, pv.length ? Math.max(pv[pv.length - 1], t - dflt) : t - dflt);
}

/** Kopiuj takty [b0, b1] → schowek (czas względem początku b0). */
export function copyBars(part, ctx, b0, b1) {
  const a = b0 * ctx.beats, z = (b1 + 1) * ctx.beats;
  return { bars: b1 - b0 + 1, beats: ctx.beats, notes: (part?.notes || []).filter((n) => n.t >= a - EPS && n.t < z - EPS).map((n) => ({ ...n, t: n.t - a, d: Math.min(n.d, z - n.t) })) };
}
/** Wklej schowek od taktu b (nadpisuje te takty; to, co wyjdzie poza sekcję, jest obcinane). */
export function pasteBars(part, ctx, clip, b) {
  if (!clip || clip.beats !== ctx.beats) return part;
  const p = clone(part);
  const a = b * ctx.beats, z = Math.min(sectionBeats(ctx), a + clip.bars * ctx.beats);
  p.notes = p.notes.filter((n) => n.t < a - EPS || n.t >= z - EPS).map((n) => (n.t < a && n.t + n.d > a ? { ...n, d: a - n.t } : n));
  for (const n of clip.notes) {
    const t = a + n.t; if (t >= z - EPS) continue;
    p.notes.push({ ...n, t, d: Math.min(n.d, z - t) });
  }
  sortN(p.notes);
  return p;
}
/** Wyczyść takty [b0, b1]. */
export function clearBars(part, ctx, b0, b1) {
  const p = clone(part);
  const a = b0 * ctx.beats, z = (b1 + 1) * ctx.beats;
  p.notes = p.notes.filter((n) => n.t < a - EPS || n.t >= z - EPS);
  return p;
}

/** Takty przepełnione: dźwięk kończy się za kreską taktową (pokazywane cynobrową kreską, bez przesuwania). */
export function overflowBars(part, ctx) {
  const out = new Set();
  for (const n of part?.notes || []) { const b = barOf(ctx, n.t); if (n.t + n.d > (b + 1) * ctx.beats + EPS) out.add(b); }
  return out;
}

/** Krótko / długo (tryb prosty): długość z gęstości taktu – krótko = ósemka (6/8: ósemka), długo = do końca akordu. */
export function simpleLength(ctx, t, long, spans) {
  const sp = spans.find((x) => t >= x.t - EPS && t < x.t + x.d - EPS) || spans[spans.length - 1];
  return long ? Math.max(EPS * 10, sp.t + sp.d - t) : Math.min(perQuarter(ctx) * 0.5 * (ctx.compound ? 2 : 1), sp.t + sp.d - t);
}
