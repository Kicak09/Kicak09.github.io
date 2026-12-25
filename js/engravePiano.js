// engravePiano.js — partia pianina do druku: system fortepianowy (klucz wiolinowy i basowy), akordy nad pięciolinią,
// znaki przykluczowe, metrum, główki, laseczki, belki, chorągiewki, pauzy, łuki przez kreskę taktową.
// Czysta funkcja (bez DOM). Strony A4 składa wspólne assemble() z engrave.js.

import { assemble, sectionHead, splitValue, PAGE, CW, PT, LINE, FONT, SERIF, INK, f2, esc } from './engrave.js';

const EPS = 1e-6;
const SP = 1.75;                 // odstęp linii pięciolinii (mm)
const STAFF = SP * 4;
const GAPS = 10.5;               // odstęp pięciolinii wiolinowej i basowej
const HEAD = 3.4;                // początek systemu: klamra, klucze
const BLACK = new Set([1, 3, 6, 8, 10]);
const LET = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
const pcOf = (m) => ((m % 12) + 12) % 12;
// obrysy kluczy z czcionki Bravura (© Steinberg Media Technologies GmbH, SIL Open Font License 1.1),
// w odstępach pięciolinii; początek – linia G / F
const G_CLEF = 'M2.096 1.452C2.228 1.452 2.38 1.44 2.496 1.416C2.556 1.404 2.568 1.4 2.58 1.468C2.648 1.856 2.736 2.356 2.736 2.628C2.736 3.48 2.16 3.584 1.82 3.584C1.508 3.584 1.36 3.492 1.36 3.416C1.36 3.376 1.412 3.36 1.544 3.316C1.724 3.264 1.928 3.112 1.928 2.776C1.928 2.46 1.728 2.188 1.376 2.188C0.992 2.188 0.76 2.496 0.76 2.852C0.76 3.224 0.984 3.792 1.856 3.792C2.24 3.792 2.988 3.616 2.988 2.64C2.988 2.308 2.884 1.764 2.824 1.404C2.812 1.336 2.816 1.344 2.896 1.308C3.48 1.076 3.864 0.588 3.864 -0.064C3.864 -0.8 3.324 -1.452 2.476 -1.452C2.328 -1.452 2.328 -1.452 2.308 -1.556L2.164 -2.392C2.156 -2.46 2.164 -2.464 2.2 -2.5C2.824 -3.08 3.296 -3.812 3.296 -4.696C3.296 -5.196 3.156 -5.692 2.92 -6.036C2.832 -6.164 2.684 -6.324 2.62 -6.324C2.54 -6.324 2.36 -6.176 2.248 -6.048C1.82 -5.576 1.68 -4.856 1.68 -4.256C1.68 -3.924 1.724 -3.548 1.764 -3.312C1.776 -3.244 1.78 -3.232 1.712 -3.172C0.88 -2.488 0 -1.664 0 -0.5C0 0.5 0.684 1.452 2.096 1.452ZM0.46 -0.116C0.46 -0.456 0.52 -0.912 0.996 -1.452C1.344 -1.836 1.608 -2.052 1.876 -2.268C1.936 -2.316 1.948 -2.308 1.96 -2.248L2.08 -1.508C2.096 -1.4 2.096 -1.404 1.992 -1.372C1.488 -1.2 1.156 -0.744 1.156 -0.252C1.156 0.264 1.428 0.632 1.82 0.768C1.868 0.784 1.936 0.8 1.976 0.8C2.02 0.8 2.044 0.772 2.044 0.736C2.044 0.696 2 0.68 1.96 0.664C1.716 0.56 1.544 0.312 1.544 0.048C1.544 -0.284 1.768 -0.528 2.12 -0.628C2.212 -0.652 2.224 -0.644 2.236 -0.58L2.524 1.136C2.536 1.2 2.528 1.2 2.444 1.216C2.352 1.232 2.236 1.244 2.12 1.244C1.112 1.244 0.46 0.684 0.46 -0.116ZM2.708 -5.432C2.896 -5.432 3.052 -5.276 3.052 -4.96C3.052 -4.32 2.504 -3.8 2.052 -3.404C2.012 -3.368 1.988 -3.376 1.976 -3.452C1.952 -3.6 1.94 -3.796 1.94 -3.98C1.94 -4.88 2.356 -5.432 2.708 -5.432ZM2.54 -0.672C3.008 -0.632 3.392 -0.24 3.392 0.264C3.392 0.628 3.172 0.92 2.852 1.084C2.784 1.116 2.772 1.116 2.76 1.048L2.476 -0.592C2.464 -0.664 2.472 -0.68 2.54 -0.672Z';
const F_CLEF = 'M0.048 3.656C0.076 3.656 0.108 3.648 0.144 3.628C1.56 2.936 3.06 1.912 3.06 0.16C3.06 -0.84 2.448 -1.508 1.452 -1.508C0.448 -1.508 0 -0.776 0 -0.224C0 0.236 0.24 0.632 0.708 0.632C1.072 0.632 1.32 0.38 1.32 0.024C1.32 -0.344 1.048 -0.576 0.768 -0.576C0.612 -0.576 0.552 -0.536 0.48 -0.536C0.404 -0.536 0.384 -0.58 0.384 -0.64C0.384 -0.868 0.732 -1.292 1.32 -1.292C1.928 -1.292 2.196 -0.692 2.196 0.212C2.196 1.82 1.4 2.72 0.056 3.484C0.004 3.512 -0.028 3.544 -0.028 3.588C-0.028 3.624 -0.004 3.656 0.048 3.656ZM3.624 -0.404C3.8 -0.404 3.94 -0.54 3.94 -0.72C3.94 -0.9 3.8 -1.036 3.624 -1.036C3.444 -1.036 3.308 -0.9 3.308 -0.72C3.308 -0.54 3.444 -0.404 3.624 -0.404ZM3.628 1.032C3.808 1.032 3.94 0.9 3.94 0.72C3.94 0.54 3.808 0.408 3.628 0.408C3.452 0.408 3.316 0.54 3.316 0.72C3.316 0.9 3.452 1.032 3.628 1.032Z';

