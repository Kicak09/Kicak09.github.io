// audio.js — brzmienia i odtwarzacz podkładu (Web Audio, bez plików z próbkami).
//
// Instrumenty są syntezowane do buforów przy pierwszym użyciu danego dźwięku i trzymane w pamięci:
//  • gitara akustyczna / elektryczna i bas – model struny Karplusa-Stronga (z dostrojeniem ułamkowym),
//  • fortepian – synteza addytywna: składowe lekko nieharmoniczne, dwuetapowe wybrzmienie, dwie struny, młoteczek,
//  • piano elektryczne – FM w stylu Rhodesa,
//  • perkusja – stopa, werbel, rim, hi-hat, talerze, shaker, tomy,
//  • plama, organy i syntezator – na żywo z oscylatorów.
// Aranżację (co i kiedy zagrać) liczy arranger.js.

import { meter } from './timeline.js';
import { arrangeStep, resolveStyle, resolveVoices, pianoVoicing, guitarVoicing, bassMidi } from './arranger.js';

import { loadActive, nearestSample, onSamplesChange } from './samples.js';

let ctx = null;
let bus = null;   // kompresor na wyjściu
let inp = null;   // wejście miksu: filtr górnoprzepustowy (bez dudnienia, którego głośniki i tak nie zagrają)
let verb = null;  // pogłos (splot z wygenerowaną odpowiedzią sali)

/** Skąd brać ustawienia brzmienia: app.js podaje funkcję zwracającą { lead, comp, style, drums, bass, reverb, instrument }. */
let soundCfg = () => ({ lead: 'auto', comp: 'auto', style: 'auto', drums: true, bass: true, reverb: true, instrument: 'guitar' });
export function configureSound(getter) { soundCfg = getter; }

function ensureCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    setupOutput();
    loadActive(ctx);   // własne paczki dźwięków (jeśli są) – wczytują się w tle
  }
  if (ctx.state === 'suspended' && !(window.OfflineAudioContext && ctx instanceof OfflineAudioContext)) ctx.resume();
  return ctx;
}

function setupOutput() {
  bus = ctx.createDynamicsCompressor();
  bus.threshold.value = -14; bus.knee.value = 12; bus.ratio.value = 3; bus.attack.value = 0.004; bus.release.value = 0.25;
  bus.connect(ctx.destination);
  inp = ctx.createBiquadFilter(); inp.type = 'highpass'; inp.frequency.value = 38; inp.Q.value = 0.6;
  inp.connect(bus);
  verb = ctx.createConvolver(); verb.buffer = impulse(2.6); verb.connect(inp);
}

/** Nagranie podkładu bez głośników (testy i próbki): run() uruchamia Player z options.lookahead = Infinity. */
export async function _renderOffline(seconds, run) {
  const prev = { ctx, bus, verb, inp };
  ctx = new OfflineAudioContext(2, Math.ceil(44100 * seconds), 44100);
  setupOutput();
  try { run(); return await ctx.startRendering(); } finally { ({ ctx, bus, verb, inp } = prev); }
}

const midiFreq = (m) => 440 * 2 ** ((m - 69) / 12);

/* ═════════════ narzędzia DSP (render do buforów) ═════════════ */

function rng(seed) { // mulberry32 – powtarzalny szum (ten sam dźwięk = ta sama próbka)
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1; };
}

/** Filtr dwubiegunowy (RBJ) w miejscu: lowpass | highpass | bandpass. */
function biquad(x, sr, type, f, q = 0.707) {
  const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
  else { b0 = al; b1 = 0; b2 = -al; }
  const a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function normalize(x, peak) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
  return x;
}

function fadeOut(x, sr, sec = 0.05) {
  const n = Math.min(x.length, Math.floor(sr * sec));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  return x;
}

function toBuffer(data, sr) {
  const b = ctx.createBuffer(1, data.length, sr);
  b.getChannelData(0).set(data);
  return b;
}

/** Odpowiedź sali: stereo, szum z wykładniczym zanikiem, ogon coraz ciemniejszy. */
function impulse(sec) {
  const sr = ctx.sampleRate, n = Math.floor(sr * sec);
  const b = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch), r = rng(7 + ch);
    const pre = Math.floor(sr * 0.018);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const k = Math.max(0.08, 0.85 - t * 0.35); // ciemnienie ogona
      lp += k * (r() - lp);
      d[i] = lp * Math.exp(-t / 0.42) * 0.5;
    }
  }
  return b;
}

/* ═════════════ instrumenty strunowe: Karplus-Strong ═════════════ */

const TONE_SR = 32000; // instrumenty melodyczne liczone w 32 kHz (przeglądarka sama przelicza)

