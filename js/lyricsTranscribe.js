// lyricsTranscribe.js — lokalna transkrypcja tekstu z nagrania audio (Whisper w przeglądarce + dyktowanie)
// oraz dopasowywanie rozpoznanego lub ręcznie poprawionego tekstu do sekcji i akordów utworu.

import { normalizeChord } from '../src/lib/chordTools.js';

const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const PIPELINE_CACHE = new Map();

export const WHISPER_MODELS = [
  { id: 'Xenova/whisper-tiny', label: 'Szybki (40 MB)' },
  { id: 'Xenova/whisper-base', label: 'Dokładny (75 MB)' },
  { id: 'Xenova/whisper-small', label: 'Dokładniejszy (250 MB)' },
  { id: 'onnx-community/whisper-large-v3-turbo_timestamped', label: 'Najlepszy (700 MB)' },
];
/** Domyślny model: najlepszy na komputerach i tabletach z kartą graficzną dla przeglądarki (WebGPU). */
export function defaultWhisperModel() {
  return globalThis.navigator?.gpu ? 'onnx-community/whisper-large-v3-turbo_timestamped' : 'Xenova/whisper-small';
}

/** Usuwa zapętlenia modelu: ten sam fragment więcej niż 2 razy pod rząd, napisy typu „Napisy stworzone przez…”, puste wstawki. */
export function dropLoops(chunks) {
  const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim();
  const junk = /(napisy|subtitles|amara|thank you for watching|dziękuję za uwagę|transcribed by|^\s*[\[(]?(muzyka|music|dziękuję|thank you)[\])]?[.!]?\s*$)/i;
  const out = [];
  let run = 0;
  for (const ch of chunks) {
    const n = norm(ch.text);
    if (!n || junk.test(ch.text) || /^(\p{L}+)( \1){3,}$/u.test(n)) continue;
    const prev = out.length ? norm(out[out.length - 1].text) : null;
    run = n === prev ? run + 1 : 0;
    if (run >= 2) continue;
    // wewnątrz fragmentu: zwiń powtórzenia tej samej frazy (3+ razy) do dwóch
    const text = String(ch.text).replace(/((?:\b[\p{L}'’]+\b[ ,.!?]*){2,8}?)(?:\1){2,}/giu, '$1$1');
    out.push({ ...ch, text });
  }
  return out;
}

// Zwroty częste w pieśniach uwielbienia: model słyszy je przez muzykę gorzej niż mowę
const WORSHIP_PHRASES = [
  'jesteś godzien', 'Ty jesteś godzien', 'godzien jest Baranek', 'Pan Zastępów', 'Panie nasz', 'jesteś święty',
  'Duchu Święty', 'Duchu przyjdź', 'Baranek Boży', 'Baranku Boży', 'oddaje Ci chwałę', 'oddajemy Ci chwałę',
  'chwała Tobie', 'cześć i chwała', 'Alleluja', 'Hosanna', 'Hosanna na wysokości', 'Jezus Chrystus', 'Jezu',
  'Królu chwały', 'Królu królów', 'na wieki', 'teraz i zawsze', 'niebo i ziemia', 'pełne są niebiosa',
  'anioły wołają', 'święty, święty, święty', 'Twoje imię', 'Twoja łaska', 'Twoja miłość', 'wywyższamy Cię',
  'uwielbiamy Cię', 'wielbimy Cię', 'Ojcze nasz', 'Abba Ojcze', 'zmiłuj się nad nami', 'Ty jesteś Panem',
];
// Cyrylica (ukraiński, też rosyjski) zapisana polskimi literami (w, cz, ż, ch, j) – tak zwykle zapisuje się
// ukraińskie pieśni w polskich śpiewnikach; do porównywania słów i dopasowania fonetycznego
const CYR = { а: 'a', б: 'b', в: 'w', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'je', ж: 'ż', з: 'z', и: 'y', і: 'i', ї: 'ji', й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'ch', ц: 'c', ч: 'cz', ш: 'sz', щ: 'szcz', ь: '', ю: 'ju', я: 'ja', ы: 'y', э: 'e', ё: 'jo', ъ: '', 'ʼ': '', '’': '' };
export const translit = (t) => String(t).toLowerCase().replace(/[а-яіїєґёыэъьʼ’]/g, (c) => CYR[c] ?? c);
const fold = (t) => translit(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
function lev(a, b) {
  const m = a.length; const n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/**
 * Poprawia przesłyszane zwroty: ciąg słów brzmiący prawie jak znany zwrot (np. „jesteś rodziem” → „jesteś godzien”).
 * Zmienia tylko fragmenty bardzo podobne (najwyżej ~1 błąd na 5 liter), żeby nie psuć poprawnego tekstu.
 */
export function fixPhrases(text, extra = []) {
  const list = [...new Set([...WORSHIP_PHRASES, ...extra.map((x) => String(x).replace(/\s*\(.*?\)\s*/g, ' ').trim()).filter((x) => x.split(/\s+/).length >= 2 && x.length <= 40)])]
    .map((p) => ({ p, f: fold(p), n: p.split(/\s+/).length }));
  const words = String(text).split(/(\s+)/);
  const toks = []; for (let i = 0; i < words.length; i += 2) toks.push(words[i]);
  const out = [...toks];
  for (let i = 0; i < toks.length; i++) {
    let best = null;
    for (const ph of list) {
      if (i + ph.n > toks.length) continue;
      const seg = toks.slice(i, i + ph.n);
      const f = fold(seg.join(' '));
      if (!f || f === ph.f) continue;
      const d = lev(f, ph.f);
      // pierwsze słowo musi się zgadzać prawie dokładnie; całość: najwyżej 1 błąd na 5 liter
      if (lev(fold(seg[0]), fold(ph.p.split(/\s+/)[0])) > 1) continue;
      if (d <= Math.floor(ph.f.length / 5) && (!best || d / ph.f.length < best.r)) best = { ph, r: d / ph.f.length };
    }
    if (best) {
      const seg = toks.slice(i, i + best.ph.n);
      const lead = seg[0].match(/^[^\p{L}]*/u)[0]; const trail = seg[seg.length - 1].match(/[^\p{L}]*$/u)[0];
      const repl = best.ph.p.split(/\s+/);
      // wielka litera na początku zostaje, jeśli była
      if (/^\p{Lu}/u.test(seg[0].replace(/^[^\p{L}]*/u, ''))) repl[0] = repl[0][0].toUpperCase() + repl[0].slice(1);
      repl[0] = lead + repl[0]; repl[repl.length - 1] += trail;
      for (let k = 0; k < best.ph.n; k++) out[i + k] = repl[k];
      i += best.ph.n - 1;
    }
  }
  let r = ''; for (let i = 0; i < out.length; i++) r += out[i] + (words[i * 2 + 1] || '');
  return r;
}

/** Próbkuje mono do 16000 Hz (format wymagany przez modele Whisper). */
export function resampleTo16k(channels, srcRate) {
  const list = Array.isArray(channels) ? channels : [channels];
  const srcLen = list[0]?.length || 0;
  if (!srcLen) return new Float32Array(0);
  const mono = new Float32Array(srcLen);
  const inv = 1 / list.length;
  for (let c = 0; c < list.length; c++) {
    const ch = list[c];
    for (let i = 0; i < srcLen; i++) mono[i] += ch[i] * inv;
  }
  if (Math.abs(srcRate - 16000) < 50) return mono;
  const ratio = srcRate / 16000;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(srcLen - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
  }
  return out;
}

/**
 * Dopasowuje fragmenty transkrypcji z osiami czasu `[{ text, timestamp: [t0, t1] }]`
 * do sekcji utworu i wstawia znaczniki akordów `[G]` w miejscach zmian akordów.
 * Zwraca tablicę `lines[]` (ChordPro) dla każdej sekcji.
 */
export function alignChunksToSections(chunks, sectionTiming, chordEvents = []) {
  const perSection = sectionTiming.map(() => []);
  if (!Array.isArray(chunks) || !chunks.length || !sectionTiming.length) return perSection;

  const chordAt = (t) => {
    const hit = chordEvents.find((e) => t >= e.startSec - 0.15 && t < e.endSec + 0.05);
    return hit ? hit.chord : null;
  };

  for (const ch of chunks) {
    const txt = String(ch?.text || '').replace(/\s+/g, ' ').trim();
    if (!txt || /^\[.*\]$/.test(txt) || /^\(.*\)$/.test(txt)) continue; // pomiń halucynacje typu [Muzyka]
    const ts = Array.isArray(ch.timestamp) ? ch.timestamp : [0, 0];
    const t0 = Number.isFinite(ts[0]) ? ts[0] : 0;
    const t1 = Number.isFinite(ts[1]) ? ts[1] : t0 + 3;
    const mid = (t0 + t1) / 2;

    // Znajdź sekcję obejmującą środek frazy (albo najbliższą)
    let sIdx = sectionTiming.findIndex((s) => mid >= s.startSec - 0.2 && mid < s.endSec + 0.2);
    if (sIdx < 0) {
      let bestD = Infinity;
      sectionTiming.forEach((s, i) => {
        const d = Math.min(Math.abs(mid - s.startSec), Math.abs(mid - s.endSec));
        if (d < bestD) { bestD = d; sIdx = i; }
      });
    }
    if (sIdx < 0) sIdx = 0;

    // Wyznacz akordy przypadające na czas tej frazy i wpleć je proporcjonalnie w słowa
    const words = txt.split(' ').filter(Boolean);
    const activeChords = chordEvents.filter((e) => e.endSec > t0 + 0.1 && e.startSec < t1 - 0.1);
    const dedup = [];
    for (const ev of activeChords) {
      if (!dedup.length || dedup[dedup.length - 1].chord !== ev.chord) dedup.push(ev);
    }

    let line = txt;
    if (dedup.length && words.length) {
      const span = Math.max(0.5, t1 - t0);
      const inserts = new Map();
      dedup.forEach((ev, idx) => {
        const rel = idx === 0 && ev.startSec <= t0 + 0.35 ? 0 : Math.max(0, Math.min(0.95, (ev.startSec - t0) / span));
        const wIdx = Math.min(words.length - 1, Math.floor(rel * words.length));
        if (!inserts.has(wIdx)) inserts.set(wIdx, ev.chord);
      });
      line = words.map((w, i) => (inserts.has(i) ? `[${inserts.get(i)}]${w}` : w)).join(' ');
    } else {
      const c0 = chordAt(t0);
      if (c0) line = `[${c0}]${txt}`;
    }
    perSection[sIdx].push(line);
  }
  return perSection;
}

const HEADER = /^\s*[\[(]?\s*(zwrotka|refren|ref\.?|bridge|most|pre-?chorus|przedrefren|intro|outro|coda|chorus|verse|tag|interlude|instrumental)\b[^\]\n]*[\])]?\s*:?\s*$/i;
/** Wklejony tekst → wersy ze słowami (bez nagłówków typu „Refren:”, „[Zwrotka 2]”, „x2”). */
/**
 * Budowa piosenki z wklejonego tekstu: które wersy to zwrotki, refren, bridge.
 * 1) nagłówki w tekście (Refren:, Zwrotka 2, Bridge, R:, 1.) – brane wprost;
 * 2) bloki oddzielone pustą linią – blok powtórzony to refren, jednorazowy blok między refrenami
 *    pod koniec piosenki (inny niż zwrotki) to bridge, reszta to kolejne zwrotki;
 * 3) bez pustych linii – wersy, które się powtarzają, to refren, wersy między nimi to zwrotki.
 * Zwraca [{ name, lines: [tekst] }] w kolejności śpiewania.
 */
export function lyricsStructure(text) {
  const raw = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s*[x×]\s*\d+\s*$/i, '').trim());
  const key = (l) => fold(l).replace(/\s+/g, ' ');
  const HEAD = /^\s*[[(]?\s*(refren|ref|chorus|r|zwrotka|zw|verse|bridge|most|przejście|intro|outro|coda|pre-?chorus|przedrefren|\d+)\s*\.?\s*(\d+)?\s*[\])]?\s*[:.)-]?\s*/i;
  const labelOf = (w, n) => {
    const t = w.toLowerCase();
    if (/^(refren|ref|chorus|r)$/.test(t)) return 'Refren';
    if (/^(bridge|most|przejście)$/.test(t)) return 'Bridge';
    if (/^(pre-?chorus|przedrefren)$/.test(t)) return 'Przedrefren';
    if (t === 'intro') return 'Intro'; if (t === 'outro' || t === 'coda') return 'Outro';
    return n ? `Zwrotka ${n}` : 'Zwrotka';
  };
  // bloki (pusta linia) i nagłówki
  const blocks = []; let cur = null; let explicit = false;
  for (const l of raw) {
    if (!l) { cur = null; continue; }
    const m = HEAD.exec(l);
    const isHead = m && (m[0].trim().length === l.length || /[:.)\]]\s*$/.test(m[0]) || /^\d+\s*[.)]/.test(l)) && !/^\d+\s*[^.)\d]/.test(l);
    if (isHead) {
      explicit = true;
      const word = m[1]; const num = /^\d+$/.test(word) ? Number(word) : (m[2] ? Number(m[2]) : 0);
      cur = { label: /^\d+$/.test(word) ? `Zwrotka ${num}` : labelOf(word, num), lines: [] }; blocks.push(cur);
      const rest = l.slice(m[0].length).trim(); if (rest) cur.lines.push(rest);
      continue;
    }
    if (!cur) { cur = { label: null, lines: [] }; blocks.push(cur); }
    cur.lines.push(l.replace(/\[[^\]]*\]/g, (x) => (HEADER.test(x) ? '' : x)).trim());
  }
  const bl = blocks.filter((b) => b.lines.length || b.label === 'Refren');
  if (!bl.length) return [];
  if (explicit) {
    // „Refren” bez tekstu (samo przypomnienie) dostaje tekst pierwszego refrenu
    const firstRef = bl.find((b) => b.label === 'Refren' && b.lines.length);
    let n = 0;
    return bl.map((b) => {
      let name = b.label || 'Zwrotka';
      if (name === 'Zwrotka') name = `Zwrotka ${++n}`; else if (/^Zwrotka \d+$/.test(name)) n = Number(name.split(' ')[1]);
      return { name, lines: b.lines.length ? b.lines : (firstRef?.lines || []) };
    }).filter((b) => b.lines.length);
  }
  const sim = (a, b) => { const x = key(a); const y = key(b); if (!x || !y) return 0; return 1 - lev(x, y) / Math.max(x.length, y.length); };
  const name = (kinds) => { let n = 0; return kinds.map((k) => (k === 'V' ? `Zwrotka ${++n}` : k === 'B' ? 'Bridge' : 'Refren')); };
  if (bl.length >= 2) {
    const same = (a, b) => a.lines.length && sim(a.lines.join(' '), b.lines.join(' ')) >= 0.9;
    const kinds = bl.map((b, i) => (bl.some((c, j) => j !== i && same(b, c)) ? 'R' : 'V'));
    if (kinds.includes('R')) {
      const vLen = bl.filter((_, i) => kinds[i] === 'V').map((b) => b.lines.length);
      const firstR = kinds.indexOf('R'); const lastR = kinds.lastIndexOf('R');
      const refCountBefore = (i) => kinds.slice(0, i).filter((k) => k === 'R').length;
      kinds.forEach((k, i) => {
        if (k !== 'V' || i < firstR || i > lastR || refCountBefore(i) < 2) return;
        const others = vLen.filter((_, j) => j !== vLen.indexOf(bl[i].lines.length));
        const typical = others.length ? others.sort((a, b) => a - b)[others.length >> 1] : bl[i].lines.length;
        // ostatni jednorazowy blok między refrenami, inny długością niż zwykłe zwrotki
        if (bl[i].lines.length !== typical && kinds.slice(i + 1).every((x) => x !== 'V')) kinds[i] = 'B';
      });
      return name(kinds).map((n, i) => ({ name: n, lines: bl[i].lines }));
    }
    if (bl.length >= 2) return bl.map((b, i) => ({ name: `Zwrotka ${i + 1}`, lines: b.lines }));
  }
  // jeden blok: refren = wersy, które się powtarzają
  const lines = bl[0].lines;
  const rep = lines.map((l, i) => lines.some((o, j) => j !== i && sim(l, o) >= 0.85));
  const out = [];
  if (rep.some(Boolean) && !rep.every(Boolean)) {
    let n = 0;
    for (let i = 0; i < lines.length;) {
      const r = rep[i]; let j = i; while (j < lines.length && rep[j] === r) j++;
      out.push({ name: r ? 'Refren' : `Zwrotka ${++n}`, lines: lines.slice(i, j) });
      i = j;
    }
    return out;
  }
  // brak powtórzeń: po 4 wersy
  for (let i = 0; i < lines.length; i += 4) out.push({ name: `Zwrotka ${out.length + 1}`, lines: lines.slice(i, i + 4) });
  return out;
}