/** Zapis wysokości: krok diatoniczny (C4 = 28), litera i znak (−1 ♭, 0, +1 ♯) – bemole w tonacjach bemolowych. */
function speller(flats) {
  return (m) => {
    const pc = pcOf(m), oct = Math.floor(m / 12) - 1;
    let li = NAT.indexOf(pc), acc = 0;
    if (li < 0) { if (flats) { li = NAT.indexOf(pc + 1); acc = -1; } else { li = NAT.indexOf(pc - 1); acc = 1; } }
    return { step: oct * 7 + li, letter: LET[li], acc };
  };
}

/**
 * Takty jednej ręki jako zdarzenia: { q, v, ms: [midi] | null (pauza), tieIn, tieOut }.
 * Kolumny (dźwięki z tym samym początkiem) trwają do następnej kolumny; długości dzielone na zapisywalne wartości z łukami.
 */
export function handMeasures(ctx, part, h) {
  const unit = ctx.compound ? 0.5 : 1, barQ = ctx.beats * unit;
  const ns = (part?.notes || []).filter((n) => n.h === h).map((n) => ({ t: n.t * unit, d: n.d * unit, m: n.m }));
  const ts = [...new Set(ns.map((n) => +n.t.toFixed(4)))].sort((a, b) => a - b);
  const total = ctx.bars.length * barQ;
  const cols = ts.map((t, i) => {
    const col = ns.filter((n) => Math.abs(n.t - t) < 1e-3);
    const end = Math.min(Math.max(...col.map((n) => n.t + n.d)), ts[i + 1] ?? total, total);
    return { t, end, ms: [...new Set(col.map((n) => n.m))].sort((a, b) => a - b) };
  });
  const bars = [];
  for (let b = 0; b < ctx.bars.length; b++) {
    const b0 = b * barQ, b1 = b0 + barQ, ev = [];
    let cur = b0;
    const rest = (from, to) => { let q = from; for (const v of splitValue(to - from)) { ev.push({ q: q - b0, v, ms: null }); q += v; } };
    for (const c of cols) {
      const a = Math.max(c.t, b0), z = Math.min(c.end, b1);
      if (z - a <= EPS) continue;
      if (a > cur + EPS) rest(cur, a);
      const vs = splitValue(z - a);
      let q = a;
      vs.forEach((v, i) => {
        ev.push({ q: q - b0, v, ms: c.ms, tieIn: i > 0 || c.t < b0 - EPS, tieOut: i < vs.length - 1 || c.end > b1 + EPS });
        q += v;
      });
      cur = z;
    }
    if (cur < b1 - EPS) {
      if (cur <= b0 + EPS) ev.push({ q: 0, v: barQ, ms: null, whole: true });
      else rest(cur, b1);
    }
    bars.push({ ev, barQ });
  }
  return bars;
}

