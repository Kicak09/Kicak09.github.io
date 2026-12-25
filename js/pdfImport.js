// pdfImport.js — bezpośrednie wczytywanie śpiewników z plików PDF w przeglądarce (offline, bez zewnętrznych bibliotek).
// Odczytuje:
//  1) Zakładki PDF (/Outlines) – także wielopoziomowe (dział → utwory) oraz nazwane cele (/Names /Dests).
//  2) Spis treści / strony działowe (np. „Msza”, „Do Ducha Świętego”, „Uwielbienie”, „Maryjne”).
//  3) Tekst stron (FlateDecode, ToUnicode CMap dla polskich znaków, współrzędne X/Y).
//  4) Podział na utwory, sekcje, akordy oraz linie tekstu z akordami nad sylabami (ChordPro).

import { normalizeChord } from '../src/lib/chordTools.js';
import { normalizeSong } from './importer.js';

const LATIN1 = new TextDecoder('latin1');
const UTF8 = new TextDecoder('utf-8', { fatal: false });

// Tablica WinAnsi (128–255) z polskimi i typograficznymi znakami
const WINANSI_EXTRA = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d,
  0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

// Nazwy glifów PostScript (szczególnie polskie) używane w /Differences
const GLYPH_MAP = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&',
  quotesingle: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-',
  minus: '-', period: '.', slash: '/', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>',
  question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', underscore: '_',
  bar: '|', endash: '–', emdash: '—', quotedblbase: '„', quotedblleft: '“', quotedblright: '”',
  quoteleft: '‘', quoteright: '’', ellipsis: '…', bullet: '•',
  Aogonek: 'Ą', aogonek: 'ą', Cacute: 'Ć', cacute: 'ć', Eogonek: 'Ę', eogonek: 'ę',
  Lslash: 'Ł', lslash: 'ł', Nacute: 'Ń', nacute: 'ń', Oacute: 'Ó', oacute: 'ó',
  Sacute: 'Ś', sacute: 'ś', Zacute: 'Ź', zacute: 'ź', Zdotaccent: 'Ż', zdotaccent: 'ż',
};

async function inflateBytes(data) {
  if (typeof DecompressionStream !== 'function') return data;
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      writer.write(data);
      writer.close();
      const chunks = [];
      const reader = ds.readable.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const total = chunks.reduce((a, b) => a + b.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.length; }
      return out;
    } catch { /* spróbuj kolejnego formatu */ }
  }
  return data;
}

/** Dekoduje łańcuch PDF: (literal) albo <hex>, z obsługą UTF-16BE, UTF-8 i PDFDoc/WinAnsi. */
export function decodePdfString(raw) {
  if (!raw) return '';
  let bytes;
  const s = raw.trim();
  if (s.startsWith('<') && s.endsWith('>')) {
    const hex = s.slice(1, -1).replace(/\s+/g, '');
    const padded = hex.length % 2 ? `${hex}0` : hex;
    bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  } else {
    const inner = s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s;
    const out = [];
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '\\' && i + 1 < inner.length) {
        const nxt = inner[++i];
        if (nxt === 'n') out.push(10);
        else if (nxt === 'r') out.push(13);
        else if (nxt === 't') out.push(9);
        else if (nxt === 'b') out.push(8);
        else if (nxt === 'f') out.push(12);
        else if (nxt === '\r') { if (inner[i + 1] === '\n') i++; }
        else if (nxt === '\n') { /* kontynuacja linii */ }
        else if (nxt >= '0' && nxt <= '7') {
          let oct = nxt;
          if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
          if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
          out.push(parseInt(oct, 8) & 0xff);
        } else {
          out.push(nxt.charCodeAt(0) & 0xff);
        }
      } else {
        out.push(ch.charCodeAt(0) & 0xff);
      }
    }
    bytes = new Uint8Array(out);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let str = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) str += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return str;
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return UTF8.decode(bytes.subarray(3));
  }
  let res = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    res += String.fromCharCode(WINANSI_EXTRA[b] ?? b);
  }
  return res;
}

/** Odczytuje wartość po kluczu `/Key` z tekstu słownika PDF (z obsługą zagnieżdżonych `<<>>`, `[]`, `()`, `<>`). */
function readDictValue(dictStr, key) {
  if (!dictStr) return null;
  const re = new RegExp(`/${key}(?=[\\s/<(\\[\\]>])`);
  // Szukaj tylko na najwyższym poziomie słownika (pomijając zagnieżdżone << ... >>)
  let depth = 0;
  let inStr = 0;
  for (let i = 0; i < dictStr.length; i++) {
    const c = dictStr[i];
    if (inStr) {
      if (c === '\\') { i++; continue; }
      if (c === '(') inStr++;
      else if (c === ')') inStr--;
      continue;
    }
    if (c === '(') { inStr = 1; continue; }
    if (c === '<' && dictStr[i + 1] === '<') { depth++; i++; continue; }
    if (c === '>' && dictStr[i + 1] === '>') { depth--; i++; continue; }
    if (depth === 1 && c === '/') {
      const slice = dictStr.slice(i);
      const m = re.exec(slice);
      if (m && m.index === 0) {
        let j = i + m[0].length;
        while (j < dictStr.length && /\s/.test(dictStr[j])) j++;
        return readValueAt(dictStr, j);
      }
    }
  }
  return null;
}

