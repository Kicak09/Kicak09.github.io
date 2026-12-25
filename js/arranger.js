// arranger.js — aranżer podkładu: z akordu, miejsca w takcie i „energii” sekcji robi listę zdarzeń
// (perkusja, bas, akompaniament). Czysta logika bez Web Audio – audio.js tylko je odtwarza.
//
// Styl „calm” (spokojny, domyślny): jeden poziom przez cały utwór, bez perkusji, basu i przejść.
// Poziom energii sekcji (style zespołowe): 0 – intro/outro (bez perkusji i basu), 1 – zwrotka (lekko),
// 2 – przedrefren/most (pełniej), 3 – refren/solo (pełny zespół, talerz na wejściu).

import { pianoVoicing as screenVoicing, leftHandVoicing } from './instruments.js';
import { noteToPc } from '../src/lib/chordTools.js';

export const STYLES = [
  { value: 'clean', label: 'Czysty – akord bez rytmu' },
  { value: 'calm', label: 'Spokojny – bez perkusji' },
  { value: 'ambient', label: 'Ambient – miękka plama' },
  { value: 'ballad', label: 'Uwielbienie spokojne' },
  { value: 'worship', label: 'Uwielbienie narastające' },
  { value: 'chill', label: 'Chill – miękki bit' },
  { value: 'pop', label: 'Pop i rock' },
  { value: 'auto', label: 'Zespół – wg tempa' },
];
export const LEAD_VOICES = [
  { value: 'auto', label: 'Auto – jak Twój instrument' },
  { value: 'guitar', label: 'Gitara akustyczna' },
  { value: 'eguitar', label: 'Gitara elektryczna (czysta)' },
  { value: 'piano', label: 'Fortepian' },
  { value: 'epiano', label: 'Piano elektryczne (Rhodes)' },
  { value: 'synth', label: 'Syntezator' },
];
export const COMP_VOICES = [
  { value: 'auto', label: 'Auto – jak Twój instrument' },
  { value: 'piano', label: 'Fortepian' },
  { value: 'epiano', label: 'Piano elektryczne (Rhodes)' },
  { value: 'guitar', label: 'Gitara akustyczna' },
  { value: 'eguitar', label: 'Gitara elektryczna (czysta)' },
  { value: 'pad', label: 'Plama (pad)' },
  { value: 'organ', label: 'Organy' },
];

/** Energia sekcji wg jej roli (coach.sectionRole). */
export const ROLE_LEVEL = { intro: 0, outro: 0, verse: 1, pre: 2, chorus: 3, bridge: 2, solo: 3, other: 2 };

/** Poziomy dla kolejnych sekcji: zwrotka po pierwszym refrenie gra już pełniej. */
export function sectionLevels(roles) {
  const firstChorus = roles.indexOf('chorus');
  return roles.map((r, i) => (r === 'verse' && firstChorus >= 0 && i > firstChorus ? 2 : ROLE_LEVEL[r] ?? 2));
}

export function resolveStyle(style, bpm) {
  if (style && style !== 'auto') return style;
  if (!bpm) return 'worship';
  return bpm < 68 ? 'ballad' : bpm < 104 ? 'worship' : 'pop';
}

/** auto: melodia i akompaniament brzmią jak Twój instrument (pianino → fortepian, gitara → gitara). */
export function resolveVoices(sound = {}, instrument = 'guitar') {
  const mine = instrument === 'piano' ? 'piano' : 'guitar';
  const lead = !sound.lead || sound.lead === 'auto' ? mine : sound.lead;
  const comp = !sound.comp || sound.comp === 'auto' ? mine : sound.comp;
  return { lead, comp };
}

/* ───── układy akordów ───── */

const pcsOf = (tones) => [...new Set(tones.map(noteToPc))];

/** Bas: E1–D#2 dla gitary basowej (28–39) brzmi za nisko na głośnikach telefonu – rejestr H1–A#2. */
export const bassMidi = (note) => 35 + ((noteToPc(note) - 11 + 12) % 12);