/**
 * Struna szarpana. S – tłumienie wysokich (0.5 ciemno, 0.1 jasno), t60 – czas wybrzmienia (s),
 * pick – miejsce szarpnięcia (ułamek długości struny), soft – miękkość pobudzenia (palec vs kostka).
 */
function ksString(f, sr, dur, { S = 0.3, t60 = 3, pick = 0.15, soft = 0.5, seed = 1 }) {
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  const N = sr / f;
  const Ltot = N - S;
  const L = Math.max(2, Math.floor(Ltot - 0.1));
  const d = Ltot - L;                  // reszta opóźnienia – filtr wszechprzepustowy
  const C = (1 - d) / (1 + d);
  const buf = new Float32Array(L);
  const r = rng(seed);
  let lp = 0;
  for (let i = 0; i < L; i++) { lp += soft * (r() - lp); buf[i] = lp; }
  const P = Math.max(1, Math.round(pick * L)); // grzebień: miejsce szarpnięcia
  for (let i = L - 1; i >= P; i--) buf[i] -= buf[i - P];
  let mean = 0; for (let i = 0; i < L; i++) mean += buf[i]; mean /= L;
  for (let i = 0; i < L; i++) buf[i] -= mean;
  const rho = Math.pow(10, -3 / (f * t60));
  let idx = 0, prev = 0, apX = 0, apY = 0;
  for (let i = 0; i < n; i++) {
    const y = buf[idx];
    const v = rho * ((1 - S) * y + S * prev);
    prev = y;
    const ap = C * v + apX - C * apY;
    apX = v; apY = ap;
    buf[idx] = ap;
    out[i] = y;
    if (++idx >= L) idx = 0;
  }
  return out;
}

function renderGuitar(midi) {
  const sr = TONE_SR, f = midiFreq(midi);
  const t60 = 5 * Math.pow(2, -(midi - 40) / 32);
  const dur = Math.min(4, Math.max(1.4, t60 * 0.9));
  const S = Math.max(0.14, Math.min(0.36, 0.36 - (midi - 40) * 0.0055)); // wysokie struny jaśniejsze
  const x = ksString(f, sr, dur, { S, t60, pick: 0.14, soft: 0.55, seed: midi * 13 + 1 });
  // pudło rezonansowe: dwa rezonanse w dole + trochę „powietrza”
  const b1 = biquad(Float32Array.from(x), sr, 'bandpass', 105, 2.2);
  const b2 = biquad(Float32Array.from(x), sr, 'bandpass', 220, 3);
  const r = rng(midi);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    x[i] = x[i] * 0.8 + b1[i] * 0.9 + b2[i] * 0.6 + (t < 0.006 ? r() * 0.12 * (1 - t / 0.006) : 0);
  }
  return fadeOut(normalize(x, 0.55), sr, 0.08);
}

function renderEGuitar(midi) {
  const sr = TONE_SR, f = midiFreq(midi);
  const t60 = 7 * Math.pow(2, -(midi - 40) / 24);
  const dur = Math.min(4.5, Math.max(1.6, t60 * 0.7));
  const x = ksString(f, sr, dur, { S: 0.14, t60, pick: 0.22, soft: 0.8, seed: midi * 7 + 3 });
  const P = Math.max(1, Math.round((sr / f) * 0.18)); // przetwornik w 18% długości struny
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] - 0.65 * (i >= P ? x[i - P] : 0);
  normalize(y, 1);
  for (let i = 0; i < y.length; i++) y[i] = Math.tanh(1.8 * y[i]) / Math.tanh(1.8);
  biquad(y, sr, 'lowpass', 4800, 0.8);
  return fadeOut(normalize(y, 0.5), sr, 0.1);
}

function renderBass(midi) {
  const sr = TONE_SR, f = midiFreq(midi);
  const x = ksString(f, sr, 2.4, { S: 0.48, t60: 3.2, pick: 0.2, soft: 0.12, seed: midi * 5 + 11 });
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    x[i] = x[i] * 0.85 + 0.3 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 1.1) * Math.min(1, t / 0.004);
  }
  biquad(x, sr, 'lowpass', 1600, 0.7);
  return fadeOut(normalize(x, 0.7), sr, 0.1);
}

/* ═════════════ fortepian: synteza addytywna ═════════════ */

