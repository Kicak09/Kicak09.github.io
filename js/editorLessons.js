// editorLessons.js — lekcje tworzenia partii w prawdziwym edytorze: krótkie kroki, zadanie, łagodne sprawdzenie, przykład.
//
// Każda lekcja działa na utworze ćwiczebnym (G – D – Em – C), na kopii partii, która nie zapisuje się w żadnym utworze.
// Pola: id, path ('g' | 'p' | 'z'), title, short, g ('g2' | 'pk'), full (tryb Pełny), sec (sekcja ćwiczenia),
// steps [{ text, hl }] (hl – selektor podświetlanego elementu), check(part, ctx, stats) → [{ label, ok }],
// hint (po pierwszej nieudanej próbie), solution(ctx) (przykład i „Pokaż rozwiązanie”), start(ctx) (partia na start).

import { sectionSpans } from './parts.js';
import { chordPcs, rhChord, applyPattern, inversionOf, RH_RANGE } from './pianoEditor.js';

const EPS = 1e-4;

/** Utwór ćwiczebny lekcji tworzenia – nie trafia do biblioteki. */
export const PRACTICE_SONG = {
  id: '__cwiczenie', title: 'Ćwiczenie', key: 'G', bpm: 76, timeSignature: '4/4', capo: 0,
  sections: [
    { name: 'Zwrotka', repeat: 1, chords: ['G', 'D', 'Em', 'C'], bars: '| G | D | Em | C |' },
    { name: 'Refren', repeat: 1, chords: ['C', 'G', 'D', 'Em'], bars: '| C | G | D | Em |' },
  ],
};

export const PATHS = [
  { id: 'g', title: 'Tworzenie – gitara', short: 'Własna linia 2. i 3. gitary krok po kroku' },
  { id: 'p', title: 'Tworzenie – pianino', short: 'Akordy, bas i wzory obu rąk' },
  { id: 'z', title: 'Znaki i tryb Pełny', short: 'Rytm, łuki, techniki i skróty' },
];

/* ───── pomocnicze ───── */
const sorted = (part) => [...(part?.notes || [])].sort((a, b) => a.t - b.t || a.m - b.m);
const inBar = (part, ctx, b, h) => sorted(part).filter((n) => n.t >= b * ctx.beats - EPS && n.t < (b + 1) * ctx.beats - EPS && (!h || n.h === h));
const onsetsOf = (ns) => [...new Set(ns.map((n) => +n.t.toFixed(3)))];
const spanOf = (ctx, t) => sectionSpans(ctx).find((x) => t >= x.t - EPS && t < x.t + x.d - EPS);
const inChord = (ctx, n) => { const sp = spanOf(ctx, n.t); const pc = sp && chordPcs(ctx, sp.chord); return !!pc && pc.pcs.has(((n.m % 12) + 12) % 12); };
const rootPc = (ctx, chord) => chordPcs(ctx, chord)?.root;
/** Dźwięk akordu najbliżej `near`: which = 0 podstawa, 1 tercja, 2 kwinta. */
function tone(ctx, chord, near, which = 0) {
  const pc = chordPcs(ctx, chord); if (!pc) return near;
  const pcs = [...pc.pcs];
  const want = which === 0 ? pc.root : pcs.filter((x) => x !== pc.root)[which - 1] ?? pc.root;
  let m = near - (((near - want) % 12) + 12) % 12;
  if (near - m > 6) m += 12;
  return m;
}
/** Dźwięk gitary {s, f}: struna z progiem najbliżej pozycji otwartej (0–5). */
function gn(ctx, t, d, m, s = null) {
  const open = ctx.open;
  let best = null;
  open.forEach((o, i) => { const f = m - o; if (f < 0 || f > 15 || (s !== null && i !== s)) return; const cost = Math.abs(f - 2) + (f > 5 ? 3 : 0); if (!best || cost < best.cost) best = { s: i, f, cost }; });
  if (!best) best = { s: open.length - 1, f: Math.max(0, m - open[open.length - 1]) };
  return { t, d, m, s: best.s, f: best.f };
}
const gpart = (notes, extra = {}) => ({ role: 'riff', variant: -1, seed: 0, name: 'Ćwiczenie', edited: true, notes, ...extra });
const ppart = (notes) => ({ role: 'piano', variant: -1, seed: 0, name: 'Ćwiczenie', edited: true, notes });
const chordsOf = (ctx) => sectionSpans(ctx);
/** Pauza w takcie: fragment taktu bez żadnego brzmiącego dźwięku. */
function hasGap(part, ctx, b) {
  const a = b * ctx.beats, z = a + ctx.beats;
  const iv = sorted(part).filter((n) => n.t < z - EPS && n.t + n.d > a + EPS).map((n) => [Math.max(a, n.t), Math.min(z, n.t + n.d)]).sort((x, y) => x[0] - y[0]);
  let at = a;
  for (const [s, e] of iv) { if (s > at + 0.2) return true; at = Math.max(at, e); }
  return z - at > 0.2;
}
/** Kształt taktu: względne wejścia, długości i chwyty (do porównań powtórek). */
const barShape = (part, ctx, b, key = (n) => `${n.s}:${n.f}`) => inBar(part, ctx, b).map((n) => `${(n.t - b * ctx.beats).toFixed(2)}|${n.d.toFixed(2)}|${key(n)}`);
/** Kolumny prawej ręki: [{ t, ms }] */
const rhCols = (part) => { const ns = sorted(part).filter((n) => n.h === 'r'); return onsetsOf(ns).map((t) => ({ t, ms: ns.filter((n) => Math.abs(n.t - t) < EPS * 10).map((n) => n.m).sort((a, b) => a - b) })); };

