// coach.js — spersonalizowany plan improwizacji dla utworu: dla każdej sekcji skala (z powodem),
// pozycja na gryfie / rejestr klawiatury, rola sekcji, dźwięk wspólny, akordy wymagające innego dźwięku
// i dźwięk do lądowania na bieżącym akordzie. Wszystko liczone z samych akordów – bez opisów w śpiewniku.

import { parseChord, chordTones, noteToPc, scaleNotes, pcToNote } from '../src/lib/chordTools.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

export const VIEW_SHORT = {
  'penta+': 'pentatonika + skala', penta: 'pentatonika', full: 'pełna skala', chord: 'pod bieżący akord',
  'mode:lydian': 'lidyjska', 'mode:mixolydian': 'miksolidyjska', 'mode:dorian': 'dorycka',
  'mode:harmonicMinor': 'molowa harmoniczna', 'mode:phrygian': 'frygijska',
};

/* ───── rola sekcji (z nazwy) ───── */

const ROLES = [
  ['intro', /intro|wst[eę]p|pocz[aą]tek/, 'długie dźwięki, dźwięk wspólny', 'low'],
  ['pre', /pre|przed\s*ref|przedrefren|build|narastanie/, 'buduj – coraz wyżej i gęściej', 'low'],
  ['chorus', /refren|chorus|ref\b|^r\d*$/, 'wyżej, tercje i seksty', 'high'],
  ['verse', /zwrotk|verse|strof|^v\d*$|^z\d*$/, 'mało i nisko – graj w przerwach wokalu', 'low'],
  ['bridge', /bridge|most|[lł][aą]cznik|przej[sś]cie/, 'kontrast – inna pozycja, inny rytm', 'high'],
  ['solo', /solo|instrument|interlud|przegrywk|wstawk/, 'łuk – zacznij nisko, skończ wysoko', 'low'],
  ['outro', /outro|kod[ao]|zako[nń]cz|tag|ending|fina[lł]/, 'wyciszenie, kończ na tonice', 'low'],
];

export function sectionRole(name) {
  const n = String(name || '').toLowerCase().normalize('NFC');
  for (const [role, re, tip, pos] of ROLES) if (re.test(n)) return { role, tip, pos };
  return { role: 'other', tip: '', pos: 'low' };
}

/** Pisownia dźwięku: z tonacji, gdy do niej należy; inaczej wg akordu (bemole tylko przy prymie z „b” albo F). */
function spell(pc, key, root) {
  const { minor, tonic } = keyParts(key);
  const inKey = scaleNotes(tonic, minor ? 'naturalMinor' : 'major').find((n) => noteToPc(n) === pc);
  return inKey || pcToNote(pc, root.includes('b') || root === 'F');
}

/* ───── skala dla sekcji ───── */

const keyParts = (key) => {
  const minor = /m$/.test(key);
  return { minor, tonic: minor ? key.slice(0, -1) : key, tonicPc: noteToPc(minor ? key.slice(0, -1) : key) };
};
const rel = (pc, t) => ((pc - t) % 12 + 12) % 12;

/** Dźwięki akordu spoza skali tonacji (pc). */
function outsideTones(chord, key) {
  const { minor, tonicPc } = keyParts(key);
  const steps = minor ? MINOR : MAJOR;
  return chordTones(chord).tones.map(noteToPc).filter((pc) => !steps.includes(rel(pc, tonicPc)));
}

/**
 * Skala dla zestawu akordów w tonacji: zwykła, gdy wszystko jest w tonacji; tryb, gdy akordy spoza tonacji
 * jednoznacznie go „wywołują”; „pod bieżący akord”, gdy jest ich więcej i różnych.
 * → { view, trigger: [akordy], why }
 */
export function suggestScale(chords, key) {
  const { minor, tonicPc } = keyParts(key);
  const out = [...new Set(chords.filter((c) => outsideTones(c, key).length))];
  if (!out.length) return { view: 'penta+', trigger: [], why: '' };
  const modes = new Set(out.map((c) => {
    const p = parseChord(c);
    const r = rel(noteToPc(p.root), tonicPc);
    const maj = p.triad === 'maj';
    if (!minor && r === 2 && maj) return 'mode:lydian';
    if (!minor && r === 10 && maj) return 'mode:mixolydian';
    if (minor && r === 5 && maj) return 'mode:dorian';
    if (minor && r === 7 && maj) return 'mode:harmonicMinor';
    return 'chord';
  }));
  const view = modes.size === 1 ? [...modes][0] : 'chord';
  const why = {
    'mode:lydian': 'II-dur', 'mode:mixolydian': 'bVII', 'mode:dorian': 'IV-dur w molu', 'mode:harmonicMinor': 'V-dur w molu', chord: 'spoza tonacji',
  }[view];
  return { view, trigger: out, why };
}

/* ───── dźwięk wspólny (dron) ───── */