function renderPiano(midi) {
  const sr = 24000, f0 = midiFreq(midi) * 0.996; // −7 centów: rozciągnięte składowe podnoszą słyszaną wysokość
  const tauBase = 7 * Math.pow(2, -(midi - 36) / 15);       // wybrzmienie: basy długo, góra krótko
  const dur = Math.min(4.5, Math.max(1.2, tauBase * 1.5));
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  const B = 0.0004 * Math.pow(2, (midi - 60) / 14);          // nieharmoniczność strun
  const nyq = Math.min(sr * 0.45, 9500);
  for (let k = 1; k <= 26; k++) {
    const fk = k * f0 * Math.sqrt(1 + B * k * k);
    if (fk > nyq) break;
    let a = Math.pow(k, -1.15) * Math.abs(Math.sin(Math.PI * k * 0.12)) / Math.sin(Math.PI * 0.12) * Math.exp(-fk / 5000);
    if (midi < 48 && k === 1) a *= 0.6;
    const tauSlow = tauBase / (1 + fk / 1400);
    const comps = [
      [fk, tauSlow * 0.16, 0.62],                 // szybki spadek tuż po uderzeniu
      [fk * 1.00035, tauSlow, 0.38],              // długi „śpiew” – druga struna lekko rozstrojona
    ];
    for (const [fr, tau, w] of comps) {
      const m = Math.min(n, Math.floor(tau * sr * 6));
      const om = (2 * Math.PI * fr) / sr, rr = Math.exp(-1 / (tau * sr));
      const cr = rr * Math.cos(om), si = rr * Math.sin(om);
      let re = 1, im = 0;
      const amp = a * w;
      for (let i = 0; i < m; i++) {
        const nre = re * cr - im * si;
        im = re * si + im * cr; re = nre;
        out[i] += amp * im;
      }
    }
  }
  // młoteczek: krótki stuk + łagodny początek
  const r = rng(midi * 3 + 5);
  let lp = 0;
  const hn = Math.floor(sr * 0.008);
  for (let i = 0; i < hn; i++) { lp += 0.35 * (r() - lp); out[i] += lp * 0.06 * (1 - i / hn); }
  const at = Math.floor(sr * 0.0015);
  for (let i = 0; i < at; i++) out[i] *= i / at;
  return fadeOut(normalize(out, 0.55), sr, 0.06);
}

/* ═════════════ piano elektryczne: FM ═════════════ */

function renderEPiano(midi) {
  const sr = 24000, f = midiFreq(midi);
  const dur = Math.min(4.5, Math.max(1.4, 4.5 * Math.pow(2, -(midi - 48) / 24)));
  const n = Math.floor(sr * dur), out = new Float32Array(n);
  const tau = dur / 3.4;
  const bark = f * 14 < sr * 0.45 ? Math.min(1, 380 / f) * 0.16 : 0;
  const w = 2 * Math.PI * f / sr;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const index = 1.5 * Math.exp(-t / 0.32) + 0.22;
    const car = Math.sin(w * i + index * Math.sin(w * i));
    const tine = bark ? bark * Math.exp(-t / 0.045) * Math.sin(w * 14 * i) : 0;
    out[i] = Math.tanh(1.2 * (car * 0.85 + tine)) * Math.exp(-t / tau) * Math.min(1, t / 0.002);
  }
  return fadeOut(normalize(out, 0.5), sr, 0.08);
}

/* ═════════════ perkusja ═════════════ */

