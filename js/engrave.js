// engrave.js — skład tabulatury do druku (A4, jak w płatnych wydaniach): tab z rytmem pod spodem,
// litery próbne sekcji, akordy nad tabem, diagramy chwytów, numery taktów, stopka z numerem strony.
// Czysta funkcja (bez DOM): dane utworu → tablica stron (SVG w milimetrach).

import { TECH } from './editor.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EPS = 1e-6;
export const f2 = (v) => Math.round(v * 100) / 100;

// strona i siatka (mm)
export const PAGE = { w: 210, h: 297, top: 15, bottom: 15, side: 14 };
export const CW = PAGE.w - 2 * PAGE.side;          // szerokość kolumny tekstu: 182 mm
export const PT = 0.3528;                          // 1 pt w mm
export const LINE = { str: 0.35 * PT, bar: 0.6 * PT, stem: 0.6 * PT, beam: 1.6 * PT, rule: 0.75 * PT };
const SP = 2.0;                             // odstęp strun w tabie
const CLEF = 7;                             // „TAB” na początku systemu
export const FONT = "'Plex', 'IBM Plex Sans', system-ui, sans-serif";
export const SERIF = "'Source Serif', 'Source Serif 4', Georgia, serif";
export const INK = '#141210', MUTED = '#6b655c', ACCENT = '#c8361d';

/** Wartości rytmiczne (w ćwierćnutach), które da się zapisać jedną nutą: cała … szesnastka, z kropką. */
const VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25];
/** Rozkład długości na zapisywalne wartości (z łukami) – w obrębie miary, od największej. */
export function splitValue(q) {
  const out = [];
  let left = q;
  while (left > EPS) {
    const v = VALUES.find((x) => x <= left + EPS) ?? left;
    out.push(v); left -= v;
    if (out.length > 16) break;
  }
  return out;
}

/**
 * Takty sekcji jako zdarzenia: { q (czas w ćwierćnutach od początku taktu), v (wartość), notes:[{s,f,tied}] | null (pauza) }.
 * Dźwięki przechodzące przez kreskę taktową dzielą się na dwa – drugi to kontynuacja w nawiasie.
 */
export function measures(ctx, part) {
  const unit = ctx.compound ? 0.5 : 1;                 // ćwierćnuty na jedno uderzenie sekcji
  const barQ = ctx.beats * unit;
  const bars = [];
  const notes = (part?.notes || []).map((n) => ({ t: n.t * unit, d: n.d * unit, s: n.s, f: n.f - (ctx.capo || 0), tech: n.tech || null }));
  for (let b = 0; b < ctx.bars.length; b++) {
    const b0 = b * barQ, b1 = b0 + barQ;
    // kawałki dźwięków w tym takcie
    const pieces = [];
    for (const n of notes) {
      const a = Math.max(n.t, b0), z = Math.min(n.t + n.d, b1);
      if (z - a > EPS) pieces.push({ t: a - b0, d: z - a, s: n.s, f: n.f, tied: n.t < b0 - EPS, tech: n.t < b0 - EPS ? null : n.tech });
    }
    // grupy po czasie rozpoczęcia (współbrzmienie = jedna kolumna)
    const byT = new Map();
    for (const p of pieces) { const k = p.t.toFixed(4); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(p); }
    const onsets = [...byT.values()].sort((x, y) => x[0].t - y[0].t);
    const ev = [];
    let cur = 0;
    const pushRest = (from, to) => { let q = from; for (const v of splitValue(to - from)) { ev.push({ q, v, notes: null }); q += v; } };
    onsets.forEach((g, i) => {
      const t = g[0].t;
      if (t > cur + EPS) pushRest(cur, t);
      const next = i + 1 < onsets.length ? onsets[i + 1][0].t : barQ;
      const d = Math.min(Math.max(...g.map((p) => p.d)), next - t);
      let q = t;
      splitValue(d).forEach((v, k) => {
        ev.push({ q, v, notes: g.map((p) => ({ s: p.s, f: p.f, tied: p.tied || k > 0, ...(p.tech && !p.tied && k === 0 ? { tech: p.tech } : {}) })) });
        q += v;
      });
      cur = t + d;
    });
    if (cur < barQ - EPS) pushRest(cur, barQ);
    bars.push({ ev, chords: [] });
  }
  return { bars, barQ };
}

