// audioAnalyze.js — silnik DSP rozpoznawania utworu z nagrania audio (MP3/WAV/M4A/OGG) w 100% lokalnie.
// Rozpoznaje:
//  1) Tempo (BPM), siatkę uderzeń i metrum (4/4, 3/4, 6/8) z obwiedni transjentów (spectral flux + tempogram).
//  2) Strojenie (odchyłka od A4=440 Hz), chromagram harmoniczny (HPCP) oraz osobny chromagram basu (50–200 Hz).
//  3) Tonację utworu (profile Temperleya + kadencje basu).
//  4) Akordy (Viterbi HMM: dur, moll, 7, maj7, m7, sus4, sus2, dim + basy łamane np. D/F#, G/B) oraz główne akordy.
//  5) Podział na takty i sekcje utworu (Intro, Zwrotka, Refren, Bridge, Outro) wg powtarzalności i energii.
//  6) Linię melodyczną / improwizację (harmonic salience) → gotowa tabulatura na gitarę (Part / tabSVG) oraz zapis/tab na pianino (LH + RH).

import {
  chordTones, scaleNotes, noteToPc, keyPrefersFlats, capoOptions, formatChord, detectKey,
} from '../src/lib/chordTools.js';
import { stringMidis, leftHandVoicing, noteLabel } from './instruments.js';
import { TUNINGS } from './store.js';
import { boxWindow } from './coach.js';
import { sectionSpans, sectionLength } from './parts.js';
import { normalizeSong } from './importer.js';

const PC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const pcName = (pc, flats = false) => (flats ? PC_FLAT : PC_SHARP)[((pc % 12) + 12) % 12];

/* ───────────── 1. Szybka transformata Fouriera (Radix-2 Cooley-Tukey) ───────────── */

const FFT_CACHE = new Map();
function fftTables(n) {
  let t = FFT_CACHE.get(n);
  if (t) return t;
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i; let r = 0;
    for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    const a = (-2 * Math.PI * i) / n;
    cos[i] = Math.cos(a);
    sin[i] = Math.sin(a);
  }
  const hann = new Float32Array(n);
  for (let i = 0; i < n; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  t = { rev, cos, sin, hann };
  FFT_CACHE.set(n, t);
  return t;
}

export function fftRadix2(re, im) {
  const n = re.length;
  const { rev, cos, sin } = fftTables(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const l = i + j + half;
        const c = cos[k]; const s = sin[k];
        const tre = re[l] * c - im[l] * s;
        const tim = re[l] * s + im[l] * c;
        re[l] = re[i + j] - tre;
        im[l] = im[i + j] - tim;
        re[i + j] += tre;
        im[i + j] += tim;
      }
    }
  }
}

/* ───────────── 2. Przygotowanie sygnału (mono, 22050 Hz, normalizacja, przycięcie ciszy) ───────────── */

export function prepareMono(channels, srcRate, targetRate = 22050) {
  const list = Array.isArray(channels) ? channels : [channels];
  const srcLen = list[0]?.length || 0;
  if (!srcLen) return { mono: new Float32Array(0), sr: targetRate, offsetSec: 0 };

  const raw = new Float32Array(srcLen);
  const inv = 1 / list.length;
  for (let c = 0; c < list.length; c++) {
    const ch = list[c];
    for (let i = 0; i < srcLen; i++) raw[i] += ch[i] * inv;
  }

  let resampled = raw;
  let sr = srcRate;
  if (srcRate > targetRate + 100) {
    const ratio = srcRate / targetRate;
    const outLen = Math.floor(srcLen / ratio);
    resampled = new Float32Array(outLen);
    const win = Math.max(1, Math.round(ratio));
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(srcLen, start + win);
      let sum = 0;
      for (let j = start; j < end; j++) sum += raw[j];
      resampled[i] = sum / Math.max(1, end - start);
    }
    sr = targetRate;
  }

  let peak = 0;
  for (let i = 0; i < resampled.length; i++) {
    const a = Math.abs(resampled[i]);
    if (a > peak) peak = a;
  }
  if (peak < 1e-6) return { mono: resampled, sr, offsetSec: 0 };
  const gain = 1 / peak;
  for (let i = 0; i < resampled.length; i++) resampled[i] *= gain;

  // Przytnij początkową i końcową ciszę (z marginesem 0.05 s)
  const thr = 0.02;
  let s0 = 0; let s1 = resampled.length - 1;
  while (s0 < resampled.length && Math.abs(resampled[s0]) < thr) s0++;
  while (s1 > s0 && Math.abs(resampled[s1]) < thr) s1--;
  const pad = Math.floor(sr * 0.05);
  s0 = Math.max(0, s0 - pad);
  s1 = Math.min(resampled.length, s1 + pad + 1);
  return { mono: resampled.subarray(s0, s1), sr, offsetSec: s0 / sr };
}

/* ───────────── 3. Ekstrakcja cech widmowych (Onsets, HPCP Chroma, Bass Chroma, Lead Pitch) ───────────── */

function estimateTuningCents(mags, sr, nFft) {
  const bins = new Float32Array(100);
  const kMin = Math.max(2, Math.floor((140 * nFft) / sr));
  const kMax = Math.min(mags.length - 2, Math.ceil((1600 * nFft) / sr));
  for (let k = kMin; k < kMax; k++) {
    const v = mags[k];
    if (v <= mags[k - 1] || v <= mags[k + 1] || v < 0.05) continue;
    const denom = mags[k - 1] - 2 * v + mags[k + 1];
    const delta = denom ? 0.5 * (mags[k - 1] - mags[k + 1]) / denom : 0;
    const freq = ((k + delta) * sr) / nFft;
    const midi = 69 + 12 * Math.log2(freq / 440);
    const dev = midi - Math.round(midi); // [-0.5, 0.5]
    const idx = Math.max(0, Math.min(99, Math.floor((dev + 0.5) * 100)));
    bins[idx] += v;
  }
  let best = 50; let bestV = 0;
  for (let i = 0; i < 100; i++) {
    if (bins[i] > bestV) { bestV = bins[i]; best = i; }
  }
  return bestV > 0 ? (best - 50) : 0;
}

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