function renderDrum(kind) {
  const sr = ctx.sampleRate;
  const len = { kick: 0.5, snare: 0.35, rim: 0.08, hat: 0.15, ohat: 0.6, crash: 2.8, shaker: 0.12, tom: 0.6, tomLow: 0.7, swell: 2.2, stick: 0.06 }[kind];
  const n = Math.floor(sr * len);
  const x = new Float32Array(n);
  const r = rng(kind.length * 977 + kind.charCodeAt(0));
  const metal = (t) => [263, 400, 421, 474, 587, 845].reduce((s, f) => s + Math.sign(Math.sin(2 * Math.PI * f * 1.55 * t)), 0) / 6;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (kind === 'kick') {
      const f = 47 + 100 * Math.exp(-t / 0.035);
      ph += (2 * Math.PI * f) / sr;
      x[i] = Math.tanh(1.5 * (Math.sin(ph) * Math.exp(-t / 0.24) * Math.min(1, t / 0.002) + r() * 0.3 * Math.exp(-t / 0.0015)));
    } else if (kind === 'snare') {
      x[i] = 0.5 * Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t / 0.05) + 0.25 * Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t / 0.03) + r() * 0.75 * Math.exp(-t / 0.085);
    } else if (kind === 'rim' || kind === 'stick') {
      x[i] = Math.sin(2 * Math.PI * (kind === 'rim' ? 1650 : 2400) * t) * Math.exp(-t / 0.007) + 0.5 * Math.sin(2 * Math.PI * 480 * t) * Math.exp(-t / 0.018) + r() * 0.2 * Math.exp(-t / 0.005);
    } else if (kind === 'hat' || kind === 'ohat') {
      x[i] = (metal(t) * 0.7 + r() * 0.5) * Math.exp(-t / (kind === 'hat' ? 0.028 : 0.26));
    } else if (kind === 'crash' || kind === 'swell') {
      x[i] = (metal(t * 1.13) * 0.5 + r() * 0.7) * Math.exp(-t / 0.95) * Math.min(1, t / 0.003);
    } else if (kind === 'shaker') {
      x[i] = r() * (t < 0.01 ? t / 0.01 : Math.exp(-(t - 0.01) / 0.035));
    } else if (kind === 'tom' || kind === 'tomLow') {
      const f0 = kind === 'tom' ? 135 : 92;
      ph += (2 * Math.PI * f0 * (1 + 0.45 * Math.exp(-t / 0.05))) / sr;
      x[i] = Math.sin(ph) * Math.exp(-t / 0.32) + r() * 0.15 * Math.exp(-t / 0.01);
    }
  }
  if (kind === 'snare') biquad(x, sr, 'highpass', 900, 0.7);
  if (kind === 'hat' || kind === 'ohat') biquad(x, sr, 'highpass', 7000, 0.9);
  if (kind === 'crash' || kind === 'swell') biquad(x, sr, 'highpass', 4200, 0.7);
  if (kind === 'shaker') biquad(x, sr, 'bandpass', 6500, 1.1);
  if (kind === 'swell') { x.reverse(); for (let i = 0; i < n; i++) x[i] *= Math.pow(i / n, 1.6); }
  const peak = { kick: 0.95, snare: 0.7, rim: 0.5, stick: 0.45, hat: 0.3, ohat: 0.28, crash: 0.38, swell: 0.32, shaker: 0.22, tom: 0.7, tomLow: 0.75 }[kind];
  return toBuffer(fadeOut(normalize(x, peak), sr, 0.02), sr);
}

/* ═════════════ bufory i granie dźwięków ═════════════ */

const RENDER = { guitar: renderGuitar, eguitar: renderEGuitar, bass: renderBass, piano: renderPiano, epiano: renderEPiano };
const RATE = { guitar: TONE_SR, eguitar: TONE_SR, bass: TONE_SR, piano: 24000, epiano: 24000 };
const GAIN = { guitar: 0.85, eguitar: 0.75, bass: 1.05, piano: 0.95, epiano: 0.85, pad: 0.16, organ: 0.07, synth: 0.065 };
const RELEASE = { guitar: 0.18, eguitar: 0.2, bass: 0.08, piano: 0.12, epiano: 0.22 };
const cache = new Map();

function buffer(voice, midi) {
  const key = `${voice}:${midi}`;
  let b = cache.get(key);
  if (!b) {
    b = voice === 'drum' ? renderDrum(midi) : toBuffer(RENDER[voice](midi), RATE[voice]);
    cache.set(key, b);
  }
  return b;
}

/** Wcześniejsze przeliczenie dźwięków (żeby pierwsze uderzenie nie czekało). */
export function warmNotes(list) {
  ensureCtx();
  for (const [voice, midi] of list) if (RENDER[voice] || voice === 'drum') buffer(voice, midi);
}

/**
 * Przygotowanie dźwięków podkładu dla listy akordów [{ tones, bass }]: pierwszy akord od razu,
 * reszta po kawałku w tle (żeby nie zamrozić ekranu na starcie).
 */
export function warmChords(chords, instrument) {
  ensureCtx();
  const { comp } = resolveVoices(soundCfg(), instrument || soundCfg().instrument);
  const jobs = [];
  for (const ch of chords) {
    const pv = pianoVoicing(ch.tones, ch.bass);
    const notes = comp === 'guitar' || comp === 'eguitar' ? guitarVoicing(ch.tones, ch.bass) : [pv.lh, ...pv.rh, pv.lh + 7, pv.rh[0] + 12];
    for (const m of notes) jobs.push([comp, m]);
    jobs.push(['bass', bassMidi(ch.bass || ch.tones[0])]);
  }
  const todo = [...new Map(jobs.map((j) => [j.join(':'), j])).values()].filter(([v, m]) => RENDER[v] && !cache.has(`${v}:${m}`));
  const first = chords.length ? todo.splice(0, 7) : [];
  warmNotes([...first, ...['kick', 'snare', 'hat', 'stick'].map((k) => ['drum', k])]);
  const tick = () => { const job = todo.splice(0, 3); if (!job.length) return; warmNotes(job); setTimeout(tick, 15); };
  setTimeout(tick, 30);
}