function readValueAt(str, start) {
  if (start >= str.length) return null;
  const c = str[start];
  if (c === '<' && str[start + 1] === '<') {
    let d = 0; let inS = 0;
    for (let i = start; i < str.length; i++) {
      if (inS) { if (str[i] === '\\') i++; else if (str[i] === '(') inS++; else if (str[i] === ')') inS--; continue; }
      if (str[i] === '(') { inS = 1; continue; }
      if (str[i] === '<' && str[i + 1] === '<') { d++; i++; continue; }
      if (str[i] === '>' && str[i + 1] === '>') { d--; i++; if (d === 0) return str.slice(start, i + 1); }
    }
    return str.slice(start);
  }
  if (c === '[') {
    let d = 0; let inS = 0;
    for (let i = start; i < str.length; i++) {
      if (inS) { if (str[i] === '\\') i++; else if (str[i] === '(') inS++; else if (str[i] === ')') inS--; continue; }
      if (str[i] === '(') { inS = 1; continue; }
      if (str[i] === '[') d++;
      else if (str[i] === ']') { d--; if (d === 0) return str.slice(start, i + 1); }
    }
    return str.slice(start);
  }
  if (c === '(') {
    let d = 0;
    for (let i = start; i < str.length; i++) {
      if (str[i] === '\\') { i++; continue; }
      if (str[i] === '(') d++;
      else if (str[i] === ')') { d--; if (d === 0) return str.slice(start, i + 1); }
    }
    return str.slice(start);
  }
  if (c === '<') {
    const end = str.indexOf('>', start);
    return end >= 0 ? str.slice(start, end + 1) : str.slice(start);
  }
  // Referencja `N M R`
  const ref = /^(\d+)\s+(\d+)\s+R\b/.exec(str.slice(start));
  if (ref) return ref[0];
  // Nazwa PDF (/Catalog, /Pages, /Outlines…)
  if (c === '/') {
    const nm = /^\/[^\s\[\]<>()/%]*/.exec(str.slice(start));
    return nm ? nm[0] : '/';
  }
  // Liczba, boolean, null
  const tok = /^[^\s\[\]<>()/%]+/.exec(str.slice(start));
  return tok ? tok[0] : null;
}

function parseRef(val) {
  const m = /^(\d+)\s+\d+\s+R$/.exec(String(val || '').trim());
  return m ? Number(m[1]) : null;
}

function parseRefList(arrStr) {
  const out = [];
  const re = /(\d+)\s+\d+\s+R/g;
  let m;
  while ((m = re.exec(String(arrStr || '')))) out.push(Number(m[1]));
  return out;
}

/** Indeksuje obiekty pośrednie PDF (z obsługą strumieni i /ObjStm). */
async function indexPdfObjects(bytes) {
  const text = LATIN1.decode(bytes);
  const objects = new Map();
  const objRe = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = objRe.exec(text))) {
    const num = Number(m[1]);
    const bodyStart = m.index + m[0].length;
    const endIdx = text.indexOf('endobj', bodyStart);
    if (endIdx < 0) continue;
    const rawBody = text.slice(bodyStart, endIdx);
    const streamPos = rawBody.indexOf('stream');
    let dict = rawBody.trim();
    let streamBytes = null;
    if (streamPos >= 0) {
      const before = rawBody.slice(0, streamPos).trim();
      if (before.endsWith('>>')) {
        dict = before;
        let sStart = bodyStart + streamPos + 6;
        if (bytes[sStart] === 13 && bytes[sStart + 1] === 10) sStart += 2;
        else if (bytes[sStart] === 10 || bytes[sStart] === 13) sStart += 1;
        const endStreamRel = rawBody.lastIndexOf('endstream');
        if (endStreamRel > streamPos) {
          let sEnd = bodyStart + endStreamRel;
          while (sEnd > sStart && (bytes[sEnd - 1] === 10 || bytes[sEnd - 1] === 13)) sEnd--;
          streamBytes = bytes.subarray(sStart, sEnd);
        }
      }
    }
    objects.set(num, { num, dict, streamBytes });
  }

  // Dekompresja /ObjStm (PDF 1.5+ – często używane przez Word, Google Docs, LibreOffice)
  for (const obj of [...objects.values()]) {
    if (!obj.streamBytes || !/\/Type\s*\/ObjStm\b/.test(obj.dict)) continue;
    const first = Number(readDictValue(obj.dict, 'First') || 0);
    const count = Number(readDictValue(obj.dict, 'N') || 0);
    if (!first || !count) continue;
    const raw = /FlateDecode/.test(obj.dict) ? await inflateBytes(obj.streamBytes) : obj.streamBytes;
    const str = LATIN1.decode(raw);
    const header = str.slice(0, first).trim().split(/\s+/).map(Number);
    const pairs = [];
    for (let i = 0; i + 1 < header.length && pairs.length < count; i += 2) {
      pairs.push([header[i], header[i + 1]]);
    }
    for (let i = 0; i < pairs.length; i++) {
      const [oNum, relOff] = pairs[i];
      const start = first + relOff;
      const end = i + 1 < pairs.length ? first + pairs[i + 1][1] : str.length;
      const body = str.slice(start, end).trim();
      if (!objects.has(oNum)) objects.set(oNum, { num: oNum, dict: body, streamBytes: null });
    }
  }
  return objects;
}

/** Zbiera listę numerów obiektów stron w kolejności dokumentu. */
function collectPages(objects, catalog) {
  const pagesRoot = parseRef(readDictValue(catalog.dict, 'Pages'));
  const pages = [];
  const visited = new Set();
  const walk = (num) => {
    if (!num || visited.has(num)) return;
    visited.add(num);
    const obj = objects.get(num);
    if (!obj) return;
    const type = readDictValue(obj.dict, 'Type');
    if (type === '/Pages') {
      const kids = parseRefList(readDictValue(obj.dict, 'Kids'));
      for (const k of kids) walk(k);
    } else if (type === '/Page') {
      pages.push(num);
    }
  };
  walk(pagesRoot);
  if (!pages.length) {
    for (const [num, obj] of objects) {
      if (readDictValue(obj.dict, 'Type') === '/Page') pages.push(num);
    }
  }
  return pages;
}

