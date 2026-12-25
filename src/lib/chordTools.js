// chordTools.js — silnik akordów dla bazy DEFAULT_SONGS
// Transpozycja, capo, formaty wyświetlania akordów i kontekst do improwizacji.
// Bez zależności, ES module (działa w przeglądarce / PWA i w Node).
//
// Dane w songs.json są zawsze zapisane kanonicznie (notacja międzynarodowa, pełne rozszerzenia).
// Wszystko, co widzi muzyk, powstaje z nich w locie przez formatChord()/renderSong() wg ustawień.

/* ───────────────────────── Nuty ───────────────────────── */

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Tonacje, w których pisze się bemolami (dur i moll). */
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb',
  'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm']);

export function noteToPc(note) {
  const m = /^([A-G])([#b]*)$/.exec(note);
  if (!m) throw new Error(`Nieznana nuta: ${note}`);
  let pc = PC[m[1]];
  for (const a of m[2]) pc += a === '#' ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

export function pcToNote(pc, preferFlats = false) {
  return (preferFlats ? FLAT : SHARP)[((pc % 12) + 12) % 12];
}

/** Czy tonacja (np. "Bb", "Dm", "F#m") pisze się bemolami. */
export function keyPrefersFlats(key) {
  return FLAT_KEYS.has(key);
}

/* ───────────────────────── Parsowanie akordu ───────────────────────── */

const CHORD_RE = /^([A-G](?:#|b)?)([^/]*)(?:\/([A-G](?:#|b)?))?$/;

/**
 * Rozkłada kanoniczny akord na części.
 * "F#m7b5/C" → { root:"F#", quality:"m7b5", bass:"C", ... }
 */
export function parseChord(chord) {
  const m = CHORD_RE.exec(chord);
  if (!m) throw new Error(`Nieznany akord: ${chord}`);
  const [, root, quality, bass] = m;
  return { root, quality, bass: bass || null, ...analyzeQuality(quality) };
}

/**
 * Klasyfikuje jakość akordu: rodzaj trójdźwięku, septyma, dodatki.
 * Używane do formatu uproszczonego i do dźwięków akordowych.
 */
function analyzeQuality(q) {
  let triad = 'maj';
  if (/^m(?!aj)/.test(q)) triad = 'min';
  if (/^dim/.test(q) || q === 'm7b5') triad = 'dim';
  if (/^aug|^\+/.test(q)) triad = 'aug';
  if (/sus2/.test(q)) triad = 'sus2';
  if (/sus4/.test(q)) triad = 'sus4';
  if (q === '5') triad = 'power';
  if (/madd9|m7b5|mmaj7|m6|m7|m9|m11/.test(q)) triad = triad === 'dim' ? 'dim' : 'min';

  // alteracje (b9, #9, #11, b13, b5, #5) liczone osobno – nie oznaczają septymy ani zwykłej nony
  const alt = [];
  const bare = q === 'm7b5' ? q : q.replace(/(?:^|(?<=[^a-z]))([#b])(5|9|11|13)/g, (_, a, n) => { alt.push(a + n); return ''; }).replace(/\(\)/g, '');
  let seventh = null;
  if (/maj7|maj9|maj13/.test(bare)) seventh = 'maj7';
  else if (/dim7/.test(bare)) seventh = 'dim7';
  else if (/m7b5/.test(bare)) seventh = 'm7b5';
  else if (/(^|[^a-z])(7|9|11|13)/.test(bare) && !/add(9|11)/.test(bare.replace(/^m/, ''))) seventh = '7';
  else if (/7|9|11|13/.test(bare) && !/^(m?add|madd)/.test(bare)) seventh = '7';
  if (/6/.test(bare) && !seventh) seventh = '6';

  const ext = [];
  if (/9/.test(bare)) ext.push('9');
  if (/11/.test(bare)) ext.push('11');
  if (/13/.test(bare)) ext.push('13');
  if (/add4/.test(bare)) ext.push('add4');
  return { triad, seventh, ext, alt };
}

/* ───────────────────────── Transpozycja ───────────────────────── */

/**
 * Transponuje kanoniczny akord o n półtonów.
 * Pisownię (#/b) ustala tonacja docelowa, chyba że wymusisz accidentals: 'sharp' | 'flat'.
 */
export function transposeChord(chord, semitones, { targetKey = null, sourceKey = null, accidentals = 'auto' } = {}) {
  const { root, quality, bass } = parseChord(chord);
  let flats = accidentals === 'flat' ? true
    : accidentals === 'sharp' ? false
    : targetKey ? keyPrefersFlats(targetKey)
    : root.includes('b');
  // Akord „pożyczony” (np. Bb w D-dur) zachowuje swój charakter: jeśli jego znak był sprzeczny
  // z tonacją źródłową, w tonacji docelowej też dostaje znak przeciwny do jej preferencji.
  if (accidentals === 'auto' && targetKey && sourceKey) {
    const srcFlats = keyPrefersFlats(sourceKey);
    if ((root.includes('b') && !srcFlats) || (root.includes('#') && srcFlats)) flats = !flats;
  }
  // obie tonacje znane: pisownia literowa – stopień zostaje stopniem (Bb w D-dur → Db w F-dur, nie C#)
  const byLetter = (n) => {
    if (accidentals !== 'auto' || !targetKey || !sourceKey) return null;
    const shift = LETTERS.indexOf(targetKey[0]) - LETTERS.indexOf(sourceKey[0]);
    const out = spellDegree(((LETTERS.indexOf(n[0]) + shift) % 7 + 7) % 7, 0, noteToPc(n) + semitones);
    return out.length <= 2 ? out : null; // bez podwójnych znaków w nazwach akordów
  };
  const r = byLetter(root) || pcToNote(noteToPc(root) + semitones, flats);
  const b = bass ? byLetter(bass) || pcToNote(noteToPc(bass) + semitones, flats) : null;
  return r + quality + (b ? '/' + b : '');
}

// Preferowana pisownia tonacji wg pc (najmniej znaków przykluczowych).
const MAJOR_KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEY_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

/** Transponuje nazwę tonacji ("Em", "Bb"). accidentals: 'auto' | 'sharp' | 'flat'. */
export function transposeKey(key, semitones, accidentals = 'auto') {
  const minor = /m$/.test(key);
  const pc = ((noteToPc(minor ? key.slice(0, -1) : key) + semitones) % 12 + 12) % 12;
  if (accidentals === 'auto') return (minor ? MINOR_KEY_NAMES : MAJOR_KEY_NAMES)[pc];
  return pcToNote(pc, accidentals === 'flat') + (minor ? 'm' : '');
}

/** Liczba półtonów z tonacji A do B (0–11). */
export function interval(fromKey, toKey) {
  const a = noteToPc(fromKey.replace(/m$/, ''));
  const b = noteToPc(toKey.replace(/m$/, ''));
  return ((b - a) % 12 + 12) % 12;
}

/** Transponuje znaczniki {Akord} w tekście notatek. */
export function transposeNotes(text, semitones, opts = {}) {
  return text.replace(/\{([^}]+)\}/g, (_, c) => {
    try { return `{${transposeChord(c, semitones, opts)}}`; } catch { return `{${c}}`; }
  });
}

/* ───────────────────────── Capo ───────────────────────── */

const EASY_SHAPES = ['G', 'C', 'D', 'A', 'E', 'Em', 'Am', 'Dm'];

/**
 * Propozycje capo dla brzmiącej tonacji: dla każdego progu 0–7 zwraca kształt chwytu.
 * Najwygodniejsze (otwarte chwyty) oznaczone easy:true.
 */
export function capoOptions(soundingKey, maxFret = 7) {
  const out = [];
  for (let capo = 0; capo <= maxFret; capo++) {
    const shapeKey = transposeKey(soundingKey, -capo);
    out.push({ capo, shapeKey, easy: EASY_SHAPES.includes(shapeKey) });
  }
  return out;
}

/* ───────────────────────── Formaty wyświetlania ───────────────────────── */

/**
 * USTAWIENIA FORMATU AKORDÓW (do panelu ustawień aplikacji).
 *
 * complexity — ile informacji o akordzie pokazać:
 *   'simple'   uproszczony: tylko trójdźwięk dur/moll (Cmaj7→C, Am7→Am, Dsus4→D, m7b5→dim), bez basu
 *   'standard' podstawowy: trójdźwięk + septyma/sus, bas łamany zachowany (D/F#)
 *   'full'     rozszerzony: dokładnie jak w aranżacji (Cadd9, Em7add4, Gmaj9, Dsus2/F#)
 *
 * notation — nazwy dźwięków:
 *   'international' C D E F G A B, Bb, F#m           (angielska / „brytyjsko-amerykańska”)
 *   'polish'        jak w polskich śpiewnikach: H zamiast B, B zamiast Bb, moll małą literą: a, fis, e7, cis
 *   'german'        H/B jak w polskiej, ale moll z „m”: Hm, Fism → Hm, F#m
 *   'solfege'       Do Re Mi Fa Sol La Si (notacja romańska), np. Lam, Fa#
 *   'nashville'     stopnie względem tonacji: 1 4 5 6m, 2m7, 1/3 (wymaga klucza)
 *
 * symbols — styl rozszerzeń:
 *   'text'  maj7, m7b5, dim, sus4
 *   'jazz'  Δ7, ø7, °, − (moll jako „−” tylko gdy minorStyle='jazz')
 *
 * accidentals — 'auto' (wg tonacji) | 'sharp' | 'flat'
 * showBass — pokazywać bas akordów łamanych (D/F#) — wyłączenie daje „czystsze” akordy dla gitary
 */
export const CHORD_FORMAT_OPTIONS = {
  complexity: [
    { value: 'simple', label: 'Uproszczony (dur/moll)' },
    { value: 'standard', label: 'Podstawowy (z septymą i basem)' },
    { value: 'full', label: 'Rozszerzony (jak w aranżacji)' },
  ],
  notation: [
    { value: 'international', label: 'Międzynarodowa (C D E F G A B)' },
    { value: 'polish', label: 'Polska (H, B, moll małą literą: a, fis)' },
    { value: 'german', label: 'Niemiecka (H, B, moll z „m”)' },
    { value: 'solfege', label: 'Solmizacja (Do Re Mi)' },
    { value: 'nashville', label: 'Nashville (stopnie 1–7)' },
  ],
  symbols: [
    { value: 'text', label: 'Tekstowe (maj7, m7b5, dim)' },
    { value: 'jazz', label: 'Jazzowe (Δ7, ø7, °)' },
  ],
  accidentals: [
    { value: 'auto', label: 'Automatycznie wg tonacji' },
    { value: 'sharp', label: 'Zawsze krzyżyki (#)' },
    { value: 'flat', label: 'Zawsze bemole (b)' },
  ],
};

export const DEFAULT_SETTINGS = {
  complexity: 'full',
  notation: 'international',
  symbols: 'text',
  accidentals: 'auto',
  showBass: true,
  transpose: 0,        // półtony względem tonacji z bazy (per utwór)
  capo: null,          // null = użyj capo z bazy; liczba = nadpisz
  instrument: 'guitar' // 'guitar' | 'piano' — piano zawsze pokazuje brzmiące akordy (ignoruje capo)
};

function simplifyQuality(q, a) {
  switch (a.triad) {
    case 'min': return 'm';
    case 'dim': return 'dim';
    case 'aug': return 'aug';
    default: return '';
  }
}

function standardQuality(q, a) {
  let base = a.triad === 'min' ? 'm' : a.triad === 'dim' ? 'dim' : a.triad === 'aug' ? 'aug' : '';
  if (a.seventh === 'maj7') base += 'maj7';
  else if (a.seventh === 'm7b5') base = 'm7b5';
  else if (a.seventh === 'dim7') base = 'dim7';
  else if (a.seventh === '7') base += '7';
  else if (a.seventh === '6') base += '6';
  if (a.triad === 'sus2') base += 'sus2';
  if (a.triad === 'sus4') base += 'sus4';
  if (a.triad === 'power') base = '5';
  return base;
}

const POLISH_NAMES = {
  C: 'c', 'C#': 'cis', Db: 'des', D: 'd', 'D#': 'dis', Eb: 'es', E: 'e', F: 'f', 'F#': 'fis', Gb: 'ges',
  G: 'g', 'G#': 'gis', Ab: 'as', A: 'a', 'A#': 'ais', Bb: 'b', B: 'h',
};
const SOLFEGE = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
const DEGREES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

function noteName(note, notation, { minor = false } = {}) {
  switch (notation) {
    case 'polish': {
      const n = POLISH_NAMES[note] ?? note;
      // moll małą literą (a, fis), dur wielką (A, Fis, H, B)
      return minor ? n : n.charAt(0).toUpperCase() + n.slice(1);
    }
    case 'german': {
      const n = POLISH_NAMES[note] ?? note;
      return n.charAt(0).toUpperCase() + n.slice(1);
    }
    case 'solfege':
      return SOLFEGE[note[0]] + note.slice(1);
    default:
      return note;
  }
}

function jazzify(q) {
  return q.replace('maj7', 'Δ7').replace('maj9', 'Δ9').replace('m7b5', 'ø7').replace(/^dim7?$/, (m) => (m === 'dim7' ? '°7' : '°'));
}

/**
 * Formatuje kanoniczny akord wg ustawień.
 * formatChord("F#m7", { notation:'polish' }) → "fis7"
 * formatChord("Cmaj7", { complexity:'simple' }) → "C"
 * formatChord("A/C#", { notation:'nashville', key:'D' }) → "5/7"
 */
export function formatChord(chord, settings = {}, key = null) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const p = parseChord(chord);
  let q = s.complexity === 'simple' ? simplifyQuality(p.quality, p)
    : s.complexity === 'standard' ? standardQuality(p.quality, p)
    : p.quality;
  const bass = s.complexity === 'simple' || !s.showBass ? null : p.bass;

  if (s.notation === 'nashville') {
    if (!key) throw new Error('Notacja Nashville wymaga tonacji');
    const tonic = noteToPc(key.replace(/m$/, ''));
    const deg = (n) => DEGREES[((noteToPc(n) - tonic) % 12 + 12) % 12];
    if (s.symbols === 'jazz') q = jazzify(q);
    return deg(p.root) + q + (bass ? '/' + deg(bass) : '');
  }

  const minor = /^m(?!aj)/.test(q);
  if (s.notation === 'polish' && minor) q = q.slice(1); // „a7” zamiast „am7”
  if (s.symbols === 'jazz') q = jazzify(q);
  const root = noteName(p.root, s.notation, { minor });
  const b = bass ? noteName(bass, s.notation === 'polish' ? 'german' : s.notation) : null;
  return root + q + (b ? '/' + b : '');
}

/* ───────────────────────── Render utworu wg ustawień ───────────────────────── */

/** Dzieli linię ChordPro („[G]Święty, [D/F#]Pan”) na segmenty { chord, text } do wyświetlania akordów nad tekstem. */
export function parseChordProLine(line) {
  const s = String(line ?? '');
  if (!s.includes('[')) return [{ chord: null, text: s }];
  const segs = [];
  const re = /\[([^\]]+)\]/g;
  let last = 0; let m;
  let pendingChord = null;
  while ((m = re.exec(s))) {
    const before = s.slice(last, m.index);
    if (pendingChord !== null || before) segs.push({ chord: pendingChord, text: before });
    pendingChord = m[1].trim();
    last = m.index + m[0].length;
  }
  const tail = s.slice(last);
  if (pendingChord !== null || tail) segs.push({ chord: pendingChord, text: tail });
  return segs.length ? segs : [{ chord: null, text: '' }];
}

function formatChordProLine(line, shift, secOpts, s, secKey) {
  return String(line ?? '').replace(/\[([^\]]+)\]/g, (full, raw) => {
    const tok = raw.trim();
    if (!tok) return full;
    try {
      const tr = transposeChord(tok, shift, secOpts);
      return `[${formatChord(tr, s, secKey)}]`;
    } catch {
      return full;
    }
  });
}

/**
 * Zwraca kopię utworu gotową do wyświetlenia:
 *  - transpozycja (settings.transpose półtonów),
 *  - capo (gitara: akordy jako kształty; pianino: zawsze brzmiące),
 *  - akordy sformatowane (displayChords) + kanoniczne (chords) dla modułów improwizacji,
 *  - notatki z przetransponowanymi znacznikami {…}.
 */
export function renderSong(song, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const dbCapo = song.capo || 0;
  const capo = s.instrument === 'piano' ? 0 : (s.capo ?? dbCapo);

  // brzmienie po transpozycji
  const soundingKey = transposeKey(song.soundingKey || song.key, s.transpose, s.accidentals);
  // akordy w bazie są kształtami przy capo z bazy → przesunięcie do kształtów przy nowym capo
  const shift = s.transpose + dbCapo - capo;
  const shapeKey = transposeKey(song.key, shift, s.accidentals);
  const opts = { targetKey: shapeKey, sourceKey: song.key, accidentals: s.accidentals };

  const sections = song.sections.map((sec) => {
    const secKey = sec.key ? transposeKey(sec.key, shift, s.accidentals) : shapeKey;
    const secOpts = { ...opts, targetKey: secKey, sourceKey: sec.key || song.key };
    const chords = sec.chords.map((c) => transposeChord(c, shift, secOpts));
    const displayLines = Array.isArray(sec.lines) && sec.lines.length
      ? sec.lines.map((ln) => formatChordProLine(ln, shift, secOpts, s, secKey))
      : undefined;
    return {
      ...sec,
      key: sec.key ? secKey : undefined,
      chords,
      displayChords: chords.map((c) => formatChord(c, s, secKey)),
      bars: sec.bars ? sec.bars.replace(/[A-G][#b]?[^\s|]*/g, (c) => {
        try { return formatChord(transposeChord(c, shift, secOpts), s, secKey); } catch { return c; }
      }) : undefined,
      ...(displayLines ? { displayLines } : {}),
    };
  });

  // Notatki: znaczniki {…} transponowane i sformatowane (Nashville w notatkach → nazwy literowe).
  const noteFmt = { ...s, complexity: 'full', notation: s.notation === 'nashville' ? 'international' : s.notation };
  const notesParts = String(transposeNotes(song.notes || '', shift, opts)).split(/(\{[^}]+\})/).filter(Boolean)
    .map((part) => {
      const m = /^\{([^}]+)\}$/.exec(part);
      if (!m) return { text: part };
      try { return { chord: formatChord(m[1], noteFmt, shapeKey), raw: m[1] }; } catch { return { text: m[1] }; }
    });

  return {
    ...song,
    key: shapeKey,
    soundingKey,
    capo,
    shift,
    displayKey: formatKey(shapeKey, s),
    displaySoundingKey: formatKey(soundingKey, s),
    notes: notesParts.map((p) => p.chord ?? p.text).join(''),
    notesParts,
    sections,
  };
}

export function formatKey(key, settings = {}) {
  const minor = key.endsWith('m');
  const root = minor ? key.slice(0, -1) : key;
  const n = settings.notation === 'nashville' ? root : noteName(root, settings.notation || 'international', { minor });
  if (settings.notation === 'polish') return minor ? `${n}-moll` : `${n}-dur`;
  if (settings.notation === 'nashville') return minor ? `${n} moll` : `${n} dur`;
  // zapis jak w polskich śpiewnikach: Ab-dur, d-moll (moll małą literą); znaki jak w akordach (b, #)
  const pretty = n;
  return minor ? `${pretty.charAt(0).toLowerCase()}${pretty.slice(1)}-moll` : `${pretty}-dur`;
}

/* ───────────────────────── Improwizacja ───────────────────────── */

const SCALES = {
  major:            [0, 2, 4, 5, 7, 9, 11],
  naturalMinor:     [0, 2, 3, 5, 7, 8, 10],
  majorPentatonic:  [0, 2, 4, 7, 9],
  minorPentatonic:  [0, 3, 5, 7, 10],
  dorian:           [0, 2, 3, 5, 7, 9, 10],
  mixolydian:       [0, 2, 4, 5, 7, 9, 10],
  lydian:           [0, 2, 4, 6, 7, 9, 11],
  phrygian:         [0, 1, 3, 5, 7, 8, 10],
  harmonicMinor:    [0, 2, 3, 5, 7, 8, 11],
};
export const SCALE_LABELS = {
  major: 'durowa (jońska)', naturalMinor: 'molowa naturalna (eolska)', majorPentatonic: 'pentatonika durowa',
  minorPentatonic: 'pentatonika molowa', dorian: 'dorycka', mixolydian: 'miksolidyjska', lydian: 'lidyjska',
  phrygian: 'frygijska', harmonicMinor: 'molowa harmoniczna',
};

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const HEPTATONIC = { major: 1, naturalMinor: 1, dorian: 1, mixolydian: 1, lydian: 1, phrygian: 1, harmonicMinor: 1 };
const PENTA_PARENT = { majorPentatonic: ['major', [0, 1, 2, 4, 5]], minorPentatonic: ['naturalMinor', [0, 2, 3, 4, 6]] };

function spellDegree(rootLetterIdx, degree, pc) {
  const letter = LETTERS[(rootLetterIdx + degree) % 7];
  let diff = ((pc - PC[letter]) % 12 + 12) % 12;
  if (diff > 6) diff -= 12;
  return letter + (diff > 0 ? '#'.repeat(diff) : 'b'.repeat(-diff));
}

/** Dźwięki skali z poprawną pisownią literową (F#-moll harmoniczna → ... E#). */
export function scaleNotes(root, scale) {
  if (PENTA_PARENT[scale]) {
    const [parent, idx] = PENTA_PARENT[scale];
    const full = scaleNotes(root, parent);
    return idx.map((i) => full[i]);
  }
  const r = noteToPc(root);
  const li = LETTERS.indexOf(root[0]);
  return SCALES[scale].map((iv, d) => (HEPTATONIC[scale] ? spellDegree(li, d, r + iv) : pcToNote(r + iv)));
}

export const INTERVALS = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], power: [0, 7],
};