let organWave = null;
function playLive(voice, midi, time, dur, vel, dest) {
  const f = midiFreq(midi);
  const g = ctx.createGain();
  const peak = vel * GAIN[voice];
  const att = voice === 'pad' ? Math.min(1.8, Math.max(0.3, dur * 0.35)) : voice === 'organ' ? 0.012 : 0.008;
  const rel = voice === 'pad' ? 3.5 : voice === 'organ' ? 0.07 : 0.25;
  const end = time + Math.max(dur, att);
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(peak, time + att);
  if (voice === 'synth') g.gain.setTargetAtTime(peak * 0.7, time + att, 0.15);
  g.gain.setValueAtTime(voice === 'synth' ? peak * 0.7 : peak, end);
  g.gain.setTargetAtTime(0, end, rel / 3);
  const oscs = [];
  if (voice === 'pad') {
    // miękka plama: sinus + trójkąt lekko rozstrojone, ciemny filtr z powolnym „oddechem”, bez dołu
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 150; hp.Q.value = 0.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100 + 500 * vel; lp.Q.value = 0.3;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.12 + Math.random() * 0.06;
    const lg = ctx.createGain(); lg.gain.value = 350; lfo.connect(lg).connect(lp.frequency); oscs.push(lfo);
    [['sine', -4, 1], ['triangle', 4, 0.55], ['sine', 1202, 0.12]].forEach(([type, det, amp]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det;
      const og = ctx.createGain(); og.gain.value = amp; o.connect(og).connect(hp); oscs.push(o);
    });
    hp.connect(lp).connect(g);
  } else if (voice === 'organ') {
    if (!organWave) {
      const amps = [0, 1, 0.75, 0.45, 0.5, 0, 0.25, 0, 0.3]; // 8', 4', 2⅔', 2', 1⅗'…
      organWave = ctx.createPeriodicWave(new Float32Array(amps.length), Float32Array.from(amps));
    }
    const o = ctx.createOscillator(); o.setPeriodicWave(organWave); o.frequency.value = f; oscs.push(o);
    const sub = ctx.createOscillator(); sub.frequency.value = f / 2; oscs.push(sub);
    const trem = ctx.createOscillator(); trem.frequency.value = 5.6;
    const tg = ctx.createGain(); tg.gain.value = 0.12 * peak; trem.connect(tg).connect(g.gain); oscs.push(trem);
    o.connect(g); sub.connect(g);
  } else { // synth
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
    lp.frequency.setValueAtTime(3800, time); lp.frequency.setTargetAtTime(1300, time, 0.18);
    const a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = f;
    const b = ctx.createOscillator(); b.type = 'square'; b.frequency.value = f; b.detune.value = 6;
    a.connect(lp); b.connect(lp); lp.connect(g); oscs.push(a, b);
  }
  g.connect(dest);
  const stopAt = end + rel * 2.5;
  oscs.forEach((o) => { o.start(time); o.stop(stopAt); });
}

/** Jeden dźwięk instrumentu: z bufora (struny, fortepiany) albo z oscylatorów (plama, organy, syntezator). */
onSamplesChange(() => { if (ctx && !(globalThis.OfflineAudioContext && ctx instanceof OfflineAudioContext)) loadActive(ctx); });

/** Dźwięk z własnej paczki: najbliższa próbka przestrojona (playbackRate), wybrzmienie jak instrumentu. */
function playSample(sm, voice, midi, time, dur, vel, dest) {
  const src = ctx.createBufferSource();
  src.buffer = sm.buffer;
  src.playbackRate.value = 2 ** ((midi - sm.midi) / 12);
  const g = ctx.createGain();
  const pad = voice === 'pad' || voice === 'organ';
  const rel = pad ? 1.6 : voice === 'guitar' || voice === 'eguitar' ? 0.4 : 0.35;
  const att = pad ? Math.min(1.2, Math.max(0.05, dur * 0.25)) : 0.003;
  const off = time + Math.max(0.05, dur);
  const peak = vel * 0.9;
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(peak, time + att);
  g.gain.setValueAtTime(peak, Math.max(off, time + att));
  g.gain.setTargetAtTime(0, Math.max(off, time + att), rel / 3);
  src.connect(g).connect(dest);
  src.start(time);
  src.stop(Math.min(time + sm.buffer.duration / src.playbackRate.value, off + rel * 2.5) + 0.02);
}

function playNote(voice, midi, time, dur, vel, dest) {
  const sm = nearestSample(voice, midi);
  if (sm) { playSample(sm, voice, midi, time, dur, vel, dest); return; }
  if (!RENDER[voice]) { playLive(voice, midi, time, dur, vel, dest); return; }
  const b = buffer(voice, midi);
  const src = ctx.createBufferSource();
  src.buffer = b;
  const g = ctx.createGain();
  const rel = RELEASE[voice];
  const off = time + Math.max(0.05, dur);
  g.gain.setValueAtTime(vel * GAIN[voice], time);
  g.gain.setValueAtTime(vel * GAIN[voice], off);
  g.gain.setTargetAtTime(0, off, rel / 3);
  src.connect(g).connect(dest);
  src.start(time);
  src.stop(Math.min(time + b.duration, off + rel * 2.5) + 0.02);
}