/** Zbiera nazwane cele (/Catalog -> /Names -> /Dests albo /Catalog -> /Dests) mapujące nazwę → numer strony (1-based). */
function collectNamedDests(objects, catalog, pageIndex) {
  const dests = new Map();
  const resolvePageFromDest = (destVal) => {
    if (!destVal) return null;
    const r = parseRef(destVal);
    if (r) {
      const target = objects.get(r);
      if (target) return resolvePageFromDest(target.dict);
    }
    if (destVal.startsWith('<<')) {
      const d = readDictValue(destVal, 'D');
      return resolvePageFromDest(d);
    }
    const firstRef = parseRefList(destVal)[0];
    return firstRef && pageIndex.has(firstRef) ? pageIndex.get(firstRef) : null;
  };

  const namesRef = parseRef(readDictValue(catalog.dict, 'Names'));
  const namesObj = namesRef ? objects.get(namesRef) : null;
  const destsTreeVal = namesObj ? readDictValue(namesObj.dict, 'Dests') : null;
  const destsTreeRef = parseRef(destsTreeVal);
  const visited = new Set();

  const walkTree = (dictStr) => {
    if (!dictStr) return;
    const namesArr = readDictValue(dictStr, 'Names');
    if (namesArr && namesArr.startsWith('[')) {
      let i = 1;
      while (i < namesArr.length - 1) {
        while (i < namesArr.length - 1 && /\s/.test(namesArr[i])) i++;
        if (namesArr[i] === ']') break;
        const kRaw = readValueAt(namesArr, i);
        if (!kRaw) break;
        i += kRaw.length;
        while (i < namesArr.length - 1 && /\s/.test(namesArr[i])) i++;
        const vRaw = readValueAt(namesArr, i);
        if (!vRaw) break;
        i += vRaw.length;
        const key = decodePdfString(kRaw);
        const pg = resolvePageFromDest(vRaw);
        if (key && pg) dests.set(key, pg);
      }
    }
    const kids = parseRefList(readDictValue(dictStr, 'Kids'));
    for (const k of kids) {
      if (visited.has(k)) continue;
      visited.add(k);
      walkTree(objects.get(k)?.dict);
    }
  };
  if (destsTreeRef) walkTree(objects.get(destsTreeRef)?.dict);
  else if (destsTreeVal?.startsWith('<<')) walkTree(destsTreeVal);
  return { dests, resolvePageFromDest };
}

/** Odczytuje drzewo zakładek PDF (/Outlines) jako płaską listę { title, page, level, hasChildren }. */
function extractOutlines(objects, catalog, pageIndex) {
  const outlinesRef = parseRef(readDictValue(catalog.dict, 'Outlines'));
  if (!outlinesRef) return [];
  const root = objects.get(outlinesRef);
  if (!root) return [];
  const { dests, resolvePageFromDest } = collectNamedDests(objects, catalog, pageIndex);
  const out = [];
  const visited = new Set();

  const resolveItemPage = (dict) => {
    let dest = readDictValue(dict, 'Dest');
    if (!dest) {
      const aVal = readDictValue(dict, 'A');
      const aDict = parseRef(aVal) ? objects.get(parseRef(aVal))?.dict : aVal;
      if (aDict) dest = readDictValue(aDict, 'D');
    }
    if (!dest) return null;
    if (dest.startsWith('(') || (dest.startsWith('<') && !dest.startsWith('<<'))) {
      const key = decodePdfString(dest);
      return dests.get(key) || null;
    }
    if (dest.startsWith('/')) return dests.get(dest.slice(1)) || null;
    return resolvePageFromDest(dest);
  };

  const walk = (itemRef, level) => {
    let cur = itemRef;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const obj = objects.get(cur);
      if (!obj) break;
      const titleRaw = readDictValue(obj.dict, 'Title');
      const title = titleRaw ? decodePdfString(titleRaw).replace(/\s+/g, ' ').trim() : '';
      const page = resolveItemPage(obj.dict);
      const firstChild = parseRef(readDictValue(obj.dict, 'First'));
      if (title) out.push({ title, page, level, hasChildren: !!firstChild });
      if (firstChild) walk(firstChild, level + 1);
      cur = parseRef(readDictValue(obj.dict, 'Next'));
    }
  };
  walk(parseRef(readDictValue(root.dict, 'First')), 0);
  return out;
}

/** Parsuje strumień /ToUnicode CMap (beginbfchar / beginbfrange) → mapa kodów szesnastkowych na Unicode. */
function parseToUnicodeCMap(cmapText) {
  const map = new Map();
  let maxBytes = 1;
  const hexToStr = (h) => {
    let s = '';
    for (let i = 0; i + 3 < h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    if (!s && h.length === 2) s = String.fromCharCode(parseInt(h, 16));
    return s;
  };
  for (const blk of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const k = m[1].toUpperCase();
      maxBytes = Math.max(maxBytes, Math.ceil(k.length / 2));
      map.set(k, hexToStr(m[2]));
    }
  }
  for (const blk of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = blk[1];
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]+)\])/g)) {
      const a = parseInt(m[1], 16);
      const b = parseInt(m[2], 16);
      const len = m[1].length;
      maxBytes = Math.max(maxBytes, Math.ceil(len / 2));
      if (b - a > 1024) continue;
      if (m[3]) {
        const base = parseInt(m[3], 16);
        for (let c = a; c <= b; c++) {
          const k = c.toString(16).toUpperCase().padStart(len, '0');
          map.set(k, String.fromCodePoint(base + (c - a)));
        }
      } else if (m[4]) {
        const vals = [...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => hexToStr(x[1]));
        for (let c = a; c <= b && c - a < vals.length; c++) {
          const k = c.toString(16).toUpperCase().padStart(len, '0');
          map.set(k, vals[c - a]);
        }
      }
    }
  }
  return { map, maxBytes };
}

