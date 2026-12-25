// Rozpoznawanie akordów siecią neuronową (dur/moll + brak akordu), działające w całości w przeglądarce.
// Model: F. Korzeniowski, G. Widmer, „A Fully Convolutional Deep Auditory Model for Musical Chord Recognition”
// (MLSP 2016), wagi z biblioteki madmom (CPJKU), licencja CC BY-NC-SA 4.0 – patrz models/LICENSE-chordnet.txt.
import { fftRadix2 } from './audioAnalyze.js';
import { CONV_WASM_B64 } from './chordNetWasm.js';

const SR = 44100;
const ROOTS_FROM_A = [9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8]; // klasa 0 = A, 1 = A# … (kolejność modelu)
let MODEL = null;

function f16ToF32(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i]; const s = h & 0x8000 ? -1 : 1; const e = (h >> 10) & 0x1f; const m = h & 0x3ff;
    out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return out;
}

async function readAsset(name) {
  // Wagi w module JS: działają tak samo w PWA, w wersji w jednym pliku, offline i w testach
  const { CHORDNET_META, CHORDNET_F16 } = await import('./chordNetWeights.js');
  if (name.endsWith('.json')) return new TextEncoder().encode(CHORDNET_META);
  const bin = typeof atob === 'function' ? atob(CHORDNET_F16) : Buffer.from(CHORDNET_F16, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function loadChordNet() {
  if (MODEL) return MODEL;
  const meta = JSON.parse(new TextDecoder().decode(await readAsset('chordnet.json')));
  const raw = await readAsset('chordnet.f16');
  const w = f16ToF32(new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1));
  let off = 0;
  const take = (n) => { const a = w.subarray(off, off + n); off += n; return a; };
  const layers = meta.layers.map((l) => {
    if (l.t !== 'conv') return l;
    const src = take(l.cout * l.cin * l.kt * l.kf); // [cout][cin][kt][kf]
    // Przestaw na [kt][kf][cin][cout] – wewnętrzna pętla po kanałach wyjściowych jest wtedy ciągła w pamięci
    const wr = new Float32Array(src.length);
    for (let co = 0; co < l.cout; co++) for (let ci = 0; ci < l.cin; ci++) for (let t = 0; t < l.kt; t++) for (let f = 0; f < l.kf; f++) {
      wr[((t * l.kf + f) * l.cin + ci) * l.cout + co] = src[((co * l.cin + ci) * l.kt + t) * l.kf + f];
    }
    return { ...l, w: wr, scale: Float32Array.from(take(l.cout)), shift: Float32Array.from(take(l.cout)) };
  });
  const nS = meta.crf.nS; const nIn = meta.crf.nIn;
  const crf = { W: Float32Array.from(take(nIn * nS)), A: Float32Array.from(take(nS * nS)), c: Float32Array.from(take(nS)), pi: Float32Array.from(take(nS)), tau: Float32Array.from(take(nS)), nS, nIn };
  MODEL = { layers, bands: meta.bands, crf, frame: meta.frame, hop: meta.hop };
  MODEL.wasm = await initWasm(layers).catch(() => null); // bez SIMD → wolniejsza ścieżka w JS
  return MODEL;
}

/** Mono 44,1 kHz (średnia kanałów, interpolacja liniowa). */
export function toMono44k(channels, sampleRate) {
  if (channels instanceof Float32Array || typeof channels[0] === 'number') channels = [channels];
  const n = channels[0].length;
  const mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i] += ch[i] / channels.length;
  if (sampleRate === SR) return mono;
  const ratio = sampleRate / SR; const m = Math.floor(n / ratio);
  const out = new Float32Array(m);
  for (let i = 0; i < m; i++) { const x = i * ratio; const k = Math.floor(x); const fr = x - k; out[i] = mono[k] * (1 - fr) + (mono[k + 1] ?? mono[k]) * fr; }
  return out;
}

/** Widmo logarytmiczne w pasmach półtonowych (24 pasma/oktawę, 60–2600 Hz), 10 ramek/s – jak w madmom. */
export async function logFiltSpec(x, model, yieldUI) {
  const N = model.frame; const hop = model.hop; const half = N >> 1;
  const T = Math.ceil(x.length / hop);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float32Array(N); const im = new Float32Array(N); const mag = new Float32Array(half);
  const B = model.bands.length; const out = new Float32Array(T * B);
  for (let t = 0; t < T; t++) {
    const c = Math.round(t * hop);
    for (let i = 0; i < N; i++) { const s = c - half + i; re[i] = (s >= 0 && s < x.length ? x[s] : 0) * win[i]; im[i] = 0; }
    fftRadix2(re, im);
    for (let k = 0; k < half; k++) mag[k] = Math.hypot(re[k], im[k]);
    for (let b = 0; b < B; b++) {
      const [s0, ws] = model.bands[b]; let v = 0;
      for (let j = 0; j < ws.length; j++) v += mag[s0 + j] * ws[j];
      out[t * B + b] = Math.log10(v + 1);
    }
    if (yieldUI && (t & 63) === 63) await yieldUI(t / T);
  }
  return { data: out, T, B };
}

