// songExport.js — eksport pełnego opracowania utworu do pliku tekstowego (.txt) i wielostronicowego pliku PDF (A4).
// Zawiera: nagłówek z tonacją/capo/BPM/działem, diagramy chwytów, tekst z akordami nad sylabami,
// takty, tabulaturę gitarową oraz zapis na pianino (lewa + prawa ręka). 100% offline, pełne polskie znaki.

import {
  renderSong, formatKey, parseChordProLine, chordTones, keyPrefersFlats,
} from '../src/lib/chordTools.js';
import { guitarChord } from './chords.js';
import { stringMidis } from './instruments.js';
import { partToText } from './parts.js';
import { pianoPartToText } from './audioAnalyze.js';
import { TUNINGS } from './store.js';

const LATIN1_ENC = (str) => {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i) & 0xff;
  return arr;
};

/** Zamienia linię ChordPro („[G]Przyjdź, [D/F#]Panie”) na parę linii tekstu ze spacjami (akordy idealnie nad sylabami). */
export function formatChordProToTwoLines(line) {
  const segs = parseChordProLine(line);
  if (!segs.some((s) => s.chord)) return { chordLine: '', lyricLine: String(line || '') };
  let chords = '';
  let lyrics = '';
  for (const seg of segs) {
    const ch = seg.chord || '';
    const tx = seg.text || '';
    if (ch) {
      if (chords.length > lyrics.length) lyrics += ' '.repeat(chords.length - lyrics.length);
      if (chords.length < lyrics.length) chords += ' '.repeat(lyrics.length - chords.length);
      chords += `${ch} `;
    }
    lyrics += tx;
  }
  return { chordLine: chords.replace(/\s+$/, ''), lyricLine: lyrics.replace(/\s+$/, '') };
}

/** Zbiera unikalne akordy utworu (kanoniczny + sformatowany) w kolejności występowania. */
function collectUniqueChords(rendered) {
  const seen = new Set();
  const out = [];
  for (const sec of rendered.sections) {
    sec.chords.forEach((canon, i) => {
      const disp = sec.displayChords[i] || canon;
      if (seen.has(disp)) return;
      seen.add(disp);
      out.push({ canon, disp });
    });
  }
  return out;
}

/**
 * Tworzy kompletny, czytelny plik tekstowy (.txt) z całym opracowaniem utworu:
 * metadane, tekst z akordami nad sylabami, takty, chwyty gitarowe, tabulatury gitary i zapis na pianino.
 */