/** Swell (gałka głośności / pedał): dźwięk narasta od zera, bez ataku kostki. */
function playSwell(voice, midi, time, dur, vel, dest) {
  const g = ctx.createGain();
  const peak = vel * (GAIN[voice] || 0.8);
  const rise = Math.min(1.2, Math.max(0.25, dur * 0.45));
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(peak, time + rise);
  g.gain.setTargetAtTime(0, time + Math.max(rise, dur), 0.35);
  g.connect(dest);
  if (RENDER[voice]) {
    // wybrzmiewająca struna + cichy ton podtrzymujący – żeby swell nie zgasł w połowie
    const src = ctx.createBufferSource(); src.buffer = buffer(voice, midi); src.connect(g); src.start(time); src.stop(time + dur + 1.6);
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midiFreq(midi);
    const og = ctx.createGain(); og.gain.value = 0.35; o.connect(og).connect(g); o.start(time); o.stop(time + dur + 1.6);
  } else playLive(voice, midi, time, dur, vel, dest);
}

function playDrum(kind, time, vel, dest, dur = 0) {
  const b = buffer('drum', kind);
  const src = ctx.createBufferSource(); src.buffer = b;
  const g = ctx.createGain(); g.gain.value = vel;
  src.connect(g).connect(dest);
  if (kind === 'swell') { // ma się skończyć dokładnie na wejściu następnej sekcji
    const end = time + dur, start = end - b.duration;
    const now = ctx.currentTime + 0.01;
    if (start >= now) src.start(start); else if (end > now + 0.2) src.start(now, now - start);
    return;
  }
  src.start(time);
}

function click(time, accent, vol, dest) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.0001, time);
  g.gain.exponentialRampToValueAtTime((accent ? 0.5 : 0.28) * vol, time + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
  o.connect(g).connect(dest);
  o.start(time); o.stop(time + 0.06);
}

/* ═════════════ mikser jednej sesji ═════════════ */

const CHANNELS = { lead: [0.95, 0.24], comp: [0.62, 0.3], pad: [0.55, 0.5], bass: [0.62, 0.04], drum: [0.72, 0.12], click: [1, 0] };

function makeMixer(volume) {
  ensureCtx();
  const dry = ctx.createGain(); dry.gain.value = volume * 0.85; dry.connect(inp);
  const wet = ctx.createGain(); wet.gain.value = soundCfg().reverb === false ? 0 : volume * 0.85; wet.connect(verb);
  const chans = {};
  return {
    dry, wet,
    /** Kanał partii gitary z delayem (ósemka z kropką = 0.75 uderzenia) – jak efekt na scenie. */
    fx(name, delaySec) {
      const key = `fx:${name}`;
      if (!chans[key]) {
        const g = ctx.createGain(); g.gain.value = 0.9; g.connect(dry);
        const s = ctx.createGain(); s.gain.value = 0.3; g.connect(s).connect(wet);
        if (delaySec) {
          const d = ctx.createDelay(2); d.delayTime.value = delaySec;
          const fb = ctx.createGain(); fb.gain.value = 0.38;
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
          const out = ctx.createGain(); out.gain.value = 0.55;
          g.connect(d); d.connect(lp).connect(fb).connect(d); lp.connect(out).connect(dry); out.connect(wet);
        }
        chans[key] = g;
      }
      return chans[key];
    },
    chan(name) {
      if (!chans[name]) {
        const [gain, send] = CHANNELS[name];
        const g = ctx.createGain(); g.gain.value = gain; g.connect(dry);
        if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(wet); }
        chans[name] = g;
      }
      return chans[name];
    },
    close(fade = 0.08) {
      const now = ctx.currentTime;
      for (const n of [dry, wet]) { n.gain.cancelScheduledValues(now); n.gain.setValueAtTime(n.gain.value, now); n.gain.linearRampToValueAtTime(0.0001, now + fade); }
      setTimeout(() => { dry.disconnect(); wet.disconnect(); }, fade * 1000 + 80);
    },
  };
}

