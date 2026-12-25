// editorView.js — Edytor partii gitary: tabulatura z kursorem i rytmem, gryf z dźwiękami akordu, asystent.
// Dwa tryby: Prosty (dotknij kropki – dźwięk wchodzi i kursor idzie dalej; Krótko/Długo, Motywy, Dokończ)
// i Pełny (rytm, kropka, triola, łuk, techniki, takty, skróty klawiszowe). Zmiana trybu nigdy nie zmienia partii.

import { VALUES, TECH, perQuarter, valueBeats, sectionBeats, barOf, notesAt, onsets, placeNote, removeAt, setDuration, toggleTech, nextT, prevT, copyBars, pasteBars, clearBars } from './editor.js';
import { measures } from './engrave.js';
import { MOTIFS, HARM_OPTS, DENSITY, crSlots, harmSlots, fretRange, candidates, recommend, passOk, applyMotif, fillRest, toPart } from './creator.js';
import { sectionSpans, GUITARS, g1Line } from './parts.js';
import { store } from './store.js';
import { previewNote } from './audio.js';
import { askConfirm } from './dialog.js';
import { UI } from './icons.js';
import { guitarChordNear } from './chords.js';
import { chordTones, transposeChord } from '../src/lib/chordTools.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;
const r1 = (v) => Math.round(v * 10) / 10;
let clip = null;   // schowek taktów – wspólny dla sekcji i gitar w tej sesji

/** Glif wartości rytmicznej (palety i ściąga). */
function glyph(q) {
  const flags = q <= 0.25 ? 2 : q <= 0.5 ? 1 : 0, filled = q <= 1, stem = q < 4;
  return `<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><ellipse cx="8" cy="20" rx="5" ry="3.6" transform="rotate(-20 8 20)" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5"/>`
    + (stem ? '<line x1="12.6" y1="19" x2="12.6" y2="3" stroke="currentColor" stroke-width="1.4"/>' : '')
    + Array.from({ length: flags }, (_, i) => `<path d="M12.6 ${3 + i * 4.5} q5 2 5 8" fill="none" stroke="currentColor" stroke-width="1.5"/>`).join('') + '</svg>';
}
const REST_GL = '<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><path d="M9 4 l5 6 -5 6 5 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const TIE_GL = '<svg class="ed-gl" viewBox="0 0 22 26" aria-hidden="true"><path d="M3 16 q8 -8 16 0" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const TECH_DESC = {
  h: 'Uderz pierwszy dźwięk, drugi wybij palcem lewej ręki bez uderzania struny.',
  p: 'Uderz pierwszy dźwięk, drugi wydobądź, zrywając palec ze struny.',
  s: 'Przesuń palec po strunie do następnego dźwięku, nie odrywając go.',
  b: 'Podciągnij strunę, aż dźwięk podniesie się o cały ton.',
  v: 'Kołysz palcem na długim dźwięku – dźwięk lekko faluje.',
  pm: 'Oprzyj brzeg dłoni o struny przy mostku – dźwięk krótki i przytłumiony.',
  x: 'Struna przytłumiona lewą ręką – słychać tylko uderzenie.',
  lr: 'Nie tłum dźwięków – niech brzmią razem do końca linii.',
  gh: 'Zagraj bardzo cicho, ledwie słyszalnie.',
};
const VAL_NAME = (q) => ({ 4: 'cała nuta', 3: 'półnuta z kropką', 2: 'półnuta', 1.5: 'ćwierćnuta z kropką', 1: 'ćwierćnuta', 0.75: 'ósemka z kropką', 0.5: 'ósemka', 0.25: 'szesnastka' }[q] || 'triola');

/**
 * h: { $view, ctx(), start (partia albo null), g, secName, chordNames(), nameOf(c, m), otherPart(), playing(), play(), stop(), save(p), close(role), hear }
 */
