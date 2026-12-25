// vocalSep.js — oddzielanie głosu od instrumentów przed spisywaniem tekstu.
// Model MDX-Net „Kim Vocal 2” (Ultimate Vocal Remover, ONNX, licencja Apache-2.0, ok. 33 MB),
// uruchamiany w przeglądarce przez ONNX Runtime Web. Pobierany przy pierwszym użyciu i zapisywany w pamięci podręcznej.

const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
// fp16 (33 MB): procesor i karty graficzne z obsługą fp16; fp32 (67 MB): karty graficzne bez fp16
// Ile wątków procesora dla modeli: połowa rdzeni (1–4), żeby reszta komputera działała płynnie
export function gentleThreads() {
  if (!globalThis.crossOriginIsolated) return 1;
  return Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}
/** Krótka przerwa między fragmentami: system i ekran dostają czas procesora i karty graficznej. */
export const breathe = (ms = 40) => new Promise((r) => setTimeout(r, ms));
/** Przerwanie na życzenie użytkownika (przycisk „Zatrzymaj”). */
export function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Zatrzymano.', 'AbortError');
}

export const VOCAL_MODEL_F16 = 'https://huggingface.co/diarizeapp/uvr-kim-vocal-2/resolve/main/Kim_Vocal_2.fp16.onnx';
export const VOCAL_MODEL_F32 = 'https://huggingface.co/aaatmy/uvr-mdx-net-onnx/resolve/main/Kim_Vocal_2.onnx';
const CACHE = 'improvizator-modele';
const NFFT = 7680; const HOP = 1024; const DF = 3072; const DT = 256; const SR = 44100;

/* ── FFT o długości 7680 = 2^9 · 3 · 5 (mieszana podstawa, rekurencja z gotowymi twiddle) ── */
function makeFFT(n) {
  const factors = []; let m = n;
  for (const p of [4, 2, 3, 5]) while (m % p === 0) { factors.push(p); m /= p; }
  if (m !== 1) throw new Error('FFT: nieobsługiwana długość');
  const cos = new Float64Array(n); const sin = new Float64Array(n);
  for (let k = 0; k < n; k++) { cos[k] = Math.cos((-2 * Math.PI * k) / n); sin[k] = Math.sin((-2 * Math.PI * k) / n); }
  const tmpR = new Float64Array(n); const tmpI = new Float64Array(n);
  // iteracyjnie: permutacja cyfr w mieszanej podstawie, potem motylki etapami
  const perm = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i; let r = 0; let base = n;
    for (const p of factors) { base /= p; r += (x % p) * base; x = Math.floor(x / p); }
    perm[i] = r;
  }
  return (re, im) => {
    for (let i = 0; i < n; i++) { tmpR[perm[i]] = re[i]; tmpI[perm[i]] = im[i]; }
    let len = 1;
    for (let f = factors.length - 1; f >= 0; f--) {
      const p = factors[f]; const span = len * p; const tw = n / span;
      for (let start = 0; start < n; start += span) {
        for (let k = 0; k < len; k++) {
          // zbierz p wejść z twiddle
          const xr = []; const xi = [];
          for (let q = 0; q < p; q++) {
            const idx = start + k + q * len; const t = (q * k * tw) % n;
            const a = tmpR[idx]; const b = tmpI[idx];
            xr.push(a * cos[t] - b * sin[t]); xi.push(a * sin[t] + b * cos[t]);
          }
          for (let s = 0; s < p; s++) {
            let sr = 0; let si = 0;
            for (let q = 0; q < p; q++) { const t = ((q * s) % p) * (n / p); sr += xr[q] * cos[t] - xi[q] * sin[t]; si += xr[q] * sin[t] + xi[q] * cos[t]; }
            const o = start + k + s * len; re[o] = sr; im[o] = si;
          }
        }
      }
      for (let i = 0; i < n; i++) { tmpR[i] = re[i]; tmpI[i] = im[i]; }
      len = span;
    }
    for (let i = 0; i < n; i++) { re[i] = tmpR[i]; im[i] = tmpI[i]; }
  };
}