export function parseLyrics(text) {
  return String(text || '').split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, (m) => (HEADER.test(m) ? '' : m)).replace(/\s*[x×]\s*\d+\s*$/i, '').trim())
    .filter((l) => l && !HEADER.test(l))
    .map((l) => ({ text: l, words: l.split(/\s+/).filter(Boolean).map((w) => ({ w })) }));
}

/**
 * Dopasowuje wklejony (poprawny) tekst do słów rozpoznanych w nagraniu z czasami ({w, s, e}).
 * Globalne dopasowanie sekwencji: słowa podobne w zapisie łączą się, rozpoznane słowa nadmiarowe (powtórzenia,
 * przesłyszenia) można pominąć tanio. Słowa bez pary dostają czas z sąsiadów (proporcjonalnie do długości).
 * Zwraca wersy z czasem każdego słowa i ułamek dopasowanych słów.
 */
export function alignLyricsToWords(lines, rec) {
  const P = lines.flatMap((l, li) => l.words.map((x) => ({ ...x, li, f: fold(x.w) })));
  const R = rec.map((x) => ({ ...x, f: fold(x.w) })).filter((x) => x.f);
  const n = P.length; const m = R.length;
  if (!n) return { lines, matched: 0 };
  const sim = (a, b) => { if (!a || !b) return 0; if (a === b) return 1; return 1 - lev(a, b) / Math.max(a.length, b.length); };
  const GAP_R = -0.25; const GAP_P = -0.6;
  const W = m + 1; const D = new Float32Array((n + 1) * W); const B = new Uint8Array((n + 1) * W);
  for (let i = 1; i <= n; i++) { D[i * W] = D[(i - 1) * W] + GAP_P; B[i * W] = 2; }
  for (let j = 1; j <= m; j++) { D[j] = 0; B[j] = 3; } // przed tekstem: dowolnie dużo rozpoznanych słów za darmo
  for (let i = 1; i <= n; i++) {
    const pf = P[i - 1].f;
    for (let j = 1; j <= m; j++) {
      const sc = sim(pf, R[j - 1].f);
      const diag = D[(i - 1) * W + j - 1] + (sc >= 0.5 ? 2 * sc - 0.4 : -0.8);
      const up = D[(i - 1) * W + j] + GAP_P; const left = D[i * W + j - 1] + (i === n ? 0 : GAP_R);
      let best = diag; let bk = 1;
      if (up > best) { best = up; bk = 2; }
      if (left > best) { best = left; bk = 3; }
      D[i * W + j] = best; B[i * W + j] = bk;
    }
  }
  let i = n; let j = m; let matched = 0;
  while (i > 0) {
    const bk = j > 0 ? B[i * W + j] : 2;
    if (bk === 1) { if (sim(P[i - 1].f, R[j - 1].f) >= 0.5) { P[i - 1].s = R[j - 1].s; P[i - 1].e = R[j - 1].e; P[i - 1].m = true; matched++; } i--; j--; }
    else if (bk === 2) i--;
    else j--;
  }
  // brakujące czasy: interpolacja między dopasowanymi sąsiadami
  const known = P.map((x, k) => (Number.isFinite(x.s) ? k : -1)).filter((k) => k >= 0);
  if (known.length) {
    for (let k = 0; k < n; k++) {
      if (Number.isFinite(P[k].s)) continue;
      const a = known.filter((q) => q < k).pop(); const b = known.find((q) => q > k);
      if (a === undefined) { const t = P[b].s - 0.4 * (b - k); P[k].s = Math.max(0, t); P[k].e = P[k].s + 0.35; continue; }
      if (b === undefined) { P[k].s = P[a].e + 0.4 * (k - a - 1); P[k].e = P[k].s + 0.35; continue; }
      const len = (q) => P[q].f.length + 1; let tot = 0; for (let q = a + 1; q < b; q++) tot += len(q);
      let acc = 0; for (let q = a + 1; q < k; q++) acc += len(q);
      const t0 = P[a].e; const t1 = Math.max(t0, P[b].s);
      P[k].s = t0 + ((t1 - t0) * acc) / Math.max(1, tot); P[k].e = t0 + ((t1 - t0) * (acc + len(k))) / Math.max(1, tot);
    }
  }
  const out = lines.map((l) => ({ text: l.text, words: [] }));
  for (const x of P) out[x.li].words.push({ w: x.w, s: x.s, e: x.e, m: !!x.m });
  return { lines: out, matched: matched / n };
}

