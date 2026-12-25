// lyricsAlign.js — „Mam tekst”: wklejony, poprawny tekst dopasowany do nagrania co do słowa.
// 1) głos oddzielony od instrumentów (vocalSep.js), 2) Whisper z czasami słów → zgrubne położenie wersów,
// 3) wymuszone dopasowanie fonetyczne (model MMS, CTC) w oknie ±2,5 s wokół zgrubnego położenia → dokładny czas słów,
// 4) akordy z nagrania nad słowami, które padają w chwili zmiany akordu.
// Model MMS-300m forced aligner (Meta, ONNX q4, ok. 240 MB), licencja CC BY-NC 4.0: tylko do użytku niekomercyjnego.

import { gentleThreads, breathe, checkAbort } from './vocalSep.js';
import { translit, lyricsStructure, parseLyrics, alignLyricsToWords, chordLinesFromTiming, transcribeAudioWhisper, resampleTo16k } from './lyricsTranscribe.js';

export const ALIGN_MODEL_URL = 'https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/onnx/model_q4.onnx';
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const CACHE = 'improvizator-modele';
const VOCAB = { "'": 28, a: 4, b: 20, c: 23, d: 16, e: 6, f: 27, g: 17, h: 18, i: 5, j: 25, k: 14, l: 15, m: 13, n: 7, o: 8, p: 21, q: 29, r: 12, s: 11, t: 10, u: 9, v: 24, w: 22, x: 30, y: 19, z: 26 };
const FPS = 50; const BAND = 2.5; const TRUST = 1.5; const STAR_PEN = 2.0;

/** Język wklejonego tekstu: polskie znaki i częste słowa przeciw angielskim. */
export function detectLyricsLanguage(text) {
  const cyr = (String(text).match(/[а-яіїєґ]/gi) || []).length; const lat = (String(text).match(/[a-ząćęłńóśźż]/gi) || []).length;
  if (cyr > lat) return 'ukrainian';
  // ukraiński zapisany polskimi literami (Dobryj weczir… radujsja): końcówki -sja, -yj i typowe słowa
  const low = String(text).toLowerCase();
  const uk = (low.match(/\b\p{L}+sja\b|\b\p{L}+yj\b|\b(oj|wse|wsja|chaj|namy|toj|tebe|try|jak|szczo|ne|ty|sława|hospod\p{L}*)\b/gu) || []).length;
  const plw = (low.match(/\b(się|jest|nie|że|czy|tylko|bo|nas|nam|mnie|cię)\b/gu) || []).length;
  if (uk >= 3 && uk > plw * 1.5) return 'ukrainian';
  const t = ` ${String(text).toLowerCase().replace(/[^a-ząćęłńóśźż' ]+/g, ' ')} `;
  const count = (words) => words.reduce((n, w) => n + (t.split(` ${w} `).length - 1), 0);
  const pl = (t.match(/[ąćęłńóśźż]/g) || []).length * 0.5
    + count(['i', 'w', 'z', 'na', 'nie', 'się', 'jest', 'to', 'ty', 'mnie', 'mi', 'cię', 'ci', 'mój', 'twój', 'jak', 'że', 'bo', 'o', 'do', 'pan', 'panie', 'bóg', 'boże', 'chwała', 'ja', 'my', 'nas', 'nam', 'tylko', 'tak']);
  const en = count(['the', 'you', 'and', 'i', 'is', 'my', 'your', 'of', 'to', 'in', 'lord', 'god', 'we', 'are', 'all', 'for', 'be', 'will', 'me', 'it', 'on', 'with', 'love', 'oh', 'name', 'praise', 'holy', 'who', 'that']);
  return en > pl * 1.2 ? 'english' : 'polish';
}

/** Zapis słowa literami modelu (polskie znaki bez ogonków, ł → l). */
export function romanize(w) {
  return translit(w).replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split('').filter((c) => c in VOCAB).join('');
}