async function extractFeatures(mono, sr, onProgress, { melody = false } = {}) {
  const len = mono.length;
  // A) Obwiednia transjentów (N=1024, hop=256)
  const nOn = 1024; const hOn = 256;
  const nOnFrames = Math.max(1, Math.floor((len - nOn) / hOn) + 1);
  const onsetEnv = new Float32Array(nOnFrames);
  const bassOnset = new Float32Array(nOnFrames);
  const reOn = new Float32Array(nOn);
  const imOn = new Float32Array(nOn);
  const prevMag = new Float32Array(nOn / 2);
  const { hann: hannOn } = fftTables(nOn);
  const kOnMin = Math.max(1, Math.floor((55 * nOn) / sr));
  const kOnBass = Math.min(nOn / 2 - 1, Math.ceil((220 * nOn) / sr));
  const kOnMax = Math.min(nOn / 2 - 1, Math.ceil((7500 * nOn) / sr));

  for (let f = 0; f < nOnFrames; f++) {
    const off = f * hOn;
    for (let i = 0; i < nOn; i++) {
      reOn[i] = (off + i < len ? mono[off + i] : 0) * hannOn[i];
      imOn[i] = 0;
    }
    fftRadix2(reOn, imOn);
    let flux = 0; let bFlux = 0;
    for (let k = kOnMin; k <= kOnMax; k++) {
      const mag = Math.log1p(12 * Math.hypot(reOn[k], imOn[k]));
      const d = mag - prevMag[k];
      if (d > 0) {
        flux += d;
        if (k <= kOnBass) bFlux += d;
      }
      prevMag[k] = mag;
    }
    onsetEnv[f] = flux;
    bassOnset[f] = bFlux;
    if ((f & 511) === 511) await yieldUI();
  }
  // Odejmij lokalną średnią, żeby uwydatnić wyraźne uderzenia
  const cleanOnset = (arr) => {
    const out = new Float32Array(arr.length);
    const w = 12;
    let mx = 1e-6;
    for (let i = 0; i < arr.length; i++) {
      let sum = 0; let cnt = 0;
      for (let j = Math.max(0, i - w); j <= Math.min(arr.length - 1, i + w); j++) { sum += arr[j]; cnt++; }
      const v = Math.max(0, arr[i] - (sum / cnt) * 1.05);
      out[i] = v;
      if (v > mx) mx = v;
    }
    for (let i = 0; i < out.length; i++) out[i] /= mx;
    return out;
  };
  const normOnset = cleanOnset(onsetEnv);
  const normBassOnset = cleanOnset(bassOnset);
  onProgress?.(28, 'Analiza widma, tonacji i basu…');

  // B) Wysokorozdzielcze STFT (N=4096, hop=1024 → ~5.38 Hz / bin, ~46 ms / ramka)
  const nFft = 4096; const hop = 1024;
  const nFrames = Math.max(1, Math.floor((len - nFft) / hop) + 1);
  const { hann } = fftTables(nFft);
  const re = new Float32Array(nFft);
  const im = new Float32Array(nFft);
  const mag = new Float32Array(nFft / 2);
  const avgMag = new Float32Array(nFft / 2);

  // Szybka estymacja strojenia z co 10. ramki
  for (let f = 0; f < nFrames; f += Math.max(1, Math.floor(nFrames / 40))) {
    const off = f * hop;
    for (let i = 0; i < nFft; i++) { re[i] = (off + i < len ? mono[off + i] : 0) * hann[i]; im[i] = 0; }
    fftRadix2(re, im);
    for (let k = 1; k < nFft / 2; k++) avgMag[k] += Math.hypot(re[k], im[k]);
  }
  const tuningCents = estimateTuningCents(avgMag, sr, nFft);
  const refA4 = 440 * Math.pow(2, tuningCents / 1200);

  // Prekalkuluj mapowanie binów FFT → MIDI & wagi kosinusowe HPCP
  const kBassMin = Math.max(1, Math.floor((48 * nFft) / sr));
  const kBassMax = Math.min(nFft / 2 - 2, Math.ceil((210 * nFft) / sr));
  const kChromaMin = Math.max(1, Math.floor((82 * nFft) / sr));
  const kChromaMax = Math.min(nFft / 2 - 2, Math.ceil((3600 * nFft) / sr));
  const binMidi = new Float32Array(nFft / 2);
  for (let k = 1; k < nFft / 2; k++) binMidi[k] = 69 + 12 * Math.log2((k * sr) / (nFft * refA4));

  const chromas = new Array(nFrames);
  const bassChromas = new Array(nFrames);
  const rms = new Float32Array(nFrames);
  const leadMidi = new Int16Array(nFrames);
  const leadConf = new Float32Array(nFrames);

  // Tablica binów dla nut melodii/improwizacji MIDI 52 (E3) .. 88 (E6) i ich 4 składowych harmonicznych
  const leadMin = 52; const leadMax = 88;
  const leadBins = [];
  for (let m = leadMin; m <= leadMax; m++) {
    const f0 = refA4 * Math.pow(2, (m - 69) / 12);
    const hs = [];
    for (let h = 1; h <= 4; h++) {
      const k = Math.round((f0 * h * nFft) / sr);
      if (k > 1 && k < nFft / 2 - 2) hs.push([k, 1 / Math.pow(h, 0.72)]);
    }
    leadBins.push({ m, hs });
  }

  // Chromagram główny (HPCP 82–3600 Hz): szczyty widma powyżej progu, kompresja potęgowa
  const mainChroma = (mg, ch) => {
    let mx = 0;
    for (let k = kChromaMin; k <= kChromaMax; k++) if (mg[k] > mx) mx = mg[k];
    const thr = mx * Math.pow(10, -PEAK_DB / 20);
    for (let k = kChromaMin; k <= kChromaMax; k++) {
      const v = mg[k];
      if (v < thr || v <= mg[k - 1] || v < mg[k + 1]) continue;
      const denom = mg[k - 1] - 2 * v + mg[k + 1];
      const delta = denom ? Math.max(-0.5, Math.min(0.5, 0.5 * (mg[k - 1] - mg[k + 1]) / denom)) : 0;
      const freq = ((k + delta) * sr) / nFft;
      const mVal = 69 + 12 * Math.log2(freq / refA4);
      const near = Math.round(mVal);
      const dist = Math.abs(mVal - near);
      if (dist <= 0.45) {
        const w = Math.cos((dist / 0.45) * (Math.PI / 2));
        const freqWeight = freq > 1800 ? 0.6 : freq < 130 ? 0.85 : 1.0;
        ch[((near % 12) + 12) % 12] += Math.pow(v, POW) * w * w * freqWeight;
      }
    }
  };
  const FO = globalThis.__featOpts || {};
  const HPSS = FO.hpss ?? true;        // oddziel perkusję (mediana w czasie vs w częstotliwości)
  const PEAK_DB = FO.peakDb ?? 30;     // pomijaj szczyty słabsze o więcej niż tyle dB od najsilniejszego w ramce
  const POW = FO.pow ?? 0.5;           // kompresja amplitudy (0.5 = pierwiastek)
  const nKeep = kChromaMax + 2;
  // Bas z dłuższego okna (16384 próbek ≈ 0,74 s, prążek 1,35 Hz): przy 55 Hz półton ma 3,3 Hz,
  // więc krótkie okno zlewa sąsiednie dźwięki basu. Liczone co drugą ramkę.
  const LONG_BASS = FO.longBass ?? true;
  const nL = 16384; const hannL = LONG_BASS ? fftTables(nL).hann : null;
  const reL = LONG_BASS ? new Float32Array(nL) : null; const imL = LONG_BASS ? new Float32Array(nL) : null;
  const kLmin = Math.floor((40 * nL) / sr); const kLmax = Math.ceil((220 * nL) / sr);
  const nbL = kLmax - kLmin + 3; // prążki kLmin-1 … kLmax+1
  const nHalf = Math.ceil(nFrames / 2);
  const bassStore = LONG_BASS ? new Float32Array(nHalf * nbL) : null;
  const longBassMag = (center, row) => {
    const st = center - nL / 2;
    for (let i = 0; i < nL; i++) { const j = st + i; reL[i] = (j >= 0 && j < len ? mono[j] : 0) * hannL[i]; imL[i] = 0; }
    fftRadix2(reL, imL);
    for (let b = 0; b < nbL; b++) { const k = kLmin - 1 + b; bassStore[row * nbL + b] = Math.hypot(reL[k], imL[k]) * (4096 / nL); }
  };
  // Chroma basu z widma po odjęciu stałego szumu (mediana w czasie dla każdego prążka):
  // dudnienie mikrofonu czy pomieszczenia nie udaje basu, liczą się dźwięki, które się wybijają
  const bassFromStore = (row, floor, out) => {
    out.fill(0);
    const v = (b) => Math.max(0, bassStore[row * nbL + b] - 1.3 * floor[b]);
    for (let b = 1; b < nbL - 1; b++) {
      const cur = v(b); const prev = v(b - 1); const next = v(b + 1);
      if (cur <= 0 || cur <= prev || cur < next) continue;
      const den = prev - 2 * cur + next;
      const dl = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (prev - next) / den)) : 0;
      const fq = ((kLmin - 1 + b + dl) * sr) / nL;
      const mVal = 69 + 12 * Math.log2(fq / refA4); const near = Math.round(mVal); const dist = Math.abs(mVal - near);
      if (dist > 0.4) continue;
      const w = Math.cos((dist / 0.4) * (Math.PI / 2));
      const low = Math.pow(Math.min(1, 80 / fq), 0.9);
      out[((near % 12) + 12) % 12] += Math.log1p(8 * cur) * w * w * low;
    }
  };
  const magStore = HPSS ? new Float32Array(nFrames * nKeep) : null;

  for (let f = 0; f < nFrames; f++) {
    const off = f * hop;
    let eSum = 0;
    for (let i = 0; i < nFft; i++) {
      const s = off + i < len ? mono[off + i] : 0;
      eSum += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(eSum / nFft);
    fftRadix2(re, im);
    for (let k = 0; k < nFft / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    if (magStore) magStore.set(mag.subarray(0, nKeep), f * nKeep);

    const ch = new Float32Array(12);
    const bch = new Float32Array(12);

    // Chromagram basowy (50–210 Hz) – szczyty widmowe
    if (LONG_BASS && (f & 1) === 0) longBassMag(off + nFft / 2, f >> 1);
    for (let k = LONG_BASS ? kBassMax + 1 : kBassMin; k <= kBassMax; k++) {
      const v = mag[k];
      if (v <= mag[k - 1] || v < mag[k + 1]) continue;
      // dokładna częstotliwość szczytu (interpolacja paraboliczna) – w basie bin FFT jest szerszy niż półton
      const den = mag[k - 1] - 2 * v + mag[k + 1];
      const dl = den ? Math.max(-0.5, Math.min(0.5, 0.5 * (mag[k - 1] - mag[k + 1]) / den)) : 0;
      const fq = ((k + dl) * sr) / nFft;
      const mVal = 69 + 12 * Math.log2(fq / refA4);
      const near = Math.round(mVal);
      const dist = Math.abs(mVal - near);
      if (dist <= 0.48) {
        const w = Math.cos(dist * Math.PI);
        // bas to najniższy dźwięk: wyższe szczyty to często alikwoty (kwinta = 3. harmoniczna), więc ważą mniej
        const low = Math.pow(Math.min(1, 80 / fq), 0.9);
        bch[((near % 12) + 12) % 12] += Math.log1p(8 * v) * w * w * low;
      }
    }

    if (!HPSS) mainChroma(mag, ch);
    // (przy HPSS chroma główna liczona jest w drugim przebiegu, z widma bez perkusji)

    // Normalizacja L2
    let cNorm = 0; let bNorm = 0;
    for (let i = 0; i < 12; i++) { cNorm += ch[i] * ch[i]; bNorm += bch[i] * bch[i]; }
    if (cNorm > 1e-8) { const inv = 1 / Math.sqrt(cNorm); for (let i = 0; i < 12; i++) ch[i] *= inv; }
    if (bNorm > 1e-8) { const inv = 1 / Math.sqrt(bNorm); for (let i = 0; i < 12; i++) bch[i] *= inv; }
    chromas[f] = ch;
    bassChromas[f] = bch;

    // Ekstrakcja dominującej melodii / improwizacji (salience w rejestrze E3–E6) – tylko na życzenie
    if (melody) {
    let bestM = 0; let bestScore = 0; let secondScore = 0; let sumScore = 0;
    for (let idx = 0; idx < leadBins.length; idx++) {
      const { m, hs } = leadBins[idx];
      let sc = 0;
      for (let h = 0; h < hs.length; h++) {
        const [kb, wh] = hs[h];
        const peakH = Math.max(mag[kb - 1], mag[kb], mag[kb + 1]);
        sc += Math.log1p(14 * peakH) * wh;
      }
      // Delikatna preferencja rejestru śpiewu / solówki (G3–C6)
      if (m >= 55 && m <= 84) sc *= 1.06;
      sumScore += sc;
      if (sc > bestScore) { secondScore = bestScore; bestScore = sc; bestM = m; }
      else if (sc > secondScore) secondScore = sc;
    }
    const meanScore = sumScore / Math.max(1, leadBins.length);
    const prominence = meanScore > 1e-5 ? (bestScore - meanScore) / (meanScore + 0.5) : 0;
    leadMidi[f] = bestM;
    leadConf[f] = rms[f] > 0.025 ? Math.max(0, prominence) : 0;
    }

    if ((f & 127) === 127) {
      onProgress?.(28 + Math.round((f / nFrames) * 32), melody ? 'Analiza widma, tonacji i melodii…' : 'Analiza widma i tonacji…');
      await yieldUI();
    }
  }

  if (LONG_BASS) {
    const floor = new Float32Array(nbL); const tmp = new Float32Array(nHalf);
    for (let b = 0; b < nbL; b++) { for (let r = 0; r < nHalf; r++) tmp[r] = bassStore[r * nbL + b]; floor[b] = tmp.slice().sort()[nHalf >> 1]; }
    const bc = new Float32Array(12);
    for (let r = 0; r < nHalf; r++) {
      bassFromStore(r, floor, bc);
      let n2 = 0; for (let i = 0; i < 12; i++) n2 += bc[i] * bc[i];
      const inv = n2 > 1e-8 ? 1 / Math.sqrt(n2) : 0;
      for (const f of [2 * r, 2 * r + 1]) { if (f >= nFrames) continue; const o = bassChromas[f]; for (let i = 0; i < 12; i++) o[i] = bc[i] * inv; }
    }
  }

  if (HPSS && nFrames > 4) {
    // Maska harmoniczna: mediana w czasie (dźwięki trwające) vs mediana w częstotliwości (uderzenia perkusji)
    const LT = 8; const LF = 8;
    const col = new Float32Array(2 * LT + 1); const row = new Float32Array(2 * LF + 1);
    const med = (arr, n) => { const a = arr.subarray(0, n).sort(); return a[n >> 1]; };
    const harm = new Float32Array(nKeep);
    for (let f = 0; f < nFrames; f++) {
      const base = f * nKeep;
      for (let k = kChromaMin - 1; k <= kChromaMax + 1; k++) {
        let n = 0;
        for (let d = -LT; d <= LT; d++) { const ff = f + d; if (ff >= 0 && ff < nFrames) col[n++] = magStore[ff * nKeep + k]; }
        const h = med(col, n);
        n = 0;
        for (let d = -LF; d <= LF; d++) { const kk = k + d; if (kk >= 0 && kk < nKeep) row[n++] = magStore[base + kk]; }
        const pc = med(row, n);
        const v = magStore[base + k];
        harm[k] = v * (h * h) / (h * h + pc * pc + 1e-12);
      }
      const ch = chromas[f];
      ch.fill(0);
      mainChroma(harm, ch);
      let cNorm = 0; for (let i = 0; i < 12; i++) cNorm += ch[i] * ch[i];
      if (cNorm > 1e-8) { const inv = 1 / Math.sqrt(cNorm); for (let i = 0; i < 12; i++) ch[i] *= inv; }
      if ((f & 127) === 127) {
        onProgress?.(60 + Math.round((f / nFrames) * 8), 'Oddzielanie perkusji…');
        await yieldUI();
      }
    }
  }

  return {
    onsetEnv: normOnset,
    bassOnset: normBassOnset,
    onsetHop: hOn,
    chromas,
    bassChromas,
    rms,
    leadMidi,
    leadConf,
    chromaHop: hop,
    tuningCents,
    durationSec: len / sr,
  };
}

/* ───────────── 4. Detekcja tempa (BPM), siatki uderzeń i metrum (4/4, 3/4, 6/8) ───────────── */

function detectTempoAndBeats(feat, sr) {
  const env = feat.onsetEnv;
  const n = env.length;
  const fps = sr / feat.onsetHop;
  const minBpm = 56; const maxBpm = 186;
  const minLag = Math.max(4, Math.floor((60 * fps) / maxBpm));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil((60 * fps) / minBpm));

  if (maxLag <= minLag + 2) {
    const bpm = 90;
    const step = 60 / bpm;
    const beats = [];
    for (let t = 0; t < feat.durationSec; t += step) beats.push(t);
    return { bpm, beats, timeSignature: '4/4', beatsPerBar: 4 };
  }

  // Autokorelacja obwiedni transjentów
  const acf = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) s += env[i] * env[i + lag];
    acf[lag] = s / Math.max(1, lim);
  }

  // Wzmocnienie harmoniczne (lag + 2*lag + 0.5*lag) + percepcyjny prior wokół ~100 BPM
  let bestLag = minLag;
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 104) / 0.52, 2));
    let score = acf[lag];
    if (lag * 2 <= maxLag) score += 0.45 * acf[lag * 2];
    const half = Math.round(lag / 2);
    if (half >= minLag) score += 0.22 * acf[half];
    score *= (0.45 + 0.55 * prior);
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }

  // Paraboliczna interpolacja lag dla precyzyjnego BPM
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = acf[bestLag - 1]; const b = acf[bestLag]; const c = acf[bestLag + 1];
    const denom = a - 2 * b + c;
    if (denom < -1e-9) refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / denom));
  }
  let bpm = Math.round((60 * fps) / refinedLag);
  if (bpm < 60) bpm *= 2;
  if (bpm > 180) bpm = Math.round(bpm / 2);
  bpm = Math.max(55, Math.min(185, bpm));

  // Dopasowanie fazy uderzenia „raz” (beat 0)
  const beatSec = 60 / bpm;
  const steps = 24;
  let bestPhase = 0; let bestPhaseScore = -1;
  for (let p = 0; p < steps; p++) {
    const ph = (p / steps) * beatSec;
    let sc = 0;
    for (let t = ph; t < feat.durationSec; t += beatSec) {
      const idx = Math.round(t * fps);
      if (idx >= 0 && idx < n) {
        const localMax = Math.max(env[Math.max(0, idx - 1)], env[idx], env[Math.min(n - 1, idx + 1)]);
        sc += localMax + 0.4 * feat.bassOnset[idx];
      }
    }
    if (sc > bestPhaseScore) { bestPhaseScore = sc; bestPhase = ph; }
  }

  // Śledzenie uderzeń programowaniem dynamicznym (Ellis 2007): siatka podąża za zespołem, który na żywo
  // przyspiesza i zwalnia. Równa siatka po kilku minutach rozjeżdża się z muzyką.
  const beats = trackBeats(env, fps, beatSec, bestPhase, feat.durationSec);

  // Detekcja metrum (4/4 vs 3/4 vs 6/8) z kontrastu zmian harmonicznych i akcentów basu
  const chromaFps = sr / feat.chromaHop;
  const beatAccent = new Float32Array(beats.length);
  for (let i = 0; i < beats.length; i++) {
    const oi = Math.min(n - 1, Math.round(beats[i] * fps));
    const ci = Math.min(feat.chromas.length - 1, Math.round(beats[i] * chromaFps));
    const prevCi = Math.max(0, ci - Math.max(1, Math.round(beatSec * chromaFps * 0.5)));
    let hDiff = 0;
    for (let k = 0; k < 12; k++) hDiff += Math.abs(feat.chromas[ci][k] - feat.chromas[prevCi][k]);
    beatAccent[i] = feat.bassOnset[oi] + 0.65 * hDiff;
  }

  const meterScore = (period) => {
    let best = 0;
    for (let off = 0; off < period; off++) {
      let strong = 0; let sn = 0; let weak = 0; let wn = 0;
      for (let i = 0; i < beatAccent.length; i++) {
        if ((i - off + period * 100) % period === 0) { strong += beatAccent[i]; sn++; }
        else { weak += beatAccent[i]; wn++; }
      }
      const diff = (strong / Math.max(1, sn)) - (weak / Math.max(1, wn));
      if (diff > best) best = diff;
    }
    return best;
  };
  const s4 = meterScore(4);
  const s3 = meterScore(3);
  let timeSignature = '4/4';
  let beatsPerBar = 4;
  if (s3 > s4 * 1.28 && s3 > 0.08) {
    if (bpm >= 112) { timeSignature = '6/8'; beatsPerBar = 6; }
    else { timeSignature = '3/4'; beatsPerBar = 3; }
  }

  // Wyrównaj początek taktu (shift 0..beatsPerBar-1), żeby zmiany akordów wypadały na „raz”
  let bestBarOff = 0; let bestBarScore = -Infinity;
  for (let off = 0; off < Math.min(beatsPerBar, beats.length); off++) {
    let sc = 0; let cnt = 0;
    for (let i = off; i < beatAccent.length; i += beatsPerBar) { sc += beatAccent[i]; cnt++; }
    sc /= Math.max(1, cnt);
    if (sc > bestBarScore) { bestBarScore = sc; bestBarOff = off; }
  }
  // Pierwszy takt: zamiast odcinać uderzenia przed „raz”, cofnij siatkę o pełne takty do początku nagrania
  // (inaczej ginie pierwszy takt utworu).
  const alignedBeats = shiftBarGrid(beats, bestBarOff, beatsPerBar);
  return { bpm, beats: alignedBeats, timeSignature, beatsPerBar };
}