function convBnRelu(inp, T, F, l) {
  const { cin, cout, kt, kf, w, scale, shift } = l;
  const To = T - kt + 1; const Fo = F - kf + 1;
  const out = new Float32Array(To * Fo * cout);
  // Kolejność pętli: każdy wiersz wag (jeden dźwięk wejściowy × wszystkie kanały wyjściowe) czytany raz na blok –
  // wagi ostatniej warstwy (3,5 MB) nie mieszczą się w pamięci podręcznej procesora.
  for (let dt = 0; dt < kt; dt++) for (let df = 0; df < kf; df++) for (let ci = 0; ci < cin; ci++) {
    const wo = ((dt * kf + df) * cin + ci) * cout;
    const wrow = w.subarray(wo, wo + cout);
    for (let t = 0; t < To; t++) {
      const ib = ((t + dt) * F + df) * cin + ci;
      let ob = t * Fo * cout;
      for (let f = 0; f < Fo; f++, ob += cout) {
        const v = inp[ib + f * cin]; if (v === 0) continue;
        for (let co = 0; co < cout; co++) out[ob + co] += v * wrow[co];
      }
    }
  }
  for (let o = 0; o < out.length; o += cout) for (let co = 0; co < cout; co++) {
    const y = out[o + co] * scale[co] + shift[co]; out[o + co] = y > 0 ? y : 0;
  }
  return { a: out, T: To, F: Fo };
}

// Jądro splotu w WebAssembly (SIMD): wagi ładowane raz do pamięci modułu, dwa bufory aktywacji na zmianę
const MAX_ACT = 160 * 113 * 64; // największa aktywacja w bloku 128 ramek (+ kontekst)
async function initWasm(layers) {
  if (typeof WebAssembly === 'undefined') return null;
  const bin = typeof atob === 'function' ? Uint8Array.from(atob(CONV_WASM_B64), (c) => c.charCodeAt(0)) : Uint8Array.from(Buffer.from(CONV_WASM_B64, 'base64'));
  let nW = 0; for (const l of layers) if (l.t === 'conv') nW += l.w.length + 2 * l.cout;
  const BASE = 1 << 20; // pierwszy 1 MB: stos i dane modułu
  const bytes = BASE + 4 * (nW + 3 * MAX_ACT);
  const memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) });
  const { instance } = await WebAssembly.instantiate(bin, { env: { memory } });
  const f32 = new Float32Array(memory.buffer);
  let p = BASE >> 2;
  const ptr = new Map();
  for (const l of layers) {
    if (l.t !== 'conv') continue;
    const o = { w: p }; f32.set(l.w, p); p += l.w.length;
    o.scale = p; f32.set(l.scale, p); p += l.cout;
    o.shift = p; f32.set(l.shift, p); p += l.cout;
    ptr.set(l, o);
  }
  const bufA = p; const bufB = p + MAX_ACT;
  return { conv: instance.exports.conv, f32, ptr, bufA, bufB };
}

function convWasm(wm, inPtr, T, F, l, outPtr) {
  const o = wm.ptr.get(l);
  wm.conv(inPtr * 4, T, F, l.cin, o.w * 4, l.cout, l.kt, l.kf, o.scale * 4, o.shift * 4, outPtr * 4);
  return { T: T - l.kt + 1, F: F - l.kf + 1 };
}

function poolFreq(inp, T, F, C) {
  const Fo = F >> 1; const out = new Float32Array(T * Fo * C);
  for (let t = 0; t < T; t++) for (let f = 0; f < Fo; f++) for (let c = 0; c < C; c++) {
    const a = inp[(t * F + 2 * f) * C + c]; const b = inp[(t * F + 2 * f + 1) * C + c];
    out[(t * Fo + f) * C + c] = a > b ? a : b;
  }
  return { a: out, T, F: Fo };
}