/** Buduje dekodery fontów strony (/ToUnicode + /Encoding /Differences). */
async function buildPageFonts(objects, pageObj) {
  const fonts = new Map();
  let resVal = readDictValue(pageObj.dict, 'Resources');
  if (!resVal) {
    const parentRef = parseRef(readDictValue(pageObj.dict, 'Parent'));
    if (parentRef) resVal = readDictValue(objects.get(parentRef)?.dict, 'Resources');
  }
  const resDict = parseRef(resVal) ? objects.get(parseRef(resVal))?.dict : resVal;
  if (!resDict) return fonts;
  const fontVal = readDictValue(resDict, 'Font');
  const fontDict = parseRef(fontVal) ? objects.get(parseRef(fontVal))?.dict : fontVal;
  if (!fontDict) return fonts;

  for (const m of fontDict.matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const name = m[1];
    const fObj = objects.get(Number(m[2]));
    if (!fObj) continue;
    let cmap = null;
    const tuRef = parseRef(readDictValue(fObj.dict, 'ToUnicode'));
    if (tuRef) {
      const tuObj = objects.get(tuRef);
      if (tuObj?.streamBytes) {
        const raw = /FlateDecode/.test(tuObj.dict) ? await inflateBytes(tuObj.streamBytes) : tuObj.streamBytes;
        cmap = parseToUnicodeCMap(LATIN1.decode(raw));
      }
    }
    const diffs = new Map();
    const encVal = readDictValue(fObj.dict, 'Encoding');
    const encDict = parseRef(encVal) ? objects.get(parseRef(encVal))?.dict : encVal;
    if (encDict && encDict.startsWith('<<')) {
      const diffStr = readDictValue(encDict, 'Differences');
      if (diffStr) {
        let code = 0;
        for (const tok of diffStr.slice(1, -1).trim().split(/\s+/)) {
          if (/^\d+$/.test(tok)) code = Number(tok);
          else if (tok.startsWith('/')) {
            const gn = tok.slice(1);
            if (GLYPH_MAP[gn]) diffs.set(code, GLYPH_MAP[gn]);
            else if (gn.length === 1) diffs.set(code, gn);
            code++;
          }
        }
      }
    }
    fonts.set(name, { cmap, diffs });
  }
  return fonts;
}

function decodeContentToken(rawToken, fontInfo) {
  const s = rawToken.trim();
  const isHex = s.startsWith('<') && s.endsWith('>');
  let bytes;
  if (isHex) {
    const hex = s.slice(1, -1).replace(/\s+/g, '');
    const padded = hex.length % 2 ? `${hex}0` : hex;
    bytes = new Uint8Array(padded.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  } else {
    const inner = s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s;
    const out = [];
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '\\' && i + 1 < inner.length) {
        const nxt = inner[++i];
        if (nxt === 'n') out.push(10);
        else if (nxt === 'r') out.push(13);
        else if (nxt === 't') out.push(9);
        else if (nxt >= '0' && nxt <= '7') {
          let oct = nxt;
          if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
          if (i + 1 < inner.length && inner[i + 1] >= '0' && inner[i + 1] <= '7') oct += inner[++i];
          out.push(parseInt(oct, 8) & 0xff);
        } else out.push(nxt.charCodeAt(0) & 0xff);
      } else out.push(ch.charCodeAt(0) & 0xff);
    }
    bytes = new Uint8Array(out);
  }

  if (fontInfo?.cmap && fontInfo.cmap.map.size) {
    const { map, maxBytes } = fontInfo.cmap;
    let out = '';
    for (let i = 0; i < bytes.length;) {
      let matched = false;
      if (maxBytes >= 2 && i + 1 < bytes.length) {
        const k2 = ((bytes[i] << 8) | bytes[i + 1]).toString(16).toUpperCase().padStart(4, '0');
        if (map.has(k2)) { out += map.get(k2); i += 2; matched = true; }
      }
      if (!matched) {
        const k1 = bytes[i].toString(16).toUpperCase().padStart(2, '0');
        if (map.has(k1)) out += map.get(k1);
        else if (bytes[i] >= 32 && bytes[i] < 127) out += String.fromCharCode(bytes[i]);
        i += 1;
      }
    }
    return out;
  }

  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (fontInfo?.diffs?.has(b)) out += fontInfo.diffs.get(b);
    else out += String.fromCharCode(WINANSI_EXTRA[b] ?? b);
  }
  return out;
}