/** Fortepian: ten sam chwyt co na ekranie (instruments.pianoVoicing) – prawa ręka zwarta, prowadzona od poprzedniego akordu. */
let lastRh = null, lastBass = null, hands = 'split';
/** Jak gra pianista na scenie: 'lh' – akord w lewej ręce (prawa improwizuje), 'split' – bas + akord w prawej. Podkład brzmi jak ekran. */
export function setPianoHands(h) { if (h !== hands) { hands = h; lastRh = null; lastBass = null; } }
export function pianoVoicing(tones, bass, { reset = false } = {}) {
  if (reset) { lastRh = null; lastBass = null; }
  if (hands === 'lh') {
    const v = leftHandVoicing({ tones, root: tones[0], bass: bass && noteToPc(bass) !== noteToPc(tones[0]) ? bass : null }, { startOctave: 2, prevBass: lastBass });
    lastBass = v.bass;
    return { rh: v.notes.length ? v.notes : [v.bass + 12], lh: v.bass >= 52 ? v.bass - 12 : v.bass };
  }
  const v = screenVoicing({ tones, root: tones[0], bass: bass && noteToPc(bass) !== noteToPc(tones[0]) ? bass : null }, lastRh, { octaves: 4, startOctave: 2, prevBass: lastBass });   // jak na ekranie (C2, 4 oktawy)
  lastRh = v.notes; lastBass = v.bass;
  return { rh: v.notes, lh: v.bass >= 52 ? v.bass - 12 : v.bass };   // bas lewej ręki w pełnym rejestrze E2–D#3
}

/**
 * Gitara: chwyt „jak na gryfie” – bas na jednej z dolnych strun, kolejne dźwięki akordu w odstępach
 * zbliżonych do strojenia (kwarty), do 6 dźwięków, najwyżej E5.
 */
export function guitarVoicing(tones, bass) {
  const pcs = pcsOf(tones);
  const bpc = noteToPc(bass || tones[0]);
  const start = 40 + ((bpc - 4 + 12) % 12);
  const notes = [start];
  const used = new Set([bpc]);
  let prev = start;
  while (notes.length < 6) {
    let best = null;
    for (let m = prev + 2; m <= prev + 9; m++) {
      if (m > 76 || !pcs.includes(m % 12)) continue;
      const cost = Math.abs(m - (prev + 5)) + (used.has(m % 12) ? 2.5 : 0) + (m - prev < 3 ? 3 : 0);
      if (!best || cost < best.cost) best = { m, cost };
    }
    if (!best) break;
    notes.push(best.m); used.add(best.m % 12); prev = best.m;
  }
  return notes;
}

/* ───── wzorce (4/4: 8 ósemek w takcie) ───── */
// Perkusja: X – akcent, x – normalnie, o – cicho, . – nic.
const DRUMS = {
  ballad: {
    1: {},
    2: { kick: 'o.......', rim: '....o...' },
    3: { kick: 'x...x...', snare: '....X...', hat: 'x.x.x.x.' },
  },
  pop: {
    1: { kick: 'x...x...', hat: 'xoxoxoxo', rim: '......o.' },
    2: { kick: 'x...xx..', snare: '..x...x.', hat: 'xoxoxoxo' },
    3: { kick: 'x..xxx..', snare: '..X...X.', hat: 'XoXoXoX.', ohat: '.......x' },
  },
  worship: {
    1: { kick: 'o.......', shaker: 'oooooooo' },
    2: { kick: 'x...x...', tom: '..o...o.', shaker: 'oooooooo' },
    3: { kick: 'x.x.x.x.', snare: '..X...X.', hat: 'x.x.x.x.', ohat: '.o.o.o.o' },
  },
  calm: { 1: {}, 2: {}, 3: {} },
  clean: { 1: {}, 2: {}, 3: {} },
  ambient: { 1: {}, 2: {}, 3: {} },
  chill: {
    1: { kick: 'x.......', rim: '....o...', hat: 'o...o...' },
    2: { kick: 'x..x....', snare: '....x...', hat: 'o.o.o.o.' },
    3: { kick: 'x..x.x..', snare: '....X...', hat: 'xoxoxoxo' },
  },
};
// Bas: R – pryma, r – cicho, F – kwinta, O – oktawa, - – trzymaj, . – pauza.
const BASS = {
  ballad: ['', 'R-------', 'R-------', 'R---R---'],
  chill: ['', 'R-------', 'R--R----', 'R--R-R--'],
  clean: ['', '', '', ''],
  pop: ['', 'R-------', 'R---R-R.', 'RrRrRrRr'],
  worship: ['', 'R-------', 'R---R---', 'RrRrRrRr'],
  ambient: ['', '', '', 'R-------'],
  calm: ['', '', '', ''],
};
// Fortepian: C – akord, c – cicho, a – rozłożony (arpeggio), - – trzymaj, . – pauza.
const PIANO = {
  ballad: ['C-------', 'c-c-c-c-', 'c-c-c-c-', 'C---c-c-'],
  chill: ['C-------', 'C---c---', 'C--c--c-', 'C--c--c-'],
  clean: ['C-------', 'C-------', 'C-------', 'C-------'],
  pop: ['C-------', 'C---C---', 'C--C--C.', 'C--cC-c-'],   // pełny poziom: pchnięcia, nie równe ósemki
  worship: ['C-------', 'C-------', 'c-c-c-c-', 'C---C-c-'],   // pełny zespół: długie akordy z pchnięciem, nie ósemki
  ambient: ['c-------', 'c-------', 'c---c---', 'C---c---'],
  calm: ['C-------', 'C---c---', 'C---c---', 'C---c---'],
};
// Gitara: D/d – w dół, U/u – w górę, P – palcami (arpeggio), - – brzmi dalej.
const GUITAR = {
  ballad: ['D-------', 'D---d---', 'D---d-u-', 'D-DU-UDU'],
  chill: ['D-------', 'D---d---', 'D--u-ud-', 'D--u-udu'],
  clean: ['D-------', 'D-------', 'D-------', 'D-------'],
  pop: ['D---d---', 'D---D---', 'D-DU-UDU', 'DUDUDUDU'],
  worship: ['D---d---', 'D---d---', 'D-d-D-d-', 'DuDuDuDu'],
  ambient: ['d-------', 'd-------', 'd---d---', 'D---d---'],
  calm: ['D---d---', 'D---d---', 'D---d---', 'D---d---'],
};
const ORGAN = ['C-------', 'C-------', 'C---C---', 'C-C-C-C-'];
const PAD = ['C-------', 'C-------', 'C-------', 'C-------'];