/** Akordy nad słowami wersów według czasu (z wydarzeń akordów nagrania). Zwraca tekst wersu z [akordami]. */
export function chordLinesFromTiming(lines, chordEvents = []) {
  return lines.map((l, li) => {
    const ws = l.words; if (!ws.length || !Number.isFinite(ws[0].s)) return { text: l.text, start: 0 };
    const ls = ws[0].s; const next = lines[li + 1]?.words?.[0]?.s; const le = ws[ws.length - 1].e;
    const end = Number.isFinite(next) ? Math.min(next - 0.3, le + 1.0) : le + 1.0;
    const put = new Map();
    // słowo, które zaczyna się najbliżej zmiany akordu (zmiana w trakcie wybrzmiewania – ostatnie słowo przed nią)
    const at = (t) => { let k = 0; let bd = Infinity; for (let q = 0; q < ws.length; q++) { const d = Math.abs(ws[q].s - t); if (d < bd) { bd = d; k = q; } } return k; };
    let last = null;
    for (const ev of chordEvents) {
      if (ev.endSec <= ls + 0.05 || ev.startSec >= end) continue;
      const c = ev.chord; if (!c || c === 'N' || c === last) continue;
      let k = ev.startSec <= ls + 0.2 ? 0 : at(ev.startSec);
      while (put.has(k) && k < ws.length - 1) k++;
      if (put.has(k)) continue;
      put.set(k, c); last = c;
    }
    return { text: ws.map((x, k) => (put.has(k) ? `[${put.get(k)}]${x.w}` : x.w)).join(' '), start: ls };
  });
}