export function buildFullArrangementText(rawSong, {
  chordSettings = {},
  transpose = 0,
  capo = null,
  instrument = 'guitar',
  tuning = 'standard',
  guitarParts = null,
  pianoParts = null,
  includeGuitar = true,
  includePiano = true,
} = {}) {
  const rendered = renderSong(rawSong, { ...chordSettings, transpose, capo, instrument });
  const keyTxt = formatKey(rendered.soundingKey, chordSettings);
  const capoTxt = rendered.capo ? ` (Capo ${rendered.capo}, chwyty ${formatKey(rendered.key, chordSettings)})` : '';
  const uniqueChords = collectUniqueChords(rendered);
  const tuningNotes = TUNINGS[tuning]?.notes || TUNINGS.standard.notes;
  const open = stringMidis(tuningNotes);

  const out = [];
  out.push(`=== ${rendered.title} ===`);
  if (rendered.artist || rendered.subtitle) out.push(`Wykonawca: ${[rendered.artist, rendered.subtitle].filter(Boolean).join(' · ')}`);
  if (rendered.category) out.push(`Dział: ${rendered.category}`);
  out.push(`Tonacja: ${keyTxt}${capoTxt}`);
  const rMeta = [rendered.bpm ? `Tempo: ${Math.round(rendered.bpm)} BPM` : null, rendered.timeSignature ? `Metrum: ${rendered.timeSignature}` : null].filter(Boolean);
  if (rMeta.length) out.push(rMeta.join(' · '));
  if (uniqueChords.length) out.push(`Akordy: ${uniqueChords.map((c) => c.disp).join(', ')}`);
  out.push('');

  // Sekcje: tekst z akordami + takty
  for (const sec of rendered.sections) {
    let head = `[${sec.name}]`;
    if (sec.repeat > 1) head += ` ×${sec.repeat}`;
    if (sec.key) head += ` (tonacja ${formatKey(sec.key, chordSettings)})`;
    if (sec.cue) head += ` — ${sec.cue}`;
    out.push(head);
    if (Array.isArray(sec.displayLines) && sec.displayLines.length) {
      for (const ln of sec.displayLines) {
        const { chordLine, lyricLine } = formatChordProToTwoLines(ln);
        if (chordLine) out.push(chordLine);
        if (lyricLine) out.push(lyricLine);
      }
      out.push(`Takty: ${sec.bars || sec.displayChords.join(' ')}`);
    } else {
      out.push(sec.bars || sec.displayChords.join(' '));
    }
    out.push('');
  }

  // Opracowanie na gitarę (chwyty + tabulatury)
  if (includeGuitar && uniqueChords.length) {
    const fingering = [];
    for (const c of uniqueChords.slice(0, 12)) {
      try {
        const info = chordTones(c.canon, keyPrefersFlats(rendered.key));
        const shape = info?.tones?.length ? guitarChord(info, open, { frets: 12 }) : null;
        if (shape) {
          const str = shape.frets.map((f) => (f < 0 ? 'x' : String(f))).join('-');
          fingering.push(`${c.disp}: ${str}`);
        }
      } catch { /* pomiń */ }
    }
    if (fingering.length) {
      out.push('--- CHWYTY GITAROWE (od najgrubszej struny) ---');
      out.push(fingering.join('   |   '));
      out.push('');
    }
  }

  if (includeGuitar && guitarParts) {
    const entries = Object.entries(guitarParts).filter(([, gp]) => gp?.part?.notes?.length && gp?.ctx);
    if (entries.length) {
      out.push('--- TABULATURA GITAROWA ---');
      for (const [sIdx, gp] of entries) {
        const secName = rendered.sections[Number(sIdx)]?.name || `Sekcja ${Number(sIdx) + 1}`;
        out.push(`[${secName}]${gp.part.name ? ` – ${gp.part.name}` : ''}`);
        out.push(partToText(gp.part, gp.ctx, tuningNotes));
      }
    }
  }

  if (includePiano && pianoParts) {
    const entries = Object.entries(pianoParts).filter(([, pp]) => pp && (pp.left?.length || pp.right?.length));
    if (entries.length) {
      out.push('--- OPRACOWANIE NA PIANINO (LEWA + PRAWA RĘKA) ---');
      for (const [, pp] of entries) {
        out.push(pianoPartToText(pp));
        out.push('');
      }
    }
  }

  if (rendered.notes) {
    out.push('--- NOTATKI ---');
    out.push(rendered.notes);
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/* ───────────── Generator binarnego pliku PDF 1.4 ze stron JPEG (A4) ───────────── */

/**
 * Składa wielostronicowy, w pełni poprawny binarny dokument PDF 1.4 (format A4) z tablicy obrazów JPEG.
 * Każdy element `pages`: `{ jpegBytes: Uint8Array, widthPx: number, heightPx: number }`.
 */
export function buildPdfFromJpegPages(pages) {
  if (!Array.isArray(pages) || !pages.length) throw new Error('Brak stron do zapisania w PDF.');
  const A4_W = 595.28;
  const A4_H = 841.89;

  // Układ obiektów:
  // 1: Catalog, 2: Pages
  // Dla strony i (0..N-1):
  //   imgId = 3 + i*3, contentId = 4 + i*3, pageId = 5 + i*3
  const pageIds = pages.map((_, i) => 5 + i * 3);
  const chunks = [];
  const offsets = [0]; // indeks 0 = wolny wpis xref
  let pos = 0;

  const pushBytes = (u8) => { chunks.push(u8); pos += u8.length; };
  const pushStr = (s) => pushBytes(LATIN1_ENC(s));

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const writeObj = (id, parts) => {
    offsets[id] = pos;
    pushStr(`${id} 0 obj\n`);
    for (const p of parts) {
      if (typeof p === 'string') pushStr(p);
      else pushBytes(p);
    }
    pushStr('\nendobj\n');
  };

  writeObj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  writeObj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`]);

  pages.forEach((pg, i) => {
    const imgId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const pageId = 5 + i * 3;
    writeObj(imgId, [
      `<< /Type /XObject /Subtype /Image /Width ${pg.widthPx} /Height ${pg.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpegBytes.length} >>\nstream\n`,
      pg.jpegBytes,
      '\nendstream',
    ]);
    const contentStream = `q\n${A4_W.toFixed(2)} 0 0 ${A4_H.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    writeObj(contentId, [
      `<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream`,
    ]);
    writeObj(pageId, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W.toFixed(2)} ${A4_H.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    ]);
  });

  const xrefPos = pos;
  const totalObjs = 2 + pages.length * 3;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/* ───────────── Renderowanie pięknej wielostronicowej kartki A4 na <canvas> ───────────── */

function drawMiniGuitarDiagram(ctx, x, y, w, h, name, shape) {
  ctx.save();
  // Ramka karty chwytu
  ctx.fillStyle = '#faf8f4';
  ctx.strokeStyle = '#d6d0c2';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.stroke();

  // Nazwa akordu
  ctx.fillStyle = '#8f5a00';
  ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(name, x + w / 2, y + 23);

  const frets = shape.frets;
  const pressed = frets.filter((f) => f > 0);
  const maxF = pressed.length ? Math.max(...pressed) : 4;
  const minF = pressed.length ? Math.min(...pressed) : 1;
  const baseFret = maxF <= 4 ? 1 : minF;
  const nFrets = 4;
  const gx = x + 22;
  const gy = y + 40;
  const gw = w - 34;
  const gh = h - 54;
  const sStep = gw / 5;
  const fStep = gh / nFrets;

  // Siodełko albo numer progu
  ctx.strokeStyle = '#555';
  ctx.lineWidth = baseFret === 1 ? 4 : 1.5;
  ctx.beginPath();
  ctx.moveTo(gx, gy);
  ctx.lineTo(gx + gw, gy);
  ctx.stroke();

  if (baseFret > 1) {
    ctx.fillStyle = '#5c584f';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${baseFret}`, gx - 5, gy + fStep * 0.7);
  }

  // Progi i struny
  ctx.strokeStyle = '#999';
  ctx.lineWidth = 1.2;
  for (let f = 1; f <= nFrets; f++) {
    const yy = gy + f * fStep;
    ctx.beginPath(); ctx.moveTo(gx, yy); ctx.lineTo(gx + gw, yy); ctx.stroke();
  }
  for (let s = 0; s < 6; s++) {
    const xx = gx + s * sStep;
    ctx.beginPath(); ctx.moveTo(xx, gy); ctx.lineTo(xx, gy + gh); ctx.stroke();
  }

  // Kropki, puste struny (o) i wyciszone (×)
  ctx.textAlign = 'center';
  for (let s = 0; s < 6; s++) {
    const f = frets[s];
    const xx = gx + s * sStep;
    if (f < 0) {
      ctx.fillStyle = '#888';
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText('×', xx, gy - 5);
    } else if (f === 0) {
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(xx, gy - 8, 4, 0, Math.PI * 2); ctx.stroke();
    } else {
      const rel = f - baseFret + 1;
      if (rel >= 1 && rel <= nFrets) {
        const yy = gy + (rel - 0.5) * fStep;
        ctx.fillStyle = s === shape.bassString ? '#8f5a00' : '#1d1c19';
        ctx.beginPath(); ctx.arc(xx, yy, 6.2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  ctx.restore();
}

/**
 * Generuje gotowy plik PDF (Blob `application/pdf`, format A4, wielostronicowy) z pełnym opracowaniem:
 * tytuł/metadane, diagramy chwytów, tekst z akordami, takty, tabulatura gitarowa i zapis na pianino.
 */
export async function exportFullArrangementPdf(rawSong, {
  chordSettings = {},
  transpose = 0,
  capo = null,
  instrument = 'guitar',
  tuning = 'standard',
  guitarParts = null,
  pianoParts = null,
  includeGuitar = true,
  includePiano = true,
} = {}) {
  if (typeof document === 'undefined') throw new Error('Eksport PDF wymaga przeglądarki (Canvas).');
  const rendered = renderSong(rawSong, { ...chordSettings, transpose, capo, instrument });
  const W = 1240;
  const H = 1754;
  const M = 76; // margines A4
  const maxW = W - M * 2;
  const footerH = 56;
  const maxY = H - M - footerH;

  const canvases = [];
  let canvas; let ctx; let y = M;

  const newPage = () => {
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    canvases.push(canvas);
    y = M;
  };
  const ensureSpace = (need) => {
    if (y + need > maxY) newPage();
  };

  newPage();

  // 1. Nagłówek utworu
  ctx.fillStyle = '#18181b';
  ctx.font = '700 42px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(rendered.title, M, y + 36, maxW);
  y += 52;

  const keyTxt = formatKey(rendered.soundingKey, chordSettings);
  const capoTxt = rendered.capo ? ` · Capo ${rendered.capo} (chwyty ${formatKey(rendered.key, chordSettings)})` : '';
  const meta = [
    rendered.artist || rendered.subtitle,
    rendered.category ? `Dział: ${rendered.category}` : null,
    `${keyTxt}${capoTxt}`,
    rendered.bpm ? `${Math.round(rendered.bpm)} BPM` : null,
    rendered.timeSignature,
  ].filter(Boolean).join('   ·   ');
  ctx.fillStyle = '#52525b';
  ctx.font = '500 20px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(meta, M, y + 20, maxW);
  y += 38;

  ctx.strokeStyle = '#d4d4d8';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(M, y); ctx.lineTo(W - M, y); ctx.stroke();
  y += 26;

  // 2. Diagramy głównych akordów (Gitara)
  const uniqueChords = collectUniqueChords(rendered);
  const tuningNotes = TUNINGS[tuning]?.notes || TUNINGS.standard.notes;
  const open = stringMidis(tuningNotes);
  if (includeGuitar && uniqueChords.length) {
    const shapes = [];
    for (const c of uniqueChords.slice(0, 8)) {
      try {
        const info = chordTones(c.canon, keyPrefersFlats(rendered.key));
        const shape = info?.tones?.length ? guitarChord(info, open, { frets: 12 }) : null;
        if (shape) shapes.push({ name: c.disp, shape });
      } catch { /* pomiń */ }
    }
    if (shapes.length) {
      ensureSpace(152);
      const cw = 122; const ch = 128; const gap = 14;
      let cx = M;
      for (const item of shapes) {
        if (cx + cw > W - M) break;
        drawMiniGuitarDiagram(ctx, cx, y, cw, ch, item.name, item.shape);
        cx += cw + gap;
      }
      y += ch + 28;
    }
  }

  // 3. Sekcje: tekst z akordami nad sylabami + takty
  const drawWrappedChordPro = (line) => {
    const segs = parseChordProLine(line);
    const hasInline = segs.some((s) => s.chord);
    const lyricFont = '400 23px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const chordFont = '700 20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    if (!hasInline) {
      ensureSpace(34);
      ctx.fillStyle = '#18181b';
      ctx.font = lyricFont;
      ctx.fillText(line, M + 14, y + 24, maxW - 20);
      y += 34;
      return;
    }

    ensureSpace(58);
    let x = M + 14;
    let lastChordRight = M;
    const baseY = y + 48;
    const chordY = y + 20;

    for (const seg of segs) {
      const ch = seg.chord || '';
      const tx = seg.text || '';
      ctx.font = chordFont;
      const cw = ch ? ctx.measureText(ch).width : 0;
      ctx.font = lyricFont;
      const tw = ctx.measureText(tx).width;
      const needW = Math.max(cw + 10, tw);

      if (x + needW > W - M && x > M + 20) {
        y += 58;
        ensureSpace(58);
        x = M + 14;
        lastChordRight = M;
      }
      const curBaseY = y + 48;
      const curChordY = y + 20;
      if (ch) {
        const cx = Math.max(x, lastChordRight + 10);
        ctx.fillStyle = '#9a5b00';
        ctx.font = chordFont;
        ctx.fillText(ch, cx, curChordY);
        lastChordRight = cx + cw;
        x = Math.max(x, cx);
      }
      if (tx) {
        ctx.fillStyle = '#18181b';
        ctx.font = lyricFont;
        ctx.fillText(tx, x, curBaseY);
        x += tw;
      }
      void baseY; void chordY;
    }
    y += 58;
  };

  for (const sec of rendered.sections) {
    const estH = 54 + (sec.displayLines?.length ? Math.min(3, sec.displayLines.length) * 58 : 44);
    ensureSpace(estH);

    // Pasek nagłówka sekcji
    ctx.fillStyle = '#eef5f9';
    ctx.beginPath();
    ctx.roundRect(M, y, maxW, 36, 7);
    ctx.fill();
    ctx.fillStyle = '#155f86';
    ctx.font = '700 20px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const secHead = `${sec.name.toUpperCase()}${sec.repeat > 1 ? ` ×${sec.repeat}` : ''}${sec.key ? `  (${formatKey(sec.key, chordSettings)})` : ''}${sec.cue ? `  — ${sec.cue}` : ''}`;
    ctx.fillText(secHead, M + 14, y + 25, maxW - 28);
    y += 46;

    if (Array.isArray(sec.displayLines) && sec.displayLines.length) {
      for (const ln of sec.displayLines) drawWrappedChordPro(ln);
      // Cichy pasek taktów pod sekcją
      ensureSpace(32);
      ctx.fillStyle = '#64748b';
      ctx.font = '600 17px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(`Takty: ${sec.bars || sec.displayChords.join(' ')}`, M + 14, y + 18, maxW - 24);
      y += 36;
    } else {
      ensureSpace(40);
      ctx.fillStyle = '#9a5b00';
      ctx.font = '700 24px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(sec.bars || sec.displayChords.join('   '), M + 14, y + 24, maxW - 24);
      y += 46;
    }
    y += 8;
  }

  // 4. Tabulatura gitarowa (jeśli dostępna)
  const drawMonoBlock = (title, text) => {
    const lines = text.split('\n');
    ensureSpace(64);
    ctx.fillStyle = '#18181b';
    ctx.font = '700 22px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(title, M, y + 24);
    y += 38;

    ctx.font = '500 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    for (const ln of lines) {
      ensureSpace(22);
      ctx.fillStyle = ln.startsWith('[') || ln.startsWith('Sekcja:') ? '#155f86' : '#27272a';
      ctx.fillText(ln, M + 8, y + 16, maxW - 16);
      y += 22;
    }
    y += 14;
  };

  if (includeGuitar && guitarParts) {
    const entries = Object.entries(guitarParts).filter(([, gp]) => gp?.part?.notes?.length && gp?.ctx);
    if (entries.length) {
      const blocks = entries.map(([sIdx, gp]) => {
        const sName = rendered.sections[Number(sIdx)]?.name || `Sekcja ${Number(sIdx) + 1}`;
        return `[${sName}]\n${partToText(gp.part, gp.ctx, tuningNotes).trim()}`;
      }).join('\n\n');
      drawMonoBlock('Tabulatura gitarowa', blocks);
    }
  }

  if (includePiano && pianoParts) {
    const entries = Object.entries(pianoParts).filter(([, pp]) => pp && (pp.left?.length || pp.right?.length));
    if (entries.length) {
      const blocks = entries.map(([, pp]) => pianoPartToText(pp)).join('\n\n');
      drawMonoBlock('Opracowanie na pianino (Lewa + Prawa ręka)', blocks);
    }
  }

  if (rendered.notes) {
    drawMonoBlock('Notatki', rendered.notes);
  }

  // Stopki z numeracją stron i konwersja każdej strony na JPEG
  const jpegPages = [];
  for (let i = 0; i < canvases.length; i++) {
    const c = canvases[i];
    const c2 = c.getContext('2d');
    c2.strokeStyle = '#e4e4e7';
    c2.lineWidth = 1;
    c2.beginPath(); c2.moveTo(M, H - M - 24); c2.lineTo(W - M, H - M - 24); c2.stroke();
    c2.fillStyle = '#71717a';
    c2.font = '500 15px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    c2.textAlign = 'left';
    c2.fillText(`Improvizator · ${rendered.title}`, M, H - M);
    c2.textAlign = 'right';
    c2.fillText(`Strona ${i + 1} / ${canvases.length}`, W - M, H - M);

    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92));
    const jpegBytes = new Uint8Array(await blob.arrayBuffer());
    jpegPages.push({ jpegBytes, widthPx: W, heightPx: H });
  }

  const pdfBytes = buildPdfFromJpegPages(jpegPages);
  return new Blob([pdfBytes], { type: 'application/pdf' });
}

/** Zapisuje / udostępnia wygenerowany Blob (PDF albo TXT) na iOS, iPadOS i komputerze. */
export async function downloadBlob(blob, filename, title = filename) {
  const isIOSNative = !!window.Capacitor?.isNativePlatform?.();
  if (isIOSNative) {
    try {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return;
      }
    } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