const VEL = { X: 1, x: 0.75, o: 0.45, R: 0.9, r: 0.6, F: 0.8, O: 0.8, C: 0.85, c: 0.55, a: 0.55, A: 0.75, D: 0.85, d: 0.55, U: 0.6, u: 0.4, P: 0.6 };
const LEVEL_VEL = [0.9, 0.8, 0.85, 0.95];
// Palcówka: bas, potem trzy górne struny, druga struna od dołu, znów góra (indeksy ujemne – od góry).
const PICK = [0, -3, -2, -1, 1, -3, -2, -1];

/** Wzorzec dowolnego metrum: n uderzeń, sp slotów na uderzenie (2 – ósemki; 1 – w metrum złożonym). */
function genericPatterns(level, beats, compound) {
  const sp = compound ? 1 : 2;
  const n = beats * sp;
  const strong = (i) => (compound ? i % 3 === 0 : i % sp === 0);
  const str = (fn) => Array.from({ length: n }, (_, i) => fn(i) || '.').join('');
  const half = compound ? (beats >= 6 ? beats / 2 : 0) : (beats % 2 === 0 ? beats : 0); // drugi mocny slot
  const drums = level === 0 ? {} : {
    kick: str((i) => (i === 0 ? (level === 1 ? 'o' : 'x') : level === 3 && half && i === half ? 'x' : '')),
    ...(level >= 2 ? { [level === 3 ? 'snare' : 'rim']: str((i) => (i !== 0 && strong(i) && (compound ? i === half : true) ? 'x' : '')) } : {}),
    ...(level >= 2 ? { hat: str((i) => (strong(i) ? 'x' : 'o')) } : { shaker: str((i) => (strong(i) ? 'o' : '')) }),
  };
  return {
    drums,
    bass: level === 0 ? '' : str((i) => (i === 0 ? 'R' : level >= 2 && half && i === half ? 'R' : '-')),
    piano: str((i) => (i === 0 ? 'C' : level === 2 && strong(i) ? 'c' : level === 3 ? (strong(i) ? 'C' : !compound ? 'c' : i % 3 === 2 ? 'c' : '-') : '-')),
    guitar: str((i) => (i === 0 ? 'D' : level === 2 && strong(i) ? 'd' : level === 3 ? (strong(i) ? 'D' : 'u') : '-')),
    organ: str((i) => (i === 0 ? 'C' : level >= 2 && strong(i) ? 'C' : '-')),
    pad: str((i) => (i === 0 ? 'C' : '-')),
  };
}