/**
 * Równomiernie wstawia akordy sekcji w zwykły tekst (gdy użytkownik wklei lub poprawi tekst bez znaczników [G]).
 * Jeśli linie już zawierają akordy w nawiasach […], normalizuje je bez nadpisywania pozycji.
 */
export function distributeChordsOverLyrics(plainText, sectionChords = []) {
  const lines = String(plainText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const hasInline = lines.some((l) => /\[[^\]\s]+\]/.test(l));
  if (hasInline || !sectionChords.length) {
    return lines.map((l) => l.replace(/\[([^\]]+)\]/g, (full, tok) => {
      try { return `[${normalizeChord(tok.trim())}]`; } catch { return full; }
    }));
  }

  const perLine = Math.max(1, Math.ceil(sectionChords.length / lines.length));
  let ci = 0;
  return lines.map((ln, idx) => {
    const remainingLines = lines.length - idx;
    const remainingChords = sectionChords.length - ci;
    const take = idx === lines.length - 1 ? remainingChords : Math.min(perLine, Math.max(1, Math.round(remainingChords / remainingLines)));
    const slice = sectionChords.slice(ci, ci + take);
    ci += slice.length;
    if (!slice.length) return ln;
    const words = ln.split(/\s+/);
    if (slice.length === 1 || words.length <= 1) return `[${slice[0]}]${ln}`;
    const inserts = new Map();
    slice.forEach((ch, k) => {
      const wIdx = Math.min(words.length - 1, Math.floor((k / slice.length) * words.length));
      if (!inserts.has(wIdx)) inserts.set(wIdx, ch);
    });
    return words.map((w, i) => (inserts.has(i) ? `[${inserts.get(i)}]${w}` : w)).join(' ');
  });
}