let FFT = null; let WIN = null;
function prep() {
  if (FFT) return;
  FFT = makeFFT(NFFT);
  WIN = new Float64Array(NFFT); for (let i = 0; i < NFFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT);
}

/** STFT fragmentu (center=True, odbicie na brzegach): zwraca DT ramek po DF pasm (re, im) w układzie [pasmo][ramka]. */
function stftChunk(seg) {
  const p = NFFT / 2; const L = seg.length;
  const at = (j) => { let k = j - p; if (k < 0) k = -k; if (k >= L) k = 2 * (L - 1) - k; return seg[Math.max(0, Math.min(L - 1, k))]; };
  const re = new Float32Array(DF * DT); const im = new Float32Array(DF * DT);
  const fr = new Float64Array(NFFT); const fi = new Float64Array(NFFT);
  for (let t = 0; t < DT; t++) {
    for (let i = 0; i < NFFT; i++) { fr[i] = at(t * HOP + i) * WIN[i]; fi[i] = 0; }
    FFT(fr, fi);
    for (let f = 0; f < DF; f++) { re[f * DT + t] = fr[f]; im[f * DT + t] = fi[f]; }
  }
  return { re, im };
}
/** Odwrotna STFT (pasma powyżej DF wyzerowane), nakładanie z normalizacją okna; zwraca próbki [trim, trim+gen). */
function istftChunk(vr, vi, chunk, trim, gen) {
  const total = NFFT + HOP * (DT - 1);
  const out = new Float64Array(total); const ws = new Float64Array(total);
  const fr = new Float64Array(NFFT); const fi = new Float64Array(NFFT);
  for (let t = 0; t < DT; t++) {
    fr.fill(0); fi.fill(0);
    for (let f = 0; f < DF; f++) { fr[f] = vr[f * DT + t]; fi[f] = -vi[f * DT + t]; }
    for (let f = 1; f < DF; f++) { fr[NFFT - f] = vr[f * DT + t]; fi[NFFT - f] = vi[f * DT + t]; }
    // IFFT przez FFT sprzężenia: x = conj(FFT(conj(X))) / N
    FFT(fr, fi);
    for (let i = 0; i < NFFT; i++) { const v = (fr[i] / NFFT) * WIN[i]; out[t * HOP + i] += v; ws[t * HOP + i] += WIN[i] * WIN[i]; }
  }
  const p = NFFT / 2; const y = new Float32Array(gen);
  for (let i = 0; i < gen; i++) { const k = p + trim + i; y[i] = ws[k] > 1e-8 ? out[k] / ws[k] : 0; }
  return y;
}

async function fetchModel(url, onProgress) {
  let cache = null;
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch { /* bez pamięci podręcznej */ }
  const res = await fetch(url);
  if (!res.ok) throw new Error('Nie udało się pobrać modelu oddzielania głosu.');
  const total = Number(res.headers.get('content-length')) || 33.4e6;
  const reader = res.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(Math.min(1, got / total)); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  try { await cache?.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* pomiń */ }
  return buf;
}

let SESSION = null; let ORT = null; let VOCAL_DEVICE = null;
/** 'gpu' gdy model liczy karta graficzna (szybko), 'cpu' gdy procesor (wolno), null przed pierwszym użyciem. */
export const vocalDevice = () => VOCAL_DEVICE;
async function session(onProgress) {
  if (SESSION) return SESSION;
  try { ORT = await import(`${ORT_CDN}ort.webgpu.min.mjs`); } catch { throw new Error('Brak internetu, nie można pobrać silnika oddzielania głosu.'); }
  ORT.env.wasm.wasmPaths = ORT_CDN;
  ORT.env.wasm.numThreads = gentleThreads();
  let gpu = null;
  try { gpu = globalThis.navigator?.gpu ? await navigator.gpu.requestAdapter() : null; } catch { gpu = null; }
  const url = gpu && !gpu.features?.has?.('shader-f16') ? VOCAL_MODEL_F32 : VOCAL_MODEL_F16;
  const bytes = await fetchModel(url, onProgress);
  const opts = { graphOptimizationLevel: 'all' };
  if (gpu) {
    try { SESSION = await ORT.InferenceSession.create(bytes, { ...opts, executionProviders: ['webgpu'] }); VOCAL_DEVICE = 'gpu'; return SESSION; } catch { /* zapasowo procesor */ }
  }
  const cpuBytes = url === VOCAL_MODEL_F16 ? bytes : await fetchModel(VOCAL_MODEL_F16, onProgress);
  SESSION = await ORT.InferenceSession.create(cpuBytes, { ...opts, executionProviders: ['wasm'] });
  VOCAL_DEVICE = 'cpu';
  return SESSION;
}