export function patternsFor(style, level, beats = 4, compound = false) {
  if (beats !== 4 || compound) {
    const g = genericPatterns(level, beats, compound);
    if (style !== 'clean' && style !== 'ambient') return g;
    // czysty i ambient: jedno trzymane uderzenie na akord, bez rytmu
    const hold = (ch) => ch + '-'.repeat(g.piano.length - 1);
    return { ...g, drums: {}, bass: style === 'ambient' && level === 3 ? hold('R') : '', piano: hold(style === 'clean' ? 'C' : 'c'), guitar: hold(style === 'clean' ? 'D' : 'd') };
  }
  return {
    drums: level === 0 ? {} : DRUMS[style][level],
    bass: BASS[style][level], piano: PIANO[style][level], guitar: GUITAR[style][level], organ: ORGAN[level], pad: PAD[level],
  };
}

/**
 * Zdarzenia jednego kroku (akordu) podkładu.
 * o: { tones, bass, beatInBar, beats, barBeats, compound, level, style, comp, drums, bassOn,
 *      sectionStart, fill (ostatni akord sekcji), nextLevel }
 * → [{ at (uderzenia od początku kroku), part: drum|bass|comp|pad, sound, midis, vel, dur (uderzenia), strum }]
 */
export function arrangeStep(o) {
  const ev = [];
  const sp = o.compound ? 1 : 2;
  const slot = 1 / sp;
  const barSlots = o.barBeats * sp;
  const s0 = Math.round(o.beatInBar * sp);
  const n = Math.max(1, Math.round(o.beats * sp));
  // spokojny: cały utwór na jednym poziomie, bez perkusji, basu i przejść – instrument i plama pod spodem
  if (o.style === 'calm' || o.style === 'clean') o = { ...o, level: 1, drums: false, bassOn: false, fill: false };
  if (o.style === 'ambient') o = { ...o, drums: false, fill: false };
  const level = Math.max(0, Math.min(3, o.level ?? 2));
  const P = patternsFor(o.style, level, o.barBeats, o.compound);
  const at = (k) => (s0 + k) % barSlots;
  const lv = LEVEL_VEL[level];
  /** Ile slotów trwa dźwięk od k (do następnego zdarzenia lub końca kroku). */
  const span = (pat, k, holdOnly = true) => {
    let j = k + 1;
    while (j < n && (holdOnly ? pat[at(j)] === '-' : !/[A-Za-z]/.test(pat[at(j)]))) j++;
    return j - k;
  };

  /* perkusja */
  const endsBar = Math.abs(o.beatInBar + o.beats - o.barBeats) < 1e-6;
  const fillFrom = o.fill && endsBar && o.drums && (o.nextLevel ?? 0) >= 2 && level >= 1 && o.style !== 'ambient' ? o.beats - 1 : Infinity;
  if (o.drums && level > 0) {
    for (let k = 0; k < n; k++) {
      if (k * slot >= fillFrom) break;
      for (const [drum, pat] of Object.entries(P.drums)) {
        const v = VEL[pat[at(k)]];
        if (v) ev.push({ at: k * slot, part: 'drum', sound: drum, vel: v * lv });
      }
    }
    if (o.sectionStart && level >= 3) ev.push({ at: 0, part: 'drum', sound: 'crash', vel: 0.8 });
  }
  if (fillFrom < Infinity) {
    const tom = o.style === 'worship';
    [0, 0.25, 0.5, 0.75].forEach((x, i) => ev.push({ at: fillFrom + x, part: 'drum', sound: tom ? (i < 2 ? 'tom' : 'tomLow') : 'snare', vel: 0.45 + i * 0.13 }));
  }
  // przed dużym wejściem (cicha sekcja → refren) – narastający talerz
  if (o.fill && endsBar && o.drums && (o.nextLevel ?? 0) >= 3 && level <= 1) {
    ev.push({ at: Math.max(0, o.beats - 2), part: 'drum', sound: 'swell', vel: 0.7, dur: Math.min(2, o.beats) });
  }

  /* bas */
  if (o.bassOn && level > 0 && P.bass) {
    const root = bassMidi(o.bass || o.tones[0]);
    const note = { R: root, r: root, F: root + 7 > 47 ? root - 5 : root + 7, O: root + 12 };
    for (let k = 0; k < n; k++) {
      let ch = P.bass[at(k)];
      if (k === 0 && !note[ch]) ch = 'R';
      if (!note[ch]) continue;
      const len = span(P.bass, k);
      ev.push({ at: k * slot, part: 'bass', sound: 'bass', midis: [note[ch]], vel: VEL[ch] * lv, dur: len * slot * 0.95 });
    }
  }

  /* akompaniament */
  const comp = o.comp || 'piano';
  const kind = comp === 'guitar' || comp === 'eguitar' ? 'guitar' : comp === 'organ' ? 'organ' : comp === 'pad' ? 'pad' : 'piano';
  const pat = P[kind];
  const pv = pianoVoicing(o.tones, o.bass);
  const withLeft = !o.bassOn || level === 0;
  if (kind === 'guitar') {
    const gv = guitarVoicing(o.tones, o.bass);
    for (let k = 0; k < n; k++) {
      let ch = pat[at(k)];
      if (k === 0 && !VEL[ch]) ch = 'D';
      if (!VEL[ch]) continue;
      const ring = span(pat, k, false) * slot;
      if (ch === 'P') {
        const i = PICK[at(k) % PICK.length];
        const m = gv[i < 0 ? Math.max(1, gv.length + i) : Math.min(i, gv.length - 1)];
        ev.push({ at: k * slot, part: 'comp', sound: comp, midis: [m], vel: VEL.P * lv, dur: Math.min(o.beats - k * slot, 3) });
      } else {
        const up = ch === 'U' || ch === 'u';
        ev.push({ at: k * slot, part: 'comp', sound: comp, midis: up ? gv.slice(-4) : gv, vel: VEL[ch] * lv * (level === 0 ? 1.2 : 0.8), dur: ring, strum: up ? 'up' : 'down' });
      }
    }
  } else if (kind === 'piano') {
    const arp = [pv.lh, pv.lh + 7, ...pv.rh, pv.rh[0] + 12];
    const seq = [...arp, ...arp.slice(1, -1).reverse()];
    for (let k = 0; k < n; k++) {
      let ch = pat[at(k)];
      if (k === 0 && !VEL[ch]) ch = pat.includes('a') ? 'a' : 'C';
      if (!VEL[ch]) continue;
      if (ch === 'a' || ch === 'A') {
        ev.push({ at: k * slot, part: 'comp', sound: comp, midis: [seq[at(k) % seq.length]], vel: VEL[ch] * lv, dur: Math.min(o.beats - k * slot, 2) });
      } else {
        const next = pat[at(k + 1)];
        const len = span(pat, k) * slot * (k + 1 < n && next === '.' ? 0.5 : 1);
        const midis = withLeft && (k === 0 || ch === 'C') ? [pv.lh, ...pv.rh] : pv.rh;
        ev.push({ at: k * slot, part: 'comp', sound: comp, midis, vel: VEL[ch] * lv, dur: len });
      }
    }
  } else {
    for (let k = 0; k < n; k++) {
      let ch = pat[at(k)];
      if (k === 0 && !VEL[ch]) ch = 'C';
      if (!VEL[ch]) continue;
      ev.push({ at: k * slot, part: kind === 'pad' ? 'pad' : 'comp', sound: comp, midis: withLeft ? [pv.lh, ...pv.rh] : pv.rh, vel: VEL[ch] * lv, dur: span(pat, k) * slot });
    }
  }
  // w uwielbieniu i ambiencie pod spodem zawsze plama
  if (['worship', 'ambient', 'calm', 'ballad', 'chill'].includes(o.style) && kind !== 'pad') {
    // ambient: plama szerzej (1–5–3 w górze), reszta – tam, gdzie prawa ręka
    const padNotes = o.style === 'ambient' ? [...new Set([pv.rh[0] - 12, ...pv.rh])].filter((m) => m >= 43) : pv.rh;
    ev.push({ at: 0, part: 'pad', sound: 'pad', midis: padNotes, vel: (o.style === 'ambient' ? 0.6 : 0.45) * lv, dur: o.beats });
  }
  // bez perkusji i basu całość jest cichsza – wyrównanie głośności z resztą stylów
  if (o.style === 'calm' || o.style === 'clean') for (const e of ev) e.vel = Math.min(1, e.vel * 1.3);
  if (o.style === 'ambient') for (const e of ev) if (e.part === 'comp') e.vel *= 0.6;
  return ev;
}