/**
 * Wymuszone dopasowanie CTC w paśmie: emisje logarytmiczne E (T×31, wiersz po wierszu), słowa i zgrubne czasy.
 * Między słowami stan „przerwy” przyjmuje ciszę, muzykę albo nieznany śpiew. Zwraca [{s, e}] w sekundach albo null.
 */
export function ctcAlignBanded(E, T, words, est) {
  const K = 31;
  const st = []; // [token (-1 pusty w słowie, -2 przerwa), indeks słowa]
  st.push([-2, -1]);
  words.forEach((w, wi) => {
    const r = romanize(w);
    for (let k = 0; k < r.length; k++) { if (k) st.push([-1, wi]); st.push([VOCAB[r[k]], wi]); }
    st.push([-2, wi]);
  });
  const S = st.length;
  // okna dozwolonych ramek dla stanów (monotoniczne)
  const A = new Int32Array(S); const Bw = new Int32Array(S);
  const wa = (wi) => Math.max(0, Math.floor((est[wi].s - BAND) * FPS)); const wb = (wi) => Math.min(T - 1, Math.ceil((est[wi].e + BAND) * FPS));
  for (let s = 0; s < S; s++) {
    const [tk, wi] = st[s];
    if (tk !== -2) { A[s] = wa(wi); Bw[s] = wb(wi); }
    else { A[s] = wi < 0 ? 0 : wa(wi); Bw[s] = wi + 1 < words.length ? wb(wi + 1) : T - 1; }
  }
  for (let s = 1; s < S; s++) A[s] = Math.max(A[s], A[s - 1]);
  for (let s = S - 2; s >= 0; s--) Bw[s] = Math.min(Bw[s], Bw[s + 1]);
  for (let s = 0; s < S; s++) if (Bw[s] < A[s]) Bw[s] = A[s];
  const can2 = new Uint8Array(S);
  for (let s = 2; s < S; s++) {
    const a = st[s][0]; const b = st[s - 2][0];
    if (a >= 0 && b >= 0 && (a !== b || st[s - 1][0] === -2)) can2[s] = 1;
  }
  const emit = (t, s) => {
    const tk = st[s][0]; const row = t * K;
    if (tk >= 0) return E[row + tk];
    if (tk === -1) return E[row];
    let mx = -Infinity; for (let k = 1; k < K; k++) if (E[row + k] > mx) mx = E[row + k];
    return Math.max(E[row], mx - STAR_PEN);
  };
  const NEG = -1e30;
  let D = new Float64Array(S).fill(NEG); let N2 = new Float64Array(S).fill(NEG);
  const bps = []; const los = [];
  let lo = 0; let hi = 0;
  const range = (t) => { while (lo < S - 1 && Bw[lo] < t) lo++; while (hi < S - 1 && A[hi + 1] <= t) hi++; };
  range(0);
  for (let s = lo; s <= Math.min(hi, 1); s++) D[s] = emit(0, s);
  bps.push(new Uint8Array(hi - lo + 1)); los.push(lo);
  for (let t = 1; t < T; t++) {
    const plo = lo; const phi = hi;
    range(t);
    const bp = new Uint8Array(hi - lo + 1);
    for (let s = lo; s <= hi; s++) {
      const a = s >= plo && s <= phi ? D[s] : NEG;
      const b = s - 1 >= plo && s - 1 <= phi ? D[s - 1] : NEG;
      const c = can2[s] && s - 2 >= plo && s - 2 <= phi ? D[s - 2] : NEG;
      let best = a; let k = 0;
      if (b > best) { best = b; k = 1; }
      if (c > best) { best = c; k = 2; }
      N2[s] = best <= NEG / 2 ? NEG : best + emit(t, s); bp[s - lo] = k;
    }
    // odczyty poprzedniej ramki są ograniczone do [plo, phi], więc stare wartości poza zakresem nie przeszkadzają
    const tmp = D; D = N2; N2 = tmp;
    bps.push(bp); los.push(lo);
  }
  const fin = (q) => (q >= lo && q <= hi ? D[q] : NEG);
  let s = fin(S - 1) >= fin(S - 2) ? S - 1 : S - 2;
  if (!(fin(s) > NEG / 2)) return null;
  const ws = new Array(words.length).fill(-1); const we = new Array(words.length).fill(-1);
  for (let t = T - 1; t >= 0; t--) {
    const [tk, wi] = st[s];
    if (tk !== -2 && wi >= 0) { if (we[wi] < 0) we[wi] = t; ws[wi] = t; }
    s -= bps[t][s - los[t]];
  }
  return words.map((_, i) => (ws[i] >= 0 ? { s: ws[i] / FPS, e: (we[i] + 1) / FPS } : null));
}