/**
 * Uruchamia lokalny model Whisper w przeglądarce (Transformers.js ładowany na żądanie z CDN).
 * Pierwsze uruchomienie pobiera wybrany model i zapisuje go w pamięci podręcznej przeglądarki.
 */
export async function transcribeAudioWhisper(channels, sampleRate, {
  modelId = 'Xenova/whisper-tiny',
  language = 'polish',
  phrases = [],
  separate = false,
  wordTimestamps = false,
  onProgress = null,
  signal = null,
} = {}) {
  const { checkAbort } = await import('./vocalSep.js');
  // Najpierw sam głos: model rozpoznawania mowy słyszy śpiew przez instrumenty dużo gorzej
  let base = 0; let span = 100;
  if (separate) {
    const { separateVocals } = await import('./vocalSep.js');
    const v = await separateVocals(channels, sampleRate, { signal, onProgress: (f, lbl) => onProgress?.(Math.round(2 + f * 38), lbl) });
    channels = [v.pcm]; sampleRate = v.sampleRate; base = 40; span = 60;
  }
  const P = (pct, lbl) => onProgress?.(Math.round(base + (pct * span) / 100), lbl);
  P(5, 'Przygotowywanie audio 16 kHz…');
  const pcm16k = resampleTo16k(channels, sampleRate);
  if (pcm16k.length < 8000) throw new Error('Nagranie jest za krótkie do transkrypcji tekstu.');

  const opts = {
    task: 'transcribe',
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: wordTimestamps ? 'word' : true,
    // Muzyka sprzyja „zapętlaniu się” modelu (ta sama fraza w kółko) – blokuj powtórzenia
    no_repeat_ngram_size: 3,
    repetition_penalty: 1.15,
  };
  if (language && language !== 'auto') opts.language = language;
  checkAbort(signal);
  let out;
  if (typeof Worker !== 'undefined' && !globalThis.__noWorker) {
    try { out = await whisperInWorker(modelId, pcm16k, opts, P, signal); } catch (e) {
      if (!e?.noWorker) throw e;
      out = await whisperInPage(modelId, pcm16k, opts, P, signal); // wątek nie wstał (np. plik HTML bez serwera)
    }
  } else {
    out = await whisperInPage(modelId, pcm16k, opts, P, signal);
  }
  P(98, 'Dopasowywanie tekstu do sekcji i akordów…');
  const raw = Array.isArray(out?.chunks) && out.chunks.length
    ? out.chunks
    : (out?.text ? [{ text: out.text, timestamp: [0, pcm16k.length / 16000] }] : []);
  if (wordTimestamps) return { text: String(out?.text || '').trim(), chunks: raw, words: raw };
  const chunks = dropLoops(raw).map((c) => ({ ...c, text: (language === 'polish' ? fixPhrases(c.text, phrases) : c.text) }));
  return {
    text: String(out?.text || '').trim(),
    chunks,
  };
}

