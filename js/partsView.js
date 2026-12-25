// partsView.js — Pracownia partii: linie 2. i 3. gitary dla każdej sekcji utworu.
// Propozycje → odsłuch z podkładem → wybór → poprawki pojedynczych dźwięków → tab dla zespołu.

import { renderSong, transposeKey, transposeChord, formatKey, chordTones, keyPrefersFlats } from '../src/lib/chordTools.js';
import { store, TUNINGS } from './store.js';
import { stringMidis } from './instruments.js';
import { songPlan } from './coach.js';
import { Follower, sectionBars, meter } from './timeline.js';
import { Player, previewNote, warmNotes } from './audio.js';
import { sectionLevels } from './arranger.js';
import { UI } from './icons.js';
import { askConfirm } from './dialog.js';
import { engrave } from './engrave.js';
import { engravePiano } from './engravePiano.js';
import { guitarChord } from './chords.js';
import { createEditor } from './editorView.js';
import { createPianoEditor } from './pianoEditorView.js';
import { applyPattern } from './pianoEditor.js';
import { lessonById, lessonsOfPath, PATHS, PRACTICE_SONG } from './editorLessons.js';
import { scalePcs } from './parts.js';
import { ROLES, GUITARS, proposals, stepNote, snapToChord, partTips, tabSVG, neckSVG, partToText, sectionSpans, sectionLength, delayBeats, g1Line } from './parts.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STD = TUNINGS.standard.notes;
let cleanup = null;
export function leaveParts() { cleanup?.(); }

/** Wspólny kontekst utworu dla Pracowni i sceny. */
export function partsSong(id, raw0 = null) {
  const raw = raw0 || store.getSong(id); if (!raw) return null;
  const st = store.settings;
  const prefs = store.songPrefs(id);
  const song = renderSong(raw, { ...st.chord, transpose: prefs.transpose, capo: prefs.capo, instrument: 'guitar' });
  const tuning = /^bass/.test(st.guitar.tuning) ? STD : TUNINGS[st.guitar.tuning]?.notes || STD;
  const open = stringMidis(tuning);
  const capo = song.capo || 0;
  const frets = Math.max(15, st.guitar.frets || 15);
  const secs = song.sections.map((sec) => {
    const key = transposeKey(sec.key || song.key, capo);
    return { name: sec.name, key, chords: sec.chords.map((c) => transposeChord(c, capo, { targetKey: key, sourceKey: sec.key || song.key })) };
  });
  const plan = songPlan(secs, { guitar: { midis: open, frets, capo } });
  const m = meter(raw.timeSignature);
  const bpm = prefs.bpm || raw.bpm || null;
  const ctxOf = (s) => ({
    chords: secs[s].chords, bars: sectionBars(raw.sections[s]), beats: m.beats, compound: m.compound,
    key: secs[s].key, window: plan[s].window, open, capo, frets, bpm,
  });
  const names = tuning.map((n, i) => (i === tuning.length - 1 ? n.toLowerCase() : n));
  return { raw, song, plan, ctxOf, names, bpm, capo, m };
}

/**
 * Powtarzające się sekcje (Refren ×4, Zwrotka 1/2 z tymi samymi akordami) to jedna sekcja:
 * ta sama nazwa (bez numeru) i te same takty. Partia leży pod pierwszym wystąpieniem i gra się w każdym.
 */
export function sectionGroups(raw) {
  const base = (n) => String(n || '').toLowerCase().replace(/\s*[x×]\s*\d+\s*$/, '').replace(/[\s\d.()]+$/, '').trim();
  const sig = raw.sections.map((sec) => `${base(sec.name)}|${JSON.stringify(sectionBars(sec))}`);
  const of = sig.map((k, i) => sig.indexOf(k));
  const members = {};
  of.forEach((c, i) => { (members[c] ||= []).push(i); });
  return { of, members, canon: Object.keys(members).map(Number) };
}
/** Partia sekcji z uwzględnieniem powtórek (starsze zapisy mogły leżeć pod dalszym wystąpieniem). */
export function groupPart(id, G, s, g) {
  const c = G.of[s] ?? s;
  return store.part(id, c, g) || (G.members[c] || []).map((i) => store.part(id, i, g)).find(Boolean) || null;
}
/** Nazwa sekcji z liczbą powtórzeń w utworze: „Refren ×4”. */
export function groupLabel(song, G, s) {
  const m = G.members[G.of[s]] || [s];
  const reps = m.reduce((a, i) => a + (song.sections[i].repeat || 1), 0);
  const name = m.length > 1 ? song.sections[s].name.replace(/\s*\d+\s*$/, '') : song.sections[s].name;
  return { name, reps, count: m.length };
}

/** Zdarzenia melodii dla odtwarzacza: dźwięki partii w oknie [from, to) uderzeń sekcji, przesunięte do czasu absolutnego. */
export function partEvents(part, g, from, to, absFrom, { delay = true, compound = false, hands = 'both' } = {}) {
  if (!part) return [];
  return part.notes.flatMap((n, i) => (n.t >= from - 1e-6 && n.t < to - 1e-6 && (g !== 'pk' || hands === 'both' || n.h === hands)
    ? [{ beat: absFrom + (n.t - from), dur: n.d, midis: [n.m], voice: g === 'pk' ? 'piano' : 'eguitar', chan: g, delay: delay && part.role === 'delay' ? delayBeats(compound) : 0, swell: !!n.swell, vel: g === 'g3' ? 0.8 : 0.95, idx: i, g }]
    : []));
}