/**
 * Sekcje utworu według tekstu: każda sekcja (zwrotka, refren…) zaczyna się w takcie, w którym pada jej
 * pierwsze słowo (słowo w końcówce taktu to przedtakt – sekcja od następnego taktu). Takty przed
 * pierwszym słowem to Intro, po ostatnim – Outro, dłuższa przerwa bez śpiewu – Przejście.
 */
export function sectionsFromLyrics(struct, lineTimes, barTiming) {
  if (!struct.length || !barTiming?.length) return null;
  const barAt = (t) => { let i = barTiming.findIndex((b) => t < b.t1); if (i < 0) i = barTiming.length - 1; const b = barTiming[i]; return (t - b.t0) / Math.max(0.01, b.t1 - b.t0) > 0.6 && i + 1 < barTiming.length ? i + 1 : i; };
  // początek i koniec śpiewu każdej sekcji
  let li = 0; const spans = [];
  for (const sec of struct) {
    const ts = lineTimes.slice(li, li + sec.lines.length); li += sec.lines.length;
    const s0 = ts.find((x) => x.start != null)?.start; const e0 = [...ts].reverse().find((x) => x.end != null)?.end;
    if (s0 == null) return null;
    spans.push({ name: sec.name, start: s0, end: e0 ?? s0 + 2, lines: ts.map((x) => x.text) });
  }
  const out = [];
  const push = (name, b0, b1, lines = []) => {
    if (b1 <= b0) return;
    const bs = barTiming.slice(b0, b1);
    const chords = [...new Set(bs.flatMap((b) => b.chords))];
    out.push({ name, repeat: 1, chords, bars: `| ${bs.map((b) => b.chords.join(' ')).join(' | ')} |`, barInfo: bs.map((b) => ({ chords: b.chords, conf: b.conf, alts: b.alts })), startSec: bs[0].t0, endSec: bs[bs.length - 1].t1, lines });
  };
  const starts = spans.map((sp) => barAt(sp.start));
  for (let i = 1; i < starts.length; i++) if (starts[i] <= starts[i - 1]) starts[i] = starts[i - 1] + 1;
  if (starts[0] >= 2) push('Intro', 0, starts[0]);
  for (let i = 0; i < spans.length; i++) {
    const endSing = Math.min(barTiming.length, barAt(spans[i].end) + 1);
    const next = i + 1 < spans.length ? starts[i + 1] : barTiming.length;
    const gap = next - endSing;
    // przerwa bez śpiewu ≥ 4 takty to osobna część instrumentalna
    if (gap >= 4) { push(spans[i].name, starts[i], endSing, spans[i].lines); push(i + 1 < spans.length ? 'Przejście' : 'Outro', endSing, next); }
    else push(spans[i].name, starts[i], next, spans[i].lines);
  }
  return out.filter((s) => s.bars !== '|  |');
}

async function fetchCached(url, onProgress) {
  let cache = null;
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch { /* bez pamięci podręcznej */ }
  const res = await fetch(url);
  if (!res.ok) throw new Error('Nie udało się pobrać modelu dopasowania tekstu.');
  const total = Number(res.headers.get('content-length')) || 241e6;
  const reader = res.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(Math.min(1, got / total)); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  try { await cache?.put(url, new Response(buf)); } catch { /* pomiń */ }
  return buf;
}