/** Wyciąga wizualne linie tekstu ze strumienia strony PDF wraz z rozmiarem czcionki i pozycją X/Y. */
async function extractPageLines(objects, pageNum) {
  const pageObj = objects.get(pageNum);
  if (!pageObj) return [];
  const fonts = await buildPageFonts(objects, pageObj);
  const cVal = readDictValue(pageObj.dict, 'Contents');
  if (!cVal) return [];
  const streamRefs = cVal.startsWith('[') ? parseRefList(cVal) : [parseRef(cVal)].filter(Boolean);

  let content = '';
  for (const r of streamRefs) {
    const sObj = objects.get(r);
    if (!sObj?.streamBytes) continue;
    const raw = /FlateDecode/.test(sObj.dict) ? await inflateBytes(sObj.streamBytes) : sObj.streamBytes;
    content += `\n${LATIN1.decode(raw)}`;
  }

  const items = [];
  let inText = false;
  let x = 0; let y = 0; let lx = 0; let ly = 0; let tl = 12;
  let font = null; let fontSize = 11;

  // Tokenizacja bloków BT ... ET
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let bm;
  while ((bm = btRe.exec(content))) {
    inText = true; x = 0; y = 0; lx = 0; ly = 0;
    const block = bm[1];
    const tokens = [];
    for (let i = 0; i < block.length;) {
      const c = block[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '%') { while (i < block.length && block[i] !== '\n' && block[i] !== '\r') i++; continue; }
      if (c === '(') {
        let d = 0; const start = i;
        for (; i < block.length; i++) {
          if (block[i] === '\\') { i++; continue; }
          if (block[i] === '(') d++;
          else if (block[i] === ')') { d--; if (d === 0) { i++; break; } }
        }
        tokens.push(block.slice(start, i));
      } else if (c === '<') {
        const end = block.indexOf('>', i);
        if (end < 0) break;
        tokens.push(block.slice(i, end + 1));
        i = end + 1;
      } else if (c === '[') {
        let d = 0; let inS = 0; const start = i;
        for (; i < block.length; i++) {
          if (inS) { if (block[i] === '\\') i++; else if (block[i] === '(') inS++; else if (block[i] === ')') inS--; continue; }
          if (block[i] === '(') { inS = 1; continue; }
          if (block[i] === '[') d++;
          else if (block[i] === ']') { d--; if (d === 0) { i++; break; } }
        }
        tokens.push(block.slice(start, i));
      } else {
        const start = i;
        while (i < block.length && !/[\s()<>[\]/%]/.test(block[i])) i++;
        if (i === start) {
          if (c === '/') {
            i++;
            while (i < block.length && !/[\s()<>[\]/%]/.test(block[i])) i++;
          } else i++;
        }
        tokens.push(block.slice(start, i));
      }
    }

    const args = [];
    const emitText = (txt) => {
      if (!txt) return;
      items.push({ x, y, size: fontSize, text: txt });
      x += txt.length * fontSize * 0.45;
    };

    for (const tok of tokens) {
      if (tok === 'Tf') {
        const sz = parseFloat(args.pop());
        const fn = String(args.pop() || '').replace(/^\//, '');
        if (Number.isFinite(sz) && sz > 0) fontSize = sz;
        font = fonts.get(fn) || null;
        args.length = 0;
      } else if (tok === 'TL') {
        const v = parseFloat(args.pop());
        if (Number.isFinite(v)) tl = v;
        args.length = 0;
      } else if (tok === 'Tm') {
        const f = parseFloat(args.pop()); const e = parseFloat(args.pop());
        const d = parseFloat(args.pop()); args.pop(); args.pop(); const a = parseFloat(args.pop());
        if (Number.isFinite(e) && Number.isFinite(f)) { x = e; y = f; lx = e; ly = f; }
        const sc = Math.max(Math.abs(a || 0), Math.abs(d || 0));
        if (sc > 0.5 && sc < 120) fontSize = sc > 4 ? sc : fontSize * sc;
        args.length = 0;
      } else if (tok === 'Td' || tok === 'TD') {
        const ty = parseFloat(args.pop()); const tx = parseFloat(args.pop());
        if (Number.isFinite(tx) && Number.isFinite(ty)) {
          lx += tx; ly += ty; x = lx; y = ly;
          if (tok === 'TD') tl = -ty;
        }
        args.length = 0;
      } else if (tok === 'T*') {
        ly -= tl; x = lx; y = ly;
        args.length = 0;
      } else if (tok === 'Tj' || tok === "'" || tok === '"') {
        if (tok !== 'Tj') { ly -= tl; x = lx; y = ly; }
        const raw = args.pop();
        if (raw) emitText(decodeContentToken(raw, font));
        args.length = 0;
      } else if (tok === 'TJ') {
        const arr = args.pop();
        if (arr && arr.startsWith('[')) {
          let buf = '';
          for (const part of arr.slice(1, -1).matchAll(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|-?\d+(?:\.\d+)?/g)) {
            const p = part[0];
            if (p.startsWith('(') || p.startsWith('<')) buf += decodeContentToken(p, font);
            else if (parseFloat(p) < -180) buf += ' ';
          }
          emitText(buf);
        }
        args.length = 0;
      } else {
        args.push(tok);
      }
    }
  }
  void inText;

  // Grupowanie fragmentów w wiersze po współrzędnej Y
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const it of items) {
    const clean = it.text.replace(/\u0000/g, '');
    if (!clean.trim()) continue;
    const tol = Math.max(3, it.size * 0.45);
    let row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (!row) { row = { y: it.y, size: it.size, items: [] }; rows.push(row); }
    row.items.push({ ...it, text: clean });
    row.size = Math.max(row.size, it.size);
  }
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    for (const it of r.items) {
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        const spaceW = Math.max(2.5, it.size * 0.28);
        if (gap > spaceW) text += ' '.repeat(Math.min(20, Math.max(1, Math.round(gap / spaceW))));
      }
      text += it.text;
      prevEnd = it.x + it.text.length * it.size * 0.45;
    }
    return { text: text.replace(/\s+$/, ''), size: r.size, x: r.items[0].x, y: r.y };
  }).filter((r) => r.text.trim());
}