function safeIntervals(chord) {
  const p = parseChord(chord);
  if (p.triad === 'min') return [0, 2, 3, 5, 7, 10];
  if (p.triad === 'maj') return p.seventh === '7' ? [0, 2, 4, 7, 9, 10] : [0, 2, 4, 7, 9, 11];
  if (p.triad === 'sus2' || p.triad === 'sus4') return [0, 2, 5, 7, 9];
  if (p.triad === 'power') return [0, 2, 7];
  return null; // zmn./zw.: tylko dźwięki akordu
}

/** Do 2 dźwięków skali, które pasują do KAŻDEGO akordu sekcji (najczęściej jako dźwięk akordu). */
export function commonTones(chords, key) {
  const { minor, tonic, tonicPc } = keyParts(key);
  const names = scaleNotes(tonic, minor ? 'naturalMinor' : 'major');
  const uniq = [...new Set(chords)];
  if (!uniq.length) return [];
  const pref = minor ? [0, 7, 3, 10, 5, 2, 8] : [7, 0, 2, 4, 9, 11, 5];
  const scored = [];
  for (const name of names) {
    const pc = noteToPc(name);
    let tones = 0; let ok = true;
    for (const c of uniq) {
      const p = parseChord(c);
      const iv = rel(pc, noteToPc(p.root));
      const ct = chordTones(c).tones.map(noteToPc);
      if (ct.includes(pc)) { tones++; continue; }
      const safe = safeIntervals(c);
      if (!safe || !safe.includes(iv)) { ok = false; break; }
    }
    if (ok) scored.push({ name, tones, pref: pref.indexOf(rel(pc, tonicPc)) });
  }
  scored.sort((a, b) => b.tones - a.tones || a.pref - b.pref);
  return scored.slice(0, 2).map((s) => s.name);
}

/* ───── akordy, na których zmienia się dźwięk ───── */

/** [{ chord, use, instead }] – np. na F w G-dur: F zamiast F#. */
export function alterations(chords, key) {
  const { minor, tonic, tonicPc } = keyParts(key);
  const names = scaleNotes(tonic, minor ? 'naturalMinor' : 'major');
  const out = [];
  for (const c of [...new Set(chords)]) {
    const root = parseChord(c).root;
    for (const t of chordTones(c).tones) {
      const pc = noteToPc(t);
      if ((minor ? MINOR : MAJOR).includes(rel(pc, tonicPc))) continue;
      const near = names.filter((n) => [1, 11].includes(rel(noteToPc(n), pc)));
      const sp = pcToNote(pc, root.includes('b') || root === 'F');
      const inst = near.find((n) => n[0] === sp[0]) || near[0];
      out.push({ chord: c, use: pcToNote(pc, root.includes('b') || root === 'F'), instead: inst || null });
      break;
    }
  }
  return out;
}

/* ───── lądowanie ───── */

/** Dźwięk do lądowania na „raz” danego akordu: tercja (charakter akordu), przy sus/power – pryma. */
export function landing(chord, key = null) {
  const p = parseChord(chord);
  const t = chordTones(chord).tones;
  const third = ['maj', 'min', 'dim', 'aug'].includes(p.triad);
  const n = third ? t[1] : t[0];
  return { note: key ? spell(noteToPc(n), key, p.root) : n, what: third ? 'tercja' : 'pryma' };
}

/* ───── pozycje ───── */

/** Pozycja (zakres progów) od toniki na najniższej strunie, albo na drugiej, gdy wypada za wysoko. */
export function boxWindow(key, midis, frets) {
  const pc = noteToPc(key.replace(/m$/, ''));
  const win = (open) => { const h = ((pc - open) % 12 + 12) % 12; return h === 0 ? [0, 3] : [h - 1, h + 3]; };
  let w = win(midis[0]);
  if (w[1] > frets || w[0] >= 8) w = win(midis[1]);
  return w;
}

/** Dwie pozycje na gryfie dla tonacji: dolna i górna (o kwintę/kwartę wyżej), z uwzględnieniem capo. */
export function guitarWindows(key, openMidis, frets, capo = 0) {
  const eff = openMidis.map((m) => m + capo);
  const avail = frets - capo;
  let low = boxWindow(key, eff, avail);
  let high = null;
  for (const d of [7, 5]) if (low[1] + d <= avail) { high = [low[0] + d, low[1] + d]; break; }
  if (!high) {
    for (const d of [7, 5]) if (low[0] - d >= 0) { high = low; low = [low[0] - d, low[1] - d]; break; }
  }
  if (!high) high = low;
  return { low: [low[0] + capo, low[1] + capo], high: [high[0] + capo, high[1] + capo] };
}

/** Rejestry klawiatury: dolny (oktawa nad basem) i górny. */
export function pianoWindows(startOctave, octaves) {
  const start = 12 * (startOctave + 1);
  const low = octaves >= 2 ? [start + 12, start + 23] : [start, start + 11];
  const high = octaves >= 3 ? [start + 24, start + 35] : low;
  return { low, high };
}