/** Zdarzenie z aranżera → dźwięki. */
function playEvent(mix, ev, time, spb, jitter) {
  const j = () => (jitter ? (jitter() * 0.006) : 0);
  if (ev.part === 'drum') {
    playDrum(ev.sound, time + (ev.sound === 'kick' ? 0 : j()), ev.vel, mix.chan('drum'), (ev.dur || 0) * spb);
    return;
  }
  const dest = mix.chan(ev.part === 'pad' ? 'pad' : ev.part);
  const dur = ev.dur * spb;
  if (ev.strum) {
    const notes = ev.strum === 'up' ? [...ev.midis].sort((a, b) => b - a) : [...ev.midis].sort((a, b) => a - b);
    const gap = Math.min(0.016, spb / 30) * (ev.strum === 'up' ? 0.75 : 1);
    notes.forEach((m, i) => playNote(ev.sound, m, time + i * gap + j(), dur, ev.vel * (ev.strum === 'up' ? 0.85 : 1) * (1 - i * 0.03), dest));
    return;
  }
  const spread = ev.part === 'comp' && ev.midis.length > 2 ? 0.004 : 0;
  ev.midis.forEach((m, i) => playNote(ev.sound, m, time + i * spread + (ev.part === 'pad' ? 0 : j()), dur, ev.vel / Math.sqrt(Math.max(1, ev.midis.length) * 0.6), dest));
}

/**
 * Odtwarzacz sterowany krokami: kolejny krok podaje nextStep() — dzięki temu można
 * w trakcie grania zmieniać sekcję (na granicy taktu), zapętlać ją albo iść formą utworu.
 *
 * nextStep() → { s, c, beats, barStart } | null (koniec)
 * getChord(step) → { tones:[...], bass, level?, sectionStart?, fill?, nextLevel? } — akord dla podkładu
 * getMelody(fromBeat, toBeat) → [{ beat, dur, midis:[...] }] — melodia (lekcje): uderzenia liczone od początku
 * onStep(step), onBeat(beatInBar, beats), onMelody(ev), onEnd()
 * options: { metronome, countIn, volume, instrument, backing: null | { level, style } }
 *   backing – pełny podkład z aranżera; ustawienia brzmienia (głosy, perkusja, bas) z configureSound().
 */
export class Player {
  constructor() { this.playing = false; this.timer = null; this.uiTimers = []; this.mix = null; }

  start({ bpm, timeSignature, nextStep, getChord, getMelody, onStep, onBeat, onMelody, onEnd, onCount, options = {} }) {
    this.stop();
    ensureCtx();
    const cfg = soundCfg();
    const vol = options.volume ?? 0.7;
    const mix = makeMixer(vol);
    this.mix = mix;
    this.playing = true;
    this.spb = 60 / (bpm || 72);
    this.bpm = bpm || 72;
    this.opts = options;
    const { beats, accents, compound } = meter(timeSignature);
    const voices = resolveVoices(cfg, options.instrument || cfg.instrument);
    this.backing = options.backing || null;
    this.style = this.backing ? resolveStyle(this.backing.style || cfg.style, bpm) : null;
    let spb = this.spb;
    const backing0 = this.backing, style = this.style;
    const jitter = rng(Math.floor(Math.random() * 1e6));
    let t = ctx.currentTime + 0.12;
    let beatInBar = 0;
    let absBeat = 0;
    const lookahead = options.lookahead ?? 0.3;
    const at = lookahead === Infinity ? () => {} : (time, fn) => this.uiTimers.push(setTimeout(() => this.playing && fn(), Math.max(0, (time - ctx.currentTime) * 1000)));
    // zdarzenia, które muszą zajść nawet po zakończeniu planowania (koniec utworu)
    const atAlways = lookahead === Infinity ? () => {} : (time, fn) => this.uiTimers.push(setTimeout(fn, Math.max(0, (time - ctx.currentTime) * 1000)));

    if (options.countIn) {
      for (let b = 0; b < beats; b++) {
        if (backing0 && cfg.drums !== false && style !== 'calm') playDrum('stick', t, accents[b] ? 0.9 : 0.6, mix.chan('drum'));
        else click(t, accents[b], vol, mix.chan('click'));
        at(t, () => onCount?.(beats - b, beats));
        t += spb;
      }
      at(t, () => onCount?.(0, beats));
    }
    let ended = false;
    const schedule = () => {
      while (this.playing && !ended && t < ctx.currentTime + lookahead) {
        const backing = this.backing;
        spb = this.spb;
        const step = nextStep(); // decyzja o kroku zapada tuż przed jego zabrzmieniem
        if (!step) {
          ended = true; clearInterval(this.timer); this.timer = null;
          if (lookahead === Infinity) { this.playing = false; this.mix = null; return; } // nagranie offline: nie wyciszać
          atAlways(t + spb * 0.5, () => { this.stop(2.5); onEnd?.(); });
          return;
        }
        if (step.barStart) beatInBar = 0;
        const ch = getChord?.(step);
        if (ch && backing) {
          const evs = arrangeStep({
            tones: ch.tones, bass: ch.bass, beatInBar, beats: step.beats, barBeats: beats, compound,
            level: ch.level ?? backing.level ?? 2, style: this.style, comp: voices.comp,
            drums: cfg.drums !== false, bassOn: cfg.bass !== false,
            sectionStart: !!ch.sectionStart, fill: !!ch.fill, nextLevel: ch.nextLevel,
          });
          for (const ev of evs) playEvent(mix, ev, t + ev.at * spb, spb, jitter);
        }
        for (const ev of getMelody?.(absBeat, absBeat + step.beats) || []) {
          const et = t + (ev.beat - absBeat) * spb;
          const len = Math.max(0.15, ev.dur * spb * 0.95);
          const v = 0.85 / Math.sqrt(ev.midis.length);
          const dest = ev.chan ? mix.fx(ev.chan, ev.delay ? ev.delay * spb : 0) : mix.chan('lead');
          const voice = ev.voice || voices.lead;
          ev.midis.forEach((m, i) => (ev.swell ? playSwell : playNote)(voice, m, et + i * 0.006, len, v * (ev.vel ?? 1), dest));
          at(et, () => onMelody?.(ev));
        }
        absBeat += step.beats;
        for (let b = 0; b < step.beats; b++) {
          const bi = (beatInBar + b) % beats;
          if (this.opts.metronome) click(t + b * spb, accents[bi], vol, mix.chan('click'));
          at(t + b * spb, () => onBeat?.(bi, beats));
        }
        at(t, () => onStep?.(step));
        beatInBar += step.beats;
        t += step.beats * spb;
      }
    };
    schedule();
    if (this.playing && !ended) this.timer = setInterval(schedule, 25);
  }

