// importer.js — wczytywanie śpiewników z zewnątrz („dyskietka z danymi”)
//
// Przyjmuje:
//  1) JSON: tablicę utworów, { songs: [...] } albo eksport aplikacji ({ userSongs/songs: [...] })
//  2) tekst w formacie edytora; wiele utworów rozdzielonych linią „---”
//
// Minimalny („suchy”) utwór to tytuł + sekcje z akordami. Reszta jest opcjonalna:
// tonacja (rozpoznawana z akordów), BPM, metrum, capo, wykonawca, notatki.

import { normalizeChord, detectKey, transposeKey } from '../src/lib/chordTools.js';
import { textToSong, slugify } from './songText.js';

function toChordList(v, errors, where) {
  const tokens = Array.isArray(v) ? v : String(v || '').replace(/\|/g, ' ').split(/\s+/);
  const out = [];
  for (const t of tokens) {
    const tok = String(t).trim();
    if (!tok || tok === '.' || tok === '%' || /^\(?\d+x\)?$/i.test(tok) || /^N\.?C\.?$/i.test(tok)) continue;
    try { out.push(normalizeChord(tok)); } catch { errors.push(`${where}: nieznany akord „${tok}”`); }
  }
  return out;
}

function normKey(k) {
  if (!k) return null;
  const s = String(k).trim().replace(/[- ]?(dur|major|maj)$/i, '').replace(/[- ]?(moll|minor|mol|min)$/i, 'm');
  try {
    const minor = /m$/.test(s) || /^[a-h]/.test(s);
    const c = normalizeChord(s.replace(/m$/, '') + (minor && /^[A-H]/.test(s) ? 'm' : ''));
    const root = c.match(/^[A-G][#b]?/)[0];
    return root + (minor || /^[A-G][#b]?m(?!aj)/.test(c) ? 'm' : '');
  } catch { return null; }
}

function normalizeSectionLines(sec) {
  const raw = sec.lines ?? sec.lyrics ?? sec.tekst ?? null;
  if (!raw) return { lines: null, inlineChords: [] };
  const arr = Array.isArray(raw) ? raw : String(raw).split(/\r?\n/);
  const lines = [];
  const inlineChords = [];
  for (const item of arr) {
    let s = '';
    if (typeof item === 'string') s = item.replace(/\s+$/, '');
    else if (item && typeof item === 'object') {
      const ch = String(item.chords || item.akordy || '').trim();
      const tx = String(item.text || item.tekst || '').trim();
      s = ch ? `${ch.split(/\s+/).map((c) => `[${c}]`).join(' ')}${tx ? ` ${tx}` : ''}` : tx;
    }
    if (!s.trim()) continue;
    const norm = s.replace(/\[([^\]]+)\]/g, (full, tok) => {
      const t = tok.trim();
      if (!t) return full;
      try { const c = normalizeChord(t); inlineChords.push(c); return `[${c}]`; } catch { return full; }
    });
    lines.push(norm);
  }
  return { lines: lines.length ? lines : null, inlineChords };
}

/** Ujednolica jeden utwór z dowolnego (rozsądnego) formatu. Zwraca { song, errors }. */
export function normalizeSong(raw, { usedIds = new Set() } = {}) {
  const errors = [];
  const title = String(raw.title || raw.tytul || raw['tytuł'] || '').trim();
  if (!title) return { song: null, errors: ['Utwór bez tytułu – pominięty.'] };
  const rawSections = Array.isArray(raw.sections) ? raw.sections : Array.isArray(raw.sekcje) ? raw.sekcje : [];
  const sections = [];
  for (const [i, sec] of rawSections.entries()) {
    const name = String(sec.name || sec.nazwa || `Sekcja ${i + 1}`).trim();
    const src = sec.chords ?? sec.akordy ?? sec.bars ?? '';
    const { lines, inlineChords } = normalizeSectionLines(sec);
    let chords = toChordList(src, errors, `${title} / ${name}`);
    if (!chords.length && inlineChords.length) chords = inlineChords;
    if (!chords.length) continue;
    const out = { name, repeat: Math.max(1, parseInt(sec.repeat ?? sec.powtorzenia ?? 1, 10) || 1), chords };
    const barsSrc = typeof sec.bars === 'string' ? sec.bars : typeof src === 'string' && src.includes('|') ? src : null;
    if (barsSrc) {
      const bars = barsSrc.split('|').map((b) => b.trim()).filter(Boolean)
        .map((b) => toChordList(b, [], '').join(' ')).filter(Boolean);
      if (bars.join(' ').split(' ').length === chords.length) out.bars = `| ${bars.join(' | ')} |`;
    }
    const sk = normKey(sec.key);
    if (sk) out.key = sk;
    if (sec.cue) out.cue = String(sec.cue);
    if (lines) out.lines = lines;
    sections.push(out);
  }
  if (!sections.length) return { song: null, errors: [...errors, `„${title}”: brak sekcji z akordami – pominięty.`] };

  const capo = Math.max(0, parseInt(raw.capo ?? 0, 10) || 0);
  const key = normKey(raw.key || raw.tonacja) || detectKey(sections.filter((s) => !s.key).flatMap((s) => s.chords).concat(sections[0].chords));
  const bpm = parseFloat(String(raw.bpm ?? raw.tempo ?? '').replace(',', '.'));
  let id = String(raw.id || '').trim() || `${slugify(title)}-${key.toLowerCase().replace('#', 'is')}`;
  id = slugify(id);
  let n = 2; const base = id;
  while (usedIds.has(id)) id = `${base}-${n++}`;
  usedIds.add(id);

  const song = {
    id, title,
    subtitle: raw.subtitle || null,
    artist: raw.artist || raw.wykonawca || null,
    category: String(raw.category || raw.kategoria || raw.dzial || raw['dział'] || raw.section || '').trim() || null,
    page: raw.page ?? null,
    key,
    soundingKey: capo ? transposeKey(key, capo) : key,
    bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : null,
    timeSignature: raw.timeSignature || raw.metrum || '4/4',
    capo,
    keyDetected: !raw.key && !raw.tonacja,
    notes: raw.notes || '',
    sections,
  };
  if (!song.notes) delete song.notes;
  if (!song.category) delete song.category;
  if (raw.book) song.book = String(raw.book); // kopia zapasowa pamięta śpiewnik
  return { song, errors };
}

/** Parsuje zawartość pliku/wklejki. Zwraca { songs, errors, name, categories }. */
export function parseImport(text, { existingIds = [] } = {}) {
  const usedIds = new Set(existingIds);
  const trimmed = text.trim();
  let list = null; let name = null; let categories = null;
  if (/^[[{]/.test(trimmed)) {
    let data;
    try { data = JSON.parse(trimmed); } catch (e) { return { songs: [], errors: [`Błędny JSON: ${e.message}`], name, categories }; }
    if (Array.isArray(data)) list = data;
    else {
      list = data.songs || data.userSongs || data.utwory || (data.title ? [data] : []);
      name = data.name || null;
      const rawCats = data.categories || data.dzialy || data['działy'] || data.toc;
      if (Array.isArray(rawCats)) {
        categories = [...new Set(rawCats.map((c) => String(typeof c === 'string' ? c : c?.name || c?.title || '').trim()).filter(Boolean))];
      }
    }
  }
  const songs = []; const errors = [];
  if (list) {
    for (const raw of list) {
      const r = normalizeSong(raw, { usedIds });
      errors.push(...r.errors);
      if (r.song) songs.push(r.song);
    }
  } else {
    for (const chunk of trimmed.split(/^\s*-{3,}\s*$/m)) {
      if (!chunk.trim()) continue;
      const r = textToSong(chunk);
      if (!r.song.title) { errors.push('Fragment bez „Tytuł:” – pominięty.'); continue; }
      errors.push(...r.errors.map((e) => `${r.song.title}: ${e}`));
      const n = normalizeSong(r.song, { usedIds });
      if (n.song) songs.push(n.song);
    }
  }
  if (!categories || !categories.length) {
    const inferred = [...new Set(songs.map((s) => s.category).filter(Boolean))];
    categories = inferred.length ? inferred : null;
  }
  return { songs, errors, name, categories };
}

/** Prompt do skopiowania: AI zamienia śpiewnik (PDF/zdjęcia/tekst) na plik do wczytania. */
export const AI_PROMPT = `Zamień załączony śpiewnik na plik JSON do aplikacji Improvizator.
Zwróć WYŁĄCZNIE poprawny JSON w tym formacie (bez komentarzy poza JSON):

{
  "name": "Nazwa śpiewnika",
  "categories": ["Msza", "Do Ducha Świętego", "Uwielbienie", "Adoracja"],
  "songs": [
    {
      "title": "Tytuł utworu",
      "artist": "Wykonawca lub null",
      "category": "Dział ze spisu treści lub zakładek PDF (np. Msza, Do Ducha Świętego)",
      "page": 12,
      "key": "G",
      "bpm": 72,
      "timeSignature": "4/4",
      "capo": 0,
      "sections": [
        { "name": "Intro", "chords": "| G | D/F# | Em7 | C |" },
        {
          "name": "Zwrotka 1",
          "chords": "| G | D/F# | Em7 | C |",
          "lines": [
            "[G]Pierwsza linia [D/F#]tekstu utworu",
            "[Em7]Druga linia [C]z akordami nad sylabami"
          ]
        },
        { "name": "Refren", "repeat": 2, "chords": "| C | G/B | D | Em |" }
      ]
    }
  ]
}

Zasady:
- Zachowaj działy / zakładki ze spisu treści PDF: wpisz ich kolejność w "categories", a każdemu utworowi przypisz odpowiednią "category" (np. "Msza", "Do Ducha Świętego", "Pieśni", "Maryjne").
- Sekcje w kolejności wykonania (Intro, Zwrotka 1, Pre-Chorus, Refren, Bridge, Outro…). Powtórzony refren wpisz ponownie.
- "chords": akordy jednego przejścia sekcji, w taktach rozdzielonych „|” (jeśli śpiewnik podaje takty), inaczej po spacji.
- "lines" (opcjonalnie, jeśli śpiewnik zawiera tekst): tekst sekcji z akordami w nawiasach [G]tuż przed sylabą, nad którą stoi akord.
- "repeat": ile razy sekcja jest grana z rzędu (domyślnie 1).
- Akordy w zapisie międzynarodowym: B = H, Bb = B-bemol, moll z „m” (Am, F#m), akordy z basem jako D/F#.
- Zachowaj rozszerzenia (maj7, sus2, sus4, add9, m7…).
- "key", "bpm", "timeSignature", "capo" tylko jeśli są w śpiewniku – inaczej pomiń pole (aplikacja rozpozna tonację sama).
- Jeśli sekcja jest w innej tonacji (modulacja), dodaj w niej "key": "A".`;