/** Szerokość naturalna zdarzenia (mm): krótkie wartości ciasno, długie luźniej. */
const evW = (v) => 4.4 + 3.1 * Math.sqrt(v);
const chW = (name) => String(name).length * 1.95 + 1.6;   // nazwa akordu 9 pt + odstęp
/** Pozycje nazw akordów w takcie (przy skali 1): pod dźwiękiem, ale nigdy na sobie. */
function chordXs(bar, k = 1) {
  const xs = []; let cx = 2.6 * k;
  for (const e of bar.ev) { xs.push(cx + 1.2); cx += evW(e.v) * k; }
  const at = (q) => {
    for (let i = 0; i < bar.ev.length; i++) if (Math.abs(bar.ev[i].q - q) < 1e-3) return xs[i];
    const i = bar.ev.findIndex((e) => e.q > q); if (i <= 0) return xs[0] ?? 2.6 * k;
    const a = bar.ev[i - 1], b = bar.ev[i];
    return xs[i - 1] + ((q - a.q) / (b.q - a.q)) * (xs[i] - xs[i - 1]);
  };
  let end = -Infinity;
  return bar.chords.map((c) => { const x = Math.max(at(c.q) - 1.2, end); end = x + chW(c.name); return x; });
}
const barNatural = (bar) => {
  const ev = 2.6 + bar.ev.reduce((a, e) => a + evW(e.v), 0) + 1.2;
  const cx = chordXs(bar); const last = bar.chords.length ? cx[cx.length - 1] + chW(bar.chords[bar.chords.length - 1].name) : 0;
  return Math.max(ev, last);
};

/** Diagram chwytu do druku: 6 strun × 4 progi, kropki, puste i tłumione struny, próg bazowy. */
function chordDiagram(x, y, name, shape, strings) {
  const sw = 2.1, fh = 2.5, rows = 4, w = sw * (strings - 1);
  let g = `<text x="${f2(x + w / 2)}" y="${f2(y)}" font-family="${FONT}" font-weight="600" font-size="${f2(8 * PT)}" text-anchor="middle" fill="${INK}">${esc(name)}</text>`;
  const top = y + 3.6;
  if (!shape) return g + `<text x="${f2(x + w / 2)}" y="${f2(top + 5)}" font-family="${FONT}" font-size="${f2(6 * PT)}" text-anchor="middle" fill="${MUTED}">—</text>`;
  const base = shape.base || 1;
  for (let r = 0; r <= rows; r++) g += `<line x1="${f2(x)}" x2="${f2(x + w)}" y1="${f2(top + r * fh)}" y2="${f2(top + r * fh)}" stroke="${INK}" stroke-width="${r === 0 && base === 1 ? f2(1.5 * PT) : f2(0.4 * PT)}"/>`;
  for (let s = 0; s < strings; s++) g += `<line x1="${f2(x + s * sw)}" x2="${f2(x + s * sw)}" y1="${f2(top)}" y2="${f2(top + rows * fh)}" stroke="${INK}" stroke-width="${f2(0.4 * PT)}"/>`;
  if (base > 1) g += `<text x="${f2(x - 1)}" y="${f2(top + fh * 0.75)}" font-family="${FONT}" font-size="${f2(6 * PT)}" text-anchor="end" fill="${INK}">${base}</text>`;
  if (shape.barre) {
    const yb = top + (shape.barre.fret - base + 0.5) * fh;
    g += `<line x1="${f2(x + shape.barre.from * sw)}" x2="${f2(x + shape.barre.to * sw)}" y1="${f2(yb)}" y2="${f2(yb)}" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>`;
  }
  shape.frets.forEach((fr, s) => {
    const cx = x + s * sw;
    if (fr < 0) g += `<text x="${f2(cx)}" y="${f2(top - 0.7)}" font-family="${FONT}" font-size="${f2(6 * PT)}" text-anchor="middle" fill="${INK}">×</text>`;
    else if (fr === 0) g += `<circle cx="${f2(cx)}" cy="${f2(top - 1.3)}" r="0.6" fill="none" stroke="${INK}" stroke-width="${f2(0.4 * PT)}"/>`;
    else if (!(shape.barre && fr === shape.barre.fret && s >= Math.min(shape.barre.from, shape.barre.to) && s <= Math.max(shape.barre.from, shape.barre.to))) {
      g += `<circle cx="${f2(cx)}" cy="${f2(top + (fr - base + 0.5) * fh)}" r="0.8" fill="${INK}"/>`;
    }
  });
  return g;
}