function toMono44k(channels, rate) {
  const list = Array.isArray(channels) ? channels : [channels];
  const n = list[0].length; const mono = new Float32Array(n);
  for (const c of list) for (let i = 0; i < n; i++) mono[i] += c[i] / list.length;
  if (rate === SR) return mono;
  const outLen = Math.floor((n * SR) / rate); const out = new Float32Array(outLen); const r = rate / SR;
  for (let i = 0; i < outLen; i++) { const x = i * r; const k = Math.floor(x); const f = x - k; out[i] = mono[k] * (1 - f) + (mono[k + 1] ?? mono[k]) * f; }
  return out;
}

/**
 * Zwraca sam głos (mono 44,1 kHz) z nagrania. onProgress(ułamek 0..1, opis).
 */
export async function separateVocals(channels, sampleRate, { onProgress = null, signal = null } = {}) {
  prep();
  const sess = await session((p) => onProgress?.(p * 0.15, `Pobieranie modelu oddzielania głosu (${Math.round(p * 100)}%)…`));
  const x = toMono44k(channels, sampleRate);
  const chunk = HOP * (DT - 1); const trim = NFFT / 2; const gen = chunk - 2 * trim;
  const pad = gen - (x.length % gen);
  const mix = new Float32Array(trim + x.length + pad + trim); mix.set(x, trim);
  const out = new Float32Array(x.length + pad);
  const steps = Math.ceil((mix.length - 2 * trim) / gen); let step = 0;
  const inp = new Float32Array(4 * DF * DT);
  for (let i = 0; i + 2 * trim < mix.length; i += gen) {
    const seg = mix.subarray(i, i + chunk);
    const _t0 = performance.now();
    const { re, im } = stftChunk(seg);
    const _t1 = performance.now();
    inp.set(re, 0); inp.set(im, DF * DT); inp.set(re, 2 * DF * DT); inp.set(im, 3 * DF * DT);
    const res = await sess.run({ input: new ORT.Tensor('float32', inp, [1, 4, DF, DT]) });
    const _t2 = performance.now();
    const o = res.output.data; const S = DF * DT;
    const vr = new Float32Array(S); const vi = new Float32Array(S);
    for (let k = 0; k < S; k++) { vr[k] = (o[k] + o[2 * S + k]) / 2; vi[k] = (o[S + k] + o[3 * S + k]) / 2; }
    const y = istftChunk(vr, vi, chunk, trim, gen);
    out.set(y.subarray(0, Math.min(gen, out.length - i)), i);
    if (globalThis.__dbg) console.log(VOCAL_DEVICE, 'stft', Math.round(_t1 - _t0), 'model', Math.round(_t2 - _t1), 'istft', Math.round(performance.now() - _t2));
    step++;
    onProgress?.(0.15 + 0.85 * (step / steps), 'Oddzielanie głosu od instrumentów…');
    await breathe(VOCAL_DEVICE === 'gpu' ? 60 : 30);
    checkAbort(signal);
  }
  const v = out.subarray(0, x.length);
  for (let i = 0; i < v.length; i++) v[i] *= 1.009;
  return { pcm: v, sampleRate: SR };
}
export const _test = { makeFFT, stftChunk: (s) => { prep(); return stftChunk(s); } };