/** Szerokość kolumny czasu w zależności od długości do następnego wejścia (ćwierćnuty). */
const colW = (dq) => 3.3 + 4.4 * Math.sqrt(Math.max(0.25, dq));

/** Wspólna oś taktu dla obu rąk: wejścia (q) obu pięciolinii i akordów, z szerokościami. */
function barAxis(rb, lb, chords, barQ) {
  const qs = [...new Set([...rb.ev, ...lb.ev].filter((e) => !e.whole).map((e) => +e.q.toFixed(4)).concat(chords.map((c) => +c.q.toFixed(4))))].sort((a, b) => a - b);
  if (!qs.length || qs[0] > EPS) qs.unshift(0);
  const ws = qs.map((q, i) => colW((qs[i + 1] ?? barQ) - q));
  const acc = (q) => [...rb.ev, ...lb.ev].some((e) => Math.abs(e.q - q) < 1e-3 && e.acc);
  return { qs, ws: ws.map((w, i) => w + (acc(qs[i]) ? 1.6 : 0)) };
}

/**
 * Skład partii pianina.
 * doc: { title, artist, part: 'Pianino', by, params, form, footer, key, sections: [{ name, reps, ctx, part, chordNames }] }
 */
export function engravePiano(doc) {
  const flats = !!doc.flats, spell = speller(flats);
  const sigL = (flats ? 'BEADGCF' : 'FCGDAEB').slice(0, doc.sigCount || 0);
  const keyAcc = (letter) => (sigL.includes(letter) ? (flats ? -1 : 1) : 0);
  const SIGW = sigL.length * 1.45;

  const systems = [];
  let barNo = 1;
  doc.sections.forEach((sec, si) => {
    const R = handMeasures(sec.ctx, sec.part, 'r'), Lh = handMeasures(sec.ctx, sec.part, 'l');
    const unit = sec.ctx.compound ? 0.5 : 1;
    // akordy: początek każdego akordu w takcie
    const chords = sec.ctx.bars.map(() => []);
    let t = 0;
    sec.ctx.bars.forEach((bar, b) => {
      const base = Math.floor(sec.ctx.beats / bar.length);
      bar.forEach((ci, j) => { const d = Math.max(1, base + (j === 0 ? sec.ctx.beats - base * bar.length : 0)); chords[b].push({ q: (t - b * sec.ctx.beats) * unit, name: sec.chordNames[ci] ?? '' }); t += d; });
    });
    // znaki przygodne: zaznacz zdarzenia z dźwiękiem spoza znaków przykluczowych (do szerokości)
    for (const hb of [R, Lh]) for (const bar of hb) for (const e of bar.ev) if (e.ms) e.acc = e.ms.some((m) => { const s = spell(m); return s.acc !== keyAcc(s.letter); });
    const bars = R.map((rb, b) => {
      const ax = barAxis(rb, Lh[b], chords[b], rb.barQ);
      return { r: rb, l: Lh[b], chords: chords[b], ...ax, nat: 2.4 + ax.ws.reduce((a, w) => a + w, 0) };
    });
    for (let i = 0; i < bars.length;) {
      const first = systems.length === 0 || systems[systems.length - 1].si !== si;
      const lead = HEAD + 7 + SIGW + (systems.length === 0 ? 3.6 : 0) + 1.2;
      const avail = CW - lead;
      const row = []; let nat = 0;
      while (i < bars.length && row.length < 4 && (row.length === 0 || nat + bars[i].nat <= avail)) { nat += bars[i].nat; row.push(bars[i]); i++; }
      // zapas nad wiolinową (wysokie dźwięki, laseczki w górę) i pod basową (laseczki w dół)
      let hi = 38, lo = 18;
      for (const bar of row) {
        for (const e of bar.r.ev) if (e.ms) { const st = e.ms.map((m) => spell(m).step); const up = (Math.min(...st) + Math.max(...st)) / 2 < 34; hi = Math.max(hi, Math.max(...st) + (up && e.v < 4 ? 7 : 0)); }
        for (const e of bar.l.ev) if (e.ms) { const st = e.ms.map((m) => spell(m).step); const up = (Math.min(...st) + Math.max(...st)) / 2 < 22; lo = Math.min(lo, Math.min(...st) - (!up && e.v < 4 ? 7 : 0)); }
      }
      systems.push({ sec, si, bars: row, first, last: i >= bars.length, barNo, nat, lead, meter: systems.length === 0, over: Math.max(0, hi - 38) * SP / 2, under: Math.max(0, 18 - lo) * SP / 2 });
      barNo += row.length;
    }
  });
  if (!systems.length) return [];
  const sysH = (S) => (S.first ? 7 : 0) + 6.5 + S.over + STAFF + GAPS + STAFF + Math.max(4, S.under + 1.5);
  return assemble({ ...doc, chords: [], gap: 5 }, systems, sysH, system);

  function system(S, y0) {
    let g = sectionHead(S, y0);
    const L = PAGE.side, R = PAGE.w - PAGE.side;
    const y = y0 + (S.first ? 7 : 0);
    const chordY = y + 3.6, tTop = y + 6.5 + S.over, bTop = tTop + STAFF + GAPS;
    const yT = (step) => tTop + STAFF - (step - 30) * SP / 2;     // E4 – dolna linia wiolinowej
    const yB = (step) => bTop + STAFF - (step - 18) * SP / 2;     // G2 – dolna linia basowej
    const avail = CW - S.lead;
    const full = S.bars.length >= 4 || S.nat > avail * 0.7;
    const k = full ? avail / S.nat : Math.min(1.3, avail / S.nat);
    const xEnd = L + S.lead + S.nat * k;
    const ln = (x1, x2, yy, w = LINE.str) => `<line x1="${f2(x1)}" x2="${f2(x2)}" y1="${f2(yy)}" y2="${f2(yy)}" stroke="${INK}" stroke-width="${f2(w)}"/>`;
    const vl = (xx, y1, y2, w = LINE.bar) => `<line x1="${f2(xx)}" x2="${f2(xx)}" y1="${f2(y1)}" y2="${f2(y2)}" stroke="${INK}" stroke-width="${f2(w)}"/>`;
    // pięciolinie, klamra, kreska systemu
    for (let i = 0; i < 5; i++) g += ln(L + HEAD - 0.2, xEnd, tTop + i * SP) + ln(L + HEAD - 0.2, xEnd, bTop + i * SP);
    g += vl(L + HEAD - 0.2, tTop, bTop + STAFF);
    const bh = bTop + STAFF - tTop;
    g += `<path d="M${f2(L + HEAD - 1)} ${f2(tTop)} c-1.6 0.2 -1.5 ${f2(bh * 0.18)} -1.1 ${f2(bh * 0.33)} c0.35 ${f2(bh * 0.1)} 0 ${f2(bh * 0.15)} -1.3 ${f2(bh * 0.17)} c1.3 0.02 1.65 ${f2(bh * 0.07)} 1.3 ${f2(bh * 0.17)} c-0.4 ${f2(bh * 0.15)} -0.5 ${f2(bh * 0.31)} 1.1 ${f2(bh * 0.33)}" fill="none" stroke="${INK}" stroke-width="0.45"/>`;
    // klucze
    g += `<path d="${G_CLEF}" transform="translate(${f2(L + HEAD + 0.9)} ${f2(yT(32))}) scale(${SP})" fill="${INK}"/>`;
    g += `<path d="${F_CLEF}" transform="translate(${f2(L + HEAD + 0.9)} ${f2(yB(24))}) scale(${SP})" fill="${INK}"/>`;
    // znaki przykluczowe
    const SIG = { F: [38, 24], C: [35, 21], G: [39, 25], D: [36, 22], A: [33, 19], E: [37, 23], B: [34, 20] };
    const SIGF = { B: [34, 20], E: [37, 23], A: [33, 19], D: [36, 22], G: [32, 18], C: [35, 21], F: [31, 17] };
    [...sigL].forEach((l, i) => {
      const [st, sb] = (flats ? SIGF : SIG)[l], x = L + HEAD + 7 + i * 1.45;
      for (const yy of [yT(st), yB(sb)]) g += `<text x="${f2(x)}" y="${f2(yy + (flats ? 0.55 : 0.9))}" font-family="${SERIF}" font-size="${f2(SP * 2.4)}" fill="${INK}">${flats ? '♭' : '♯'}</text>`;
    });
    // metrum na początku utworu
    if (S.meter) {
      const [nu, de] = String(doc.meter || '4/4').split('/');
      const x = L + HEAD + 7 + SIGW + 1.6;
      for (const top of [tTop, bTop]) g += `<text x="${f2(x)}" y="${f2(top + SP * 1.9)}" font-family="${SERIF}" font-weight="700" font-size="${f2(SP * 2.5)}" text-anchor="middle" fill="${INK}">${nu}</text><text x="${f2(x)}" y="${f2(top + SP * 3.9)}" font-family="${SERIF}" font-weight="700" font-size="${f2(SP * 2.5)}" text-anchor="middle" fill="${INK}">${de}</text>`;
    }
    // numer taktu
    g += `<text x="${f2(L + HEAD)}" y="${f2(tTop - 2.4)}" font-family="${FONT}" font-style="italic" font-size="${f2(6.5 * PT)}" fill="${INK}">${S.barNo}</text>`;

    let x = L + S.lead;
    const ties = [];   // { x, y, up, hand } otwarte łuki do następnego zdarzenia
    S.bars.forEach((bar, bi) => {
      const xs = []; let cx = x + 1.6 * k;
      bar.ws.forEach((w) => { xs.push(cx + 1.2); cx += w * k; });
      const X = (q) => { const i = bar.qs.findIndex((v) => Math.abs(v - q) < 1e-3); return i >= 0 ? xs[i] : xs[0]; };
      const bw = bar.nat * k;
      // akordy
      let cend = -Infinity;
      for (const c of bar.chords) {
        const cx0 = Math.max(X(c.q) - 1.2, cend);
        g += `<text x="${f2(cx0)}" y="${f2(chordY)}" font-family="${FONT}" font-weight="600" font-size="${f2(9 * PT)}" fill="${INK}">${esc(c.name)}</text>`;
        cend = cx0 + c.name.length * 1.9 + 1.5;
      }
      for (const [hb, hand] of [[bar.r, 'r'], [bar.l, 'l']]) g += staffBar(hb, hand, X, x, bw, hand === 'r' ? yT : yB, hand === 'r' ? tTop : bTop, ties);
      x += bw;
      const endSec = S.last && bi === S.bars.length - 1, endAll = endSec && S.si === doc.sections.length - 1;
      if (endAll) g += vl(x - 1, tTop, bTop + STAFF) + `<rect x="${f2(x - 0.6)}" y="${f2(tTop)}" width="0.6" height="${f2(bTop + STAFF - tTop)}" fill="${INK}"/>`;
      else if (endSec) g += vl(x - 0.7, tTop, bTop + STAFF) + vl(x, tTop, bTop + STAFF);
      else g += vl(x, tTop, bTop + STAFF);
    });
    // łuki wychodzące poza system
    for (const tt of ties) g += tieArc(tt.x, Math.min(tt.x + 4, R), tt.y, tt.up);
    return g;
  }

  function tieArc(x1, x2, yy, up) {
    const d = up ? 1 : -1, ym = yy + d * 1.3;
    return `<path d="M${f2(x1 + 0.9)} ${f2(yy + d * 0.7)} Q${f2((x1 + x2) / 2)} ${f2(ym + d * 1.1)} ${f2(x2 - 0.9)} ${f2(yy + d * 0.7)} Q${f2((x1 + x2) / 2)} ${f2(ym + d * 0.6)} ${f2(x1 + 0.9)} ${f2(yy + d * 0.7)}z" fill="${INK}"/>`;
  }

  /** Jedna pięciolinia jednego taktu: pauzy, akordy z główkami, znaki przygodne, laseczki, belki, łuki. */
  function staffBar(hb, hand, X, bx, bw, Yf, top, ties) {
    let g = '';
    const mid = hand === 'r' ? 34 : 22, botL = hand === 'r' ? 30 : 18, topL = botL + 8;
    const altered = new Map();          // znaki przygodne obowiązują do końca taktu
    const stems = [];                   // { i, x, up, yEnd, yNear, v, beamable, q }
    const myTies = ties.filter((t) => t.hand === hand);
    for (const t of myTies) ties.splice(ties.indexOf(t), 1);
    hb.ev.forEach((e, i) => {
      const xx = e.whole ? bx + bw / 2 : X(e.q);
      if (!e.ms) { g += rest(xx, top, e.whole ? 4 : e.v); return; }
      const sp = e.ms.map((m) => spell(m)).sort((a, b) => a.step - b.step);
      const steps = sp.map((s) => s.step);
      const up = (steps[0] + steps[steps.length - 1]) / 2 < mid;
      const filled = e.v < 2 - EPS;
      // sekundy: druga główka po drugiej stronie laseczki
      const offs = sp.map(() => 0);
      for (let j = 1; j < sp.length; j++) if (sp[j].step - sp[j - 1].step === 1 && offs[j - 1] === 0) offs[j] = up ? 1.9 : -1.9;
      sp.forEach((s, j) => {
        const yy = Yf(s.step), hx = xx + offs[j];
        for (let l = botL - 2; l >= s.step; l -= 2) g += `<line x1="${f2(hx - 1.6)}" x2="${f2(hx + 1.6)}" y1="${f2(Yf(l))}" y2="${f2(Yf(l))}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
        for (let l = topL + 2; l <= s.step; l += 2) g += `<line x1="${f2(hx - 1.6)}" x2="${f2(hx + 1.6)}" y1="${f2(Yf(l))}" y2="${f2(Yf(l))}" stroke="${INK}" stroke-width="${f2(LINE.bar)}"/>`;
        const key = s.step, curAcc = altered.has(key) ? altered.get(key) : keyAcc(s.letter);
        if (s.acc !== curAcc && !e.tieIn) {
          g += `<text x="${f2(xx - 2.1 - (offs.some((o) => o < 0) ? 1.9 : 0))}" y="${f2(yy + (s.acc === -1 ? 0.55 : 0.85))}" font-family="${SERIF}" font-size="${f2(SP * 2.3)}" text-anchor="middle" fill="${INK}">${s.acc === 1 ? '♯' : s.acc === -1 ? '♭' : '♮'}</text>`;
          altered.set(key, s.acc);
        }
        g += `<ellipse cx="${f2(hx)}" cy="${f2(yy)}" rx="${f2(SP * 0.62)}" ry="${f2(SP * 0.44)}" transform="rotate(-20 ${f2(hx)} ${f2(yy)})" fill="${filled ? INK : '#fff'}" stroke="${INK}" stroke-width="${filled ? 0 : f2(LINE.stem * 1.6)}"/>`;
        if ([3, 1.5, 0.75].some((v) => Math.abs(e.v - v) < EPS)) g += `<circle cx="${f2(xx + 2.2)}" cy="${f2(yy - (s.step % 2 === 0 ? SP / 2 : 0))}" r="0.32" fill="${INK}"/>`;
      });
      // łuki: przychodzące z poprzedniego taktu i wychodzące
      for (const t of myTies) g += tieArc(t.x, xx, t.y, t.up);
      myTies.length = 0;
      if (e.tieOut) {
        const yy = Yf(up ? steps[0] : steps[steps.length - 1]);
        const nx = hb.ev[i + 1] ? X(hb.ev[i + 1].q) : null;
        if (nx !== null) g += tieArc(xx, nx, yy, !up);
        else ties.push({ x: xx, y: yy, up: !up, hand, m: e.ms[0] });
      }
      if (e.v < 4 - EPS) {
        const yN = Yf(up ? steps[0] : steps[steps.length - 1]), yF = Yf(up ? steps[steps.length - 1] : steps[0]);
        stems.push({ i, x: up ? xx + SP * 0.56 : xx - SP * 0.56, up, yNear: yN, yEnd: up ? Math.min(yF - SP * 3.5, Yf(mid)) : Math.max(yF + SP * 3.5, Yf(mid)), v: e.v, q: e.q, beam: e.v < 1 - EPS });
      }
    });
    // belki w obrębie miary (ćwierćnuta; w metrum złożonym – ćwierćnuta z kropką)
    const grp = doc.compound ? 1.5 : 1;
    const runs = []; let run = [];
    for (const s of stems) {
      const prev = run[run.length - 1];
      if (s.beam && prev && prev.i === s.i - 1 && Math.floor((s.q + EPS) / grp) === Math.floor((prev.q + EPS) / grp)) run.push(s);
      else { if (run.length) runs.push(run); run = s.beam ? [s] : []; if (!s.beam) runs.push([s]); }
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      if (r.length === 1 || !r[0].beam) {
        for (const s of r) {
          g += `<line x1="${f2(s.x)}" x2="${f2(s.x)}" y1="${f2(s.yNear)}" y2="${f2(s.yEnd)}" stroke="${INK}" stroke-width="${f2(LINE.stem)}"/>`;
          const fl = s.v <= 0.25 + EPS ? 2 : s.v <= 0.5 + EPS || Math.abs(s.v - 0.75) < EPS ? (s.v <= 0.25 + EPS ? 2 : 1) : 0;
          for (let j = 0; j < fl; j++) { const yy = s.yEnd + (s.up ? j * 1.2 : -j * 1.2); g += `<path d="M${f2(s.x)} ${f2(yy)} q1.9 ${s.up ? 1 : -1} 1.6 ${s.up ? 3.4 : -3.4}" fill="none" stroke="${INK}" stroke-width="0.32"/>`; }
        }
        continue;
      }
      const up = r.filter((s) => s.up).length * 2 >= r.length;
      const ends = r.map((s) => (up ? s.yNear - SP * 3.5 : s.yNear + SP * 3.5));
      const by = up ? Math.min(...ends, ...r.map((s) => (s.up ? s.yEnd : s.yNear - SP * 3.5))) : Math.max(...ends);
      for (const s of r) {
        const sx = up ? s.x + (s.up ? 0 : SP * 1.12) : s.x - (s.up ? SP * 1.12 : 0);
        s.bx = sx;
        g += `<line x1="${f2(sx)}" x2="${f2(sx)}" y1="${f2(s.yNear)}" y2="${f2(by)}" stroke="${INK}" stroke-width="${f2(LINE.stem)}"/>`;
      }
      const a = r[0].bx, z = r[r.length - 1].bx, th = 0.55;
      g += `<rect x="${f2(a - LINE.stem / 2)}" y="${f2(up ? by : by - th)}" width="${f2(z - a + LINE.stem)}" height="${th}" fill="${INK}"/>`;
      r.forEach((s, j) => {
        if (s.v > 0.25 + EPS) return;
        const nb = r[j + 1] && r[j + 1].v <= 0.25 + EPS, pv = r[j - 1] && r[j - 1].v <= 0.25 + EPS;
        const y2 = up ? by + 0.95 : by - 0.95 - th;
        if (nb) g += `<rect x="${f2(s.bx)}" y="${f2(y2)}" width="${f2(r[j + 1].bx - s.bx)}" height="${th}" fill="${INK}"/>`;
        else if (!pv) g += `<rect x="${f2(r[j + 1] ? s.bx : s.bx - 1.5)}" y="${f2(y2)}" width="1.5" height="${th}" fill="${INK}"/>`;
      });
    }
    return g;
  }

  /** Pauzy na pięciolinii. */
  function rest(x, top, v) {
    const s = `stroke="${INK}" stroke-width="0.34" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    const dot = [3, 1.5, 0.75].includes(v) ? `<circle cx="${f2(x + 1.8)}" cy="${f2(top + SP * 1.5)}" r="0.32" fill="${INK}"/>` : '';
    const base = v >= 3.5 ? 4 : v >= 1.5 ? 2 : v >= 0.75 ? 1 : v >= 0.375 ? 0.5 : 0.25;
    if (base === 4) return `<rect x="${f2(x - 1.1)}" y="${f2(top + SP)}" width="2.2" height="${f2(SP * 0.5)}" fill="${INK}"/>`;
    if (base === 2) return `<rect x="${f2(x - 1.1)}" y="${f2(top + SP * 1.5)}" width="2.2" height="${f2(SP * 0.5)}" fill="${INK}"/>` + dot;
    if (base === 1) return `<path d="M${f2(x - 0.5)} ${f2(top + SP * 0.6)} l1.2 1.4 -1 1.3 1.1 1.5 M${f2(x + 0.6)} ${f2(top + SP * 2.9)} c-1.1 -0.5 -1.8 0.2 -0.7 1.2" ${s} stroke-width="0.5"/>` + dot;
    const flag = (yy) => `<circle cx="${f2(x - 0.55)}" cy="${f2(yy)}" r="0.42" fill="${INK}"/><path d="M${f2(x - 0.45)} ${f2(yy + 0.35)} q0.7 0.15 1.2 -0.7" ${s}/>`;
    return `<path d="M${f2(x + 0.75)} ${f2(top + SP * 1.3)} L${f2(x - 0.3)} ${f2(top + SP * 3.2)}" ${s}/>` + flag(top + SP * 1.4) + (base === 0.25 ? flag(top + SP * 2.2) : '') + dot;
  }
}