// Wątek Whisper zostaje między uruchomieniami (model w pamięci); zatrzymanie go zamyka.
let WORKER = null;
function whisperInWorker(modelId, pcm, opts, P, signal) {
  return new Promise((resolve, reject) => {
    try { if (!WORKER) WORKER = new Worker(new URL('./whisperWorker.js', import.meta.url), { type: 'module' }); } catch { const e = new Error('worker'); e.noWorker = true; reject(e); return; }
    const w = WORKER; let started = false;
    const onAbort = () => { w.terminate(); if (WORKER === w) WORKER = null; finish(); reject(new DOMException('Zatrzymano.', 'AbortError')); };
    const finish = () => { w.onmessage = null; w.onerror = null; signal?.removeEventListener('abort', onAbort); };
    signal?.addEventListener('abort', onAbort, { once: true });
    w.onerror = (e) => { e.preventDefault?.(); w.terminate(); if (WORKER === w) WORKER = null; finish(); const err = new Error(e.message || 'Błąd modelu Whisper.'); err.noWorker = !started; reject(err); };
    w.onmessage = ({ data: m }) => {
      started = true;
      if (m.type === 'loading') P(10, 'Ładowanie silnika Whisper AI…');
      else if (m.type === 'dl') P(12 + Math.round(m.progress * 0.52), `Pobieranie modelu AI (${Math.round(m.progress)}%)…`);
      else if (m.type === 'ready') P(66, 'Model gotowy – rozpoznaję tekst…');
      else if (m.type === 'run') P(70, 'Transkrypcja wokalu z nagrania (to może potrwać kilkanaście sekund)…');
      else if (m.type === 'gpu-fail') P(10, 'Karta graficzna zawiodła, liczę na procesorze…');
      else if (m.type === 'done') { finish(); resolve(m.out); }
      else if (m.type === 'error') { finish(); reject(new Error(m.net ? 'Brak internetu, nie można pobrać modelu.' : m.message)); }
    };
    w.postMessage({ modelId, pcm, opts });
  });
}