let ORT = null; let SESS = null;
async function alignSession(onProgress) {
  if (SESS) return SESS;
  try { ORT = await import(`${ORT_CDN}ort.webgpu.min.mjs`); } catch { throw new Error('Brak internetu, nie można pobrać silnika dopasowania.'); }
  ORT.env.wasm.wasmPaths = ORT_CDN;
  ORT.env.wasm.numThreads = gentleThreads();
  const bytes = await fetchCached(ALIGN_MODEL_URL, onProgress);
  let gpu = null;
  try { gpu = globalThis.navigator?.gpu ? await navigator.gpu.requestAdapter() : null; } catch { gpu = null; }
  if (gpu) { try { SESS = await ORT.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' }); return SESS; } catch { /* zapasowo procesor */ } }
  SESS = await ORT.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return SESS;
}

/** Emisje modelu MMS (log-softmax, 50 ramek/s) dla mono 16 kHz, w oknach 30 s z 2 s kontekstu. */
async function emissions(x, onProgress, signal) {
  const sess = await alignSession((p) => onProgress?.(p * 0.3, `Pobieranie modelu dopasowania (${Math.round(p * 100)}%)…`));
  const WIN = 30 * 16000; const CTX = 2 * 16000; const K = 31;
  const T = Math.ceil((x.length / 16000) * FPS);
  const E = new Float32Array(T * K).fill(-30); for (let t = 0; t < T; t++) E[t * K] = 0;
  const steps = Math.ceil(x.length / WIN); let step = 0;
  for (let i = 0; i < x.length; i += WIN) {
    const a = Math.max(0, i - CTX); const b = Math.min(x.length, i + WIN + CTX);
    const seg = new Float32Array(b - a); let mean = 0; for (let k = a; k < b; k++) mean += x[k]; mean /= seg.length;
    let v = 0; for (let k = a; k < b; k++) v += (x[k] - mean) ** 2; const sd = Math.sqrt(v / seg.length) + 1e-7;
    for (let k = 0; k < seg.length; k++) seg[k] = (x[a + k] - mean) / sd;
    const out = await sess.run({ input_values: new ORT.Tensor('float32', seg, [1, seg.length]) });
    const lg = out.logits; const F = lg.dims[1]; const d = lg.data;
    const fps = F / (seg.length / 16000);
    const f0 = Math.round(((i - a) / 16000) * fps); const f1 = Math.min(F, f0 + Math.round((Math.min(WIN, x.length - i) / 16000) * fps));
    const t0 = Math.round((i / 16000) * FPS);
    for (let f = f0; f < f1; f++) {
      const t = t0 + (f - f0); if (t >= T) break;
      let mx = -Infinity; for (let k = 0; k < K; k++) mx = Math.max(mx, d[f * K + k]);
      let z = 0; for (let k = 0; k < K; k++) z += Math.exp(d[f * K + k] - mx);
      const lz = mx + Math.log(z);
      for (let k = 0; k < K; k++) E[t * K + k] = d[f * K + k] - lz;
    }
    step++; onProgress?.(0.3 + 0.7 * (step / steps), 'Dopasowywanie słów do nagrania…');
    await breathe(40);
    checkAbort(signal);
  }
  return { E, T };
}

/**
 * Pełne dopasowanie wklejonego tekstu do nagrania.
 * Zwraca { perSection: [[wers z akordami]], matched, words } – perSection w formacie jak alignChunksToSections.
 */
export async function alignPastedLyrics(channels, sampleRate, text, {
  language = 'polish', separate = true, modelId = 'onnx-community/whisper-large-v3-turbo_timestamped',
  sectionTiming = [], chordEvents = [], barTiming = null, onProgress = null, signal = null,
} = {}) {
  // budowa z tekstu (zwrotki, refren, bridge); wersy w kolejności śpiewania
  const struct = lyricsStructure(text);
  const lines = struct.length ? struct.flatMap((x) => x.lines).map((l) => ({ text: l, words: l.split(/\s+/).filter(Boolean).map((w) => ({ w })) })) : parseLyrics(text);
  if (!lines.length) throw new Error('Wklej tekst piosenki.');
  if (language === 'auto') language = detectLyricsLanguage(text);
  let ch = channels; let sr = sampleRate;
  if (separate) {
    const { separateVocals } = await import('./vocalSep.js');
    const v = await separateVocals(channels, sampleRate, { signal, onProgress: (f, l) => onProgress?.(Math.round(2 + f * 33), l) });
    ch = [v.pcm]; sr = v.sampleRate;
  }
  // zgrubnie: Whisper z czasami słów
  const tr = await transcribeAudioWhisper(ch, sr, {
    modelId, language, wordTimestamps: true, signal,
    onProgress: (p, l) => onProgress?.(Math.round(35 + p * 0.35), l),
  });
  const rec = (tr.words || []).map((w) => ({ w: w.text, s: w.timestamp[0], e: w.timestamp[1] ?? w.timestamp[0] + 0.3 }));
  const coarse = alignLyricsToWords(lines, rec);
  const flat = coarse.lines.flatMap((l) => l.words);
  // monotoniczne zgrubne czasy
  let last = 0; for (const w of flat) { w.s = Math.max(last, w.s ?? last); w.e = Math.max(w.s + 0.05, w.e ?? w.s + 0.3); last = w.s; }
  // dokładnie: dopasowanie fonetyczne w paśmie
  let fine = null;
  try {
    const x = resampleTo16k(ch, sr);
    const { E, T } = await emissions(x, (f, l) => onProgress?.(Math.round(70 + f * 26), l), signal);
    const idx = flat.map((w, i) => (romanize(w.w) ? i : -1)).filter((i) => i >= 0);
    const res = ctcAlignBanded(E, T, idx.map((i) => flat[i].w), idx.map((i) => flat[i]));
    if (res) { fine = new Array(flat.length).fill(null); idx.forEach((i, k) => { fine[i] = res[k]; }); }
  } catch (e) { if (e?.name === 'AbortError') throw e; if (globalThis.__dbg) console.warn('ctc', e); }
  flat.forEach((w, i) => {
    const f = fine?.[i];
    // słowo wyraźnie rozpoznane przez Whisper, a dopasowanie odskakuje daleko – zostaje czas z Whispera
    if (f && !(w.m && Math.abs(f.s - w.s) > TRUST)) { w.s = f.s; w.e = f.e; }
  });
  onProgress?.(97, 'Akordy nad słowami…');
  const withChords = chordLinesFromTiming(coarse.lines, chordEvents);
  const perSection = sectionTiming.length ? sectionTiming.map(() => []) : [[]];
  for (const l of withChords) {
    let k = sectionTiming.findIndex((s) => l.start >= s.startSec - 0.5 && l.start < s.endSec);
    if (k < 0) k = sectionTiming.length ? (l.start < sectionTiming[0].startSec ? 0 : sectionTiming.length - 1) : 0;
    // ten sam wers śpiewany ponownie w powtórce sekcji – nie dubluj
    if (!perSection[k].some((x) => x.replace(/\[[^\]]*\]/g, '') === l.text.replace(/\[[^\]]*\]/g, ''))) perSection[k].push(l.text);
  }
  // sekcje utworu według tekstu (gdy tekst ma wyraźną budowę i znamy takty)
  let sections = null;
  if (struct.length >= 2 && barTiming?.length) {
    const lineTimes = coarse.lines.map((l, i) => {
      const ws = l.words.filter((w) => Number.isFinite(w.s));
      return { text: withChords[i]?.text ?? l.text, start: ws.length ? ws[0].s : null, end: ws.length ? ws[ws.length - 1].e : null };
    });
    sections = sectionsFromLyrics(struct, lineTimes, barTiming);
  }
  onProgress?.(100, 'Gotowe.');
  return { perSection, sections, structure: struct.map((x) => x.name), matched: coarse.matched, words: flat, usedFine: !!fine, language };
}
export const _emissions = emissions;
