// songText.js — prosty format tekstowy do edycji utworów w aplikacji
//
//   Tytuł: Baranek i Lew
//   Wykonawca: Leeland / Bethel Music
//   Tonacja: D
//   BPM: 90
//   Metrum: 4/4
//   Capo: 0
//   Notatki: Bas schodzi {D} – {A/C#} – {Bm}.
//
//   [Zwrotka 1]
//   | D | D Em | G | G |
//   [Refren] x2 (drums in)
//   | D | D A/C# | Bm | Bm A |
//
// Akordy mogą być w notacji polskiej (a, fis, H) — normalizeChord zamieni je na zapis kanoniczny.

import { normalizeChord, transposeKey } from '../src/lib/chordTools.js';

const FIELDS = {
  'tytuł': 'title', 'tytul': 'title', 'podtytuł': 'subtitle', 'podtytul': 'subtitle', 'wykonawca': 'artist',
  'kategoria': 'category', 'tonacja': 'key', 'bpm': 'bpm', 'tempo': 'bpm', 'metrum': 'timeSignature',
  'capo': 'capo', 'notatki': 'notes',
};

export function slugify(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'utwor';
}

function normalizeInlineLine(rawLine) {
  const inlineChords = [];
  const clean = String(rawLine ?? '').replace(/\[([^\]]+)\]/g, (full, tok) => {
    const t = tok.trim();
    if (!t) return full;
    try {
      const norm = normalizeChord(t);
      inlineChords.push(norm);
      return `[${norm}]`;
    } catch {
      return full;
    }
  });
  return { line: clean, chords: inlineChords };
}

export function songToText(song) {
  const lines = [
    `Tytuł: ${song.title}`,
    song.subtitle ? `Podtytuł: ${song.subtitle}` : null,
    song.artist ? `Wykonawca: ${song.artist}` : null,
    `Kategoria: ${song.category || ''}`,
    `Tonacja: ${song.key || ''}`,
    `BPM: ${song.bpm ?? ''}`,
    `Metrum: ${song.timeSignature || '4/4'}`,
    `Capo: ${song.capo || 0}`,
    `Notatki: ${song.notes || ''}`,
    '',
  ].filter((l) => l !== null);
  for (const sec of song.sections) {
    let head = `[${sec.name}]`;
    if (sec.repeat > 1) head += ` x${sec.repeat}`;
    if (sec.key) head += ` {${sec.key}}`;
    if (sec.cue) head += ` (${sec.cue})`;
    lines.push(head);
    lines.push(sec.bars || sec.chords.join(' '));
    if (Array.isArray(sec.lines) && sec.lines.length) {
      for (const ln of sec.lines) lines.push(`> ${ln}`);
    }
  }
  return lines.join('\n');
}

/** Zwraca { song, errors } — errors to lista komunikatów z numerami linii. */
export function textToSong(text, { id = null } = {}) {
  const song = { id, title: '', subtitle: null, artist: null, category: null, page: null, key: null, soundingKey: null,
    bpm: null, bpmEstimated: false, timeSignature: '4/4', capo: 0, notes: '', sections: [] };
  const errors = [];
  let cur = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const field = /^([A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]+)\s*:\s*(.*)$/.exec(line);
    if (field && !cur && FIELDS[field[1].toLowerCase()]) {
      const k = FIELDS[field[1].toLowerCase()];
      let v = field[2].trim();
      if (k === 'bpm') { v = parseFloat(v.replace(',', '.')); if (Number.isNaN(v)) v = null; }
      if (k === 'capo') v = parseInt(v, 10) || 0;
      if (k === 'key' && v) {
        try { const m = v.endsWith('m') || /^[a-h]/.test(v); v = normalizeChord(v).replace(/[^A-G#bm]/g, ''); if (!m) v = v.replace(/m$/, ''); }
        catch { errors.push(`Linia ${i + 1}: nieznana tonacja „${v}”`); v = null; }
      }
      song[k] = v || (k === 'subtitle' || k === 'artist' ? null : v);
      return;
    }
    const head = /^\[(.+?)\]\s*(?:x(\d+))?\s*(?:\{([^}]+)\})?\s*(?:\((.+)\))?\s*$/.exec(line);
    if (head) {
      cur = { name: head[1].trim(), repeat: head[2] ? parseInt(head[2], 10) : 1, chords: [] };
      if (head[3]) cur.key = head[3].trim();
      if (head[4]) cur.cue = head[4].trim();
      song.sections.push(cur);
      return;
    }
    if (!cur) { cur = { name: 'Sekcja', repeat: 1, chords: [] }; song.sections.push(cur); }
    // Linia tekstu: prefiks „>” albo zapis ChordPro z akordami w nawiasach [G]Tekst [D]utworu
    if (line.startsWith('>')) {
      const body = line.slice(1).replace(/^ /, '');
      const { line: normLine, chords: ic } = normalizeInlineLine(body);
      (cur.lines ||= []).push(normLine);
      if (ic.length) (cur._inlineChords ||= []).push(...ic);
      return;
    }
    if (/\[[^\]\s]+\]/.test(line)) {
      const { line: normLine, chords: ic } = normalizeInlineLine(line);
      if (ic.length) {
        (cur.lines ||= []).push(normLine);
        (cur._inlineChords ||= []).push(...ic);
        return;
      }
    }
    const hasBars = line.includes('|');
    const tokens = line.replace(/\|/g, ' ').split(/\s+/).filter((t) => t && t !== '.' && t !== '%' && !/^\(?\d+x\)?$/.test(t));
    const normalized = [];
    for (const t of tokens) {
      try { normalized.push(normalizeChord(t)); }
      catch { errors.push(`Linia ${i + 1}: nieznany akord „${t}”`); }
    }
    cur.chords.push(...normalized);
    if (hasBars) {
      const bars = line.split('|').map((b) => b.trim()).filter(Boolean)
        .map((b) => b.split(/\s+/).map((t) => { try { return normalizeChord(t); } catch { return t; } }).join(' '));
      cur._bars = [...(cur._bars || []), ...bars];
    }
  });
  if (!song.title) errors.push('Brak tytułu („Tytuł: …”).');
  for (const sec of song.sections) {
    if (!sec.chords.length && sec._inlineChords?.length) sec.chords = sec._inlineChords;
    delete sec._inlineChords;
    if (sec._bars) {
      // zapis taktowy tylko gdy cała sekcja była w taktach
      const n = sec._bars.reduce((a, b) => a + b.split(' ').length, 0);
      if (n === sec.chords.length) sec.bars = `| ${sec._bars.join(' | ')} |`;
      delete sec._bars;
    }
  }
  song.sections = song.sections.filter((s) => s.chords.length);
  if (!song.sections.length) errors.push('Brak sekcji z akordami.');
  if (!song.id) song.id = `moje-${slugify(song.title)}-${Date.now().toString(36)}`;
  song.soundingKey = song.key && song.capo ? transposeKey(song.key, song.capo) : song.key;
  return { song, errors };
}