/* ───────────── Rozpoznawanie akordów, sekcji, spisu treści i tekstów ───────────── */

const SECTION_RE = /^(?:\[([^\]]+)\]|((?:intro|wstęp|zwrotka|zwr\.?|refren|ref\.?|pre-?chorus|przedrefren|bridge|most|mostek|outro|zakończenie|coda|solo|interludium|przejście|tag|kyrie|gloria|sanctus|agnus dei|alleluja|psalm|chwała|baranku|święty)(?:\s+[0-9]+)?\.?))\s*(?:[x×](\d+)|\((\d+)[x×]\))?\s*:?\s*$/i;

const KNOWN_CAT_RE = /^(?:msza(?:\s+święta)?|części\s+stałe|do\s+ducha\s+świętego|duch\s+święty|uwielbienie|adoracja|dziękczynienie|pieśni(?:\s+\w+)?|maryjne|kolędy|adwent|wielki\s+post|wielkanoc|komunia|wejście|ofiarowanie|rozgrzewka|wyjście|piosenki|90'?s\s+worship|towar\s+spod\s+lady|oryginalne\s+tonacje)/i;

function tryChordToken(tok) {
  const clean = tok.replace(/^[([]+|[)\],.;:]+$/g, '');
  if (!clean) return null;
  try { return normalizeChord(clean); } catch { return null; }
}

/** Sprawdza, czy linia jest linią akordów (zwraca listę znormalizowanych akordów wraz z kolumnami, albo null). */
export function detectChordLine(line) {
  const s = String(line || '');
  if (!s.trim()) return null;
  const parts = [];
  let totalTokens = 0;
  let nonSingleLower = 0;
  for (const m of s.matchAll(/[^\s|]+/g)) {
    const raw = m[0];
    if (raw === '.' || raw === '%' || /^\(?\d+[x×]\)?$/i.test(raw) || /^N\.?C\.?$/i.test(raw) || raw === '-' || raw === '–') continue;
    totalTokens++;
    const ch = tryChordToken(raw);
    if (ch) {
      parts.push({ chord: ch, col: m.index, raw });
      if (!/^[aehc]$/.test(raw)) nonSingleLower++;
    }
  }
  if (!totalTokens || !parts.length) return null;
  const ratio = parts.length / totalTokens;
  // Pojedyncze polskie spójniki „a” / „e” same w sobie nie są linią akordów
  if (parts.length === 1 && nonSingleLower === 0 && !s.includes('|')) return null;
  if (ratio >= 0.72 && (parts.length >= 2 || nonSingleLower >= 1 || s.includes('|'))) return parts;
  return null;
}

/** Łączy linię akordów (z kolumnami) i linię tekstu pod nią w jeden zapis ChordPro „[G]Święty, [D]Pan”. */
export function mergeChordsAboveLyrics(chordParts, lyricLine) {
  const text = String(lyricLine || '');
  if (!chordParts?.length) return text.trim();
  const sorted = [...chordParts].sort((a, b) => a.col - b.col);
  let out = '';
  let pos = 0;
  for (const p of sorted) {
    let target = Math.min(text.length, Math.max(pos, p.col));
    if (target > pos && target < text.length && text[target - 1] !== ' ' && (target === 1 || text[target - 2] === ' ')) {
      target -= 1;
    }
    out += text.slice(pos, target);
    out += `[${p.chord}]`;
    pos = target;
  }
  out += text.slice(pos);
  return out.trim();
}

/** Analizuje strukturę zakładek (/Outlines) i wyznacza zakresy kategorii (działów) oraz ewentualne starty utworów. */
function analyzeOutlines(outlines, totalPages) {
  if (!outlines.length) return { categories: [], pageToCategory: new Map(), songBookmarks: [] };
  const valid = outlines.filter((o) => o.title && !/^spis\s+treści$/i.test(o.title));
  const hasHierarchy = valid.some((o) => o.level > 0);
  const categories = [];
  const catRanges = [];
  const songBookmarks = [];

  if (hasHierarchy) {
    const top = valid.filter((o) => o.level === 0);
    for (let i = 0; i < top.length; i++) {
      const cat = top[i];
      if (!categories.includes(cat.title)) categories.push(cat.title);
      const startPage = cat.page || 1;
      const endPage = top[i + 1]?.page ? top[i + 1].page - 1 : totalPages;
      catRanges.push({ title: cat.title, startPage, endPage: Math.max(startPage, endPage) });
    }
    let currentCat = top[0]?.title || null;
    for (const o of valid) {
      if (o.level === 0) {
        currentCat = o.title;
        if (!o.hasChildren && o.page) songBookmarks.push({ title: o.title, page: o.page, category: currentCat });
      } else if (!o.hasChildren && o.page) {
        songBookmarks.push({ title: o.title, page: o.page, category: currentCat });
      }
    }
  } else {
    // Płaskie zakładki: jeśli jest ich mniej niż 40% liczby stron albo pasują do nazw działów → to działy
    const catLikes = valid.filter((o) => KNOWN_CAT_RE.test(o.title)).length;
    const treatAsCategories = valid.length <= Math.max(15, Math.floor(totalPages * 0.4)) || catLikes >= 2;
    if (treatAsCategories) {
      for (let i = 0; i < valid.length; i++) {
        const cat = valid[i];
        if (!categories.includes(cat.title)) categories.push(cat.title);
        const startPage = cat.page || 1;
        const endPage = valid[i + 1]?.page ? valid[i + 1].page - 1 : totalPages;
        catRanges.push({ title: cat.title, startPage, endPage: Math.max(startPage, endPage) });
      }
    } else {
      for (const o of valid) if (o.page) songBookmarks.push({ title: o.title, page: o.page, category: null });
    }
  }

  const pageToCategory = new Map();
  for (const r of catRanges) {
    for (let p = r.startPage; p <= r.endPage; p++) pageToCategory.set(p, r.title);
  }
  return { categories, pageToCategory, songBookmarks };
}

/** Z tekstowego „Spisu treści” oraz stron działowych (bez akordów) rozpoznaje działy, gdy PDF nie ma /Outlines. */
function inferCategoriesFromPages(pageRows) {
  const categories = [];
  const pageToCategory = new Map();
  const dividerStarts = [];

  for (let i = 0; i < pageRows.length; i++) {
    const rows = pageRows[i];
    if (!rows.length) continue;
    const pageNum = i + 1;
    // Spis treści na początku (np. „Msza ........ 8”, „Do Ducha Świętego ..... 24”)
    if (i < 6 && rows.some((r) => /spis\s+treści/i.test(r.text))) {
      for (const r of rows) {
        const m = /^([A-ZĄĆĘŁŃÓŚŹŻ][^.\n]{2,42}?)\s*(?:\.{2,}|\s{2,})(\d{1,3})\s*$/.exec(r.text.trim());
        if (m && !/spis\s+treści/i.test(m[1])) {
          const title = m[1].trim();
          const pg = Number(m[2]);
          if (pg >= 1 && pg <= pageRows.length && (KNOWN_CAT_RE.test(title) || rows.length <= 25)) {
            dividerStarts.push({ title, page: pg });
          }
        }
      }
    }
    // Strona działowa: 1–3 krótkie linie, brak akordów, duża czcionka lub znana nazwa działu
    const hasChords = rows.some((r) => detectChordLine(r.text));
    if (!hasChords && rows.length <= 4) {
      const first = rows[0].text.trim();
      if (first.length >= 3 && first.length <= 45 && !/spis\s+treści/i.test(first) && (KNOWN_CAT_RE.test(first) || rows[0].size >= 16)) {
        dividerStarts.push({ title: first, page: pageNum });
      }
    }
  }

  // Usuń duplikaty po stronie i posortuj
  const uniq = [];
  dividerStarts.sort((a, b) => a.page - b.page);
  for (const d of dividerStarts) {
    if (!uniq.some((u) => u.page === d.page)) uniq.push(d);
  }
  for (let i = 0; i < uniq.length; i++) {
    const title = uniq[i].title;
    if (!categories.includes(title)) categories.push(title);
    const start = uniq[i].page;
    const end = uniq[i + 1] ? uniq[i + 1].page - 1 : pageRows.length;
    for (let p = start; p <= end; p++) pageToCategory.set(p, title);
  }
  return { categories, pageToCategory };
}

/** Parsuje blok wierszy jednej piosenki na obiekt gotowy dla normalizeSong(). */
function parseSongBlock(rows, { titleHint = null, category = null, page = null } = {}) {
  if (!rows.length) return null;
  let title = titleHint || '';
  let artist = null;
  let key = null;
  let bpm = null;
  let capo = 0;
  let timeSignature = '4/4';
  const sections = [];
  let cur = null;

  const ensureSection = (name = 'Zwrotka') => {
    if (!cur) { cur = { name, repeat: 1, chords: [], lines: [] }; sections.push(cur); }
    return cur;
  };

  let startIdx = 0;
  if (!title) {
    for (let i = 0; i < Math.min(3, rows.length); i++) {
      const t = rows[i].text.trim();
      if (!t || /^\d{1,3}$/.test(t)) continue;
      if (!detectChordLine(t) && !SECTION_RE.test(t)) {
        title = t.replace(/^\d+[.)]\s+/, '').trim();
        startIdx = i + 1;
        break;
      }
    }
  } else {
    // Pomiń powtórzony tytuł na samej górze strony
    const first = rows[0]?.text.trim().replace(/^\d+[.)]\s+/, '');
    if (first && first.toLowerCase() === title.toLowerCase()) startIdx = 1;
  }

  for (let i = startIdx; i < rows.length; i++) {
    const rawLine = rows[i].text;
    const trimmed = rawLine.trim();
    if (!trimmed || /^\d{1,3}$/.test(trimmed)) continue;

    // Metadane na górze piosenki (przed pierwszym akordem)
    if (!sections.length) {
      const km = /^(?:tonacja|key)\s*:\s*([A-Ha-h][#b]?\s*(?:dur|moll|m)?)/i.exec(trimmed);
      if (km) { key = km[1].trim(); continue; }
      const bm = /^(?:tempo|bpm)\s*[:=]?\s*(\d{2,3})/i.exec(trimmed);
      if (bm) { bpm = Number(bm[1]); continue; }
      const cm = /^(?:capo|kapodaster)\s*[:=]?\s*(\d+)/i.exec(trimmed);
      if (cm) { capo = Number(cm[1]); continue; }
      const mm = /^(?:metrum)\s*[:=]?\s*(\d\/\d)/i.exec(trimmed);
      if (mm) { timeSignature = mm[1]; continue; }
      const am = /^(?:wykonawca|autor|sł\.|muz\.)\s*[:.]?\s*(.+)$/i.exec(trimmed);
      if (am) { artist = am[1].trim(); continue; }
    }

    // Nagłówek sekcji (Zwrotka, Refren, Bridge, Kyrie…)
    const sm = SECTION_RE.exec(trimmed);
    if (sm) {
      const name = (sm[1] || sm[2]).replace(/\.$/, '').trim();
      const repeat = parseInt(sm[3] || sm[4] || '1', 10) || 1;
      cur = { name, repeat, chords: [], lines: [] };
      sections.push(cur);
      continue;
    }

    // Linia ChordPro już z nawiasami [G]Tekst [D]
    if (/\[[^\]\s]+\]/.test(trimmed)) {
      const sec = ensureSection();
      const chs = [];
      const norm = trimmed.replace(/\[([^\]]+)\]/g, (full, tok) => {
        const c = tryChordToken(tok);
        if (c) { chs.push(c); return `[${c}]`; }
        return full;
      });
      if (chs.length) { sec.chords.push(...chs); sec.lines.push(norm); continue; }
    }

    // Linia akordów (ewentualnie połączona z linią tekstu tuż pod nią)
    const chordParts = detectChordLine(rawLine);
    if (chordParts) {
      const sec = ensureSection();
      sec.chords.push(...chordParts.map((p) => p.chord));
      const next = rows[i + 1];
      if (next && !detectChordLine(next.text) && !SECTION_RE.test(next.text.trim()) && !/^\d{1,3}$/.test(next.text.trim())) {
        sec.lines.push(mergeChordsAboveLyrics(chordParts, next.text));
        i++;
      }
      continue;
    }

    // Zwykła linia tekstu
    if (cur) cur.lines.push(trimmed);
  }

  const cleanSections = sections
    .filter((s) => s.chords.length)
    .map((s) => ({ name: s.name, repeat: s.repeat, chords: s.chords, ...(s.lines.length ? { lines: s.lines } : {}) }));
  if (!title || !cleanSections.length) return null;
  return { title, artist, category, page, key, bpm, capo, timeSignature, sections: cleanSections };
}