/* ───────────── 5. Synchronizacja chromagramu z uderzeniami + detekcja tonacji ───────────── */

function beatSyncChroma(feat, beats, sr) {
  const chromaFps = sr / feat.chromaHop;
  const nFrames = feat.chromas.length;
  const bChroma = [];
  const bBass = [];
  const bRms = [];
  const beatDur = beats.length > 1 ? beats[1] - beats[0] : 0.6;

  for (let i = 0; i < beats.length; i++) {
    const t0 = beats[i];
    const t1 = i + 1 < beats.length ? beats[i + 1] : Math.min(feat.durationSec, t0 + beatDur);
    // Pomiń pierwsze 12% uderzenia (transjent perkusji/szarpnięcia) dla czystszej harmonii
    const f0 = Math.max(0, Math.min(nFrames - 1, Math.floor((t0 + (t1 - t0) * 0.12) * chromaFps)));
    const f1 = Math.max(f0 + 1, Math.min(nFrames, Math.ceil(t1 * chromaFps)));
    const ch = new Float32Array(12);
    const bch = new Float32Array(12);
    let e = 0; let cnt = 0;
    for (let f = f0; f < f1; f++) {
      const w = 0.25 + feat.rms[f];
      for (let k = 0; k < 12; k++) {
        ch[k] += feat.chromas[f][k] * w;
        bch[k] += feat.bassChromas[f][k] * w;
      }
      e += feat.rms[f];
      cnt++;
    }
    let cN = 0; let bN = 0;
    for (let k = 0; k < 12; k++) { cN += ch[k] * ch[k]; bN += bch[k] * bch[k]; }
    if (cN > 1e-8) { const inv = 1 / Math.sqrt(cN); for (let k = 0; k < 12; k++) ch[k] *= inv; }
    if (bN > 1e-8) { const inv = 1 / Math.sqrt(bN); for (let k = 0; k < 12; k++) bch[k] *= inv; }
    bChroma.push(ch);
    bBass.push(bch);
    bRms.push(e / Math.max(1, cnt));
  }
  return { bChroma, bBass, bRms };
}

// Profile tonacji Temperleya (rock/pop/worship)
const MAJ_PROF = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const MIN_PROF = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 3.5, 2.5];
const FLAT_MAJ_PCS = new Set([1, 3, 5, 8, 10]); // Db, Eb, F, Ab, Bb
const FLAT_MIN_PCS = new Set([0, 2, 5, 7, 10]); // Cm, Dm, Fm, Gm, Bbm

function corr(a, b) {
  let ma = 0; let mb = 0;
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0; let da = 0; let db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i] - ma; const y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return da > 1e-9 && db > 1e-9 ? num / Math.sqrt(da * db) : 0;
}

export function detectKeyFromChroma(bChroma, bBass) {
  const global = new Float32Array(12);
  const bassG = new Float32Array(12);
  const n = bChroma.length;
  for (let i = 0; i < n; i++) {
    // Pierwsze i ostatnie uderzenia mają nieco większą wagę (kadencja toniki)
    const w = (i < 8 || i >= n - 8) ? 1.5 : 1.0;
    for (let k = 0; k < 12; k++) {
      global[k] += bChroma[i][k] * w;
      bassG[k] += (bBass[i]?.[k] || 0) * w;
    }
  }
  let bMax = 1e-6;
  for (let k = 0; k < 12; k++) if (bassG[k] > bMax) bMax = bassG[k];

  const scores = [];
  for (let r = 0; r < 12; r++) {
    const rotMaj = MAJ_PROF.map((_, i) => MAJ_PROF[(i - r + 12) % 12]);
    const rotMin = MIN_PROF.map((_, i) => MIN_PROF[(i - r + 12) % 12]);
    const cadenceBonus = 0.08 * (bassG[r] / bMax);
    const majName = pcName(r, FLAT_MAJ_PCS.has(r));
    const minName = `${pcName(r, FLAT_MIN_PCS.has(r))}m`;
    scores.push({ key: majName, score: corr(global, rotMaj) + cadenceBonus, root: r, minor: false });
    scores.push({ key: minName, score: corr(global, rotMin) + cadenceBonus * 0.92, root: r, minor: true });
  }
  scores.sort((a, b) => b.score - a.score);
  const best = scores[0];
  const confidence = Math.max(0.2, Math.min(0.99, (best.score + 0.2) / 1.1));
  return {
    key: best.key,
    confidence: Math.round(confidence * 100) / 100,
    alternatives: scores.slice(1, 4).map((x) => x.key),
  };
}

/* ───────────── 6. Rozpoznawanie akordów (Viterbi HMM + basy łamane + główne akordy) ───────────── */

function buildChordTemplates(flats, mode = 'full') {
  const specs = mode === 'simple'
    ? [
      { suf: '', ivs: [[0, 1.0], [4, 0.85], [7, 0.82]], pen: 0 },
      { suf: 'm', ivs: [[0, 1.0], [3, 0.85], [7, 0.82]], pen: 0 },
    ]
    : [
      { suf: '', ivs: [[0, 1.0], [4, 0.86], [7, 0.82]], pen: 0 },
      { suf: 'm', ivs: [[0, 1.0], [3, 0.86], [7, 0.82]], pen: 0 },
      { suf: '7', ivs: [[0, 1.0], [4, 0.82], [7, 0.72], [10, 0.68]], pen: 0.055 },
      { suf: 'maj7', ivs: [[0, 1.0], [4, 0.82], [7, 0.72], [11, 0.66]], pen: 0.06 },
      { suf: 'm7', ivs: [[0, 1.0], [3, 0.82], [7, 0.72], [10, 0.66]], pen: 0.055 },
      { suf: 'sus4', ivs: [[0, 1.0], [5, 0.82], [7, 0.82]], pen: 0.06 },
      { suf: 'sus2', ivs: [[0, 1.0], [2, 0.8], [7, 0.82]], pen: 0.065 },
      { suf: 'dim', ivs: [[0, 1.0], [3, 0.85], [6, 0.85]], pen: 0.09 },
    ];

  const out = [];
  for (let r = 0; r < 12; r++) {
    const rootName = pcName(r, flats);
    for (const sp of specs) {
      const vec = new Float32Array(12);
      const tones = new Set();
      for (const [semi, w] of sp.ivs) {
        const pc = (r + semi) % 12;
        vec[pc] = w;
        tones.add(pc);
      }
      let norm = 0;
      for (let i = 0; i < 12; i++) norm += vec[i] * vec[i];
      const inv = 1 / Math.sqrt(norm);
      for (let i = 0; i < 12; i++) vec[i] *= inv;
      // Dźwięk „dodany” względem zwykłego trójdźwięku (septyma, kwarta w sus4, sekunda w sus2)
      const EXT = { '7': 10, maj7: 11, m7: 10, sus4: 5, sus2: 2 };
      const ext = EXT[sp.suf] != null ? (r + EXT[sp.suf]) % 12 : null;
      const core = ext == null ? null : [...tones].filter((pc) => pc !== ext);
      out.push({ name: `${rootName}${sp.suf}`, root: r, suf: sp.suf, vec, tones, pen: sp.pen, ext, core });
    }
  }
  return out;
}

function diatonicPrior(tpl, key) {
  const minor = /m$/.test(key);
  const tonic = noteToPc(key.replace(/m$/, ''));
  const rel = (tpl.root - tonic + 12) % 12;
  const isMin = tpl.suf === 'm' || tpl.suf === 'm7';
  const isMaj = tpl.suf === '' || tpl.suf === 'maj7' || tpl.suf === '7' || tpl.suf === 'sus4' || tpl.suf === 'sus2';
  if (!minor) {
    if ((rel === 0 || rel === 5 || rel === 7) && isMaj) return 0.075; // I, IV, V
    if ((rel === 2 || rel === 4 || rel === 9) && isMin) return 0.065; // ii, iii, vi
    if ((rel === 10 || rel === 2) && isMaj) return 0.03;              // bVII, II (pożyczone)
    if (rel === 5 && isMin) return 0.025;                             // iv
  } else {
    if ((rel === 0 || rel === 5 || rel === 7) && isMin) return 0.075; // i, iv, v
    if ((rel === 3 || rel === 7 || rel === 8 || rel === 10) && isMaj) return 0.065; // III, V, VI, VII
    if (rel === 2 && tpl.suf === 'dim') return 0.03;
  }
  return 0;
}

function recognizeChordsViterbi(bChroma, bBass, bRms, key, { mode = 'full', beatsPerBar = 4 } = {}) {
  const flats = keyPrefersFlats(key);
  const templates = buildChordTemplates(flats, mode);
  const T = bChroma.length;
  const S = templates.length;
  if (!T) return [];

  const PRI = (globalThis.__chordOpts || {}).prior ?? 1;
  const CP = (globalThis.__chordOpts || {}).cp ?? 1;
  const BASSW = (globalThis.__chordOpts || {}).bass ?? 1;
  const priors = templates.map((t) => PRI * diatonicPrior(t, key) - t.pen);
  const dp = new Float32Array(S);
  const nextDp = new Float32Array(S);
  const back = new Uint16Array(T * S);

  const O = globalThis.__chordOpts || {};
  const ALPHA = O.alpha ?? 0.8;      // ile średniej chromy odjąć (tło: śpiew, perkusja, pogłos)
  const EXT_GATE = O.gate ?? 0.75;   // dźwięk dodany (7, maj7, sus) musi być prawie tak silny jak dźwięki trójdźwięku
  const EXT_PEN = O.extPen ?? 0.12;
  // Chroma bez tła: odjęcie części średniej i ponowna normalizacja.
  // Bez tego gęsta chroma (śpiew, przesterowane gitary) premiuje akordy czterodźwiękowe (Am7 zamiast C).
  const cleanChroma = bChroma.map((ch) => {
    let m = 0; for (let k = 0; k < 12; k++) m += ch[k]; m /= 12;
    const v = new Float32Array(12); let n = 0;
    for (let k = 0; k < 12; k++) { v[k] = Math.max(0, ch[k] - ALPHA * m); n += v[k] * v[k]; }
    n = Math.sqrt(n) || 1; for (let k = 0; k < 12; k++) v[k] /= n;
    return v;
  });
  const emitScore = (t, sIdx) => {
    const ch = cleanChroma[t];
    const bass = bBass[t];
    const tpl = templates[sIdx];
    let dot = 0;
    for (let k = 0; k < 12; k++) dot += ch[k] * tpl.vec[k];
    if (tpl.ext != null) {
      // Akord rozszerzony tylko wtedy, gdy dodany dźwięk jest wyraźny względem trójdźwięku
      let minCore = Infinity;
      for (const pc of tpl.core) minCore = Math.min(minCore, ch[pc]);
      const ratio = ch[tpl.ext] / Math.max(1e-6, minCore);
      dot -= EXT_PEN + (ratio < EXT_GATE ? 0.25 : 0);
    }
    // Bas wspiera prymę (albo inny składnik akordu, np. tercję w przewrocie)
    let bassBonus = 0;
    if (bass) {
      bassBonus = 0.2 * BASSW * bass[tpl.root];
      for (const pc of tpl.tones) if (pc !== tpl.root) bassBonus = Math.max(bassBonus, 0.1 * BASSW * bass[pc]);
    }
    return dot + bassBonus + priors[sIdx];
  };

  for (let s = 0; s < S; s++) dp[s] = emitScore(0, s);

  for (let t = 1; t < T; t++) {
    const inBar = t % beatsPerBar;
    const isStrong = inBar === 0 || (beatsPerBar === 4 && inBar === 2) || (beatsPerBar === 6 && inBar === 3);
    // Wyższa kara za zmianę akordu na słabej mierze → czyste, muzykalne takty
    const changePen = CP * (mode === 'simple'
      ? (inBar === 0 ? 0.24 : 0.65)
      : (isStrong ? 0.19 : 0.44));

    // Znajdź najlepszy poprzedni stan raz (O(S) zamiast O(S^2))
    let bestPrevIdx = 0; let bestPrevVal = -Infinity;
    for (let s = 0; s < S; s++) {
      if (dp[s] > bestPrevVal) { bestPrevVal = dp[s]; bestPrevIdx = s; }
    }
    const rowOff = t * S;
    for (let s = 0; s < S; s++) {
      const stay = dp[s];
      const sw = bestPrevVal - changePen;
      const em = emitScore(t, s);
      if (stay >= sw) { nextDp[s] = stay + em; back[rowOff + s] = s; }
      else { nextDp[s] = sw + em; back[rowOff + s] = bestPrevIdx; }
    }
    dp.set(nextDp);
  }

  let bestLast = 0;
  for (let s = 1; s < S; s++) if (dp[s] > dp[bestLast]) bestLast = s;
  const path = new Uint16Array(T);
  path[T - 1] = bestLast;
  for (let t = T - 1; t > 0; t--) path[t - 1] = back[t * S + path[t]];

  // Złóż uderzenia w takty i dodaj basy łamane (slash chords) w trybie pełnym
  const bars = [];
  for (let b0 = 0; b0 < T; b0 += beatsPerBar) {
    const bEnd = Math.min(T, b0 + beatsPerBar);
    const len = bEnd - b0;
    if (len < Math.ceil(beatsPerBar / 2)) break;

    // Zbierz 1 lub 2 akordy w takcie (połówki taktu)
    const half = Math.floor(beatsPerBar / 2);
    const majVote = (from, to) => {
      const cnt = new Map();
      for (let i = from; i < to; i++) cnt.set(path[i], (cnt.get(path[i]) || 0) + 1);
      return [...cnt].sort((a, b) => b[1] - a[1])[0][0];
    };
    const firstIdx = majVote(b0, Math.min(bEnd, b0 + half));
    const secondIdx = b0 + half < bEnd ? majVote(b0 + half, bEnd) : firstIdx;

    const withBass = (tplIdx, from, to) => {
      const tpl = templates[tplIdx];
      if (mode === 'simple') return tpl.name;
      const avgB = new Float32Array(12);
      for (let i = from; i < to; i++) for (let k = 0; k < 12; k++) avgB[k] += bBass[i]?.[k] || 0;
      let maxPc = tpl.root; let maxV = avgB[tpl.root];
      for (const pc of tpl.tones) {
        if (avgB[pc] > maxV) { maxV = avgB[pc]; maxPc = pc; }
      }
      if (maxPc !== tpl.root && maxV > (avgB[tpl.root] + 0.05) * 1.45 && maxV > 0.35 * (to - from)) {
        return `${tpl.name}/${pcName(maxPc, flats)}`;
      }
      return tpl.name;
    };

    const c1 = withBass(firstIdx, b0, firstIdx === secondIdx ? bEnd : Math.min(bEnd, b0 + half));
    const c2 = firstIdx !== secondIdx ? withBass(secondIdx, Math.min(bEnd, b0 + half), bEnd) : c1;
    const barChords = c1 === c2 ? [c1] : [c1, c2];
    let energy = 0;
    for (let i = b0; i < bEnd; i++) energy += bRms[i];
    bars.push({
      chords: barChords,
      startBeat: b0,
      endBeat: bEnd,
      energy: energy / Math.max(1, len),
    });
  }
  return bars;
}