/** Cechy 128-wymiarowe na ramkę (sieć konwolucyjna + uśrednienie superramek). Liczone w blokach, żeby oszczędzać pamięć. */
export async function chordFeatures(spec, model, yieldUI) {
  const { data, T, B } = spec; const PAD = 11; const CTX = 22; const BLOCK = 128;
  const feat = new Float32Array(T * 128);
  for (let a = 0; a < T; a += BLOCK) {
    const b = Math.min(T, a + BLOCK); const len = b - a + CTX;
    let x = new Float32Array(len * B);
    for (let i = 0; i < len; i++) { const src = a + i - PAD; if (src >= 0 && src < T) x.set(data.subarray(src * B, src * B + B), i * B); }
    let cur = { a: x, T: len, F: B }; let C = 1;
    const wm = model.wasm;
    if (wm) {
      // aktywacje w pamięci WASM; pooling w JS na widoku tej pamięci
      let src = wm.bufA; let dst = wm.bufB;
      wm.f32.set(x, src);
      let T2 = len; let F2 = B;
      for (const l of model.layers) {
        if (l.t === 'conv') { ({ T: T2, F: F2 } = convWasm(wm, src, T2, F2, l, dst)); C = l.cout; }
        else {
          const pr = poolFreq(wm.f32.subarray(src, src + T2 * F2 * C), T2, F2, C);
          wm.f32.set(pr.a, dst); F2 = pr.F;
        }
        [src, dst] = [dst, src];
        if (yieldUI) await yieldUI(a / T);
      }
      cur = { a: wm.f32.subarray(src, src + T2 * F2 * C), T: T2, F: F2 };
    } else {
      for (const l of model.layers) {
        if (l.t === 'conv') { cur = convBnRelu(cur.a, cur.T, cur.F, l); C = l.cout; } else cur = poolFreq(cur.a, cur.T, cur.F, C);
        if (yieldUI) await yieldUI(a / T);
      }
    }
    // cur.T = b - a + 2 → superramki po 3 ramki, średnia po czasie i częstotliwości
    for (let t = 0; t < b - a; t++) {
      const o = (a + t) * 128;
      for (let d = 0; d < 3; d++) for (let f = 0; f < cur.F; f++) {
        const ib = ((t + d) * cur.F + f) * C;
        for (let c = 0; c < C; c++) feat[o + c] += cur.a[ib + c];
      }
      const inv = 1 / (3 * cur.F); for (let c = 0; c < 128; c++) feat[o + c] *= inv;
    }
  }
  return feat;
}

/** Dekodowanie CRF (Viterbi) + prawdopodobieństwa klas na ramkę (softmax wyników). */
export function decodeChords(feat, T, model) {
  const { W, A, c, pi, tau, nS, nIn } = model.crf;
  const em = new Float32Array(T * nS);
  for (let t = 0; t < T; t++) for (let s = 0; s < nS; s++) {
    let v = c[s]; for (let k = 0; k < nIn; k++) v += feat[t * nIn + k] * W[k * nS + s]; em[t * nS + s] = v;
  }
  const bt = new Uint8Array(T * nS); let vit = Float32Array.from(pi); const nv = new Float32Array(nS);
  for (let t = 0; t < T; t++) {
    for (let s = 0; s < nS; s++) {
      let best = -Infinity; let arg = 0;
      for (let p = 0; p < nS; p++) { const v = vit[p] + A[p * nS + s]; if (v > best) { best = v; arg = p; } }
      bt[t * nS + s] = arg; nv[s] = em[t * nS + s] + best;
    }
    vit = Float32Array.from(nv);
  }
  for (let s = 0; s < nS; s++) vit[s] += tau[s];
  const path = new Uint8Array(T); let last = 0; for (let s = 1; s < nS; s++) if (vit[s] > vit[last]) last = s;
  path[T - 1] = last; for (let t = T - 1; t > 0; t--) path[t - 1] = bt[t * nS + path[t]];
  const prob = new Float32Array(T * nS);
  for (let t = 0; t < T; t++) {
    let mx = -Infinity; for (let s = 0; s < nS; s++) mx = Math.max(mx, em[t * nS + s]);
    let z = 0; for (let s = 0; s < nS; s++) { const e = Math.exp(em[t * nS + s] - mx); prob[t * nS + s] = e; z += e; }
    for (let s = 0; s < nS; s++) prob[t * nS + s] /= z;
  }
  return { path, prob, nS, fps: SR / model.hop };
}

/** Klasa modelu → { root (0 = C), minor } albo null dla „brak akordu”. */
export function classToChord(k) {
  if (k === 24) return null;
  return { root: ROOTS_FROM_A[k % 12], minor: k >= 12 };
}

/** Pełny przebieg: kanały audio → ścieżka akordów 10 ramek/s z prawdopodobieństwami. */
export async function runChordNet(channels, sampleRate, onProgress) {
  const model = await loadChordNet();
  const x = toMono44k(channels, sampleRate);
  const y = async (p) => { onProgress?.(p); await new Promise((r) => setTimeout(r, 0)); };
  const spec = await logFiltSpec(x, model, (p) => y(p * 0.15));
  const feat = await chordFeatures(spec, model, (p) => y(0.15 + p * 0.85));
  return { ...decodeChords(feat, spec.T, model), T: spec.T, spec, feat };
}
