// guitarShapes.js — chwyty tak, jak grają je gitarzyści: tablica wzorcowych chwytów (strój standardowy)
// i przesuwane kształty barré E i A. Wyszukiwanie w chords.js zostaje tylko jako awaryjne.
import { chordTones, noteToPc } from '../src/lib/chordTools.js';

export const STANDARD = [40, 45, 50, 55, 59, 64];

/**
 * Wzorce: nazwa → [progi od niskiej E, palce, barré „próg:od-do” (struny liczone od niskiej E, 0–5)].
 * Źródło: tablice chwytów z oceny ekspertów (gitarzysta sesyjny, autor śpiewników worship).
 */
const LIB = {
  // pozycja otwarta
  G: ['320003', '210003'], C: ['x32010', '032010'], D: ['xx0232', '000132'], A: ['x02220', '001230'], E: ['022100', '023100'],
  Am: ['x02210', '002310'], Em: ['022000', '023000'], Dm: ['xx0231', '000231'],
  // barré i małe chwyty
  F: ['133211', '134211', '1:0-5'], Bb: ['x13331', '012341', '1:1-5'], B: ['x24442', '012341', '2:1-5'], Bm: ['x24432', '013421', '2:1-5'],
  'F#m': ['244222', '134111', '2:0-5'], 'C#m': ['x46654', '013421', '4:1-5'], 'G#m': ['466444', '134111', '4:0-5'], Gm: ['355333', '134111', '3:0-5'],
  Cm: ['x35543', '013421', '3:1-5'], Fm: ['133111', '134111', '1:0-5'], Eb: ['xx1343', '001243'], Ab: ['466544', '134211', '4:0-5'],
  Db: ['x46664', '012341', '4:1-5'], 'F#': ['244322', '134211', '2:0-5'], Bbm: ['x13321', '013421', '1:1-5'], Ebm: ['x68876', '013421', '6:1-5'],
  // akordy z ukośnikiem
  'G/B': ['x20033', '010034'], 'D/F#': ['2x0232', '300142'], 'C/E': ['032010', '032010'], 'A/C#': ['x4222x', '031110', '2:2-4'],
  'E/G#': ['4x2100', '302100'], 'G/D': ['xx0433', '000211', '3:4-5'], 'G/F#': ['2x0003', '100003'], 'F/A': ['x03211', '003211', '1:4-5'],
  'C/G': ['332010', '342010'], 'Am/G': ['3x2210', '302310'], 'Bb/D': ['xx0331', '000231'], 'F/C': ['x33211', '034211', '1:4-5'],
  'Ab/C': ['x3111x', '031110', '1:2-4'], 'Eb/G': ['xx5343', '003121', '3:3-5'], 'Eb/Bb': ['x1x343', '010243'], 'B/D#': ['x6444x', '031110', '4:2-4'],
  'Em/D': ['xx0000', '000000'], 'D/A': ['x00232', '000132'], 'A/E': ['002220', '001230'], 'C/B': ['x22010', '023010'],
  // sus, add
  Cadd9: ['x32033', '021034'], Dsus4: ['xx0233', '000134'], Dsus2: ['xx0230', '000130'], Asus4: ['x02230', '001230'], Asus2: ['x02200', '001200'],
  Esus4: ['022200', '023400'], Gsus4: ['3x0013', '200013'], Csus2: ['x30013', '030014'], Fsus2: ['xx3011', '003011', '1:4-5'], Gsus2: ['3x0233', '200134'],
  // septymowe
  Cmaj7: ['x32000', '032000'], Fmaj7: ['xx3210', '003210'], Gmaj7: ['320002', '320001'], Dmaj7: ['xx0222', '000111', '2:3-5'], Amaj7: ['x02120', '002130'],
  Bbmaj7: ['x13231', '013241', '1:1-5'], Em7: ['022030', '012030'], Am7: ['x02010', '002010'], Dm7: ['xx0211', '000211', '1:4-5'],
  Bm7: ['x24232', '013141', '2:1-5'], 'F#m7': ['242222', '131111', '2:0-5'], 'C#m7': ['x46454', '013141', '4:1-5'],
  G7: ['320001', '320001'], D7: ['xx0212', '000213'], E7: ['020100', '020100'], A7: ['x02020', '002030'], C7: ['x32310', '032410'], B7: ['x21202', '021304'],
  Gm7: ['353333', '131111', '3:0-5'], Cm7: ['x35343', '013121', '3:1-5'],
  // kolory często spotykane w uwielbieniu
  F6: ['xx3231', '003241'], Fadd9: ['xx3213', '003214'], Bbadd9: ['x10311', '010423'], Ebadd9: ['x65366', '032144'],
  Dadd9: ['x54230', '043120'], Gadd9: ['3x0203', '200103'], Am9: ['x05557', '001114', '5:2-4'], Abmaj7: ['xx6543', '004321'],
  'C/F': ['xx3010', '003010'], 'Dsus2/F#': ['2x0230', '200130'], Bbsus2: ['x13311', '013411', '1:1-5'], Emaj7: ['021100', '031200'],
  'F#m/E': ['0x4222', '003111', '2:3-5'], 'Bm/A': ['x0443x', '003420'], 'E/B': ['x22100', '023100'], 'Asus2/C#': ['x42200', '031200'],
  Gm9: ['353335', '131114', '3:0-5'], Esus2: ['024400', '013400'], 'A/G': ['3x2220', '201110', '2:2-4'], 'Csus2/E': ['030030', '030040'], 'F#/A#': ['x1432x', '014320'],
};