/** Glif pauzy w strefie rytmu (y0 – górna krawędź strefy laseczek). */
function restGlyph(x, y0, v) {
  const s = `stroke="${INK}" stroke-width="${f2(LINE.stem * 1.6)}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  const dot = [3, 1.5, 0.75].includes(v) ? `<circle cx="${f2(x + 1.5)}" cy="${f2(y0 + 3.2)}" r="0.32" fill="${INK}"/>` : '';
  const base = v >= 3 ? 4 : v >= 1.5 ? 2 : v >= 0.75 ? 1 : v >= 0.375 ? 0.5 : 0.25;
  if (base === 4) return `<rect x="${f2(x - 1)}" y="${f2(y0 + 2)}" width="2" height="0.8" fill="${INK}"/>` + dot;
  if (base === 2) return `<rect x="${f2(x - 1)}" y="${f2(y0 + 2.6)}" width="2" height="0.8" fill="${INK}"/>` + dot;
  if (base === 1) return `<path d="M${f2(x - 0.4)} ${f2(y0 + 0.6)} l0.9 1.1 -0.9 1.1 0.9 1.2 M${f2(x + 0.5)} ${f2(y0 + 4)} c-0.9 -0.4 -1.5 0.2 -0.6 1" ${s}/>` + dot;
  const flag = (yy) => `<circle cx="${f2(x - 0.5)}" cy="${f2(yy)}" r="0.38" fill="${INK}"/><path d="M${f2(x - 0.4)} ${f2(yy + 0.3)} q0.6 0.1 1 -0.6" ${s}/>`;
  return `<path d="M${f2(x + 0.6)} ${f2(y0 + 1.3)} L${f2(x - 0.3)} ${f2(y0 + 4.6)}" ${s}/>` + flag(y0 + 1.6) + (base === 0.25 ? flag(y0 + 2.9) : '') + dot;
}

/**
 * Skład całego opracowania na strony A4.
 * doc: { title, artist, part: 'Gitara 2', by, params: [..], form, strings, chords: [{ name, shape }], footer,
 *        sections: [{ name, reps, ctx, part, chordNames }] }
 */
export function engrave(doc) {
  const strings = doc.strings || 6;
  const tabH = SP * (strings - 1);
  // ── systemy: sekcja zaczyna nowy system, najwyżej 4 takty w systemie ──
  const systems = [];
  let barNo = 1;
  doc.sections.forEach((sec, si) => {
    const { bars, barQ } = measures(sec.ctx, sec.part);
    // akordy: początek każdego akordu w takcie (czas w ćwierćnutach)
    const unit = sec.ctx.compound ? 0.5 : 1;
    let t = 0;
    sec.ctx.bars.forEach((bar, b) => {
      const base = Math.floor(sec.ctx.beats / bar.length);
      bar.forEach((ci, j) => {
        const d = Math.max(1, base + (j === 0 ? sec.ctx.beats - base * bar.length : 0));
        bars[b].chords.push({ q: (t - b * sec.ctx.beats) * unit, name: sec.chordNames[ci] ?? '' });
        t += d;
      });
    });
    const avail = CW - CLEF;
    for (let i = 0; i < bars.length;) {
      const row = [];
      let nat = 0;
      while (i < bars.length && row.length < 4 && (row.length === 0 || nat + barNatural(bars[i]) <= avail)) { nat += barNatural(bars[i]); row.push(bars[i]); i++; }
      systems.push({ sec, si, bars: row, first: row === null ? false : systems.length === 0 || systems[systems.length - 1].si !== si, last: i >= bars.length, barNo, barQ, nat });
      barNo += row.length;
    }
  });
  const sysH = (s) => (s.first ? 7 : 0) + 4.5 + tabH + 9.5;
  return assemble(doc, systems, sysH, system, strings);

  function system(S, y0) {
    let g = sectionHead(S, y0);
    const L = PAGE.side;
    let y = y0 + (S.first ? 7 : 0);
    const chordY = y + 3.2, tabTop = y + 4.5, tabBot = tabTop + tabH, rz = tabBot + 1.2;
    const x0 = L + CLEF, avail = CW - CLEF;
    // takty: wyjustowane do pełnej szerokości, gdy system jest pełny; krótszy ostatni – naturalnie, bez rozciągania
    const full = S.bars.length >= 4 || S.nat > avail * 0.72;
    const k = full ? avail / S.nat : Math.min(1.35, avail / S.nat);
    const width = S.nat * k;
    // struny
    for (let s = 0; s < strings; s++) g += `<line x1="${L}" x2="${f2(x0 + width)}" y1="${f2(tabTop + s * SP)}" y2="${f2(tabTop + s * SP)}" stroke="${INK}" stroke-width="${f2(LINE.str)}"/>`;
    // „TAB” pionowo i kreska otwierająca
    ['T', 'A', 'B'].forEach((ch, i) => { g += `<text x="${L + 2.6}" y="${f2(tabTop + 2.9 + i * 3.1)}" font-family="${FONT}" font-weight="600" font-size="${f2(8.5 * PT)}" text-anchor="middle" fill="${INK}">${ch}</text>`; });
    g += `<line x1="${L}" x2="${L}" y1="${f2(tabTop)}" y2="${f2(tabBot)}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
    // numer taktu nad początkiem systemu
    g += `<text x="${L}" y="${f2(tabTop - 1.2)}" font-family="${FONT}" font-style="italic" font-size="${f2(6.5 * PT)}" fill="${MUTED}">${S.barNo}</text>`;
    let x = x0;
    S.bars.forEach((bar, bi) => {
      const bw = barNatural(bar) * k;
      const pad = 2.6 * k;
      // pozycje zdarzeń (środek kolumny)
      const xs = [];
      let cx = x + pad;
      for (const e of bar.ev) { const w = evW(e.v) * k; xs.push(cx + 1.2); cx += w; }
      // akordy nad tabem
      const cxs = chordXs(bar, k);
      bar.chords.forEach((c, ci) => { g += `<text x="${f2(x + cxs[ci])}" y="${f2(chordY)}" font-family="${FONT}" font-weight="600" font-size="${f2(9 * PT)}" fill="${INK}">${esc(c.name)}</text>`; });
      // dźwięki: cyfry z białym tłem (linia struny nie przecina cyfry)
      bar.ev.forEach((e, i) => {
        if (!e.notes) return;
        for (const n of e.notes) {
          const yy = tabTop + (strings - 1 - n.s) * SP;
          const txt = n.tied ? `(${n.f})` : n.tech?.includes('x') ? '×' : n.tech?.includes('gh') ? `(${n.f})` : String(n.f);
          const w = 1.55 * txt.length + 0.3;
          // półnuta i cała: cyfra w kółku (jak w „rhythm tab” Hal Leonard)
          if (e.v >= 2 - EPS) g += `<ellipse cx="${f2(xs[i])}" cy="${f2(yy)}" rx="${f2(w / 2 + 0.3)}" ry="1.12" fill="#fff" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
          else g += `<rect x="${f2(xs[i] - w / 2)}" y="${f2(yy - 1.05)}" width="${f2(w)}" height="2.1" fill="#fff"/>`;
          g += ``
            + `<text x="${f2(xs[i])}" y="${f2(yy + 0.97)}" font-family="${FONT}" font-weight="600" font-size="${f2(7.8 * PT)}" text-anchor="middle" fill="${INK}">${txt}</text>`;
        }
      });
      // techniki: łuki H/P, slide, bend, vibrato; P.M. i let ring pod rytmem
      bar.ev.forEach((e, i) => {
        if (!e.notes) return;
        for (const n of e.notes) {
          if (!n.tech) continue;
          const yy = tabTop + (strings - 1 - n.s) * SP, xx = xs[i];
          const j = bar.ev.findIndex((o, k) => k > i && o.notes?.some((m) => m.s === n.s));
          const nx = j > 0 ? xs[j] : xx + 4;
          const sw = `fill="none" stroke="${INK}" stroke-width="${f2(LINE.bar)}"`;
          if (n.tech.includes('h') || n.tech.includes('p')) {
            g += `<path d="M${f2(xx + 0.9)} ${f2(yy - 1.2)} Q${f2((xx + nx) / 2)} ${f2(yy - 3.2)} ${f2(nx - 0.9)} ${f2(yy - 1.2)}" ${sw}/>`
              + `<text x="${f2((xx + nx) / 2)}" y="${f2(yy - 2.9)}" font-family="${FONT}" font-size="${f2(6 * PT)}" text-anchor="middle" fill="${INK}">${n.tech.includes('h') ? 'H' : 'P'}</text>`;
          }
          if (n.tech.includes('s')) g += `<line x1="${f2(xx + 1.2)}" y1="${f2(yy + 0.7)}" x2="${f2(nx - 1.2)}" y2="${f2(yy - 0.7)}" ${sw}/>`;
          if (n.tech.includes('b')) g += `<path d="M${f2(xx + 1)} ${f2(yy)} q1.4 0 1.4 -3" ${sw}/><path d="M${f2(xx + 1.8)} ${f2(yy - 2.8)} l0.6 -0.9 0.6 0.9z" fill="${INK}"/>`;
          if (n.tech.includes('v')) g += `<path d="M${f2(xx + 1.1)} ${f2(yy - 0.8)} q0.35 -0.5 0.7 0 t0.7 0 t0.7 0" ${sw}/>`;
          const lbl = n.tech.includes('pm') ? 'P.M.' : n.tech.includes('lr') ? 'let ring' : null;
          if (lbl) g += `<text x="${f2(xx - 1)}" y="${f2(rz + 7.6)}" font-family="${FONT}" font-style="italic" font-size="${f2(6.5 * PT)}" fill="${INK}">${lbl}</text>`;
        }
      });
      // rytm pod tabem: laseczki, belki w obrębie miary, chorągiewki, kropki, pauzy
      const group = sec(S) ? 1.5 : 1;
      const beamable = (e) => e.notes && e.v < 1 - EPS;
      let run = [];
      const flush = () => {
        if (run.length === 1) {
          const i = run[0], e = bar.ev[i], xx = xs[i];
          const n = e.v <= 0.25 + EPS || Math.abs(e.v - 0.375) < EPS ? 2 : 1;
          for (let j = 0; j < n; j++) g += `<path d="M${f2(xx)} ${f2(rz + 5 - j * 1.1)} q1.6 -0.6 1.7 -2.2" fill="none" stroke="${INK}" stroke-width="${f2(LINE.stem * 1.4)}"/>`;
        } else if (run.length > 1) {
          const a = xs[run[0]], z = xs[run[run.length - 1]];
          g += `<rect x="${f2(a - LINE.stem / 2)}" y="${f2(rz + 5 - LINE.beam)}" width="${f2(z - a + LINE.stem)}" height="${f2(LINE.beam)}" fill="${INK}"/>`;
          // druga belka dla szesnastek (fragmenty między sąsiednimi szesnastkami; samotna – krótka)
          run.forEach((i, j) => {
            if (bar.ev[i].v > 0.25 + EPS) return;
            const nb = run[j + 1] !== undefined && bar.ev[run[j + 1]].v <= 0.25 + EPS;
            const pv = run[j - 1] !== undefined && bar.ev[run[j - 1]].v <= 0.25 + EPS;
            if (nb) g += `<rect x="${f2(xs[i] - LINE.stem / 2)}" y="${f2(rz + 5 - LINE.beam * 2 - 0.45)}" width="${f2(xs[run[j + 1]] - xs[i] + LINE.stem)}" height="${f2(LINE.beam)}" fill="${INK}"/>`;
            else if (!pv) { const dir = run[j + 1] !== undefined ? 1 : -1; g += `<rect x="${f2(dir > 0 ? xs[i] : xs[i] - 1.6)}" y="${f2(rz + 5 - LINE.beam * 2 - 0.45)}" width="1.6" height="${f2(LINE.beam)}" fill="${INK}"/>`; }
          });
        }
        run = [];
      };
      bar.ev.forEach((e, i) => {
        const xx = xs[i];
        if (!e.notes) { flush(); g += restGlyph(xx, rz, e.v); return; }
        // laseczka: cała – bez, półnuta – krótka, reszta – pełna
        if (e.v < 4 - EPS) g += `<line x1="${f2(xx)}" x2="${f2(xx)}" y1="${f2(rz)}" y2="${f2(rz + 5)}" stroke="${INK}" stroke-width="${f2(LINE.stem)}"/>`;
        if ([3, 1.5, 0.75].some((v) => Math.abs(e.v - v) < EPS)) g += `<circle cx="${f2(xx + 1.1)}" cy="${f2(rz + 4.6)}" r="0.3" fill="${INK}"/>`;
        if (beamable(e)) {
          const prev = run[run.length - 1];
          if (prev !== undefined && Math.floor((e.q + EPS) / group) !== Math.floor((bar.ev[prev].q + EPS) / group)) flush();
          if (run.length && run[run.length - 1] !== i - 1) flush();
          run.push(i);
        } else flush();
      });
      flush();
      x += bw;
      // kreska taktowa; koniec sekcji – podwójna, koniec utworu – zamknięcie
      const endSec = S.last && bi === S.bars.length - 1;
      const endAll = endSec && S.si === doc.sections.length - 1;
      if (endAll) g += `<line x1="${f2(x - 1)}" x2="${f2(x - 1)}" y1="${f2(tabTop)}" y2="${f2(tabBot)}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/><rect x="${f2(x - 0.6)}" y="${f2(tabTop)}" width="0.6" height="${f2(tabH)}" fill="${INK}"/>`;
      else if (endSec) g += `<line x1="${f2(x - 0.7)}" x2="${f2(x - 0.7)}" y1="${f2(tabTop)}" y2="${f2(tabBot)}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/><line x1="${f2(x)}" x2="${f2(x)}" y1="${f2(tabTop)}" y2="${f2(tabBot)}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
      else g += `<line x1="${f2(x)}" x2="${f2(x)}" y1="${f2(tabTop)}" y2="${f2(tabBot)}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
    });
    return g;
  }
  function sec(S) { return !!S.sec.ctx.compound; }
}

/** Wspólny skład stron A4: nagłówek utworu, forma, legenda, diagramy chwytów, systemy, stopka. */
export function assemble(doc, systems, sysH, system, strings = 6) {
  const GAP = doc.gap ?? 7.5;
  const pages = [];
  // forma utworu: zawijana na granicy sekcji (ok. 120 znaków w wierszu)
  const formLines = [];
  for (const part of String(doc.form || '').split(' – ').filter(Boolean)) {
    const last = formLines[formLines.length - 1];
    if (last !== undefined && (last + ' – ' + part).length <= 118) formLines[formLines.length - 1] = last + ' – ' + part; else formLines.push(part);
  }
  // znaki użytych technik – legenda pod formą (tylko te, które są w partii)
  const used = TECH.filter((t) => doc.sections.some((sec) => (sec.part?.notes || []).some((n) => n.tech?.includes(t.k))));
  const legend = used.length ? `Znaki: ${used.map((t) => `${t.k === 'v' ? '∿' : t.k === 'b' ? '↑' : t.sign} ${t.name}`).join('  ·  ')}` : '';
  const extra = Math.max(0, formLines.length - 1) * 3.4 + (legend ? 3.4 : 0);
  const firstTop = PAGE.top + 35 + extra + (doc.chords.length ? Math.ceil(doc.chords.length / 12) * 17 : 0);
  const restTop = PAGE.top + 10;
  const bottom = PAGE.h - PAGE.bottom - 7;
  let page = { sys: [], top: firstTop }, y = firstTop;
  for (const s of systems) {
    const h = sysH(s);
    // nagłówek sekcji nie zostaje sam na dole strony: sekcja z jednym systemem albo jej pierwszy system razem z następnym
    if (y + h > bottom && page.sys.length) { pages.push(page); page = { sys: [], top: restTop }; y = restTop; }
    page.sys.push({ s, y }); y += h + GAP;
  }
  pages.push(page);

  const total = pages.length;
  return pages.map((pg, pi) => {
    let g = '';
    const L = PAGE.side, R = PAGE.w - PAGE.side;
    if (pi === 0) {
      g += `<text x="${L}" y="${PAGE.top + 8.5}" font-family="${SERIF}" font-weight="600" font-size="${f2(27 * PT)}" fill="${INK}">${esc(doc.title)}</text>`;
      if (doc.artist) g += `<text x="${R}" y="${PAGE.top + 8.5}" font-family="${FONT}" font-size="${f2(10 * PT)}" text-anchor="end" fill="${INK}">${esc(doc.artist)}</text>`;
      g += `<text x="${L}" y="${PAGE.top + 15}" font-family="${FONT}" font-weight="500" font-size="${f2(10 * PT)}" fill="${INK}">${esc(doc.part)}${doc.by ? ` – opracowanie: ${esc(doc.by)}` : ' – opracowanie'}</text>`;
      g += `<text x="${L}" y="${PAGE.top + 20.5}" font-family="${FONT}" font-size="${f2(8.5 * PT)}" fill="${INK}">${doc.params.map((p) => esc(p).replace('♩', `<tspan font-family="'Noto Music', 'Segoe UI Symbol', ${SERIF}">♩</tspan>`)).join('<tspan fill="' + MUTED + '">  ·  </tspan>')}</text>`;
      formLines.forEach((ln, i) => { g += `<text x="${L}" y="${f2(PAGE.top + 25 + i * 3.4)}" font-family="${FONT}" font-size="${f2(7.5 * PT)}" fill="${MUTED}">${esc(ln)}</text>`; });
      if (legend) g += `<text x="${L}" y="${f2(PAGE.top + 25 + formLines.length * 3.4)}" font-family="${FONT}" font-size="${f2(7.5 * PT)}" fill="${INK}">${esc(legend)}</text>`;
      const ry = PAGE.top + 28 + (formLines.length - 1) * 3.4 + (legend ? 3.4 : 0);
      g += `<line x1="${L}" x2="${R}" y1="${f2(ry)}" y2="${f2(ry)}" stroke="${ACCENT}" stroke-width="${f2(LINE.rule)}"/>`;
      doc.chords.forEach((c, i) => {
        const col = i % 12, row = Math.floor(i / 12);
        g += chordDiagram(L + 2 + col * 15.1, PAGE.top + 35 + extra + row * 17, c.name, c.shape, strings);
      });
    } else {
      g += `<text x="${L}" y="${PAGE.top + 3}" font-family="${SERIF}" font-weight="600" font-size="${f2(9 * PT)}" fill="${INK}">${esc(doc.title)}</text>`
        + `<text x="${R}" y="${PAGE.top + 3}" font-family="${FONT}" font-size="${f2(8 * PT)}" text-anchor="end" fill="${MUTED}">${esc(doc.part)}</text>`
        + `<line x1="${L}" x2="${R}" y1="${PAGE.top + 5}" y2="${PAGE.top + 5}" stroke="${INK}" stroke-width="${f2(0.4 * PT)}"/>`;
    }
    for (const { s, y: sy } of pg.sys) g += system(s, sy);
    // stopka
    const fy = PAGE.h - PAGE.bottom + 4;
    g += `<text x="${L}" y="${fy}" font-family="${FONT}" font-size="${f2(7 * PT)}" fill="${MUTED}">${esc(doc.footer || '')}</text>`
      + `<text x="${PAGE.w / 2}" y="${fy}" font-family="${FONT}" font-size="${f2(7 * PT)}" text-anchor="middle" fill="${MUTED}">Opracowanie własne – do użytku w zespole</text>`
      + `<text x="${R}" y="${fy}" font-family="${FONT}" font-size="${f2(7 * PT)}" text-anchor="end" fill="${MUTED}">${pi + 1} / ${total}</text>`;
    return `<svg class="pr-sheet" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE.w} ${PAGE.h}" width="${PAGE.w}mm" height="${PAGE.h}mm">${g}</svg>`;
  });

}

/** Litera próbna w ramce + nazwa sekcji i liczba powtórzeń (pierwszy system sekcji). */
export function sectionHead(S, y) {
  if (!S.first) return '';
  const L = PAGE.side, letter = String.fromCharCode(65 + (S.si % 26));
  return `<rect x="${L}" y="${f2(y)}" width="5" height="5" fill="none" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`
    + `<text x="${L + 2.5}" y="${f2(y + 3.85)}" font-family="${FONT}" font-weight="600" font-size="${f2(10 * PT)}" text-anchor="middle" fill="${ACCENT}">${letter}</text>`
    + `<text x="${L + 7}" y="${f2(y + 3.85)}" font-family="${FONT}" font-weight="600" font-size="${f2(9 * PT)}" fill="${INK}">${esc(S.sec.name)}`
    + (S.sec.reps > 1 ? `<tspan font-weight="400" fill="${MUTED}">  ×${S.sec.reps} w utworze</tspan>` : '') + '</text>';
}