  /** Zmiana w locie (bez zatrzymywania): tempo, klik, podkład (null = wył.), styl. Działa od najbliższego kroku. */
  update({ bpm, metronome, backing, style } = {}) {
    if (!this.playing) return;
    if (bpm) { this.bpm = bpm; this.spb = 60 / bpm; }
    if (metronome !== undefined) this.opts.metronome = metronome;
    if (backing !== undefined) {
      this.backing = backing;
      if (backing && !this.style) this.style = resolveStyle(backing.style || soundCfg().style, this.bpm);
    }
    if (style) this.style = resolveStyle(style, this.bpm);
  }

  /** fade – jak szybko wyciszyć (koniec utworu: dłużej, żeby wybrzmiał ostatni akord). */
  stop(fade = 0.08) {
    this.playing = false;
    clearInterval(this.timer); this.timer = null;
    this.uiTimers.forEach(clearTimeout); this.uiTimers = [];
    if (this.mix) { this.mix.close(fade); this.mix = null; }
  }
}

/* ═════════════ podglądy (dotknięcie gryfu / klawiatury / akordu) ═════════════ */

let previewMix = null;
function previewOut(volume) {
  ensureCtx();
  if (previewMix) previewMix.close(0.03);
  previewMix = makeMixer(volume);
  return previewMix;
}
const leadVoice = (instrument) => resolveVoices(soundCfg(), instrument || soundCfg().instrument).lead;

/** Krótki podgląd brzmienia akordu po dotknięciu – głosem akompaniamentu. */
export function previewChord(tones, bass, volume = 0.7, instrument) {
  const mix = previewOut(volume);
  const voice = resolveVoices(soundCfg(), instrument || soundCfg().instrument).comp;
  const t = ctx.currentTime + 0.02;
  const pv = pianoVoicing(tones, bass);
  pv.rh.forEach((m, k) => playNote(voice, m, t + k * 0.02, 1.4, 0.6, mix.chan(voice === 'pad' ? 'pad' : 'comp')));
  playNote('bass', bassMidi(bass || tones[0]), t, 1.4, 0.8, mix.chan('bass'));
}

/** Podgląd współbrzmienia: dźwięki razem, z lekkim „strumem”. */
export function previewNotes(midis, volume = 0.7, instrument) {
  const mix = previewOut(volume);
  const voice = leadVoice(instrument);
  const t = ctx.currentTime + 0.01;
  midis.forEach((m, k) => playNote(voice, m, t + k * 0.025, 1.1, 0.75, mix.chan('lead')));
}

/** Podgląd pojedynczego dźwięku (kliknięcie na gryfie/klawiaturze). */
export function previewNote(midi, volume = 0.7, instrument) {
  const mix = previewOut(volume);
  playNote(leadVoice(instrument), midi, ctx.currentTime + 0.01, 0.9, 0.85, mix.chan('lead'));
}

/** Do testów: syntezy bez Web Audio. */
export const _synth = { renderGuitar, renderEGuitar, renderBass, renderPiano, renderEPiano, TONE_SR };