/**
 * Główna funkcja: wczytuje plik PDF (ArrayBuffer / Uint8Array) i zwraca:
 * { songs, categories, outline, pagesCount, name, errors }.
 */
export async function parsePdfSongbook(buffer, { filename = '' } = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const name = String(filename || '').replace(/\.pdf$/i, '').trim() || 'Śpiewnik PDF';
  const errors = [];

  if (bytes.length < 16 || !LATIN1.decode(bytes.subarray(0, 16)).includes('%PDF')) {
    return { songs: [], categories: [], outline: [], pagesCount: 0, name, errors: ['Plik nie wygląda na poprawny dokument PDF.'] };
  }

  const objects = await indexPdfObjects(bytes);
  let catalog = null;
  for (const obj of objects.values()) {
    if (readDictValue(obj.dict, 'Type') === '/Catalog') { catalog = obj; break; }
  }
  if (!catalog) {
    return { songs: [], categories: [], outline: [], pagesCount: 0, name, errors: ['Nie udało się odczytać struktury katalogu PDF.'] };
  }

  const pages = collectPages(objects, catalog);
  const pageIndex = new Map(pages.map((objNum, idx) => [objNum, idx + 1]));
  const outline = extractOutlines(objects, catalog, pageIndex);

  const pageRows = [];
  for (const pNum of pages) {
    try { pageRows.push(await extractPageLines(objects, pNum)); }
    catch { pageRows.push([]); }
  }

  const totalTextLines = pageRows.reduce((a, r) => a + r.length, 0);
  if (!totalTextLines) {
    return {
      songs: [], categories: outline.map((o) => o.title), outline, pagesCount: pages.length, name,
      errors: ['Ten PDF nie zawiera warstwy tekstowej (prawdopodobnie jest skanem/obrazem). Użyj promptu AI poniżej, aby zamienić go na JSON.'],
    };
  }

  let { categories, pageToCategory, songBookmarks } = analyzeOutlines(outline, pages.length);
  if (!categories.length) {
    const inferred = inferCategoriesFromPages(pageRows);
    categories = inferred.categories;
    pageToCategory = inferred.pageToCategory;
  }

  const rawSongs = [];
  if (songBookmarks.length >= 2) {
    // Mamy konkretne zakładki utworów → parsuj przedziały stron
    for (let i = 0; i < songBookmarks.length; i++) {
      const bm = songBookmarks[i];
      const nextPage = songBookmarks[i + 1]?.page;
      const startP = Math.max(1, bm.page);
      const endP = nextPage && nextPage > startP ? Math.min(pages.length, nextPage - 1) : startP;
      const combined = [];
      for (let p = startP; p <= endP; p++) combined.push(...(pageRows[p - 1] || []));
      const song = parseSongBlock(combined, { titleHint: bm.title, category: bm.category || pageToCategory.get(startP) || null, page: startP });
      if (song) rawSongs.push(song);
    }
  } else {
    // Brak szczegółowych zakładek utworów: parsuj stronę po stronie (pomijając spis treści i strony działowe)
    for (let i = 0; i < pageRows.length; i++) {
      const rows = pageRows[i];
      if (!rows.length) continue;
      if (rows.some((r) => /spis\s+treści/i.test(r.text)) && !rows.some((r) => detectChordLine(r.text))) continue;
      const pageNum = i + 1;
      const song = parseSongBlock(rows, { category: pageToCategory.get(pageNum) || null, page: pageNum });
      if (song) rawSongs.push(song);
    }
  }

  const usedIds = new Set();
  const songs = [];
  for (const raw of rawSongs) {
    const r = normalizeSong(raw, { usedIds });
    errors.push(...r.errors);
    if (r.song) songs.push(r.song);
  }

  if (!songs.length) {
    errors.push('Nie rozpoznano utworów z akordami w tym PDF-ie. Jeśli PDF ma nietypowy układ lub jest skanem, użyj promptu AI poniżej.');
  }
  return { songs, categories, outline, pagesCount: pages.length, name, errors };
}