/* ───── rozwiązania wspólne ───── */
function riffNotes(ctx) {
  const out = [];
  for (let b = 0; b < 4; b++) {
    const o = b * ctx.beats;
    out.push({ t: o, d: 1, s: 3, f: 0 }, { t: o + 1, d: 0.5, s: 3, f: 2 }, { t: o + 1.5, d: 0.5, s: 4, f: 0 }, { t: o + 2, d: 1, s: 4, f: 3 }, { t: o + 3, d: 1, s: 3, f: 2 });
  }
  return out.map((n) => ({ ...n, m: ctx.open[n.s] + n.f }));
}
function padRH(ctx, inv = null) {
  let prev = null; const out = [];
  chordsOf(ctx).forEach((sp, i) => {
    let ms = rhChord(ctx, sp.chord, { prev, inv: inv ? inv[i % inv.length] : 0 });
    if (inv) ms = rhChord(ctx, sp.chord, { inv: inv[i % inv.length] });
    prev = ms;
    for (const m of ms) out.push({ t: sp.t, d: sp.d, m, h: 'r' });
  });
  return out;
}

/* ───── lekcje ───── */
export const EDITOR_LESSONS = [
  /* —— gitara —— */
  {
    id: 'g-pierwsze', path: 'g', g: 'g2', full: false, sec: 0, title: 'Pierwsze dźwięki', short: 'Kropki na gryfie trafiają do tabulatury',
    steps: [
      { text: 'Złote kropki to podstawa akordu G. Dotknij dowolnej z nich – dźwięk pojawi się w tabulaturze.', hl: '#ed-neck', focus: 'root' },
      { text: 'Dotknij jeszcze trzech kropek: złotych albo niebieskich. Kursor sam idzie dalej.', hl: '#ed-neck' },
      { text: 'Posłuchaj przyciskiem ▶ u góry. Gdy brzmi dobrze, naciśnij Sprawdź.', hl: '#ed-play' },
    ],
    check: (p, c) => { const b = inBar(p, c, 0); return [
      { label: 'Co najmniej 4 dźwięki w takcie 1', ok: onsetsOf(b).length >= 4 },
      { label: 'Co najmniej 3 z nich to dźwięki akordu G', ok: b.filter((n) => inChord(c, n)).length >= 3 },
    ]; },
    hint: 'Złote i niebieskie kropki to dźwięki akordu. Szare to przejścia – też wolno, ale nie za często.',
    solution: (c) => gpart([55, 59, 62, 59].map((m, i) => gn(c, i, 1, m))),
  },
  {
    id: 'g-oddech', path: 'g', g: 'g2', full: false, sec: 0, title: 'Melodia, która oddycha', short: 'Krótko, długo i pauza',
    steps: [
      { text: '„Krótko” i „Długo” zmieniają długość następnego dźwięku. Ikona między nimi pokazuje wartość.', hl: '#ed-simple' },
      { text: 'Zagraj takt 1: kilka dźwięków o różnej długości, a potem „Pauza”.', hl: '#ed-simple [data-p="rest"]' },
      { text: 'Zrób to samo w takcie 2. Pauza to oddech – miejsce na wokal.', hl: '#cr-tab' },
    ],
    check: (p, c) => { const ns = [...inBar(p, c, 0), ...inBar(p, c, 1)]; return [
      { label: 'Dźwięki w taktach 1 i 2', ok: inBar(p, c, 0).length >= 2 && inBar(p, c, 1).length >= 2 },
      { label: 'Co najmniej dwie różne długości', ok: new Set(ns.map((n) => n.d.toFixed(2))).size >= 2 },
      { label: 'Pauza w takcie 1', ok: inBar(p, c, 0).length > 0 && hasGap(p, c, 0) },
      { label: 'Pauza w takcie 2', ok: inBar(p, c, 1).length > 0 && hasGap(p, c, 1) },
    ]; },
    hint: 'Pauza to po prostu cisza: naciśnij „Pauza”, a kursor przeskoczy dalej bez dźwięku.',
    solution: (c) => gpart([gn(c, 0, 1, 55), gn(c, 1, 0.5, 59), gn(c, 1.5, 1.5, 62), gn(c, 4, 1, 57), gn(c, 5, 0.5, 62), gn(c, 5.5, 1.5, 66)]),
  },
  {
    id: 'g-pytanie', path: 'g', g: 'g2', full: false, sec: 0, title: 'Pytanie i odpowiedź', short: 'Takt 2 odpowiada taktowi 1',
    steps: [
      { text: 'Zagraj w takcie 1 krótką frazę: 3–4 dźwięki.', hl: '#ed-neck' },
      { text: 'Naciśnij „Powtórz takt” – fraza przejdzie do taktu 2.', hl: '#ed-simple [data-p="rep"]' },
      { text: 'Dotknij ostatniego dźwięku taktu 2 w tabulaturze i wybierz inną kropkę na gryfie. To odpowiedź.', hl: '#cr-tab' },
    ],
    check: (p, c) => {
      const a = barShape(p, c, 0, (n) => n.m), b = barShape(p, c, 1, (n) => n.m);
      const same = b.filter((x, i) => x === a[i]).length;
      const la = inBar(p, c, 0).at(-1), lb = inBar(p, c, 1).at(-1);
      return [
        { label: 'Fraza w takcie 1 (3 dźwięki lub więcej)', ok: a.length >= 3 },
        { label: 'Takt 2 podobny do taktu 1', ok: a.length >= 2 && same >= Math.ceil(a.length / 2) },
        { label: 'Ostatni dźwięk taktu 2 jest inny', ok: !!la && !!lb && la.m !== lb.m },
      ];
    },
    hint: 'Najpierw cały takt 1, potem „Powtórz takt”. Na końcu zmień tylko ostatni dźwięk taktu 2.',
    solution: (c) => gpart([gn(c, 0, 1, 55), gn(c, 1, 1, 59), gn(c, 2, 2, 62), gn(c, 4, 1, 55), gn(c, 5, 1, 59), gn(c, 6, 2, 57)]),
  },
  {
    id: 'g-riff', path: 'g', g: 'g2', full: false, sec: 0, title: 'Riff z jednej pozycji', short: 'Ten sam wzór w każdym takcie',
    steps: [
      { text: 'Zagraj w takcie 1 krótki wzór na dwóch sąsiednich strunach.', hl: '#ed-neck' },
      { text: 'Naciśnij „Powtórz takt” trzy razy – riff wypełni całą zwrotkę.', hl: '#ed-simple [data-p="rep"]' },
      { text: 'Posłuchaj: ten sam riff brzmi inaczej na każdym akordzie.', hl: '#ed-play' },
    ],
    check: (p, c) => {
      const s0 = barShape(p, c, 0);
      return [
        { label: 'Wzór w takcie 1 (3 dźwięki lub więcej)', ok: s0.length >= 3 },
        { label: 'Co najmniej dwie struny', ok: new Set(inBar(p, c, 0).map((n) => n.s)).size >= 2 },
        { label: 'Takty 2–4 powtarzają takt 1', ok: s0.length > 0 && [1, 2, 3].every((b) => barShape(p, c, b).join() === s0.join()) },
      ];
    },
    hint: '„Powtórz takt” kopiuje takt, w którym stoi ostatni dźwięk, do następnego. Naciśnij go trzy razy z rzędu.',
    solution: (c) => gpart(riffNotes(c)),
  },
  {
    id: 'g-swell', path: 'g', g: 'g3', full: false, sec: 0, title: 'Długie dźwięki pod wokal', short: 'Tło, które nie przeszkadza',
    steps: [
      { text: 'Naciskaj „Długo”, aż ikona pokaże półnutę albo całą nutę.', hl: '#ed-simple [data-p="long"]' },
      { text: 'W każdym takcie zagraj jeden albo dwa długie dźwięki akordu.', hl: '#ed-neck' },
      { text: 'Posłuchaj z podkładem. Takie tło świetnie brzmi z efektem swell.', hl: '#ed-play' },
    ],
    check: (p, c) => { const ns = sorted(p); return [
      { label: 'Dźwięk w każdym z 4 taktów', ok: [0, 1, 2, 3].every((b) => inBar(p, c, b).length > 0) },
      { label: 'Same długie wartości (półnuta lub dłużej)', ok: ns.length > 0 && ns.every((n) => n.d >= 2 - EPS) },
      { label: 'Same dźwięki akordu', ok: ns.length > 0 && ns.every((n) => inChord(c, n)) },
    ]; },
    hint: 'Jeśli któryś dźwięk wyszedł krótki: dotknij go w tabulaturze i naciśnij „Długo”.',
    solution: (c) => gpart(chordsOf(c).map((sp, i) => gn(c, sp.t, sp.d, [59, 57, 59, 60][i] ?? tone(c, sp.chord, 60)))),
  },
  {
    id: 'g-przejscie', path: 'g', g: 'g2', full: false, sec: 0, title: 'Przejście do następnego akordu', short: 'Ostatni dźwięk prowadzi dalej',
    steps: [
      { text: 'Zagraj po kilka dźwięków w taktach 1–3.', hl: '#ed-neck' },
      { text: 'Ostatni dźwięk taktu ustaw tuż obok podstawy następnego akordu: najwyżej dwa progi dalej.', hl: '#cr-tab' },
      { text: 'Posłuchaj, jak melodia „wpada” w kolejny akord.', hl: '#ed-play' },
    ],
    check: (p, c) => {
      const sp = chordsOf(c);
      return [0, 1, 2].map((b) => {
        const last = inBar(p, c, b).at(-1), r = rootPc(c, sp[b + 1]?.chord);
        const dist = last && r !== undefined ? Math.min(...[-12, 0, 12].map((o) => Math.abs(last.m - (r + 12 * Math.round((last.m - r) / 12)) + o))) : 99;
        return { label: `Takt ${b + 1} kończy się przy podstawie ${sp[b + 1].chord}`, ok: dist <= 2 };
      });
    },
    hint: 'Podstawa następnego akordu to złota kropka po przesunięciu kursora do następnego taktu. Zakończ takt dźwiękiem obok niej.',
    solution: (c) => gpart([gn(c, 0, 1, 55), gn(c, 1, 1, 59), gn(c, 2, 1, 62), gn(c, 3, 1, 64), gn(c, 4, 1, 62), gn(c, 5, 1, 57), gn(c, 6, 1, 62), gn(c, 7, 1, 64), gn(c, 8, 1, 64), gn(c, 9, 1, 67), gn(c, 10, 1, 71), gn(c, 11, 1, 72), gn(c, 12, 4, 72)]),
  },
  {
    id: 'g-dwudzwieki', path: 'g', g: 'g3', full: false, sec: 0, title: 'Dwudźwięki i harmonia', short: 'Tercje i seksty nad akordem',
    steps: [
      { text: 'Przytrzymaj kropkę na gryfie – kursor zostanie w miejscu.', hl: '#ed-neck' },
      { text: 'Dotknij drugą kropkę na sąsiedniej strunie. Dwa dźwięki zabrzmią razem.', hl: '#ed-neck' },
      { text: 'Zrób cztery takie dwudźwięki. Najładniej brzmią tercje (3–4 półtony) i seksty (8–9).', hl: '#cr-tab' },
    ],
    check: (p, c) => {
      const cols = onsetsOf(sorted(p)).map((t) => sorted(p).filter((n) => Math.abs(n.t - t) < EPS * 10).map((n) => n.m));
      const pairs = cols.filter((ms) => ms.length === 2);
      const good = pairs.filter(([a, b]) => [3, 4, 8, 9].includes(Math.abs(a - b)));
      return [
        { label: 'Cztery dwudźwięki', ok: pairs.length >= 4 },
        { label: 'Każdy to tercja albo seksta', ok: pairs.length >= 4 && good.length === pairs.length },
      ];
    },
    hint: 'Przytrzymaj pierwszą kropkę dłużej (pół sekundy). Druga kropka na sąsiedniej strunie, 1–2 progi obok.',
    solution: (c) => gpart([[0, 59, 62], [2, 55, 59], [4, 62, 66], [6, 57, 66]].flatMap(([t, a, b]) => [gn(c, t, 2, a), gn(c, t, 2, b)])),
  },
  {
    id: 'g-dokoncz', path: 'g', g: 'g2', full: false, sec: 0, title: 'Dokończ i popraw', short: 'Asystent proponuje, ty decydujesz',
    steps: [
      { text: 'Zagraj dwa–trzy dźwięki na początek.', hl: '#ed-neck' },
      { text: 'Naciśnij „Dokończ” – asystent wypełni resztę zwrotki w Twoim stylu.', hl: '#ed-simple [data-p="fill"]' },
      { text: 'Posłuchaj i popraw co najmniej dwa dźwięki, które Ci nie pasują.', hl: '#cr-tab' },
    ],
    check: (p, c, st) => [
      { label: 'Użyto „Dokończ”', ok: st.fill > 0 },
      { label: 'Dźwięki w każdym takcie', ok: [0, 1, 2, 3].every((b) => inBar(p, c, b).length > 0) },
      { label: 'Co najmniej dwie Twoje poprawki po „Dokończ”', ok: st.afterFill >= 2 },
    ],
    hint: 'Poprawka to dowolna zmiana: dotknij dźwięku w tabulaturze i wybierz inną kropkę albo inną długość.',
  },

  /* —— pianino —— */
  {
    id: 'p-chwyt', path: 'p', g: 'pk', full: false, sec: 0, title: 'Akord pod palcami', short: 'Chwyt sekcji na każdy akord',
    steps: [
      { text: 'Naciśnij „Chwyt sekcji” – prawa ręka dostanie cały akord naraz.', hl: '#ed-simple [data-p="chord"]' },
      { text: 'Kursor przechodzi do następnego akordu. Naciskaj, aż wypełnisz zwrotkę.', hl: '#cr-tab' },
      { text: 'Na klawiaturze widać, które klawisze gra prawa ręka.', hl: '.pk-box' },
    ],
    check: (p, c) => chordsOf(c).map((sp) => {
      const col = rhCols(p).find((x) => x.t >= sp.t - EPS && x.t < sp.t + sp.d - EPS);
      const pcs = chordPcs(c, sp.chord)?.pcs;
      return { label: `Chwyt na ${sp.chord}`, ok: !!col && col.ms.length >= 3 && col.ms.every((m) => pcs?.has(((m % 12) + 12) % 12)) };
    }),
    hint: 'Jeśli chwyt trafił do lewej ręki, przełącz na prawą (Prawa) i naciśnij jeszcze raz.',
    solution: (c) => ppart(padRH(c)),
  },
  {
    id: 'p-pad', path: 'p', g: 'pk', full: false, sec: 0, title: 'Pad, który niesie zespół', short: 'Długie akordy prawej ręki',
    steps: [
      { text: 'Naciśnij „Długo”, aż ikona pokaże półnutę albo całą nutę.', hl: '#ed-simple [data-p="long"]' },
      { text: 'Wstaw „Chwyt sekcji” na każdy akord.', hl: '#ed-simple [data-p="chord"]' },
      { text: 'Posłuchaj z podkładem: akordy leżą pod całym zespołem.', hl: '#ed-play' },
    ],
    check: (p, c) => { const r = sorted(p).filter((n) => n.h === 'r'); return [
      { label: 'Prawa ręka w każdym akordzie', ok: chordsOf(c).every((sp) => r.some((n) => n.t >= sp.t - EPS && n.t < sp.t + sp.d - EPS)) },
      { label: 'Same długie wartości (półnuta lub dłużej)', ok: r.length > 0 && r.every((n) => n.d >= 2 - EPS) },
    ]; },
    hint: '„Chwyt sekcji” w trybie Prostym trwa do końca akordu. Krótkie dźwięki usuń: dotknij i naciśnij Cofnij.',
    solution: (c) => ppart(padRH(c)),
  },
  {
    id: 'p-lewa', path: 'p', g: 'pk', full: false, sec: 0, title: 'Lewa ręka – fundament', short: 'Podstawa akordu na „raz”',
    steps: [
      { text: 'Przełącz na lewą rękę.', hl: '#pe-hand, #pk-l' },
      { text: 'Na początku każdego akordu dotknij złotego klawisza – to podstawa.', hl: '.pk-box', focus: 'root' },
      { text: 'Albo w „Wzory” wybierz dla lewej ręki „Oktawy”.', hl: '#ed-simple [data-p="mot"]' },
    ],
    check: (p, c) => chordsOf(c).map((sp) => {
      const r = rootPc(c, sp.chord);
      const ok = sorted(p).some((n) => n.h === 'l' && Math.abs(n.t - sp.t) < 0.05 && ((n.m % 12) + 12) % 12 === r);
      return { label: `Podstawa ${sp.chord} na początku akordu`, ok };
    }),
    hint: 'Złoty klawisz to podstawa akordu. Lewa ręka zagra go na początku każdego akordu.',
    solution: (c) => ppart(applyPattern({ notes: [] }, c, 'l', 'oct', 0, c.bars.length - 1).notes),
  },
  {
    id: 'p-przewroty', path: 'p', g: 'pk', full: true, sec: 0, title: 'Przewroty bez skakania', short: 'Najmniejszy ruch dłoni',
    steps: [
      { text: 'Wstaw „Chwyt sekcji” z palety na każdy akord.', hl: '#ed-pal [data-p="chord"]' },
      { text: 'Strzałki ↑ ↓ obok zmieniają przewrót. Ustaw je tak, żeby dłoń prawie nie skakała.', hl: '#ed-pal' },
      { text: 'Rolka pokazuje ruch: kreski powinny iść równo, bez dużych skoków.', hl: '#cr-tab' },
    ],
    check: (p, c) => {
      const cols = chordsOf(c).map((sp) => rhCols(p).find((x) => x.t >= sp.t - EPS && x.t < sp.t + sp.d - EPS));
      const moves = cols.slice(1).map((b, i) => { const a = cols[i]; if (!a || !b) return 99; const ma = a.ms.reduce((x, y) => x + y, 0) / a.ms.length, mb = b.ms.reduce((x, y) => x + y, 0) / b.ms.length; return Math.abs(ma - mb); });
      return [
        { label: 'Chwyt na każdy akord', ok: cols.every((x) => x && x.ms.length >= 3) },
        { label: 'Dłoń przesuwa się najwyżej o 4 półtony', ok: cols.every(Boolean) && moves.every((m) => m <= 4) },
      ];
    },
    hint: 'Gdy chwyt skacze w górę, naciśnij ↓ – najwyższy dźwięk zejdzie o oktawę.',
    solution: (c) => ppart(padRH(c)),
  },
  {
    id: 'p-ostinato', path: 'p', g: 'pk', full: false, sec: 0, title: 'Ostinato prawej ręki', short: 'Jeden rytm na zmiennych akordach',
    steps: [
      { text: 'Otwórz „Wzory”.', hl: '#ed-simple [data-p="mot"]' },
      { text: 'Dla prawej ręki wybierz „Ostinato” albo „Arpeggio”.', hl: '#ed-asst' },
      { text: 'Posłuchaj: ten sam rytm, a dźwięki idą za akordami.', hl: '#ed-play' },
    ],
    check: (p, c) => {
      const rr = (b) => onsetsOf(inBar(p, c, b, 'r')).map((t) => (t - b * c.beats).toFixed(2)).join();
      const r0 = rr(0);
      return [
        { label: 'Co najmniej 3 uderzenia prawej ręki w takcie', ok: onsetsOf(inBar(p, c, 0, 'r')).length >= 3 },
        { label: 'Ten sam rytm w 4 taktach', ok: !!r0 && [1, 2, 3].every((b) => rr(b) === r0) },
      ];
    },
    hint: 'Wzór zastępuje prawą rękę w całej sekcji – wystarczy jedno dotknięcie.',
    solution: (c) => ppart(applyPattern({ notes: [] }, c, 'r', 'ost', 0, c.bars.length - 1).notes),
  },
  {
    id: 'p-melodia', path: 'p', g: 'pk', full: false, sec: 0, title: 'Melodia nad akordem', short: 'Górny dźwięk śpiewa',
    steps: [
      { text: 'Wstaw chwyt na pierwszy akord.', hl: '#ed-simple [data-p="chord"]' },
      { text: 'Dotykaj klawiszy prawej ręki wyżej niż chwyt – to melodia nad akordem.', hl: '.pk-box' },
      { text: 'Albo w „Wzory” wybierz dla prawej ręki „Melodia”. Potem posłuchaj.', hl: '#ed-simple [data-p="mot"]' },
    ],
    check: (p, c) => { const tops = rhCols(p).map((x) => x.ms.at(-1)); return [
      { label: 'Co najmniej 4 wejścia prawej ręki', ok: tops.length >= 4 },
      { label: 'Górny głos ma 3 różne dźwięki lub więcej', ok: new Set(tops).size >= 3 },
    ]; },
    hint: 'Melodia to najwyższe dźwięki prawej ręki. Zmieniaj je, a resztę chwytu zostaw.',
    solution: (c) => ppart(applyPattern({ notes: [] }, c, 'r', 'mel', 0, c.bars.length - 1).notes),
  },
  {
    id: 'p-miejsce', path: 'p', g: 'pk', full: false, sec: 1, title: 'Zostaw miejsce gitarze', short: 'Refren poniżej C5',
    steps: [
      { text: 'To refren – tu gitary grają wysoko. Pianino zostaje niżej.', hl: '.pt-title' },
      { text: 'Wstaw akordy prawej ręki i bas lewej. „Dokończ” zrobi to za Ciebie.', hl: '#ed-simple [data-p="fill"]' },
      { text: 'Żaden dźwięk nie może być wyżej niż C5 (C nad środkowym C). Za wysokie przesuń w dół.', hl: '.pk-box' },
    ],
    check: (p, c) => { const ns = sorted(p); return [
      { label: 'Prawa i lewa ręka grają', ok: ns.some((n) => n.h === 'r') && ns.some((n) => n.h === 'l') },
      { label: 'Nic powyżej C5', ok: ns.length > 0 && ns.every((n) => n.m <= 72) },
    ]; },
    hint: 'Za wysoki chwyt: w trybie Pełnym naciśnij ↓ w palecie Akord.',
    solution: (c) => ppart([...padRH(c).map((n) => ({ ...n, m: n.m > 72 ? n.m - 12 : n.m })), ...applyPattern({ notes: [] }, c, 'l', 'pad', 0, c.bars.length - 1).notes]),
  },

  /* —— znaki i tryb Pełny —— */
  {
    id: 'z-wartosci', path: 'z', g: 'g2', full: true, sec: 0, title: 'Wartości nut', short: 'Ćwierćnuta, ósemka, półnuta',
    steps: [
      { text: 'W palecie Rytm wybierasz wartość następnego dźwięku: cała, półnuta, ćwierćnuta, ósemka, szesnastka.', hl: '#ed-pal .ed-grp' },
      { text: 'Zagraj w takcie 1 rytm: ćwierćnuta, ósemka, ósemka, półnuta.', hl: '#ed-neck' },
      { text: 'Nad tabulaturą widać rytm: kreski, flagi i belki. Posłuchaj.', hl: '#cr-tab' },
    ],
    check: (p, c) => { const ds = onsetsOf(inBar(p, c, 0)).map((t) => inBar(p, c, 0).find((n) => Math.abs(n.t - t) < EPS * 10).d); return [
      { label: 'Cztery dźwięki w takcie 1', ok: ds.length === 4 },
      { label: 'Rytm: ćwierćnuta, ósemka, ósemka, półnuta', ok: ds.length === 4 && [1, 0.5, 0.5, 2].every((d, i) => Math.abs(ds[i] - d) < EPS) },
    ]; },
    hint: 'Wybierz wartość przed dotknięciem gryfu. Złą wartość zmienisz: dotknij dźwięku i wybierz inną w palecie.',
    solution: (c) => gpart([gn(c, 0, 1, 55), gn(c, 1, 0.5, 59), gn(c, 1.5, 0.5, 62), gn(c, 2, 2, 59)]),
  },
  {
    id: 'z-luk', path: 'z', g: 'g2', full: true, sec: 0, title: 'Łuk przez kreskę taktową', short: 'Dźwięk trwa w następnym takcie',
    steps: [
      { text: 'Wypełnij takt 1 tak, żeby ostatni dźwięk kończył się na kresce taktowej.', hl: '#ed-neck' },
      { text: 'Kursor stoi teraz w takcie 2. Naciśnij Łuk w palecie Rytm.', hl: '#ed-pal [data-p="tie"]' },
      { text: 'Ostatni dźwięk przedłuży się do taktu 2 – w nutach widać łuk.', hl: '#cr-tab' },
    ],
    check: (p, c) => [
      { label: 'Dźwięk przechodzi przez kreskę taktową', ok: sorted(p).some((n) => [1, 2, 3].some((b) => n.t < b * c.beats - EPS && n.t + n.d > b * c.beats + EPS)) },
    ],
    hint: 'Łuk przedłuża poprzedni dźwięk o bieżącą wartość z palety. Kursor musi stać zaraz za tym dźwiękiem.',
    solution: (c) => gpart([gn(c, 0, 1, 55), gn(c, 1, 1, 59), gn(c, 2, 3, 62)]),
  },
  {
    id: 'z-techniki', path: 'z', g: 'g2', full: true, sec: 0, title: 'Techniki od H do ×', short: 'Hammer, slide, vibrato i inne',
    steps: [
      { text: 'To gotowy riff. Dotknij dźwięku w tabulaturze, żeby go zaznaczyć.', hl: '#cr-tab' },
      { text: 'W palecie Technika wybierz znak: H, P, slide, bend, vibrato, P.M., ×, let ring.', hl: '#ed-pal' },
      { text: 'Dodaj trzy różne techniki i posłuchaj. Znaczenie znaków jest pod „?”.', hl: '[data-p="help"]' },
    ],
    start: (c) => gpart(riffNotes(c)),
    check: (p) => { const ts = new Set(sorted(p).flatMap((n) => n.tech || [])); return [
      { label: 'Trzy różne techniki', ok: ts.size >= 3 },
    ]; },
    hint: 'Technika działa na dźwięk w miejscu kursora. Dotknij cyfry w tabulaturze, potem znaku w palecie.',
    solution: (c) => gpart(riffNotes(c).map((n, i) => (i === 0 ? { ...n, tech: ['h'] } : i === 3 ? { ...n, tech: ['v'] } : i === 5 ? { ...n, tech: ['pm'] } : n))),
  },
  {
    id: 'z-klawiatura', path: 'z', g: 'g2', full: true, sec: 0, title: 'Tabulatura z klawiatury', short: 'Cyfry, strzałki i spacja',
    steps: [
      { text: 'Strzałki ↑ ↓ wybierają strunę, ← → przesuwają kursor.', hl: '#cr-tab' },
      { text: 'Wpisz cyfrę progu – dźwięk trafi pod kursor. Spacja przechodzi dalej.', hl: '#cr-tab' },
      { text: 'Wpisz w ten sposób takty 1 i 2. Enter odtwarza.', hl: '#cr-tab' },
    ],
    check: (p, c, st) => [
      { label: 'Co najmniej 3 dźwięki w takcie 1', ok: onsetsOf(inBar(p, c, 0)).length >= 3 },
      { label: 'Co najmniej 3 dźwięki w takcie 2', ok: onsetsOf(inBar(p, c, 1)).length >= 3 },
      { label: 'Wpisane z klawiatury', ok: st.keys >= 6 },
    ],
    hint: 'Na telefonie ta lekcja wymaga klawiatury Bluetooth. Na komputerze kliknij najpierw tabulaturę.',
  },
  {
    id: 'z-przewroty', path: 'z', g: 'pk', full: true, sec: 0, title: 'Przewroty w nutach', short: 'Rolka, nuty i ręczny przewrót',
    steps: [
      { text: 'Przełącz widok na Nuty – prawa ręka jest na górnej pięciolinii.', hl: '#pe-view' },
      { text: 'Wstaw „Chwyt sekcji” na pierwszy akord, potem strzałką ↑ zrób z niego 1. przewrót.', hl: '#ed-pal' },
      { text: 'Na drugi akord wstaw chwyt w 2. przewrocie. Inspektor pokazuje, który to przewrót.', hl: '#cr-tab' },
    ],
    check: (p, c) => {
      const invs = chordsOf(c).map((sp) => { const col = rhCols(p).find((x) => x.t >= sp.t - EPS && x.t < sp.t + sp.d - EPS); return col ? inversionOf(c, sp.chord, col.ms)?.inv : null; });
      return [
        { label: 'Chwyt w 1. przewrocie', ok: invs.includes(1) },
        { label: 'Chwyt w 2. przewrocie', ok: invs.includes(2) },
      ];
    },
    hint: '↑ przenosi najniższy dźwięk o oktawę w górę: postać zasadnicza → 1. przewrót → 2. przewrót.',
    solution: (c) => ppart(padRH(c, [1, 2, 0, 1])),
  },
];

export const lessonById = (id) => EDITOR_LESSONS.find((l) => l.id === id) || null;
export const lessonsOfPath = (p) => EDITOR_LESSONS.filter((l) => l.path === p);
export { RH_RANGE };
