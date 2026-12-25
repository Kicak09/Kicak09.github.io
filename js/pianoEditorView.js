// pianoEditorView.js — Edytor partii pianina: rolka (Pełny) albo pasek bloków (Prosty), podgląd w nutach,
// dwie klawiatury (prawa i lewa ręka; na telefonie jedna z przełącznikiem), chwyt sekcji z przewrotami, wzory rąk, Dokończ.

import { VALUES, valueBeats, perQuarter, barOf, copyBars, pasteBars, clearBars } from './editor.js';
import { placeP, placeChord, removeP, setDurP, shiftP, nextTP, prevTP, colAt, pOnsets, sectionLen, spanAt, chordPcs, rhChord, invertCol, inversionOf, LH_PATTERNS, RH_PATTERNS, applyPattern, fillP, stretchAt, RH_RANGE, LH_RANGE } from './pianoEditor.js';
import { pianoFingers } from './instruments.js';
import { sectionSpans, scalePcs } from './parts.js';
import { keyPrefersFlats } from '../src/lib/chordTools.js';
import { store } from './store.js';
import { previewNote, previewNotes } from './audio.js';
import { askConfirm } from './dialog.js';
import { UI } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;
const r1 = (v) => Math.round(v * 10) / 10;
const pcOf = (m) => ((m % 12) + 12) % 12;
const BLACK = new Set([1, 3, 6, 8, 10]);
const octName = (m) => `C${Math.floor(m / 12) - 1}`;
let clip = null;

function glyph(q) {
  const flags = q <= 0.25 ? 2 : q <= 0.5 ? 1 : 0, filled = q <= 1, stem = q < 4;
  return `<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><ellipse cx="8" cy="20" rx="5" ry="3.6" transform="rotate(-20 8 20)" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5"/>`
    + (stem ? '<line x1="12.6" y1="19" x2="12.6" y2="3" stroke="currentColor" stroke-width="1.4"/>' : '')
    + Array.from({ length: flags }, (_, i) => `<path d="M12.6 ${3 + i * 4.5} q5 2 5 8" fill="none" stroke="currentColor" stroke-width="1.5"/>`).join('') + '</svg>';
}
const REST_GL = '<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><path d="M9 4 l5 6 -5 6 5 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const TIE_GL = '<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><path d="M3 16 q8 -8 16 0" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const VAL_NAME = (q) => ({ 4: 'cała nuta', 3: 'półnuta z kropką', 2: 'półnuta', 1.5: 'ćwierćnuta z kropką', 1: 'ćwierćnuta', 0.75: 'ósemka z kropką', 0.5: 'ósemka', 0.25: 'szesnastka' }[q] || 'triola');
const HAND = { r: 'Prawa', l: 'Lewa' };

/**
 * h: { $view, ctx(), start, secName, chordNames(), nameOf(c, m), playing(), play(), stop(), save(p), close(role), hear }
 */