export function viewParts($view, id, { print = false, lesson = null } = {}) {
  cleanup?.();
  const L = lesson ? lessonById(lesson) : null;
  if (lesson && !L) { $view.innerHTML = '<p class="empty">Nie ma takiej lekcji. <a href="#/learn">Wróć</a></p>'; return; }
  if (L) id = PRACTICE_SONG.id;
  const P = partsSong(id, L ? PRACTICE_SONG : null);
  if (!P) { $view.innerHTML = '<p class="empty">Nie znaleziono utworu. <a href="#/">Wróć</a></p>'; return; }
  if (print) { viewPrint($view, id, P, print === 'print-pk'); return; }
  const { raw, song } = P;
  const player = new Player();
  const ui = { s: 0, g: 'g2', role: null, seed: 1 + Math.floor(Math.random() * 1000), props: null, sel: -1, playing: null, now: { g2: -1, g3: -1 }, hear: { g2: true, g3: true, pk: true, pkHands: 'both', backing: true } };
  const showPk = () => store.settings.instrument === 'piano' || G.canon.some((i) => groupPart(id, G, i, 'pk'));
  // pianista: Pianino pierwsze
  const TABS = () => (!showPk() ? GUITARS : store.settings.instrument === 'piano' ? [['pk', 'Pianino'], ...GUITARS] : [...GUITARS, ['pk', 'Pianino']]);
  const G = sectionGroups(raw);
  if (!G.canon.includes(ui.s)) ui.s = G.of[ui.s] ?? 0;
  if (store.settings.instrument === 'piano') ui.g = 'pk'; // pianista zaczyna od swojej partii
  const lp = {};
  const part = (g = ui.g, s = ui.s) => (L ? lp[`${g}:${s}`] || null : groupPart(id, G, s, g));
  const ctx = () => P.ctxOf(ui.s);
  const roleOf = () => ui.role || part()?.role || (ui.g === 'g3' && part('g2') ? 'harm' : ui.g === 'g3' ? 'swell' : 'riff');
  const chordNames = () => song.sections[ui.s].displayChords;

  function render() {
    if (ui.ed) { ui.ed.render(); return; }
    if (ui.g === 'pk') { renderPiano(); return; }
    const c = ctx();
    const cur = part();
    const role = roleOf();
    // harmonia: do 1. gitary (góra jej akordów) albo do drugiej gitary prowadzącej (gdy ma partię)
    const other = ui.g === 'g3' ? 'g2' : 'g3';
    const leadSrc = part(other);
    const hsrc = ui.harmSrc || (leadSrc ? 'lead' : 'g1');
    const src = hsrc === 'lead' && leadSrc ? leadSrc : g1Line(c);
    const pk = `${ui.s}|${ui.g}|${role}|${ui.seed}|${hsrc}|${JSON.stringify(src?.notes || [])}`;
    if (!ui.props || ui.propsKey !== pk) {
      ui.props = proposals(c, role, ui.seed, src);
      ui.propsKey = pk;
    }
    const same = G.canon.filter((i) => i !== ui.s && JSON.stringify(song.sections[i].chords) === JSON.stringify(song.sections[ui.s].chords) && raw.sections[i].bars === raw.sections[ui.s].bars);
    const tips = cur ? partTips(cur, c) : [];
    const has = (s, g) => !!groupPart(id, G, s, g);
    const lbl = (i) => { const x = groupLabel(song, G, i); return `${esc(x.name)}${x.reps > 1 ? ` <small class="tr">×${x.reps}</small>` : ''}`; };
    $view.innerHTML = `
    <section class="parts">
      <header class="pt-head">
        <a class="btn ghost" href="#/song/${encodeURIComponent(id)}" aria-label="Wróć do utworu">${UI.back}</a>
        <div class="pt-title"><small>${showPk() ? 'Partie zespołu' : 'Partie gitar'}</small><strong>${esc(raw.title)}</strong>
          <span>${esc(formatKey(song.soundingKey, store.settings.chord))}${P.capo ? ` · capo ${P.capo}` : ''}${P.bpm ? ` · ${Math.round(P.bpm)} BPM` : ''}</span></div>
        <button class="btn" id="pt-play">${ui.playing ? `${UI.stop}<span class="lbl"> Stop</span>` : `${UI.play}<span class="lbl"> Graj sekcję</span>`}</button>
      </header>
      ${P.bpm ? '' : '<p class="pt-warn">Ten utwór nie ma tempa – ustaw je w menu ☰ utworu, żeby słyszeć partie z podkładem.</p>'}
      <nav class="pt-secs" aria-label="Sekcje">${G.canon.map((i, n) => `<button data-s="${i}" class="${i === ui.s ? 'on' : ''}"><b class="tn">${n + 1}</b>${lbl(i)}${has(i, 'g2') || has(i, 'g3') ? `<i class="pt-dots">${has(i, 'g2') ? '<i class="d2"></i>' : ''}${has(i, 'g3') ? '<i class="d3"></i>' : ''}</i>` : ''}</button>`).join('')}</nav>
      <div class="pt-chords">${P.capo ? `<small class="pt-capo">${store.settings.instrument === 'piano' ? `chwyty gitary z capo ${P.capo} · brzmi w ${esc(formatKey(song.soundingKey, store.settings.chord))}` : `chwyty z capo ${P.capo}`}</small>` : ''}${sectionSpans(c).map((sp) => `<span>${esc(chordNames()[sp.ci])}</span>`).join('')}</div>
      <div class="pt-bar">
        <div class="seg big" id="pt-g">${TABS().map(([g, l]) => `<button data-v="${g}" class="${ui.g === g ? 'on' : ''}">${l}${has(ui.s, g) ? ' ✓' : ''}</button>`).join('')}</div>
        <div class="seg" id="pt-role">${ROLES.map((r) => `<button data-v="${r.value}" class="${role === r.value ? 'on' : ''}" title="${esc(r.hint)}">${esc(r.short)}</button>`).join('')}</div>
      </div>
      ${role === 'harm' ? `<div class="pt-bar"><span class="muted small">Harmonia do:</span><div class="seg" id="pt-hsrc">
        <button data-v="g1" class="${hsrc === 'g1' ? 'on' : ''}" title="Górny dźwięk akordów gitary rytmicznej">1. gitary (akordy)</button>
        <button data-v="lead" class="${hsrc === 'lead' && leadSrc ? 'on' : ''}" ${leadSrc ? '' : 'disabled title="Ta gitara nie ma jeszcze partii w tej sekcji"'}>${GUITARS.find(([g]) => g === other)[1]}</button></div></div>` : ''}

      <div class="pt-card pt-cur${cur ? '' : ' empty'}">
        ${cur ? `<div class="pt-card-h"><strong>${GUITARS.find(([g]) => g === ui.g)[1]}${cur ? ` · ${esc(ROLES.find((r) => r.value === cur.role)?.short)} – ${esc(cur.name)}` : ''}</strong>
          ${cur ? `<button class="btn small" id="pt-hear-cur">${UI.play} Posłuchaj</button><button class="btn small ghost" id="pt-del">Usuń partię</button>` : ''}</div>` : ''}
        ${cur ? `<div class="pt-tab" id="pt-tab">${tabSVG(cur, c, { sel: ui.sel, now: ui.now[ui.g], width: 900, gap: 14, chordNames: chordNames(), used: true })}</div>
          <div class="pt-edit" id="pt-edit">
            ${ui.sel >= 0 ? `<span class="muted small">Dźwięk ${ui.sel + 1}/${cur.notes.length}:</span>
              <button class="btn small" data-ed="up">▲ wyżej</button><button class="btn small" data-ed="down">▼ niżej</button>
              <button class="btn small" data-ed="left">◀ wcześniej</button><button class="btn small" data-ed="right">później ▶</button>
              <button class="btn small" data-ed="long">dłużej</button><button class="btn small" data-ed="short">krócej</button>
              <button class="btn small" data-ed="chord">na dźwięk akordu</button><button class="btn small" data-ed="dup">+ powtórz</button>
              <button class="btn small danger" data-ed="del">usuń</button>`
            : '<span class="muted small">Dotknij numeru w tabulaturze, żeby poprawić dźwięk: wyżej/niżej o krok skali, przesunąć w czasie, wydłużyć albo usunąć.</span>'}
          </div>
          <div class="pt-neck" id="pt-neck">${neckSVG(cur, c, { sel: ui.sel, now: ui.now[ui.g], nameOf: (m) => pcName(m - (c.capo || 0), transposeKey(c.key, -(c.capo || 0))) })}</div>
          ${tips.length ? `<ul class="pt-tips">${tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${same.length ? `<div class="pt-copy"><span class="muted small">Te same akordy:</span>${same.map((i) => `<button class="btn small" data-copy="${i}">Skopiuj do: ${esc(groupLabel(song, G, i).name)}${has(i, ui.g) ? ' (zastąp)' : ''}</button>`).join('')}</div>` : ''}`
        : `<p class="muted small">${GUITARS.find(([g]) => g === ui.g)[1]} – brak partii w tej sekcji. Wybierz propozycję poniżej.</p>`}
      </div>

      <div class="pt-props-h"><div class="pt-props-t"><h2>Propozycje: ${esc(ROLES.find((r) => r.value === role).label)}</h2>
        <p class="muted small">${esc(ROLES.find((r) => r.value === role).hint)}</p></div>
        <span class="pt-props-b"><button class="btn primary" id="pt-create">${cur ? 'Edytuj partię' : 'Stwórz sam'}</button>${role === 'harm' && !src ? '' : `<button class="btn" id="pt-new">${UI.swap} Nowe propozycje</button>`}</span></div>
      ${role === 'harm' && !src ? '<p class="pt-warn">Harmonia powstaje z linii 2. gitary – najpierw wybierz partię dla Gitary 2 w tej sekcji.</p>' : ''}
      <div class="pt-props">${ui.props.map((p, i) => `<div class="pt-card pt-prop${ui.playing === `p${i}` ? ' playing' : ''}">
        <div class="pt-card-h"><strong>${esc(p.name)}</strong><small>${esc(p.desc)}</small></div>
        <div class="pt-tab small" data-prop="${i}">${propTab(p, i)}</div>
        <div class="btn-row"><button class="btn small" data-hear="${i}">${ui.playing === `p${i}` ? `${UI.stop} Stop` : `${UI.play} Posłuchaj`}</button>
          <button class="btn small pick" data-pick="${i}">${cur ? 'Zastąp moją partią' : 'Wybierz'}</button></div></div>`).join('')}</div>

      <div class="pt-foot">
        <label class="check"><input type="checkbox" id="pt-hb" ${ui.hear.backing ? 'checked' : ''}> podkład</label>
        <label class="check"><input type="checkbox" id="pt-h2" ${ui.hear.g2 ? 'checked' : ''}> słychać Gitarę 2</label>
        <label class="check"><input type="checkbox" id="pt-h3" ${ui.hear.g3 ? 'checked' : ''}> słychać Gitarę 3</label>
        <a class="btn" href="#/parts/${encodeURIComponent(id)}/print">Tabulatura PDF</a>
      </div>
    </section>`;
    // podglądy w skali 1:1 – szerokość kontenera znana dopiero po wstawieniu; cyfry i nazwy strun mają wtedy 12 px
    $view.querySelectorAll('.pt-props .pt-tab[data-prop]').forEach((el) => { const w = el.clientWidth; if (!w) return;
      el.innerHTML = propTab(ui.props[Number(el.dataset.prop)], Number(el.dataset.prop), w);
      const svg = el.firstElementChild, vw = svg?.viewBox?.baseVal?.width; // gęsta partia: przewija się w bok zamiast maleć
      if (vw > w + 1) svg.style.setProperty('min-width', `${Math.round(vw)}px`, 'important');
    });
    bind();
  }
  function propTab(p, i, width = innerWidth >= 700 ? 620 : 340) {
    return tabSVG(p, ctx(), { width, scale: 1, gap: innerWidth >= 1000 ? 22 : innerWidth >= 700 ? 18 : 16, now: ui.playing === `p${i}` ? ui.now.prop : -1, used: true });
  }

  function save(p) {
    if (L) { lp[`${ui.g}:${ui.s}`] = p; return; }
    // jedna partia na całą grupę powtórek – zapis pod pierwszym wystąpieniem, stare kopie pod dalszymi znikają
    for (const i of G.members[ui.s] || []) if (i !== ui.s && store.part(id, i, ui.g)) store.setPart(id, i, ui.g, null);
    store.setPart(id, ui.s, ui.g, p);
  }

  function bind() {
    document.getElementById('pt-play').onclick = () => (ui.playing ? stop() : play('both'));
    document.querySelector('.pt-secs').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { stop(); ui.s = Number(b.dataset.s); ui.sel = -1; ui.role = null; ui.props = null; render(); } };
    document.getElementById('pt-g').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { ui.g = b.dataset.v; ui.sel = -1; ui.role = null; ui.props = null; render(); } };
    document.getElementById('pt-role').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { ui.role = b.dataset.v; ui.props = null; render(); } };
    const hs = document.getElementById('pt-hsrc');
    if (hs) hs.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && !b.disabled) { ui.harmSrc = b.dataset.v; ui.props = null; render(); } };
    document.getElementById('pt-new')?.addEventListener('click', () => { ui.seed += 3; ui.props = null; render(); });
    document.getElementById('pt-create').onclick = () => { stop(false); openEditor(); };
    document.getElementById('pt-hear-cur')?.addEventListener('click', () => play('cur'));
    document.getElementById('pt-del')?.addEventListener('click', async () => {
      if (await askConfirm('Usunąć partię tej gitary w tej sekcji?', { okLabel: 'Usuń', danger: true })) { save(null); ui.sel = -1; render(); }
    });
    document.querySelector('.pt-props').onclick = (e) => {
      const h = e.target.closest('[data-hear]');
      if (h) { const i = Number(h.dataset.hear); if (ui.playing === `p${i}`) stop(); else play(`p${i}`); return; }
      const p = e.target.closest('[data-pick]');
      if (p) { const pr = ui.props[Number(p.dataset.pick)]; save(structuredClone({ role: pr.role, variant: pr.variant, seed: pr.seed, name: pr.name, notes: pr.notes })); ui.sel = -1; render(); }
    };
    document.getElementById('pt-tab')?.addEventListener('click', (e) => {
      const n = e.target.closest('[data-i]'); if (!n) return;
      ui.sel = Number(n.dataset.i) === ui.sel ? -1 : Number(n.dataset.i);
      const note = part()?.notes[ui.sel]; if (note && !ui.playing) previewNote(note.m, store.settings.practice.volume, 'guitar');
      render();
    });
    document.getElementById('pt-neck')?.addEventListener('click', (e) => {
      const n = e.target.closest('[data-i]'); if (!n) return;
      ui.sel = Number(n.dataset.i); render();
    });
    document.getElementById('pt-edit')?.addEventListener('click', (e) => { const b = e.target.closest('[data-ed]'); if (b) edit(b.dataset.ed); });
    document.querySelector('.pt-copy')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy]'); if (!b) return;
      store.setPart(id, Number(b.dataset.copy), ui.g, structuredClone(part()));
      render();
    });
    const hear = (k, el) => el?.addEventListener('change', (e) => { ui.hear[k] = e.target.checked; });
    hear('backing', document.getElementById('pt-hb')); hear('g2', document.getElementById('pt-h2')); hear('g3', document.getElementById('pt-h3'));
  }


  /* ───── Pracownia: pianino ───── */
  /** Nazwy akordów dla pianina: brzmiące (bez capo), pisownia wg tonacji sekcji. */
  const pianoNames = () => { const capo = P.capo || 0, c = ctx(); return capo ? chordNames().map((n) => transposeChord(n, capo, { targetKey: c.key, sourceKey: transposeKey(c.key, -capo) })) : chordNames(); };
  function renderPiano() {
    const c = ctx(), cur = part();
    const has = (s, g) => !!groupPart(id, G, s, g);
    const lbl = (i) => { const x = groupLabel(song, G, i); return `${esc(x.name)}${x.reps > 1 ? ` <small class="tr">×${x.reps}</small>` : ''}`; };
    const same = G.canon.filter((i) => i !== ui.s && JSON.stringify(song.sections[i].chords) === JSON.stringify(song.sections[ui.s].chords) && raw.sections[i].bars === raw.sections[ui.s].bars);
    $view.innerHTML = `
    <section class="parts">
      <header class="pt-head">
        <a class="btn ghost" href="#/song/${encodeURIComponent(id)}" aria-label="Wróć do utworu">${UI.back}</a>
        <div class="pt-title"><small>Partie zespołu</small><strong>${esc(raw.title)}</strong>
          <span>${esc(formatKey(song.soundingKey, store.settings.chord))}${P.bpm ? ` · ${Math.round(P.bpm)} BPM` : ''}</span></div>
        <button class="btn" id="pt-play">${ui.playing ? `${UI.stop}<span class="lbl"> Stop</span>` : `${UI.play}<span class="lbl"> Graj sekcję</span>`}</button>
      </header>
      ${P.bpm ? '' : '<p class="pt-warn">Ten utwór nie ma tempa – ustaw je w menu ☰ utworu, żeby słyszeć partie z podkładem.</p>'}
      <nav class="pt-secs" aria-label="Sekcje">${G.canon.map((i, n) => `<button data-s="${i}" class="${i === ui.s ? 'on' : ''}"><b class="tn">${n + 1}</b>${lbl(i)}${has(i, 'g2') || has(i, 'g3') || has(i, 'pk') ? `<i class="pt-dots">${has(i, 'g2') ? '<i class="d2"></i>' : ''}${has(i, 'g3') ? '<i class="d3"></i>' : ''}${has(i, 'pk') ? '<i class="dp"></i>' : ''}</i>` : ''}</button>`).join('')}</nav>
      <div class="pt-chords">${sectionSpans(c).map((sp) => `<span>${esc(pianoNames()[sp.ci])}</span>`).join('')}</div>
      <div class="pt-bar"><div class="seg big" id="pt-g">${TABS().map(([g, l]) => `<button data-v="${g}" class="${ui.g === g ? 'on' : ''}">${l}${has(ui.s, g) ? ' ✓' : ''}</button>`).join('')}</div></div>
      <div class="pt-card pt-cur${cur ? '' : ' empty pk-empty'}">
        ${cur ? `<div class="pt-card-h"><strong>${esc(cur.name || 'Moja partia')}</strong>
          <button class="btn small" id="pt-hear-cur">${UI.play} Posłuchaj</button><button class="btn small ghost" id="pt-del">Usuń partię</button></div>` : ''}
        ${cur ? `<div class="pt-tab" id="pt-tab">${pianoMiniSVG(cur, c)}</div>${PR_LEGEND}` : '<p class="muted">Brak partii w tej sekcji.</p>'}
        <div class="btn-row"><button class="btn primary" id="pt-create">${cur ? 'Edytuj partię' : 'Stwórz partię'}</button>${cur ? `<a class="btn small" href="#/parts/${encodeURIComponent(id)}/print-pk">Nuty PDF</a>` : ''}
          ${same.length && cur ? same.map((i) => `<button class="btn small" data-copy="${i}">Skopiuj do: ${esc(groupLabel(song, G, i).name)}${has(i, 'pk') ? ' (zastąp)' : ''}</button>`).join('') : ''}</div>
      </div>
      ${cur ? '' : `<h2 class="pt-props-h">Na początek</h2>${PR_LEGEND}
      <div class="pt-props">${pianoStarters(c).map((p, i) => `<div class="pt-card pt-prop">
        <div class="pt-card-h"><strong>${p.name}</strong><small>${p.desc}</small></div>
        <div class="pt-tab small">${pianoMiniSVG(p, c)}</div>
        <div class="btn-row"><button class="btn small" data-shear="${i}">${ui.playing === `s${i}` ? `${UI.stop} Stop` : `${UI.play} Posłuchaj`}</button><button class="btn small pick" data-start="${i}">Wybierz</button></div></div>`).join('')}</div>`}
    </section>`;
    fitPianoNames($view);
    document.querySelector('.pt-props')?.addEventListener('click', (e) => { const h = e.target.closest('[data-shear]'); if (h) { const k = `s${h.dataset.shear}`; if (ui.playing === k) stop(); else play(k); return; } const b = e.target.closest('[data-start]'); if (!b) return; stop(false); const p = pianoStarters(ctx())[Number(b.dataset.start)]; save({ role: 'piano', name: p.name, notes: p.notes }); render(); });
    document.getElementById('pt-play').onclick = () => (ui.playing ? stop() : play('both'));
    document.querySelector('.pt-secs').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { stop(); ui.s = Number(b.dataset.s); render(); } };
    document.getElementById('pt-g').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { stop(); ui.g = b.dataset.v; ui.sel = -1; ui.role = null; ui.props = null; render(); } };
    document.getElementById('pt-create').onclick = () => { stop(false); openEditor(); };
    document.getElementById('pt-hear-cur')?.addEventListener('click', () => (ui.playing ? stop() : play('cur')));
    document.getElementById('pt-del')?.addEventListener('click', async () => { if (await askConfirm('Usunąć partię pianina w tej sekcji?', { okLabel: 'Usuń', danger: true })) { save(null); render(); } });
    $view.querySelector('.btn-row').addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (b) { store.setPart(id, Number(b.dataset.copy), 'pk', structuredClone(part())); render(); } });
  }

  /* ───── edytor partii (Prosty / Pełny) ───── */
  function openEditor() {
    if (ui.g === 'pk') {
      const capo = P.capo || 0;
      ui.ed = createPianoEditor({
        $view, ctx, start: part(), secName: groupLabel(song, G, ui.s).name, hear: ui.hear,
        chordNames: () => pianoNames(),
        nameOf: (c, m) => pcName(m, c.key),
        playing: () => ui.playing === 'cr', play: () => play('cr'), stop: () => stop(),
        save, close: () => { stop(false); if (L) { location.hash = '#/learn'; return; } ui.ed = null; render(); },
        lesson: L ? lessonCtl : null,
      });
      render(); window.scrollTo(0, 0); return;
    }
    const other = ui.g === 'g3' ? 'g2' : 'g3';
    ui.ed = createEditor({
      $view, ctx, start: part(), g: ui.g, mode: roleOf() === 'harm' ? 'harm' : 'line', secName: groupLabel(song, G, ui.s).name, chordNames, hear: ui.hear,
      nameOf: (c, m) => (c.capo && store.settings.guitar.capoLabels === 'sound' ? pcName(m, c.key) : pcName(m - (c.capo || 0), transposeKey(c.key, -(c.capo || 0)))),
      otherPart: () => part(other),
      playing: () => ui.playing === 'cr', play: () => play('cr'), stop: () => stop(),
      save, lesson: L ? lessonCtl : null,
      close: (role) => { stop(false); if (L) { location.hash = '#/learn'; return; } ui.ed = null; if (role) { ui.role = role; ui.props = null; } ui.sel = -1; render(); },
    });
    render();
    window.scrollTo(0, 0);
  }
  const crPart = () => ui.demoCur || ui.ed.part();

  /* ───── lekcja tworzenia: pasek kroku, podświetlenie, sprawdzenie, przykład ───── */
  const LS = { step: 0, fails: 0, res: null, stats: { fill: 0, afterFill: 0, keys: 0, edits: 0 } };
  const lessonCtl = L && {
    full: L.full,
    cls: () => ' ed-ls' + (L.steps[LS.step].focus && !(LS.res && LS.res.every((x) => x.ok)) ? ` ls-${L.steps[LS.step].focus}` : ''),
    onEdit: () => { LS.stats.edits++; LS.stats.afterFill++; if (LS.res && !LS.res.every((x) => x.ok)) LS.res = null; },
    onAction: (p) => { if (p === 'fill') { LS.stats.fill++; LS.stats.afterFill = -1; } },
    bar: () => {
      const list = lessonsOfPath(L.path), i = list.indexOf(L), N = L.steps.length;
      const ok = LS.res && LS.res.every((x) => x.ok);
      const next = list[i + 1];
      const demo = ui.playing === 'cr' && ui.demoCur;
      return `<div class="ls-bar${ok ? ' done' : ''}">
        <div class="ls-hd"><small>Lekcja ${i + 1} z ${list.length} · ${esc(PATHS.find((p) => p.id === L.path).title.replace(/^Tworzenie – (.)/, (_, c) => c.toUpperCase()))}</small><strong>${esc(L.title)}</strong></div>
        ${ok ? `<p class="ls-txt ls-ok">Gotowe. Ćwiczenie nie zapisuje się w żadnym utworze.</p>`
    : `<p class="ls-txt"><b>Krok ${LS.step + 1} z ${N}</b><span>${esc(L.steps[LS.step].text)}</span></p>`}
        ${LS.res ? `<ul class="ls-res">${LS.res.map((x) => `<li class="${x.ok ? 'ok' : 'no'}">${esc(x.label)}</li>`).join('')}</ul>
          ${!ok && LS.fails ? `<p class="ls-hint">${esc(L.hint)}</p>` : ''}` : ''}
        <div class="ls-act">
          ${ok ? `${next ? `<a class="btn primary" href="#/tworz/${next.id}">Następna lekcja</a>` : ''}<a class="btn" href="#/learn">Lista lekcji</a>`
    : `${LS.step ? '<button class="btn small ghost" data-lz="prev">Wstecz</button>' : ''}
          ${L.solution ? `<button class="btn small ghost" data-lz="demo">${demo ? 'Stop' : 'Przykład'}</button>` : ''}
          ${L.solution && LS.fails >= 3 ? '<button class="btn small ghost" data-lz="sol">Pokaż rozwiązanie</button>' : ''}
          ${LS.step < N - 1 ? '<button class="btn small primary" data-lz="next">Dalej</button>' : ''}
          <button class="btn small${LS.step === N - 1 || LS.res ? ' primary' : ' ghost'}" data-lz="check">Sprawdź</button>`}
        </div>
      </div>`;
    },
    after: () => {
      const bar = $view.querySelector('.ls-bar'); if (!bar) return;
      const ok = LS.res && LS.res.every((x) => x.ok);
      if (!ok) for (const el of $view.querySelectorAll(L.steps[LS.step].hl)) el.classList.add('ls-hl');
      bar.onclick = (e) => {
        const b = e.target.closest('[data-lz]'); if (!b || b.disabled) return;
        e.stopPropagation();
        const k = b.dataset.lz, N = L.steps.length;
        if (k === 'prev') LS.step = Math.max(0, LS.step - 1);
        else if (k === 'next') LS.step = Math.min(N - 1, LS.step + 1);
        else if (k === 'check') {
          LS.res = L.check(ui.ed.part(), ctx(), LS.stats);
          if (LS.res.every((x) => x.ok)) { store.setLessonDone(L.id); stop(false); } else LS.fails++;
        } else if (k === 'demo') {
          if (ui.playing) { stop(); return; }
          ui.demoNext = L.solution(ctx()); play('cr'); return;
        } else if (k === 'sol') { stop(false); ui.ed.load(L.solution(ctx())); LS.step = N - 1; LS.res = null; }
        ui.ed.render();
      };
    },
  };


  function edit(what) {
    const p = structuredClone(part()); if (!p || ui.sel < 0) return;
    const c = ctx();
    const g = c.compound ? 1 : 0.5;
    const len = sectionLength(c);
    let n = p.notes[ui.sel];
    if (what === 'up' || what === 'down') n = stepNote(n, what === 'up' ? 1 : -1, c);
    else if (what === 'chord') n = snapToChord(n, c);
    else if (what === 'left') n = { ...n, t: Math.max(0, n.t - g) };
    else if (what === 'right') n = { ...n, t: Math.min(len - g, n.t + g) };
    else if (what === 'long') n = { ...n, d: Math.min(len - n.t, n.d + g) };
    else if (what === 'short') n = { ...n, d: Math.max(g, n.d - g) };
    else if (what === 'del') { p.notes.splice(ui.sel, 1); ui.sel = Math.min(ui.sel, p.notes.length - 1); save(p.notes.length ? p : null); render(); return; }
    else if (what === 'dup') {
      const t = n.t + n.d;
      if (t < len - 1e-6) { p.notes.splice(ui.sel + 1, 0, { ...n, t, d: Math.min(n.d, len - t) }); ui.sel += 1; }
      p.notes.sort((a, b) => a.t - b.t); save(p); render(); return;
    }
    p.notes[ui.sel] = n;
    const keep = n;
    p.notes.sort((a, b) => a.t - b.t);
    ui.sel = p.notes.indexOf(keep);
    p.edited = true;
    save(p);
    if (!ui.playing) previewNote(n.m, store.settings.practice.volume, 'guitar');
    render();
  }

  /** Odtwarzanie sekcji w pętli: 'both' – zapisane partie, 'cur' – bieżąca gitara, 'pN' – propozycja N (razem z drugą gitarą). */
  function play(what) {
    stop(false);
    ui.demoCur = what === 'cr' ? ui.demoNext || null : null; ui.demoNext = null;
    if (!P.bpm) { render(); return; }
    const c = ctx();
    const f = new Follower(raw, { mode: 'loop', start: ui.s });
    const levels = sectionLevels(P.plan.map((p) => p.role));
    const parts = {
      g2: what.startsWith('p') && ui.g === 'g2' ? ui.props[Number(what.slice(1))] : part('g2'),
      g3: what.startsWith('p') && ui.g === 'g3' ? ui.props[Number(what.slice(1))] : part('g3'),
    };
    parts.pk = what.startsWith('s') ? pianoStarters(c)[Number(what.slice(1))] : part('pk');
    if (what.startsWith('s')) parts.g2 = parts.g3 = null;
    if (what === 'cur') for (const g of Object.keys(parts)) if (g !== ui.g) parts[g] = null;
    if (what === 'cr') parts[ui.g] = crPart();
    warmNotes(Object.entries(parts).flatMap(([g, p]) => (p ? p.notes.map((n) => [g === 'pk' ? 'piano' : 'eguitar', n.m]) : [])));
    let secPos = 0, lastBeats = 0;
    ui.playing = what; ui.now = { g2: -1, g3: -1, prop: -1 };
    const spans = sectionSpans(c);
    player.start({
      bpm: P.bpm * (what === 'cr' ? store.settings.editor.tempo || 1 : 1), timeSignature: raw.timeSignature,
      options: { metronome: !ui.hear.backing, countIn: false, volume: store.settings.practice.volume, instrument: 'guitar', backing: ui.hear.backing ? {} : null },
      nextStep: () => {
        const st = f.next();
        if (st) { secPos = st.barStart ? st.bar * c.beats : secPos + lastBeats; lastBeats = st.beats; }
        return st;
      },
      getChord: (step) => {
        const sp = spans.find((x) => x.ci === step.c && x.bar === step.bar) || spans[0];
        try {
          const t = chordTonesOf(sp.chord, c.key);
          return t ? { ...t, level: levels[ui.s], sectionStart: step.bar === 0 && step.barStart } : null;
        } catch { return null; }
      },
      getMelody: (from, to) => ['g2', 'g3', 'pk'].flatMap((g) => (ui.hear[g] ? partEvents(parts[g], g, secPos, secPos + (to - from), from, { compound: !!c.compound, hands: ui.hear.pkHands }) : [])),
      onMelody: (ev) => {
        const isProp = what.startsWith('p') && ev.g === ui.g;
        if (isProp) ui.now.prop = ev.idx; else ui.now[ev.g] = ev.idx;
        markNow(isProp ? `.pt-prop.playing .tb-n` : ev.g === ui.g ? (ui.ed ? '#cr-tab .tb-n' : '#pt-tab .tb-n') : null, ev.idx);
        if (!isProp && ev.g === ui.g) markNow('#pt-neck .nk-n', ev.idx);
      },
    });
    render();
  }
  function markNow(sel, i) {
    if (!sel) return;
    document.querySelectorAll(sel).forEach((x) => x.classList.toggle('now', (x.dataset.all || x.dataset.i).split(',').map(Number).includes(i)));
  }
  function stop(redraw = true) {
    const was = ui.playing;
    player.stop(); ui.playing = null; ui.now = { g2: -1, g3: -1, prop: -1 }; ui.demoCur = null;
    if (redraw && was) render();
  }

  const onKey = (e) => {
    if (ui.ed) { if (L && /^[0-9]$/.test(e.key) && !e.target.closest('input, select, textarea')) LS.stats.keys++; ui.ed.key(e); return; }
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === ' ') { e.preventDefault(); ui.playing ? stop() : play('both'); }
    else if (ui.sel >= 0 && { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Delete: 1, Backspace: 1 }[e.key]) {
      e.preventDefault();
      edit({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Delete: 'del', Backspace: 'del' }[e.key]);
    }
  };
  document.addEventListener('keydown', onKey);
  cleanup = () => { player.stop(); document.removeEventListener('keydown', onKey); cleanup = null; };
  if (L) { ui.s = L.sec; ui.g = L.g; if (L.start) lp[`${ui.g}:${ui.s}`] = L.start(ctx()); openEditor(); return; }
  render();
}

function chordTonesOf(name, key) {
  const t = chordTones(name, keyPrefersFlats(key));
  return t.tones.length ? { tones: t.tones, bass: t.bass || t.root } : null;
}

/* ───── taby dla zespołu (druk / PDF / tekst) ───── */

function viewPrint($view, id, P, piano = false) {
  const { raw, song } = P;
  const G = sectionGroups(raw);
  // forma raz, w jednej linijce: kolejne sekcje z powtórzeniami zwinięte („Refren ×2”)
  const form = [];
  song.sections.forEach((sec, s) => {
    const name = groupLabel(song, G, G.of[s]).name;
    const last = form[form.length - 1];
    if (last && last.name === name) last.n += sec.repeat || 1; else form.push({ name, n: sec.repeat || 1 });
  });
  const formLine = `Forma: ${form.map((f) => (f.n > 1 ? `${f.name} ×${f.n}` : f.name)).join(' – ')}`;
  const has = (g) => G.canon.some((s) => groupPart(id, G, s, g));
  let g = has('g2') || !has('g3') ? 'g2' : 'g3';
  if ((piano || (!has('g2') && !has('g3'))) && has('pk')) g = 'pk';

  // tekst (kopiuj / .txt) – jak dotąd, obie gitary
  const chunks = [];
  G.canon.forEach((s) => {
    const sec = song.sections[s];
    const c = P.ctxOf(s);
    const g2 = groupPart(id, G, s, 'g2'), g3 = groupPart(id, G, s, 'g3');
    if (!g2 && !g3) return;
    const L = groupLabel(song, G, s);
    const head = `[${L.name}${L.reps > 1 ? ` – ${L.reps}× w utworze` : ''}]  ${sectionSpans(c).map((sp) => sec.displayChords[sp.ci]).join(' ')}`;
    const parts = [g2 && `Gitara 2 – ${ROLES.find((r) => r.value === g2.role)?.short}: ${g2.name}\n${partToText(g2, c, P.names)}`,
      g3 && `Gitara 3 – ${ROLES.find((r) => r.value === g3.role)?.short}: ${g3.name}\n${partToText(g3, c, P.names)}`].filter(Boolean);
    const tips = [g2, g3].filter(Boolean).flatMap((p) => partTips(p, c).filter((t) => /^Delay/.test(t)));
    chunks.push(`${head}\n${[...new Set(tips)].join('\n')}${tips.length ? '\n' : ''}\n${parts.join('\n')}`);
  });
  const text = `${raw.title}${raw.artist ? ` – ${raw.artist}` : ''}\nTonacja: ${formatKey(song.soundingKey, store.settings.chord)}${P.capo ? ` · capo ${P.capo} (progi w tabie liczone od capo)` : ''}${P.bpm ? ` · ${Math.round(P.bpm)} BPM` : ''}\nOznaczenia: liczba = próg, ~ = swell (gałka głośności), jedna kreska = ósemka\n${formLine}\n\n${chunks.join('\n')}`;

  /** Partia pianina jako strony A4: system fortepianowy, akordy brzmiące (bez capo). */
  function pianoPages() {
    const secs = [];
    G.canon.forEach((s) => {
      const p = groupPart(id, G, s, 'pk'); if (!p) return;
      const c = P.ctxOf(s), L = groupLabel(song, G, s), capo = P.capo || 0;
      const names = capo ? song.sections[s].displayChords.map((n) => transposeChord(n, capo, { targetKey: c.key, sourceKey: transposeKey(c.key, -capo) })) : song.sections[s].displayChords;
      secs.push({ name: L.name, reps: L.reps, ctx: c, part: p, chordNames: names });
    });
    if (!secs.length) return [];
    const key = secs[0].ctx.key, BL = new Set([1, 3, 6, 8, 10]);
    const params = [`tonacja ${formatKey(song.soundingKey, store.settings.chord)}`, P.bpm ? `♩ = ${Math.round(P.bpm)}` : '', raw.timeSignature || '4/4', P.capo ? 'akordy brzmiące (gitary z capo)' : ''].filter(Boolean);
    return engravePiano({ title: raw.title, artist: raw.artist || '', part: 'Pianino', by: store.settings.printBy || '', params, form: formLine,
      footer: `${raw.title}${raw.artist ? ` – ${raw.artist}` : ''}`, sections: secs, meter: raw.timeSignature || '4/4', compound: !!secs[0].ctx.compound,
      flats: keyPrefersFlats(key), sigCount: [...scalePcs(key)].filter((pc) => BL.has(((pc % 12) + 12) % 12)).length });
  }

  /** Opracowanie jednej gitary jako strony A4. */
  function pages() {
    if (g === 'pk') return pianoPages();
    const secs = [], used = [];
    const open = P.ctxOf(0).open;
    G.canon.forEach((s) => {
      const p = groupPart(id, G, s, g); if (!p) return;
      const c = P.ctxOf(s), L = groupLabel(song, G, s);
      secs.push({ name: L.name, reps: L.reps, ctx: c, part: p, chordNames: song.sections[s].displayChords });
      for (const sp of sectionSpans(c)) {
        const name = song.sections[s].displayChords[sp.ci];
        if (name && !used.some((u) => u.name === name)) {
          let shape = null;
          try { const info = chordTones(song.sections[s].chords[sp.ci]); shape = info?.tones?.length ? guitarChord(info, open) : null; } catch { shape = null; }
          used.push({ name, shape });
        }
      }
    });
    if (!secs.length) return [];
    const tn = store.settings.guitar.tuning;
    const params = [`tonacja ${formatKey(song.soundingKey, store.settings.chord)}`, P.capo ? `capo ${P.capo}` : '', P.bpm ? `♩ = ${Math.round(P.bpm)}` : '', raw.timeSignature || '4/4',
      tn && tn !== 'standard' && !/^bass/.test(tn) ? `strój ${P.names.join(' ')}` : ''].filter(Boolean);
    return engrave({ title: raw.title, artist: raw.artist || '', part: GUITARS.find(([k]) => k === g)[1], by: store.settings.printBy || '',
      params, form: formLine, strings: open.length, chords: used, footer: `${raw.title}${raw.artist ? ` – ${raw.artist}` : ''}`, sections: secs });
  }

  function draw() {
    const pg = pages();
    $view.innerHTML = `<section class="parts pt-print">
    <div class="pt-head no-print"><a class="btn ghost" href="#/parts/${encodeURIComponent(id)}" aria-label="Wróć do Pracowni">${UI.back}</a>
      <div class="pt-title"><small>${g === 'pk' ? 'Nuty do druku' : 'Tabulatura do druku'}</small><strong>${esc(raw.title)}</strong></div>
      <button class="btn primary" id="pr-print">Zapisz PDF</button></div>
    <div class="pr-bar no-print">
      <div class="seg" id="pr-g">${[...GUITARS, ...(has('pk') ? [['pk', 'Pianino']] : [])].map(([k, l]) => `<button data-v="${k}" class="${k === g ? 'on' : ''}" ${has(k) ? '' : 'disabled'}>${l}</button>`).join('')}</div>
      <label class="pr-by">opracowanie: <input id="pr-by" type="text" maxlength="40" placeholder="imię" value="${esc(store.settings.printBy || '')}"></label>
      <span class="sp"></span>
      ${g === 'pk' ? '' : '<button class="btn" id="pr-copy">Kopiuj tekst</button><button class="btn" id="pr-txt">Pobierz .txt</button>'}
    </div>
    ${pg.length ? `<p class="pr-note no-print">${pg.length === 1 ? '1 strona A4' : `${pg.length} strony A4`} · w oknie druku wybierz „Zapisz jako PDF” i wyłącz nagłówki i stopki przeglądarki.</p>
    <div class="pr-pages">${pg.map((svg) => `<div class="pr-page">${svg}</div>`).join('')}</div>`
    : '<p class="muted">Ten utwór nie ma jeszcze partii. Wróć do Pracowni i wybierz propozycje dla sekcji.</p>'}
  </section>`;
    document.getElementById('pr-print').onclick = () => window.print();
    document.getElementById('pr-g').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && !b.disabled && b.dataset.v !== g) { g = b.dataset.v; draw(); } };
    const by = document.getElementById('pr-by');
    by.onchange = () => { store.setSetting('printBy', by.value.trim()); draw(); };
    if (g !== 'pk') document.getElementById('pr-copy').onclick = async () => { try { await navigator.clipboard.writeText(text); document.getElementById('pr-copy').textContent = 'Skopiowano'; } catch { /* brak zgody */ } };
    if (g !== 'pk') document.getElementById('pr-txt').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      a.download = `${raw.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'partie'} – partie gitar.txt`;
      document.body.appendChild(a); a.click(); a.remove();
    };
    document.title = `${raw.title} – ${g === 'pk' ? 'Pianino' : GUITARS.find(([k]) => k === g)[1]}`;
  }
  draw();
}


/** Nazwa dźwięku wg tonacji (bemole w tonacjach bemolowych). */
function pcName(m, key) {
  const pc = ((m % 12) + 12) % 12;
  return (keyPrefersFlats(key) ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])[pc];
}

/** Mała rolka partii pianina (Pracownia): paski obu rąk na tle taktów, kolory rąk jak w edytorze. */
/** Gotowe początki partii pianina: wzór lewej i prawej ręki na całą sekcję. */
const PIANO_STARTS = [
  ['Spokojnie', 'Lewa: długi bas · prawa: chwyty', 'pad', 'chords'],
  ['Rytmicznie', 'Lewa: oktawy · prawa: ostinato', 'oct', 'ost'],
  ['Płynnie', 'Lewa: pryma–kwinta · prawa: arpeggio', 'p5', 'arp'],
];
function pianoStarters(ctx) {
  const nb = Math.max(1, Math.ceil((sectionLength(ctx) || ctx.beats) / ctx.beats - 1e-6));
  return PIANO_STARTS.map(([name, desc, l, r]) => {
    let p = { notes: [] };
    p = applyPattern(p, ctx, 'l', l, 0, nb - 1);
    p = applyPattern(p, ctx, 'r', r, 0, nb - 1);
    return { name, desc, notes: p.notes };
  });
}
function pianoMiniSVG(part, ctx) {
  // rolka w HTML: wiersz na każdą użytą wysokość (bez pustych półtonów), belki grubsze, na szerszych ekranach z nazwą dźwięku
  const len = sectionLength(ctx) || ctx.beats, notes = part.notes || [];
  const wide = innerWidth >= 700, rh = wide ? 20 : 11, gapH = wide ? 10 : 6;
  const ms = [...new Set(notes.map((n) => n.m))].sort((a, b) => b - a);
  const lTop = Math.max(-Infinity, ...notes.filter((n) => n.h === 'l').map((n) => n.m));
  const rLow = Math.min(Infinity, ...notes.filter((n) => n.h === 'r').map((n) => n.m));
  const split = Number.isFinite(lTop) && Number.isFinite(rLow) && lTop < rLow; // przerwa między rękami
  const top = (m) => { const i = ms.indexOf(m); return 3 + i * rh + (split && m <= lTop ? gapH : 0); };
  const H = Math.max(wide ? 96 : 64, 6 + ms.length * rh + (split ? gapH : 0));
  const pc = (t) => ((t / len) * 100).toFixed(3);
  let g = '';
  for (let b = 0; b <= ctx.bars.length; b++) g += `<i class="prm-bar" style="left:${pc(Math.min(len, b * ctx.beats))}%"></i>`;
  notes.forEach((n, i) => {
    g += `<b class="tb-n pr-n ${n.h}" data-i="${i}" style="left:${pc(n.t)}%;width:calc(${pc(n.d)}% - 2px);top:${top(n.m)}px;height:${rh - 3}px">${wide ? pcName(n.m, ctx.key) : ''}</b>`;
  });
  const mid = (h) => { const xs = notes.filter((n) => n.h === h); return xs.length ? xs.reduce((a, n) => a + top(n.m) + rh / 2, 0) / xs.length : null; };
  let pr = mid('r'), pl = mid('l');
  if (pr !== null && pl !== null && pl - pr < 24) { const c = (pr + pl) / 2; pr = Math.max(10, c - 12); pl = Math.min(H - 10, c + 12); }
  const lab = (y, t, h, title) => (y === null ? '' : `<span class="pr-hand ${h}" style="top:${Math.round(Math.min(H - 8, Math.max(8, y)))}px" title="${title}">${t}</span>`);
  return `<div class="pr-wrap prm-wrap">${lab(pr, 'P', 'r', 'prawa ręka')}${lab(pl, 'L', 'l', 'lewa ręka')}<div class="prm" style="height:${H}px" role="img" aria-label="Partia pianina">${g}</div></div>`;
}
const PR_LEGEND = '<p class="pr-legend"><span><b class="r">P</b> prawa ręka</span><span><b class="l">L</b> lewa ręka</span></p>';
/** Nazwy dźwięków na belkach rolki: usuń tam, gdzie się nie mieszczą. */
function fitPianoNames(root) {
  root.querySelectorAll('.prm .pr-n').forEach((el) => { if (el.textContent && el.scrollWidth > el.clientWidth + 0.5) el.textContent = ''; });
}