/**
 * Plan utworu. sections: [{ name, key (brzmiąca), chords (brzmiące) }]
 * place: { guitar: { midis, frets, capo } } albo { piano: { startOctave, octaves } }
 */
export function songPlan(sections, place) {
  return sections.map((sec) => {
    const role = sectionRole(sec.name);
    const scale = suggestScale(sec.chords, sec.key);
    const wins = place.guitar
      ? guitarWindows(sec.key, place.guitar.midis, place.guitar.frets, place.guitar.capo)
      : pianoWindows(place.piano.startOctave, place.piano.octaves);
    const window = wins[role.pos];
    return {
      name: sec.name, ...role, key: sec.key,
      view: scale.view, trigger: scale.trigger, why: scale.why,
      window, windowIsHigh: role.pos === 'high' && (wins.high[0] !== wins.low[0]),
      common: commonTones(sec.chords.filter((c) => !outsideTones(c, sec.key).length), sec.key),
      alterations: alterations(sec.chords, sec.key),
    };
  });
}

/* ───── utwory z biblioteki do lekcji ───── */

const hash01 = (str) => { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
const PLACE = { piano: { startOctave: 3, octaves: 2 } };

/**
 * Do 3 utworów użytkownika, na których najlepiej przećwiczyć lekcję:
 *  • lekcje trybów (lidyjska, miksolidyjska…) – utwory z sekcją, która ten tryb „wywołuje”,
 *  • lekcje molowe – utwory molowe w tonacji, pozostałe – durowe, w większości bez akordów spoza tonacji,
 *  • preferowane proste (mało akordów) i w tempie zbliżonym do lekcji; ziarno z id lekcji miesza kolejność,
 *    żeby różne lekcje nie proponowały ciągle tych samych utworów.
 * → [{ song, why }]
 */
const planCache = new Map();
function analyse(s) {
  const sig = `${s.id}|${s.key}|${JSON.stringify(s.sections?.map((x) => [x.name, x.key, x.chords]))}`;
  let a = planCache.get(s.id);
  if (a && a.sig === sig) return a;
  const secs = (s.sections || []).map((sec) => ({ name: sec.name, key: sec.key || s.key, chords: sec.chords || [] }))
    .filter((x) => x.chords.length && x.key);
  let plan = null;
  try { plan = secs.length ? songPlan(secs, PLACE) : null; } catch { plan = null; }
  a = { sig, plan, uniq: new Set(secs.flatMap((x) => x.chords)).size };
  planCache.set(s.id, a);
  return a;
}

export function songsForLesson(lesson, songs, { limit = 3, noteName = (n) => n, chordName = (c) => c } = {}) {
  if (!lesson || lesson.id === 'skale') return [];
  const mode = lesson.view?.startsWith('mode:') ? lesson.view : null;
  const wantMinor = !mode && /m$/.test(lesson.key);
  const found = [];
  for (const s of songs) {
    const { plan, uniq } = analyse(s);
    if (!plan) continue;
    const tempo = s.bpm ? Math.abs(s.bpm - lesson.bpm) / 30 : 0.8;
    let score, why;
    if (mode) {
      const hits = plan.filter((p) => p.view === mode);
      if (!hits.length) continue;
      score = 10 + Math.min(hits.length, 3) - uniq * 0.08;
      why = `${hits[0].name}: akord ${hits[0].trigger.map((c) => chordName(c, hits[0].key)).join(', ')} (${hits[0].why})`;
    } else {
      if (/m$/.test(s.key || '') !== wantMinor) continue;
      const inKey = plan.filter((p) => p.view === 'penta+').length / plan.length;
      if (inKey < 0.6) continue;
      score = inKey * 3 - uniq * 0.2 - tempo;
      why = `${uniq} ${uniq < 5 ? 'akordy' : 'akordów'}${s.bpm ? `, ${Math.round(s.bpm)} BPM` : ''}`;
      if (lesson.id === 'dron') {
        const sec = plan.find((p) => p.common.length && p.role === 'chorus') || plan.find((p) => p.common.length);
        if (!sec) continue;
        score += 1; why = `${sec.name}: dźwięk wspólny ${sec.common.map(noteName).join(', ')}`;
      } else if (['tercje', 'seksty', 'luk', 'w-utworze'].includes(lesson.id) && plan.some((p) => p.role === 'chorus')) {
        score += 0.6; why += ', ma refren';
      }
    }
    found.push({ song: s, why, score: score + hash01(lesson.id + s.id) * 1.2 });
  }
  const seen = new Set();
  return found.sort((a, b) => b.score - a.score)
    .filter((x) => { const t = x.song.title.toLowerCase(); if (seen.has(t)) return false; seen.add(t); return true; })
    .slice(0, limit).map(({ song, why }) => ({ song, why }));
}