/* ───────────── 6b. Akordy z sieci neuronowej (dur/moll), z pewnością i alternatywami ───────────── */

const NET_ROOT = [9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8]; // klasa 0 = A

/** Przesunięcie (w uderzeniach) siatki taktów tak, by zmiany akordów z sieci wypadały na „raz”. 0 = bez zmian. */
function netBeatLabels(net, beats) {
  const { path, fps, T } = net;
  return beats.map((t, i) => {
    const t1 = i + 1 < beats.length ? beats[i + 1] : t + (beats[1] - beats[0] || 0.5);
    const v = new Map();
    for (let f = Math.round(t * fps); f < Math.min(T, Math.round(t1 * fps)); f++) v.set(path[f], (v.get(path[f]) || 0) + 1);
    let best = 24; let n = 0; for (const [k, c] of v) if (c > n) { n = c; best = k; }
    return best;
  });
}
function chordChangeBeats(lab) {
  const out = [];
  for (let i = 1; i < lab.length; i++) if (lab[i] !== lab[i - 1] && lab[i] !== 24 && lab[i - 1] !== 24) out.push(i);
  return out;
}
/** Rytm harmoniczny: okres (s) zmian akordów z sieci, albo 0 gdy nieregularny. */
function harmonicPeriod(net) {
  const { path, fps, T } = net;
  const c = new Float32Array(T);
  for (let f = 1; f < T; f++) if (path[f] !== path[f - 1] && path[f] !== 24 && path[f - 1] !== 24) { c[f] += 1; if (f > 0) c[f - 1] += 0.5; if (f + 1 < T) c[f + 1] += 0.5; }
  const lo = Math.round(1.2 * fps); const hi = Math.min(T >> 2, Math.round(6 * fps));
  if (hi <= lo + 2) return 0;
  const ac = new Float32Array(hi + 2);
  for (let l = lo - 1; l <= hi + 1; l++) { let x = 0; for (let f = 0; f + l < T; f++) x += c[f] * c[f + l]; ac[l] = x / (T - l); }
  let zero = 0; for (let f = 0; f < T; f++) zero += c[f] * c[f]; zero /= T;
  let L = lo; for (let l = lo; l <= hi; l++) if (ac[l] > ac[L]) L = l;
  if (ac[L] < zero * 0.35) return 0;
  const den = ac[L - 1] - 2 * ac[L] + ac[L + 1];
  const Lr = den < 0 ? L + 0.5 * (ac[L - 1] - ac[L + 1]) / den : L;
  return Lr / fps;
}
/** Tempo zgodne z rytmem harmonicznym: akord trwa całą liczbę uderzeń. null = obecne tempo pasuje. */
function tempoFromHarmony(net, feat, sr, bpm) {
  const H = harmonicPeriod(net);
  if (!H) return null;
  const beatSec = 60 / bpm; const r = H / beatSec;
  if (globalThis.__dbg) console.log('rytm harm.', H.toFixed(2), 's =', r.toFixed(2), 'uderzeń');
  if (Math.abs(r - Math.round(r)) < 0.18 && Math.round(r) >= 2) return null;
  const env = feat.onsetEnv; const fps = sr / feat.onsetHop; const n = env.length;
  const acf = (bp) => { const lag = (60 * fps) / bp; const l0 = Math.floor(lag); const fr = lag - l0; let x = 0; for (let i = 0; i + l0 + 1 < n; i++) x += env[i] * (env[i + l0] * (1 - fr) + env[i + l0 + 1] * fr); return x / n; };
  let best = null;
  for (const k of [2, 3, 4, 6, 8]) {
    const bp = (60 * k) / H;
    if (bp < 56 || bp > 186) continue;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bp / 100) / 0.6, 2));
    const sc = acf(bp) * (0.5 + 0.5 * prior);
    if (!best || sc > best.sc) best = { bpm: Math.round(bp), k, sc };
  }
  return best;
}
/** Metrum z rytmu zmian akordów: 3 (3/4, 6/8) albo 4 (4/4) uderzenia w takcie, albo null gdy niejasne. */
function harmonicMeter(net, beats) {
  const ch = chordChangeBeats(netBeatLabels(net, beats));
  if (ch.length < 16) return null;
  const score = (q) => { const c = new Array(q).fill(0); for (const i of ch) c[i % q]++; return Math.max(...c) / ch.length; };
  // okres taktu lub dwóch taktów: zmiany co 2 takty też muszą trafiać w „raz”
  const s3 = Math.max(score(3), score(6) * 1.4); const s4 = Math.max(score(4), score(8) * 1.4);
  if (globalThis.__dbg) console.log('metrum', s3.toFixed(2), s4.toFixed(2));
  if (s3 > 0.55 && s3 > s4 + 0.15) return 3;
  if (s4 > 0.5 && s4 > s3 + 0.15) return 4;
  return null;
}
function harmonicBarOffset(net, beats, bpb) {
  const lab = netBeatLabels(net, beats);
  const cnt = new Array(bpb).fill(0); let total = 0;
  for (let i = 1; i < lab.length; i++) if (lab[i] !== lab[i - 1] && lab[i] !== 24 && lab[i - 1] !== 24) { cnt[i % bpb]++; total++; }
  if (total < 12) return 0;
  let off = 0; for (let k = 1; k < bpb; k++) if (cnt[k] > cnt[off]) off = k;
  return off && cnt[off] > cnt[0] * 1.5 && cnt[off] >= total * 0.4 ? off : 0;
}
/** Siatka zaczyna się od uderzenia `off` (nowe „raz”); przed nim dopisuje pełne takty aż do początku nagrania. */
function shiftBarGrid(beats, off, bpb) {
  if (!off || off >= beats.length) return beats;
  const rest = beats.slice(off);
  const beatSec = (rest[Math.min(rest.length - 1, 8)] - rest[0]) / Math.max(1, Math.min(rest.length - 1, 8)) || 0.5;
  const pre = [];
  let n = 0; while (rest[0] - (n + bpb) * beatSec >= -0.5 * beatSec) n += bpb;
  for (let k = n; k >= 1; k--) pre.push(Math.max(0, rest[0] - k * beatSec));
  return [...pre, ...rest];
}

/** Uderzenia wzdłuż obwiedni transjentów: maksymalizuje sumę siły uderzeń przy karze za odejście od tempa. */
function trackBeats(env, fps, beatSec, phase, dur) {
  const n = env.length; const P = beatSec * fps;
  const grid = () => { const out = []; let t = phase; while (t - beatSec >= -0.35 * beatSec) t -= beatSec; for (; t < dur - beatSec * 0.25; t += beatSec) out.push(Math.max(0, t)); return out.length ? out : [0]; };
  if (n < P * 8) return grid();
  let mean = 0; for (let i = 0; i < n; i++) mean += env[i]; mean /= n;
  let sd = 0; for (let i = 0; i < n; i++) sd += (env[i] - mean) ** 2; sd = Math.sqrt(sd / n) || 1;
  // lekkie wygładzenie obwiedni (okno ~1/16 uderzenia)
  const w = Math.max(1, Math.round(P / 16)); const loc = new Float32Array(n);
  for (let i = 0; i < n; i++) { let a = 0; let c = 0; for (let j = i - w; j <= i + w; j++) if (j >= 0 && j < n) { a += env[j]; c++; } loc[i] = a / c / sd; }
  const C = new Float32Array(n); const back = new Int32Array(n).fill(-1);
  const lo = Math.round(P * 0.75); const hi = Math.round(P * 1.33); const TIGHT = 100;
  const pen = new Float32Array(hi + 1); for (let d = lo; d <= hi; d++) pen[d] = TIGHT * Math.log(d / P) ** 2;
  for (let t = 0; t < n; t++) {
    let best = -Infinity; let bi = -1;
    for (let d = lo; d <= hi && t - d >= 0; d++) { const v = C[t - d] - pen[d]; if (v > best) { best = v; bi = t - d; } }
    C[t] = loc[t] + (bi >= 0 ? Math.max(0, best) : 0); back[t] = bi >= 0 && best > 0 ? bi : -1;
  }
  // koniec ścieżki: najlepszy punkt w ostatnim uderzeniu
  let t = n - 1; let bv = -Infinity;
  for (let i = Math.max(0, n - Math.round(P)); i < n; i++) if (C[i] > bv) { bv = C[i]; t = i; }
  const fr = [];
  while (t >= 0) { fr.push(t); t = back[t]; }
  fr.reverse();
  if (fr.length < 8) return grid();
  const out = fr.map((f) => f / fps);
  // dopisz brakujące uderzenia na początku (przed pierwszym wykrytym) w tempie początkowym
  const b0 = (out[Math.min(out.length - 1, 8)] - out[0]) / Math.min(out.length - 1, 8);
  while (out[0] - b0 >= -0.35 * b0) out.unshift(Math.max(0, out[0] - b0));
  return out;
}