/** Przesuwane kształty barré: interwały od prymy → [kształt E (pryma na 6. strunie), kształt A (pryma na 5. strunie)]. */
const FORMS = {
  '0,4,7': [['022100', '134211'], ['x02220', '012341']],
  '0,3,7': [['022000', '134111'], ['x02210', '013421']],
  '0,4,7,10': [['020100', '131211'], ['x02020', '013141']],
  '0,3,7,10': [['020000', '131111'], ['x02010', '013121']],
  '0,4,7,11': [null, ['x02120', '013241']],
  '0,5,7': [['022200', '123411'], ['x02230', '012341']],
  '0,2,7': [null, ['x02200', '013411']],
};

const parse = ([fr, fi, br]) => {
  const frets = [...fr].map((c) => (c === 'x' ? -1 : Number(c)));
  const fingers = [...fi].map(Number);
  let barre = null;
  if (br) { const [f, r] = br.split(':'); const [a, b] = r.split('-').map(Number); barre = { fret: Number(f), from: a, to: b }; }
  return { frets, fingers, barre };
};
const keyOf = (pcs, bass) => `${[...new Set([...pcs, bass])].sort((a, b) => a - b).join(',')}/${bass}`;
let table = null;
function lib() {
  if (table) return table;
  table = new Map();
  for (const [name, def] of Object.entries(LIB)) {
    const info = chordTones(name);
    if (!info?.tones?.length) continue;
    const bass = noteToPc(info.bass || info.root);
    table.set(keyOf(info.tones.map(noteToPc), bass), parse(def));
  }
  return table;
}
const baseOf = (frets) => {
  const fr = frets.filter((f) => f > 0), mx = fr.length ? Math.max(...fr) : 0, mn = fr.length ? Math.min(...fr) : 0;
  return mx <= 4 || frets.includes(0) && mx <= 5 ? 1 : mn;
};

/** Chwyt z tablicy albo z kształtu barré; null, gdy akordu nie ma we wzorcach (wtedy działa wyszukiwanie). */
export function shapeFromLibrary(info, open, frets = 12) {
  if (open.length !== 6 || open.some((m, i) => m !== STANDARD[i])) return null;
  const pcs = info.tones.map(noteToPc), root = noteToPc(info.root || info.tones[0]);
  const bass = noteToPc(info.bass || info.root || info.tones[0]);
  const hit = lib().get(keyOf(pcs, bass));
  if (hit) return { ...hit, frets: [...hit.frets], fingers: [...hit.fingers], base: baseOf(hit.frets) };
  if (bass !== root) return null;
  const ivs = [...new Set(pcs.map((p) => (p - root + 12) % 12))].sort((a, b) => a - b).join(',');
  const form = FORMS[ivs];
  if (!form) return null;
  let best = null;
  form.forEach((f, k) => {
    if (!f) return;
    const r = (root - STANDARD[k] % 12 + 12) % 12 || 12; // 0 = pozycja otwarta, ale tę mają wzorce – tu barré od 1. progu
    if (r + 3 > frets) return;
    if (!best || r < best.r) best = { r, k, f };
  });
  if (!best) return null;
  const p = parse(best.f);
  const fr = p.frets.map((x) => (x < 0 ? -1 : x + best.r));
  return { frets: fr, fingers: p.fingers, barre: { fret: best.r, from: best.k, to: 5 }, base: baseOf(fr) };
}

/** Wszystkie przesuwane kształty barré (E i A) danego akordu na całym gryfie – do wyboru chwytu w pozycji. */
export function formShapes(info, open, frets = 15) {
  if (open.length !== 6 || open.some((m, i) => m !== STANDARD[i])) return [];
  const pcs = info.tones.map(noteToPc), root = noteToPc(info.root || info.tones[0]);
  const bass = noteToPc(info.bass || info.root || info.tones[0]);
  if (bass !== root) return [];
  const form = FORMS[[...new Set(pcs.map((p) => (p - root + 12) % 12))].sort((a, b) => a - b).join(',')];
  if (!form) return [];
  const out = [];
  form.forEach((f, k) => {
    if (!f) return;
    for (let r = (root - STANDARD[k] % 12 + 12) % 12 || 12; r + 3 <= frets; r += 12) {
      const p = parse(f);
      const fr = p.frets.map((x) => (x < 0 ? -1 : x + r));
      out.push({ frets: fr, fingers: p.fingers, barre: { fret: r, from: k, to: 5 }, base: baseOf(fr) });
    }
  });
  return out;
}
