// icons.js — własny zestaw ikon Improvizatora („Rubryka”): siatka 20 px, linia 1,5 px, ostre zakończenia.
// Motywy z instrumentów i druku nutowego: gryf, klawiatura, metronom, pięciolinia, takty.

const S = 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter"';
const svg = (d) => `<svg class="ico" viewBox="0 0 20 20" aria-hidden="true" ${S}>${d}</svg>`;
const ui = (d) => `<svg class="ic" viewBox="0 0 20 20" aria-hidden="true" ${S}>${d}</svg>`;
const F = 'fill="currentColor" stroke="none"';

// gryf: siodełko, dwa progi, trzy struny i kropka chwytu
const FRETS = `<path d="M4.75 3.5h10.5" stroke-width="2.5"/><path d="M5.5 3.5v13M10 3.5v13M14.5 3.5v13"/><path d="M5.5 8h9M5.5 12.5h9M5.5 16.5h9"/><circle cx="10" cy="10.25" r="2" ${F}/>`;
// klawiatura: cztery białe klawisze i trzy czarne
const KEYS = `<path d="M2.75 4.75h14.5v10.5H2.75z"/><path d="M6.4 10.5v4.75M10 10.5v4.75M13.6 10.5v4.75"/><path d="M5.3 4.75h2.2v5.75H5.3zM8.9 4.75h2.2v5.75H8.9zM12.5 4.75h2.2v5.75h-2.2z" ${F}/>`;
// metronom = podkład
const METRO = '<path d="M7.25 3.25h5.5l3 13.5H4.25z"/><path d="M4.75 13.5h10.5"/><path d="M10 13.5l4-8.5"/>';
// takty = forma utworu
const BARS = `<path d="M2.5 6.5h14M2.5 13.5h14"/><path d="M2.5 6.5v7M8 6.5v7M13.5 6.5v7M15.75 6.5v7"/><path d="M17.25 6.5v7" stroke-width="2"/><path d="M9.25 8h3v4h-3z" ${F}/>`;
// pięciolinia z nutą = nauka
const STAFF = `<path d="M2.5 6h15M2.5 10h15M2.5 14h15"/><ellipse cx="7.75" cy="14" rx="2.5" ry="1.8" transform="rotate(-20 7.75 14)" ${F}/><path d="M10.1 13.4V3"/>`;
const STAR = '<path d="M10 2.75l2.2 4.6 5 .7-3.6 3.5.85 5L10 14.2l-4.45 2.35.85-5-3.6-3.5 5-.7z"/>';

export const ICONS = {
  book: svg('<path d="M4.25 2.75h11.5v14.5H4.25z"/><path d="M6.75 2.75v14.5"/><path d="M9.25 7h4M9.25 9.5h4"/>'),
  mine: svg(`<path d="M4.25 2.75h11.5v14.5H4.25z"/><path d="M8 13.5V6l5-1v7"/><circle cx="7" cy="13.5" r="1.5" ${F}/><circle cx="12" cy="12" r="1.5" ${F}/>`),
  plus: svg('<path d="M10 3.5v13M3.5 10h13"/>'),
  upload: svg('<path d="M10 13V3.5M6 7.25l4-4 4 4"/><path d="M3 12.5v4h14v-4"/>'),
  learn: svg(STAFF),
  jam: svg('<path d="M10 17.25C6.75 13.5 3.75 9.25 3.75 6.5c0-2.25 2.75-3.75 6.25-3.75s6.25 1.5 6.25 3.75c0 2.75-3 7-6.25 10.75z"/>'),
  home: svg('<path d="M3.5 3.5h13v8h-13z"/><path d="M6 6.5h8M6 9h5"/><path d="M10 11.5v5M6.5 16.5h7"/>'),
  settings: svg(`<path d="M3 6h14M3 14h14"/><path d="M6 4h3v4H6zM11 12h3v4h-3z" ${F}/>`),
  list: svg('<path d="M7 5h10.5M7 10h10.5M7 15h10.5"/><path d="M2.75 5h1.5M2.75 10h1.5M2.75 15h1.5"/>'),
  play: svg(`<path d="M5.5 3.5l11 6.5-11 6.5z" ${F}/>`),
  check: svg('<path d="M3.5 10.5l4 4 9-9.5"/>'),
  star: svg(STAR),
  sample: svg('<path d="M2.75 10h2l1.5-5 2.5 10 2.5-12 2.5 12 1.5-5h2"/>'),
  guitar: svg(FRETS),
  piano: svg(KEYS),
  audio: svg('<path d="M2.75 9.25v1.5M6 6.5v7M9.25 3.5v13M12.5 6.5v7M15.75 8.25v3.5"/>'),
};

/* ── ikony przycisków (scena, nauka, listy) – ten sam zestaw, rysowane w tekście (1em) ── */
export const UI = {
  back: ui('<path d="M17 10H3.5M8.5 5l-5 5 5 5"/>'),
  menu: ui('<path d="M3 5.5h14M3 10h14M3 14.5h14"/>'),
  close: ui('<path d="M4.5 4.5l11 11M15.5 4.5l-11 11"/>'),
  guitar: ui(FRETS),
  piano: ui(KEYS),
  grid: ui('<path d="M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z"/>'),
  backing: ui(METRO),
  play: ui(`<path d="M5.5 3.5l11 6.5-11 6.5z" ${F}/>`),
  stop: ui(`<path d="M4.5 4.5h11v11h-11z" ${F}/>`),
  form: ui(BARS),
  loop: ui('<path d="M3 11V6.25h12.5M12.5 3.25l3 3-3 3"/><path d="M17 9v4.75H4.5M7.5 16.75l-3-3 3-3"/>'),
  swap: ui('<path d="M3 6.5h13M12.5 3l3.5 3.5-3.5 3.5"/><path d="M17 13.5H4M7.5 10L4 13.5 7.5 17"/>'),
  edit: ui('<path d="M3.5 16.5v-3.25L13.25 3.5l3.25 3.25-9.75 9.75z"/><path d="M11 5.75l3.25 3.25"/>'),
  star: ui(STAR),
  starOn: ui(STAR.replace('/>', ` ${F}/>`)),
  check: ui('<path d="M3.5 10.5l4 4 9-9.5"/>'),
};