/** Dopasowanie akordów do tonacji: udział czasu akordów należących do skali (w molu także V-dur). */
export function keyFitFromChords(bars) {
  const rq = (c) => { const m = /^([A-H][#b]?)(.*)$/.exec(c || ''); if (!m) return null; const q = m[2].split('/')[0]; return [noteToPc(m[1]), /^m(?!aj)/.test(q) ? 'm' : /^dim/.test(q) ? 'd' : 'M']; };
  const dur = new Map(); let tot = 0;
  for (const b of bars) for (const c of b.chords) { const x = rq(c); if (!x) continue; const k = x.join(); dur.set(k, (dur.get(k) || 0) + 1 / b.chords.length); tot += 1 / b.chords.length; }
  const MAJ = [[0, 'M'], [2, 'm'], [4, 'm'], [5, 'M'], [7, 'M'], [9, 'm'], [11, 'd']];
  const MIN = [[0, 'm'], [2, 'd'], [3, 'M'], [5, 'm'], [7, 'M'], [7, 'm'], [8, 'M'], [10, 'M']];
  const score = (key) => {
    const minor = /m$/.test(key); const t = noteToPc(key.replace(/m$/, ''));
    let v = 0; for (const [iv, q] of minor ? MIN : MAJ) v += dur.get([(t + iv) % 12, q].join()) || 0;
    return tot ? v / tot : 0;
  };
  let best = null; let bestScore = -1;
  for (let pc = 0; pc < 12; pc++) for (const m of ['', 'm']) {
    const k = `${pcName(pc, false)}${m}`; const v = score(k);
    if (v > bestScore + 1e-9) { bestScore = v; best = k; }
  }
  if (best) best = `${pcName(noteToPc(best.replace(/m$/, '')), keyPrefersFlats(best))}${/m$/.test(best) ? 'm' : ''}`;
  return { best, bestScore, score };
}

/**
 * Burdon (bas stoi na jednym dźwięku przez ≥ 2 takty, nad nim płynie melodia): akordem jest akord
 * zbudowany na basie, a nie dźwięki melodii (C, Cmaj7, G nad basem A to w śpiewniku Am).
 * Takt zostaje bez zmian, gdy sieć jest pewna akordu, który zawiera dźwięk basu jako prymę.
 */
function pedalPass(bars, bBass, bChroma, { flats = false, mode = 'full' } = {}) {
  const info = bars.map((b) => {
    const v = new Float32Array(12); const c = new Float32Array(12);
    for (let i = b.startBeat; i < b.endBeat; i++) for (let k = 0; k < 12; k++) { v[k] += bBass[i]?.[k] || 0; c[k] += bChroma[i]?.[k] || 0; }
    let pc = 0; for (let k = 1; k < 12; k++) if (v[k] > v[pc]) pc = k;
    let tot = 0; for (let k = 0; k < 12; k++) tot += v[k];
    return { pc, dom: tot > 0 ? v[pc] / tot : 0, ch: c };
  });
  if (globalThis.__dbgPedal) console.log(info.map((x, i) => `${i}:${pcName(x.pc)}${Math.round(x.dom * 100)} ${bars[i].chords.join(' ')}`).join(' | '));
  const rootOf = (name) => { const m = /^([A-G][#b]?)/.exec(name || ''); return m ? noteToPc(m[1]) : -1; };
  let i = 0;
  while (i < bars.length) {
    const pc = info[i].pc; let j = i;
    while (j < bars.length && info[j].pc === pc && info[j].dom >= 0.22) j++;
    if (j - i >= 2) {
      // tercja całego fragmentu decyduje o dur / moll
      const c = new Float32Array(12); for (let q = i; q < j; q++) for (let k = 0; k < 12; k++) c[k] += info[q].ch[k];
      const minor = c[(pc + 3) % 12] > c[(pc + 4) % 12];
      // fragment jest burdonem, jeśli sieć widzi tu różne akordy, a większość z nich nie ma tej prymy
      const roots = new Set(); let off = 0;
      for (let q = i; q < j; q++) for (const ch of bars[q].chords) { const r = rootOf(ch); roots.add(r); if (r !== pc) off++; }
      const n = bars.slice(i, j).reduce((a, b) => a + b.chords.length, 0);
      if (roots.size >= 2 && off / n >= 0.4) {
        const name = `${pcName(pc, flats)}${minor ? 'm' : ''}`;
        for (let q = i; q < j; q++) {
          const b = bars[q];
          const keep = b.chords.every((ch, t) => rootOf(ch) === pc && (b.conf?.[t] ?? 1) >= 0.5);
          if (keep) continue;
          const old = b.chords.filter((ch) => ch && ch !== name);
          b.chords = [name]; b.conf = [0.9]; b.alts = [[...new Set(old)].slice(0, 3)];
        }
      }
    }
    i = Math.max(j, i + 1);
  }
  void mode;
}

/**
 * Uśrednianie powtórzeń (piosenki zwrotkowe): każdy fragment porównujemy z tym samym miejscem
 * w kolejnych powtórzeniach (okres zwrotki z autokorelacji, dokładne położenie ±1 s, żeby znieść
 * dryf tempa) i sumujemy wyniki sieci tylko z powtórzeń, które naprawdę brzmią podobnie.
 * Pomyłka w jednym miejscu (ozdobnik, szum, sam bas) przegrywa z kilkoma zgodnymi powtórzeniami.
 */
export function repetitionAverage(net) {
  const { prob, path, nS, fps, T } = net;
  const B = Math.max(1, Math.round(fps / 2)); const M = Math.floor(T / B);
  if (M < 40) return { ...net, period: null };
  // bloki 0,5 s: pierwiastek z prawdopodobieństw (porównanie jak odległość Hellingera)
  const D = new Float32Array(M * nS);
  for (let m = 0; m < M; m++) {
    let z = 0;
    for (let s = 0; s < nS; s++) { let v = 0; for (let f = m * B; f < (m + 1) * B; f++) v += prob[f * nS + s]; v = Math.sqrt(v / B); D[m * nS + s] = v; z += v * v; }
    z = Math.sqrt(z) || 1; for (let s = 0; s < nS; s++) D[m * nS + s] /= z;
  }
  const dot = (a, b) => { let v = 0; for (let s = 0; s < nS; s++) v += D[a * nS + s] * D[b * nS + s]; return v; };
  const W = 6; // okno ±3 s
  const win = (a, b) => { let v = 0; let n = 0; for (let d = -W; d <= W; d++) { const x = a + d; const y = b + d; if (x >= 0 && y >= 0 && x < M && y < M) { v += dot(x, y); n++; } } return n ? v / n : 0; };
  // okres: najlepsze przesunięcie 8–60 s (w blokach), z karą za bardzo krótkie (to zwykle sama progresja)
  const lo = 16; const hi = Math.min(120, Math.floor(M / 2));
  if (hi <= lo) return { ...net, period: null };
  const sc = new Float32Array(hi + 1);
  for (let L = lo; L <= hi; L++) { let v = 0; for (let m = 0; m + L < M; m++) v += dot(m, m + L); sc[L] = v / (M - L); }
  let mean = 0; for (let L = lo; L <= hi; L++) mean += sc[L]; mean /= hi - lo + 1;
  let best = lo; for (let L = lo; L <= hi; L++) if (sc[L] > sc[best]) best = L;
  // wolimy krótszy okres, jeśli jego wielokrotność jest równie dobra (np. pół zwrotki = cała zwrotka)
  for (let L = lo; L <= best / 2 + 1; L++) for (const k of [2, 3]) if (Math.abs(L * k - best) <= 2 && sc[L] > sc[best] - 0.03) best = L;
  if (sc[best] < 0.6 || sc[best] - mean < 0.08) return { ...net, period: null };
  const L = best; const R = 2; // dopasowanie położenia ±1 s
  const refine = (a, guess) => { let bp = -1; let bv = -1; for (let d = -R; d <= R; d++) { const g = guess + d; if (g < 0 || g >= M) continue; const v = win(a, g); if (v > bv) { bv = v; bp = g; } } return [bp, bv]; };
  const out = new Float32Array(T * nS); const votes = new Float32Array(T * nS);
  for (let f = 0; f < T; f++) { for (let s = 0; s < nS; s++) out[f * nS + s] = prob[f * nS + s]; votes[f * nS + path[f]] += 1; }
  const wsum = new Float32Array(M).fill(1);
  for (let m = 0; m < M; m++) {
    for (const dir of [1, -1]) {
      let pos = m;
      for (let k = 1; k <= 12; k++) {
        const [q, v] = refine(m, pos + dir * L);
        if (q < 0) break;
        pos = q;
        if (v < 0.72) continue; // to miejsce brzmi inaczej (inna sekcja) – nie głosuje
        const w = Math.min(1, (v - 0.72) / 0.2);
        wsum[m] += w;
        for (let i = 0; i < B; i++) {
          const f = m * B + i; const g = q * B + i; if (g >= T) continue;
          for (let s = 0; s < nS; s++) out[f * nS + s] += w * prob[g * nS + s];
          votes[f * nS + path[g]] += w;
        }
      }
    }
  }
  const np2 = new Uint8Array(T);
  const GATE = (globalThis.__chordOpts || {}).repGate ?? 0.6;
  for (let f = 0; f < T; f++) {
    const w = wsum[Math.min(M - 1, Math.floor(f / B))];
    let own = 0; for (let s = 0; s < nS; s++) own = Math.max(own, prob[f * nS + s]);
    if (own >= GATE) { // sieć jest tu pewna – zostaw jej wynik
      for (let s = 0; s < nS; s++) out[f * nS + s] = prob[f * nS + s];
      np2[f] = path[f]; continue;
    }
    let bs = 0;
    for (let s = 0; s < nS; s++) { out[f * nS + s] /= w; if (votes[f * nS + s] > votes[f * nS + bs]) bs = s; }
    np2[f] = bs;
  }
  // wygładzenie: krótkie (<0,4 s) wyspy po głosowaniu znikają
  for (let f = 1; f < T - 1; f++) if (np2[f] !== np2[f - 1] && np2[f - 1] === np2[f + 1]) np2[f] = np2[f - 1];
  return { ...net, prob: out, path: np2, period: L / 2 };
}

function barsFromNet(net, beats, bChroma, bBass, bRms, key, { mode = 'full', beatsPerBar = 4, fallback = [] } = {}) {
  const flats = keyPrefersFlats(key);
  const { prob, path, nS, fps, T } = net;
  const nameOf = (k) => (k === 24 ? null : `${pcName(NET_ROOT[k % 12], flats)}${k >= 12 ? 'm' : ''}`);
  const fr = (sec) => Math.max(0, Math.min(T - 1, Math.round(sec * fps)));
  const beatEnd = (i) => (i + 1 < beats.length ? beats[i + 1] : beats[i] + (beats[1] - beats[0] || 0.5));
  // Uśrednione prawdopodobieństwa klas i głosy ścieżki Viterbiego w zakresie uderzeń [b0, b1)
  const stats = (b0, b1) => {
    const p = new Float32Array(nS); const votes = new Float32Array(nS); let n = 0;
    for (let f = fr(beats[b0]); f <= fr(beatEnd(b1 - 1) - 1 / fps); f++) {
      for (let s = 0; s < nS; s++) p[s] += prob[f * nS + s];
      votes[path[f]]++; n++;
    }
    if (n) for (let s = 0; s < nS; s++) p[s] /= n;
    let best = 0; for (let s = 1; s < nS; s++) if (votes[s] > votes[best]) best = s;
    return { p, best, n, share: n ? votes[best] / n : 0 };
  };
  const ext = (name, root, minor, b0, b1) => {
    // W trybie pełnym: septyma tylko wtedy, gdy wyraźnie słychać ją w chromie przez cały fragment
    if (mode === 'simple') return name;
    const ch = new Float32Array(12);
    for (let i = b0; i < b1; i++) for (let k = 0; k < 12; k++) ch[k] += bChroma[i]?.[k] || 0;
    const third = (root + (minor ? 3 : 4)) % 12; const fifth = (root + 7) % 12;
    const core = Math.min(ch[root], ch[third], ch[fifth]);
    const m7 = ch[(root + 10) % 12]; const M7 = ch[(root + 11) % 12];
    if (!minor && M7 > core * 1.6 && M7 > m7 * 2) return `${name}maj7`;
    if (m7 > core * 1.6 && m7 > M7 * 2) return `${name}7`;
    return name;
  };
  const withBass = (name, root, minor, b0, b1) => {
    if (mode === 'simple' || !name) return name;
    const avgB = new Float32Array(12);
    for (let i = b0; i < b1; i++) for (let k = 0; k < 12; k++) avgB[k] += bBass[i]?.[k] || 0;
    const tones = [root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12];
    let maxPc = root; let maxV = avgB[root];
    for (const pc of tones) if (avgB[pc] > maxV) { maxV = avgB[pc]; maxPc = pc; }
    // kwinta w basie to często alikwot prymy (3. harmoniczna) – wymagaj dużo wyraźniejszej przewagi
    const need = maxPc === (root + 7) % 12 ? 3.0 : 2.0;
    if (maxPc !== root && maxV > (avgB[root] + 0.05) * need && maxV > 0.45 * (b1 - b0)) return `${name}/${pcName(maxPc, flats)}`;
    return name;
  };

  const bars = [];
  let lastName = null;
  const T_ = beats.length;
  for (let b0 = 0; b0 < T_; b0 += beatsPerBar) {
    const bEnd = Math.min(T_, b0 + beatsPerBar);
    if (bEnd - b0 < Math.ceil(beatsPerBar / 2)) break;
    const half = b0 + Math.floor(beatsPerBar / 2);
    const whole = stats(b0, bEnd); const h1 = stats(b0, half); const h2 = half < bEnd ? stats(half, bEnd) : h1;
    // dwa akordy w takcie tylko, gdy obie połówki są wyraźnie różne
    // (zmiana musi trwać prawie całą połówkę – wcześniejsze „wejście” następnego akordu to nie osobny akord)
    const split = h1.best !== h2.best && h1.p[h1.best] > 0.3 && h2.p[h2.best] > 0.3 && h1.share >= 0.7 && h2.share >= 0.7 && h1.best !== 24 && h2.best !== 24;
    const parts = split ? [[h1, b0, half], [h2, half, bEnd]] : [[whole, b0, bEnd]];
    const chords = []; const conf = []; const alts = [];
    const fb = fallback[bars.length];
    for (const [pi, [st, f0, f1]] of parts.entries()) {
      let k = st.best;
      if (k === 24) { // sieć nie słyszy akordu (cisza, sama perkusja, dźwięki syntetyczne): najbardziej prawdopodobny akord
        let b2 = 0; for (let s = 1; s < 24; s++) if (st.p[s] > st.p[b2]) b2 = s;
        k = st.p[b2] > 0.35 || !fb ? b2 : -1;
      }
      let name; let root; let minor;
      if (k < 0) {
        // wynik metody chromatycznej dla tego fragmentu, a gdy go brak – poprzedni akord
        const fc = fb ? (parts.length === 2 ? fb.chords[Math.min(pi, fb.chords.length - 1)] : fb.chords[0]) : null;
        name = fc || lastName;
        chords.push(name); lastName = name; conf.push(1); alts.push([]);
        continue;
      } else {
        root = NET_ROOT[k % 12]; minor = k >= 12;
        name = withBass(ext(nameOf(k), root, minor, f0, f1), root, minor, f0, f1);
      }
      chords.push(name); lastName = name;
      conf.push(k < 0 ? 0 : +st.p[k].toFixed(2));
      const order = [...st.p.keys()].filter((s) => s !== 24 && s !== k && st.p[s] >= 0.08).sort((a, b2) => st.p[b2] - st.p[a]).slice(0, 3);
      alts.push(order.map((s) => nameOf(s)));
    }
    let energy = 0; for (let i = b0; i < bEnd; i++) energy += bRms[i];
    const merged = chords.length === 2 && chords[0] === chords[1];
    bars.push({
      chords: merged ? [chords[0]] : chords,
      conf: merged ? [Math.max(...conf)] : conf,
      alts: merged ? [alts[0]] : alts,
      startBeat: b0, endBeat: bEnd, energy: energy / Math.max(1, bEnd - b0),
    });
  }
  if ((globalThis.__chordOpts || {}).pedal) pedalPass(bars, bBass, bChroma, { flats, mode });
  // takty na samym początku bez żadnego akordu: przejmij pierwszy rozpoznany
  const firstName = bars.find((b) => b.chords[0])?.chords[0];
  for (const b of bars) b.chords = b.chords.map((c) => c || firstName || 'C');
  return bars;
}

/* ───────────── 7. Segmentacja sekcji (Intro, Zwrotka, Refren, Bridge, Outro) ───────────── */

function barSig(bar) {
  return bar.chords.map((c) => c.replace(/\/.*$/, '').replace(/(maj7|m7|7|sus[24])$/, (m) => (m === 'm7' ? 'm' : ''))).join('-');
}

function progSimilarity(a, b) {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let same = 0;
  for (let i = 0; i < n; i++) if (barSig(a[i]) === barSig(b[i])) same++;
  return same / Math.max(a.length, b.length);
}

// Prymy akordu w takcie (bez rozszerzeń i basu) – do porównywania fraz
function barRoots(bar) {
  return bar.chords.map((c) => c.replace(/\/.*$/, '').replace(/(maj7|m7|7|sus[24]|dim)$/, (m) => (m === 'm7' ? 'm' : '')));
}
// Podobieństwo fraz odporne na drobne różnice: porównuje akordy w połówkach taktu
// i dopuszcza przesunięcie o jeden takt (np. fraza zaczęta o takt wcześniej).
function phraseSim(a, b) {
  const flat = (bs) => bs.flatMap((x) => { const r = barRoots(x); return r.length === 1 ? [r[0], r[0]] : r.slice(0, 2); });
  const A = flat(a); const B = flat(b);
  let best = 0;
  for (const sh of [0, 2, -2]) {
    let same = 0; let n = 0;
    for (let i = 0; i < A.length; i++) {
      const j = i + sh;
      if (j < 0 || j >= B.length) continue;
      n++; if (A[i] === B[j]) same++;
    }
    if (n >= Math.min(A.length, B.length) - 2) best = Math.max(best, same / Math.max(A.length, B.length));
  }
  return best;
}

/** Cały utwór na jednym powtarzanym schemacie (częste w uwielbieniu): { start, len, rot } albo null. */
function findLoop(bars) {
  const n = bars.length; const key = (b) => barRoots(b).join(' ');
  const K = bars.map(key);
  for (let p = 2; p <= 8; p++) {
    for (let s0 = 0; s0 <= Math.min(8, n - 4 * p); s0++) {
      let ok = 0; let tot = 0;
      for (let i = s0 + p; i < n; i++) { tot++; if (K[i] === K[i - p]) ok++; }
      if (tot < 3 * p || ok / tot < 0.8) continue;
      // wzorzec: najczęstszy akord na każdej pozycji schematu
      const pat = [];
      for (let k = 0; k < p; k++) {
        const c = new Map();
        for (let i = s0 + k; i < n; i += p) c.set(K[i], (c.get(K[i]) || 0) + 1);
        pat.push([...c].sort((x, y) => y[1] - x[1])[0][0]);
      }
      if (new Set(pat).size < 2) continue;
      // krótszy okres w środku wzorca (np. A B A B) – wtedy wybierz go w kolejnej iteracji p
      if (p % 2 === 0 && pat.every((x, k) => x === pat[(k + p / 2) % p])) continue;
      // schemat zaczyna się od początku ciągu tego samego akordu, w którym wypada pierwszy takt
      let rot = 0;
      while (rot > -p + 1 && pat[(rot - 1 + p) % p] === pat[(rot + p) % p]) rot--;
      return { start: s0, len: p, rot: (rot + p) % p, pat };
    }
  }
  return null;
}
function loopSections(bars, loop) {
  const { start, len, rot } = loop; const n = bars.length;
  // pierwsze pełne wystąpienie schematu (od pozycji rot)
  let first = start + rot; if (first - len >= 0 && first > start) first -= len;
  while (first < start) first += len;
  const reps = Math.max(1, Math.floor((n - first) / len));
  // takt reprezentatywny: najpewniejsze wystąpienie każdej pozycji schematu
  const shown = [];
  for (let k = 0; k < len; k++) {
    let best = null; let bc = -1;
    for (let i = first + k; i < n; i += len) {
      if (barRoots(bars[i]).join(' ') !== loop.pat[(rot + k) % len]) continue;
      const c = bars[i].conf ? Math.min(...bars[i].conf) : 1;
      if (c > bc) { bc = c; best = bars[i]; }
    }
    shown.push(best || bars[first + k]);
  }
  const mk = (name, bs, repeat, sb, eb) => ({
    name, repeat,
    chords: bs.flatMap((b) => b.chords),
    bars: `| ${bs.map((b) => b.chords.join(' ')).join(' | ')} |`,
    barInfo: bs.map((b) => ({ chords: [...b.chords], conf: b.conf ? [...b.conf] : b.chords.map(() => 1), alts: b.alts ? b.alts.map((x) => [...x]) : b.chords.map(() => []) })),
    barCount: bs.length, startBeat: sb, endBeat: eb,
    energy: Math.round((bs.reduce((a, b) => a + b.energy, 0) / bs.length) * 100) / 100,
  });
  const out = [];
  // wstęp, który jest tylko niepełnym pierwszym przejściem schematu, nie jest osobną sekcją
  let introSame = 0;
  for (let i = 0; i < first; i++) if (barRoots(bars[i]).join(' ') === loop.pat[(((i - first) % len) + len + rot) % len]) introSame++;
  if (first > 0 && introSame < first * 0.8) out.push(mk('Intro', bars.slice(0, first), 1, bars[0].startBeat, bars[first - 1].endBeat));
  const endIdx = first + reps * len;
  out.push(mk('Progresja', shown, reps, bars[first].startBeat, bars[endIdx - 1].endBeat));
  if (n - endIdx >= 2) out.push(mk('Outro', bars.slice(endIdx), 1, bars[endIdx].startBeat, bars[n - 1].endBeat));
  return out;
}

function segmentSections(bars) {
  if (!bars.length) return [];
  const loop = bars.length >= 24 ? findLoop(bars) : null;
  if (loop) return loopSections(bars, loop);
  const phraseLen = bars.length >= 8 ? 4 : bars.length;
  const phrases = [];
  for (let i = 0; i < bars.length; i += phraseLen) {
    const slice = bars.slice(i, Math.min(bars.length, i + phraseLen));
    if (slice.length < 2 && phrases.length) {
      phrases[phrases.length - 1].bars.push(...slice);
      phrases[phrases.length - 1].endBeat = slice[slice.length - 1].endBeat;
      continue;
    }
    phrases.push({
      bars: slice,
      energy: slice.reduce((a, b) => a + b.energy, 0) / slice.length,
      startBeat: slice[0].startBeat,
      endBeat: slice[slice.length - 1].endBeat,
      cluster: -1,
    });
  }

  // 1) Klastry podobnych fraz (porównanie z każdym członkiem klastra)
  const clusters = [];
  for (const ph of phrases) {
    let hit = -1; let hitSim = 0;
    for (const c of clusters) {
      const sim = Math.max(...c.members.map((m) => phraseSim(ph.bars, m.bars)));
      if (sim >= 0.6 && sim > hitSim) { hit = c.id; hitSim = sim; }
    }
    if (hit < 0) { hit = clusters.length; clusters.push({ id: hit, members: [], energy: 0 }); }
    ph.cluster = hit;
    clusters[hit].members.push(ph);
    clusters[hit].energy += ph.energy;
  }
  for (const c of clusters) c.energy /= c.members.length;

  // 2) Kolejne frazy tego samego klastra tworzą jedną sekcję
  let secs = [];
  for (const ph of phrases) {
    const prev = secs[secs.length - 1];
    if (prev && prev.cluster === ph.cluster) prev.parts.push(ph);
    else secs.push({ cluster: ph.cluster, parts: [ph] });
  }

  // 2b) Długi ciąg tych samych akordów (częste: zwrotka i refren na tej samej progresji) dziel według głośności
  {
    const allE = phrases.map((p) => p.energy).sort((a, b) => a - b);
    const medE = allE[allE.length >> 1] || 0;
    const out = [];
    for (const sx of secs) {
      if (sx.parts.length < 4) { out.push(sx); continue; }
      const hi = sx.parts.map((p) => p.energy > medE * 1.1);
      for (let i = 1; i < hi.length - 1; i++) if (hi[i - 1] === hi[i + 1] && hi[i] !== hi[i - 1]) hi[i] = hi[i - 1];
      if (hi.every((h) => h === hi[0])) { out.push(sx); continue; }
      let cur = null;
      sx.parts.forEach((p, i) => {
        if (!cur || cur.hi !== hi[i]) { cur = { cluster: hi[i] ? sx.cluster + 1000 : sx.cluster, parts: [], hi: hi[i] }; out.push(cur); }
        cur.parts.push(p);
      });
    }
    secs = out;
    for (const sx of secs) if (sx.cluster >= 1000 && !clusters[sx.cluster]) {
      const ps = secs.filter((q) => q.cluster === sx.cluster).flatMap((q) => q.parts);
      clusters[sx.cluster] = { id: sx.cluster, members: ps, energy: ps.reduce((a, p) => a + p.energy, 0) / ps.length };
    }
    for (const c of clusters) if (c && c.id < 1000) {
      const ps = secs.filter((q) => q.cluster === c.id).flatMap((q) => q.parts);
      if (ps.length) c.energy = ps.reduce((a, p) => a + p.energy, 0) / ps.length;
    }
  }

  // 3) Pojedyncze, niepowtarzalne frazy w środku dołącz do sąsiedniej, bardziej podobnej sekcji
  const absorb = () => {
    for (let i = 1; i < secs.length - 1; i++) {
      const s = secs[i];
      if (s.parts.length > 1 || (clusters[s.cluster]?.members.length || 0) > 1) continue;
      const simPrev = phraseSim(s.parts[0].bars, secs[i - 1].parts[0].bars);
      const simNext = phraseSim(s.parts[0].bars, secs[i + 1].parts[0].bars);
      const tgt = simPrev >= simNext ? i - 1 : i + 1;
      if (tgt < i) secs[tgt].parts.push(...s.parts); else secs[tgt].parts.unshift(...s.parts);
      secs.splice(i, 1); i--;
    }
  };
  absorb();
  // Sąsiednie sekcje z tego samego klastra (po wchłonięciu) – połącz
  secs = secs.reduce((acc, s) => {
    const p = acc[acc.length - 1];
    if (p && p.cluster === s.cluster) p.parts.push(...s.parts); else acc.push(s);
    return acc;
  }, []);
  // 4) Nadal za dużo sekcji jak na śpiewnik: łącz najkrótsze z sąsiadem, aż zostanie ≤ 12
  while (secs.length > 12) {
    let k = 1; let bestLen = Infinity;
    for (let i = 1; i < secs.length; i++) {
      const len = secs[i].parts.length + secs[i - 1].parts.length;
      if (len < bestLen) { bestLen = len; k = i; }
    }
    secs[k - 1].parts.push(...secs[k].parts);
    secs.splice(k, 1);
  }

  // 5) Nazwy: dwa najczęstsze klastry to zwrotka i refren (głośniejszy = refren), trzeci powtarzający się – bridge
  const freq = new Map();
  for (const s of secs) freq.set(s.cluster, (freq.get(s.cluster) || 0) + 1);
  const ranked = [...freq].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  let chorus = -1; let verse = -1;
  if (ranked.length >= 2) {
    const [a, b] = ranked;
    [chorus, verse] = clusters[a].energy >= clusters[b].energy ? [a, b] : [b, a];
    // Utwór rzadko zaczyna się od refrenu
    if (secs[0].cluster === chorus && clusters[chorus].energy < clusters[verse].energy * 1.08) [chorus, verse] = [verse, chorus];
  } else if (ranked.length === 1) verse = ranked[0];
  const bridgeCl = ranked[2] ?? -1;

  let verseNum = 1;
  const avgE = phrases.reduce((a, p) => a + p.energy, 0) / phrases.length;
  return secs.map((sx, i) => {
    const allBars = sx.parts.flatMap((p) => p.bars);
    const energy = sx.parts.reduce((a, p) => a + p.energy, 0) / sx.parts.length;
    // Wszystkie części identyczne → jedna fraza z powtórzeniem
    const first = sx.parts[0];
    const same = sx.parts.every((p) => p.bars.length === first.bars.length && p.bars.every((b, k) => b.chords.join() === first.bars[k].chords.join()));
    const shown = same ? first.bars : allBars;
    let name;
    if (secs.length === 1) name = 'Temat';
    else if (sx.cluster === chorus) name = 'Refren';
    else if (sx.cluster === verse) name = `Zwrotka ${verseNum++}`;
    else if (sx.cluster === bridgeCl) name = 'Bridge';
    else if (i === 0 && energy < avgE * 1.05) name = 'Intro';
    else if (i === secs.length - 1) name = 'Outro';
    else name = 'Bridge';
    return {
      name,
      repeat: same ? sx.parts.length : 1,
      chords: shown.flatMap((b) => b.chords),
      bars: `| ${shown.map((b) => b.chords.join(' ')).join(' | ')} |`,
      barInfo: shown.map((b) => ({ chords: [...b.chords], conf: b.conf ? [...b.conf] : b.chords.map(() => 1), alts: b.alts ? b.alts.map((x) => [...x]) : b.chords.map(() => []) })),
      barCount: shown.length,
      startBeat: sx.parts[0].startBeat,
      endBeat: sx.parts[sx.parts.length - 1].endBeat,
      energy: Math.round(energy * 100) / 100,
    };
  });
}

/* ───────────── 8. Ekstrakcja melodii / improwizacji → Tabulatura Gitara + Zapis Pianino ───────────── */

function assignGuitarFrets(notes, open, capo, frets, win) {
  const sorted = [...notes].sort((a, b) => a.t - b.t || a.m - b.m);
  let prevF = (win[0] + win[1]) / 2;
  let prevS = open.length - 2;
  return sorted.map((n) => {
    let m = n.m;
    const minM = open[0] + capo;
    const maxM = open[open.length - 1] + frets;
    while (m > maxM) m -= 12;
    while (m < minM) m += 12;

    let best = null; let bestC = Infinity;
    for (let s = 0; s < open.length; s++) {
      const f = m - open[s];
      if (f < capo || f > frets) continue;
      // Preferuj wyższe struny (G, B, e) dla melodii/improwizacji oraz zwartą pozycję
      const strPref = s < open.length - 3 ? 2.2 : 0;
      const outWin = (f < win[0] - 1 || f > win[1] + 1) ? 4.5 : 0;
      const c = Math.abs(f - prevF) + 0.7 * Math.abs(s - prevS) + outWin + strPref;
      if (c < bestC) { bestC = c; best = { s, f }; }
    }
    if (!best) best = { s: open.length - 1, f: Math.max(capo, Math.min(frets, m - open[open.length - 1])) };
    prevF = best.f; prevS = best.s;
    return { t: n.t, d: n.d, m, s: best.s, f: best.f };
  });
}

function extractSectionLead(sec, feat, beats, sr, key, beatsPerBar, compound) {
  const chromaFps = sr / feat.chromaHop;
  const grid = compound ? 1 : 0.5;
  const totalBeats = sec.barCount * beatsPerBar;
  const slots = Math.round(totalBeats / grid);
  const scalePcs = new Set(scaleNotes(key.replace(/m$/, ''), /m$/.test(key) ? 'naturalMinor' : 'major').map(noteToPc));

  const rawSlots = new Int16Array(slots);
  const confSlots = new Float32Array(slots);

  const beatAt = (relBeat) => {
    const abs = sec.startBeat + relBeat;
    const i = Math.floor(abs);
    const frac = abs - i;
    if (i < 0) return beats[0] || 0;
    if (i + 1 < beats.length) return beats[i] + frac * (beats[i + 1] - beats[i]);
    const step = beats.length > 1 ? beats[1] - beats[0] : 0.6;
    return (beats[beats.length - 1] || 0) + (abs - (beats.length - 1)) * step;
  };

  // Próg pewności z mediany/percentyla sekcji
  const allConfs = [];
  for (let k = 0; k < slots; k++) {
    const t0 = beatAt(k * grid);
    const t1 = beatAt((k + 1) * grid);
    const f0 = Math.max(0, Math.min(feat.leadMidi.length - 1, Math.floor(t0 * chromaFps)));
    const f1 = Math.max(f0 + 1, Math.min(feat.leadMidi.length, Math.ceil(t1 * chromaFps)));
    const hist = new Map();
    let maxC = 0;
    for (let f = f0; f < f1; f++) {
      const c = feat.leadConf[f];
      if (c <= 0.12) continue;
      maxC = Math.max(maxC, c);
      const m = feat.leadMidi[f];
      hist.set(m, (hist.get(m) || 0) + c);
    }
    if (hist.size) {
      const [m, sc] = [...hist].sort((a, b) => b[1] - a[1])[0];
      rawSlots[k] = m;
      confSlots[k] = sc / Math.max(1, f1 - f0);
      allConfs.push(confSlots[k]);
    }
  }
  if (!allConfs.length) return [];
  allConfs.sort((a, b) => a - b);
  const confThr = Math.max(0.18, allConfs[Math.floor(allConfs.length * 0.25)] * 0.85);

  // Wygładzanie medianowe 3-elementowe + delikatne przyciąganie do skali przy umiarkowanej pewności
  const smooth = new Int16Array(slots);
  for (let k = 0; k < slots; k++) {
    if (confSlots[k] < confThr) { smooth[k] = 0; continue; }
    let m = rawSlots[k];
    const prev = k > 0 ? rawSlots[k - 1] : 0;
    const next = k + 1 < slots ? rawSlots[k + 1] : 0;
    if (prev && next && prev === next && Math.abs(m - prev) <= 2) m = prev;
    if (!scalePcs.has(m % 12) && confSlots[k] < confThr * 1.9) {
      if (scalePcs.has((m + 1) % 12)) m += 1;
      else if (scalePcs.has((m - 1) % 12)) m -= 1;
    }
    smooth[k] = m;
  }

  // Złóż sąsiednie sloty tej samej nuty w zdarzenia { t, d, m }
  const events = [];
  for (let k = 0; k < slots;) {
    const m = smooth[k];
    if (!m) { k++; continue; }
    let end = k + 1;
    while (end < slots && smooth[end] === m && (end - k) * grid < beatsPerBar) end++;
    events.push({ t: +(k * grid).toFixed(2), d: +((end - k) * grid).toFixed(2), m });
    k = end;
  }
  return events;
}

/** Generuje dane partii na pianino (lewa ręka: akord/bas, prawa ręka: rozpoznana melodia z palcowaniem). */
function buildPianoPart(sec, leadEvents, key, beatsPerBar, compound) {
  const flats = keyPrefersFlats(key);
  const bars = sec.bars.split('|').map((b) => b.trim()).filter(Boolean);
  const barIdx = [];
  let ci = 0;
  for (const b of bars) {
    const toks = b.split(/\s+/).filter(Boolean);
    barIdx.push(toks.map(() => ci++));
  }
  const ctx = { chords: sec.chords, bars: barIdx, beats: beatsPerBar, compound, key };
  const spans = sectionSpans(ctx);
  const left = spans.map((sp) => {
    let midis = [];
    try {
      const info = chordTones(sp.chord, flats);
      const v = leftHandVoicing(info, [48, 60]);
      midis = [v.bass, ...v.notes];
    } catch { midis = []; }
    return {
      t: sp.t, d: sp.d, chord: sp.chord, midis,
      names: midis.map((m) => `${pcName(m % 12, flats)}${Math.floor(m / 12) - 1}`),
    };
  });

  // Prawa ręka: melodia w wygodnym rejestrze C4 (60) – C6 (84) z podpowiedzią palców (1–5)
  let anchor = 67;
  const right = leadEvents.map((n) => {
    let m = n.m;
    while (m < 60) m += 12;
    while (m > 84) m -= 12;
    const diff = m - anchor;
    let finger = 3;
    if (diff <= -4) { finger = 1; anchor = m + 3; }
    else if (diff <= -2) finger = 2;
    else if (diff <= 1) finger = 3;
    else if (diff <= 3) finger = 4;
    else { finger = 5; anchor = m - 3; }
    return {
      t: n.t, d: n.d, m, finger,
      name: `${pcName(m % 12, flats)}${Math.floor(m / 12) - 1}`,
    };
  });
  return { name: sec.name, beats: beatsPerBar, barCount: sec.barCount, compound, left, right, spans };
}

/** Rysuje czytelny zapis / tabulaturę na pianino (SVG: prawa ręka melodia + lewa ręka akord/bas). */
export function pianoTabSVG(pianoPart, { width = 760, chordSettings = null, key = 'C' } = {}) {
  const len = pianoPart.barCount * pianoPart.beats || 4;
  const leftPad = 56; const rightPad = 14; const top = 28;
  const rhH = 88; const lhH = 38; const gap = 14;
  const W = Math.max(420, width, pianoPart.barCount * 140);
  const H = top + rhH + gap + lhH + 16;
  const x = (t) => leftPad + (t / len) * (W - leftPad - rightPad);

  const rhMidis = pianoPart.right.map((n) => n.m);
  const lo = rhMidis.length ? Math.min(...rhMidis) - 2 : 60;
  const hi = rhMidis.length ? Math.max(...rhMidis) + 2 : 76;
  const span = Math.max(10, hi - lo);
  const yRh = (m) => top + rhH - ((m - lo) / span) * (rhH - 18) - 9;

  let g = '';
  // Tło stref Prawa / Lewa ręka
  g += `<rect x="${leftPad}" y="${top}" width="${W - leftPad - rightPad}" height="${rhH}" rx="6" class="ptab-bg"/>`;
  g += `<rect x="${leftPad}" y="${top + rhH + gap}" width="${W - leftPad - rightPad}" height="${lhH}" rx="6" class="ptab-bg lh"/>`;
  g += `<text x="8" y="${top + rhH / 2 + 4}" class="ptab-lbl rh">Prawa</text>`;
  g += `<text x="8" y="${top + rhH + gap + lhH / 2 + 4}" class="ptab-lbl lh">Lewa</text>`;

  // Linie pomocnicze pięciolinii (siatka wysokości) i kreski taktowe
  for (let i = 1; i < 4; i++) {
    const yy = top + (rhH / 4) * i;
    g += `<line x1="${leftPad}" x2="${W - rightPad}" y1="${yy}" y2="${yy}" class="ptab-grid"/>`;
  }
  for (let b = 0; b <= pianoPart.barCount; b++) {
    const xb = x(b * pianoPart.beats);
    g += `<line x1="${xb}" x2="${xb}" y1="${top}" y2="${top + rhH + gap + lhH}" class="ptab-bar"/>`;
  }

  // Akordy nad taktem i lewa ręka (bas + chwyt)
  const fmt = (ch) => (chordSettings ? formatChord(ch, chordSettings, key) : ch);
  for (const lh of pianoPart.left) {
    const xl = x(lh.t);
    const wl = Math.max(26, (lh.d / len) * (W - leftPad - rightPad) - 6);
    g += `<text x="${xl + 4}" y="17" class="tb-ch">${fmt(lh.chord)}</text>`;
    g += `<rect x="${xl + 3}" y="${top + rhH + gap + 6}" width="${wl}" height="${lhH - 12}" rx="5" class="ptab-lh-box"/>`;
    const notesTxt = lh.names.slice(0, 4).join(' ');
    g += `<text x="${xl + 9}" y="${top + rhH + gap + lhH / 2 + 4}" class="ptab-lh-txt">${notesTxt}</text>`;
  }

  // Prawa ręka (rozpoznana melodia / improwizacja)
  for (const n of pianoPart.right) {
    const xn = x(n.t) + 2;
    const wn = Math.max(28, (n.d / len) * (W - leftPad - rightPad) - 4);
    const yn = yRh(n.m);
    const txt = chordSettings ? `${noteLabel(n.name.replace(/\d+$/, ''), chordSettings, 'notes')}${n.name.match(/\d+$/)?.[0] || ''}` : n.name;
    g += `<g class="ptab-rh-n"><rect x="${xn}" y="${yn - 9}" width="${wn}" height="18" rx="5" class="ptab-rh-box"/>`;
    g += `<text x="${xn + 6}" y="${yn + 4}" class="ptab-rh-txt">${txt}</text></g>`;
  }
  if (!pianoPart.right.length) {
    g += `<text x="${leftPad + 12}" y="${top + rhH / 2 + 4}" class="ptab-empty">W tej sekcji dominuje sam akompaniament (brak wyraźnej linii melodycznej)</text>`;
  }
  return `<svg class="ptab" viewBox="0 0 ${W} ${H}" role="img" aria-label="Zapis na pianino">${g}</svg>`;
}

/** Zapis tekstowy na pianino (do skopiowania / wydruku). */
export function pianoPartToText(pianoPart) {
  const lh = pianoPart.left.map((x) => `${x.chord} [${x.names.join('+')}]`).join(' | ');
  const rh = pianoPart.right.length ? pianoPart.right.map((x) => `${x.name}(p.${x.finger})`).join(' ') : '(akompaniament)';
  return `Sekcja: ${pianoPart.name}\nLewa ręka:  | ${lh} |\nPrawa ręka: ${rh}`;
}

/* ───────────── 9. Główna funkcja analizy PCM oraz dekoder pliku w przeglądarce ───────────── */

/**
 * Analizuje sygnał audio (Float32Array lub tablica kanałów) i zwraca pełny wynik:
 *  - song (gotowy do zapisania w store / otwarcia na scenie),
 *  - key, keyConfidence, alternativeKeys, bpm, timeSignature, tuningCents,
 *  - mainChords (najważniejsze akordy utworu z udziałem %),
 *  - suggestedCapo (najwygodniejsze capo dla gitary),
 *  - guitarParts (tabulatury 2. gitary per sekcja, kompatybilne z parts.js i store.setPart),
 *  - pianoParts (zapis lewej i prawej ręki per sekcja, gotowy dla pianoTabSVG).
 */
export async function analyzePcmAudio(channels, sampleRate, {
  title = 'Rozpoznany utwór',
  mode = 'full',           // 'full' (z 7/sus/basem) | 'simple' (tylko główne trójdźwięki)
  instrument = 'both',     // 'guitar' | 'piano' | 'both'
  melody = false,          // melodia → tabulatura i zapis pianina (domyślnie same akordy; improwizację podpowiada widok utworu)
  tuning = 'standard',
  capo = 0,
  frets = 15,
  onProgress = null,
} = {}) {
  onProgress?.(10, 'Przygotowanie sygnału audio…');
  const { mono, sr } = prepareMono(channels, sampleRate, 22050);
  if (mono.length < sr * 1.2) {
    throw new Error('Nagranie jest za krótkie (wymagane co najmniej 1,5 sekundy dźwięku).');
  }

  const feat = await extractFeatures(mono, sr, onProgress, { melody });
  onProgress?.(64, 'Rozpoznawanie tempa i taktów…');
  await yieldUI();

  let { bpm, beats, timeSignature, beatsPerBar } = detectTempoAndBeats(feat, sr);
  let compound = timeSignature === '6/8';

  onProgress?.(74, 'Rozpoznawanie tonacji i akordów…');
  await yieldUI();
  let { bChroma, bBass, bRms } = beatSyncChroma(feat, beats, sr);
  const keyInfo = detectKeyFromChroma(bChroma, bBass);
  let bars = null;
  let chordEngine = 'net';
  if (!(globalThis.__chordOpts || {}).noNet) {
    try {
      const { runChordNet } = await import('./chordNet.js');
      onProgress?.(75, 'Rozpoznawanie akordów (sieć neuronowa)…');
      const net0 = await runChordNet(channels, sampleRate, (p) => onProgress?.(75 + Math.round(p * 9), 'Rozpoznawanie akordów (sieć neuronowa)…'));
      const net = (globalThis.__chordOpts || {}).noRep ? net0 : repetitionAverage(net0);
      // „Raz” w takcie tam, gdzie najczęściej zmieniają się akordy (perkusja bywa myląca, harmonia rzadziej)
      const ht = tempoFromHarmony(net, feat, sr, bpm);
      if (ht) {
        bpm = ht.bpm;
        beats = trackBeats(feat.onsetEnv, sr / feat.onsetHop, 60 / bpm, 0, feat.durationSec);
        if (ht.k % 3 === 0) { beatsPerBar = bpm >= 112 ? 6 : 3; timeSignature = bpm >= 112 ? '6/8' : '3/4'; } else { beatsPerBar = 4; timeSignature = '4/4'; }
      }
      const meter = ht ? null : harmonicMeter(net, beats);
      if (meter === 3 && beatsPerBar === 4) { beatsPerBar = bpm >= 112 ? 6 : 3; timeSignature = bpm >= 112 ? '6/8' : '3/4'; }
      else if (meter === 4 && beatsPerBar !== 4) { beatsPerBar = 4; timeSignature = '4/4'; }
      compound = timeSignature === '6/8';
      const off = harmonicBarOffset(net, beats, beatsPerBar);
      if (off) {
        beats = shiftBarGrid(beats, off, beatsPerBar);
        ({ bChroma, bBass, bRms } = beatSyncChroma(feat, beats, sr));
      }
      const fallback = recognizeChordsViterbi(bChroma, bBass, bRms, keyInfo.key, { mode, beatsPerBar });
      bars = barsFromNet(net, beats, bChroma, bBass, bRms, keyInfo.key, { mode, beatsPerBar, fallback });
    } catch (e) {
      if (globalThis.__dbg) console.warn('chordNet', e);
      bars = null;
    }
  }
  if (!bars) { chordEngine = 'chroma'; bars = recognizeChordsViterbi(bChroma, bBass, bRms, keyInfo.key, { mode, beatsPerBar }); }
  if (!bars.length) throw new Error('Nie udało się wyznaczyć taktów ani akordów z tego nagrania.');

  // Doprecyzowanie tonacji durowej vs równoległej molowej (np. G-dur vs e-moll) na podstawie rozpoznanej kadencji akordów
  try {
    const allBarChords = bars.flatMap((b) => b.chords);
    const chordKey = detectKey(allBarChords);
    if (chordKey && chordKey !== keyInfo.key) {
      const k1Pc = noteToPc(keyInfo.key.replace(/m$/, ''));
      const k2Pc = noteToPc(chordKey.replace(/m$/, ''));
      const m1 = /m$/.test(keyInfo.key); const m2 = /m$/.test(chordKey);
      const isRelative = (m1 !== m2) && ((m1 && (k1Pc + 3) % 12 === k2Pc) || (m2 && (k2Pc + 3) % 12 === k1Pc));
      if (isRelative || (chordEngine === 'chroma' && keyInfo.alternatives.includes(chordKey))) {
        keyInfo.alternatives = [keyInfo.key, ...keyInfo.alternatives.filter((x) => x !== chordKey)].slice(0, 3);
        keyInfo.key = chordKey;
      }
    }
  } catch { /* zostaw tonację z chromagramu */ }
  // Tonacja, do której pasują rozpoznane akordy: chromagram myli się, gdy melodia, szum albo brak basu
  // przeważają (np. G-dur zamiast a-moll przy C, G, F, Am, E). Zmiana tylko przy wyraźnie lepszym dopasowaniu.
  try {
    const fit = keyFitFromChords(bars);
    const cur = fit.score(keyInfo.key);
    if (globalThis.__dbg) console.log('dopasowanie tonacji', keyInfo.key, cur.toFixed(2), fit.best, fit.bestScore.toFixed(2));
    if (fit.best && fit.best !== keyInfo.key && fit.bestScore >= cur + 0.08 && fit.bestScore >= 0.8) {
      if (globalThis.__dbg) console.log('tonacja z akordów', keyInfo.key, cur.toFixed(2), '→', fit.best, fit.bestScore.toFixed(2));
      keyInfo.alternatives = [keyInfo.key, ...keyInfo.alternatives.filter((x) => x !== fit.best)].slice(0, 3);
      keyInfo.key = fit.best;
    }
  } catch { /* zostaw */ }
  // Dur czy równoległa molowa (G-dur / e-moll): ta sama skala, rozstrzyga rola akordów.
  // Kolejność vi–IV–I–V jest w uwielbieniu bardzo częsta i nie robi z piosenki molowej; moll wymaga przewagi
  // akordu vi, dominanty molowej (np. H-dur w e-moll) albo początku i końca na vi.
  try {
    const minorNow = /m$/.test(keyInfo.key);
    const tonicPc = noteToPc(keyInfo.key.replace(/m$/, ''));
    const majPc = minorNow ? (tonicPc + 3) % 12 : tonicPc; const minPc = (majPc + 9) % 12;
    const d = new Map(); let tot = 0;
    const rq = (c) => { const m = c.match(/^([A-H][#b]?)(.*)$/); if (!m) return null; const q = m[2].split('/')[0]; return [noteToPc(m[1]), /^m(?!aj)/.test(q) ? 'm' : /^dim/.test(q) ? 'd' : 'M']; };
    for (const b of bars) for (const c of b.chords) { const x = rq(c); if (!x) continue; const k = x.join(); d.set(k, (d.get(k) || 0) + 1 / b.chords.length); tot += 1 / b.chords.length; }
    const D = (pc, q) => d.get([pc, q].join()) || 0;
    const seq = bars.flatMap((b) => b.chords).map(rq).filter(Boolean);
    const X = tot * 0.06;
    const is = (x, pc, q) => x && x[0] === pc && x[1] === q;
    const sMaj = D(majPc, 'M') + (is(seq[0], majPc, 'M') ? X : 0) + (is(seq[seq.length - 1], majPc, 'M') ? X : 0);
    // kadencje molowe: dominanta durowa przechodząca w akord molowy (E → Am) – mocny znak tonacji molowej
    let cad = 0; for (let q = 1; q < seq.length; q++) if (is(seq[q - 1], (minPc + 7) % 12, 'M') && is(seq[q], minPc, 'm')) cad++;
    const sMin = D(minPc, 'm') + 2 * D((minPc + 7) % 12, 'M') + (is(seq[0], minPc, 'm') ? X : 0) + (is(seq[seq.length - 1], minPc, 'm') ? X : 0) + Math.min(4, cad) * 0.4 * X;
    if (globalThis.__dbg) console.log('dur/moll', sMaj.toFixed(1), sMin.toFixed(1));
    if (tot >= 8) {
      const want = sMin > sMaj * 1.25 ? `${pcName(minPc, keyPrefersFlats(keyInfo.key))}m` : pcName(majPc, keyPrefersFlats(keyInfo.key));
      if (want !== keyInfo.key && (/m$/.test(want) !== minorNow)) {
        keyInfo.alternatives = [keyInfo.key, ...keyInfo.alternatives.filter((x) => x !== want)].slice(0, 3);
        keyInfo.key = want;
      }
    }
  } catch { /* zostaw */ }

  onProgress?.(84, 'Układanie sekcji i głównych akordów…');
  await yieldUI();
  const rawSections = segmentSections(bars);

  // Główne akordy (ranking wg łącznej liczby wystąpień)
  const chordCounts = new Map();
  let totalCh = 0;
  for (const b of bars) {
    for (const c of b.chords) { chordCounts.set(c, (chordCounts.get(c) || 0) + 1 / b.chords.length); totalCh += 1 / b.chords.length; }
  }
  const mainChords = [...chordCounts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([chord, weight]) => ({ chord, pct: Math.round((weight / Math.max(1, totalCh)) * 100) }));

  // Ekstrakcja melodii / improwizacji dla gitary i pianina
  if (melody) { onProgress?.(91, 'Tworzenie tabulatury na gitarę i zapisu na pianino…'); await yieldUI(); }
  const open = stringMidis(TUNINGS[tuning]?.notes || TUNINGS.standard.notes);
  let win = [2, 7];
  try { win = boxWindow(keyInfo.key, open, frets); } catch { /* domyślne */ }

  const guitarParts = {};
  const pianoParts = {};
  for (let sIdx = 0; melody && sIdx < rawSections.length; sIdx++) {
    const sec = rawSections[sIdx];
    const lead = extractSectionLead(sec, feat, beats, sr, keyInfo.key, beatsPerBar, compound);
    const barTokens = sec.bars.split('|').map((b) => b.trim()).filter(Boolean);
    const barIdx = []; let ci = 0;
    for (const bt of barTokens) barIdx.push(bt.split(/\s+/).filter(Boolean).map(() => ci++));
    const secCtx = { chords: sec.chords, bars: barIdx, beats: beatsPerBar, compound, key: keyInfo.key, window: win, open, capo, frets, bpm };

    if (instrument === 'guitar' || instrument === 'both') {
      const placed = assignGuitarFrets(lead, open, capo, frets, win);
      guitarParts[sIdx] = {
        part: { role: 'riff', variant: 0, seed: 1, name: 'Rozpoznane z audio', notes: placed },
        ctx: secCtx,
      };
    }
    if (instrument === 'piano' || instrument === 'both') {
      pianoParts[sIdx] = buildPianoPart(sec, lead, keyInfo.key, beatsPerBar, compound);
    }
  }

  // Podpowiedź capo dla gitary (jeśli tonacja ma trudne chwyty barowe)
  let suggestedCapo = null;
  try {
    const opts = capoOptions(keyInfo.key, 7);
    const openCapo = opts.find((o) => o.capo === 0);
    const best = opts[0];
    if (best && best.capo > 0 && (!openCapo || best.difficulty + 2 < openCapo.difficulty)) {
      suggestedCapo = best;
    }
  } catch { /* pomiń */ }

  const norm = normalizeSong({
    title: String(title || 'Rozpoznany utwór').trim(),
    key: keyInfo.key,
    bpm,
    timeSignature,
    capo: 0,
    notes: `Rozpoznano z nagrania audio (${bpm} BPM, ${timeSignature}${Math.abs(feat.tuningCents) >= 12 ? `, strój ${feat.tuningCents > 0 ? '+' : ''}${feat.tuningCents} ct` : ''}). Główne akordy: ${mainChords.slice(0, 5).map((x) => `{${x.chord}}`).join(' ')}.`,
    sections: rawSections.map((s) => ({ name: s.name, repeat: s.repeat, chords: s.chords, bars: s.bars })),
  });
  if (!norm.song) throw new Error('Nie udało się zbudować utworu z rozpoznanych akordów.');

  const beatTimeAt = (bIdx) => {
    if (!beats.length) return 0;
    const i = Math.max(0, Math.min(beats.length - 1, Math.floor(bIdx)));
    const frac = bIdx - i;
    const step = beats.length > 1 ? beats[1] - beats[0] : 60 / bpm;
    return beats[i] + frac * step;
  };
  const sectionTiming = rawSections.map((s) => ({
    name: s.name,
    startSec: +beatTimeAt(s.startBeat).toFixed(2),
    endSec: +beatTimeAt(s.endBeat).toFixed(2),
    chords: s.chords,
  }));
  const chordEvents = bars.flatMap((b) => {
    const t0 = beatTimeAt(b.startBeat);
    const t1 = beatTimeAt(b.endBeat);
    const step = (t1 - t0) / Math.max(1, b.chords.length);
    return b.chords.map((chord, idx) => ({
      chord,
      startSec: +(t0 + idx * step).toFixed(2),
      endSec: +(t0 + (idx + 1) * step).toFixed(2),
      ...(b.conf ? { conf: b.conf[idx], alts: b.alts[idx] } : {}),
    }));
  });

  onProgress?.(100, 'Gotowe!');
  return {
    song: norm.song,
    key: keyInfo.key,
    keyConfidence: keyInfo.confidence,
    alternativeKeys: keyInfo.alternatives,
    bpm,
    timeSignature,
    tuningCents: feat.tuningCents,
    durationSec: feat.durationSec,
    barCount: bars.length,
    mainChords,
    suggestedCapo,
    guitarParts,
    pianoParts,
    sectionTiming,
    chordEvents,
    chordEngine,
    sectionBars: rawSections.map((s) => s.barInfo),
    barTiming: bars.map((b) => ({ t0: +beatTimeAt(b.startBeat).toFixed(2), t1: +beatTimeAt(b.endBeat).toFixed(2), chords: b.chords, conf: b.conf, alts: b.alts })),
  };
}

/** Dekoduje plik MP3 / WAV / M4A / OGG w przeglądarce i uruchamia analizę. */
export async function analyzeAudioFile(file, options = {}) {
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) throw new Error('Ta przeglądarka nie obsługuje Web Audio API.');
  options.onProgress?.(4, 'Dekodowanie pliku audio…');
  const buf = await file.arrayBuffer();
  const ctx = new AC();
  try {
    const audioBuf = await ctx.decodeAudioData(buf.slice(0));
    const channels = [];
    for (let c = 0; c < audioBuf.numberOfChannels; c++) channels.push(audioBuf.getChannelData(c));
    const title = options.title || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().replace(/^./, (c) => c.toLocaleUpperCase('pl')) || 'Rozpoznany utwór';
    const res = await analyzePcmAudio(channels, audioBuf.sampleRate, { ...options, title });
    res.sampleRate = audioBuf.sampleRate;
    res.channels = channels;
    return res;
  } finally {
    try { await ctx.close(); } catch { /* pomiń */ }
  }
}