async function whisperInPage(modelId, pcm16k, opts, P, signal) {
  const { checkAbort } = await import('./vocalSep.js');
  let mod = null;
  const build = async (device, f16) => {
    if (!mod) {
      try { mod = await import(TRANSFORMERS_CDN); } catch { throw new Error('Brak internetu, nie można pobrać modelu.'); }
      mod.env.allowLocalModels = false;
      try { const { gentleThreads } = await import('./vocalSep.js'); mod.env.backends.onnx.wasm.numThreads = gentleThreads(); } catch { /* domyślnie */ }
    }
    const big = /large/.test(modelId);
    const extra = big ? { device, dtype: f16 ? { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' } : { encoder_model: 'q4', decoder_model_merged: 'q4' } } : {};
    const t = await mod.pipeline('automatic-speech-recognition', modelId, {
      ...extra,
      progress_callback: (info) => {
        if (info?.status === 'progress' && Number.isFinite(info.progress)) {
          const pct = 12 + Math.round(info.progress * 0.52);
          P(pct, `Pobieranie modelu AI (${Math.round(info.progress)}%)…`);
        } else if (info?.status === 'ready') {
          P(66, 'Model gotowy – rozpoznaję tekst…');
        }
      },
    });
    t.__device = device;
    PIPELINE_CACHE.set(modelId, t);
    return t;
  };
  let transcriber = PIPELINE_CACHE.get(modelId);
  if (!transcriber) {
    P(10, 'Ładowanie silnika Whisper AI…');
    let device = 'wasm'; let f16 = false;
    if (/large/.test(modelId) && globalThis.navigator?.gpu) {
      try { const ad = await navigator.gpu.requestAdapter(); if (ad) { device = 'webgpu'; f16 = !!ad.features?.has?.('shader-f16'); } } catch { /* zostaje wasm */ }
    }
    try { transcriber = await build(device, f16); } catch (e) {
      if (device !== 'webgpu' || /internetu/.test(e?.message || '')) throw e;
      transcriber = await build('wasm', false); // karta graficzna w tej przeglądarce nie dała rady – procesor
    }
  }

  P(70, 'Transkrypcja wokalu z nagrania (to może potrwać kilkanaście sekund)…');
  checkAbort(signal);
  // Zatrzymanie w trakcie: model sprawdza to po każdym słowie
  if (globalThis.__noStop) { /* test */ } else if (signal && mod?.StoppingCriteria) {
    class Stop extends mod.StoppingCriteria { _call(ids) { checkAbort(signal); return new Array(ids.length).fill(false); } }
    opts.stopping_criteria = [new Stop()];
  } else if (signal) {
    try { const m2 = await import(TRANSFORMERS_CDN); class Stop extends m2.StoppingCriteria { _call(ids) { checkAbort(signal); return new Array(ids.length).fill(false); } } opts.stopping_criteria = [new Stop()]; } catch { /* bez zatrzymania w trakcie */ }
  }
  let out;
  try { out = await transcriber(pcm16k, opts); } catch (e) {
    if (e?.name === 'AbortError' || transcriber.__device !== 'webgpu') throw e;
    // np. Safari na iPadzie: błąd w trakcie liczenia na karcie graficznej – powtórz na procesorze
    P(10, 'Karta graficzna zawiodła, liczę na procesorze…');
    PIPELINE_CACHE.delete(modelId);
    transcriber = await build('wasm', false);
    out = await transcriber(pcm16k, opts);
  }
  return out;
}

/** Proste dyktowanie tekstu przez mikrofon (Web Speech API – działa natychmiast bez pobierania modelu). */
export function startDictation({ lang = 'pl-PL', onText, onEnd, onError } = {}) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!SR) {
    onError?.('Twoja przeglądarka nie obsługuje dyktowania mikrofonem (SpeechRecognition).');
    return null;
  }
  const rec = new SR();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  let finalText = '';
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const tr = ev.results[i][0]?.transcript || '';
      if (ev.results[i].isFinal) finalText += (finalText ? '\n' : '') + tr.trim();
      else interim += tr;
    }
    onText?.(finalText, interim.trim());
  };
  rec.onerror = (e) => onError?.(e?.error === 'not-allowed' ? 'Brak dostępu do mikrofonu.' : `Błąd dyktowania: ${e?.error || 'nieznany'}`);
  rec.onend = () => onEnd?.(finalText);
  rec.start();
  return () => { try { rec.stop(); } catch { /* pomiń */ } };
}