export function createPianoEditor(h) {
  const c0 = h.ctx();
  const start = h.start ? structuredClone(h.start) : { role: 'piano', variant: -1, seed: 0, name: 'Moja partia', notes: [], edited: true };
  const ends = start.notes.map((x) => x.t + x.d);
  const ed = {
    part: start, t: ends.length && Math.max(...ends) < sectionLen(c0) - EPS ? Math.max(...ends) : 0, hand: 'r',
    val: { q: 1, dot: false, triplet: false }, sel: null, hist: [], fut: [], dirty: false,
    full: h.lesson ? !!h.lesson.full : store.settings.editor.piano === 'full', view: 'roll', sheet: null, tip: -1, scope: 'sec', open: false, note: '', fy: 1, fitKey: '',
  };
  if (ed.full && !store.settings.editor.ptips && !h.lesson) ed.tip = 0;
  const c = () => h.ctx();
  const dflt = () => valueBeats(c(), ed.val);
  const narrow = () => innerWidth < 700;
  const side = () => ed.full && innerWidth >= 1100;
  // szeroki ekran: przełącznik trybu (i karta lekcji) w wierszu nagłówka – wysokość idzie w klawiatury
  const headIn = () => innerWidth >= 1000 && innerHeight >= 500;
  const TL_L = 34; // lewy margines osi czasu – klawiatury zaczynają się na tej samej linii

  function commit(p, t = ed.t) {
    h.lesson?.onEdit?.();
    ed.hist.push({ part: ed.part, t: ed.t, hand: ed.hand });
    if (ed.hist.length > 200) ed.hist.shift();
    ed.fut = []; ed.part = p; ed.t = t; ed.dirty = true; ed.note = '';
    if (h.playing()) h.play(); else render();
  }
  function undo() { const x = ed.hist.pop(); if (!x) return; ed.fut.push({ part: ed.part, t: ed.t, hand: ed.hand }); Object.assign(ed, x); render(); }
  function redo() { const x = ed.fut.pop(); if (!x) return; ed.hist.push({ part: ed.part, t: ed.t, hand: ed.hand }); Object.assign(ed, x); render(); }
  const hear = (ms) => { if (!h.playing()) (ms.length > 1 ? previewNotes(ms, store.settings.practice.volume, 'piano') : previewNote(ms[0], store.settings.practice.volume, 'piano')); };

  /* ───── wstawianie ───── */
  function place(m, hand, advance) {
    const cc = c();
    ed.hand = hand;
    const col = colAt(ed.part, ed.t, hand);
    if (col.some((x) => x.m === m)) { commit(removeP(ed.part, ed.t, hand, m)); return; }
    const d = col.length ? Math.max(...col.map((x) => x.d)) : dflt();
    const p = placeP(ed.part, cc, { t: ed.t, d, m, h: hand });
    hear([m]);
    commit(p, advance ? nextTP(p, cc, ed.t, hand, d) : ed.t);
  }
  /** Podgląd chwytu sekcji dla jednego akordu: prawa (zwarty, przy poprzednim) i lewa (bas jak we wzorze „pad”). */
  function chordPreview(cc, sp, prev) {
    let r = [], l = [];
    try { r = rhChord(cc, sp.chord, { prev, open: ed.open }); } catch { r = []; }
    try { l = [...new Set(applyPattern({ notes: [] }, { ...cc, bars: [[sp.ci]], chords: cc.chords }, 'l', 'pad', 0, 0).notes.filter((n) => n.t === 0).map((n) => n.m))]; } catch { l = []; }
    return { r, l };
  }
  /** Chwyt sekcji: akord w miejscu kursora (prawa – zwarty przy poprzednim chwycie, lewa – bas z dźwiękami akordu). */
  function sectionChord() {
    const cc = c(), sp = spanAt(cc, ed.t);
    const d = ed.full ? dflt() : Math.max(EPS * 10, sp.t + sp.d - ed.t);
    let ms;
    if (ed.hand === 'r') {
      const before = ed.part.notes.filter((n) => n.h === 'r' && n.t < ed.t - EPS);
      const lt = before.length ? before[before.length - 1].t : null;
      ms = rhChord(cc, sp.chord, { prev: lt === null ? null : before.filter((n) => near(n.t, lt)).map((n) => n.m), open: ed.open });
    } else {
      const p1 = applyPattern({ notes: [] }, { ...cc, bars: [[sp.ci]], chords: cc.chords }, 'l', 'pad', 0, 0);
      ms = [...new Set(p1.notes.filter((n) => n.t === 0).map((n) => n.m))];
    }
    if (!ms.length) return;
    const p = placeChord(ed.part, cc, { t: ed.t, d, ms, h: ed.hand });
    hear(ms);
    commit(p, nextTP(p, cc, ed.t, ed.hand, d));
  }
  function lastCol() {
    if (colAt(ed.part, ed.t, ed.hand).length) return ed.t;
    const pv = pOnsets(ed.part, ed.hand).filter((x) => x < ed.t - EPS);
    return pv.length ? pv[pv.length - 1] : null;
  }
  function applyValue() {
    const lt = lastCol();
    if (lt === null) { render(); return; }
    const d = dflt(), cc = c();
    const p = setDurP(ed.part, cc, lt, ed.hand, d);
    commit(p, near(lt, ed.t) ? ed.t : lt + d >= sectionLen(cc) - EPS ? ed.t : lt + d);
  }
  function lengthen(dir) {
    const order = [0.25, 0.5, 1, 2, 4];
    const i = Math.max(0, order.indexOf(ed.val.q));
    ed.val = { q: order[Math.max(0, Math.min(order.length - 1, i + dir))], dot: false, triplet: false };
    applyValue();
  }
  function rest() {
    const cc = c(), p = removeP(ed.part, ed.t, ed.hand);
    commit(p, nextTP(p, cc, ed.t, ed.hand, dflt()));
  }
  function tie() {
    const pv = pOnsets(ed.part, ed.hand).filter((x) => x < ed.t - EPS).pop();
    if (pv === undefined) return;
    const d = ed.t - pv + dflt();
    commit(setDurP(removeP(ed.part, ed.t, ed.hand), c(), pv, ed.hand, d), pv + d >= sectionLen(c()) - EPS ? ed.t : pv + d);
  }
  function pattern(hand, kind) {
    const cc = c(), b = barOf(cc, ed.t);
    const [b0, b1] = ed.scope === 'bar' ? (ed.sel || [b, b]) : [0, cc.bars.length - 1];
    ed.hand = hand;
    commit(applyPattern(ed.part, cc, hand, kind, b0, b1), ed.scope === 'bar' ? Math.min((b1 + 1) * cc.beats, sectionLen(cc) - EPS) >= sectionLen(cc) - EPS ? ed.t : (b1 + 1) * cc.beats : ed.t);
  }
  function fill() {
    const p = fillP(ed.part, c());
    if (p.notes.length === ed.part.notes.length) { ed.note = 'Obie ręce grają już w każdym akordzie – nie ma czego dokańczać.'; render(); return; }
    commit(p);
  }
  function repeatBar() {
    const cc = c(), notes = ed.part.notes.filter((n) => n.t < ed.t + EPS);
    if (!notes.length) return;
    const b = barOf(cc, notes[notes.length - 1].t);
    if (b + 1 >= cc.bars.length) { ed.note = 'To ostatni takt sekcji – nie ma dokąd powtórzyć.'; render(); return; }
    commit(pasteBars(ed.part, cc, copyBars(ed.part, cc, b, b), b + 1), Math.min((b + 2) * cc.beats, sectionLen(cc) - dflt()));
  }

  /* ───── oś czasu (rolka / bloki / nuty) ───── */
  function timeline(cc, minBar, L = 34) {
    const host = document.querySelector('.ed-main');
    const W = Math.max(300, (host?.clientWidth || innerWidth - (side() ? 320 : 0) - 40) - 2);
    const pad = 8, nb = cc.bars.length;
    const bw = Math.max(minBar, (W - L) / Math.min(nb, narrow() ? 2 : 4));
    const X = (t) => { const b = barOf(cc, t); return L + b * bw + pad + ((t - b * cc.beats) / cc.beats) * (bw - 2 * pad); };
    return { L, pad, bw, X, W: L + nb * bw + 2 };
  }
  function headerRow(cc, T, y0) {
    const names = h.chordNames();
    let g = '';
    for (const sp of sectionSpans(cc)) g += `<text x="${r1(T.X(sp.t) - 2)}" y="${y0}" class="ed-ch">${esc(names[sp.ci] ?? '')}</text>`;
    for (let b = 0; b < cc.bars.length; b++) g += `<rect x="${r1(T.L + b * T.bw)}" y="0" width="${r1(T.bw)}" height="100%" class="ed-hit" data-b="${b}"/>`;
    return g;
  }
  function selRect(cc, T, y1, y2) {
    if (!ed.sel) return '';
    const x = T.L + ed.sel[0] * T.bw, w = (ed.sel[1] - ed.sel[0] + 1) * T.bw;
    return `<rect x="${r1(x + 1)}" y="${y1}" width="${r1(w - 2)}" height="${y2 - y1}" class="ed-selr"/><line x1="${r1(x + 1)}" x2="${r1(x + w - 1)}" y1="${y2}" y2="${y2}" class="ed-sell"/>`;
  }
  function rollSVG(cc) {
    const T = timeline(cc, narrow() ? 170 : 200);
    const ms = ed.part.notes.map((n) => n.m);
    let lo = Math.min(LH_RANGE[0], ...ms), hi = Math.max(RH_RANGE[1], ...ms);
    lo -= pcOf(lo); hi += (12 - pcOf(hi)) % 12;
    const rh = (narrow() ? 4.5 : 6) + 2 * (ed.laneAdd || 0) / (hi - lo + 1), top = 22, H = top + (hi - lo + 1) * rh + 18;
    const Y = (m) => top + (hi - m) * rh;
    let g = headerRow(cc, T, 14);
    // tło: czarne klawisze ciemniej, C z nazwą
    for (let m = lo; m <= hi; m++) {
      if (BLACK.has(pcOf(m))) g += `<rect x="${T.L}" y="${r1(Y(m))}" width="${r1(T.W - T.L)}" height="${rh}" class="pr-blk"/>`;
      if (pcOf(m) === 0) g += `<line x1="${T.L}" x2="${r1(T.W)}" y1="${r1(Y(m) + rh)}" y2="${r1(Y(m) + rh)}" class="pr-c"/><text x="${T.L - 5}" y="${r1(Y(m) + rh)}" class="pr-oct">${octName(m)}</text>`;
    }
    g += `<line x1="${T.L}" x2="${r1(T.W)}" y1="${r1(Y(59.5) + rh / 2)}" y2="${r1(Y(59.5) + rh / 2)}" class="pr-split"/>`;
    for (let b = 0; b <= cc.bars.length; b++) {
      const x = T.L + b * T.bw;
      g += `<line x1="${r1(x)}" x2="${r1(x)}" y1="${top}" y2="${r1(Y(lo) + rh)}" class="ed-barl"/>`;
      if (b < cc.bars.length) {
        g += `<text x="${r1(x + 3)}" y="${r1(H - 4)}" class="ed-bno">${b + 1}</text>`;
        for (let q = 1; q < cc.beats; q++) if (!cc.compound || q % 3 === 0) g += `<line x1="${r1(T.X(b * cc.beats + q))}" x2="${r1(T.X(b * cc.beats + q))}" y1="${top}" y2="${r1(Y(lo) + rh)}" class="pr-beat"/>`;
      }
    }
    g += selRect(cc, T, top, r1(Y(lo) + rh));
    ed.part.notes.forEach((n, i) => {
      const x = T.X(n.t), x2 = n.t + n.d >= sectionLen(cc) - EPS ? T.L + cc.bars.length * T.bw - T.pad : T.X(n.t + n.d);
      const cur = near(n.t, ed.t) && n.h === ed.hand;
      g += `<rect x="${r1(x + 0.5)}" y="${r1(Y(n.m) + 0.5)}" width="${r1(Math.max(4, x2 - x - 1.5))}" height="${r1(rh - 1)}" rx="1.5" class="tb-n pr-n ${n.h}${cur ? ' cur' : ''}" data-i="${i}"/>`;
    });
    g += `<line x1="${r1(T.X(ed.t))}" x2="${r1(T.X(ed.t))}" y1="${top - 4}" y2="${r1(Y(lo) + rh + 4)}" class="ed-cur"/>`;
    g += `<text x="${r1(T.W - 4)}" y="${r1(Y(RH_RANGE[1]) + 9)}" class="pr-hand">prawa</text><text x="${r1(T.W - 4)}" y="${r1(Y(59) + 10)}" class="pr-hand">lewa</text>`;
    ed.geo = { kind: 'roll', T, top, rh, hi, lo };
    return `<svg class="pr-roll" viewBox="0 0 ${r1(T.W)} ${r1(H)}" width="${r1(T.W)}" height="${r1(H)}" role="img" aria-label="Rolka – dotknij, żeby ustawić kursor">${g}</svg>`;
  }
  /** Tryb Prosty: dwa pasy (prawa, lewa) z blokami – nazwy dźwięków zamiast wysokości. */
  function blocksSVG(cc) {
    const T = timeline(cc, narrow() ? 160 : 190);
    // pusta partia: niskie pasy z samymi liniami taktów – miejsce idzie w klawiatury
    const empty = !ed.part.notes.length;
    const lane = (empty ? (narrow() ? 30 : 34) : (narrow() ? 46 : 54)) + (ed.laneAdd || 0), top = 22, H = top + lane * 2 + 26;
    let g = headerRow(cc, T, 14);
    [['r', 0], ['l', 1]].forEach(([hd, k]) => {
      const y = top + k * lane;
      g += `<rect x="${T.L}" y="${y}" width="${r1(T.W - T.L)}" height="${lane - 4}" class="pb-lane${ed.hand === hd ? ' on' : ''}" data-hand="${hd}"/><text x="${T.L - 5}" y="${y + lane / 2 + 2}" class="pr-oct">${hd === 'r' ? 'P' : 'L'}</text>`;
    });
    for (let b = 0; b <= cc.bars.length; b++) { const x = T.L + b * T.bw; g += `<line x1="${r1(x)}" x2="${r1(x)}" y1="${top}" y2="${top + lane * 2 - 4}" class="ed-barl"/>`; if (b < cc.bars.length) g += `<text x="${r1(x + 3)}" y="${H - 6}" class="ed-bno">${b + 1}</text>`; }
    // siatka miar (ćwierćnuty) – pusta rolka nie wygląda jak błąd ładowania
    const qb = (T.bw - 2 * T.pad) / cc.beats;
    for (let b = 0; b < cc.bars.length; b++) for (let q = 1; q < cc.beats; q++) { const x = T.L + b * T.bw + T.pad + q * qb; g += `<line x1="${r1(x)}" x2="${r1(x)}" y1="${top + 4}" y2="${top + lane * 2 - 8}" class="pb-beat"/>`; }
    // pusta partia na wysokich pasach: podgląd tego, co da „Chwyt sekcji” w każdym akordzie (przerywane bloki)
    const ghost = empty && lane >= 56;
    if (ghost) {
      let prev = null, prevShown = false;
      for (const sp of sectionSpans(cc)) {
        const pv = chordPreview(cc, sp, prev); prev = pv.r.length ? pv.r : prev;
        const x = T.X(sp.t), x2 = sp.t + sp.d >= sectionLen(cc) - EPS ? T.L + cc.bars.length * T.bw - T.pad : T.X(sp.t + sp.d), w = Math.max(10, x2 - x - 4);
        [['r', pv.r, false], ['l', pv.l, true]].forEach(([hd, ms, oct], k) => {
          if (!ms.length) return;
          const y = top + k * lane;
          const fz = Math.round(Math.max(13, Math.min(20, lane / 7))), cw = fz * 0.6;
          let lab = [...ms].sort((a, b) => a - b).map((m) => h.nameOf(cc, m) + (oct ? Math.floor(m / 12) - 1 : '')).join(' ');
          if (lab.length * cw > w - 16) lab = (lab.split(' ')[0].length + 2) * cw < w - 16 ? `${lab.split(' ')[0]} …` : '';
          // podpis na środku pasa; w prawym pasie pod napisem „Pusto”
          const ty = r1(Math.max(y + lane / 2 + fz / 3, k === 0 ? top + 30 + fz : 0));
          // pierwsza ramka: krótki podpis „Podgląd”, żeby było jasne, czym są przerywane ramki
          const hdr = !prevShown && k === 0 && w > 9 * cw ? `<text x="${r1(x + 10)}" y="${r1(y + 8 + fz)}" class="pb-ghost-h" style="font-size:${Math.max(13, fz - 3)}px">Podgląd</text>` : '';
          if (k === 1) prevShown = true;
          g += `<g class="pb-ghost ${hd}"><rect x="${r1(x)}" y="${y + 4}" width="${r1(w)}" height="${lane - 12}" rx="4"/>${hdr}${lab ? `<text x="${r1(x + 10)}" y="${ty}" style="font-size:${fz}px">${esc(lab)}</text>` : ''}</g>`;
        });
      }
    }
    // z podglądem w ramkach tekst nie wchodzi na siatkę (nachodziłby na ramki) – wystarczy podgląd i przycisk „Chwyt sekcji”
    if (empty && !ghost) g += `<text x="${r1(T.L + 12)}" y="${r1(top + lane / 2 + 3)}" class="pb-empty">${narrow() ? 'Pusto – dotknij klawisza' : 'Pusto – dotknij klawisza albo „Chwyt sekcji”'}</text>`;
    g += selRect(cc, T, top, top + lane * 2 - 4);
    for (const hd of ['r', 'l']) {
      const y = top + (hd === 'r' ? 0 : lane);
      for (const t of pOnsets(ed.part, hd)) {
        const col = colAt(ed.part, t, hd).sort((a, b) => b.m - a.m);
        const d = Math.max(...col.map((n) => n.d));
        const x = T.X(t), x2 = t + d >= sectionLen(cc) - EPS ? T.L + cc.bars.length * T.bw - T.pad : T.X(t + d);
        const w = Math.max(10, x2 - x - 2), cur = near(t, ed.t) && hd === ed.hand;
        const names = col.map((n) => `${h.nameOf(cc, n.m)}${Math.floor(n.m / 12) - 1}`);
        const fit = Math.max(1, Math.floor((lane - 10) / 11));
        g += `<g class="tb-n pb-b ${hd}${cur ? ' cur' : ''}" data-i="${ed.part.notes.indexOf(col[0])}"><rect x="${r1(x)}" y="${y + 2}" width="${r1(w)}" height="${lane - 8}" rx="3"/>`
          + (w >= 16 ? names.slice(0, fit).map((nm, k) => `<text x="${r1(x + 4)}" y="${y + 13 + k * 11}">${esc(nm)}</text>`).join('') + (names.length > fit ? `<text x="${r1(x + 4 + 18)}" y="${y + 13 + (fit - 1) * 11}">+</text>` : '') : '') + '</g>';
      }
    }
    g += `<line x1="${r1(T.X(ed.t))}" x2="${r1(T.X(ed.t))}" y1="${top - 4}" y2="${top + lane * 2}" class="ed-cur"/>`;
    ed.geo = { kind: 'blocks', T, top, lane };
    return `<svg class="pr-roll" viewBox="0 0 ${r1(T.W)} ${H}" width="${r1(T.W)}" height="${H}" role="img" aria-label="Partia obu rąk – dotknij, żeby ustawić kursor">${g}</svg>`;
  }
  /** Podgląd w nutach: system fortepianowy, znaki przykluczowe tonacji, główki, laseczki, chorągiewki, linie dodane. */
  function staffSVG(cc) {
    const flats0 = keyPrefersFlats(cc.key), nA = [...scalePcs(cc.key)].filter((pc) => BLACK.has(pcOf(pc))).length;
    const T = timeline(cc, narrow() ? 190 : 230, 48 + nA * 6);
    const sp = 8, tTop = 34, gap = 40, bTop = tTop + 4 * sp + gap, H = bTop + 4 * sp + 40;
    const flats = keyPrefersFlats(cc.key), sc = scalePcs(cc.key);
    const LET = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
    // znaki przykluczowe: ile dźwięków skali jest czarnymi klawiszami
    const nAcc = [...sc].filter((pc) => BLACK.has(pc)).length;
    const sigL = (flats ? 'BEADGCF' : 'FCGDAEB').slice(0, nAcc);
    const spell = (m) => {
      const pc = pcOf(m), oct = Math.floor(m / 12) - 1;
      let li = NAT.indexOf(pc), acc = 0;
      if (li < 0) { if (flats) { li = NAT.indexOf(pc + 1); acc = -1; } else { li = NAT.indexOf(pc - 1); acc = 1; } }
      return { step: oct * 7 + li, letter: LET[li], acc };
    };
    const keyAcc = (letter) => (sigL.includes(letter) ? (flats ? -1 : 1) : 0);
    const yT = (step) => tTop + 4 * sp - (step - 30) * sp / 2;     // E4 = dolna linia
    const yB = (step) => bTop + 4 * sp - (step - 18) * sp / 2;     // G2 = dolna linia
    let g = headerRow(cc, T, 14);
    for (let i = 0; i < 5; i++) g += `<line x1="${T.L - 26}" x2="${r1(T.W)}" y1="${tTop + i * sp}" y2="${tTop + i * sp}" class="st-l"/><line x1="${T.L - 26}" x2="${r1(T.W)}" y1="${bTop + i * sp}" y2="${bTop + i * sp}" class="st-l"/>`;
    g += `<line x1="${T.L - 26}" x2="${T.L - 26}" y1="${tTop}" y2="${bTop + 4 * sp}" class="st-l"/><path d="M${T.L - 30} ${tTop} q-6 0 -6 ${r1((bTop + 4 * sp - tTop) / 4)} t-4 ${r1((bTop + 4 * sp - tTop) / 4)} t4 ${r1((bTop + 4 * sp - tTop) / 4)} t6 ${r1((bTop + 4 * sp - tTop) / 4)}" class="st-br"/>`;
    g += `<text x="${T.L - 23}" y="${tTop + 3 * sp + 6}" class="st-clef">𝄞</text><text x="${T.L - 23}" y="${bTop + 1 * sp + 6}" class="st-clefb">𝄢</text>`;
    // znaki przykluczowe (pozycje jak w podręczniku)
    const SIGPOS = { F: [38, 24], C: [35, 21], G: [39, 25], D: [36, 22], A: [33, 19], E: [37, 23], B: [34, 20] };
    const SIGPOSF = { B: [34, 20], E: [37, 23], A: [33, 19], D: [36, 22], G: [32, 18], C: [35, 21], F: [31, 17] };
    [...sigL].forEach((l, i) => { const [st, sb] = (flats ? SIGPOSF : SIGPOS)[l]; const x = T.L - 10 - (sigL.length - 1 - i) * 6; g += `<text x="${x}" y="${r1(yT(st) + 4)}" class="st-acc">${flats ? '♭' : '♯'}</text><text x="${x}" y="${r1(yB(sb) + 4)}" class="st-acc">${flats ? '♭' : '♯'}</text>`; });
    for (let b = 0; b <= cc.bars.length; b++) { const x = T.L + 12 + b * T.bw - (b ? 12 : 0); if (b) g += `<line x1="${r1(x)}" x2="${r1(x)}" y1="${tTop}" y2="${bTop + 4 * sp}" class="st-l"/>`; }
    const unit = cc.compound ? 0.5 : 1;
    for (const hd of ['r', 'l']) {
      const Yf = hd === 'r' ? yT : yB, mid = hd === 'r' ? 34 : 22, botL = hd === 'r' ? 30 : 18, topL = botL + 8;
      for (const t of pOnsets(ed.part, hd)) {
        const col = colAt(ed.part, t, hd);
        const q = Math.max(...col.map((n) => n.d)) * unit;
        const x = T.X(t) + 6, spl = col.map((n) => ({ ...spell(n.m), n }));
        const steps = spl.map((s) => s.step), up = (Math.min(...steps) + Math.max(...steps)) / 2 < mid;
        const filled = q < 2 - EPS, cur = near(t, ed.t) && hd === ed.hand;
        for (const s of spl) {
          const y = Yf(s.step);
          for (let L = botL - 2; L >= s.step; L -= 2) g += `<line x1="${r1(x - 7)}" x2="${r1(x + 7)}" y1="${r1(Yf(L))}" y2="${r1(Yf(L))}" class="st-l"/>`;
          for (let L = topL + 2; L <= s.step; L += 2) g += `<line x1="${r1(x - 7)}" x2="${r1(x + 7)}" y1="${r1(Yf(L))}" y2="${r1(Yf(L))}" class="st-l"/>`;
          if (s.acc !== keyAcc(s.letter)) g += `<text x="${r1(x - 14)}" y="${r1(y + 4)}" class="st-acc">${s.acc === 1 ? '♯' : s.acc === -1 ? '♭' : '♮'}</text>`;
          g += `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="4.6" ry="3.4" transform="rotate(-20 ${r1(x)} ${r1(y)})" class="st-h${filled ? ' f' : ''}${cur ? ' cur' : ''}"/>`;
          if ([3, 1.5, 0.75].some((v) => near(q, v))) g += `<circle cx="${r1(x + 8)}" cy="${r1(y - (s.step % 2 ? 0 : 3))}" r="1.4" class="st-d"/>`;
        }
        if (q < 4 - EPS) {
          const ys = spl.map((s) => Yf(s.step)), sx = up ? x + 4.2 : x - 4.2;
          const y1 = up ? Math.max(...ys) : Math.min(...ys), y2 = up ? Math.min(...ys) - 26 : Math.max(...ys) + 26;
          g += `<line x1="${r1(sx)}" x2="${r1(sx)}" y1="${r1(y1)}" y2="${r1(y2)}" class="st-s"/>`;
          const fl = q <= 0.25 + EPS ? 2 : q <= 0.5 + EPS ? 1 : 0;
          for (let k = 0; k < fl; k++) g += `<path d="M${r1(sx)} ${r1(y2 + (up ? k * 5 : -k * 5))} q6 ${up ? 3 : -3} 6 ${up ? 10 : -10}" class="st-f"/>`;
        }
      }
    }
    g += `<line x1="${r1(T.X(ed.t) + 6)}" x2="${r1(T.X(ed.t) + 6)}" y1="${tTop - 12}" y2="${bTop + 4 * sp + 12}" class="ed-cur"/>`;
    ed.geo = { kind: 'staff', T };
    return `<svg class="pr-roll pr-staff" viewBox="0 0 ${r1(T.W)} ${H}" width="${r1(T.W)}" height="${H}" role="img" aria-label="Nuty – podgląd partii">${g}</svg>`;
  }
  function hitTime(svg, ev) {
    const cc = c(), { T } = ed.geo;
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const b = Math.max(0, Math.min(cc.bars.length - 1, Math.floor((p.x - T.L) / T.bw)));
    const frac = Math.max(0, Math.min(0.999, (p.x - T.L - b * T.bw - T.pad) / (T.bw - 2 * T.pad)));
    let t = b * cc.beats + frac * cc.beats;
    const ppb = (T.bw - 2 * T.pad) / cc.beats;
    const on = pOnsets(ed.part).find((x) => Math.abs(x - t) * ppb < 10);
    if (on !== undefined) t = on;
    else { const grid = Math.min(dflt(), perQuarter(cc) * 0.5); t = b * cc.beats + Math.min(cc.beats - grid, Math.round((t - b * cc.beats) / grid) * grid); }
    let hand = null;
    if (ed.geo.kind === 'roll') hand = ed.geo.hi - Math.floor((p.y - ed.geo.top) / ed.geo.rh) >= 60 ? 'r' : 'l';
    if (ed.geo.kind === 'blocks') hand = p.y < ed.geo.top + ed.geo.lane ? 'r' : 'l';
    return { b, t: Math.max(0, t), hand };
  }

  /* ───── klawiatury ───── */
  function keyboardSVG(cc, hand, compact) {
    const [lo, hi] = hand === 'r' ? RH_RANGE : LH_RANGE;
    const whites = []; for (let m = lo; m <= hi; m++) if (!BLACK.has(pcOf(m))) whites.push(m);
    const host = document.querySelector('.ed-main');
    const W = Math.max(300, (host?.clientWidth || innerWidth - 40) - 2);
    // od tabletu klawiatury od lewej do prawej krawędzi osi czasu; tablet pionowo – lewa ręka węższa (ok. 70%)
    const off = narrow() ? 0 : TL_L;
    const kr = narrow() ? Math.min(84, W / whites.length) : (W - off) / whites.length;
    const kw = kr; // obie ręce na pełną szerokość – węższa lewa zostawiała dziurę (r18)
    // wolna wysokość idzie w klawisze: telefon i tablet pionowo – smuklejsze, poziomo – najwyżej 6 szerokości klawisza
    const ratio = narrow() ? 12 : innerHeight > innerWidth ? 9 : 6;
    // od tabletu najwyżej ok. 280 px na ekranie – reszta wysokości idzie w pasy partii
    // (duży monitor: do ok. 300 px, lewa ręka mniej spłaszczona)
    const big = !narrow() && innerHeight >= 1300;
    const portrait = !narrow() && innerHeight > innerWidth * 1.15; // wysoki tablet w pionie: więcej miejsca na klawisze
    const cap = narrow() ? 600 : (portrait ? Math.min(360, innerHeight * 0.26) : Math.max(280, Math.min(300, innerHeight * 0.21))) / (document.querySelector('main')?.currentCSSZoom || 1);
    const H = Math.max(70, Math.min(Math.min(compact ? 118 : 150, kr * (compact ? 3.4 : 4)) * ed.fy, Math.min(600, cap, kr * ratio)) * (compact && hand === 'l' ? big ? 0.85 : 0.72 : 1)), bh = H * 0.6, bw = kw * 0.6;
    const idle = compact && hand !== ed.hand; // druga ręka: tylko podstawa i dźwięki akordu, bez „polecanego”
    const sp = spanAt(cc, ed.t), cp = chordPcs(cc, sp.chord), sc = scalePcs(cc.key);
    const held = new Set(colAt(ed.part, ed.t, hand).map((n) => n.m));
    // polecany: dźwięk akordu najbliższy ostatniemu dźwiękowi tej ręki
    const before = ed.part.notes.filter((n) => n.h === hand && n.t < ed.t - EPS);
    const ref = before.length ? before[before.length - 1].m : hand === 'r' ? 67 : 43;
    let rec = null;
    if (!held.size && cp && !idle) for (let m = lo; m <= hi; m++) if (cp.pcs.has(pcOf(m)) && m !== ref && (rec === null || Math.abs(m - ref) < Math.abs(rec - ref))) rec = m;
    const xOf = (m) => whites.indexOf(m) * kw;
    let g = '';
    const dot = (m, cx, cy, r, below = 0) => {
      const pc = pcOf(m);
      const kind = cp?.root === pc ? 'root' : cp?.pcs.has(pc) ? 'tone' : sc.has(pc) && !idle ? 'scale' : null;
      if (!kind && !held.has(m)) return '';
      // kropka tonacji: na czarnym klawiszu ok. 20 px (o ile klawisz jest dość szeroki)
      const rs = below ? Math.max(r * 0.45, Math.min(10, bw * 0.4)) : r * 0.45;
      return (m === rec ? `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r + 4)}" class="pk-rec"/>` : '')
        + `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(kind === 'scale' && !held.has(m) ? rs : r)}" class="pk-dot ${kind || 'out'}${held.has(m) ? ' held' : ''}"/>`
        + (kind !== 'scale' || held.has(m) ? (below && r < 10
          // czarny klawisz jest za wąski na podpis – nazwa stoi tuż pod nim, na białych klawiszach
          ? `<text x="${r1(cx)}" y="${r1(below)}" class="pk-nm pk-nm-out">${esc(h.nameOf(cc, m))}</text>`
          : `<text x="${r1(cx)}" y="${r1(cy + r * 0.36)}" class="pk-nm"${r * 0.95 > 12 ? ` style="font-size:${r1(r * 0.95)}px"` : ''}>${esc(h.nameOf(cc, m))}</text>`) : '');
    };
    const wr = Math.min(20, kw * 0.36), wm = Math.min(10, kw * 0.12);
    // nazwa oktawy na dole klawisza, tuż nad miejscem na kropkę
    const octY = Math.max(bh + 16, H - 2 * wr - wm - 5);
    whites.forEach((m, i) => {
      g += `<g class="pk-k w${held.has(m) ? ` held ${hand}` : ''}" data-m="${m}" data-h="${hand}"><rect x="${r1(i * kw)}" y="0" width="${r1(kw)}" height="${r1(H)}" rx="2"/>`
        + dot(m, i * kw + kw / 2, H - wr - wm, wr)
        + (pcOf(m) === 0 ? `<text x="${r1(i * kw + 3)}" y="${r1(octY)}" class="pk-oct">${octName(m)}</text>` : '') + '</g>';
    });
    for (let m = lo; m <= hi; m++) {
      if (!BLACK.has(pcOf(m))) continue;
      const x = xOf(m - 1) + kw - bw / 2;
      g += `<g class="pk-k b${held.has(m) ? ` held ${hand}` : ''}" data-m="${m}" data-h="${hand}"><rect x="${r1(x)}" y="0" width="${r1(bw)}" height="${r1(bh)}" rx="2"/>${dot(m, x + bw / 2, bh - Math.min(16, kw * 0.29) - 5, Math.min(16, kw * 0.29), bh + 14)}</g>`;
    }
    const W2 = whites.length * kw;
    return `<svg class="pk-ed" viewBox="0 0 ${r1(W2)} ${r1(H)}" width="${r1(W2)}" height="${r1(H)}"${off ? ` style="margin-left:${off}px"` : ''} role="img" aria-label="Klawiatura – ${hand === 'r' ? 'prawa' : 'lewa'} ręka">${g}</svg>`;
  }

  /* ───── części ekranu ───── */
  function palette() {
    const v = ed.val;
    return `<div class="ed-pal" id="ed-pal">
      <div class="ed-grp"><span class="ed-lbl">Rytm</span>${VALUES.map((x) => `<button data-q="${x.q}" class="${!v.triplet && !v.dot && v.q === x.q ? 'on' : ''}" title="${x.name}" aria-label="${x.name}">${glyph(x.q)}</button>`).join('')}
        <button data-p="dot" class="${v.dot ? 'on' : ''}" title="Kropka – dłużej o połowę" aria-label="Kropka">•</button><button data-p="tri" class="${v.triplet ? 'on' : ''}" title="Triola" aria-label="Triola">3</button>
        <button data-p="rest" title="Pauza" aria-label="Pauza">${REST_GL}</button><button data-p="tie" title="Łuk – poprzedni dźwięk trwa dalej" aria-label="Łuk">${TIE_GL}</button></div>
      <div class="ed-grp"><span class="ed-lbl">Akord</span><button data-p="chord" class="ed-txt" title="Akord sekcji w miejscu kursora (Enter z Shift)">Chwyt sekcji</button><button data-p="invu" title="Przewrót w górę" aria-label="Przewrót w górę">↑</button><button data-p="invd" title="Przewrót w dół" aria-label="Przewrót w dół">↓</button><button data-p="open" class="ed-txt${ed.open ? ' on' : ''}" title="Układ chwytu: ścisły albo szeroki">${ed.open ? 'Szeroki' : 'Ścisły'}</button></div>
      <div class="ed-grp ed-ops"><button data-p="undo" ${ed.hist.length ? '' : 'disabled'} aria-label="Cofnij" title="Cofnij (Ctrl+Z)">↶</button><button data-p="redo" ${ed.fut.length ? '' : 'disabled'} aria-label="Ponów" title="Ponów (Ctrl+Y)">↷</button><button data-p="del" ${colAt(ed.part, ed.t, ed.hand).length ? '' : 'disabled'} aria-label="Usuń" title="Usuń (Del)">×</button><button data-p="next" class="ed-next" title="Dalej (Spacja)">Dalej →</button></div>
    </div>`;
  }
  const legOpt = (sel, k, t) => `<span class="lg-opt" data-q="${sel}"><i class="${k}"></i>${t}</span>`;
  function simpleBar() {
    const vq = ed.val.q;
    return `<div class="ed-simple" id="ed-simple">
      <span class="ed-dur"><button data-p="short" ${vq <= 0.25 ? 'disabled' : ''}>Krótko</button><span class="ed-val" title="${VAL_NAME(vq)}">${glyph(vq)}</span><button data-p="long" ${vq >= 4 ? 'disabled' : ''}>Długo</button></span>
      <button data-p="rest">Pauza</button><button data-p="undo" ${ed.hist.length ? '' : 'disabled'}>Cofnij</button>
      <button data-p="chord">Chwyt sekcji</button><button data-p="mot" class="${ed.sheet === 'asst' ? 'on' : ''}">Wzory</button><button data-p="fill" class="ed-fill">Dokończ</button>
    </div>`;
  }
  const patBtns = (hand, list) => list.map(([k, l, d]) => `<button data-pat="${hand}:${k}"><svg viewBox="0 0 60 36" aria-hidden="true"><path d="${d}"/></svg>${l}</button>`).join('');
  function assistant() {
    const cc = c(), b = barOf(cc, ed.t), sel = ed.sel || [b, b];
    return `<div class="ed-asst" id="ed-asst">
      <h3>Asystent</h3>
      <div class="ed-lbl">Gdzie</div>
      <div class="seg ed-full" id="pe-scope"><button data-v="sec" class="${ed.scope === 'sec' ? 'on' : ''}">Cała sekcja</button><button data-v="bar" class="${ed.scope === 'bar' ? 'on' : ''}">${sel[0] === sel[1] ? `Takt ${sel[0] + 1}` : `Takty ${sel[0] + 1}–${sel[1] + 1}`}</button></div>
      <div class="ed-lbl pe-l">Lewa ręka</div>
      <div class="ed-mot pe-mot l">${patBtns('l', LH_PATTERNS)}</div>
      <div class="ed-lbl pe-r">Prawa ręka</div>
      <div class="ed-mot pe-mot r">${patBtns('r', RH_PATTERNS)}</div>
      <button class="btn ed-wide" data-p="fill">Dokończ za mnie</button>
      <p class="ed-hint">Wzór zastępuje tylko tę rękę we wskazanym miejscu. Dokończ wypełnia akordy, w których ręka jeszcze nie gra.</p>
    </div>`;
  }
  function inspector() {
    const cc = c(), sp = spanAt(cc, ed.t), col = colAt(ed.part, ed.t, ed.hand).map((n) => n.m).sort((a, b) => a - b);
    const iv = col.length > 1 ? inversionOf(cc, sp.chord, col) : null;
    const ivTxt = iv ? (iv.inv === 0 ? 'postać zasadnicza' : iv.inv === null ? 'z dźwiękiem spoza akordu' : `przewrót ${iv.inv}`) : '–';
    const fing = col.length ? pianoFingers(col, ed.hand === 'r' ? 'right' : 'left').join(' · ') : '–';
    const tempo = store.settings.editor.tempo;
    return `<div class="ed-insp">
      <h3>Akord</h3>
      <div class="ed-row"><span>${esc(h.chordNames()[sp.ci] ?? '')} · ${HAND[ed.hand].toLowerCase()} ręka</span><b>${col.length ? col.map((m) => esc(h.nameOf(cc, m))).join(' ') : '–'}</b></div>
      <div class="ed-row"><span>Układ</span><b>${ivTxt}</b></div>
      <div class="ed-row"><span>Palcowanie</span><b>${fing}</b></div>
      ${stretchAt(ed.part, ed.t, ed.hand) ? '<p class="ed-hint">Ten chwyt jest szerszy niż decyma – trudno go objąć jedną ręką.</p>' : ''}
      <h3>Odsłuch</h3>
      <div class="ed-row"><span>Tempo</span><div class="seg" id="ed-tempo">${[0.5, 0.75, 1].map((v) => `<button data-v="${v}" class="${tempo === v ? 'on' : ''}">${v * 100}%</button>`).join('')}</div></div>
      <div class="ed-row"><span>Słychać</span><div class="seg" id="pe-hear">${[['both', 'Obie'], ['r', 'Prawa'], ['l', 'Lewa']].map(([v, l]) => `<button data-v="${v}" class="${(h.hear.pkHands || 'both') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <label class="ed-row"><span>Podkład zespołu</span><input type="checkbox" id="ed-hb" ${h.hear.backing ? 'checked' : ''}></label>
    </div>`;
  }
  function selBar() {
    const cc = c(), b = barOf(cc, ed.t), sel = ed.sel || [b, b];
    return `<div class="ed-bars" id="ed-bars"><span class="ed-lbl">${sel[0] === sel[1] ? `Takt ${sel[0] + 1}` : `Takty ${sel[0] + 1}–${sel[1] + 1}`}</span>
      <button data-p="copy">Kopiuj</button><button data-p="paste" ${clip && clip.beats === cc.beats ? '' : 'disabled'}>Wklej</button><button data-p="dup">Powiel</button><button data-p="clear">Wyczyść</button>
      <span class="sp"></span><span class="ed-kbd">Shift + dotknięcie taktu – zaznacz kilka</span></div>`;
  }
  function helpSheet() {
    const keys = [['← →', 'poprzedni / następny dźwięk'], ['Ctrl + ← →', 'poprzedni / następny takt'], ['Tab', 'zmiana ręki'], ['↑ ↓', 'dźwięk / chwyt o pół tonu'], ['Shift + ↑ ↓', 'o oktawę'],
      ['A', 'chwyt sekcji'], ['[ ]', 'przewrót w dół / w górę'], ['+ −', 'dłuższa / krótsza wartość'], ['.', 'kropka'], ['T', 'triola'], ['R', 'pauza'], ['L', 'łuk'],
      ['Spacja', 'dalej'], ['Enter', 'odtwórz / stop'], ['Del', 'usuń'], ['Ctrl + C / V / D', 'kopiuj / wklej / powiel takty'], ['Ctrl + Z / Y', 'cofnij / ponów']];
    return `<div class="ed-sheet ed-help" role="dialog" aria-label="Ściąga">
      <header><h3>Ściąga</h3><button class="btn ghost" data-p="close" aria-label="Zamknij">${UI.close}</button></header>
      <div class="ed-hcols">
        <section><h4>Jak wstawiać</h4><ul>
          <li><b>Dotknij klawisza</b> – dźwięk wchodzi w miejscu kursora, kursor idzie dalej. Górna klawiatura to prawa ręka, dolna – lewa.</li>
          <li><b>Przytrzymaj klawisz</b> – kursor zostaje, następny klawisz zagra razem z nim.</li>
          <li><b>Chwyt sekcji</b> – cały akord naraz, w przewrocie najbliższym poprzedniemu chwytowi. Strzałki ↑ ↓ zmieniają przewrót.</li>
          <li><b>Wzory</b> – gotowy akompaniament dla jednej ręki: pad, oktawy, pryma–kwinta, arpeggio, pompa; prawa: akordy, arpeggio, ostinato, melodia.</li>
          <li>Kropki: <i class="k root"></i>podstawa akordu, <i class="k tone"></i>dźwięk akordu, <i class="k scale"></i>dźwięk tonacji, <i class="k rec"></i>polecany.</li></ul></section>
        <section><h4>Rolka i nuty</h4><ul>
          <li><b>Rolka</b> – każdy pasek to dźwięk: wyżej – wyższy, dłuższy – dłużej trwa. <i class="k hr"></i>prawa ręka, <i class="k hl"></i>lewa ręka.</li>
          <li><b>Nuty</b> – ta sama partia w zapisie na dwóch pięcioliniach: górna (klucz wiolinowy) – prawa ręka, dolna (basowy) – lewa.</li>
          <li><b>Przewrót</b> – ten sam akord z innym dźwiękiem na dole. Przewroty pozwalają przejść do następnego akordu bez skakania po klawiaturze.</li>
          <li><b>Układ szeroki</b> – jeden dźwięk chwytu oktawę niżej: brzmi pełniej i spokojniej niż ścisły.</li></ul>
          <h4>Rytm</h4><ul class="ed-hl">${VALUES.map((x) => `<li>${glyph(x.q)}<span>${x.name}</span></li>`).join('')}<li><b class="g">•</b><span>kropka – dłużej o połowę</span></li><li><b class="g">3</b><span>triola – trzy w miejsce dwóch</span></li></ul></section>
        <section><h4>Klawiatura komputera <small>(tryb Pełny)</small></h4><ul class="ed-keys">${keys.map(([k, d]) => `<li><kbd>${esc(k)}</kbd><span>${d}</span></li>`).join('')}</ul></section>
      </div></div>`;
  }
  const TIPS = [
    'Rolka pokazuje obie ręce: niebieskie paski to prawa, złote – lewa. Dotknij rolki, żeby ustawić kursor.',
    'Chwyt sekcji wstawia cały akord naraz. Strzałki ↑ ↓ zmieniają przewrót, Ścisły / Szeroki – układ.',
    'Asystent ma gotowe wzory dla każdej ręki. Co znaczą znaki i skróty – przycisk ?.',
  ];

  function render() {
    const cc = c(), sideOn = side(), two = !narrow() || innerHeight >= 760; // wysoki telefon: obie ręce naraz, bez pustego miejsca
    const hd = headIn();
    const top = `<div class="seg" id="ed-mode" title="Pełny – rytm, rolka, nuty, skróty"><button data-v="simple" class="${ed.full ? '' : 'on'}">Prosty</button><button data-v="full" class="${ed.full ? 'on' : ''}">Pełny</button></div>
        ${ed.full ? `<div class="ed-tabs2 pe-view" id="pe-view"><button data-v="roll" class="${ed.view === 'roll' ? 'on' : ''}">Rolka</button><button data-v="staff" class="${ed.view === 'staff' ? 'on' : ''}">Nuty</button></div>` : ''}
        ${hd ? '' : '<span class="sp"></span>'}
        ${ed.full && !sideOn ? `<button class="btn${ed.sheet === 'asst' ? ' on' : ''}" data-p="asst">Asystent</button>` : ''}
        <button class="btn ed-q${ed.sheet === 'help' ? ' on' : ''}" data-p="help" aria-label="Ściąga: znaki i skróty" title="Ściąga: znaki i skróty">?</button>`;
    h.$view.innerHTML = `
    <section class="parts ed pe${ed.full ? ' full' : ' simple'}${sideOn ? ' side' : ''}${hd ? ' ed-hd' : ''}${h.lesson?.cls?.() || ''}">
      <header class="pt-head">
        <button class="btn ghost" id="ed-back" aria-label="${h.lesson ? 'Wróć do listy lekcji' : 'Wróć do Pracowni'}" title="${h.lesson ? 'Wróć do listy lekcji' : 'Wróć do Pracowni'}">${UI.back}</button>
        ${hd && h.lesson ? h.lesson.bar() : `<div class="pt-title"><small>Edytor pianina</small><strong>${esc(h.secName)}</strong></div>`}
        ${hd ? `<div class="ed-top in-head">${top}</div>` : ''}
        <button class="btn" id="ed-play" aria-label="${h.playing() ? 'Stop' : 'Posłuchaj'}">${h.playing() ? UI.stop : UI.play}</button>
        ${h.lesson ? '' : '<button class="btn primary" id="ed-save">Zapisz</button>'}
      </header>
      ${hd ? '' : `<div class="ed-top">${top}</div>`}
      ${h.lesson && !hd ? h.lesson.bar() : ''}
      ${ed.tip >= 0 ? `<div class="ed-tip"><b>${ed.tip + 1}/3</b><span>${TIPS[ed.tip]}</span><button class="btn small" data-p="tipn">${ed.tip < 2 ? 'Dalej' : 'Gotowe'}</button><button class="btn small ghost" data-p="tipx">Zamknij</button></div>` : ''}
      <div class="ed-wrap">
        <div class="ed-main">
          ${ed.full ? palette() : ''}
          <div class="ed-tabbox pe-tl" id="cr-tab">${!ed.full ? blocksSVG(cc) : ed.view === 'staff' ? staffSVG(cc) : rollSVG(cc)}</div>
          ${ed.note ? `<p class="ed-note">${esc(ed.note)}</p>` : ''}
          ${ed.full ? selBar() : ''}
          ${two ? `<div class="pk-hd${ed.hand === 'r' ? ' on' : ''}"><i class="r"></i>Prawa ręka<small>${esc(h.chordNames()[spanAt(cc, ed.t).ci] ?? '')}</small></div>
            <div class="pk-box${ed.hand !== 'r' ? ' idle' : ''}" id="pk-r">${keyboardSVG(cc, 'r', true)}</div>
            <div class="pk-hd${ed.hand === 'l' ? ' on' : ''}"><i class="l"></i>Lewa ręka</div>
            <div class="pk-box${ed.hand !== 'l' ? ' idle' : ''}" id="pk-l">${keyboardSVG(cc, 'l', true)}</div>`
    : `<div class="pk-hd one"><div class="seg" id="pe-hand"><button data-v="r" class="${ed.hand === 'r' ? 'on' : ''}">Prawa</button><button data-v="l" class="${ed.hand === 'l' ? 'on' : ''}">Lewa</button></div><small>${esc(h.chordNames()[spanAt(cc, ed.t).ci] ?? '')}</small></div>
            <div class="pk-box" id="pk-${ed.hand}">${keyboardSVG(cc, ed.hand, false)}</div>`}
          <div class="ed-leg"><div class="cr-legend"><span><i class="root"></i>podstawa</span><span><i class="tone"></i>akord</span>${legOpt('.pk-ed .pk-dot.scale', 'scale', 'tonacja')}${h.lesson ? '' : legOpt('.pk-ed .pk-rec', 'rec', 'polecany')}</div></div>
          ${ed.full ? '' : simpleBar()}
        </div>
        ${sideOn ? `<aside class="ed-side">${assistant()}${inspector()}</aside>` : ''}
      </div>
      ${ed.sheet === 'asst' && !sideOn ? `<div class="ed-sheet">${assistant()}${ed.full ? inspector() : ''}<button class="btn ghost ed-wide" data-p="close">Zamknij</button></div>` : ''}
      ${ed.sheet === 'help' ? helpSheet() : ''}
    </section>`;
    bind();
    const main = document.querySelector('.ed-main'), svg = document.querySelector('#cr-tab svg');
    if (main && svg && !ed.measured) { ed.measured = true; if (Math.abs(main.clientWidth - svg.width.baseVal.value) > 40 && svg.width.baseVal.value < main.clientWidth) { render(); return; } }
    const tb = document.getElementById('cr-tab'), cl = tb?.querySelector('.ed-cur');
    if (tb && cl && tb.scrollWidth > tb.clientWidth) { const x = cl.x1.baseVal.value; if (x < tb.scrollLeft + 30 || x > tb.scrollLeft + tb.clientWidth - 60) tb.scrollLeft = Math.max(0, x - tb.clientWidth / 3); }
    h.lesson?.after?.();
    document.querySelectorAll('.lg-opt').forEach((el) => { el.hidden = !document.querySelector(el.dataset.q); });
    if (fit() && (ed.fitDepth || 0) < 5) { ed.fitDepth = (ed.fitDepth || 0) + 1; render(); ed.fitDepth = 0; return; }
    dock();
  }
  /** Pasek przycisków przy dolnej krawędzi, gdy gryf/klawiatury nie mogą już urosnąć (tablet, monitor). */
  function dock() {
    const bar = document.getElementById('ed-simple'), sec = document.querySelector('.parts.ed');
    if (!bar || !sec || innerWidth < 700) return;
    bar.style.marginTop = '';
    const spare = (innerHeight - (sec.getBoundingClientRect().bottom + scrollY) - 8) / (sec.currentCSSZoom || 1);
    if (spare > 4) bar.style.marginTop = `${Math.round(spare)}px`;
  }
  /** Klawiatury wyższe, gdy pod nimi zostaje wolne miejsce (raz na rozmiar okna). */
  function fit() {
    const sec = document.querySelector('.parts.ed'), kb = document.querySelector('.pk-ed');
    if (!sec || !kb) return false;
    const rest = Math.round((sec.getBoundingClientRect().height - [...document.querySelectorAll('.pk-ed, .pr-roll')].reduce((a, e) => a + e.getBoundingClientRect().height, 0)) / 24);
    const key = `${innerWidth}x${innerHeight}${ed.full}${ed.view}${ed.tip >= 0}${!ed.part.notes.length}:${rest}`;
    if (ed.fitKey === key) {
      // Drugi krok: klawiatury osiągnęły swój limit, a pod nimi nadal pusto – oddaj resztę pasom partii.
      if (ed.laneKey === key || ed.full && ed.view === 'staff') return false;
      ed.laneKey = key;
      const bar = document.getElementById('ed-simple');
      const fixed = bar && getComputedStyle(bar).position === 'fixed';
      const limit = fixed ? bar.getBoundingClientRect().top : innerHeight;
      const bottom = Math.max(...[...sec.children].filter((e) => e !== bar && getComputedStyle(e).position !== 'fixed').map((e) => e.getBoundingClientRect().bottom));
      const left = (limit - bottom - 12) / (sec.currentCSSZoom || 1);
      const was = ed.laneAdd || 0, want = Math.max(0, Math.min(narrow() ? 50 : innerHeight > innerWidth * 1.15 ? 220 : 120, was + Math.floor(left / 2)));
      if (Math.abs(want - was) < 8) return false;
      ed.laneAdd = want;
      return true;
    }
    ed.fitKey = key;
    const boards = document.querySelectorAll(".pk-ed").length > 1 ? 1.72 : 1, h0 = kb.height.baseVal.value;
    const spare = (innerHeight - (sec.getBoundingClientRect().bottom + scrollY) - 8) / (sec.currentCSSZoom || 1);
    const fy = Math.max(0.7, Math.min(5, ed.fy * (h0 + spare / boards) / h0));
    const ch = Math.abs(fy - ed.fy) > 0.04;
    ed.fy = fy;
    if (!ch) return fit(); // klawiatury bez zmian – od razu drugi krok (pasy partii)
    ed.laneAdd = 0;
    return ch;
  }

  function bind() {
    const $ = (id) => document.getElementById(id);
    const seg = (id, fn) => { const el = $(id); if (el) el.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && !b.disabled) fn(b.dataset.v); }; };
    $('ed-back').onclick = async () => { if (ed.dirty && !h.lesson && !(await askConfirm('Wyjść bez zapisu?', { okLabel: 'Wyjdź', danger: true }))) return; h.close(null); };
    if ($('ed-save')) $('ed-save').onclick = async () => {
      if (!ed.dirty) { h.close('piano'); return; }
      if (!ed.part.notes.length && h.start && !(await askConfirm('Partia jest pusta. Usunąć partię pianina w tej sekcji?', { okLabel: 'Usuń', danger: true }))) return;
      h.save(ed.part.notes.length ? { ...ed.part, role: 'piano', edited: true } : null);
      h.close('piano');
    };
    $('ed-play').onclick = () => (h.playing() ? h.stop() : h.play());
    seg('ed-mode', (v) => { ed.full = v === 'full'; if (!h.lesson) store.setSetting('editor.piano', v); if (ed.full && !store.settings.editor.ptips) ed.tip = 0; ed.sheet = null; ed.measured = false; render(); });
    seg('pe-view', (v) => { ed.view = v; ed.measured = false; render(); });
    seg('pe-hand', (v) => { ed.hand = v; render(); });
    seg('pe-scope', (v) => { ed.scope = v; render(); });
    seg('pe-hear', (v) => { h.hear.pkHands = v; if (h.playing()) h.play(); else render(); });
    seg('ed-tempo', (v) => { store.setSetting('editor.tempo', Number(v)); if (h.playing()) h.play(); else render(); });
    const bk = $('ed-hb'); if (bk) bk.onchange = (e) => { h.hear.backing = e.target.checked; if (h.playing()) h.play(); };
    h.$view.querySelector('.ed').onclick = (e) => {
      const b = e.target.closest('[data-p], [data-q], [data-pat]');
      if (!b || b.disabled) return;
      if (b.dataset.q) { ed.val = { q: Number(b.dataset.q), dot: false, triplet: false }; applyValue(); return; }
      if (b.dataset.pat) { const [hd, k] = b.dataset.pat.split(':'); pattern(hd, k); return; }
      h.lesson?.onAction?.(b.dataset.p);
      act(b.dataset.p);
    };
    const tl = $('cr-tab');
    tl.onclick = (e) => {
      const svg = tl.querySelector('svg'); if (!svg) return;
      const ni = e.target.closest('[data-i]');
      let { b, t, hand } = hitTime(svg, e);
      if (ni) { const n = ed.part.notes[Number(ni.dataset.i)]; if (n) { t = n.t; hand = n.h; hear(colAt(ed.part, n.t, n.h).map((x) => x.m)); } }
      if (e.shiftKey) { const a = barOf(c(), ed.t); ed.sel = [Math.min(a, b, ed.sel?.[0] ?? a), Math.max(a, b)]; } else ed.sel = null;
      ed.t = t; if (hand) ed.hand = hand;
      render();
    };
    for (const box of h.$view.querySelectorAll('.pk-box')) {
      let hold = null, held = false;
      box.onpointerdown = (e) => {
        const k = e.target.closest('.pk-k'); if (!k) return;
        held = false;
        hold = setTimeout(() => { held = true; hold = null; place(Number(k.dataset.m), k.dataset.h, false); }, 450);
      };
      const cancel = () => { if (hold) { clearTimeout(hold); hold = null; } };
      box.onpointerleave = cancel; box.onpointercancel = cancel;
      box.onpointerup = (e) => {
        const k = e.target.closest('.pk-k');
        if (held) { held = false; return; }
        cancel();
        if (k) place(Number(k.dataset.m), k.dataset.h, !e.shiftKey);
      };
      box.oncontextmenu = (e) => e.preventDefault();
    }
  }

  function act(a) {
    const cc = c(), b = barOf(cc, ed.t), sel = ed.sel || [b, b];
    switch (a) {
      case 'undo': undo(); return;
      case 'redo': redo(); return;
      case 'next': ed.t = nextTP(ed.part, cc, ed.t, ed.hand, dflt()); render(); return;
      case 'del': commit(removeP(ed.part, ed.t, ed.hand)); return;
      case 'rest': rest(); return;
      case 'tie': tie(); return;
      case 'dot': ed.val = { ...ed.val, dot: !ed.val.dot, triplet: false }; applyValue(); return;
      case 'tri': ed.val = { ...ed.val, triplet: !ed.val.triplet, dot: false }; applyValue(); return;
      case 'short': lengthen(-1); return;
      case 'long': lengthen(1); return;
      case 'chord': sectionChord(); return;
      case 'invu': case 'invd': {
        const lt = lastCol(); if (lt === null) return;
        const p = invertCol(ed.part, lt, ed.hand, a === 'invu' ? 1 : -1);
        hear(colAt(p, lt, ed.hand).map((n) => n.m)); commit(p); return;
      }
      case 'open': ed.open = !ed.open; render(); return;
      case 'rep': repeatBar(); return;
      case 'fill': fill(); return;
      case 'mot': case 'asst': ed.sheet = ed.sheet === 'asst' ? null : 'asst'; render(); return;
      case 'help': ed.sheet = ed.sheet === 'help' ? null : 'help'; render(); return;
      case 'close': ed.sheet = null; render(); return;
      case 'tipn': if (ed.tip < 2) { ed.tip++; render(); return; }
      // falls through
      case 'tipx': ed.tip = -1; store.setSetting('editor.ptips', true); render(); return;
      case 'copy': clip = copyBars(ed.part, cc, sel[0], sel[1]); ed.note = `Skopiowano: ${sel[0] === sel[1] ? `takt ${sel[0] + 1}` : `takty ${sel[0] + 1}–${sel[1] + 1}`}. Ustaw kursor i wybierz Wklej.`; render(); return;
      case 'paste': if (clip) commit(pasteBars(ed.part, cc, clip, ed.sel ? ed.sel[0] : b)); return;
      case 'dup': {
        const len = sel[1] - sel[0] + 1;
        if (sel[1] + 1 >= cc.bars.length) { ed.note = 'Za zaznaczeniem nie ma już taktów.'; render(); return; }
        ed.sel = [sel[1] + 1, Math.min(cc.bars.length - 1, sel[1] + len)];
        commit(pasteBars(ed.part, cc, copyBars(ed.part, cc, sel[0], sel[1]), sel[1] + 1), (sel[1] + 1) * cc.beats); return;
      }
      case 'clear': commit(clearBars(ed.part, cc, sel[0], sel[1]), sel[0] * cc.beats); return;
      default:
    }
  }

  function key(e) {
    if (e.target.closest('input, select, textarea')) return;
    const cc = c(), k = e.key, ctrl = e.ctrlKey || e.metaKey, stopE = () => e.preventDefault();
    if (k === 'Escape') { if (ed.sheet) { ed.sheet = null; render(); } else if (ed.sel) { ed.sel = null; render(); } return; }
    if (ctrl && (k === 'z' || k === 'Z')) { stopE(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && (k === 'y' || k === 'Y')) { stopE(); redo(); return; }
    if (ctrl && k === 'c') { stopE(); act('copy'); return; }
    if (ctrl && k === 'v') { stopE(); act('paste'); return; }
    if (ctrl && k === 'd') { stopE(); act('dup'); return; }
    if (ctrl) {
      if (k === 'ArrowRight' || k === 'ArrowLeft') { stopE(); const bb = barOf(cc, ed.t) + (k === 'ArrowRight' ? 1 : (near(ed.t, barOf(cc, ed.t) * cc.beats) ? -1 : 0)); ed.t = Math.max(0, Math.min(cc.bars.length - 1, bb)) * cc.beats; render(); }
      return;
    }
    if (k === 'Tab') { stopE(); ed.hand = ed.hand === 'r' ? 'l' : 'r'; render(); return; }
    if (k === 'Enter') { stopE(); h.playing() ? h.stop() : h.play(); return; }
    if (k === ' ') { stopE(); act('next'); return; }
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      stopE();
      const was = barOf(cc, ed.t);
      ed.t = k === 'ArrowRight' ? nextTP(ed.part, cc, ed.t, ed.hand, dflt()) : prevTP(ed.part, ed.t, ed.hand, dflt());
      if (e.shiftKey) { const nb = barOf(cc, ed.t), s0 = ed.sel || [was, was]; ed.sel = [Math.min(s0[0], nb), Math.max(s0[1], nb)]; }
      render(); return;
    }
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      stopE();
      const lt = lastCol(); if (lt === null) return;
      const p = shiftP(ed.part, lt, ed.hand, (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
      hear(colAt(p, lt, ed.hand).map((n) => n.m)); commit(p); return;
    }
    if (k === 'Delete' || k === 'Backspace') { stopE(); act('del'); return; }
    const lk = k.toLowerCase();
    const map = { r: 'rest', l: 'tie', t: 'tri', '.': 'dot', a: 'chord', '[': 'invd', ']': 'invu' };
    if (map[lk]) { stopE(); act(map[lk]); return; }
    if (k === '+' || k === '=') { stopE(); lengthen(1); return; }
    if (k === '-') { stopE(); lengthen(-1); }
  }

  return { render, key, load: (p) => { ed.t = 0; commit(structuredClone(p), 0); }, part: () => ({ ...ed.part, role: 'piano', edited: true }), get dirty() { return ed.dirty; } };
}