/** Dźwięki akordowe (do arpeggiów / celowania przy zmianach akordów). */
// stopień (0 = pryma … 6 = septyma) dla interwału w półtonach – do pisowni literowej od prymy akordu
const DEG_OF = [0, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6, 6];

export function chordTones(chord, preferFlats = false) {
  const p = parseChord(chord);
  const T = { maj: [[0, 0], [4, 2], [7, 4]], min: [[0, 0], [3, 2], [7, 4]], dim: [[0, 0], [3, 2], [6, 4]], aug: [[0, 0], [4, 2], [8, 4]],
    sus2: [[0, 0], [2, 1], [7, 4]], sus4: [[0, 0], [5, 3], [7, 4]], power: [[0, 0], [7, 4]] };
  const iv = [...T[p.triad]];
  const alt = p.alt || [];
  if (alt.includes('b5')) iv.splice(iv.findIndex(([i]) => i === 7), 1, [6, 4]);
  if (alt.includes('#5')) iv.splice(iv.findIndex(([i]) => i === 7), 1, [8, 4]);
  if (p.seventh === 'maj7') iv.push([11, 6]);
  if (p.seventh === '7' || p.seventh === 'm7b5') iv.push([10, 6]);
  if (p.seventh === 'dim7') iv.push([9, 6]);
  if (p.seventh === '6') iv.push([9, 5]);
  if (alt.includes('b9')) iv.push([1, 1]);
  if (alt.includes('#9')) iv.push([3, 1]);
  if ((p.ext.includes('9') && !alt.some((a) => /9/.test(a))) || /add9|sus2/.test(p.quality)) iv.push([2, 1]);
  if ((p.ext.includes('11') && !alt.includes('#11')) || /add4|add11/.test(p.quality)) iv.push([5, 3]);
  if (alt.includes('#11')) iv.push([6, 3]);
  if (p.ext.includes('13') && !alt.includes('b13')) iv.push([9, 5]);
  if (alt.includes('b13')) iv.push([8, 5]);
  const r = noteToPc(p.root);
  const flats = preferFlats || p.root.includes('b');
  const spell = (rootName) => {
    const li = LETTERS.indexOf(rootName[0]);
    const seen = new Set(), out = [];
    for (const [i, d] of iv) {
      const pc = (r + i) % 12;
      if (seen.has(pc)) continue;
      seen.add(pc);
      out.push(spellDegree(li, d ?? DEG_OF[i], pc)); // pisownia od prymy akordu (Bb: Bb D F, A7: A C# E G)
    }
    return out;
  };
  let tones = spell(p.root);
  if (tones.some((n) => /##|bb/.test(n))) {
    // podwójny znak (Gbm: Bbb) – cały akord w pisowni enharmonicznej (F# A C#), nie mieszanina
    const alt = spell(pcToNote(r, !p.root.includes('b')));
    tones = alt.some((n) => /##|bb/.test(n)) ? tones.map((n) => (/##|bb/.test(n) ? pcToNote(noteToPc(n), flats) : n)) : alt;
  }
  // bas z ukośnika, który jest dźwiękiem akordu, pisany jak w akordzie (E/Ab → tercja G#)
  const bass = p.bass ? (tones.find((n) => noteToPc(n) === noteToPc(p.bass)) || p.bass) : p.bass;
  return { root: p.root, bass, tones };
}

/**
 * Sugestia skal dla tonacji utworu/sekcji: główna, pentatonika i tryby.
 * Moduł improwizacji powinien wołać to z TONACJĄ PO renderSong() — wtedy zmiana tonacji/capo
 * w ustawieniach automatycznie przestawia też skale i dźwięki akordowe.
 */
export function scalesForKey(key) {
  const minor = key.endsWith('m');
  const root = minor ? key.slice(0, -1) : key;
  const flats = keyPrefersFlats(key);
  if (minor) {
    const rel = pcToNote(noteToPc(root) + 3, flats);
    return [
      { scale: 'naturalMinor', root, notes: scaleNotes(root, 'naturalMinor') },
      { scale: 'minorPentatonic', root, notes: scaleNotes(root, 'minorPentatonic') },
      { scale: 'dorian', root, notes: scaleNotes(root, 'dorian') },
      { scale: 'harmonicMinor', root, notes: scaleNotes(root, 'harmonicMinor') },
      { scale: 'majorPentatonic', root: rel, notes: scaleNotes(rel, 'majorPentatonic') },
    ];
  }
  const rel = pcToNote(noteToPc(root) + 9, flats);
  return [
    { scale: 'major', root, notes: scaleNotes(root, 'major') },
    { scale: 'majorPentatonic', root, notes: scaleNotes(root, 'majorPentatonic') },
    { scale: 'minorPentatonic', root: rel, notes: scaleNotes(rel, 'minorPentatonic') },
    { scale: 'lydian', root, notes: scaleNotes(root, 'lydian') },
    { scale: 'mixolydian', root, notes: scaleNotes(root, 'mixolydian') },
  ];
}

/**
 * Kontekst improwizacji dla sekcji wyrenderowanego utworu (po transpozycji/capo):
 * tonacja brzmiąca, skale oraz dźwięki akordowe każdego akordu sekcji.
 * Dla gitary z capo zwraca też chwyty (shape), dla pianina brzmiące dźwięki.
 */
export function improvContext(renderedSong, sectionIndex = 0) {
  const sec = renderedSong.sections[sectionIndex];
  const capo = renderedSong.capo || 0;
  const sectionShapeKey = sec.key || renderedSong.key;
  const soundingKey = transposeKey(sectionShapeKey, capo);
  const flats = keyPrefersFlats(soundingKey);
  return {
    section: sec.name,
    soundingKey,
    shapeKey: sectionShapeKey,
    scales: scalesForKey(soundingKey),
    chords: sec.chords.map((shape) => {
      const sounding = transposeChord(shape, capo, { targetKey: soundingKey, sourceKey: sectionShapeKey });
      return { shape, sounding, ...chordTones(sounding, flats) };
    }),
  };
}

/* ───────────────────────── Normalizacja wpisywanych akordów ───────────────────────── */

const PL_ROOTS = {
  c: 'C', cis: 'C#', des: 'Db', d: 'D', dis: 'D#', es: 'Eb', e: 'E', eis: 'F', f: 'F', fis: 'F#', ges: 'Gb',
  g: 'G', gis: 'G#', as: 'Ab', a: 'A', ais: 'A#', b: 'Bb', h: 'B', his: 'C',
};

/**
 * Zamienia akord wpisany przez użytkownika na zapis kanoniczny.
 * Obsługuje notację polską/niemiecką (H, B=Bb, moll małą literą: a, fis7, cis),
 * skróty z aranżacji (CΔ7, G2, Asus, Cadd2) oraz znaki ♯/♭.
 * opts.polish = true → „B” traktowane jako B-bemol (domyślnie: tylko gdy w akordzie jest H lub mała litera).
 */
export function normalizeChord(input, { polish = false } = {}) {
  let c = String(input).trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/²/g, '2').replace(/^\((.*)\)$/, '$1');
  const [main, bassRaw] = c.split('/');
  const conv = (part, isBass) => {
    const m = /sus/.test(part.slice(1, 4)) ? /^([A-Ha-h])()(.*)$/.exec(part)
      : /^([A-Ha-h])(is|es|s(?=[^a-z]|$))?(.*)$/.exec(part);
    if (!m) throw new Error(`Nieznany akord: ${input}`);
    let [, letter, suf = '', rest] = m;
    const lower = letter === letter.toLowerCase();
    const plName = (letter.toLowerCase() + suf);
    const usePl = polish || letter.toUpperCase() === 'H' || (lower && !isBass) || suf;
    let root;
    if (suf === 's' && !/^[aeAE]$/.test(letter)) throw new Error(`Nieznany akord: ${input}`);
    if (usePl && PL_ROOTS[plName]) root = PL_ROOTS[plName];
    else if (usePl && letter.toLowerCase() === 'b' && !suf) root = 'Bb';
    else { root = letter.toUpperCase(); rest = suf + rest; }
    // „#”/„b” bezpośrednio po literze
    const acc = /^(#|b)(?![0-9]*$)|^(#|b)$/.exec(rest);
    if (acc) { root += acc[0]; rest = rest.slice(1); }
    if (lower && !isBass && !/^m(?!aj)/.test(rest)) rest = 'm' + rest; // a7 → Am7
    return { root, rest };
  };
  const a = conv(main, false);
  let q = a.rest
    .replace(/Δ9/g, 'maj9').replace(/Δ7?/g, 'maj7').replace(/°7/g, 'dim7').replace(/°/g, 'dim')
    .replace(/ø7?/g, 'm7b5').replace(/^min/, 'm').replace(/^-(?=\d|$)/, 'm').replace(/^M7/, 'maj7')
    .replace(/7\((9|11|13)\)/g, '$1').replace(/[()]/g, '');
  if (q === '2') q = 'sus2';
  else if (q === '4' || q === 'sus') q = 'sus4';
  q = q.replace(/add2/g, 'add9').replace(/^madd2$/, 'madd9');
  let out = a.root + q;
  if (bassRaw) out += '/' + conv(bassRaw, true).root;
  parseChord(out); // walidacja
  return out;
}

/* ───────────────────────── Analiza harmonii (działa na „suchych” danych) ───────────────────────── */

const MAJOR_TRIADS = ['maj', 'min', 'min', 'maj', 'maj', 'min', 'dim']; // I ii iii IV V vi vii°
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];

function triadFamily(chord) {
  const t = parseChord(chord).triad;
  return t === 'min' ? 'min' : t === 'dim' ? 'dim' : 'maj'; // sus/power/aug traktujemy jak dur
}

/**
 * Rozpoznaje tonację z listy akordów (bez metadanych).
 * Ocena każdej z 12 tonacji durowych: zgodność pryma + rodzaj trójdźwięku z akordami diatonicznymi;
 * pierwszy i ostatni akord ważą więcej. Potem wybór dur/moll równoległego wg akordu otwierającego/kończącego.
 */
export function detectKey(chords) {
  const list = chords.filter(Boolean);
  if (!list.length) return 'C';
  let best = null;
  for (let k = 0; k < 12; k++) {
    let score = 0;
    list.forEach((c, i) => {
      const p = parseChord(c);
      const rel = ((noteToPc(p.root) - k) % 12 + 12) % 12;
      const deg = MAJOR_STEPS.indexOf(rel);
      const w = i === 0 || i === list.length - 1 ? 3 : 1;
      if (deg < 0) { score -= 1.5 * w; return; }
      score += w * (triadFamily(c) === MAJOR_TRIADS[deg] ? 2 : 0.5);
      if (deg === 0) score += 0.8 * w;          // tonika
      if (deg === 3 && p.seventh === '7') score -= 1; // IV7 rzadko — X7 to zwykle dominanta
    });
    if (!best || score > best.score) best = { k, score };
  }
  const tonic = best.k;
  const relMinor = (tonic + 9) % 12;
  const first = parseChord(list[0]);
  const last = parseChord(list[list.length - 1]);
  const isMin = (p, pc) => noteToPc(p.root) === pc && p.triad === 'min';
  const count = (pc, fam) => list.filter((c) => noteToPc(parseChord(c).root) === pc && triadFamily(c) === fam).length;
  const minor = (isMin(last, relMinor) || (isMin(first, relMinor) && count(relMinor, 'min') >= count(tonic, 'maj')));
  return minor ? MINOR_KEY_NAMES[relMinor] : MAJOR_KEY_NAMES[tonic];
}

/** Czy akord brzmi „w tonacji” (pryma w skali; w moll dopuszczalna dominanta durowa i VII z harmonicznej). */
export function chordInKey(chord, key) {
  const minor = /m$/.test(key);
  const tonic = noteToPc(minor ? key.slice(0, -1) : key);
  const rel = ((noteToPc(parseChord(chord).root) - tonic) % 12 + 12) % 12;
  const steps = minor ? [0, 2, 3, 5, 7, 8, 10, 11] : MAJOR_STEPS;
  return steps.includes(rel);
}

/**
 * Krótkie wskazówki sceniczne wyliczane z samych akordów:
 * akordy spoza tonacji (z sekcjami) i sekcje w innej tonacji.
 * song — utwór wyrenderowany (renderSong) lub surowy; key — tonacja odniesienia.
 */
export function stageHints(song, key = song.key) {
  const outside = new Map();
  const keyChanges = [];
  for (const sec of song.sections) {
    const k = sec.key || key;
    if (sec.key && sec.key !== key) keyChanges.push({ section: sec.name, key: sec.key });
    sec.chords.forEach((c, i) => {
      if (!chordInKey(c, k)) {
        const shown = sec.displayChords ? sec.displayChords[i] : c;
        if (!outside.has(shown)) outside.set(shown, new Set());
        outside.get(shown).add(sec.name);
      }
    });
  }
  return {
    outside: [...outside].map(([chord, secs]) => ({ chord, sections: [...secs] })),
    keyChanges,
  };
}