export function createEditor(h) {
  const c0 = h.ctx();
  const n = c0.open.length;
  const start = h.start ? structuredClone(h.start) : { role: 'riff', variant: -1, seed: 0, name: 'Moja linia', notes: [], edited: true };
  const ends = start.notes.map((x) => x.t + x.d);
  const ed = {
    part: start, t: ends.length && Math.max(...ends) < sectionBeats(c0) - EPS ? Math.max(...ends) : 0, s: Math.max(0, n - 2),
    val: { q: 0.5, dot: false, triplet: false }, sel: null, hist: [], fut: [], dirty: false,
    full: h.lesson ? !!h.lesson.full : store.settings.editor.guitar === 'full', sheet: null, tip: -1, wide: false, density: 'mid', steps: 2,
    asst: start.role === 'harm' || h.mode === 'harm' ? 'harm' : 'line', src: h.otherPart() && h.otherPart().role !== 'harm' ? 'lead' : 'g1', note: '', buf: null, mw: 0, fy: 1, fitKey: '',
  };
  if (ed.full && !store.settings.editor.tips && !h.lesson) ed.tip = 0;

  const c = () => h.ctx();
  const dflt = () => valueBeats(c(), ed.val);
  const narrow = () => innerWidth < 700;
  const side = () => ed.full && innerWidth >= 1100;
  // telefon poziomo: jeden system tabu (przewijany w bok) i gryf na jednym ekranie
  const short = () => innerHeight < 500 && innerWidth > innerHeight;
  // szeroki ekran: przełącznik trybu (i karta lekcji) w wierszu nagłówka – wysokość idzie w gryf
  const headIn = () => innerWidth >= 1000 && !short();
  // tablet poziomo i komputer: tabulatura skalowana (większe takty i cyfry), gryf oddaje jej część wysokości
  const tabBig = () => innerWidth >= 1000 && !short();

  function commit(p, t = ed.t, keepNote = false) {
    h.lesson?.onEdit?.();
    ed.hist.push({ part: ed.part, t: ed.t, s: ed.s });
    if (ed.hist.length > 200) ed.hist.shift();
    ed.fut = []; ed.part = p; ed.t = t; ed.dirty = true;
    if (!keepNote) ed.note = '';
    if (h.playing()) h.play(); else render();
  }
  function undo() { const x = ed.hist.pop(); if (!x) return; ed.fut.push({ part: ed.part, t: ed.t, s: ed.s }); Object.assign(ed, x); render(); }
  function redo() { const x = ed.fut.pop(); if (!x) return; ed.hist.push({ part: ed.part, t: ed.t, s: ed.s }); Object.assign(ed, x); render(); }

  /* ───── zakres gryfu, dźwięki w kursorze ───── */
  const range = () => (ed.part.notes || []).reduce((r, x) => [Math.min(r[0], x.f), Math.max(r[1], x.f)], fretRange(c(), ed.wide));
  function slotAt(cc, t) {
    const sp = sectionSpans(cc).find((x) => t >= x.t - EPS && t < x.t + x.d - EPS) || sectionSpans(cc).at(-1);
    return { t, d: dflt(), bar: sp.bar, ci: sp.ci, chord: sp.chord, head: near(t, sp.t) };
  }
  function prevNoteAt(t) {
    const before = ed.part.notes.filter((x) => x.t < t - EPS);
    if (!before.length) return null;
    const lt = before.at(-1).t;
    return before.filter((x) => near(x.t, lt)).sort((a, b) => b.m - a.m)[0];
  }
  /** Kolumna do Krótko/Długo: dźwięki w kursorze albo ostatnie przed nim. */
  function lastCol() {
    const at = notesAt(ed.part, ed.t);
    if (at.length) return ed.t;
    const pv = onsets(ed.part).filter((x) => x < ed.t - EPS);
    return pv.length ? pv.at(-1) : null;
  }

  function place(v, advance) {
    const cc = c();
    const col = notesAt(ed.part, ed.t);
    if (col.some((x) => x.s === v.s && x.f === v.f)) {          // ten sam dźwięk drugi raz – zdejmij
      if (col.find((x) => x.s === v.s).tech?.length && !ed.full) { ed.note = techNote(col.find((x) => x.s === v.s)); render(); return; }
      commit(removeAt(ed.part, ed.t, v.s)); return;
    }
    const d = col.length ? Math.max(...col.map((x) => x.d)) : dflt();
    const p = placeNote(ed.part, cc, { t: ed.t, s: v.s, f: v.f, m: v.m, d });
    if (!h.playing()) previewNote(v.m, store.settings.practice.volume, 'guitar');
    ed.s = v.s;
    commit(p, advance ? nextT(p, cc, ed.t, d) : ed.t);
  }
  function rest() {
    const col = notesAt(ed.part, ed.t);
    const go = () => commit(col.length ? removeAt(ed.part, ed.t) : ed.part, nextT(removeAt(ed.part, ed.t), c(), ed.t, dflt()));
    if (!ed.full && col.some((x) => x.tech?.length)) {
      askConfirm('Ten dźwięk ma znak z trybu Pełnego. Usunąć go?', { okLabel: 'Usuń', danger: true }).then((ok) => ok && go());
      return;
    }
    go();
  }
  /** Łuk: poprzednia kolumna trwa dalej przez kursor (o wybraną wartość). */
  function tie() {
    const pv = onsets(ed.part).filter((x) => x < ed.t - EPS).at(-1);
    if (pv === undefined) return;
    const d = ed.t - pv + dflt();
    const p = setDuration(removeAt(ed.part, ed.t), c(), pv, d);
    commit(p, Math.min(sectionBeats(c()) - EPS, pv + d) >= sectionBeats(c()) - EPS ? ed.t : pv + d);
  }
  /** Krótko / Długo: wartość dla kolejnych dźwięków i dla ostatniej kolumny (kursor stoi za nią). */
  function lengthen(dir) {
    const order = [0.25, 0.5, 1, 2, 4];
    const i = Math.max(0, order.indexOf(ed.val.q));
    ed.val = { q: order[Math.max(0, Math.min(order.length - 1, i + dir))], dot: false, triplet: false };
    applyValue();
  }
  function applyValue() {
    const lt = lastCol();
    if (lt === null) { render(); return; }
    const d = dflt();
    const p = setDuration(ed.part, c(), lt, d);
    const atCur = near(lt, ed.t);
    commit(p, atCur ? ed.t : Math.min(lt + d, sectionBeats(c()) - EPS) >= sectionBeats(c()) - EPS ? ed.t : lt + d);
  }
  function repeatBar() {
    const cc = c(), pn = prevNoteAt(ed.t + EPS * 10) || ed.part.notes.at(-1);
    if (!pn) return;
    const b = barOf(cc, pn.t);
    if (b + 1 >= cc.bars.length) { ed.note = 'To ostatni takt sekcji – nie ma dokąd powtórzyć.'; render(); return; }
    const p = pasteBars(ed.part, cc, copyBars(ed.part, cc, b, b), b + 1);
    commit(p, Math.min((b + 2) * cc.beats, sectionBeats(cc) - dflt()));
  }

  /* ───── asystent: motywy, dokończ, harmonia (na miejscach kreatora) ───── */
  function slotVals(cc, slots, part) {
    return slots.map((sl) => {
      const at = part.notes.filter((x) => x.t >= sl.t - EPS && x.t < sl.t + sl.d - EPS).sort((a, b) => b.m - a.m);
      if (at.length) return { m: at[0].m, s: at[0].s, f: at[0].f };
      return part.notes.some((x) => x.t < sl.t - EPS && x.t + x.d > sl.t + EPS) ? 'tie' : null;
    });
  }
  function motif(kind) {
    const cc = c(), rg = range(), b = barOf(cc, ed.t);
    const slots = crSlots(cc, ed.density);
    const cleared = clearBars(ed.part, cc, b, b);
    const vals = slotVals(cc, slots, cleared).map((v, i) => (slots[i].bar === b ? null : v));
    const k = slots.findIndex((s) => s.bar === b);
    const out = applyMotif(cc, slots, vals, k, kind, rg);
    if (!out) { ed.note = kind === 'copy' ? 'Najpierw zapisz coś w takcie 1.' : 'Ten motyw nie pasuje do tego taktu.'; render(); return; }
    const idx = slots.map((s, i) => (s.bar === b ? i : -1)).filter((i) => i >= 0);
    const add = toPart(idx.map((i) => slots[i]), idx.map((i) => out[i])).notes;
    const p = { ...cleared, notes: [...cleared.notes, ...add].sort((a, x) => a.t - x.t || x.s - a.s) };
    commit(p, Math.min((b + 1) * cc.beats, sectionBeats(cc) - EPS) >= sectionBeats(cc) - EPS ? ed.t : (b + 1) * cc.beats);
  }
  function fill() {
    const cc = c(), rg = range();
    const slots = crSlots(cc, ed.density);
    const vals = slotVals(cc, slots, ed.part);
    const out = fillRest(cc, slots, vals, rg);
    let p = ed.part;
    slots.forEach((sl, i) => { if (vals[i] === null && out[i] && typeof out[i] === 'object') p = placeNote(p, cc, { t: sl.t, d: sl.d, ...out[i] }); });
    if (p === ed.part) { ed.note = 'Nie ma pustych miejsc do dokończenia.'; render(); return; }
    commit(p, ed.t);
  }
  async function harmony() {
    const cc = c();
    const other = h.otherPart();
    const src = ed.src === 'lead' && other && other.role !== 'harm' ? other : g1Line(cc);
    const slots = harmSlots(cc, src);
    if (!slots.length) return;
    if (ed.part.notes.length && !(await askConfirm('Ułożyć harmonię od nowa? Obecne dźwięki zostaną zastąpione.', { okLabel: 'Ułóż' }))) return;
    const out = fillRest(cc, slots, slots.map(() => null), range(), { harm: true, steps: ed.steps });
    const p = toPart(slots, out, { role: 'harm', name: ed.part.role === 'harm' ? ed.part.name : 'Moja harmonia' });
    const end = Math.max(0, ...p.notes.map((x) => x.t + x.d));
    commit({ ...ed.part, ...p }, end < sectionBeats(cc) - EPS ? end : 0);
  }

  /* ───── tabulatura ───── */
  function layout(cc) {
    const unit = cc.compound ? 0.5 : 1, nb = cc.bars.length, barQ = cc.beats * unit;
    const host = document.querySelector('.ed-main');
    const k = tabBig() ? ed.tk || 1 : 1;
    const W = Math.max(300, (host?.clientWidth || innerWidth - (side() ? 320 : 0) - 40) - 2) / k;
    const sh = short(), one = narrow() || sh;
    const sp = sh ? 14 : narrow() ? 17 : tabBig() ? ed.tsp || 19 : 19, L = 34, pad = 12;
    const natural = barQ * (narrow() ? 40 : 44) + 2 * pad;
    const fit = Math.max(1, Math.min(nb, 4, Math.floor((W - L) / natural)));
    // telefon: jeden rząd przewijany w bok (gryf zostaje na ekranie); szerzej – równe wiersze (4 takty → 2 + 2, nie 3 + 1)
    const per = one ? nb : Math.ceil(nb / Math.ceil(nb / fit));
    const bw = one ? Math.max(natural, (W - L) / Math.min(nb, sh ? 4 : 2)) : Math.min((W - L) / per, natural * 1.7);
    const tabTop = sh ? 44 : 50, rowH = tabTop + sp * (n - 1) + (sh ? 22 : 34);
    return { unit, per, bw, sp, L, pad, tabTop, rowH, k, natural, chY: sh ? 13 : 15, rhY: sh ? 17 : 22, rows: Math.ceil(nb / per), W: L + per * bw + 2 };
  }
  function tabSVG(cc) {
    const Lo = layout(cc), { per, bw, sp, L, pad, tabTop, rowH, unit } = Lo;
    const capo = cc.capo || 0, beats = cc.beats, nb = cc.bars.length;
    const bx = (b) => L + (b % per) * bw, by = (b) => Math.floor(b / per) * rowH;
    const X = (t) => { const b = barOf(cc, t); return bx(b) + pad + ((t - b * beats) / beats) * (bw - 2 * pad); };
    const Y = (b, s) => by(b) + tabTop + (n - 1 - s) * sp;
    const names = h.chordNames();
    const ms = measures(cc, ed.part).bars;
    let g = '';
    // tła, zaznaczenie, struny, kreski
    for (let r = 0; r < Lo.rows; r++) {
      const b0 = r * per, b1 = Math.min(nb, b0 + per);
      const x1 = bx(b0) , x2 = bx(b1 - 1) + bw;
      for (let s = 0; s < n; s++) g += `<line x1="${L}" x2="${r1(x2)}" y1="${Y(b0, s)}" y2="${Y(b0, s)}" class="ed-str"/>`;
      // nazwy strun przy każdej linii (jak przy gryfie) zamiast T-A-B na trzech z sześciu
      for (let s = 0; s < n; s++) { const nm = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][c().open[s] % 12]; g += `<text x="${L - 21}" y="${r1(Y(b0, s) + 3.5)}" class="ed-clef">${s === n - 1 ? nm.toLowerCase() : nm}</text>`; }
      g += `<line x1="${x1}" x2="${x1}" y1="${Y(b0, n - 1)}" y2="${Y(b0, 0)}" class="ed-barl"/>`;
    }
    for (let b = 0; b < nb; b++) {
      const x = bx(b), top = Y(b, n - 1), bot = Y(b, 0);
      if (ed.sel && b >= ed.sel[0] && b <= ed.sel[1]) g += `<rect x="${r1(x + 1)}" y="${top - 12}" width="${r1(bw - 2)}" height="${bot - top + 24}" class="ed-selr"/><line x1="${r1(x + 1)}" x2="${r1(x + bw - 1)}" y1="${bot + 13}" y2="${bot + 13}" class="ed-sell"/>`;
      g += `<rect x="${r1(x)}" y="${by(b)}" width="${r1(bw)}" height="${rowH}" class="ed-hit" data-b="${b}"/>`;
      const last = b === nb - 1;
      g += `<line x1="${r1(x + bw)}" x2="${r1(x + bw)}" y1="${top}" y2="${bot}" class="ed-barl"/>`;
      if (last) g += `<line x1="${r1(x + bw - 3)}" x2="${r1(x + bw - 3)}" y1="${top}" y2="${bot}" class="ed-barl"/>`;
      g += `<text x="${r1(x + 3)}" y="${top - 8}" class="ed-bno">${b + 1}</text>`; // numer taktu nad kreską, z dala od nazw strun
    }
    // akordy
    for (const s of sectionSpans(cc)) g += `<text x="${r1(X(s.t) - 2)}" y="${by(s.bar) + Lo.chY}" class="ed-ch">${esc(names[s.ci] ?? '')}</text>`;
    // kursor: linia i komórka
    const cb = barOf(cc, ed.t), cx = X(ed.t);
    g += `<line x1="${r1(cx)}" x2="${r1(cx)}" y1="${Y(cb, n - 1) - 10}" y2="${Y(cb, 0) + 10}" class="ed-cur"/>`;
    g += `<rect x="${r1(cx - 9)}" y="${Y(cb, ed.s) - 9}" width="18" height="18" rx="3" class="ed-cell"/>`;
    // rytm nad tabem (z podziału na zapisywalne wartości)
    ms.forEach((bar, b) => {
      if (!bar.ev.some((e) => e.notes)) return; // pusty takt: bez znaku pauzy całotaktowej – nie myli się z kreską
      const rz = by(b) + Lo.rhY, xs = bar.ev.map((e) => X(b * beats + e.q / unit));
      const group = cc.compound ? 1.5 : 1;
      let run = [];
      const flush = () => {
        if (run.length === 1) {
          const e = bar.ev[run[0]], xx = xs[run[0]];
          const k = e.v <= 0.25 + EPS || near(e.v, 0.375) ? 2 : 1;
          for (let j = 0; j < k; j++) g += `<path d="M${r1(xx)} ${rz + j * 4} q6 3 6 9" class="ed-flag"/>`;
        } else if (run.length > 1) {
          const a = xs[run[0]], z = xs[run.at(-1)];
          g += `<rect x="${r1(a - 0.6)}" y="${rz}" width="${r1(z - a + 1.2)}" height="3" class="ed-beam"/>`;
          run.forEach((i, j) => {
            if (bar.ev[i].v > 0.25 + EPS) return;
            const nx = run[j + 1] !== undefined && bar.ev[run[j + 1]].v <= 0.25 + EPS, pv = run[j - 1] !== undefined && bar.ev[run[j - 1]].v <= 0.25 + EPS;
            if (nx) g += `<rect x="${r1(xs[i] - 0.6)}" y="${rz + 5}" width="${r1(xs[run[j + 1]] - xs[i] + 1.2)}" height="3" class="ed-beam"/>`;
            else if (!pv) { const dir = run[j + 1] !== undefined ? 1 : -1; g += `<rect x="${r1(dir > 0 ? xs[i] : xs[i] - 6)}" y="${rz + 5}" width="6" height="3" class="ed-beam"/>`; }
          });
        }
        run = [];
      };
      bar.ev.forEach((e, i) => {
        const xx = xs[i];
        if (!e.notes) {
          flush();
          if (e.v >= 2 - EPS) g += `<rect x="${r1(xx - 4)}" y="${rz + (e.v >= 4 - EPS ? 6 : 9)}" width="8" height="3" class="ed-beam"/>`;
          else if (e.v >= 1 - EPS) g += `<path d="M${r1(xx - 2)} ${rz} l4 5 -4 5 4 5" class="ed-rest"/>`;
          else g += `<path d="M${r1(xx + 2)} ${rz + 2} l-3 11" class="ed-rest"/><circle cx="${r1(xx - 1)}" cy="${rz + 3}" r="1.8" class="ed-dot"/>`;
          return;
        }
        if (e.v < 4 - EPS) g += `<line x1="${r1(xx)}" x2="${r1(xx)}" y1="${rz + (e.v >= 2 - EPS ? 8 : 0)}" y2="${rz + 18}" class="ed-stem"/>`;
        if ([3, 1.5, 0.75].some((v) => near(e.v, v))) g += `<circle cx="${r1(xx + 4)}" cy="${rz + 16}" r="1.6" class="ed-dot"/>`;
        if (e.notes && e.v < 1 - EPS) {
          const pv = run.at(-1);
          if (pv !== undefined && (Math.floor((e.q + EPS) / group) !== Math.floor((bar.ev[pv].q + EPS) / group) || pv !== i - 1)) flush();
          run.push(i);
        } else flush();
      });
      flush();
    });
    // dźwięki
    const cur = notesAt(ed.part, ed.t);
    ed.part.notes.forEach((x, i) => {
      const b = barOf(cc, x.t), xx = X(x.t), yy = Y(b, x.s);
      const tech = x.tech || [];
      const txt = tech.includes('x') ? '×' : tech.includes('gh') ? `(${x.f - capo})` : String(x.f - capo);
      const w = 6 + 7.5 * txt.length;
      const isCur = near(x.t, ed.t) && x.s === ed.s;
      g += `<g class="tb-n${isCur ? ' cur' : ''}${cur.includes(x) ? ' col' : ''}" data-i="${i}">`
        + (x.d * unit >= 2 - EPS ? `<ellipse cx="${r1(xx)}" cy="${yy}" rx="${r1(w / 2 + 1)}" ry="8" class="ed-circ"/>` : `<rect x="${r1(xx - w / 2)}" y="${yy - 8}" width="${r1(w)}" height="16" rx="3" class="ed-nb"/>`)
        + `<text x="${r1(xx)}" y="${yy + 4.5}">${txt}</text></g>`;
      // dźwięk przechodzący przez kreskę taktową – kontynuacja w nawiasie
      for (let bb = b + 1; bb < nb && bb * beats < x.t + x.d - EPS; bb++) {
        const x2 = bx(bb) + pad - 4;
        g += `<text x="${r1(x2)}" y="${Y(bb, x.s) + 4}" class="ed-cont">(${x.f - capo})</text>`;
      }
      // znaki technik
      const nxt = ed.part.notes.find((o) => o.s === x.s && o.t > x.t + EPS);
      const nx = nxt && barOf(cc, nxt.t) === b ? X(nxt.t) : xx + 26;
      const top = Y(b, n - 1), bot = Y(b, 0);
      if (tech.includes('h') || tech.includes('p')) g += `<path d="M${r1(xx + 4)} ${yy - 9} q${r1((nx - xx) / 2 - 4)} -9 ${r1(nx - xx - 8)} 0" class="ed-arc"/><text x="${r1((xx + nx) / 2)}" y="${yy - 15}" class="ed-tl">${tech.includes('h') ? 'H' : 'P'}</text>`;
      if (tech.includes('s')) g += `<line x1="${r1(xx + 7)}" y1="${yy + 4}" x2="${r1(nx - 7)}" y2="${yy - 4}" class="ed-arc"/>`;
      if (tech.includes('v')) g += `<path d="M${r1(xx + w / 2 + 2)} ${yy - 5} q2 -3 4 0 t4 0 t4 0" class="ed-arc"/>`;
      if (tech.includes('b')) g += `<path d="M${r1(xx + 7)} ${yy} q8 0 8 -15" class="ed-arc"/><path d="M${r1(xx + 12)} ${yy - 13} l3 -5 3 5z" class="ed-arrow"/><text x="${r1(xx + 15)}" y="${yy - 21}" class="ed-tl">full</text>`;
      const lineSign = (lbl) => { const ex = Math.min(bx(b) + bw - 4, X(Math.min(x.t + x.d, (b + 1) * beats - EPS))); g += `<text x="${r1(xx - 6)}" y="${bot + 21}" class="ed-tl s">${lbl}</text>${ex > xx + 30 ? `<line x1="${r1(xx + 6 + lbl.length * 5)}" x2="${r1(ex)}" y1="${bot + 18}" y2="${bot + 18}" class="ed-dash"/>` : ''}`; };
      if (tech.includes('pm')) lineSign('P.M.');
      if (tech.includes('lr')) lineSign('let ring');
    });
    const H = Lo.rows * rowH;
    return `<svg class="ed-tab" viewBox="0 0 ${r1(Lo.W)} ${H}" width="${r1(Lo.W * Lo.k)}" height="${r1(H * Lo.k)}" role="img" aria-label="Tabulatura – dotknij, żeby ustawić kursor">${g}</svg>`;
  }
  /** Miejsce w tabie z punktu kliknięcia (takt, chwila, struna). */
  function hitTab(svg, ev) {
    const cc = c(), Lo = layout(cc), { per, bw, sp, L, pad, tabTop, rowH } = Lo;
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const row = Math.max(0, Math.floor(p.y / rowH)), col = Math.max(0, Math.min(per - 1, Math.floor((p.x - L) / bw)));
    const b = Math.min(cc.bars.length - 1, row * per + col);
    const frac = Math.max(0, Math.min(0.999, (p.x - L - col * bw - pad) / (bw - 2 * pad)));
    let t = b * cc.beats + frac * cc.beats;
    const pxPerBeat = (bw - 2 * pad) / cc.beats;
    const on = onsets(ed.part).find((x) => Math.abs(x - t) * pxPerBeat < 12);
    if (on !== undefined) t = on;
    else { const grid = Math.min(dflt(), perQuarter(cc) * 0.5); t = b * cc.beats + Math.min(cc.beats - grid, Math.round((t - b * cc.beats) / grid) * grid); }
    const s = Math.max(0, Math.min(n - 1, n - 1 - Math.round((p.y - row * rowH - tabTop) / sp)));
    return { b, t: Math.max(0, t), s };
  }

  /* ───── gryf ───── */
  /** Prawdziwy chwyt akordu w pozycji sekcji (progi bezwzględne, −1 = struna nie grana) – jak na scenie; null, gdy go nie ma. */
  function gripOf(cc, chord, [f0, f1]) {
    const capo = cc.capo || 0, w = cc.window || [f0, f1];
    if (!chord || cc.open.length !== 6) return null;
    try {
      const shape = capo ? transposeChord(chord, -capo) : chord;
      const info = chordTones(shape);
      if (!info?.tones?.length) return null;
      const g = guitarChordNear(info, cc.open, [Math.max(0, w[0] - capo), w[1] - capo], { frets: Math.max(15, cc.frets || 15) - capo });
      if (!g) return null;
      const fr = g.frets.map((f) => (f < 0 ? -1 : f + capo));
      // cały chwyt musi być na widocznym kawałku gryfu (puste struny mogą leżeć za lewą krawędzią)
      return fr.every((f) => f < 0 || f === capo || f >= f0 && f <= f1) ? fr : null;
    } catch { return null; }
  }
  function neckSVG(cc) {
    let [f0, f1] = range();
    const capo = cc.capo || 0;
    // szeroki ekran: zamiast przerośniętych pól progów – do dwóch progów więcej (sąsiednia pozycja)
    if (!narrow() && !ed.wide && ed.mw) {
      const top = fretRange(cc, true)[1], want = Math.floor((ed.mw - 54) / 190);
      for (let k = 0; k < 2 && f1 - f0 + 1 < want; k++) { if (f1 < top) f1++; else if (f0 > capo) f0--; else break; }
    }
    const slot = slotAt(cc, ed.t);
    const cands = candidates(cc, slot, [f0, f1]);
    const prev = prevNoteAt(ed.t);
    const rec = recommend(cc, cands, prev, { scale: passOk(cc, slot) });
    const col = notesAt(ed.part, ed.t);
    for (const x of col) if (!cands.some((d) => d.s === x.s && d.f === x.f)) cands.push({ s: x.s, f: x.f, m: x.m, kind: 'scale' });
    const cols = f1 - f0 + 1, nr = narrow();
    // szerokość z kolumny edytora, wysokość dopasowana do wolnego miejsca (ed.fy)
    const grip = gripOf(cc, slot.chord, [f0, f1]);
    // puste struny chwytu, gdy siodełka nie widać: pełna kropka z nazwą przy lewej krawędzi (jak na scenie)
    const opens = grip && f0 > capo ? candidates(cc, slot, [capo, capo]).filter((d) => d.kind !== 'scale' && grip[d.s] === capo) : [];
    const gap = Math.round(Math.max(nr ? 24 : short() ? 20 : 30, Math.min(nr ? 72 : innerHeight >= 1000 ? 100 : 84, (nr ? 30 : 34) * ed.fy)));
    // kropka najwyżej ~40 px na telefonie (wyższy gryf daje więcej miejsca między strunami, nie większe kropki)
    const r = Math.max(short() ? 10 : nr ? 11 : 12, Math.min(nr ? 20 : 32, Math.round(gap * 0.4))), fs = r > 13 ? ` style="font-size:${Math.round(r * 0.9)}px"` : '';
    // kropka pustej struny: mniejsza od kropek na gryfie, margines z lewej rośnie razem z nią
    const ro = Math.max(11, Math.min(r, nr ? 12 : 22)), oL = opens.length ? (nr ? 16 : Math.max(28, 2 * ro - 6)) : 0;
    const mw = ed.mw || Math.min(innerWidth - 40, 1600), L = (nr ? 34 : 42) + oL;
    const fw = nr ? Math.max(44, Math.floor((innerWidth - 70 - oL) / cols)) : ed.wide ? Math.max(56, Math.min(110, Math.floor((mw - L - 12) / cols))) : Math.max(60, Math.min(220, Math.floor((mw - L - 12) / cols)));
    const T = Math.max(18, r + 4), W = L + cols * fw + 10, H = T + gap * (n - 1) + r + 20;
    const nut = f0 === capo;
    const x = (f) => L + (f - f0 + 0.5) * fw, y = (s) => T + gap * (n - 1 - s);
    // puste struny (siodełka nie widać): ciemny pas jak na scenie, struny przechodzą przez kropki, pod spodem „0” jak numer progu
    const ox = opens.length ? L - ro - 6 : L - (nr ? 11 : 13), oz = opens.length ? ox - ro - 5 : L;
    let g = opens.length ? `<rect x="${oz}" y="${T - ro - 2}" width="${L - 2 - oz}" height="${gap * (n - 1) + 2 * ro + 4}" rx="8" class="ed-ozone"/>` : '';
    if (opens.length) g += `<text x="${ox}" y="${H - 4}" class="ed-fn ed-f0">0</text>`;
    // pominięte progi między pustą struną a pierwszym widocznym progiem: znak przerwy na osi i ukośna przerwa na strunach
    if (opens.length && f0 > capo + 1) {
      const bx = L - 1;
      g += `<text x="${r1((ox + x(f0)) / 2)}" y="${H - 4}" class="ed-fn ed-fgap">…</text>`
        + `<path d="M${bx - 5} ${T - ro} l6 -8 M${bx + 1} ${T - ro} l6 -8 M${bx - 5} ${y(0) + ro + 8} l6 -8 M${bx + 1} ${y(0) + ro + 8} l6 -8" class="ed-break"/>`;
    }
    for (let s = 0; s < n; s++) g += `<line x1="${nut ? L + fw : oz}" x2="${L + cols * fw}" y1="${y(s)}" y2="${y(s)}" class="ed-nstr" stroke-width="${r1(1 + (n - 1 - s) * 0.25)}"/>`;
    for (let i = nut ? 1 : 0; i <= cols; i++) g += `<line x1="${L + i * fw}" x2="${L + i * fw}" y1="${T}" y2="${y(0)}" class="${nut && i === 1 ? 'ed-nut' : 'ed-fret'}"/>`;
    // znaczniki progów jak na prawdziwym gryfie (od siodełka, także z capo): między strunami, na których w tym progu nie ma kropki
    const busy = (s) => cands.some((d) => d.f === s.f && d.s === s.s);
    const ir = r1(Math.max(5, Math.min(6, gap * 0.12)));
    const tight = r + ir + 6 > gap / 2; // kropka na sąsiedniej strunie zasłoniłaby znacznik
    const inl = (f, pairs) => {
      for (const want of pairs) {
        const opts = [want, want - 1, want + 1].filter((k) => k >= 0 && k < n - 1);
        const k = tight ? opts.find((q) => !busy({ f, s: q }) && !busy({ f, s: q + 1 })) ?? want : want;
        g += `<circle cx="${x(f)}" cy="${r1((y(k) + y(k + 1)) / 2)}" r="${ir}" class="ed-inl"/>`;
      }
    };
    const mid = Math.floor((n - 1) / 2);
    for (const f of [3, 5, 7, 9, 12, 15, 17, 19, 21, 24]) if (f >= f0 && f <= f1 && f > capo) inl(f, f % 12 === 0 ? [Math.max(0, mid - 1), Math.min(n - 2, mid + 1)] : [mid]);
    for (let f = f0; f <= f1; f++) g += `<text x="${x(f)}" y="${H - 4}" class="ed-fn">${f - capo}</text>`;
    const SN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    for (let s = 0; s < n; s++) { const nm = SN[cc.open[s] % 12]; g += `<text x="${nr ? 9 : 11}" y="${y(s) + 4}" class="ed-sn">${s === n - 1 ? nm.toLowerCase() : nm}</text>`; }
    // chwyt: „×” przy strunie nie granej, „o” przy pustej strunie, gdy siodełko jest poza widokiem
    if (grip) for (let s = 0; s < n; s++) {
      const od = opens.find((d) => d.s === s);
      if (grip[s] < 0) g += `<text x="${ox}" y="${y(s) + 6}" class="ed-mute">×</text>`;
      else if (od) {
        const chosen = col.some((o) => o.s === s && o.f === capo);
        g += `<g class="cr-dot ${od.kind} grip ed-opn${chosen ? ' chosen' : ''}" data-s="${s}" data-f="${capo}" data-m="${od.m}"><circle cx="${ox}" cy="${y(s)}" r="${Math.max(ro + 2, gap / 2)}" class="hit"/>`
          + `<circle cx="${ox}" cy="${y(s)}" r="${ro}" class="b"/><text x="${ox}" y="${r1(y(s) + ro * 0.36)}" style="font-size:${Math.max(11, Math.round(ro * 0.9))}px">${esc(h.nameOf(cc, od.m))}</text></g>`;
      } else if (grip[s] === capo && f0 > capo) g += `<circle cx="${ox}" cy="${y(s)}" r="5" class="ed-open"/>`;
    }
    // w trybie Pełnym każde pole gryfu przyjmuje dźwięk (także spoza akordu)
    if (ed.full) for (let s = 0; s < n; s++) for (let f = f0; f <= f1; f++) if (!cands.some((d) => d.s === s && d.f === f)) g += `<g class="ed-any" data-s="${s}" data-f="${f}" data-m="${cc.open[s] + f}"><rect x="${x(f) - fw / 2}" y="${y(s) - gap / 2}" width="${fw}" height="${gap}"/><circle cx="${x(f)}" cy="${y(s)}" r="3"/></g>`;
    for (const d of cands) {
      const cx = x(d.f), cy = y(d.s), isRec = rec && rec.s === d.s && rec.f === d.f && !col.length;
      const chosen = col.some((o) => o.s === d.s && o.f === d.f), sc = d.kind === 'scale';
      // dźwięki chwytu pełne, pozostałe dźwięki akordu obwódką (dalej do dotknięcia)
      const gc = sc ? '' : grip && grip[d.s] === d.f ? ' grip' : ' loose';
      g += `<g class="cr-dot ${d.kind}${gc}${isRec ? ' rec' : ''}${chosen ? ' chosen' : ''}" data-s="${d.s}" data-f="${d.f}" data-m="${d.m}"><circle cx="${cx}" cy="${cy}" r="${Math.max(r, gap / 2)}" class="hit"/>`
        + (isRec ? `<circle cx="${cx}" cy="${cy}" r="${r + 4}" class="ring"/>` : '')
        + `<circle cx="${cx}" cy="${cy}" r="${sc && !chosen ? r - 3 : r}" class="b"/><text x="${cx}" y="${cy + (sc && !chosen ? 3.5 : r * 0.33)}"${sc && !chosen ? ' class="sm"' : fs}>${esc(h.nameOf(cc, d.m))}</text></g>`;
    }
    if (prev && !col.length) g += `<circle cx="${x(prev.f)}" cy="${y(prev.s)}" r="${r + 2}" class="cr-prev"/>`;
    return `<svg class="ed-neck-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Gryf – dotknij, żeby wstawić dźwięk">${g}</svg>`;
  }

  /* ───── części ekranu ───── */
  const techNote = (x) => {
    const t = TECH.find((k) => x.tech?.includes(k.k));
    return t ? `Ten dźwięk ma znak ${t.sign} – ${t.name}. Zmienisz go w trybie Pełnym.` : '';
  };
  function palette() {
    const v = ed.val, col = notesAt(ed.part, ed.t), at = col.find((x) => x.s === ed.s) || col[0];
    const tOn = (k) => at?.tech?.includes(k);
    return `<div class="ed-pal" id="ed-pal">
      <div class="ed-grp"><span class="ed-lbl">Rytm</span>${VALUES.map((x) => `<button data-q="${x.q}" class="${!v.triplet && v.q === x.q ? 'on' : ''}" title="${x.name}" aria-label="${x.name}">${glyph(x.q)}</button>`).join('')}
        <button data-p="dot" class="${v.dot ? 'on' : ''}" title="Kropka – dłużej o połowę" aria-label="Kropka">•</button><button data-p="tri" class="${v.triplet ? 'on' : ''}" title="Triola – trzy w miejsce dwóch" aria-label="Triola">3</button>
        <button data-p="rest" title="Pauza" aria-label="Pauza">${REST_GL}</button><button data-p="tie" title="Łuk – poprzedni dźwięk trwa dalej" aria-label="Łuk">${TIE_GL}</button></div>
      <div class="ed-grp"><span class="ed-lbl">Technika</span>${TECH.map((t) => `<button data-tech="${t.k}" class="${tOn(t.k) ? 'on' : ''}" ${at ? '' : 'disabled'} title="${t.name}" aria-label="${t.name}">${t.k === 'pm' ? '<small>P.M.</small>' : t.k === 'lr' ? '<small>let r.</small>' : t.k === 'v' ? '∿' : t.k === 'b' ? '↑' : t.sign}</button>`).join('')}</div>
      <div class="ed-grp ed-ops"><button data-p="undo" ${ed.hist.length ? '' : 'disabled'} aria-label="Cofnij" title="Cofnij (Ctrl+Z)">↶</button><button data-p="redo" ${ed.fut.length ? '' : 'disabled'} aria-label="Ponów" title="Ponów (Ctrl+Y)">↷</button><button data-p="del" ${col.length ? '' : 'disabled'} aria-label="Usuń dźwięk" title="Usuń (Del)">×<small>usuń</small></button><button data-p="next" class="ed-next" title="Dalej (Spacja)">Dalej →</button></div>
    </div>`;
  }
  // pozycja legendy tylko wtedy, gdy taka kropka jest na ekranie (sprawdzane po renderze)
  const legOpt = (sel, k, t) => `<span class="lg-opt" data-q="${sel}"><i class="${k}"></i>${t}</span>`;
  function simpleBar() {
    const vq = ed.val.q;
    return `<div class="ed-simple" id="ed-simple">
      <span class="ed-dur"><button data-p="short" ${vq <= 0.25 ? 'disabled' : ''}>Krótko</button><span class="ed-val" title="${VAL_NAME(vq)}">${glyph(vq)}</span><button data-p="long" ${vq >= 4 ? 'disabled' : ''}>Długo</button></span>
      <button data-p="rest">Pauza</button>
      <button data-p="undo" ${ed.hist.length ? '' : 'disabled'}>Cofnij</button>
      <button data-p="rep">Powtórz takt</button>
      <button data-p="mot" class="${ed.sheet === 'asst' ? 'on' : ''}">Motywy</button>
      <button data-p="fill" class="ed-fill">Dokończ</button>
    </div>`;
  }
  function assistant() {
    const cc = c(), b = barOf(cc, ed.t), other = h.otherPart();
    const otherName = GUITARS.find(([g]) => g !== h.g)[1].replace('Gitara', 'Gitary');
    const leadOk = other && other.role !== 'harm';
    const harm = ed.asst === 'harm';
    const firstBar = ed.part.notes.some((x) => x.t < cc.beats - EPS);
    return `<div class="ed-asst" id="ed-asst">
      <h3>Asystent</h3>
      <div class="ed-tabs2" id="ed-asm"><button data-v="line" class="${harm ? '' : 'on'}">Własna linia</button><button data-v="harm" class="${harm ? 'on' : ''}">Harmonia</button></div>
      ${harm ? `<div class="ed-lbl">Harmonia do</div>
        <div class="seg" id="ed-src"><button data-v="g1" class="${ed.src === 'g1' || !leadOk ? 'on' : ''}">akordów</button><button data-v="lead" class="${ed.src === 'lead' && leadOk ? 'on' : ''}" ${leadOk ? '' : 'disabled'}>${otherName}</button></div>
        <div class="ed-lbl">Odstęp</div>
        <div class="seg" id="ed-int">${HARM_OPTS.slice(0, 3).map(([l, v]) => `<button data-v="${v}" class="${ed.steps === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <button class="btn primary ed-wide" data-p="harm">Ułóż harmonię</button>
        <p class="ed-hint">Harmonia idzie za melodią w stałym odstępie i zostaje w dźwiękach akordu.</p>`
    : `<div class="ed-lbl">Wypełnij takt ${b + 1}</div>
        <div class="ed-mot" id="ed-mot">${MOTIFS.map(([k, l, d]) => `<button data-mt="${k}" ${k === 'copy' && (!firstBar || b === 0) ? 'disabled' : ''}><svg viewBox="0 0 60 36" aria-hidden="true"><path d="${d}"/></svg>${l}</button>`).join('')}</div>
        <div class="ed-lbl">Gęstość motywów</div>
        <div class="seg ed-full" id="ed-den">${DENSITY.map(([v, l]) => `<button data-v="${v}" class="${ed.density === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <button class="btn ed-wide" data-p="fill">Dokończ za mnie</button>
        <p class="ed-hint">Dokończ wypełnia tylko puste miejsca – to, co już napisałeś, zostaje.</p>`}
    </div>`;
  }
  function inspector() {
    const cc = c(), col = notesAt(ed.part, ed.t), at = col.find((x) => x.s === ed.s) || col[0];
    const SN = ['E', 'A', 'D', 'G', 'H', 'e'];
    const tempo = store.settings.editor.tempo;
    return `<div class="ed-insp">
      <h3>Dźwięk</h3>
      <div class="ed-row"><span>Takt · miejsce</span><b>${barOf(cc, ed.t) + 1} · ${r1((ed.t % cc.beats) / perQuarter(cc) + 1)}</b></div>
      <div class="ed-row"><span>Struna · próg</span><b>${at ? `${n === 6 ? SN[at.s] : at.s + 1} · ${at.f - (cc.capo || 0)}` : '–'}</b></div>
      <div class="ed-row"><span>Wartość</span><b>${at ? VAL_NAME(r1(at.d / perQuarter(cc) * 100) / 100) : VAL_NAME(ed.val.triplet ? 0 : ed.val.q * (ed.val.dot ? 1.5 : 1))}</b></div>
      <div class="ed-row"><span>Technika</span><b>${at?.tech?.length ? at.tech.map((k) => TECH.find((t) => t.k === k)?.name).join(', ') : '–'}</b></div>
      <h3>Odsłuch</h3>
      <div class="ed-row"><span>Tempo</span><div class="seg" id="ed-tempo">${[0.5, 0.75, 1].map((v) => `<button data-v="${v}" class="${tempo === v ? 'on' : ''}">${v * 100}%</button>`).join('')}</div></div>
      <label class="ed-row"><span>Podkład zespołu</span><input type="checkbox" id="ed-hb" ${h.hear.backing ? 'checked' : ''}></label>
    </div>`;
  }
  function selBar() {
    const cc = c(), b = barOf(cc, ed.t), sel = ed.sel || [b, b];
    const lbl = sel[0] === sel[1] ? `Takt ${sel[0] + 1}` : `Takty ${sel[0] + 1}–${sel[1] + 1}`;
    return `<div class="ed-bars" id="ed-bars"><span class="ed-lbl">${lbl}</span>
      <button data-p="copy">Kopiuj</button><button data-p="paste" ${clip && clip.beats === cc.beats ? '' : 'disabled'}>Wklej</button><button data-p="dup">Powiel</button><button data-p="clear">Wyczyść</button>
      <span class="sp"></span><span class="ed-kbd">Shift + dotknięcie taktu – zaznacz kilka</span></div>`;
  }
  function helpSheet() {
    const keys = [['← →', 'poprzedni / następny dźwięk'], ['Ctrl + ← →', 'poprzedni / następny takt'], ['↑ ↓', 'struna wyżej / niżej'], ['Shift + ↑ ↓', 'ten sam dźwięk na sąsiedniej strunie'], ['0–24', 'próg na strunie kursora'],
      ['+ −', 'dłuższa / krótsza wartość'], ['.', 'kropka'], ['T', 'triola'], ['R', 'pauza'], ['L', 'łuk'], ['Spacja', 'dalej'], ['Enter', 'odtwórz / stop'], ['Del', 'usuń dźwięk'],
      [TECH.map((t) => t.key.toUpperCase()).join(' '), 'techniki (jak w palecie)'], ['Ctrl + C / V / D', 'kopiuj / wklej / powiel takty'], ['Ctrl + Z / Y', 'cofnij / ponów']];
    return `<div class="ed-sheet ed-help" role="dialog" aria-label="Ściąga">
      <header><h3>Ściąga</h3><button class="btn ghost" data-p="close" aria-label="Zamknij">${UI.close}</button></header>
      <div class="ed-hcols">
        <section><h4>Jak wstawiać</h4><ul>
          <li><b>Dotknij kropki</b> na gryfie – dźwięk wchodzi w miejscu kursora, kursor idzie dalej.</li>
          <li><b>Przytrzymaj kropkę</b> – kursor zostaje, następna kropka zagra razem z nią (dwudźwięk).</li>
          <li><b>Dotknij tabulatury</b> – kursor przechodzi w to miejsce; nowa kropka dopisze się do tej chwili.</li>
          <li>Kropki: <i class="k root"></i>podstawa akordu, <i class="k tone"></i>dźwięk akordu, <i class="k scale"></i>przejście, <i class="k rec"></i>polecany.</li></ul></section>
        <section><h4>Rytm</h4><ul class="ed-hl">${VALUES.map((x) => `<li>${glyph(x.q)}<span>${x.name}</span></li>`).join('')}
          <li><b class="g">•</b><span>kropka – dłużej o połowę</span></li><li><b class="g">3</b><span>triola – trzy w miejsce dwóch</span></li><li>${REST_GL}<span>pauza</span></li><li>${TIE_GL}<span>łuk – dźwięk trwa dalej</span></li>
          <li><b class="g">◯</b><span>cyfra w kółku – półnuta albo dłużej</span></li><li><b class="g">(5)</b><span>dźwięk trwa z poprzedniego taktu</span></li></ul></section>
        <section><h4>Znaki</h4><ul class="ed-hl">${TECH.map((t) => `<li><b class="g">${t.k === 'v' ? '∿' : t.k === 'b' ? '↑' : t.k === 'lr' ? 'l.r.' : esc(t.sign)}</b><span><b>${t.name}</b> – ${TECH_DESC[t.k]}</span></li>`).join('')}</ul></section>
        <section><h4>Klawiatura <small>(tryb Pełny)</small></h4><ul class="ed-keys">${keys.map(([k, d]) => `<li><kbd>${esc(k)}</kbd><span>${d}</span></li>`).join('')}</ul></section>
      </div></div>`;
  }
  const TIPS = [
    'Wybierz wartość w palecie Rytm – kolejne dźwięki dostaną tę długość. Wybrana przy dźwięku zmienia jego długość.',
    'Dotknij kropki na gryfie, żeby wstawić dźwięk. Przytrzymaj kropkę, żeby dołożyć drugi dźwięk w tej samej chwili.',
    'Techniki (H, P, /, ↑…) dotyczą dźwięku pod kursorem. Co znaczy każdy znak – przycisk ? obok trybu.',
  ];

  function render() {
    const cc = c();
    const sideOn = side();
    const title = `${esc(h.secName)} · <span class="lng">${GUITARS.find(([g]) => g === h.g)[1]}</span><span class="sht">G${h.g.slice(1)}</span>`;
    const hd = headIn();
    const top = `<div class="seg" id="ed-mode" title="Pełny – rytm, techniki, skróty"><button data-v="simple" class="${ed.full ? '' : 'on'}">Prosty</button><button data-v="full" class="${ed.full ? 'on' : ''}">Pełny</button></div>
        ${hd ? '' : '<span class="sp"></span>'}
        ${ed.full && !sideOn ? `<button class="btn${ed.sheet === 'asst' ? ' on' : ''}" data-p="asst">Asystent</button>` : ''}
        <button class="btn ed-q${ed.sheet === 'help' ? ' on' : ''}" data-p="help" aria-label="Ściąga: znaki i skróty" title="Ściąga: znaki i skróty">?</button>`;
    h.$view.innerHTML = `
    <section class="parts ed${ed.full ? ' full' : ' simple'}${sideOn ? ' side' : ''}${hd ? ' ed-hd' : ''}${h.lesson?.cls?.() || ''}">
      <header class="pt-head">
        <button class="btn ghost" id="ed-back" aria-label="${h.lesson ? 'Wróć do listy lekcji' : 'Wróć do Pracowni'}" title="${h.lesson ? 'Wróć do listy lekcji' : 'Wróć do Pracowni'}">${UI.back}</button>
        ${hd && h.lesson ? h.lesson.bar() : `<div class="pt-title"><small>Edytor partii</small><strong>${title}</strong></div>`}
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
          <div class="ed-tabbox" id="cr-tab">${tabSVG(cc)}</div>
          ${ed.note ? `<p class="ed-note">${esc(ed.note)}</p>` : ''}
          ${ed.full ? selBar() : ''}
          <div class="ed-neck" id="ed-neck">${neckSVG(cc)}</div>
          <div class="ed-leg"><div class="cr-legend"><span><i class="root"></i>podstawa</span><span><i class="tone"></i>akord</span>${legOpt('.ed-neck-svg .cr-dot.loose', 'loose', 'poza chwytem')}${legOpt('.ed-neck-svg .cr-dot.scale', 'scale', 'przejście')}${h.lesson ? '' : legOpt('.ed-neck-svg .cr-dot.rec', 'rec', 'polecany')}</div>
            <div class="seg" id="ed-range"><button data-v="0" class="${ed.wide ? '' : 'on'}">Pozycja</button><button data-v="1" class="${ed.wide ? 'on' : ''}">Cały gryf</button></div></div>
          ${ed.full ? '' : simpleBar()}
        </div>
        ${sideOn ? `<aside class="ed-side">${assistant()}${inspector()}</aside>` : ''}
      </div>
      ${ed.sheet === 'asst' && !sideOn ? `<div class="ed-sheet">${assistant()}${ed.full ? inspector() : ''}<button class="btn ghost ed-wide" data-p="close">Zamknij</button></div>` : ''}
      ${ed.sheet === 'help' ? helpSheet() : ''}
    </section>`;
    bind();
    // tab mieści się w szerokości kolumny – przelicz, gdy pierwsze ułożenie zgadywało szerokość
    const box = document.querySelector('.ed-tabbox svg'), main = document.querySelector('.ed-main');
    if (box && main && !ed.measured) { ed.measured = true; if (Math.abs(main.clientWidth - box.width.baseVal.value) > 40) document.getElementById('cr-tab').innerHTML = tabSVG(cc); }
    const tb = document.getElementById('cr-tab'), cl = tb?.querySelector('.ed-cur');
    if (tb && cl && tb.scrollWidth > tb.clientWidth) { const x = cl.x1.baseVal.value; if (x < tb.scrollLeft + 30 || x > tb.scrollLeft + tb.clientWidth - 60) tb.scrollLeft = Math.max(0, x - tb.clientWidth / 3); }
    const nk = document.getElementById('ed-neck');
    if (nk && nk.scrollWidth > nk.clientWidth) {
      const dot = nk.querySelector('.cr-dot.chosen, .cr-dot.rec, .cr-prev');
      if (dot) { const r = dot.getBBox ? dot.getBBox() : null; if (r) nk.scrollLeft = Math.max(0, r.x - nk.clientWidth / 2); }
    }
    h.lesson?.after?.();
    document.querySelectorAll('.lg-opt').forEach((el) => { el.hidden = !document.querySelector(el.dataset.q); });
    // dopasowanie gryfu i tabulatury: najwyżej kilka przebiegów (zmieniają się nawzajem)
    if (fit() && (ed.fitDepth || 0) < 4) { ed.fitDepth = (ed.fitDepth || 0) + 1; render(); ed.fitDepth = 0; return; }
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
  /** Gryf na całą szerokość kolumny i na wolną wysokość ekranu (raz na rozmiar okna). */
  function fit() {
    const main = document.querySelector('.ed-main'), sec = document.querySelector('.parts.ed'), svg = document.querySelector('.ed-neck-svg');
    if (!main || !sec || !svg || narrow() && ed.wide) return false;
    // klucz obejmuje też wysokość reszty treści (karta lekcji, podpowiedź) – gdy się zmieni, gryf dopasowuje się od nowa
    const rest = Math.round((sec.getBoundingClientRect().height - svg.getBoundingClientRect().height) / 24);
    const key = `${innerWidth}x${innerHeight}${ed.full}${ed.wide}${ed.tip >= 0}:${rest}`;
    if (ed.fitKey === key) return false;
    ed.fitKey = key;
    const tb = document.getElementById('cr-tab'), sh = short() && tb;
    // telefon poziomo: ekran zaczyna się od tabulatury (karta lekcji i nagłówek są nad nią, po przewinięciu w górę)
    const used = sh ? sec.getBoundingClientRect().bottom - tb.getBoundingClientRect().top : sec.getBoundingClientRect().bottom + scrollY;
    const mw = main.clientWidth, spare = (innerHeight - used - 8) / (sec.currentCSSZoom || 1);
    const base = narrow() ? 30 : 34, lo = narrow() ? 24 : sh ? 20 : 30, hi = narrow() ? 72 : innerHeight >= 1000 ? 100 : 84, gap = Math.max(lo, Math.min(hi, base * ed.fy));
    const per = n - 1 + 0.36;
    let fy = Math.max(lo, Math.min(hi, gap + spare / per)) / base, tk = 1, tsp = 19;
    const tsvg = tb?.querySelector('svg.ed-tab');
    if (tabBig() && tsvg) {
      // wolna wysokość dzielona między gryf i tabulaturę: gryf do ~60–72 px między strunami, potem tabulatura rośnie
      // (skala do szerokości kolumny, potem rozstaw linii), reszta znów do gryfu
      const Lo = layout(c()), rows = Lo.rows, row0 = Lo.tabTop + 19 * (n - 1) + 34;
      const budget = spare + tsvg.height.baseVal.value + gap * per;
      const g1 = Math.max(lo, Math.min(innerHeight < 900 ? 60 : 72, (budget - rows * row0) / per));
      const room = budget - g1 * per;
      const per1 = Math.max(1, Math.min(c().bars.length, 4, Math.floor((mw - Lo.L) / Lo.natural)));
      const kW = Math.max(1, (mw - 2) / (Lo.L + per1 * Lo.natural + 2));
      tk = Math.max(1, Math.min(kW, 1.7, room / (rows * row0)));
      tsp = Math.max(19, Math.min(26, ((room / tk) / rows - (row0 - 19 * (n - 1))) / (n - 1)));
      const tabH = rows * (row0 + (tsp - 19) * (n - 1)) * tk;
      fy = Math.max(lo, Math.min(hi, (budget - tabH) / per)) / base;
      tk = Math.floor(tk * 100) / 100; tsp = Math.round(tsp);
    }
    const ch = Math.abs(mw - ed.mw) > 20 || Math.abs(fy - ed.fy) > 0.04 || tk !== (ed.tk || 1) || tsp !== (ed.tsp || 19);
    ed.mw = mw; ed.fy = fy; ed.tk = tk; ed.tsp = tsp;
    // telefon poziomo: przewiń tak, żeby tabulatura, gryf i przyciski były na ekranie
    if (sh) setTimeout(() => { const t = document.getElementById('cr-tab'); if (t) scrollTo({ top: Math.max(0, t.getBoundingClientRect().top + scrollY - 2) }); }, 200);
    return ch;
  }

  function bind() {
    const $ = (id) => document.getElementById(id);
    const seg = (id, fn) => { const el = $(id); if (el) el.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && !b.disabled) fn(b.dataset.v); }; };
    $('ed-back').onclick = async () => {
      if (ed.dirty && !h.lesson && !(await askConfirm('Wyjść bez zapisu?', { okLabel: 'Wyjdź', danger: true }))) return;
      h.close(null);
    };
    if ($('ed-save')) $('ed-save').onclick = async () => {
      if (!ed.dirty) { h.close(ed.part.role); return; }
      if (!ed.part.notes.length && h.start && !(await askConfirm('Partia jest pusta. Usunąć partię tej gitary w tej sekcji?', { okLabel: 'Usuń', danger: true }))) return;
      h.save(ed.part.notes.length ? { ...ed.part, edited: true } : null);
      h.close(ed.part.role);
    };
    $('ed-play').onclick = () => (h.playing() ? h.stop() : h.play());
    seg('ed-mode', (v) => {
      ed.full = v === 'full';
      if (!h.lesson) store.setSetting('editor.guitar', v);
      if (ed.full && !store.settings.editor.tips) ed.tip = 0;
      ed.sheet = null; ed.measured = false; render();
    });
    seg('ed-range', (v) => { ed.wide = v === '1'; render(); });
    seg('ed-asm', (v) => { ed.asst = v; render(); });
    seg('ed-src', (v) => { ed.src = v; render(); });
    seg('ed-int', (v) => { ed.steps = Number(v); render(); });
    seg('ed-den', (v) => { ed.density = v; render(); });
    seg('ed-tempo', (v) => { store.setSetting('editor.tempo', Number(v)); if (h.playing()) h.play(); else render(); });
    const bk = $('ed-hb');
    if (bk) bk.onchange = (e) => { h.hear.backing = e.target.checked; if (h.playing()) h.play(); };
    // przyciski z data-p (paleta, pasek prosty, takty, asystent, ściąga)
    h.$view.querySelector('.ed').onclick = (e) => {
      const b = e.target.closest('[data-p], [data-q], [data-tech], [data-mt]');
      if (!b || b.disabled) return;
      if (b.dataset.q) { ed.val = { q: Number(b.dataset.q), dot: false, triplet: false }; applyValue(); return; }
      if (b.dataset.tech) { act('tech', b.dataset.tech); return; }
      if (b.dataset.mt) { motif(b.dataset.mt); return; }
      h.lesson?.onAction?.(b.dataset.p);
      act(b.dataset.p);
    };
    // tabulatura: kursor
    const tab = $('cr-tab');
    tab.onclick = (e) => {
      const svg = tab.querySelector('svg');
      const ni = e.target.closest('[data-i]');
      let t, s, b;
      if (ni) { const x = ed.part.notes[Number(ni.dataset.i)]; t = x.t; s = x.s; b = barOf(c(), t); if (!ed.full && x.tech?.length) ed.note = techNote(x); else ed.note = ''; if (!h.playing()) previewNote(x.m, store.settings.practice.volume, 'guitar'); }
      else ({ t, s, b } = hitTab(svg, e));
      if (e.shiftKey) { const a = barOf(c(), ed.t); ed.sel = [Math.min(a, b, ed.sel?.[0] ?? a), Math.max(a, b)]; }
      else ed.sel = null;
      ed.t = t; ed.s = s;
      render();
    };
    // gryf: dotknięcie – wstaw i dalej; przytrzymanie – wstaw i zostań
    const neck = $('ed-neck');
    let hold = null, held = false;
    neck.onpointerdown = (e) => {
      const d = e.target.closest('.cr-dot, .ed-any'); if (!d) return;
      held = false;
      hold = setTimeout(() => { held = true; hold = null; place({ s: +d.dataset.s, f: +d.dataset.f, m: +d.dataset.m }, false); }, 450);
    };
    const cancel = () => { if (hold) { clearTimeout(hold); hold = null; } };
    neck.onpointerleave = cancel; neck.onpointercancel = cancel;
    neck.onpointerup = (e) => {
      const d = e.target.closest('.cr-dot, .ed-any');
      if (held) { held = false; return; }
      cancel();
      if (d) place({ s: +d.dataset.s, f: +d.dataset.f, m: +d.dataset.m }, !e.shiftKey);
    };
    neck.oncontextmenu = (e) => e.preventDefault();
  }

  function act(a, arg) {
    const cc = c(), b = barOf(cc, ed.t), sel = ed.sel || [b, b];
    switch (a) {
      case 'undo': undo(); return;
      case 'redo': redo(); return;
      case 'next': ed.t = nextT(ed.part, cc, ed.t, dflt()); render(); return;
      case 'del': { const col = notesAt(ed.part, ed.t); commit(removeAt(ed.part, ed.t, col.some((x) => x.s === ed.s) ? ed.s : null)); return; }
      case 'rest': rest(); return;
      case 'tie': tie(); return;
      case 'dot': ed.val = { ...ed.val, dot: !ed.val.dot, triplet: false }; applyValue(); return;
      case 'tri': ed.val = { ...ed.val, triplet: !ed.val.triplet, dot: false }; applyValue(); return;
      case 'short': lengthen(-1); return;
      case 'long': lengthen(1); return;
      case 'rep': repeatBar(); return;
      case 'fill': fill(); return;
      case 'harm': harmony(); return;
      case 'mot': ed.sheet = ed.sheet === 'asst' ? null : 'asst'; render(); return;
      case 'asst': ed.sheet = ed.sheet === 'asst' ? null : 'asst'; render(); return;
      case 'help': ed.sheet = ed.sheet === 'help' ? null : 'help'; render(); return;
      case 'close': ed.sheet = null; render(); return;
      case 'tipn': if (ed.tip < 2) { ed.tip++; render(); return; } // dalej → ostatnia: jak „Zamknij”
      // falls through
      case 'tipx': ed.tip = -1; store.setSetting('editor.tips', true); render(); return;
      case 'tech': commit(toggleTech(ed.part, ed.t, ed.s, arg)); return;
      case 'copy': clip = copyBars(ed.part, cc, sel[0], sel[1]); ed.note = `Skopiowano: ${sel[0] === sel[1] ? `takt ${sel[0] + 1}` : `takty ${sel[0] + 1}–${sel[1] + 1}`}. Ustaw kursor i wybierz Wklej.`; render(); return;
      case 'paste': if (clip) commit(pasteBars(ed.part, cc, clip, ed.sel ? ed.sel[0] : b), ed.t, false); return;
      case 'dup': {
        const len = sel[1] - sel[0] + 1;
        if (sel[1] + 1 >= cc.bars.length) { ed.note = 'Za zaznaczeniem nie ma już taktów.'; render(); return; }
        ed.sel = [sel[1] + 1, Math.min(cc.bars.length - 1, sel[1] + len)];
        commit(pasteBars(ed.part, cc, copyBars(ed.part, cc, sel[0], sel[1]), sel[1] + 1), (sel[1] + 1) * cc.beats);
        return;
      }
      case 'clear': commit(clearBars(ed.part, cc, sel[0], sel[1]), sel[0] * cc.beats); return;
      default:
    }
  }

  /** Klawiatura (wywoływana przez Pracownię, gdy edytor jest otwarty). */
  function key(e) {
    if (e.target.closest('input, select, textarea')) return;
    const cc = c(), k = e.key, ctrl = e.ctrlKey || e.metaKey;
    const stopE = () => e.preventDefault();
    if (k === 'Escape') { if (ed.sheet) { ed.sheet = null; render(); } else if (ed.sel) { ed.sel = null; render(); } return; }
    if (ctrl && (k === 'z' || k === 'Z')) { stopE(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && (k === 'y' || k === 'Y')) { stopE(); redo(); return; }
    if (ctrl && k === 'c') { stopE(); act('copy'); return; }
    if (ctrl && k === 'v') { stopE(); act('paste'); return; }
    if (ctrl && k === 'd') { stopE(); act('dup'); return; }
    if (ctrl) {
      if (k === 'ArrowRight' || k === 'ArrowLeft') {
        stopE();
        const b = barOf(cc, ed.t) + (k === 'ArrowRight' ? 1 : (near(ed.t, barOf(cc, ed.t) * cc.beats) ? -1 : 0));
        ed.t = Math.max(0, Math.min(cc.bars.length - 1, b)) * cc.beats; render();
      }
      return;
    }
    if (k === 'Enter') { stopE(); h.playing() ? h.stop() : h.play(); return; }
    if (k === ' ') { stopE(); act('next'); return; }
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      stopE();
      const was = barOf(cc, ed.t);
      ed.t = k === 'ArrowRight' ? nextT(ed.part, cc, ed.t, dflt()) : prevT(ed.part, ed.t, dflt());
      if (e.shiftKey) { const nb = barOf(cc, ed.t); const s0 = ed.sel || [was, was]; ed.sel = [Math.min(s0[0], nb), Math.max(s0[1], nb)]; }
      ed.buf = null; render(); return;
    }
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      stopE();
      const to = Math.max(0, Math.min(n - 1, ed.s + (k === 'ArrowUp' ? 1 : -1)));
      if (e.shiftKey) {
        const x = notesAt(ed.part, ed.t).find((o) => o.s === ed.s);
        const f = x ? x.m - cc.open[to] : -1;
        if (x && to !== ed.s && f >= (cc.capo || 0) && f <= 24 && !notesAt(ed.part, ed.t).some((o) => o.s === to)) {
          const p = placeNote(removeAt(ed.part, ed.t, ed.s), cc, { t: ed.t, s: to, f, m: x.m, d: x.d });
          const moved = p.notes.find((o) => near(o.t, ed.t) && o.s === to); if (x.tech) moved.tech = [...x.tech];
          ed.s = to; commit(p); return;
        }
      }
      ed.s = to; ed.buf = null; render(); return;
    }
    if (/^[0-9]$/.test(k)) {
      stopE();
      const now = Date.now();
      let txt = ed.buf && now - ed.buf.at < 700 ? ed.buf.txt + k : k;
      if (Number(txt) > 24) txt = k;
      ed.buf = { txt, at: now };
      const f = Number(txt) + (cc.capo || 0);
      const col = notesAt(ed.part, ed.t);
      const d = col.length ? Math.max(...col.map((x) => x.d)) : dflt();
      const old = col.find((x) => x.s === ed.s);
      const p = placeNote(ed.part, cc, { t: ed.t, s: ed.s, f, m: cc.open[ed.s] + f, d });
      if (old?.tech) p.notes.find((o) => near(o.t, ed.t) && o.s === ed.s).tech = [...old.tech];
      if (!h.playing()) previewNote(cc.open[ed.s] + f, store.settings.practice.volume, 'guitar');
      commit(p);
      return;
    }
    if (k === 'Delete' || k === 'Backspace') { stopE(); act('del'); return; }
    const lk = k.toLowerCase();
    if (lk === 'r') { stopE(); act('rest'); return; }
    if (lk === 'l') { stopE(); act('tie'); return; }
    if (lk === 't') { stopE(); act('tri'); return; }
    if (k === '.') { stopE(); act('dot'); return; }
    if (k === '+' || k === '=') { stopE(); lengthen(1); return; }
    if (k === '-') { stopE(); lengthen(-1); return; }
    const tq = TECH.find((x) => x.key === lk);
    if (tq && notesAt(ed.part, ed.t).length) { stopE(); act('tech', tq.k); }
  }

  return { render, key, load: (p) => { ed.t = 0; commit(structuredClone(p), 0); }, part: () => ({ ...ed.part, edited: true }), get dirty() { return ed.dirty; } };
}
