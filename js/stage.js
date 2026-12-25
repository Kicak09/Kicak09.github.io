// stage.js — widok sceniczny utworu: duży gryf/klawiatura, bieżący i następny akord, sekcje jednym dotknięciem.
// Sterowanie bez rąk: prowadzenie w tempie (forma utworu albo pętla sekcji) i pedał/klawiatura.

import {
  renderSong, formatChord, formatKey, transposeKey, transposeChord, interval, capoOptions, scalesForKey,
  scaleNotes, chordTones, parseChord, noteToPc, keyPrefersFlats, stageHints, SCALE_LABELS, parseChordProLine,
} from '../src/lib/chordTools.js';
import { store, TUNINGS } from './store.js';
import { fretboardSVG, pianoSVG, pianoVoicing, leftHandVoicing, noteLabel, stringMidis, fitFrets, fitOctaves, cropRange } from './instruments.js';
import { guitarShapes, pianoShapes, HARMONY_MODES, nextHarmonyMode } from './harmony.js';
import { Player, previewNote, previewNotes, warmChords } from './audio.js';
import { sectionLevels, STYLES, COMP_VOICES, setPianoHands } from './arranger.js';
import { lessonById } from './lessons.js';
import { UI } from './icons.js';
import { guitarChord, guitarChordNear, chordBoxSVG, pianoChordSVG, rightHandFingers } from './chords.js';
import { Follower, sectionBars } from './timeline.js';
import { runTour, closeTour, stageTourSteps } from './tour.js';
import { windowControlsHTML, refreshWindowControls } from './windowControls.js';
import { songPlan, landing, VIEW_SHORT } from './coach.js';
import { askConfirm } from './dialog.js';
import { partsSong, partEvents, sectionGroups, groupPart, groupLabel } from './partsView.js';
import { tabSVG, ROLES, makePart, sectionSpans, pedalPc, delayMs, g1Line } from './parts.js';
import { buildFullArrangementText, exportFullArrangementPdf, downloadBlob } from './songExport.js';
import { slugify } from './songText.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Co pokazać: skala do improwizacji, chwyty, oba razem, albo kartka z tekstem i akordami. */
const VIEWS = [
  ['improv', 'Skala', 'Skala do improwizacji', 'Skala'],
  ['chords', 'Akordy', 'Jak zagrać akordy – chwyty i palce', 'Akordy'],
  ['both', 'Razem', 'Każdy akord na osobnym gryfie/klawiaturze: chwyt i dźwięki do improwizacji', 'Razem'],
  ['lyrics', 'Tekst', 'Tekst z akordami', 'Tekst'],
];
const ALL_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const SCALE_VIEWS = [
  { value: 'auto', label: 'Automatycznie (zalecane)' },
  { value: 'penta+', label: 'Pentatonika + reszta skali (zalecane)' },
  { value: 'penta', label: 'Tylko pentatonika – najbezpieczniej' },
  { value: 'full', label: 'Pełna skala tonacji – melodyjnie' },
  { value: 'chord', label: 'Pod bieżący akord – akordy spoza tonacji' },
  { value: 'mode:lydian', label: 'Lidyjska – marzycielsko (akord II-dur)' },
  { value: 'mode:mixolydian', label: 'Miksolidyjska – z energią (akord bVII)' },
  { value: 'mode:dorian', label: 'Dorycka – jasny moll (IV-dur w molu)' },
  { value: 'mode:harmonicMinor', label: 'Molowa harmoniczna – napięcie (V-dur w molu)' },
];

/** Co pokazać na instrumencie dla danej tonacji (brzmiącej) i akordu. */
export function vizSets(view, soundKey, chord) {
  const minor = /m$/.test(soundKey);
  const tonic = minor ? soundKey.slice(0, -1) : soundKey;
  const full = scaleNotes(tonic, minor ? 'naturalMinor' : 'major');
  const penta = scaleNotes(tonic, minor ? 'minorPentatonic' : 'majorPentatonic');
  if (view === 'penta') return { scale: penta, main: penta, label: `${minor ? SCALE_LABELS.minorPentatonic : SCALE_LABELS.majorPentatonic}`, ref: tonic };
  if (view === 'full') return { scale: full, main: full, label: minor ? SCALE_LABELS.naturalMinor : SCALE_LABELS.major, ref: tonic };
  if (view.startsWith('mode:')) {
    const m = view.slice(5);
    const notes = scaleNotes(tonic, m);
    return { scale: notes, main: notes, label: SCALE_LABELS[m], ref: tonic };
  }
  if (view === 'chord' && chord) {
    const p = parseChord(chord);
    const r = p.root;
    if (p.triad === 'min') return { scale: scaleNotes(r, 'dorian'), main: scaleNotes(r, 'minorPentatonic'), label: 'pentatonika akordu + dorycka', ref: r, chordMode: true };
    if (p.triad === 'dim' || p.triad === 'aug') { const t = chordTones(chord).tones; return { scale: t, main: t, label: 'arpeggio akordu', ref: r, chordMode: true }; }
    // akord durowy, którego kwarta jest spoza tonacji, a kwarta zwiększona w niej (Bb w D-dur) – lidyjska
    const keyPcs = new Set(full.map(noteToPc)), rp = noteToPc(r);
    const lyd = p.seventh !== '7' && !keyPcs.has((rp + 5) % 12) && keyPcs.has((rp + 6) % 12);
    const m = p.seventh === '7' ? 'mixolydian' : lyd ? 'lydian' : 'major';
    const ext = scaleNotes(r, m);
    return { scale: ext, main: scaleNotes(r, 'majorPentatonic'), label: `pentatonika akordu + ${{ mixolydian: 'miksolidyjska', lydian: 'lidyjska', major: 'skala durowa' }[m]}`, ref: r, chordMode: true };
  }
  return { scale: full, main: penta, label: `${minor ? 'pentatonika molowa' : 'pentatonika durowa'} + skala`, ref: tonic };
}

let cleanup = null;
let intercept = () => null;
/** Dla routera: co zrobić z „wstecz” – 'panel' (zamknięto panel), 'following' (zapytaj), null (wyjdź). */
export function stageIntercept() { return intercept(); }

export function viewStage($view, id, { onEdit, backHref = '#/', lesson = null }) {
  cleanup?.();
  const raw = store.getSong(id);
  if (!raw) { $view.innerHTML = '<p class="empty">Nie znaleziono utworu. <a href="#/">Wróć do listy</a></p>'; return; }
  document.body.classList.add('stage-mode');

  const player = new Player();
  const ui = { s: 0, c: 0, chordOn: false, following: false, follower: null, next: null, beat: -1, menu: false, voicing: null };
  const fromLesson = lesson ? lessonById(lesson) : null;
  ui.backing = !!fromLesson || store.settings.stage.backing; // z lekcji – podkład od razu
  ui.view = fromLesson?.id === 'akordy' ? 'chords' : store.settings.stage.view || 'improv';
  const chordMode = () => ui.view === 'chords';
  const bothMode = () => ui.view === 'both';
  const lyricsMode = () => ui.view === 'lyrics';
  const prefs = () => store.songPrefs(id);
  const st = () => store.settings;
  const instrument = () => prefs().instrument || st().instrument;
  const bpm = () => prefs().bpm || raw.bpm || null;
  let song = null;
  const rerender = () => {
    // bas nie używa capo – pokazuje brzmiące akordy i dźwięki
    const bass = instrument() === 'guitar' && /^bass/.test(st().guitar.tuning);
    song = renderSong(raw, { ...st().chord, transpose: prefs().transpose, capo: bass ? 0 : prefs().capo, instrument: instrument() });
    PS = null; ui.partKey = null;
  };
  const G = sectionGroups(raw); // powtarzające się sekcje (Refren ×4) – raz na liście formy, jedna partia
  /** Karta grupy powtórek → konkretne wystąpienie: bieżące, następne w formie albo pierwsze. */
  const pickMember = (c) => { const m = G.members[c] || [c]; return m.includes(ui.s) ? ui.s : m.find((i) => i > ui.s) ?? m[0]; };
  let PS = null; // partie gitar (Pracownia) – kontekst gitarowy utworu, liczony leniwie
  const ps = () => (PS ||= partsSong(id));
  const songParts = () => store.songParts(id) || {};
  const hasParts = () => Object.values(songParts()).some((sec) => sec && (sec.g2 || sec.g3));
  const hasPk = () => Object.values(songParts()).some((sec) => sec && sec.pk);
  /** Układ sceny pod rolę gitary (☰ → Gram jako): riff, delay, swell, harm – albo zwykły (none). */
  const role = () => (instrument() === 'guitar' ? st().stage.role || 'none' : 'none');
  const ROLE_G = { riff: 'g2', delay: 'g2', swell: 'g3', harm: 'g3' };
  const ROLE_NAME = { none: 'Zwykły widok', riff: 'Riff / lead', delay: 'Linia pod delay', swell: 'Swelle i pady', harm: 'Harmonia' };
  const showPartStrip = () => role() !== 'none' || (hasParts() && st().stage.partShow !== false);
  const partGs = () => ['g2', 'g3'].filter((g) => Object.values(songParts()).some((sec) => sec?.[g]));
  rerender();

  // ── spersonalizowany plan improwizacji (skala, pozycja, dźwięki) – z akordów utworu ──
  function soundingSections() {
    const capo = song.capo || 0;
    return song.sections.map((sec) => {
      const key = transposeKey(sec.key || song.key, capo);
      return { name: sec.name, key, chords: sec.chords.map((c) => transposeChord(c, capo, { targetKey: key, sourceKey: sec.key || song.key })) };
    });
  }
  function getPlan() {
    const s = st();
    const place = instrument() === 'guitar'
      ? { guitar: { midis: stringMidis(TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes), frets: s.guitar.frets, capo: song.capo || 0 } }
      // lewa ręka gra chwyt w najniższej oktawie – prawa improwizuje oktawę wyżej, żeby ręce się nie spotkały;
      // liczymy z oktaw faktycznie widocznych (telefon: 2), żeby strefa prawej ręki nie wypadła poza klawiaturę
      : pianoPlace(s);
    const p = songPlan(soundingSections(), place);
    // „trzymaj jedną pozycję”: cały utwór w pozycji pierwszej sekcji (bez przeskakiwania ręką)
    if (s.improv.holdPosition && p.length) for (const x of p) { x.window = p[0].window; x.windowIsHigh = p[0].windowIsHigh; }
    return p;
  }
  function pianoPlace(s) {
    const l = s.layout, w = Math.max(200, document.getElementById('st-viz')?.clientWidth || window.innerWidth - 24);
    void l; void w;
    // prawa ręka improwizuje od C4 w górę (lewa trzyma bas / akord w rejestrze C2–C4)
    return { piano: { startOctave: 4, octaves: 2 } };
  }
  let plan = getPlan();
  // skala z trybu (np. harmoniczna na V-dur w molu) tylko na akordzie, który jej wymaga – na pozostałych zwykła skala tonacji
  const viewFor = (sIdx, chord = null) => {
    if (st().improv.scaleView !== 'auto') return st().improv.scaleView;
    const v = plan[sIdx].view;
    return chord && v.startsWith('mode:') && !(plan[sIdx].trigger || []).includes(chord) ? 'penta+' : v;
  };
  const noteName = (n) => noteLabel(n, st().chord, 'notes');
  const posText = (w) => (instrument() === 'guitar' ? `progi ${Math.max(0, w[0] - (song.capo || 0))}–${w[1] - (song.capo || 0)}` : `${noteName(pcName(w[0]))}${Math.floor(w[0] / 12) - 1}–${noteName(pcName(w[1]))}${Math.floor(w[1] / 12) - 1}`);
  const pcName = (m) => ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][m % 12];
  /** Gitara z capo: dźwięki nazwane tak jak w chwytach (G, D, E…), a nie brzmiące (Ab, Eb, F…). */
  const shapeLabels = () => instrument() === 'guitar' && (song.capo || 0) > 0 && st().guitar.capoLabels !== 'sound';
  const shapeKeyOf = (sIdx) => song.sections[sIdx]?.key || song.key;
  const toShape = (n, sIdx) => { try { return transposeChord(n, -(song.capo || 0), { targetKey: shapeKeyOf(sIdx), sourceKey: transposeKey(shapeKeyOf(sIdx), song.capo || 0) }); } catch { return n; } };
  const labelFor = (sIdx) => (shapeLabels() ? (pc, name) => noteLabel(toShape(name || pcName(pc), sIdx), st().chord, 'notes') : null);
  const showNote = (n, sIdx = ui.s) => noteName(shapeLabels() ? toShape(n, sIdx) : n);

  // ── wybudzenie ekranu ──
  let wakeLock = null;
  const keepAwake = async () => {
    if (!st().stage.keepAwake || !('wakeLock' in navigator) || document.hidden) return;
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* brak zgody / nieobsługiwane */ }
  };
  const onVis = () => { if (!document.hidden) keepAwake(); };
  const onTurn = () => setTimeout(() => document.querySelector('.stage')?.scrollTo({ top: 0 }), 250); // obrót: wróć na górę
  window.addEventListener('orientationchange', onTurn);
  document.addEventListener('visibilitychange', onVis);
  keepAwake();
  intercept = () => {
    if (ui.menu || ui.secs) { closeMenu(); closeSecs(); return 'panel'; }
    return ui.following ? 'following' : null;
  };

  function soundOf(s, c) {
    const sec = song.sections[s];
    const capo = song.capo || 0;
    const shapeKey = sec.key || song.key;
    const soundKey = transposeKey(shapeKey, capo);
    const sounding = transposeChord(sec.chords[c], capo, { targetKey: soundKey, sourceKey: shapeKey });
    return { sounding, soundKey, display: sec.displayChords[c] };
  }

  /* ───── rysowanie ───── */

  function drawShell() {
    // przebudowa ekranu nie może przewijać na górę: zapamiętaj, gdzie było menu ☰ i sama scena
    const oldMenu = document.querySelector('#st-menu .menu-card');
    if (oldMenu) ui.menuY = oldMenu.scrollTop;
    const stageY = document.querySelector('.stage')?.scrollTop || 0;
    plan = getPlan();
    ui.ovTag = null; ui.ovWidth = null;
    const p = prefs();
    const inst = instrument();
    const capoTxt = inst === 'guitar' && song.capo ? `<span class="cap-badge">capo ${song.capo}</span>` : '';
    const hints = stageHints(song, song.key);
    $view.innerHTML = `
    <div class="stage${ui.following ? ' following' : ''}${ui.following && st().stage.follow === 'loop' ? ' loop-on' : ''}${chordMode() || bothMode() ? ' cv-mode' : ''}${lyricsMode() ? ' lyrics-mode' : ''}${overviewMode() ? ' ov-mode' : ''}${isSide() ? ' side' : ''}${L().legend ? '' : ' no-legend'}${L().next ? '' : ' no-next'}${L().form ? '' : ' no-form'}${st().stage.simple ? ' simple' : ''}${ui.formOpen ? '' : ' form-shut'}" style="--ui-scale:${L().scale || 1};--sheet-scale:${{ s: 0.8, m: 1, l: 1.3 }[L().sheet] || 1}">
      <div class="st-top">
      <header class="st-head">
        <a href="${esc(backHref)}" class="btn ghost st-back" aria-label="Wróć">${UI.back}</a>
        <div class="st-title"><strong>${esc(raw.title)}</strong><span>${esc(raw.artist || raw.subtitle || '')}</span></div>
        <button class="st-key" id="st-key" title="Tonacja, capo, instrument">
          <span class="k">${esc(formatKey(song.soundingKey, st().chord))}</span>${capoTxt}
          ${p.transpose ? `<span class="tr">${p.transpose > 0 ? '+' : ''}${p.transpose}</span>` : ''}
        </button>
        <div class="st-tempo">
          <span class="bpm">${bpm() ? Math.round(bpm()) : '–'}<small> BPM</small></span>
          <span class="beats" id="beats"></span>
        </div>
        <button class="btn primary st-go" id="st-go">${goLabel()}</button>
        <a class="btn ghost st-parts-btn" href="#/parts/${esc(id)}" title="${inst === 'piano' ? 'Pracownia partii pianina' : 'Pracownia partii 2. i 3. gitary'}" aria-label="${inst === 'piano' ? 'Partie pianina' : 'Partie gitar'}">${UI.edit}<span class="lbl"> Partie</span></a>
        <button class="btn ghost st-menu-btn" id="st-menu-btn" aria-label="Menu">${UI.menu}</button>
        ${windowControlsHTML()}
      </header>
      <div class="st-switch">
        <div class="seg" id="st-view" role="group" aria-label="Co pokazać">
          ${VIEWS.map(([v, label, t, short]) => `<button data-v="${v}" class="${ui.view === v ? 'on' : ''}" title="${t} (A)" aria-label="${label}"><span class="lbl-l">${label}</span><span class="lbl-s">${short}</span></button>`).join('')}</div>
        <div class="seg" id="st-inst" role="group" aria-label="Instrument">
          <button data-v="guitar" class="${inst === 'guitar' ? 'on' : ''}" title="Gitara (I)" aria-label="Gitara">${UI.guitar}<span class="lbl-l"> Gitara</span></button>
          <button data-v="piano" class="${inst === 'piano' ? 'on' : ''}" title="Pianino (I)" aria-label="Pianino">${UI.piano}<span class="lbl-l"> Pianino</span></button></div>
        <span class="st-tools">
          <button class="btn st-backing ${ui.backing ? 'on' : ''}" id="st-backing" title="Podkład (B)" aria-label="Podkład" aria-pressed="${ui.backing}">${UI.backing}<span class="lbl"> Podkład</span></button>
          <button class="btn st-mode" id="st-mode" title="Tryb prowadzenia: forma albo pętla sekcji (L)" aria-label="${st().stage.follow === 'loop' ? 'Pętla' : 'Forma'}">${modeLabel()}</button>
        </span>
        ${chordMode() ? `<button class="btn st-multi ${multiOn() ? 'on' : ''}" id="st-multi" aria-pressed="${multiOn()}" aria-label="${bothMode() ? 'Wszystkie sekcje' : 'Wiele akordów'}" title="${bothMode() ? 'Wszystkie sekcje naraz – mały gryf/klawiatura i akordy dla każdej; wyłączone: duży widok akordu teraz i następnego (C)' : 'Wszystkie akordy po kolei, po 3 na stronę – przesuwasz w bok (C)'}">${UI.grid}<span class="lbl"> ${bothMode() ? 'Wszystkie sekcje' : 'Wiele akordów'}</span></button>` : ''}
      </div>
      <div class="st-tabrow">
        <button class="btn st-secbtn" id="st-secbtn" aria-label="Wszystkie sekcje" title="Wszystkie sekcje, powtórka, skok (S)"><span class="sb-lbl">Sekcje</span></button>
        <nav class="st-tabs" id="st-tabs" aria-label="Sekcje utworu">${G.canon.map((i, n) => { const gl = groupLabel(song, G, i); return `<button data-sec="${i}" title="${esc(gl.name)}${gl.reps > 1 ? ` – ${gl.reps}× w utworze` : ''} – dotknij: skok do najbliższego wystąpienia po tej sekcji, drugi raz: od następnego taktu"><b class="tn">${n + 1}</b>${esc(gl.name)}<small class="tr">${gl.reps > 1 ? `×${gl.reps}` : ''}</small></button>`; }).join('')}</nav>
        <span class="btn st-tabmore" id="st-tabmore" aria-hidden="true" title="Przewiń pasek sekcji" hidden>›</span>
      </div>
      </div>
      ${fromLesson ? `<div class="st-lesson"><span>Lekcja: <b>${esc(fromLesson.title)}</b> – ${esc(fromLesson.inSong || fromLesson.short)}</span><a class="btn small" href="#/learn/${esc(fromLesson.id)}">← Lekcja</a></div>` : ''}
      ${role() !== 'none' ? `<div class="st-role role-${role()}" id="st-role"></div>` : ''}
      ${showPartStrip() ? '<div class="st-part top" id="st-part"></div>' : ''}
      ${overviewMode() ? '' : '<div class="st-bar" id="st-bar"></div>'}
      <div class="st-viz" id="st-viz"></div>
      <div class="st-now" id="st-now"></div>
      ${overviewMode() ? '' : '<div class="st-sheet" id="st-sheet"></div>'}
      ${st().improv.coach || chordMode() ? '<div class="st-coach" id="st-coach"></div>' : ''}
      ${hints.outside.length || hints.keyChanges.length ? `<div class="st-hints">
        ${hints.keyChanges.map((h) => `<span class="hint mod">${esc(h.section)}: ${esc(formatKey(h.key, st().chord))}</span>`).join('')}
        ${hints.outside.length ? `<span class="hint out">spoza tonacji: ${hints.outside.map((h) => `<b>${esc(h.chord)}</b>`).join(' ')}</span>` : ''}
      </div>` : ''}
      ${overviewMode() ? '' : `<h2 class="st-form-h"><span class="st-form-t">Cała forma utworu</span><button class="btn st-form-tg" id="st-form-tg" aria-expanded="${!!ui.formOpen}" aria-controls="st-sections">${ui.formOpen ? 'Zwiń' : 'Pokaż'}</button></h2>`}
      <div class="st-sections" id="st-sections">
        ${G.canon.map((s) => sectionCard(song.sections[s], s)).join('')}
      </div>
      <div class="st-menu" id="st-menu" ${ui.menu ? '' : 'hidden'}></div>
      <div class="st-menu st-secs" id="st-secs" hidden></div>
      <div class="st-flash" id="st-flash" hidden></div>
      <div class="st-count" id="st-count" hidden></div>
    </div>`;
    bindShell();
    watchSize(document.querySelector('.stage'));
    refreshWindowControls();
    ui.tabKey = null; ui.tabTouched = 0; // nowy pasek zakładek – pokaż bieżącą
    drawViz(); drawNow(); markSections();
    if (ui.menu) drawMenu();
    if (stageY) { const stg = document.querySelector('.stage'); if (stg) stg.scrollTop = stageY; }
  }

  /* ───── partia 2./3. gitary: tabulatura bieżącej sekcji, dźwięk „teraz” podświetla się w tempie ───── */
  function drawPart() {
    const el = document.getElementById('st-part');
    if (!el) return;
    const gs = partGs();
    const r = role();
    if (r !== 'none') ui.partG = ['g2', 'g3'].find((g) => groupPart(id, G, ui.s, g)?.role === r) || ROLE_G[r];
    else if (!gs.includes(ui.partG)) ui.partG = gs.includes(st().stage.partGuitar) ? st().stage.partGuitar : gs[0] || 'g2';
    const part = r !== 'none' ? rolePart() : groupPart(id, G, ui.s, ui.partG);
    // harmonia: melodia, do której grasz – druga gitara prowadząca albo góra akordów 1. gitary
    const otherG = ui.partG === 'g3' ? 'g2' : 'g3';
    const lead = r === 'harm' ? groupPart(id, G, ui.s, otherG) : null;
    const other = r === 'harm' ? (lead && lead.role !== 'harm' ? lead : (ps()?.ctxOf(ui.s) ? g1Line(ps().ctxOf(ui.s)) : null)) : null;
    const otherLabel = other?.role === 'g1' ? 'Gitara 1 – góra akordów' : otherG === 'g2' ? 'Gitara 2' : 'Gitara 3';
    const key = `${ui.s}|${ui.partG}|${r}|${JSON.stringify(part?.notes || null)}|${JSON.stringify(other?.notes || null)}|${st().stage.partAudio}`;
    if (key === ui.partKey) return;
    ui.partKey = key;
    const c = ps()?.ctxOf(ui.s);
    const label = { g2: 'Gitara 2', g3: 'Gitara 3' };
    const cn = song.sections[ui.s].displayChords;
    let body = '';
    const tw = Math.max(520, el.clientWidth - 22); // tab w skali 1:1 – małe, czytelne cyfry
    if (c && r === 'harm' && other) {
      // harmonia: melodia (szara) nad Twoją – pod dźwiękami odstęp od niej (3 = tercja, 6 = seksta, 8 = oktawa)
      const iv = (part?.notes || []).map((n) => {
        const o = other.notes.find((x) => n.t >= x.t - 1e-6 && n.t < x.t + x.d - 1e-6); if (!o) return '';
        const d = n.m - o.m, a = Math.abs(d) % 12, name = { 3: '3', 4: '3', 8: '6', 9: '6', 0: '8', 7: '5', 5: '4' }[a] ?? '';
        return name && d < 0 ? `${name}↓` : name;
      });
      body = `<div class="sp-tab pt-tab ghost" data-g="${otherG}"><small class="sp-lbl">${otherLabel}</small>${tabSVG(other, c, { width: tw, gap: 11, chordNames: cn, timeOf: part, cls: 'ghost' })}</div>`
        + (part ? `<div class="sp-tab pt-tab" data-g="${ui.partG}"><small class="sp-lbl">${label[ui.partG]} – Ty</small>${tabSVG(part, c, { width: tw, gap: 11, timeOf: other, noteLabels: iv, now: ui.partNow ?? -1 })}</div>` : '');
    } else if (part && c) {
      body = `<div class="sp-tab pt-tab" data-g="${ui.partG}">${tabSVG(part, c, { width: tw, gap: 11, chordNames: cn, now: ui.partNow ?? -1 })}</div>`;
    }
    if (!part && r !== 'none') body += `<p class="sp-none muted">${label[ui.partG]} nie ma jeszcze partii w tej sekcji – <a href="#/parts/${esc(id)}">stwórz ją w Pracowni</a>.</p>`;
    el.innerHTML = `<div class="sp-head">
        ${r === 'none' && gs.length > 1 ? `<div class="seg small" id="sp-g" role="group" aria-label="Która partia">${gs.map((g) => `<button data-g="${g}" class="${g === ui.partG ? 'on' : ''}">${label[g]}</button>`).join('')}</div>` : `<b>${label[ui.partG]}</b>`}
        <span class="sp-what">${part ? esc([ROLES.find((r) => r.value === part.role)?.short, part.name].filter(Boolean).join(' · ')) : 'w tej sekcji bez partii'}</span>
        <button class="btn small ${st().stage.partAudio !== false ? 'on' : ''}" id="sp-audio" aria-pressed="${st().stage.partAudio !== false}" aria-label="Słychać partie" title="Czy „Prowadź” gra zapisane partie gitar">${UI.backing}<span class="lbl"> Słychać</span></button>
        <a class="btn small" href="#/parts/${esc(id)}" aria-label="Edytuj partie" title="Edytuj partie w Pracowni">${UI.edit}<span class="lbl"> Edytuj</span></a>
      </div>
      ${body}`;
    // partia zmieniła wysokość – gryf dopasowuje się do reszty miejsca (nic nie ucina się u dołu)
    if (el.offsetHeight !== ui.partH) { ui.partH = el.offsetHeight; requestAnimationFrame(() => { fitHeight(); if (!chordMode() && !bothMode()) drawViz(); }); }
    el.querySelector('#sp-g')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      ui.partG = b.dataset.g; store.setSetting('stage.partGuitar', ui.partG); ui.partNow = -1; drawPart();
    });
    el.querySelector('#sp-audio').onclick = () => { store.setSetting('stage.partAudio', st().stage.partAudio === false); ui.partKey = null; drawPart(); };
  }
  /* ───── układ pod rolę gitary ───── */
  /** Partia roli w bieżącej sekcji; swelle bez zapisanej partii – wygenerowane z akordów (jak w Pracowni). */
  function rolePart() {
    const r = role(); if (r === 'none') return null;
    // partia tej roli – na której gitarze by nie była; inaczej domyślna gitara roli (bez pokazywania riffu jako „delay”)
    const own = ['g2', 'g3'].map((g) => groupPart(id, G, ui.s, g)).find((x) => x?.role === r);
    const def = groupPart(id, G, ui.s, ROLE_G[r]);
    const p = own || (def?.role === r ? def : null);
    if (r === 'swell' && (!p || p.role !== 'swell')) {
      const k = `${G.of[ui.s]}|${song.capo}|${st().guitar.tuning}|${prefs().transpose || 0}`;
      if (ui.swellKey !== k) { const c = ps()?.ctxOf(ui.s); ui.swellGen = c ? makePart(c, 'swell', 0, 1) : null; ui.swellKey = k; }
      return ui.swellGen;
    }
    return p;
  }
  /** Gdzie w sekcji jesteśmy (w uderzeniach): w trakcie prowadzenia – bieżące uderzenie, poza nim – początek wybranego akordu. */
  function secTime() {
    if (ui.following && ui.step) return (ui.secPos ?? 0) + Math.max(0, ui.stepBeat ?? 0);
    const c = ps()?.ctxOf(ui.s);
    const sp = c && sectionSpans(c).find((x) => x.ci === ui.c);
    return sp ? sp.t : 0;
  }
  function swellNow() {
    const p = rolePart(), c = ps()?.ctxOf(ui.s);
    if (!p || !c) return { now: [], next: [], left: 0 };
    const spans = sectionSpans(c), t = secTime();
    let i = spans.findIndex((sp) => t >= sp.t - 1e-6 && t < sp.t + sp.d - 1e-6); if (i < 0) i = 0;
    const at = (tt) => p.notes.filter((n) => n.t <= tt + 1e-6 && tt < n.t + n.d - 1e-6);
    const nx = spans[i + 1] || spans[0];
    return { now: at(spans[i].t), next: at(nx.t), left: Math.max(0, Math.round(spans[i].t + spans[i].d - t)) };
  }
  /** Dźwięk pedałowy sekcji: wspólny dla (prawie) wszystkich akordów; przy remisie kwinta tonacji, potem tonika. */
  function pedalTone() {
    const c = ps()?.ctxOf(ui.s); if (!c) return null;
    return pedalPc(c.chords, c.key);   // ten sam dźwięk co w partii „pod delay”
  }
  function markRole(el = document.getElementById('st-viz')) {
    if (!el) return;
    el.querySelectorAll('.fb-dot.sw-now, .fb-dot.sw-next, .fb-dot.pedal').forEach((x) => x.classList.remove('sw-now', 'sw-next', 'pedal'));
    const r = role();
    const dot = (n) => el.querySelector(`.fb-dot[data-s="${n.s}"][data-midi="${n.m}"]`);
    if (r === 'swell') {
      const d = swellNow(); d.now.forEach((n) => dot(n)?.classList.add('sw-now')); d.next.forEach((n) => dot(n)?.classList.add('sw-next'));
      const notes = rolePart()?.notes || [];
      const on = new Set(d.now.map((n) => notes.indexOf(n)));
      document.querySelectorAll('#st-part .sp-tab .tb-n').forEach((x) => x.classList.toggle('now', on.has(Number(x.dataset.i))));
    }
    if (r === 'delay') {
      const pd = pedalTone();
      if (pd) el.querySelectorAll('.fb-dot[data-midi]').forEach((x) => { if (Number(x.dataset.midi) % 12 === pd.pc && !x.classList.contains('out')) x.classList.add('pedal'); });
    }
  }
  function setRole(v) { store.setSetting('stage.role', v); ui.partKey = null; drawShell(); }
  function tapTempo() {
    const now = performance.now(); const taps = (ui.taps ||= []);
    if (taps.length && now - taps.at(-1) > 2500) taps.length = 0;
    taps.push(now); if (taps.length > 6) taps.shift();
    if (taps.length < 3) { flash(`Stukaj dalej… (${taps.length})`, 700); return; }
    const v = Math.max(30, Math.min(260, Math.round(60000 / ((taps.at(-1) - taps[0]) / (taps.length - 1)))));
    store.setSongPref(id, 'bpm', v); player.update({ bpm: v });
    const b = document.querySelector('.st-tempo .bpm'); if (b) b.innerHTML = `${v}<small> BPM</small>`;
    if (!ui.following) updateGo();
    drawRole();
  }
  function drawRole() {
    const el = document.getElementById('st-role'); if (!el) return;
    const r = role(), g = ['g2', 'g3'].find((x) => groupPart(id, G, ui.s, x)?.role === r) || ROLE_G[r];
    const nm = (n) => `${esc(showNote(pcName(n.m % 12)))}<small>${n.f - (song.capo || 0)}</small>`;
    let info = '';
    if (r === 'delay') {
      const b = bpm(), pd = pedalTone();
      const comp = !!ps()?.ctxOf(ui.s)?.compound;
      info = `<span class="rb-big">${delayMs(b, comp) ?? '–'}<small> ms</small></span>
        <span class="rb-sub">delay: ósemka z kropką${b ? ` · ${comp ? 'ósemka' : 'ćwierćnuta'} ${Math.round(60000 / b)} ms` : ' – ustaw tempo'}</span>
        ${pd ? `<span class="rb-chip pedal">pedał <b>${esc(showNote(pcName(pd.pc)))}</b>${pd.all ? '' : ' <small>(w większości akordów)</small>'}</span>` : ''}
        <button class="btn small" id="rb-tap">Wystukaj tempo</button>`;
    } else if (r === 'swell') {
      const d = swellNow();
      const list = (ns) => (ns.length ? ns.map(nm).join(' + ') : '–');
      info = `<span class="rb-chip sw-now">teraz <b>${list(d.now)}</b></span><span class="rb-arrow">→</span><span class="rb-chip sw-next">potem <b>${list(d.next)}</b></span>
        ${ui.following ? `<span class="rb-count${d.left <= 1 ? ' hot' : ''}">${d.left <= 1 ? 'wycisz' : `zmiana za ${d.left}`}</span>` : ''}`;
    } else if (r === 'riff') {
      info = '<span class="rb-sub">partia nad gryfem · ramka = jej pozycja · grany dźwięk świeci na gryfie</span>';
    } else if (r === 'harm') {
      info = '<span class="rb-sub">szara linia – melodia, kolorowa – Ty · pod dźwiękami odstęp od melodii: 3 – tercja, 6 – seksta, 8 – oktawa</span>';
    }
    el.innerHTML = `<b class="rb-role">${g === 'g3' ? 'Gitara 3' : 'Gitara 2'} · ${ROLE_NAME[r]}</b>${info}<button class="btn ghost small rb-off" id="rb-off" aria-label="Zwykły widok" title="Zwykły widok (bez roli)">${UI.close}</button>`;
    el.querySelector('#rb-off').onclick = () => setRole('none');
    const tap = el.querySelector('#rb-tap'); if (tap) tap.onclick = tapTempo;
  }

  /** Partia pianina na klawiaturze sceny: klawisze grane teraz w kolorze ręki (prawa – niebieski, lewa – złoty). */
  const pkOn = { r: null, l: null };
  function markPk(i) {
    const n = groupPart(id, G, ui.s, 'pk')?.notes[i]; if (!n) return;
    const h = n.h === 'l' ? 'l' : 'r', cls = `pkp-${h}`;
    if (!pkOn[h] || Math.abs(pkOn[h].t - n.t) > 1e-4) {
      document.querySelectorAll(`#st-viz .${cls}`).forEach((x) => x.classList.remove(cls));
      pkOn[h] = { t: n.t, ms: new Set() };
    }
    pkOn[h].ms.add(n.m);
    document.querySelectorAll(`#st-viz rect[data-midi="${n.m}"]`).forEach((x) => x.classList.add(cls));
    const tok = pkOn[h], ms = (n.d * 60000) / (bpm() || 90) * 0.97;
    setTimeout(() => { if (pkOn[h] === tok) { document.querySelectorAll(`#st-viz .${cls}`).forEach((x) => x.classList.remove(cls)); pkOn[h] = null; } }, ms);
  }
  function reapplyPk() {
    for (const h of ['r', 'l']) for (const m of pkOn[h]?.ms || []) document.querySelectorAll(`#st-viz rect[data-midi="${m}"]`).forEach((x) => x.classList.add(`pkp-${h}`));
  }
  function markPartNow(g, i) {
    if (g === 'pk') { markPk(i); return; }
    const box = document.querySelector(`#st-part .sp-tab[data-g="${g}"]`);
    if (!box) return;
    if (g === ui.partG) ui.partNow = i;
    // na gryfie: dźwięk partii grany teraz (w harmonii oba – Twój i gitary 2)
    const n = groupPart(id, G, ui.s, g)?.notes[i];
    const cls = g === ui.partG ? 'pn' : 'pn2';
    document.querySelectorAll(`#st-viz .fb-dot.${cls}`).forEach((x) => x.classList.remove(cls));
    if (n) document.querySelector(`#st-viz .fb-dot[data-s="${n.s}"][data-midi="${n.m}"]`)?.classList.add(cls);
    let hit = null;
    box.querySelectorAll('.tb-n').forEach((x) => { const on = Number(x.dataset.i) === i; x.classList.toggle('now', on); if (on) hit = x; });
    // długa partia (szesnastki) jest szersza niż ekran – przewiń tak, żeby grany dźwięk był widoczny
    if (hit && box.scrollWidth > box.clientWidth) {
      const r = hit.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.left < b.left + 20 || r.right > b.right - 20) box.scrollLeft += r.left - b.left - b.width / 3;
    }
  }

  function sectionCard(sec, s) {
    const bars = sectionBars(raw.sections[s]);
    const chips = bars.map((bar) => `<span class="sbar">${bar.map((c) => `<span class="sc" data-s="${s}" data-c="${c}">${esc(sec.displayChords[c])}</span>`).join('')}</span>`).join('');
    const ov = overviewMode();
    return `<div class="scard${ov ? ' ov' : ''}" data-sec="${s}" role="button" tabindex="0">
      <span class="sname"><span class="snum">${G.canon.indexOf(s) + 1}</span>${esc(groupLabel(song, G, s).name)}${groupLabel(song, G, s).reps > 1 ? ` <em>×${groupLabel(song, G, s).reps}</em>` : ''}
      ${sec.key ? `<span class="skey">${esc(formatKey(transposeKey(sec.key, song.capo || 0), st().chord))}</span>` : ''}
      ${st().display.showCues && sec.cue ? `<span class="scue">${esc(sec.cue)}</span>` : ''}
      ${st().improv.coach ? coachBadges(s) : ''}</span>
      <span class="schords">${chips}</span>
      ${ov ? `${instrument() === 'guitar' ? `<span class="sec-chs">${sectionChordBoxes(s)}</span>` : ''}<span class="sec-mini" data-board="${s}"></span>` : ''}
    </div>`;
  }

  /* ───── „Razem” – wszystkie sekcje: mały gryf/klawiatura z pozycją i skalą, akordy małym drukiem ───── */
  const overviewMode = () => false; // „Razem” to teraz jeden gryf + taśma akordów (dawny podgląd wszystkich sekcji – wyłączony)
  /** Małe chwyty akordów sekcji (bez powtórzeń) – dotknij, żeby usłyszeć. */
  function sectionChordBoxes(sIdx) {
    const sec = song.sections[sIdx];
    const seen = new Set();
    return sec.displayChords.map((n, c) => {
      if (seen.has(n)) return '';
      seen.add(n);
      const v = chordView({ s: sIdx, c }, null, true);
      return `<span class="sec-ch" data-play="${(v.play || []).join(',')}" title="${esc(n)} – dotknij, żeby usłyszeć"><b>${esc(n)}</b>${v.svg}</span>`;
    }).join('');
  }
  /** Mały gryf/klawiatura sekcji: skala w pozycji sekcji; wybrany akord – jego dźwięki wyróżnione. */
  function sectionBoard(sIdx, width) {
    const s = st();
    const first = soundOf(sIdx, 0);
    const chord = ui.chordOn && ui.s === sIdx ? soundOf(sIdx, ui.c).sounding : null;
    const sets = vizSets(viewFor(sIdx, chord || first.sounding), first.soundKey, chord || first.sounding);
    const flats = keyPrefersFlats(first.soundKey);
    let tones = [];
    if (chord) { try { tones = chordTones(chord, flats).tones; } catch { tones = []; } }
    const tonic = first.soundKey.replace(/m$/, '');
    const common = {
      scale: sets.scale, main: sets.main, tones, root: chord ? parseChord(chord).root : null, tonic,
      refRoot: sets.ref, chordSettings: s.chord, highlightChordTones: true,
      ...(s.improv.positions ? { window: plan[sIdx].window } : {}),
    };
    if (instrument() === 'guitar') {
      const tuning = TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes;
      const fit = fitFrets(width, s.guitar.frets, plan[sIdx]?.window);
      return fretboardSVG({ ...common, labels: s.guitar.labels, labelFor: labelFor(sIdx), tuning, ...fit, capo: song.capo || 0, leftHanded: s.guitar.leftHanded });
    }
    // pianino: każda sekcja pokazuje chwyt swojego (pierwszego albo wybranego) akordu – nie samą skalę
    let voicing = null;
    try { const info = chordTones(chord || first.sounding, flats); if (info.tones.length) voicing = (s.piano.hands || 'lh') === 'lh' ? leftHandVoicing(info, LVR()) : pianoVoicing(info, null, VR); } catch { voicing = null; }
    return pianoSVG({ ...common, labels: s.piano.labels, ...spanRange(voicing), voicing, nextVoicing: null });
  }
  /** Rysuje małe podglądy; przy zmianie akordu przerysowuje tylko sekcję poprzednią i bieżącą. */
  function drawOverview(all = false) {
    const boards = [...document.querySelectorAll('.sec-mini[data-board]')];
    if (!boards.length) return;
    const width = Math.max(200, boards[0].clientWidth || window.innerWidth - 48);
    const tag = `${ui.s}|${ui.chordOn ? ui.c : -1}`;
    const prevS = ui.ovTag ? Number(ui.ovTag.split('|')[0]) : null;
    const full = all || ui.ovWidth !== width || !boards[0].firstChild;
    if (!full && ui.ovTag === tag) return;
    for (const b of boards) {
      const i = Number(b.dataset.board);
      if (full || i === ui.s || i === prevS) b.innerHTML = sectionBoard(i, width);
    }
    ui.ovWidth = width; ui.ovTag = tag;
  }

  function coachBadges(sIdx) {
    const p = plan[sIdx];
    const v = viewFor(sIdx);
    // ta sama pozycja we wszystkich sekcjach – nie powtarzaj jej na każdej karcie (widać ją na klawiaturze/gryfie)
    const same = new Set(G.canon.map((i) => posText(plan[i].window))).size === 1;
    return (st().improv.positions && !same ? `<span class="spos${p.windowIsHigh ? ' hi' : ''}">${esc(posText(p.window))}</span>` : '')
      + (st().improv.scaleView === 'auto' && v !== 'penta+' ? `<span class="smode">${esc(VIEW_SHORT[v])}</span>` : '');
  }

  /** Następny akord w formie (bez prowadzenia: kolejny w sekcji albo pierwszy następnej sekcji). */
  function nextChordPos() {
    if (ui.following) return ui.next;
    const sec = song.sections[ui.s];
    if (ui.c + 1 < sec.chords.length) return { s: ui.s, c: ui.c + 1 };
    return ui.s + 1 < song.sections.length ? { s: ui.s + 1, c: 0 } : null;
  }
  const nameFrom = (pc, tones) => noteName(tones.find((t) => noteToPc(t) === pc) || pcName(pc));

  /** Tryb „Akordy”: chwyt bieżącego akordu (duży) i następnego (mały). */
  function chordView(pos, prevNotes, small) {
    const s = st();
    const sec = song.sections[pos.s];
    const name = sec.displayChords[pos.c];
    if (instrument() === 'guitar') {
      const tuning = TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes;
      const open = stringMidis(tuning);
      let info;
      try { info = chordTones(sec.chords[pos.c]); } catch { info = null; }
      const shape = info && info.tones.length ? guitarChord(info, open, { frets: Math.max(12, s.guitar.frets) }) : null;
      const play = shape ? shape.frets.map((f, i) => (f < 0 ? null : open[i] + (song.capo || 0) + f)).filter((m) => m !== null) : [];
      return { name, shape, info, play, svg: chordBoxSVG({ name, open, shape, leftHanded: s.guitar.leftHanded, small, capo: song.capo || 0, noteName: (pc) => nameFrom(pc, info?.tones || []) }) };
    }
    const { sounding, soundKey } = soundOf(pos.s, pos.c);
    let info;
    try { info = chordTones(sounding, keyPrefersFlats(soundKey)); } catch { info = null; }
    if (!info || !info.tones.length) return { name, svg: `<p class="muted">${esc(name)}</p>` };
    const v = pianoVoicing(info, prevNotes, VR);
    return { name, info, voicing: v, play: v ? [...(v.bass !== null ? [v.bass] : []), ...v.notes] : [], svg: '' };
  }
  function drawChordMode(el) {
    const s = st();
    const cur = chordView({ s: ui.s, c: ui.c }, ui.chordPrev, false);
    const np = nextChordPos();
    const nxt = np ? chordView(np, cur.voicing?.notes, true) : null;
    if (instrument() === 'piano' && cur.voicing) {
      ui.chordPrev = cur.voicing.notes;
      const nn = (pc) => nameFrom(pc, cur.info.tones);
      cur.svg = pianoChordSVG({ name: cur.name, bass: cur.voicing.bass, notes: cur.voicing.notes, next: nxt?.voicing ? { bass: nxt.voicing.bass, notes: nxt.voicing.notes } : null, noteName: nn });
      if (nxt?.voicing) nxt.svg = pianoChordSVG({ name: nxt.name, bass: nxt.voicing.bass, notes: nxt.voicing.notes, noteName: (pc) => nameFrom(pc, nxt.info.tones), small: true });
    }
    el.dataset.label = '';
    ui.cv = { cur, nxt };
    void s;
    if (!multiOn()) {
      ui.gridKey = null;
      el.innerHTML = `<div class="chord-view ${instrument()}">
      <div class="cv-cur"><div class="cv-name">${esc(cur.name)}</div>${cur.svg}</div>
      ${nxt ? `<div class="cv-next"><div class="cv-name"><small>następny</small> ${esc(nxt.name)}</div>${nxt.svg}</div>` : ''}
    </div>`;
      return;
    }
    drawChordGrid(el, cur, nxt);
  }

  /* ───── wiele akordów naraz: karuzela po 3 na stronę, przesuwana w bok ───── */
  const PER_PAGE = 3;
  const multiOn = () => (ui.multi ?? st().stage.chordScope ?? 'song') !== 'one';
  /** Strony karuzeli idą formą utworu: każda sekcja to swoje akordy (bez powtórzeń), najwyżej 3 na stronę. */
  function songPages() {
    const pages = [];
    song.sections.forEach((sec, si) => {
      const seen = new Map();
      sec.displayChords.forEach((n, c) => { if (!seen.has(n)) seen.set(n, { s: si, c }); });
      const all = [...seen.entries()];
      const parts = Math.ceil(all.length / PER_PAGE);
      for (let k = 0; k < parts; k++) {
        pages.push({ s: si, label: `${si + 1}. ${sec.name}${sec.repeat > 1 ? ` ×${sec.repeat}` : ''}${parts > 1 ? ` (${k + 1}/${parts})` : ''}`, chords: all.slice(k * PER_PAGE, (k + 1) * PER_PAGE) });
      }
    });
    return pages;
  }
  /** pages: [{ s, label, html: [kafelki] }] */
  function carouselHTML(pages, pageCls) {
    const n = pages.length;
    const dots = n <= 12;
    return `<div class="car${n > 1 ? '' : ' single'}" data-pages="${n}">
      <div class="car-track">${pages.map((p, i) => `<div class="car-page" data-page="${i}" data-s="${p.s}"><div class="car-label">${esc(p.label)}</div><div class="${pageCls}">${p.html.join('')}</div></div>`).join('')}</div>
      ${n > 1 ? `<div class="car-nav"><button class="btn small car-prev" aria-label="Poprzednie akordy">‹</button>
        <span class="car-dots">${dots ? pages.map((_, i) => `<i data-go="${i}"${i ? '' : ' class="on"'}></i>`).join('') : `<b class="car-count">1 / ${n}</b>`}</span>
        <button class="btn small car-next" aria-label="Następne akordy">›</button></div>` : ''}
    </div>`;
  }
  function bindCarousel(el) {
    const car = el.querySelector('.car'); if (!car) return;
    const track = car.querySelector('.car-track');
    const page = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const go = (i, instant = false) => track.scrollTo({ left: Math.max(0, Math.min(Number(car.dataset.pages) - 1, i)) * track.clientWidth, behavior: instant ? 'instant' : 'smooth' });
    car.querySelector('.car-prev')?.addEventListener('click', () => go(page() - 1));
    car.querySelector('.car-next')?.addEventListener('click', () => go(page() + 1));
    car.querySelector('.car-dots')?.addEventListener('click', (e) => { const d = e.target.closest('[data-go]'); if (d) go(Number(d.dataset.go)); });
    track.addEventListener('scroll', () => {
      const p = page();
      car.querySelectorAll('.car-dots i').forEach((d, i) => d.classList.toggle('on', i === p));
      const cnt = car.querySelector('.car-count'); if (cnt) cnt.textContent = `${p + 1} / ${car.dataset.pages}`;
    }, { passive: true });
    car.goTo = go;
  }
  /** Gdy zmienia się akord – przewiń karuzelę na stronę, na której jest (ręczne przewinięcie zostaje do następnej zmiany). */
  function followCarousel(el, sel, curName) {
    const car = el.querySelector('.car'); const tag = `${ui.s}|${curName}`;
    if (!car || ui.carOn === tag) return;
    const fresh = ui.carOn === null; // świeżo zbudowana karuzela – od razu na miejscu, bez przewijania przez strony
    ui.carOn = tag;
    const pg = el.querySelector(sel)?.closest('.car-page'); if (!pg) return;
    const track = car.querySelector('.car-track');
    const i = Number(pg.dataset.page);
    const now = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    if (now !== i) car.goTo?.(i, fresh || Math.abs(now - i) > 2); // daleki skok (np. powtórka zwrotki) – bez przewijania przez strony
  }

  /** Złota ramka – akord grany teraz (w stronie bieżącej sekcji), przerywana – następny. */
  function markCarousel(el, sel, curName, np, nxtName) {
    el.querySelectorAll(sel).forEach((t) => {
      const ps = Number(t.closest('.car-page')?.dataset.s ?? ui.s);
      t.classList.toggle('on', ps === ui.s && t.dataset.name === curName);
      t.classList.toggle('nx', !!np && nxtName !== curName && ps === np.s && t.dataset.name === nxtName);
    });
  }

  function drawChordGrid(el, cur, nxt) {
    const pages = songPages();
    const s = st();
    const key = ['grid', instrument(), song.capo || 0, s.guitar.tuning, s.guitar.leftHanded, pages.map((p) => p.chords.map(([n]) => n).join(',')).join('/')].join('|');
    if (ui.gridKey !== key || !el.querySelector('.chord-grid')) {
      const cache = new Map();
      let prev = null;
      const tile = ([name, pos]) => {
        if (!cache.has(name)) {
          const v = chordView(pos, prev, true);
          if (instrument() === 'piano' && v.voicing) {
            prev = v.voicing.notes;
            v.svg = pianoChordSVG({ name, bass: v.voicing.bass, notes: v.voicing.notes, noteName: (pc) => nameFrom(pc, v.info.tones), small: true });
          }
          cache.set(name, `<button class="cg-tile" data-name="${esc(name)}" data-play="${(v.play || []).join(',')}" title="Dotknij, żeby usłyszeć"><span class="cg-name">${esc(name)}</span>${v.svg}</button>`);
        }
        return cache.get(name);
      };
      const html = pages.map((p) => ({ ...p, html: p.chords.map(tile) }));
      el.innerHTML = `<div class="chord-grid ${instrument()}"><div class="cg-head">Akordy po kolei, sekcja za sekcją<small>${song.capo ? ` · capo ${song.capo}` : ''} · złota ramka = teraz, przerywana = następny · przesuń w bok albo ‹ ›</small></div>${carouselHTML(html, 'cg-page')}</div>`;
      bindCarousel(el);
      ui.gridKey = key; ui.carOn = null;
    }
    const np = nextChordPos();
    markCarousel(el, '.cg-tile', cur.name, np, nxt?.name);
    followCarousel(el, '.car-page[data-s="' + ui.s + '"] .cg-tile.on', cur.name);
  }

  /** Szerokość miejsca na rysunek (px) – gryf i klawiatura dopasowują się do niej, bez przewijania. */
  function vizWidth(sub = 0) {
    const el = document.getElementById('st-viz');
    return Math.max(200, (el?.clientWidth || window.innerWidth - 24) - sub);
  }
  const L = () => st().layout;
  /** Progi na gryfie: wybrana liczba albo tyle, ile zmieści się przy obecnym rozmiarze widoku (A− / A+). */
  const fretFit = (width, win) => {
    const n = L().frets;
    if (!n) {
      let w = width;
      // wolna wysokość (tablet, laptop, bas): mniej progów naraz, za to większy gryf i kropki
      const av = !chordMode() && !bothMode() ? ui.vizAvail : 0;
      if (av) {
        const strings = (TUNINGS[st().guitar.tuning]?.notes || TUNINGS.standard.notes).length;
        const vbH = 22 + 34 * (strings - 1) + 40;
        const cols = Math.max(8, Math.floor((width * vbH / av - 40) / 58));
        w = Math.min(w, 30 + cols * 44 + 43);
      }
      return fitFrets(w, st().guitar.frets, win);
    }
    const r = fitFrets(30 + 44 * (n + 1), st().guitar.frets, win);
    // wycinek bez siodełka: dokładnie n progów, bez ucinania pozycji sekcji
    if (r.from > 0 && r.frets - r.from + 1 > n) { if (win && r.frets > win[1]) r.frets -= 1; else r.from += 1; }
    return r;
  };
  const octFit = (width) => (L().octaves ? Math.min(4, L().octaves) : fitOctaves(width, st().piano.octaves));
  const pianoOctaves = () => octFit(vizWidth());
  /** Rejestry chwytów pianina jak u pianisty: bas E2–D#3, akord prawej wokół E4 (klawiatura C2–C6). */
  const VR = { octaves: 4, startOctave: 2 };
  // lewa ręka na poziomie 1: zwarty chwyt od C3 w górę – bez rozciągania dłoni
  const LVR = () => ((st().piano.level || 2) <= 1 ? { ...VR, startOctave: 3 } : VR);
  /** Wycinek klawiatury dla małych podglądów: od oktawy basu do oktawy nad chwytem (miejsce na kropki). */
  function spanRange(v) {
    const all = v ? [...(v.bass != null ? [v.bass] : []), ...v.notes] : [];
    if (!all.length) return { startOctave: 3, octaves: 3 };
    const a = Math.floor(Math.min(...all) / 12) - 1, b = Math.floor(Math.max(...all) / 12) - 1;
    return { startOctave: a, octaves: Math.min(4, b - a + 2) };
  }
  /** Dwie klawiatury (prawa nad lewą): z ustawienia albo gdy C2–C6 nie mieści się w szerokości (telefon). */
  const pianoRows = () => st().piano.handsView === 'rows' || (st().piano.handsView !== 'wide' && (pianoOctaves() < 4 || innerHeight > innerWidth * 1.2));
  /** Szeroki ekran: gryf po lewej, ściąga i podpowiedzi po prawej. */
  function isSide() {
    if (chordMode() || bothMode() || lyricsMode()) return false;
    const m = L().wide, w = window.innerWidth, h = window.innerHeight;
    if (m === 'stack') return false;
    if (m === 'side') return w >= 900;
    if (h <= 500 && w >= 640 && w / h >= 1.6) return true; // telefon w poziomie: gryf obok ściągi
    return w >= 1100 && w / h >= 1.45;
  }
  /** Zmiana rozmiaru okna / obrót telefonu: przerysuj, gdy zmienia się to, co się mieści. */
  function watchSize(el) {
    ui.ro?.disconnect();
    if (typeof ResizeObserver === 'undefined' || !el) return;
    ui.fitKey = null;
    ui.ro = new ResizeObserver(() => {
      fitHeight();
      const w = vizWidth();
      const mini = document.querySelector('.sec-mini[data-board]')?.clientWidth || 0;
      const key = `${fretFit(w).frets}|${octFit(w)}|${window.innerWidth <= 600}|${mini}|${isSide()}`;
      if (ui.fitKey === null) { ui.fitKey = key; return; }
      if (key === ui.fitKey) return;
      ui.fitKey = key; ui.gridKey = null; ui.voicing = null;
      plan = getPlan();
      const st0 = document.querySelector('.stage');
      if (st0 && st0.classList.contains('side') !== isSide()) { drawShell(); return; }
      if (overviewMode()) drawOverview(true); else drawViz();
    });
    ui.ro.observe(el);
  }

  function drawViz() { drawViz0(); reapplyPk(); }
  function drawViz0() {
    setPianoHands(instrument() === 'piano' ? (st().piano.hands || 'lh') : 'split');
    const el = document.getElementById('st-viz'); if (!el) return;
    if (lyricsMode()) { drawLyricsMode(el); return; }
    if (chordMode()) { drawChordMode(el); return; }
    ui.gridKey = null;
    if (bothMode()) { drawRazem(el); return; }
    drawBoard(el);
  }

  /* ───── „Tekst”: kartka ze śpiewnika (jak wbudowany PDF z akordami nad tekstem) ───── */
  function drawLyricsMode(el) {
    const s = st();
    const hasLyrics = song.sections.some((sec) => Array.isArray(sec.displayLines) && sec.displayLines.length);
    const keyTxt = formatKey(song.soundingKey, s.chord);
    const capoTxt = instrument() === 'guitar' && song.capo ? ` · Capo ${song.capo} (chwyty ${formatKey(song.key, s.chord)})` : '';
    const meta = [raw.artist || raw.subtitle, raw.category, `${keyTxt}${capoTxt}`, bpm() ? `${Math.round(bpm())} BPM` : null, raw.timeSignature].filter(Boolean);

    // Unikalne akordy utworu (dla paska chwytów u góry kartki)
    let chordStrip = '';
    if (ui.lyrBoxes) {
      const seen = new Set();
      const items = [];
      song.sections.forEach((sec, si) => {
        sec.displayChords.forEach((disp, ci) => {
          if (seen.has(disp)) return;
          seen.add(disp);
          const v = chordView({ s: si, c: ci }, null, true);
          items.push(`<button class="lyr-chbox" data-play="${(v.play || []).join(',')}" title="${esc(disp)} – dotknij, żeby usłyszeć"><b>${esc(disp)}</b>${v.svg}</button>`);
        });
      });
      if (items.length) chordStrip = `<div class="lyr-chords-bar">${items.join('')}</div>`;
    }

    const renderLine = (ln, secIdx) => {
      const segs = parseChordProLine(ln);
      const hasInline = segs.some((g) => g.chord);
      if (!hasInline) return `<div class="lyr-line plain">${esc(ln)}</div>`;
      return `<div class="lyr-line">${segs.map((g) => {
        const ch = g.chord ? `<button type="button" class="lyr-ch" data-lsec="${secIdx}" data-lch="${esc(g.chord)}" title="Dotknij, żeby usłyszeć akord">${esc(g.chord)}</button>` : '<span class="lyr-ch empty"></span>';
        const tx = g.text ? `<span class="lyr-tx">${esc(g.text)}</span>` : '<span class="lyr-tx">&nbsp;</span>';
        return `<span class="lyr-seg">${ch}${tx}</span>`;
      }).join('')}</div>`;
    };

    const secsHTML = song.sections.map((sec, si) => {
      const active = si === ui.s;
      const bars = sectionBars(raw.sections[si]);
      const barsHTML = `<div class="lyr-bars">${bars.map((bar) => `<span class="lyr-bar">${bar.map((c) => {
        const on = active && ui.chordOn && c === ui.c;
        return `<button type="button" class="lyr-bc${on ? ' on' : ''}" data-ls="${si}" data-lc="${c}">${esc(sec.displayChords[c])}</button>`;
      }).join('')}</span>`).join('')}</div>`;
      const linesHTML = sec.displayLines?.length
        ? `<div class="lyr-lines">${sec.displayLines.map((ln) => renderLine(ln, si)).join('')}</div>`
        : '';
      return `<article class="lyr-sec${active ? ' on' : ''}" data-lsec-box="${si}">
        <header class="lyr-sec-h" data-lsec-jump="${si}">
          <span class="lyr-sec-name">${esc(sec.name)}${sec.repeat > 1 ? ` <em>×${sec.repeat}</em>` : ''}</span>
          ${sec.key ? `<span class="skey">${esc(formatKey(transposeKey(sec.key, song.capo || 0), s.chord))}</span>` : ''}
          ${s.display.showCues && sec.cue ? `<span class="scue">${esc(sec.cue)}</span>` : ''}
        </header>
        ${linesHTML || barsHTML}
        ${linesHTML ? `<div class="lyr-ch-sub">${barsHTML}</div>` : ''}
      </article>`;
    }).join('');

    el.innerHTML = `<div class="lyr-page" style="--lyr-scale:${ui.lyrScale}">
      <div class="lyr-toolbar">
        <div class="lyr-head">
          <h2>${esc(raw.title)}</h2>
          <p class="lyr-meta">${esc(meta.join(' · '))}</p>
        </div>
        <div class="lyr-ctrls">
          <div class="seg small" role="group" aria-label="Wielkość tekstu">
            <button id="lyr-sm" title="Mniejszy tekst">A−</button>
            <button id="lyr-lg" title="Większy tekst">A+</button>
          </div>
          <div class="seg small" role="group" aria-label="Kolumny">
            <button data-lcol="1" class="${ui.lyrCols === 1 ? 'on' : ''}">1 kolumna</button>
            <button data-lcol="2" class="${ui.lyrCols === 2 ? 'on' : ''}">2 kolumny</button>
          </div>
          <button class="btn small ${ui.lyrBoxes ? 'on' : ''}" id="lyr-boxes" aria-pressed="${ui.lyrBoxes}">Chwyty</button>
          <button class="btn small" id="lyr-pdf" title="Pobierz PDF">PDF</button>
          <button class="btn small" id="lyr-txt" title="Pobierz TXT">TXT</button>
          <button class="btn small" id="lyr-edit">Edytuj</button>
        </div>
      </div>
      ${!hasLyrics ? `<div class="lyr-empty-note"><span>Ten utwór nie ma jeszcze tekstu. Dopisz go w edytorze.</span><button class="btn small primary" id="lyr-add">Dodaj tekst</button></div>` : ''}
      ${chordStrip}
      <div class="lyr-body${ui.lyrCols === 2 ? ' cols-2' : ''}">${secsHTML}</div>
      ${song.notes ? `<footer class="lyr-notes"><b>Notatki:</b> ${esc(song.notes)}</footer>` : ''}
    </div>`;

    const exportOpts = () => {
      const p = prefs();
      const bass = instrument() === 'guitar' && /^bass/.test(s.guitar.tuning);
      const gp = {};
      const ctxInfo = ps();
      song.sections.forEach((_, si) => {
        const pt = groupPart(id, G, si, 'g2') || groupPart(id, G, si, 'g3');
        const c = ctxInfo?.ctxOf(si);
        if (pt?.notes?.length && c) gp[si] = { part: pt, ctx: c };
      });
      return {
        chordSettings: s.chord,
        transpose: p.transpose,
        capo: bass ? 0 : p.capo,
        instrument: instrument(),
        tuning: s.guitar.tuning,
        guitarParts: Object.keys(gp).length ? gp : null,
      };
    };

    el.querySelector('#lyr-sm').onclick = () => { ui.lyrScale = Math.max(0.75, +(ui.lyrScale - 0.1).toFixed(2)); drawLyricsMode(el); };
    el.querySelector('#lyr-lg').onclick = () => { ui.lyrScale = Math.min(1.6, +(ui.lyrScale + 0.1).toFixed(2)); drawLyricsMode(el); };
    el.querySelectorAll('[data-lcol]').forEach((b) => { b.onclick = () => { ui.lyrCols = Number(b.dataset.lcol); drawLyricsMode(el); }; });
    el.querySelector('#lyr-boxes').onclick = () => { ui.lyrBoxes = !ui.lyrBoxes; drawLyricsMode(el); };
    el.querySelector('#lyr-txt').onclick = async () => {
      const txt = buildFullArrangementText(raw, exportOpts());
      await downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `${slugify(raw.title)}-opracowanie.txt`, `${raw.title} – opracowanie`);
      flash('Pobrano plik TXT', 1200);
    };
    el.querySelector('#lyr-pdf').onclick = async () => {
      const btn = el.querySelector('#lyr-pdf');
      btn.disabled = true; btn.textContent = 'PDF…';
      try {
        const blob = await exportFullArrangementPdf(raw, exportOpts());
        await downloadBlob(blob, `${slugify(raw.title)}-opracowanie.pdf`, `${raw.title} – PDF`);
        flash('Wygenerowano plik PDF', 1200);
      } catch (err) {
        flash(`Błąd PDF: ${err?.message || err}`, 2200);
      } finally {
        btn.disabled = false; btn.textContent = 'PDF';
      }
    };
    el.querySelector('#lyr-edit').onclick = () => onEdit(id);
    const addBtn = el.querySelector('#lyr-add'); if (addBtn) addBtn.onclick = () => onEdit(id);
    el.onclick = (e) => {
      const playBox = e.target.closest('[data-play]');
      if (playBox) {
        const ms = playBox.dataset.play.split(',').map(Number).filter(Number.isFinite);
        if (ms.length) previewNotes(ms, { volume: s.practice.volume });
        return;
      }
      const chBtn = e.target.closest('[data-ls][data-lc]');
      if (chBtn) {
        pick(Number(chBtn.dataset.ls), Number(chBtn.dataset.lc));
        return;
      }
      const inlineCh = e.target.closest('[data-lch]');
      if (inlineCh) {
        const si = Number(inlineCh.dataset.lsec);
        const rawSec = song.sections[si];
        const idx = rawSec?.displayChords.indexOf(inlineCh.dataset.lch);
        if (idx >= 0) {
          const { sounding } = soundOf(si, idx);
          try {
            const info = chordTones(sounding, keyPrefersFlats(song.soundingKey));
            const root = 48 + noteToPc(info.bass || info.root);
            const ms = [root, ...info.tones.map((t) => 60 + noteToPc(t))];
            previewNotes(ms, { volume: s.practice.volume });
          } catch { /* pomiń */ }
        }
        return;
      }
      const secJump = e.target.closest('[data-lsec-jump]');
      if (secJump) pick(Number(secJump.dataset.lsecJump), 0);
    };
  }

  /* ───── „Razem”: taśma akordów sekcji + JEDEN gryf/klawiatura (zmieniają się tylko kropki) ───── */
  const boxesOn = () => st().stage.chordBoxes !== 'hide';
  function drawRazem(el) {
    const s = st();
    if (!el.querySelector(':scope > .rz')) {
      el.innerHTML = `<div class="rz"><div class="rz-strip" id="rz-strip"></div><div class="rz-board" id="rz-board"></div>
        <div class="rz-legend legend" id="rz-leg"></div><div class="rz-nextpos" id="rz-next"></div><div class="rz-zoom" id="rz-zoom"></div></div>`;
      bindRazem(el);
    }
    el.dataset.label = '';
    // nowa sekcja: przybliżenie zostaje, ale widok wraca na jej pozycję (przesunięcie paskiem dotyczyło poprzedniej)
    if (ui.zoomS !== ui.s) { ui.zoomS = ui.s; if (ui.zoom) ui.zoom = { ...ui.zoom, center: null }; }
    // bez odtwarzania zawsze jest „bieżący” akord – inaczej gryf pokazywałby samą skalę, a taśma nie wiedziałaby, co dalej
    if (!ui.following && !ui.chordOn) { ui.chordOn = true; if (!(ui.c < song.sections[ui.s].chords.length)) ui.c = 0; }
    drawStrip();
    drawBoard(document.getElementById('rz-board'));
    drawNextPos();
    drawZoom();
    drawLegend();
  }
  /** Legenda pod gryfem w Razem – jedna linijka, także na telefonie. */
  function drawLegend() {
    const box = document.getElementById('rz-leg'); if (!box) return;
    const s = st(), view = viewFor(ui.s);
    const items = [];
    const piano = instrument() === 'piano';
    // w trakcie gry: tylko kluczowe znaczki (ląduj, chwyt, pryma, skala, następny) – reszta po „Więcej”
    const brief = ui.following && !ui.legMore;
    const extra = (h) => { if (!brief) items.push(h); };
    if (piano && ui.voicing) items.push(ui.voicing.hand === 'left' ? '<span><i class="lg lh"></i>lewa – akord</span>' : '<span><i class="lg rh"></i>prawa – akord</span><span><i class="lg lh"></i>lewa – bas</span>');
    if (s.improv.coach && ui.chordOn) items.push('<span><i class="lg target"></i>ląduj tu</span>');
    if (ui.chordOn && !piano && s.improv.highlightChordTones && ui.gripOn) { items.push('<span><i class="lg tone"></i>chwyt</span><span><i class="lg root"></i>pryma</span>'); extra('<span><i class="lg tone-ring"></i>reszta akordu</span>'); }
    else if (ui.chordOn && !piano && s.improv.highlightChordTones && ui.gripNone) items.push('<span><i class="lg tone-ring"></i>dźwięki akordu</span>');
    else if (ui.chordOn && (piano || s.improv.highlightChordTones)) items.push(`<span><i class="lg ${piano ? 'ok' : 'tone'}"></i>dźwięki akordu</span>`);
    items.push(`<span><i class="lg scale"></i>${view === 'penta+' ? 'pentatonika' : 'skala'}</span>`);
    // tylko to, co naprawdę widać na gryfie/klawiaturze (ramka pozycji ma własny podpis – bez osobnej pozycji w legendzie)
    const board = document.getElementById('rz-board');
    const seen = (sel) => !board || !!board.querySelector(sel);
    if (view === 'penta+' && seen('.fb-dot.scale2')) extra('<span><i class="lg scale2"></i>reszta skali</span>');
    if (seen('.fb-dot.tonic')) extra('<span><i class="lg tonic"></i>tonika</span>');
    if (!piano && seen('.fb-dot.out')) extra('<span><i class="lg out"></i>poza pozycją</span>');
    if (ui.following) { items.push('<span><i class="lg ntc"></i>następny</span>'); extra('<span><i class="lg cmn"></i>wspólny</span>'); }
    // wąski telefon: krótsze podpisy, żeby legenda zmieściła się w dwóch linijkach
    const short = innerWidth < 480;
    let html = items.join('');
    if (short) for (const [a, b] of [['dźwięki akordu', 'akord'], ['reszta akordu', 'inne'], ['reszta skali', 'skala']]) html = html.replace(`>${a}<`, `>${b}<`);
    // siatka liczona po podpisach (nie po grupach): telefon – najwyżej 4 kolumny, nic nie ucina się z prawej
    if (ui.following) html += `<button class="rz-legmore" id="rz-legmore" aria-expanded="${!!ui.legMore}" title="${ui.legMore ? 'Pokaż tylko najważniejsze znaczki' : 'Pokaż wszystkie znaczki'}">${ui.legMore ? 'Mniej' : 'Więcej'}</button>`;
    const n = (html.match(/<span>|<button/g) || []).length;
    box.style.setProperty('--lg-cols', short ? (n <= 6 ? Math.ceil(n / 2) : 4) : Math.ceil(n / 2));
    box.classList.toggle('brief', brief);
    if (box.innerHTML !== html) box.innerHTML = html;
    box.onclick = (e) => { if (!e.target.closest('#rz-legmore')) return; ui.legMore = !ui.legMore; drawLegend(); fitHeight(); };
  }
  /** Taśma: akordy bieżącej sekcji w taktach. Teraz – złota ramka, następny – przerywana, zagrane – przygaszone.
   *  „Znam akordy” (ukryte chwyty): same nazwy + dźwięk do lądowania – więcej miejsca na improwizację. */
  function drawStrip() {
    const box = document.getElementById('rz-strip'); if (!box) return;
    const sec = song.sections[ui.s];
    const bars = sectionBars(raw.sections[ui.s]);
    const cur = ui.chordOn ? ui.c : -1;
    const np = cur >= 0 ? nextChordPos() : null;
    const nextC = np && np.s === ui.s ? np.c : -1;
    // pianino: same nazwy (pełna klawiatura jest tuż pod spodem, minidiagramy były nieczytelne);
    // gitara: diagramy tak samo przed grą i w trakcie – taśma nie zmienia wysokości po „Prowadź” (bieżący wyraźny, reszta przygaszona w CSS)
    const boxes = boxesOn() && instrument() !== 'piano';
    const key = `${ui.s}|${cur}|${nextC}|${boxes}|${instrument()}|${song.capo}|${prefs().transpose}`;
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.classList.toggle('names', !boxes);
      // ten sam akord kilka razy pod rząd (np. Dm przez 8 taktów) = jedna kostka „×8”
      const runs = [];
      bars.forEach((bar, bi) => bar.forEach((c) => {
        const r = runs[runs.length - 1];
        if (r && sec.displayChords[r.cs[0]] === sec.displayChords[c]) { r.cs.push(c); r.bars.add(bi); } else runs.push({ cs: [c], bars: new Set([bi]), bar: bi });
      }));
      const curRun = runs.findIndex((r) => r.cs.includes(cur));
      let prev = null, lastBar = -1;
      box.innerHTML = runs.map((r, ri) => {
        const c = r.cs[0];
        const n = r.cs.length;
        const cls = ri === curRun ? 'now' : r.cs.includes(nextC) ? 'next' : curRun >= 0 && ri < curRun ? 'past' : '';
        let pic = '', play = '';
        if (boxes) {
          const v = chordView({ s: ui.s, c }, prev, true);
          if (instrument() === 'piano' && v.voicing) { prev = v.voicing.notes; pic = `<span class="rz-pk">${pianoChordSVG({ name: v.name, bass: v.voicing.bass, notes: v.voicing.notes, small: true, noteName: (pc) => nameFrom(pc, v.info?.tones || []) })}</span>`; } else pic = v.svg || '';
          play = (v.play || []).join(',');
        }
        let land = '';
        try { const { sounding, soundKey } = soundOf(ui.s, c); land = showNote(landing(sounding, soundKey).note); } catch { /* N.C. */ }
        const sep = r.bar !== lastBar && lastBar >= 0 ? '<i class="rz-sep"></i>' : '';
        lastBar = Math.max(...r.bars);
        const bc = n > 1 && r.bars.size > 1 ? ` ×${r.bars.size}` : n > 1 ? ` ×${n}` : '';
        return `${sep}<button class="rz-ch ${cls}" data-c="${ri === curRun ? cur : c}" data-play="${play}" title="${esc(sec.displayChords[c])}${cls === 'now' ? ' – dotknij: następny akord' : ' – dotknij: pokaż na gryfie'}${play ? ' i posłuchaj' : ''}"><span class="rz-in"><b>${esc(sec.displayChords[c])}${bc ? `<em>${bc}</em>` : ''}</b>${pic}<small>${land ? `ląduj ${esc(land)}` : ''}</small></span></button>`;
      }).join('');
    }
    const on = box.querySelector('.rz-ch.now');
    if (on) { const l = on.offsetLeft - box.offsetLeft; if (l < box.scrollLeft + 10 || l + on.offsetWidth > box.scrollLeft + box.clientWidth - 10) box.scrollTo({ left: Math.max(0, l - 60), behavior: 'smooth' }); }
  }
  /** Drugi, mały gryf – tylko gdy za chwilę następna sekcja leży w innej pozycji (i nie widać jej na głównym). */
  function drawNextPos() {
    const box = document.getElementById('rz-next'); if (!box) return;
    const nw = nextWin();
    const n = nw ? nextSectionIdx() : null;
    if (!nw || n === null || instrument() !== 'guitar') { box.innerHTML = ''; box.hidden = true; return; }
    const main = ui.lastFit;
    if (main && main.mode !== 'full' && nw.nextWindow[0] >= main.from && nw.nextWindow[1] <= main.frets) { box.innerHTML = ''; box.hidden = true; return; }
    const s = st();
    const { sounding, soundKey } = soundOf(n, 0);
    const sets = vizSets(viewFor(n, sounding), soundKey, sounding);
    const flats = keyPrefersFlats(soundKey);
    const tuning = TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes;
    const fit = fretFit(vizWidth(), plan[n].window);
    box.hidden = false;
    box.innerHTML = `<div class="rz-h">Za chwilę <b>${esc(song.sections[n].name)}</b> – nowa pozycja, ${esc(posText(plan[n].window))}</div>`
      + fretboardSVG({ scale: sets.scale, main: sets.main, tones: chordTones(sounding, flats).tones, root: parseChord(sounding).root, tonic: soundKey.replace(/m$/, ''),
        refRoot: sets.ref, chordSettings: s.chord, highlightChordTones: true, labels: s.guitar.labels, labelFor: labelFor(n), tuning, ...fit, capo: song.capo || 0,
        leftHanded: s.guitar.leftHanded, window: plan[n].window, windowLabel: song.sections[n].name, dimOutside: true });
  }
  /** Przybliżenie gryfu: pozycja / cały gryf, − / +, pasek z całym gryfem (dotknij – przesuń widok). */
  const boxesBtn = () => `<button class="btn small rz-boxes ${boxesOn() ? '' : 'on'}" id="rz-boxes" aria-pressed="${!boxesOn()}" title="Znasz akordy? Ukryj chwyty – zostaną nazwy i dźwięki do lądowania (C)">${boxesOn() ? 'Ukryj chwyty' : 'Pokaż chwyty'}</button>`;
  function drawZoom() {
    const box = document.getElementById('rz-zoom'); if (!box) return;
    const bx = boxesBtn();
    // pianino na telefonie: przycisk siedzi w wierszu krótkiej legendy, nie w osobnym rzędzie
    if (instrument() !== 'guitar') { const lg = document.querySelector('#rz-board .pk-mini-legend'); box.innerHTML = lg && lg.offsetParent ? '' : bx; box.hidden = !box.innerHTML; return; }
    box.hidden = false;
    const z = ui.zoom || {}, f = ui.lastFit, total = Math.max(15, st().guitar.frets);
    const w = plan[ui.s].window;
    const W = 300, x = (n) => 6 + (n / total) * (W - 12);
    let g = `<rect x="2" y="9" width="${W - 4}" height="12" rx="6" class="mm-neck"/>`;
    for (const m of [3, 5, 7, 9, 12, 15, 17, 19, 21, 24]) if (m <= total) g += `<circle cx="${x(m - 0.5)}" cy="15" r="2" class="mm-inlay"/>`;
    g += `<rect x="${x(w[0] - 1)}" y="7" width="${x(w[1]) - x(w[0] - 1)}" height="16" rx="5" class="mm-win"/>`;
    if (f) g += `<rect x="${x(Math.max(0, f.from - 1))}" y="3" width="${x(f.frets) - x(Math.max(0, f.from - 1))}" height="24" rx="5" class="mm-view"/>`;
    box.innerHTML = `<div class="seg" id="rz-mode"><button data-v="pos" class="${z.mode !== 'full' ? 'on' : ''}">Pozycja ${Math.max(0, w[0] - (song.capo || 0))}–${w[1] - (song.capo || 0)}</button><button data-v="full" class="${z.mode === 'full' ? 'on' : ''}">Cały gryf</button></div>
      <span class="rz-pm"><button class="btn" data-z="-1" aria-label="Oddal">−</button><button class="btn" data-z="1" aria-label="Przybliż">+</button></span>
      <svg class="rz-mini" viewBox="0 0 ${W} 30" preserveAspectRatio="none" role="slider" aria-label="Który fragment gryfu widać – dotknij, żeby przesunąć">${g}</svg>${bx}`;
    box.dataset.total = total;
  }
  /** Bez odtwarzania: następny / poprzedni akord (pomija powtórzenia tego samego akordu, na końcu sekcji – następna sekcja). */
  function stepChord(dir) {
    const sec = song.sections[ui.s], name = (c) => sec.displayChords[c];
    let c = ui.c;
    if (dir > 0) { while (c + 1 < sec.chords.length && name(c + 1) === name(ui.c)) c++; c++; } else { c--; while (c > 0 && name(c - 1) === name(c)) c--; }
    if (c >= sec.chords.length) { if (ui.s + 1 < song.sections.length) goSection(ui.s + 1); return; }
    if (c < 0) { if (ui.s > 0) goSection(ui.s - 1); return; }
    ui.c = c; ui.chordOn = true; drawViz(); drawNow(); markSections();
  }
  function toggleBoxes() { store.setSetting('stage.chordBoxes', boxesOn() ? 'hide' : 'show'); drawViz(); }
  function setZoom(z) { ui.zoom = { ...(ui.zoom || {}), ...z }; drawBoard(document.getElementById('rz-board')); drawNextPos(); drawZoom(); }
  function zoomStep(dir) {
    const f = ui.lastFit; if (!f) return;
    const shown = f.frets - Math.max(1, f.from) + 1;
    const n = Math.max(4, Math.min(Math.max(15, st().guitar.frets), shown - dir * 2));
    if (dir < 0 && n >= Math.max(15, st().guitar.frets)) { setZoom({ mode: 'full', n: null }); return; }
    setZoom({ mode: 'pos', n, center: ui.zoom?.center ?? (plan[ui.s].window[0] + plan[ui.s].window[1]) / 2 });
  }
  function bindRazem(el) {
    el.addEventListener('click', (e) => {
      const ch = e.target.closest('.rz-ch');
      if (ch) {
        if (ui.following) return;
        const c = Number(ch.dataset.c);
        if (ch.classList.contains('now')) { stepChord(1); return; }
        if (ch.dataset.play) previewNotes(ch.dataset.play.split(',').map(Number), st().practice.volume, instrument());
        ui.c = c; ui.chordOn = true; drawViz(); drawNow(); markSections(); return;
      }
      if (e.target.closest('#rz-boxes')) { toggleBoxes(); return; }
      const m = e.target.closest('#rz-mode [data-v]');
      if (m) { setZoom(m.dataset.v === 'full' ? { mode: 'full' } : { mode: 'pos', n: null, center: null }); return; }
      const zb = e.target.closest('[data-z]');
      if (zb) { zoomStep(Number(zb.dataset.z)); return; }
      const mini = e.target.closest('.rz-mini');
      if (mini) {
        const r = mini.getBoundingClientRect(), total = Math.max(15, st().guitar.frets);
        const fret = Math.round(((e.clientX - r.left) / r.width) * total);
        const f = ui.lastFit;
        const n = f && ui.zoom?.mode !== 'full' ? f.frets - Math.max(1, f.from) + 1 : 6;
        setZoom({ mode: 'pos', n, center: fret });
      }
    });
    // rozsunięcie / zsunięcie dwóch palców na gryfie = przybliż / oddal
    const pts = new Map(); let d0 = 0;
    const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    el.addEventListener('pointerdown', (e) => { if (!e.target.closest('#rz-board')) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) d0 = dist(); });
    el.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && d0) { const r = dist() / d0; if (r > 1.25 || r < 0.8) { zoomStep(r > 1 ? 1 : -1); d0 = dist(); } }
    });
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, (e) => { pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; });
  }

  function drawBoard(el) {
    if (!el) return;
    const s = st();
    const { sounding, soundKey } = soundOf(ui.s, ui.c);
    const chord = ui.chordOn ? sounding : null;
    const sets = vizSets(viewFor(ui.s, chord || sounding), soundKey, chord || sounding);
    const flats = keyPrefersFlats(soundKey);
    const nw = nextWin(); ui.nwOn = !!nw;
    let win = s.improv.positions ? { window: plan[ui.s].window, windowLabel: sectionName(ui.s), ...(nw || {}) } : {};
    const tones = chord ? chordTones(chord, flats).tones : [];
    const tonic = soundKey.replace(/m$/, '');
    const common = {
      scale: sets.scale, main: sets.main, tones, root: chord ? parseChord(chord).root : null, tonic,
      refRoot: sets.ref, chordSettings: s.chord, highlightChordTones: s.improv.highlightChordTones, dimOutside: !!s.improv.positions,
    };
    // współbrzmienia: dla bieżącego akordu (albo pierwszego akordu sekcji, gdy nic nie wybrano)
    const hm = s.improv.shapes || 'off';
    const shapeChord = hm !== 'off' ? sounding : null;
    const scalePcs = new Set(scaleNotes(tonic, /m$/.test(soundKey) ? 'naturalMinor' : 'major').map(noteToPc));
    const shapeTones = shapeChord ? [...chordTones(shapeChord, flats).tones, ...sets.scale] : [];
    if (instrument() === 'guitar') {
      const tuning = TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes;
      // rola z partią: ramka na gryfie = pozycja partii (tam, gdzie leżą jej dźwięki)
      const rp = role() !== 'none' ? rolePart() : null;
      const pw = rp?.notes.length ? [Math.min(...rp.notes.map((n) => n.f)), Math.max(...rp.notes.map((n) => n.f))] : null;
      const winX = pw ? { ...win, window: pw, windowLabel: role() === 'swell' ? 'swelle' : 'partia' } : win;
      let fit = fretFit(vizWidth(), pw || plan[ui.s]?.window);
      const z = bothMode() ? ui.zoom : null;
      const fullN = Math.max(15, s.guitar.frets);
      if (z?.mode === 'full') fit = { from: 0, frets: fullN };
      else if (bothMode() && !z?.n) {
        // Pozycja: ramka sekcji + po progu z obu stron (min. 5 progów) – duże kropki także na iPadzie
        const w = pw || plan[ui.s].window;
        const minN = Math.max(5, Math.round(vizWidth() / 90)); // szeroki ekran: więcej progów, żeby gryf nie wyszedł za wysoki
        let a = w[0] - 1, b = Math.max(w[1] + 1, a + minN - 1);
        if (b - a + 1 > w[1] - w[0] + 3) { const extra = b - (w[1] + 1); a = Math.max(0, a - Math.floor(extra / 2)); b = a + minN - 1; }
        if (a <= 1) { a = 0; b = Math.max(b, 5); }
        fit = { from: a, frets: Math.min(b, fullN) };
      }
      else if (z?.n) {
        const w = pw || plan[ui.s].window;
        const c = z.center ?? (w[0] + w[1]) / 2;
        let a = Math.max(1, Math.round(c - (z.n - 1) / 2)), b = a + z.n - 1;
        if (b > fullN) { b = fullN; a = Math.max(1, b - z.n + 1); }
        fit = { from: a <= 1 ? 0 : a, frets: b };
      }
      ui.lastFit = { ...fit, mode: z?.mode || 'pos' };
      el.classList.toggle('full', z?.mode === 'full');
      const sh = guitarShapes(shapeChord, hm, { midis: stringMidis(tuning), capo: song.capo || 0, frets: fit.frets, scalePcs });
      // wybrany akord: prawdziwy chwyt w tej pozycji (nie same rozrzucone dźwięki akordu)
      let grip = null;
      const gw = pw || plan[ui.s]?.window;
      if (chord && gw && s.improv.highlightChordTones && !sh.shapes?.length) {
        const capo = song.capo || 0;
        try {
          const gi = chordTones(song.sections[ui.s].chords[ui.c]);
          const g0 = gi?.tones?.length ? guitarChordNear(gi, stringMidis(tuning), [Math.max(0, gw[0] - capo), gw[1] - capo], { frets: Math.max(15, s.guitar.frets) - capo }) : null;
          if (g0) grip = g0.frets.map((f) => (f < 0 ? -1 : f + capo));
        } catch { grip = null; }
      }
      ui.gripOn = !!grip;
      // brak wygodnego chwytu w tej pozycji: dźwięki akordu tylko obwódką – nic nie udaje chwytu
      const gripNone = !grip && !!chord && !!gw && s.improv.highlightChordTones && !sh.shapes?.length;
      ui.gripNone = gripNone;
      el.innerHTML = fretboardSVG({ ...common, labels: s.guitar.labels, labelFor: labelFor(ui.s), tuning, ...fit, capo: song.capo || 0,
        leftHanded: s.guitar.leftHanded, ...sh, shapeTones, ...winX, grip, gripNone, dimOutside: pw ? true : common.dimOutside, strGap: innerHeight > innerWidth ? ui.rzGap : 0 });
    } else if (s.piano.handsView === 'wide') {
      ui.pkWin = null;
      drawPianoHands(el, { common, chord, sounding, flats, hm, shapeChord, scalePcs, shapeTones, win });
    } else {
      const pc = pianoChords(chord, flats);
      const lay = pianoLayer(pc, scalePcs);
      // obie ręce: ramka pokazuje zasięg melodii nad trzymanym akordem, a nie ogólną pozycję sekcji
      if (lay.dotsTo != null && win.window) win = { ...win, window: [lay.dotsFrom, lay.dotsTo] };
      ui.pkWin = win.window || null;
      if (pianoRows()) drawPianoRows(el, { common, pc, lay, hm, shapeChord, scalePcs, shapeTones, win });
      else {
        const oct = Math.max(5, pianoOctaves()), so = VR.startOctave;
        const high = 12 * (so + 1 + oct);
        const sh = pianoShapes(shapeChord, hm, { low: lay.dotsFrom ?? 60, high, scalePcs });
        // wysokość klawiszy pod dostępne miejsce: szeroki ekran nie zostawia pustki pod klawiaturą
        const scale = vizWidth() / ((oct * 7 + 1) * 30 + 2);
        const keyH = ui.vizAvail ? Math.min(260, Math.max(120, ui.vizAvail / scale - 6)) : 120;
        // 3 oktawy: od najniższego dźwięku lewej ręki w sekcji – lewa ~1 oktawa, prawa ~2 oktawy kropek
        // obie ręce: wycinek sięga do końca zasięgu melodii (nic z prawej ręki nie ucina się)
        const lhR = lhRangeOfSection(), lo = lhR[0];
        let crop = [lo, Math.max(lo + 36, (lay.dotsTo ?? 0) + 2)];
        // szeroki ekran: więcej klawiszy zamiast olbrzymich (biały klawisz ~60 px), ale na dużym monitorze
        // najwyżej ~4 oktawy wokół granych dźwięków – większe klawisze zamiast pustych oktaw
        const keyW = vizWidth() >= 2000 ? 84 : vizWidth() >= 1500 ? 70 : 60;
        const wantW = Math.min(Math.round(vizWidth() / keyW), 29), haveW = Math.round((crop[1] - crop[0]) * 7 / 12);
        // dodatkowe klawisze tylko w prawo (tam leży skala prawej ręki) – nigdy pusta oktawa pod basem lewej ręki;
        // gdy w prawo nie ma już miejsca, klawisze są po prostu szersze
        if (wantW > haveW) { const e = Math.round((wantW - haveW) * 12 / 7); crop = [crop[0], Math.min(high, crop[1] + e)]; }
        const shown = win.window ? (lay.dotsTo != null ? [lay.dotsFrom, lay.dotsTo] : [Math.max(lay.dotsFrom ?? 0, lo + 12), lo + 36]) : undefined;
        ui.pkWin = shown || null;
        const nW = Math.max(14, Math.round((crop[1] - crop[0]) * 7 / 12) + 2);
        const keyH3 = ui.vizAvail ? Math.min(260, (ui.following ? 400 : 330) / (vizWidth() / (nW * 30 + 2)), Math.max(110, ui.vizAvail / (vizWidth() / (nW * 30 + 2)) - 6)) : 120;
        el.innerHTML = pianoSVG({ ...common, labels: s.piano.labels, octaves: oct, startOctave: so, keyH: keyH3, ...pc, ...lay, ...sh, shapeTones, ...win, window: shown, windowText: 'prawa ręka', lhWindow: shown && lhR.used ? lhR.used : null, lhWindowText: 'lewa ręka', crop, dimOutside: false }); // scena: klamra zakresu, bez przyszarzonych klawiszy i pustych kółek
      }
    }
    el.dataset.label = sets.label;
    markTarget(el);
    markRole(el);
    fitHeight();
  }

  /**
   * Pianino, obie ręce naraz (ustawienie „Obie ręce na ekranie”):
   *  rows – dwie klawiatury: prawa ręka (skala, dźwięki akordu, lądowanie) na górze, lewa (bas + chwyt, następny chwyt) pod spodem;
   *  wide – jedna szeroka klawiatura (min. 3 oktawy, przewijana w bok na telefonie) ze strefami rąk.
   * Lewa ręka zawsze gra bas + chwyt (1–5–10 albo zwarty), prawa improwizuje nad nią.
   */
  function drawPianoHands(el, { common, chord, sounding, flats, hm, shapeChord, scalePcs, shapeTones, win }) {
    const s = st();
    const so = s.piano.startOctave;
    const lhVoice = (name, fl) => { try { const i = chordTones(name, fl); return i.tones.length ? leftHandVoicing(i, LVR()) : null; } catch { return null; } };
    const lv = lhVoice(chord || sounding, flats);
    let nv = null;
    if (ui.following && s.stage.showNext && ui.next) {
      const n = soundOf(ui.next.s, ui.next.c);
      if (n.sounding !== (chord || sounding)) nv = lhVoice(n.sounding, keyPrefersFlats(n.soundKey));
    }
    const lhTop = Math.max(12 * (so + 2) + 4, ...(lv ? lv.notes : []));
    if (s.piano.handsView === 'rows') {
      const rOct = Math.max(2, Math.min(3, pianoOctaves()));
      const low = 12 * (so + 2), high = low + 12 * rOct;
      const sh = pianoShapes(shapeChord, hm, { low, high, scalePcs });
      const rh = pianoSVG({ ...common, labels: s.piano.labels, octaves: rOct, startOctave: so + 1, ...sh, shapeTones, ...win, cls: 'pk-rh', aria: 'Prawa ręka – skala i dźwięki akordu' });
      const lh = pianoSVG({ ...common, scale: [], main: [], tones: [], shapes: [], labels: s.piano.labels, octaves: 2, startOctave: so,
        voicing: lv, nextVoicing: nv, cls: 'pk-lh', aria: 'Lewa ręka – bas i chwyt' });
      el.innerHTML = `<div class="pk-hands rows"><div class="pk-hand rh"><span class="pk-hl">Prawa ręka</span>${rh}</div><div class="pk-hand lh"><span class="pk-hl">Lewa ręka · ${esc(song.sections[ui.s].displayChords[ui.c] || "")}</span>${lh}</div></div>`;
      return;
    }
    const oct = Math.max(3, Math.min(4, pianoOctaves() + 1));
    const low = lhTop + 1, high = 12 * (so + 1 + oct);
    const sh = pianoShapes(shapeChord, hm, { low, high, scalePcs });
    el.innerHTML = `<div class="pk-hands wide">${pianoSVG({ ...common, labels: s.piano.labels, octaves: oct, startOctave: so, voicing: lv, nextVoicing: nv, ...sh, shapeTones, ...win,
      zones: [{ from: 12 * (so + 1), to: lhTop, label: 'lewa ręka: bas + chwyt', cls: 'lh' }, { from: lhTop + 1, to: high, label: 'prawa ręka: skala', cls: 'rh' }] })}</div>`;
  }

  /**
   * Warstwy pianina wg poziomu: kropki improwizacji nad akordem (poziom 1 – same dźwięki akordu),
   * linia basu w trybie „dwie ręce”: oktawa (poziom 2+) i dźwięk przejściowy przed następnym basem (poziom 3+, 4 – chromatycznie).
   */
  function pianoLayer(pc, scalePcs) {
    const s = st(), vo = pc.voicing, lvl = s.piano.level || 2;
    const out = { onlyTones: lvl <= 1 };
    ui.bassPlan = null;
    if (s.piano.improvDots === false) out.dotsFrom = 999;
    if (!vo) return out;
    const left = vo.hand === 'left';
    const lhTop = Math.max(vo.bass ?? 0, ...(left ? vo.notes : []));
    const top = left ? Math.max(lhTop + 3, 57) : Math.max(lhTop, ...vo.notes) + 1;
    if (out.dotsFrom === undefined) out.dotsFrom = top;
    // obie ręce: prawa trzyma akord, więc melodia tylko w zasięgu dłoni (górny głos akordu do nony nad kciukiem)
    if (!left && vo.notes.length && out.dotsFrom !== 999) { out.dotsFrom = Math.max(...vo.notes); out.dotsTo = Math.min(...vo.notes) + 14; }
    if (!left && vo.bass != null && s.piano.bassLine !== false && !s.piano.simpleLeft && lvl >= 2) {
      const octave = vo.notes.length && vo.bass + 12 < Math.min(...vo.notes) ? vo.bass + 12 : null;
      let passing = null;
      const nb = pc.nextVoicing?.bass;
      if (lvl >= 3 && nb != null && Math.abs(nb - vo.bass) > 2) {
        const dir = Math.sign(nb - vo.bass);
        // dźwięk tuż przed następnym basem: od strony, z której idzie bas (albo z drugiej), bez trytonu od bieżącego basu
        const opts = [];
        for (const side of [dir, -dir]) for (const k of [1, 2]) {
          const m = nb - side * k;
          const ok = (lvl >= 4 && k === 1) || scalePcs.has(((m % 12) + 12) % 12);
          // blisko obecnego basu (bez skoku o oktawę), tryton tylko gdy nie ma innej drogi
          if (ok && m !== vo.bass) opts.push({ m, c: (side === dir ? 0 : 1) + (lvl >= 4 ? k - 1 : 0) + Math.abs(m - vo.bass) * 0.3 + (Math.abs(m - vo.bass) % 12 === 6 ? 3 : 0) });
        }
        passing = opts.sort((a, b) => a.c - b.c)[0]?.m ?? null;
      }
      out.bassExtra = { octave, passing };
      ui.bassPlan = { bass: vo.bass, bassName: vo.bassName, octave, passing, target: nb };
    }
    return out;
  }
  /** Linia basu słowami: „na 1: E · na 3: E wyżej · na 4: D”. */
  function bassLineHTML() {
    const b = ui.bassPlan; if (!b) return '';
    const key = soundOf(ui.s, ui.c).soundKey;
    const flats = keyPrefersFlats(key);
    const N = flats ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const pcOf = (m) => ((m % 12) + 12) % 12;
    let inKey = [];
    try { inKey = scaleNotes(key.replace(/m$/, ''), /m$/.test(key) ? 'naturalMinor' : 'major'); } catch { /* nieznana tonacja */ }
    // nazwa: bas jak w akordzie, dźwięk przejściowy ze skali, a chromatyczny w stronę celu (C# → D, Eb → D)
    const name = (m) => inKey.find((x) => noteToPc(x) === pcOf(m))
      || (b.target != null ? (b.target > m ? ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] : ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'])[pcOf(m)] : N[pcOf(m)]);
    const n = (m, nm = name(m)) => `<b>${esc(noteName(nm))}</b>`;
    // 6/8: pulsy na 1 i 4 – oktawa na 4, przejście na 6
    const comp = !!ps()?.ctxOf(ui.s)?.compound;
    const [b2, b3] = comp ? [4, 6] : [3, 4];
    const bn = b.bassName && noteToPc(b.bassName) === pcOf(b.bass) ? b.bassName : name(b.bass);
    return `<span class="pk-bassline">na 1: ${n(b.bass, bn)}${b.octave != null ? ` · na ${b2}: ${n(b.octave, bn)} wyżej` : ''}${b.passing != null ? ` · na ${b3}: ${n(b.passing)}` : ''}</span>`;
  }
  /** Zakres lewej ręki w całej sekcji (bas, oktawa, chwyt) – stały w sekcji, żeby klawiatura nie skakała. */
  function lhRangeOfSection() {
    const s = st(), split = (s.piano.hands || 'lh') !== 'lh';
    const ms = [];
    song.sections[ui.s].chords.forEach((_, c) => {
      try {
        const { sounding, soundKey } = soundOf(ui.s, c);
        const info = chordTones(sounding, keyPrefersFlats(soundKey));
        const v = split ? pianoVoicing(info, null, VR) : leftHandVoicing(info, LVR());
        ms.push(v.bass, ...(split ? [v.bass + 12] : v.notes));
      } catch { /* nieznany akord */ }
    });
    if (!ms.length) return [36, 60];
    let lo = Math.min(...ms) - (split ? 4 : 2), hi = Math.max(...ms) + 2;   // obie ręce: miejsce na dźwięk przejściowy pod basem
    if (hi - lo < 17) hi = lo + 17;
    const r = [lo, hi];
    r.used = [Math.min(...ms), Math.max(...ms)]; // faktycznie grane dźwięki lewej ręki (klamra „lewa ręka”)
    return r;
  }
  /** Telefon / wąski ekran: prawa ręka nad lewą, każda na swojej klawiaturze (po 2 oktawy). */
  function drawPianoRows(el, { common, pc, lay, hm, shapeChord, scalePcs, shapeTones, win }) {
    const s = st(), vo = pc.voicing, nv = pc.nextVoicing;
    const left = !vo || vo.hand === 'left';
    const rOct = Math.max(2, Math.min(3, pianoOctaves()));
    const rStart = left ? 4 : Math.max(2, Math.min(4, Math.floor(Math.min(...vo.notes) / 12) - 1));
    const rHigh = 12 * (rStart + 1 + rOct);
    const sh = pianoShapes(shapeChord, hm, { low: lay.dotsFrom ?? 60, high: rHigh, scalePcs });
    const rhV = vo && !left ? { ...vo, bass: null } : null;
    const rhN = nv && nv.hand !== 'left' ? { ...nv, bass: null } : null;
    const lhV = vo ? (left ? vo : { ...vo, notes: [] }) : null;
    const lhN = nv ? (nv.hand === 'left' ? nv : { ...nv, notes: [] }) : null;
    // dwie klawiatury dzielą wysokość sceny – wyższe klawisze, gdy jest miejsce (proporcja jak w prawdziwym instrumencie)
    // tablet w pionie (forma zwinięta): klawiatury rosną do ok. 470 px na prawą rękę zamiast zostawiać pusty dół
    const tall = innerWidth >= 700 && innerHeight > innerWidth;
    const kh = ui.vizAvail ? Math.round(Math.min(tall ? 420 : 260, (tall ? 470 : 250) / (vizWidth() / (rOct * 7 * 30 + 2)), Math.max(110, (tall ? (ui.vizAvail - 130) / 1.62 : ui.vizAvail / 1.62 - 34) / (vizWidth() / (rOct * 7 * 30 + 2)) - 6))) : 120; // najwyżej ok. 250 px na rękę – reszta miejsca dla ściągi
    // prawa ręka: tylko zakres ramki (+ zapas), bez szarych skrajnych oktaw – większe klawisze, ta sama wysokość na ekranie
    let rCrop = null, khr = kh, nWr = 0;
    if (win.window) {
      const all = rOct * 7 + 1, r = cropRange([win.window[0] - 3, win.window[1] + 3], rStart, all);
      if (r) {
        let [a, b] = r; while (b - a + 1 < 10) { if (a > 0) a--; if (b - a + 1 < 10 && b < all - 1) b++; if (a === 0 && b === all - 1) break; }
        nWr = b - a + 1;
        if (nWr < all - 1) { const wm = (i) => 12 * (rStart + 1 + Math.floor(i / 7)) + [0, 2, 4, 5, 7, 9, 11][i % 7]; rCrop = [wm(a), wm(b)]; khr = Math.round(kh * (nWr * 30 + 2) / ((all - 1) * 30 + 2)); }
      }
    }
    // klawisz nie wyższy niż ok. 6× szerokość (jak w prawdziwym pianinie)
    khr = Math.min(khr, tall ? 210 : 180);
    const rh = pianoSVG({ ...common, keyH: khr, minKeyH: 56, labels: s.piano.labels, octaves: rOct, startOctave: rStart, voicing: rhV, nextVoicing: rhN, ...lay, ...sh, shapeTones, ...win, cls: 'pk-rh', aria: 'Prawa ręka', dimOutside: false, ...(rCrop ? { crop: rCrop } : {}) });
    // lewa ręka: ta sama wysokość na ekranie co prawa (węższy wycinek = szersze klawisze, więc niższe w jednostkach rysunku)
    // lewa ręka: tyle samo oktaw co prawa (ta sama szerokość klawisza), od C – okno, które najlepiej obejmuje akordy sekcji
    let cr = cropRange(lhRangeOfSection(), 2, 21);
    // ta sama liczba białych klawiszy co w prawej ręce = ta sama szerokość klawisza w obu rękach
    const span = rCrop && nWr >= 10 && cr && cr[1] - cr[0] + 1 <= nWr ? nWr : rOct * 7;
    if (cr && cr[1] - cr[0] + 1 <= span) {
      if (span !== rOct * 7) { const c0 = Math.max(0, Math.min(21 - span, cr[0] - Math.floor((span - (cr[1] - cr[0] + 1)) / 2))); cr = [c0, c0 + span - 1]; }
      else {
        let best = 0, bestOv = -1;
        for (let a = 0; a + rOct * 7 <= 21; a += 7) { const ov = Math.min(cr[1], a + rOct * 7 - 1) - Math.max(cr[0], a); if (ov > bestOv) { bestOv = ov; best = a; } }
        cr = [best, best + rOct * 7 - 1];
      }
    }
    const wm = (i) => 12 * (3 + Math.floor(i / 7)) + [0, 2, 4, 5, 7, 9, 11][i % 7];
    const lhCrop = cr ? [wm(cr[0]), wm(cr[1])] : lhRangeOfSection();
    const nWl = cr ? cr[1] - cr[0] + 1 : 21;
    // lewa ręka gra tylko bas i chwyt – niższa klawiatura (ok. 60% prawej), żeby pasek taktów mieścił się na ekranie
    const khl = Math.min(150, Math.max(78, Math.round(kh * 0.62 * nWl / (rOct * 7)))); // min. 78: nazwa i palec mieszczą się pod czarnymi klawiszami
    const lh = pianoSVG({ ...common, keyH: khl, minKeyH: 56, scale: [], main: [], tones: [], root: null, dotsFrom: 999, labels: s.piano.labels, octaves: 3, startOctave: 2, voicing: lhV, nextVoicing: lhN,
      bassExtra: lay.bassExtra, cls: 'pk-lh', aria: 'Lewa ręka', crop: lhCrop, window: null, nextWindow: null });
    const rhHint = left ? 'graj po kropkach' : 'akord, a nad nim melodia';
    const lhHint = left ? (s.piano.simpleLeft ? 'graj sam bas' : 'trzymaj akord') : bassLineHTML() || 'bas';
    // telefon: krótka legenda pod klawiaturami (pełna legenda ukryta)
    const legend = `<div class="pk-mini-legend"><span><i class="lg ok"></i>akord</span><span><i class="lg scale"></i>skala</span><span><i class="lg target"></i>ląduj</span><span><i class="lg nxn"></i>następny</span><span><i class="lg lhk"></i>lewa ręka</span>${boxesBtn()}</div>`;
    el.innerHTML = `<div class="pk-hands rows"><div class="pk-hand rh"><span class="pk-hl"><b>Prawa ręka</b> <small>${rhHint}</small></span>${rh}</div>`
      + `<div class="pk-hand lh"><span class="pk-hl"><b>Lewa ręka</b> <small>${lhHint}</small></span>${lh}</div>${legend}</div>`;
  }

  /** Dźwięk do lądowania (tercja bieżącego akordu) wyróżniony w ramce bieżącej sekcji – tam warto trafić na „raz”. */
  function markTarget(el) {
    const s = st();
    if (!s.improv.coach || !ui.chordOn) return;
    const { sounding, soundKey } = soundOf(ui.s, ui.c);
    const pc = noteToPc(landing(sounding, soundKey).note);
    const piano = instrument() === 'piano';
    // pianino: ramka, którą widać na klawiaturze (zasięg prawej ręki), nie ogólna pozycja sekcji
    const w = piano && ui.pkWin ? ui.pkWin : plan[ui.s].window;
    const opens = piano ? null : stringMidis(TUNINGS[s.guitar.tuning]?.notes || TUNINGS.standard.notes);
    const dots = [...el.querySelectorAll('.fb-dot[data-midi]')].filter((n) => Number(n.dataset.midi) % 12 === pc);
    let hit = 0;
    const posOf = (n) => { const m = Number(n.dataset.midi); return opens ? m - opens[Number(n.dataset.s)] : m; };
    const cands = dots.filter((n) => { const pos = posOf(n); return !s.improv.positions || (pos >= w[0] && pos <= w[1]); });
    if (cands.length) {
      // jedno lądowanie: najpierw dźwięk w chwycie, potem najbliżej poprzedniego lądowania, potem środka pozycji;
      // pozostałe miejsca tego dźwięku – tylko cienka obwódka
      const grip = cands.filter((n) => n.classList.contains('grip'));
      const pool = grip.length ? grip : cands;
      const mid = (w[0] + w[1]) / 2, prev = ui.lastLand;
      const score = (n) => { const m = Number(n.dataset.midi); return (prev != null ? Math.abs(m - prev) : 0) + Math.abs(posOf(n) - mid) * 0.5 + (opens ? Math.abs(m - 57) * 0.01 : 0); };
      const best = pool.reduce((a, n) => (score(n) < score(a) ? n : a));
      best.classList.add('target'); hit = 1;
      ui.lastLand = Number(best.dataset.midi);
      cands.forEach((n) => { if (n !== best) n.classList.add('target-alt'); });
    }
    // poza zasięgiem – pierścień na najbliższym takim dźwięku, żeby cel zawsze był widoczny
    if (piano && !hit) {
      // cel trzymany w akordzie prawej ręki (nie ma kropki) – czerwony obrys tego klawisza
      const keys = [...el.querySelectorAll('rect.pk-rh[data-midi]')].filter((k) => Number(k.dataset.midi) % 12 === pc);
      const pool = keys.length ? keys : dots;
      const d = (n) => { const m = Number(n.dataset.midi); return m < w[0] ? w[0] - m : m > w[1] ? m - w[1] : 0; };
      if (pool.length) pool.reduce((a, n) => (d(n) < d(a) ? n : a)).classList.add('target');
    }
  }

  function sectionName(sIdx) { return song.sections[sIdx].name; }

  function nextChordInfo() {
    const np = ui.following ? ui.next : null; if (!np) return null;
    try {
      const cur = soundOf(ui.s, ui.c), nx = soundOf(np.s, np.c);
      if (cur.sounding === nx.sounding) return null;
      const a = new Set(chordTones(cur.sounding, keyPrefersFlats(cur.soundKey)).tones.map(noteToPc));
      const b = chordTones(nx.sounding, keyPrefersFlats(nx.soundKey));
      return { pcs: new Set(b.tones.map(noteToPc)), common: new Set(b.tones.map(noteToPc).filter((p) => a.has(p))), land: landing(nx.sounding, nx.soundKey).note, pos: np };
    } catch { return null; }
  }
  function markNextTones(on) {
    const dots = document.querySelectorAll('#st-viz > svg .fb-dot[data-midi], #rz-board .fb-dot[data-midi]');
    if (!on) { dots.forEach((d) => d.classList.remove('nt', 'common')); return; }
    if (chordMode()) return;
    const n = nextChordInfo(); if (!n) return;
    dots.forEach((d) => { const pc = Number(d.dataset.midi) % 12; d.classList.toggle('nt', n.pcs.has(pc)); d.classList.toggle('common', n.common.has(pc)); });
  }

  /** Pasek podpowiedzi dla bieżącej sekcji i akordu: co grać, gdzie i na czym lądować. */
  function drawChordTips(el) {
    const cv = ui.cv; if (!cv) { el.innerHTML = ''; return; }
    const { cur, nxt } = cv;
    const items = [];
    if (instrument() === 'piano' && cur.voicing) {
      const nn = (m) => esc(nameFrom(m % 12, cur.info.tones));
      const rh = [...cur.voicing.notes].sort((a, b) => a - b);
      items.push(`<span class="c-role"><b>${esc(cur.name)}</b> – lewa ręka bas, prawa ręka akord <small>(w widoku Skala cały chwyt idzie do lewej ręki, prawa improwizuje)</small></span>`);
      if (cur.voicing.bass !== null) items.push(`<span><i>lewa ręka</i> <b>${nn(cur.voicing.bass)}</b> <small>5. palec (mały)</small></span>`);
      items.push(`<span><i>prawa ręka</i> <b>${rh.map(nn).join(' ')}</b> <small>palce ${rightHandFingers(rh).join('–')}</small></span>`);
      if (nxt?.voicing) {
        const same = nxt.voicing.notes.filter((m) => cur.voicing.notes.includes(m)).length;
        items.push(`<span><i>dalej</i> <b>${esc(nxt.name)}</b> <small>${same ? `${same} ${same === 1 ? 'klawisz zostaje' : 'klawisze zostają'} – przesuń tylko resztę (kółka)` : 'kółka pokazują, dokąd przejść'}</small></span>`);
      }
    } else if (cur.shape) {
      const muted = cur.shape.frets.filter((f) => f < 0).length;
      items.push(`<span class="c-role"><b>${esc(cur.name)}</b> – cyfry w kółkach to palce lewej ręki (1 – wskazujący … 4 – mały)</span>`);
      if (cur.shape.barre) items.push(`<span><i>barré</i> palec 1 kładziesz płasko na progu ${cur.shape.barre.fret}</span>`);
      if (muted) items.push(`<span><i>×</i> ${muted === 1 ? 'tej struny nie uderzaj' : `${muted} najgrubszych strun nie uderzaj`}</span>`);
      items.push('<span><i>o</i> pusta struna – gra bez dociskania</span>');
      if (song.capo) items.push(`<span><i>capo</i> próg ${song.capo} – chwyty liczone od capo</span>`);
      if (nxt?.shape) items.push(`<span><i>dalej</i> <b>${esc(nxt.name)}</b></span>`);
    } else {
      items.push(`<span class="c-role"><b>${esc(cur.name)}</b> – brak prostego chwytu; zagraj sam bas akordu</span>`);
    }
    items.push('<span class="c-tip"><small>Na początek graj tylko na „raz” każdego taktu, potem dołóż rytm.</small></span>');
    el.innerHTML = items.join('');
  }

  function drawCoach() {
    const el = document.getElementById('st-coach'); if (!el) return;
    if (chordMode()) { drawChordTips(el); return; }
    if (!st().improv.coach) { el.innerHTML = ''; return; }
    const s = st();
    const p = plan[ui.s];
    const sec = song.sections[ui.s];
    const { sounding } = soundOf(ui.s, ui.chordOn ? ui.c : 0);
    const shownChord = sec.displayChords[ui.chordOn ? ui.c : 0];
    const v = viewFor(ui.s, sounding);
    const land = landing(sounding, soundOf(ui.s, 0).soundKey);
    const capoNote = !!(song.capo && instrument() === 'guitar');
    // zmiana dźwięku na bieżącym akordzie, a gdy go nie ma – pierwsza w sekcji
    const soundChords = soundingSections()[ui.s].chords;
    const alt = p.alterations.find((a) => a.chord === sounding) || (!ui.chordOn ? p.alterations[0] : null);
    const altShown = alt ? sec.displayChords[soundChords.indexOf(alt.chord)] : null;
    const trig = p.trigger.map((c) => sec.displayChords[soundChords.indexOf(c)]).filter(Boolean);
    const items = [
      `<span class="c-role"><b>${esc(sec.name)}</b>${p.tip ? ` – ${esc(p.tip)}` : ''}</span>`,
      `<span><i>skala</i> ${esc(VIEW_SHORT[v] || v)}${s.improv.scaleView === 'auto' && trig.length ? ` <small>(${esc(trig.join(', '))}${p.why ? ' – ' + esc(p.why) : ''})</small>` : ''}</span>`,
      s.improv.positions ? `<span><i>${instrument() === 'guitar' ? 'pozycja' : 'prawa ręka'}</i> ${esc(posText(p.window))}</span>` : '',
      shapeLabels()
        ? `<span class="c-land"><i>${ui.chordOn ? 'ląduj' : 'zacznij od'}</i> <b>${esc(showNote(land.note))}</b> <small>${land.what} ${esc(shownChord)} · brzmi ${esc(noteName(land.note))}</small></span>`
        : `<span class="c-land"><i>${ui.chordOn ? 'ląduj' : 'zacznij od'}</i> <b>${esc(noteName(land.note))}</b> <small>${land.what} ${esc(capoNote ? formatChord(sounding, s.chord, soundOf(ui.s, 0).soundKey) : shownChord)}${capoNote ? ` (chwyt ${esc(shownChord)})` : ''}</small></span>`,
      p.common.length ? `<span><i>dźwięk wspólny</i> <b>${p.common.map((n) => esc(showNote(n))).join('</b>, <b>')}</b></span>` : '',
      alt && alt.instead ? `<span class="c-warn"><i>na ${esc(altShown)}</i> <b>${esc(showNote(alt.use))}</b> zamiast ${esc(showNote(alt.instead))}</span>` : '',
    ];
    el.innerHTML = items.filter(Boolean).join('');
  }

  /** Chwyt bieżącego (i następnego) akordu na klawiaturze; głosy prowadzone od poprzedniego chwytu. */
  function pianoChords(chord, flats) {
    const s = st();
    if (!chord || !s.piano.voicing) { ui.voicing = null; return { voicing: null, nextVoicing: null }; }
    // improwizacja: domyślnie cały chwyt w lewej ręce (bas–kwinta–tercja), prawa ręka wolna na skalę
    // „lewa prosto”: lewa gra sam bas
    const voice = (info, prev, prevBass = null) => {
      if ((s.piano.hands || 'lh') !== 'lh') return pianoVoicing(info, prev, { ...VR, prevBass });
      const v = leftHandVoicing(info, { ...LVR(), prevBass });
      return s.piano.simpleLeft ? { ...v, notes: [] } : v;
    };
    const voicing = voice(chordTones(chord, flats), ui.voicing?.notes, ui.voicing?.bass);
    ui.voicing = voicing;
    let nextVoicing = null;
    if (ui.following && s.stage.showNext && ui.next) {
      const n = soundOf(ui.next.s, ui.next.c);
      if (n.sounding !== chord) nextVoicing = voice(chordTones(n.sounding, keyPrefersFlats(n.soundKey)), voicing.notes, voicing.bass);
    }
    return { voicing, nextVoicing };
  }

  function drawNow() {
    drawPart(); drawRole();
    const el = document.getElementById('st-now'); if (!el) return;
    const s = st();
    const sec = song.sections[ui.s];
    const { sounding, soundKey } = soundOf(ui.s, ui.c);
    const view = viewFor(ui.s, sounding);
    const sets = vizSets(view, soundKey, sounding);
    const capoInfo = instrument() === 'guitar' && song.capo && ui.chordOn ? ` <small>brzmi ${esc(formatChord(sounding, s.chord, soundKey))}</small>` : '';
    const nxt = ui.following && s.stage.showNext && ui.next ? song.sections[ui.next.s]?.displayChords[ui.next.c] : null;
    const queued = ui.follower?.queued;
    const pianoHeld = instrument() === 'piano' && s.piano.voicing && ui.chordOn;
    const nInfo = nxt ? nextChordInfo() : null;
    let landBig = '';
    if (ui.following && ui.chordOn && s.improv.coach && !chordMode() && !bothMode()) {
      try { landBig = `<span class="land-big"><i>ląduj</i><b>${esc(showNote(landing(sounding, soundOf(ui.s, 0).soundKey).note))}</b></span>`; } catch { landBig = ''; }
    }
    const hm = s.improv.shapes || 'off';
    const secHTML = `${esc(sec.name)}${queued !== null && queued !== undefined ? ` <b class="q">→ ${esc(song.sections[queued].name)}</b> <button class="chip-btn x" data-cancel aria-label="Odwołaj skok">${UI.close}</button>` : ui.follower?.endAfter ? ' <b class="q">→ koniec</b> <button class="chip-btn x" data-cancel aria-label="Odwołaj zakończenie">' + UI.close + '</button>' : ''}`;
    const scaleTxt = `${shapeLabels() ? `chwyty ${esc(formatKey(shapeKeyOf(ui.s), s.chord))} <small>(brzmi ${esc(formatKey(soundKey, s.chord))})</small> · ` : ui.chordOn ? esc(formatKey(soundKey, s.chord)) + ' · ' : ''}${esc(sets.label)}`;
    const bar = document.getElementById('st-bar');
    if (bar) {
      // jeden pasek nad instrumentem: teraz | potem | ląduj na … – sekcja i skala z prawej
      let land = '';
      try { if (landBig) land = esc(showNote(landing(sounding, soundOf(ui.s, 0).soundKey).note)); } catch { land = ''; }
      // nuta lądowania należy do bieżącego akordu – stoi tuż przy nim, nie przy następnym
      bar.innerHTML = `<span class="sb-k">Teraz</span><span class="sb-c">${ui.chordOn ? esc(sec.displayChords[ui.c]) : esc(formatKey(soundKey, s.chord))}</span>${ui.chordOn && capoInfo ? `<span class="sb-s">${capoInfo}</span>` : ''}`
        + (land ? `<span class="sb-land"><i></i>ląduj <b>${land}</b></span>` : '')
        + (nxt ? `<span class="sb-sep"></span><span class="sb-k">Potem</span><span class="sb-n">${esc(nxt)}</span>` : '')
        + `<span class="sb-sec"><b class="sec-name">${secHTML}</b> · <span class="scale-name">${scaleTxt}</span></span>`;
    }
    el.innerHTML = `${introHTML()}${pianoLayersHTML()}
      ${bar ? '' : `      <div class="now-chord">${ui.chordOn ? `<span class="cur">${esc(sec.displayChords[ui.c])}</span>${capoInfo}` : `<span class="idle">${esc(formatKey(soundKey, s.chord))}</span>`}
        ${nxt ? `<span class="nx">→ ${esc(nxt)}${nInfo && !chordMode() ? `<small>na raz: ${esc(showNote(nInfo.land, nInfo.pos.s))}</small>` : ''}</span>` : ''}
        ${landBig}</div>
      <div class="now-info">
        <span class="sec-name">${esc(sec.name)}${queued !== null && queued !== undefined ? ` <b class="q">→ ${esc(song.sections[queued].name)}</b> <button class="chip-btn x" data-cancel aria-label="Odwołaj skok">${UI.close}</button>` : ui.follower?.endAfter ? ' <b class="q">→ koniec</b> <button class="chip-btn x" data-cancel aria-label="Odwołaj zakończenie">' + UI.close + '</button>' : ''}</span>
        <span class="scale-name">${shapeLabels() ? `chwyty ${esc(formatKey(shapeKeyOf(ui.s), s.chord))} <small>(brzmi ${esc(formatKey(soundKey, s.chord))})</small> · ` : ui.chordOn ? esc(formatKey(soundKey, s.chord)) + ' · ' : ''}${esc(sets.label)}</span>
      </div>
`}
      <div class="legend">${hm !== 'off' ? `<button class="chip-btn on" id="st-harm" title="Współbrzmienia (W) – dotknij, żeby zmienić">Współbrzmienia: ${esc(HARMONY_MODES.find((m) => m.value === hm)?.short || '')}</button>` : ''}
        ${hm !== 'off' ? '<span><i class="lg shape"></i>kształt – graj razem</span><span><i class="lg orn"></i>2 / 4 – ozdobnik sus</span>' : ''}${instrument() === 'piano'
        ? (pianoHeld ? ((s.piano.hands || 'lh') === 'lh'
          ? `<span><i class="lg lh"></i>lewa ręka – akord</span>`
          : `<span><i class="lg rh"></i>prawa ręka – akord</span><span><i class="lg lh"></i>lewa ręka – bas</span>${ui.bassPlan?.octave != null ? '<span><i class="lg lh2"></i>oktawa basu</span>' : ''}${ui.bassPlan?.passing != null ? '<span><i class="lg pass"></i>bas przejściowy</span>' : ''}`) + '<span>cyfra = palec</span>' + (ui.following && s.stage.showNext ? '<span><i class="lg nextc"></i>następny akord</span>' : '') : '')
          + (s.piano.improvDots !== false && ui.chordOn ? '<span><i class="lg ok"></i>dźwięk akordu</span>' : '')
        : `${ui.chordOn ? '<span><i class="lg root"></i>podstawa akordu</span>' : ''}<span><i class="lg tonic"></i>tonika</span>${ui.chordOn && s.improv.highlightChordTones ? '<span><i class="lg tone"></i>dźwięki akordu</span>' : ''}`}<span><i class="lg scale"></i>${view === 'penta+' ? 'pentatonika (pełne)' : 'skala'}</span>${view === 'penta+' ? '<span><i class="lg scale2"></i>reszta skali (puste)</span>' : ''}${s.improv.positions ? '<span><i class="lg win"></i>pozycja sekcji</span>' : ''}${s.improv.coach && ui.chordOn ? '<span><i class="lg target"></i>ląduj tu</span>' : ''}</div>`;
    const infoEl = bar || el;
    if (bothMode()) infoEl.querySelector('.scale-name').textContent = 'Razem – akordy sekcji nad ' + (instrument() === 'piano' ? 'klawiaturą' : 'gryfem') + ' do improwizacji';
    if (chordMode()) {
      const piano = instrument() === 'piano';
      infoEl.querySelector('.scale-name').textContent = 'Akordy – gdzie położyć palce';
      el.querySelector('.legend').innerHTML = piano
        ? '<span><i class="lg lh"></i>lewa ręka – bas</span><span><i class="lg rh"></i>prawa ręka – akord</span><span><i class="lg nextc"></i>następny akord</span><span>cyfra = palec</span>'
        : '<span><i class="lg cbd"></i>palec (1 wskazujący … 4 mały)</span><span><i class="lg cbb"></i>bas akordu</span><span>łuk – barré (palec 1 płasko)</span><span>× nie graj · o pusta struna</span>';
    }
    bindNowExtras(el);
    drawCoach();
  }

  /** Krótkie wprowadzenie do trybu (co znaczą kolory i kropki) – do zamknięcia „Rozumiem”. */
  function introKey() {
    const mode = chordMode() ? 'chords' : bothMode() ? (instrument() === 'piano' && (st().piano.hands || 'lh') === 'lh' ? 'both-lh' : 'both') : instrument() === 'piano' ? ((st().piano.hands || 'lh') === 'lh' ? 'improv-lh' : 'improv-split') : 'improv';
    return `intro.${instrument()}.${mode}`;
  }
  const INTRO = {
    'intro.piano.chords': 'Kolor to ręka: <b class="lh">bursztyn</b> – lewa (bas), <b class="rh">niebieski</b> – prawa (akord). Cyfra to palec: 1 kciuk … 5 mały. Kółko z przerywaną linią – gdzie pójdą palce przy następnym akordzie.',
    'intro.piano.improv-split': '<b class="rh">Niebieskie</b> trzymasz prawą ręką, <b class="lh">bursztyn</b> to bas lewej. Nad akordem, w zasięgu dłoni, grasz melodię: <b class="ok">zielone</b> – dźwięki akordu, szare – skala, <b class="red">czerwony pierścień</b> – ląduj tu na „raz”.',
    'intro.piano.improv-lh': 'Lewa ręka (<b class="lh">bursztyn</b>) trzyma akord, cyfry to palce. Prawa improwizuje: <b class="ok">zielone</b> – dźwięki akordu, szare – skala, <b class="red">czerwony pierścień</b> – ląduj tu na „raz”.',
    'intro.piano.both': 'Akordy sekcji na taśmie, pod nimi klawiatura. <b class="lh">Bursztyn</b> – lewa ręka, <b class="rh">niebieski</b> – prawa, <b class="ok">zielone</b> – dźwięki akordu do improwizacji.',
    'intro.piano.both-lh': 'Akordy sekcji na taśmie, pod nimi klawiatura. <b class="lh">Bursztyn</b> – akord lewej ręki, <b class="ok">zielone</b> – dźwięki akordu do improwizacji prawą.',
    'intro.guitar.improv': 'Kropki to dźwięki do improwizacji: <b class="lh">złote</b> – podstawa akordu, <b class="rh">niebieskie</b> – reszta akordu, szare – skala. Ramka – pozycja sekcji, <b class="red">czerwony pierścień</b> – ląduj tu na „raz”.',
    'intro.guitar.chords': 'Diagram chwytu: cyfra to palec (1 wskazujący … 4 mały), × – nie graj struny, o – pusta struna.',
    'intro.guitar.both': 'Akordy sekcji na taśmie, pod nimi gryf z dźwiękami do improwizacji. Złota ramka – akord, który gra teraz.',
  };
  function introHTML() {
    const k = introKey();
    const id = k.replaceAll('.', '_');
    if (!INTRO[k] || st().help?.[id]) return '';
    return `<div class="pk-intro"><span>${INTRO[k]}</span><button data-intro="${id}">Rozumiem ✕</button></div>`;
  }
  /** Warstwy pianina: akord / improwizacja / bas, „lewa prosto” i poziom 1–4. */
  function pianoLayersHTML() {
    if (instrument() !== 'piano' || chordMode()) return '';
    const p = st().piano, split = (p.hands || 'lh') !== 'lh';
    const b = (k, on, t) => `<button data-pk="${k}" class="${on ? 'on' : ''}">${on ? '✓ ' : ''}${t}</button>`;
    return `<div class="pk-layers">${b('voicing', p.voicing !== false, 'Akord')}${b('improvDots', p.improvDots !== false, 'Improwizacja')}`
      + (split ? b('bassLine', p.bassLine !== false && !p.simpleLeft, 'Bas') : b('simpleLeft', !!p.simpleLeft, 'Lewa: sam bas'))
      // poziomy 3–4 zmieniają tylko linię basu (obie ręce) – przy samej lewej ręce są dwa poziomy
      + `<button class="lvl" data-pk="level" title="Poziom trudności – dotknij, by zmienić">Poziom ${split ? p.level || 2 : Math.min(2, p.level || 2)}/${split ? 4 : 2}</button></div>`
      + (split && !pianoRows() && ui.bassPlan ? `<div class="pk-layers">${bassLineHTML()}</div>` : '');
  }
  function bindNowExtras(el) {
    el.querySelectorAll('[data-intro]').forEach((b) => { b.onclick = () => { store.setSetting('help.' + b.dataset.intro, true); drawNow(); fitHeight(); }; });
    el.querySelectorAll('[data-pk]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.pk, p = st().piano;
        if (k === 'level') { const max = (p.hands || 'lh') !== 'lh' ? 4 : 2; store.setSetting('piano.level', (Math.min(max, p.level || 2) % max) + 1); }
        else if (k === 'bassLine') { store.setSetting('piano.bassLine', !(p.bassLine !== false && !p.simpleLeft)); if (p.simpleLeft) store.setSetting('piano.simpleLeft', false); }
        else store.setSetting('piano.' + k, k === 'simpleLeft' ? !p.simpleLeft : p[k] === false);
        ui.voicing = null; drawViz(); drawNow(); fitHeight();
      };
    });
  }

  function cycleHarmony() {
    store.setSetting('improv.shapes', nextHarmonyMode(st().improv.shapes || 'off'));
    drawViz(); drawNow();
  }

  /** Ściąga bieżącej sekcji: jej akordy dużym drukiem (grany – podświetlony) i co dalej. */
  function nextSectionIdx() {
    const q = ui.follower?.queued;
    if (q !== null && q !== undefined) return q;
    if (ui.following && ui.next && ui.next.s !== ui.s) return ui.next.s;
    if (ui.following && st().stage.follow === 'loop') return ui.s;
    return ui.s + 1 < song.sections.length ? ui.s + 1 : null;
  }
  /** Co się zmieni w następnej sekcji: ×N, pozycja, tonacja (nowe dźwięki), wskazówka (dynamika). */
  function nextMeta(n) {
    if (n === ui.s) return '';
    const nx = song.sections[n];
    const parts = [];
    if (nx.repeat > 1) parts.push(`×${nx.repeat}`);
    const k0 = soundOf(ui.s, 0).soundKey, k1 = soundOf(n, 0).soundKey;
    if (k0 !== k1) {
      const sc = (k) => scaleNotes(k.replace(/m$/, ''), /m$/.test(k) ? 'naturalMinor' : 'major');
      const old = new Set(sc(k0).map(noteToPc));
      const fresh = sc(k1).filter((x) => !old.has(noteToPc(x)));
      let d = interval(k0, k1); if (d > 6) d -= 12;
      parts.push(`<span class="mod">→ ${esc(formatKey(k1, st().chord))} (${d > 0 ? '+' : ''}${d})${fresh.length ? ` nowe: ${fresh.map((x) => esc(showNote(x, n))).join(', ')}` : ''}</span>`);
    }
    if (st().improv.positions && instrument() === 'guitar') {
      const w = plan[n].window, c = plan[ui.s].window;
      if (w[0] !== c[0] || w[1] !== c[1]) parts.push(esc(posText(w)));
    }
    if (st().display.showCues && nx.cue) parts.push(esc(nx.cue));
    return parts.length ? ` <span class="sh-meta">${parts.join(' · ')}</span>` : '';
  }
  function barsHTML(sIdx, cls) {
    const sec = song.sections[sIdx];
    return sectionBars(raw.sections[sIdx]).map((bar) => `<span class="sbar">${bar.map((c) => `<span class="${cls}" data-s="${sIdx}" data-c="${c}">${esc(sec.displayChords[c])}</span>`).join('')}</span>`).join('');
  }
  function drawSheet() {
    const el = document.getElementById('st-sheet'); if (!el) return;
    const sec = song.sections[ui.s];
    const n = nextSectionIdx();
    const f = ui.follower;
    const queued = f?.queued ?? null;
    const reps = ui.following && f ? f.reps() : sec.repeat || 1;
    const ending = !!f?.endAfter;
    const tag = `${ui.s}|${n}|${queued ?? ''}|${f?.queuedAt ?? ''}|${reps}|${instrument()}|${ui.following}|${st().stage.follow}|${ending}`;
    if (el.dataset.tag !== tag) {
      el.dataset.tag = tag;
      const nx = n !== null ? song.sections[n] : null;
      const loop = ui.following && st().stage.follow === 'loop';
      el.innerHTML = `<div class="sh-cur"><div class="sh-name"><b class="tn">${ui.s + 1}</b>${esc(sec.name)}
        <span class="sh-cnt" id="sh-cnt"></span>${loop ? '<span class="sh-loop">PĘTLA</span>' : ''}${st().display.showCues && sec.cue ? ` <span class="scue">${esc(sec.cue)}</span>` : ''}
        <span class="sh-beats beats" id="sh-beats"></span></div>
        <div class="sh-bars">${barsHTML(ui.s, 'sc sh-c')}</div></div>
        ${ending ? `<div class="sh-next end q"><span class="sh-lbl" id="sh-when">koniec</span> <b>po tej sekcji</b> <button class="btn small sh-x" data-cancel>${UI.close} Anuluj</button></div>`
        : nx ? `<div class="sh-next${queued !== null ? ' q' : ''}"><span class="sh-lbl" id="sh-when">${queued !== null ? 'zaraz' : loop && n === ui.s ? 'w kółko' : 'dalej'}</span> <b><span class="tn">${n + 1}</span> ${esc(nx.name)}</b>${nextMeta(n)}${queued !== null ? ` <button class="btn small sh-x" data-cancel>${UI.close} Anuluj</button>` : ''} <span class="sh-nbars">${barsHTML(n, 'sc')}</span></div>`
        : ui.following ? '<div class="sh-next end"><span class="sh-lbl" id="sh-when">koniec</span> <b>ostatnia sekcja</b></div>' : ''}`;
      drawBeats();
    }
    el.querySelectorAll('.sh-c').forEach((x) => x.classList.toggle('on', ui.chordOn && Number(x.dataset.c) === ui.c));
    drawCounters();
    fadeNextBars();
  }
  /** Szeroki ekran: wszystkie zakładki sekcji widoczne – równa siatka (jeden albo kilka równych rzędów) zamiast paska z ukrytym końcem. */
  function updTabMore() {
    const nav = document.getElementById('st-tabs'), b = document.getElementById('st-tabmore'); if (!nav || !b) return;
    const over = nav.scrollWidth > nav.clientWidth + 2;
    const end = nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2;
    b.hidden = !over;
    // wygaszenie zaczyna się od pierwszej sekcji, która nie mieści się w całości – żadna nie wygląda na uciętą w pół
    const nr = nav.getBoundingClientRect(), cut = over && !end ? [...nav.children].find((c) => c.getBoundingClientRect().right > nr.right - 1) : null;
    if (cut) nav.style.setProperty('--tab-fx', `${Math.max(0, Math.round(cut.getBoundingClientRect().left - nr.left))}px`); else nav.style.removeProperty('--tab-fx');
    const t = end ? '‹' : '›';
    if (b.textContent !== t) { b.textContent = t; b.title = end ? 'Wróć do pierwszych sekcji' : 'Dalsze sekcje'; }
  }
  function fitTabs() {
    requestAnimationFrame(updTabMore);
    const nav = document.getElementById('st-tabs'); if (!nav) return;
    const key = `${innerWidth}|${nav.parentElement.clientWidth}|${nav.children.length}`;
    if (nav.dataset.fit === key) return;
    nav.dataset.fit = key;
    nav.classList.remove('grid', 'fill'); nav.style.removeProperty('--tab-cols');
    if (innerWidth < 1400 || !nav.children.length) return;
    const ws = [...nav.children].map((b) => b.offsetWidth), n = ws.length, avail = nav.clientWidth, maxW = Math.max(...ws);
    const sum = ws.reduce((a, b) => a + b, 0);
    if (sum <= avail) { nav.classList.add('fill'); return; } // jeden rząd: zakładki rozciągnięte na całą szerokość
    const rows = Math.ceil(sum / avail);
    let cols = Math.ceil(n / rows);
    while (cols > 1 && avail / cols < maxW) cols--;
    cols = Math.ceil(n / Math.ceil(n / cols)); // rzędy możliwie równe (8 + 8, nie 11 + 5)
    nav.style.setProperty('--tab-cols', cols);
    nav.classList.add('grid');
  }
  /** „dalej”: wygaszona prawa krawędź tylko wtedy, gdy takty się nie mieszczą (inaczej ostatni akord wyglądałby na ucięty). */
  function fadeNextBars() {
    document.querySelectorAll('.stage .sh-nbars').forEach((b) => b.classList.toggle('more-r', b.scrollWidth > b.clientWidth + 2));
  }

  /** Gryf/klawiatura dopasowane też do wysokości: góra, gryf, „teraz” i ściąga mieszczą się na jednym ekranie. */
  function fitHeight() {
    const stage = document.querySelector('.stage'); if (!stage) return;
    fadeNextBars(); fitTabs();
    stage.style.setProperty('--top-h', `${stage.querySelector('.st-top')?.offsetHeight || 0}px`);
    if (chordMode() || bothMode() || lyricsMode()) {
      stage.style.removeProperty('--viz-max');
      // Razem: gryf/klawiatura dostają resztę wysokości – pod nimi legenda i przyciski, a w trakcie gry początek ściągi
      const bd = bothMode() && document.querySelector('.rz-board > svg, .rz-board > .pk-hands');
      if (bd) {
        const hh = (id) => Math.round(document.getElementById(id)?.getBoundingClientRect().height || 0); // z zoomem na dużych ekranach
        const off = bd.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop;
        // tablet w pionie ze zwiniętą formą: na pierwszym ekranie cała ściąga, podpowiedź i przycisk formy – klawiatura/gryf bierze resztę
        const shut = innerWidth >= 700 && innerHeight > innerWidth; // rozwinięta forma po prostu dochodzi pod spodem (przewijanie)
        const sheetH = shut ? hh('st-sheet') + hh('st-coach') + hh('st-hints') + (stage.querySelector(':scope > .st-form-h')?.offsetHeight || 0) + 34
          : Math.min(Math.round(140 * (innerWidth >= 2200 ? 1.35 : innerWidth >= 1800 ? 1.15 : 1)), hh('st-sheet'));
        const tail = hh('rz-leg') + hh('rz-next') + hh('rz-zoom') + sheetH + 30; // także przed startem: pasek taktów i „dalej” na pierwszym ekranie
        let avail = Math.max(170, Math.round(stage.clientHeight - off - tail));
        // telefon poziomo: gryf na całą szerokość (przyciski u góry odjeżdżają przy przewijaniu, w trakcie gry scena sama przewija się do gryfu)
        const flat = innerHeight < 500 && innerWidth > innerHeight;
        if (flat) {
          avail = Math.max(avail, innerHeight - (document.querySelector('.rz-strip')?.offsetHeight || 0) - 22 - (ui.following ? 58 : 0)); // w trakcie gry dolny pas na takt i Stop
          if (!ui.flatInit) { ui.flatInit = true; const sp = document.querySelector('.rz-strip'); if (sp) requestAnimationFrame(() => stage.scrollTo({ top: sp.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop - 6 })); }
        }
        stage.style.setProperty('--board-max', `${avail}px`);
        // klawiatura rysuje się pod dostępną wysokość (wyższe klawisze na wysokim ekranie) – przerysuj, gdy zmiana jest wyraźna
        if (instrument() === 'piano' && Math.abs((ui.vizAvail || 0) - avail) > 24) { ui.vizAvail = avail; drawBoard(document.getElementById('rz-board')); }
        // zostaje pusto pod gryfem/klawiaturą (rysunek ograniczony szerokością) – większe diagramy akordów w taśmie
        const strip = document.querySelector('.rz-strip:not(.names)');
        // telefon w pionie: gryf ograniczony szerokością zostawia pustkę – mniej progów, wyższy gryf
        // tablet w pionie: tak samo (także z taśmą diagramów) – bez pustego dołu pod zwiniętą formą
        if (instrument() === 'guitar' && innerHeight > innerWidth && (innerWidth < 700 || shut)) {
          const svg = document.querySelector('#rz-board > svg'), vb = svg?.viewBox?.baseVal;
          if (svg && vb?.width && (!strip || shut)) {
            const scale = svg.clientWidth / vb.width, n = (TUNINGS[st().guitar.tuning]?.notes || TUNINGS.standard.notes).length - 1;
            const cur = ui.rzGap || 34, gap = Math.max(34, Math.min(shut ? 72 : 56, cur + (avail - svg.clientHeight - 6) / scale / n));
            if (Math.abs(gap - cur) > 1.5) { ui.rzGap = gap; drawBoard(document.getElementById('rz-board')); requestAnimationFrame(fitHeight); return; }
          }
        }
        if (strip && instrument() === 'guitar') {
          const natural = document.getElementById('rz-board')?.offsetHeight || avail;
          const mini = strip.querySelector('.rz-ch svg'), mvb = mini?.viewBox?.baseVal;
          const cap = mvb?.width ? Math.max(0, mini.clientWidth * mvb.height / mvb.width - (mini.clientHeight - (ui.rzExtra || 0))) : 0;
          const left = Math.round(avail - Math.min(avail, natural));
          const next = Math.max(0, Math.min(cap, 140, (ui.rzExtra || 0) + left - 8));
          if (Math.abs(next - (ui.rzExtra || 0)) > 10) { ui.rzExtra = next; stage.style.setProperty('--rz-extra', `${next}px`); requestAnimationFrame(fitHeight); }
          else stage.style.setProperty('--rz-extra', `${ui.rzExtra || 0}px`);
        }
      } else stage.style.removeProperty('--board-max');
      requestAnimationFrame(tidyBottom);
      return;
    }
    const h = (id) => document.getElementById(id)?.offsetHeight || 0;
    const top = stage.querySelector('.st-top')?.offsetHeight || 0;
    const lesson = stage.querySelector('.st-lesson')?.offsetHeight || 0;
    const side = stage.classList.contains('side');
    const avail = Math.max(150, Math.round(stage.clientHeight - top - lesson - h('st-bar') - (side ? 0 : h('st-now') + h('st-sheet') + h('st-part')) - 44));
    stage.style.setProperty('--viz-max', `${avail}px`);
    ui.vizAvail = avail;
    // wysokość rysunku wprost (z proporcji viewBox) – w układzie obok siebie siatka nie zna jego wysokości
    const svg = document.querySelector('#st-viz > svg'), box = document.getElementById('st-viz');
    const vb = svg?.viewBox?.baseVal;
    if (svg && vb?.width) svg.style.height = `${Math.min(avail, Math.round(box.clientWidth * vb.height / vb.width))}px`;
  }

  /**
   * Dół pierwszego ekranu: nic nie jest przecięte krawędzią w połowie – ramka ściągi / wskazówki albo nagłówek
   * „Cała forma utworu” bez kart pod nim schodzą niżej (poza pierwszy ekran), zamiast wystawać skrawkiem.
   */
  function tidyBottom() {
    const stage = document.querySelector('.stage'); if (!stage || !bothMode()) return;
    const blocks = [...stage.querySelectorAll(':scope > .st-sheet, :scope > .st-coach, :scope > .st-hints, :scope > .st-form-h')];
    blocks.forEach((b) => { b.style.marginTop = ''; });
    if (stage.scrollHeight <= stage.clientHeight + 2) return;
    const sTop = stage.getBoundingClientRect().top - stage.scrollTop, edge = stage.clientHeight;
    const pos = (e) => { const r = e.getBoundingClientRect(); return [r.top - sTop, r.bottom - sTop, r.height]; };
    let prev = pos(document.getElementById('st-viz') || stage)[1];
    for (const b of blocks) {
      const [t, bt, h] = pos(b); if (!h) continue;
      if (t >= edge) break;
      const above = prev; prev = bt;
      // nagłówek formy liczy się razem z pierwszym rzędem kart
      const card = b.classList.contains('st-form-h') && document.querySelector('#st-sections > *');
      const end = card ? Math.min(pos(card)[0] + 48, pos(card)[1]) : bt;
      if (end <= edge + 1) continue;
      const push = edge - t + 8;
      // tylko gdy pod spodem nie zostanie wielka pusta przestrzeń
      if (push > 0 && edge - above < 64) b.style.marginTop = `${push + (parseFloat(getComputedStyle(b).marginTop) || 0)}px`;
      break;
    }
  }

  /** Ostatni przebieg bieżącej sekcji (po nim zmiana sekcji albo koniec). */
  function lastPass() {
    const f = ui.follower; if (!f || !ui.step) return false;
    return f.mode === 'loop' ? f.queued !== null || f.endAfter : f.rep >= f.reps() - 1 || f.queued !== null || f.endAfter;
  }
  /** Przerywana ramka następnej pozycji – w ostatnich 2 taktach przed zmianą sekcji, gdy pozycja się zmienia. */
  function nextWin() {
    if (!ui.following || !st().improv.positions || !lastPass() || ui.follower.barsLeft() > 1) return null;
    const n = nextSectionIdx();
    if (n === null || n === ui.s) return null;
    const w = plan[n].window, c = plan[ui.s].window;
    if (w[0] === c[0] && w[1] === c[1]) return null;
    return { nextWindow: w, nextWindowLabel: `→ ${song.sections[n].name}` };
  }

  /** Który raz gra sekcja (2/4), który takt (3/8) i kiedy nastąpi skok – zmienia się co takt, bez przerysowania ściągi. */
  function drawCounters() {
    const f = ui.follower;
    const cnt = document.getElementById('sh-cnt');
    const reps = f ? f.reps() : song.sections[ui.s].repeat || 1;
    if (cnt) cnt.innerHTML = ui.following && ui.step
      ? `${reps > 1 || st().stage.follow === 'loop' ? `<b>${ui.step.rep + 1}${st().stage.follow === 'loop' ? '' : `/${reps}`}</b>× · ` : ''}takt ${ui.step.bar + 1}/${ui.step.bars}`
      : reps > 1 ? `<b>×${reps}</b>` : '';
    const when = document.getElementById('sh-when');
    const takty = (n) => `${n} ${n === 1 ? 'takt' : n < 5 ? 'takty' : 'taktów'}`;
    if (when && f && ui.step) {
      const left = f.barsLeft();
      const last = lastPass();
      const end = f.barsToEnd();
      if (f.queued !== null && f.queuedAt === 'bar') when.textContent = 'zaraz – od następnego taktu';
      else if ((f.endAfter || nextSectionIdx() === null) && end !== null) when.textContent = end <= 1 ? 'koniec – ostatni takt' : `koniec za ${takty(end)}`;
      else if (last && left + 1 <= 2) when.textContent = left <= 0 ? 'ostatni takt →' : 'za 2 takty';
      else if (f.queued !== null) when.textContent = left <= 0 ? 'zaraz – od następnego taktu' : `zaraz – za ${takty(left)}`;
      else when.textContent = f.mode === 'loop' && nextSectionIdx() === ui.s ? 'w kółko' : 'dalej';
      document.querySelector('.sh-next')?.classList.toggle('soon', last && left <= 1);
    }
    const nw = !!nextWin();
    if (nw !== !!ui.nwOn && !chordMode() && !bothMode() && !lyricsMode()) { ui.nwOn = nw; drawViz(); }
    const tabR = document.querySelector('#st-tabs .on .tr');
    if (tabR) tabR.textContent = ui.following && ui.step && reps > 1 ? `${ui.step.rep + 1}/${reps}` : song.sections[ui.s].repeat > 1 ? `×${song.sections[ui.s].repeat}` : '';
    // telefon poziomo w trakcie gry: góra odjeżdża – w rogu zostaje sekcja, takt i to, co dalej
    const stg = document.querySelector('.stage');
    if (stg) {
      let fl = document.getElementById('st-flat');
      if (!fl) { fl = document.createElement('div'); fl.id = 'st-flat'; fl.className = 'st-flat'; fl.setAttribute('aria-hidden', 'true'); stg.appendChild(fl); }
      const nx = nextSectionIdx();
      fl.innerHTML = ui.following && ui.step ? `<b>${esc(song.sections[ui.s].name)}</b> <span>${ui.step.bar + 1}/${ui.step.bars}</span>${nx !== null && nx !== ui.s ? ` <i>→ ${esc(song.sections[nx].name)}</i>` : ''}` : '';
    }
  }

  /** Pasek zakładek przewija się sam tylko przy zmianie sekcji – i nie wtedy, gdy przed chwilą przewijałeś go ręcznie. */
  function scrollTabs(force = false) {
    const tab = document.querySelector('#st-tabs .queued') || document.querySelector('#st-tabs .on');
    if (!tab) return;
    const key = `${ui.s}|${ui.follower?.queued ?? ''}`;
    if (!force && (ui.tabKey === key || performance.now() - (ui.tabTouched || 0) < 5000)) return;
    ui.tabKey = key;
    const nav = tab.parentElement; const l = tab.offsetLeft - nav.offsetLeft;
    if (l < nav.scrollLeft || l + tab.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: l - 40, behavior: 'smooth' });
  }

  function markSections() {
    const kEl = document.querySelector('#st-key .k');
    if (kEl) {
      const k = soundOf(ui.s, 0).soundKey;
      kEl.textContent = formatKey(k, st().chord);
      document.getElementById('st-key')?.classList.toggle('mod', k !== song.soundingKey);
    }
    const qd = ui.follower?.queued ?? null;
    document.querySelectorAll('#st-tabs [data-sec]').forEach((b) => {
      const i = Number(b.dataset.sec);
      b.classList.toggle('on', i === G.of[ui.s]);
      b.classList.toggle('queued', qd !== null && G.of[qd] === i);
      const r = b.querySelector('.tr'); const reps = groupLabel(song, G, i).reps;
      if (r && i !== G.of[ui.s]) r.textContent = reps > 1 ? `×${reps}` : '';
    });
    scrollTabs();
    drawSheet();
    fitHeight();
    document.querySelectorAll('.scard').forEach((c) => {
      const s = Number(c.dataset.sec);
      c.classList.toggle('cur', s === G.of[ui.s]);
      c.classList.toggle('queued', ui.follower?.queued != null && G.of[ui.follower.queued] === s);
    });
    document.querySelectorAll('.st-sections .sc.on').forEach((x) => x.classList.remove('on'));
    if (ui.chordOn) document.querySelector(`.st-sections .sc[data-s="${G.of[ui.s]}"][data-c="${ui.c}"]`)?.classList.add('on');
  }

  function scrollToCurrent() {
    if (overviewMode()) document.querySelector(`.scard[data-sec="${G.of[ui.s]}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function drawBeats() {
    const n = ui.follower ? ui.follower.beats : 4;
    const html = Array.from({ length: n }, (_, i) => `<i class="${i === ui.beat ? 'on' : ''} ${i === 0 ? 'one' : ''}"></i>`).join('');
    for (const id of ['beats', 'sh-beats']) { const el = document.getElementById(id); if (el) el.innerHTML = ui.following || id === 'beats' ? html : ''; }
    document.querySelector('.stage')?.classList.toggle('on-one', ui.following && ui.beat === 0);
  }

  /* ───── prowadzenie ───── */

  function startFollow() {
    if (!bpm()) { openMenu(); return; }
    const f = new Follower(raw, { mode: st().stage.follow, start: ui.s });
    ui.follower = f; ui.following = true; ui.chordOn = true; ui.step = null;
    setFollowingClass();
    let fresh = true; // pierwszy krok zawsze odświeża widok (nawet gdy akord ten sam co zaznaczony)
    const pr = st().practice;
    const levels = sectionLevels(plan.map((p) => p.role));
    const chordAt = (s, c) => {
      try {
        const { sounding, soundKey } = soundOf(s, c);
        const t = chordTones(sounding, keyPrefersFlats(soundKey));
        return t.tones.length ? { tones: t.tones, bass: t.bass || t.root } : null;
      } catch { return null; } // np. „N.C.” – w tym miejscu podkład milknie
    };
    if (ui.backing) warmChords(song.sections.flatMap((sec, s) => sec.chords.map((_, c) => chordAt(s, c))).filter(Boolean), instrument());
    let lastS = null;
    // pozycja (w uderzeniach) kroku w jego sekcji – liczona przy planowaniu, dla partii gitar
    let sched = null, secPos = 0, lastBeats = 0;
    const partsOn = (hasParts() || hasPk()) && st().stage.partAudio !== false;
    if (partsOn) ui.partNow = -1;
    player.start({
      bpm: bpm(), timeSignature: raw.timeSignature,
      options: { metronome: st().stage.clickWhileFollowing, countIn: st().stage.countIn !== false, volume: pr.volume, instrument: instrument(), backing: ui.backing ? {} : null },
      onCount: (n) => countFlash(n),
      nextStep: () => {
        const stp = f.next();
        if (stp) { secPos = stp.barStart ? stp.bar * f.beats : secPos + lastBeats; lastBeats = stp.beats; sched = stp; }
        return stp;
      },
      getMelody: (from, to) => {
        if (!sched || !(partsOn || document.getElementById('st-part'))) return [];
        return ['g2', 'g3', 'pk'].flatMap((g) => {
          const evs = partEvents(groupPart(id, G, sched.s, g), g, secPos, secPos + (to - from), from, { compound: !!ps()?.ctxOf(sched.s)?.compound });
          // partia bez dźwięku (wyłączona), a pasek i tak ma podświetlać: zdarzenie bez dźwięków
          return partsOn ? evs : evs.map((e) => ({ ...e, midis: [] }));
        });
      },
      onMelody: (ev) => markPartNow(ev.g, ev.idx),
      getChord: (step) => {
        if (!ui.backing) return null;
        const nx = f.peek();
        const sectionStart = step.s !== lastS;
        lastS = step.s;
        const ch = chordAt(step.s, step.c);
        if (!ch) return null;
        return { ...ch, level: levels[step.s], sectionStart, fill: !!nx && nx.s !== step.s, nextLevel: nx ? levels[nx.s] : 0 };
      },
      onStep: (step) => {
        ui.next = f.peek();
        const secChanged = step.s !== ui.s;
        const changed = fresh || secChanged || step.c !== ui.c;
        fresh = false;
        ui.secPos = step.barStart ? step.bar * f.beats : (secChanged ? 0 : (ui.secPos ?? 0) + (ui.lastStepBeats ?? 0));
        ui.lastStepBeats = step.beats;
        ui.s = step.s; ui.c = step.c; ui.step = step; ui.stepBeat = -1;
        if (secChanged) ui.partNow = -1;
        if (changed) { drawViz(); drawNow(); markSections(); if (secChanged) scrollToCurrent(); }
        else if (step.barStart) drawCounters();
        if (role() === 'swell') markRole();
      },
      onBeat: (b) => {
        ui.beat = b; drawBeats();
        ui.stepBeat = (ui.stepBeat ?? -1) + 1;
        if (role() === 'swell') { drawRole(); if (ui.stepBeat === 0) markRole(); }
        // ostatnie uderzenie akordu: przerywane kółka na dźwiękach następnego (białe – wspólne, zostają pod palcami)
        markNextTones(ui.step && ui.stepBeat === ui.step.beats - 1 && ui.step.beats > 1);
      },
      onEnd: () => { stopFollow(); flash('Koniec utworu', 2200); },
    });
    updateGo();
  }
  function stopFollow() {
    countFlash(0);
    player.stop(); ui.following = false; ui.follower = null; ui.beat = -1; ui.next = null; ui.step = null;
    document.querySelectorAll('#st-viz .pkp-r, #st-viz .pkp-l').forEach((x) => x.classList.remove('pkp-r', 'pkp-l')); pkOn.r = pkOn.l = null;
    setFollowingClass();
    updateGo(); drawBeats(); drawNow(); markSections();
  }
  function goLabel() { return ui.following ? `${UI.stop}<span class="lbl"> Stop</span>` : bpm() ? `${UI.play}<span class="lbl"> Prowadź</span>` : '<span class="lbl-t">Ustaw tempo</span>'; }
  function modeLabel() { return st().stage.follow === 'loop' ? `${UI.loop}<span class="lbl"> Pętla</span>` : `${UI.form}<span class="lbl"> Forma</span>`; }
  function updateGo() {
    const b = document.getElementById('st-go'); if (b) { b.innerHTML = goLabel(); b.setAttribute('aria-label', ui.following ? 'Stop' : 'Prowadź'); }
  }
  /** „Jeszcze raz” – bieżąca sekcja zagra się o raz więcej. */
  function more() {
    if (!ui.following) return;
    const had = ui.follower.queued !== null || ui.follower.endAfter;
    ui.follower.more();
    ui.next = ui.follower.peek();
    flash(`Jeszcze raz: ${secLabel(ui.s)}${had ? ' (skok odwołany)' : ''}`);
    ui.tabKey = null;
    drawNow(); markSections();
  }
  /** Odwołanie zapisanego skoku albo zakończenia („ostatnie polecenie wygrywa”). */
  function cancelJump() {
    if (!ui.following || !ui.follower.cancel()) return false;
    ui.next = ui.follower.peek();
    flash('Skok odwołany – gramy dalej po kolei');
    ui.tabKey = null;
    drawNow(); markSections();
    return true;
  }
  /** Zakończ po dograniu bieżącej sekcji – ostatni akord wybrzmi. */
  function finishAfter() {
    if (!ui.following) return;
    ui.follower.finish();
    ui.next = ui.follower.peek();
    flash(`Koniec po: ${secLabel(ui.s)}`);
    drawNow(); markSections();
  }
  /** Skok do ostatniej sekcji (Outro / Zakończenie) po dograniu bieżącej. */
  function toOutro() {
    const last = song.sections.length - 1;
    if (ui.s === last) { finishAfter(); return; }
    goSection(last, 'end');
  }
  /** „Teraz” – zapisany skok wykona się od następnego taktu (bez zapisanego: następna sekcja od następnego taktu). */
  function jumpNow() {
    if (!ui.following) return;
    const f = ui.follower;
    const target = f.queued ?? (ui.s + 1 < song.sections.length ? ui.s + 1 : null);
    if (target === null) return;
    goSection(target, 'bar');
  }
  /** Najbliższa sekcja danego rodzaju (Refren, Zwrotka, Bridge…) w formie po bieżącej. */
  const kindOf = (name) => String(name || '').toLowerCase().replace(/[^a-ząćęłńóśźż]+/g, ' ').trim().split(' ')[0]
    .replace(/^refrain$|^chorus$/, 'refren').replace(/^verse$/, 'zwrotka').replace(/^most$|^bridżu?$/, 'bridge');
  function nextOfKind(kind) {
    const from = ui.follower?.queued ?? ui.s;
    for (let k = 1; k <= song.sections.length; k++) {
      const i = (from + k) % song.sections.length;
      if (kindOf(song.sections[i].name) === kind) return i;
    }
    return null;
  }

  function resync() { if (ui.following) { const s = ui.s; stopFollow(); ui.s = s; startFollow(); } }

  function setFollowingClass() {
    const el = document.querySelector('.stage'); if (!el) return;
    el.classList.toggle('following', ui.following);
    el.classList.toggle('loop-on', ui.following && st().stage.follow === 'loop');
    const flat = innerHeight < 500 && innerWidth > innerHeight, sp = flat && el.querySelector('.rz-strip');
    // telefon poziomo: góra nie jest przyklejona – w trakcie gry przewiń tak, by na ekranie były sekcje, akordy i cały gryf
    if (ui.following && sp) el.scrollTo({ top: sp.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 6, behavior: 'smooth' });
    else if (ui.following && !overviewMode()) el.scrollTo({ top: 0, behavior: 'smooth' }); // instrument zawsze na wierzchu
    fitHeight();
    if (!chordMode()) requestAnimationFrame(() => fitHeight());
  }
  /** Krótki, duży komunikat na środku – potwierdzenie z pedału/dotknięcia, że skok jest zapisany. */
  function flash(msg, ms = 1400) {
    const el = document.getElementById('st-flash'); if (!el) return;
    el.classList.remove('count');
    el.textContent = msg; el.hidden = false; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
    clearTimeout(ui.flashT); ui.flashT = setTimeout(() => { el.hidden = true; }, ms);
  }
  /** Widoczne odliczanie przed startem: 4… 3… 2… 1 (0 – schowaj). */
  function countFlash(n) {
    const el = document.getElementById('st-count'); if (!el) return;
    if (!n) { el.hidden = true; return; }
    el.textContent = n; el.hidden = false; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
  }
  /** Klawisz z numerem = numer zakładki (grupy powtórek) → najbliższe wystąpienie. */
  const tabGo = (n) => { const c = G.canon[n - 1]; if (c !== undefined) goSection(G.of[ui.s] === c ? ui.s : pickMember(c)); };
  const secLabel = (i) => `${G.canon.indexOf(G.of[i]) + 1} ${groupLabel(song, G, G.of[i]).name}`;
  /** Skok do sekcji. W trakcie prowadzenia: domyślnie po dograniu bieżącej sekcji; ponowne wskazanie tej samej – od następnego taktu. */
  function goSection(s, at = null) {
    if (s < 0 || s >= song.sections.length) return;
    if (ui.following) {
      const f = ui.follower;
      const when = at || (f.queued === s ? 'bar' : st().stage.jumpAt || 'end');
      if (s === ui.s && when === 'end' && f.queued === null) { more(); return; }
      f.queue(s, when);
      ui.next = f.peek();
      flash(`${when === 'bar' ? 'Od następnego taktu' : 'Po tej sekcji'}: ${secLabel(s)}`);
      ui.tabKey = null;
      drawNow(); markSections(); return;
    }
    ui.s = s; ui.c = 0; ui.chordOn = false;
    drawViz(); drawNow(); markSections(); scrollToCurrent();
  }

  /* ───── menu szybkich ustawień ───── */

  const taps = [];
  /** Plan improwizacji całego utworu – każda sekcja w jednym wierszu. */
  function planHTML() {
    const s = st();
    const secs = soundingSections();
    return `<details class="m-plan"><summary>Plan improwizacji dla tego utworu</summary>
      <div class="plan-rows">${plan.map((p, i) => {
        const sec = song.sections[i];
        const v = viewFor(i);
        const alts = p.alterations.map((a) => `na ${esc(sec.displayChords[secs[i].chords.indexOf(a.chord)])}: <b>${esc(showNote(a.use, i))}</b>${a.instead ? ` zamiast ${esc(showNote(a.instead, i))}` : ''}`);
        return `<div class="plan-row"><strong>${esc(sec.name)}</strong>
          <span>${esc(p.tip || '—')}</span>
          <span>${esc(VIEW_SHORT[v] || v)} · ${esc(posText(p.window))}</span>
          <span>${p.common.length ? `wspólny: <b>${p.common.map((n) => esc(showNote(n, i))).join(', ')}</b>` : ''}${alts.length ? ` · ${alts.join(' · ')}` : ''}</span></div>`;
      }).join('')}</div></details>`;
  }
  /** Menu ☰ → Układ ekranu: zmiany widać od razu pod menu. */
  function layoutMenuHTML() {
    const l = L();
    const pct = Math.round((l.scale || 1) * 100);
    const seg = (key, opts) => `<div class="seg" data-lay="${key}">${opts.map(([v, t]) => `<button data-v="${v}" class="${String(l[key]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    const tg = (key, label) => `<label class="check"><input type="checkbox" data-lay-chk="${key}" ${l[key] ? 'checked' : ''}> ${label}</label>`;
    const fretsTxt = l.frets ? `${l.frets} progów` : 'auto';
    return `<details class="m-layout" ${ui.layOpen ? 'open' : ''}><summary>Układ ekranu (rozmiar, progi, ściąga)</summary>
      <div class="lay-grid">
        <div class="lay-row"><span>Rozmiar widoku</span><div class="stepper"><button data-lay-step="scale:-1" aria-label="Mniejszy">A−</button><span class="lay-val">${pct}%</span><button data-lay-step="scale:1" aria-label="Większy">A+</button></div></div>
        ${instrument() === 'guitar'
          ? `<div class="lay-row"><span>Progi naraz</span><div class="stepper"><button data-lay-step="frets:-1">−</button><span class="lay-val">${fretsTxt}</span><button data-lay-step="frets:1">+</button><button class="btn small ghost" data-lay-auto="frets">Auto</button></div></div>`
          : `<div class="lay-row"><span>Oktawy</span>${seg('octaves', [[0, 'Auto'], [2, '2'], [3, '3'], [4, '4']])}</div>`}
        <div class="lay-row"><span>Akordy w ściądze</span>${seg('sheet', [['s', 'Małe'], ['m', 'Średnie'], ['l', 'Duże']])}</div>
        <div class="lay-row"><span>Szeroki ekran</span>${seg('wide', [['auto', 'Auto'], ['stack', 'Pod sobą'], ['side', 'Obok siebie']])}</div>
        <div class="lay-row lay-checks">${tg('legend', 'legenda')} ${tg('next', '„dalej”')} ${tg('form', 'cała forma')} <label class="check"><input type="checkbox" data-coach ${st().improv.coach ? 'checked' : ''}> podpowiedzi</label></div>
      </div>
      <p class="muted small">Ten układ zapamięta tylko to urządzenie. Gotowe układy (telefon, tablet, laptop) – w Ustawieniach.</p></details>`;
  }
  function bindLayoutMenu(el) {
    const box = el.querySelector('.m-layout'); if (!box) return;
    box.addEventListener('toggle', () => { ui.layOpen = box.open; });
    const apply = () => { ui.gridKey = null; ui.layOpen = true; drawShell(); };
    box.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const l = L();
      if (b.dataset.layStep) {
        const [k, d] = b.dataset.layStep.split(':'); const dir = Number(d);
        if (k === 'scale') store.setLayout('scale', Math.round(Math.min(1.4, Math.max(0.6, (l.scale || 1) + dir * 0.1)) * 10) / 10);
        else {
          const f = fretFit(vizWidth(), plan[ui.s]?.window);
          const cur = l.frets || f.frets - (f.from || 1) + 1;
          store.setLayout('frets', Math.min(st().guitar.frets, Math.max(4, cur + dir)));
        }
        apply(); return;
      }
      if (b.dataset.layAuto) { store.setLayout(b.dataset.layAuto, 0); apply(); return; }
      const seg = b.closest('[data-lay]');
      if (seg && b.dataset.v !== undefined) { const v = b.dataset.v; store.setLayout(seg.dataset.lay, /^\d+$/.test(v) ? Number(v) : v); apply(); }
    };
    box.onchange = (e) => {
      const c = e.target;
      if (c.dataset.layChk) { store.setLayout(c.dataset.layChk, c.checked); apply(); }
      else if ('coach' in c.dataset) { store.setSetting('improv.coach', c.checked); apply(); }
    };
  }

  function drawMenu() {
    const el = document.getElementById('st-menu'); if (!el) return;
    const p = prefs(); const s = st(); const inst = instrument();
    const orig = raw.soundingKey || raw.key; const minor = /m$/.test(orig);
    const capoOpts = capoOptions(song.soundingKey, 9);
    const keepY = el.querySelector('.menu-card')?.scrollTop ?? ui.menuY ?? 0;
    el.innerHTML = `
      <div class="menu-card">
        <div class="menu-head"><strong>${esc(raw.title)}</strong><a class="btn small" href="#/parts/${esc(id)}">Partie gitar</a><button class="btn small" id="m-edit">Edytuj utwór</button><button class="btn ghost" id="m-close" aria-label="Zamknij">${UI.close}</button></div>
        ${instrument() === 'guitar' ? `<div class="m-row"><label>Gram jako</label><div class="seg wrap" id="m-role">${Object.entries(ROLE_NAME).map(([v, l]) => `<button data-v="${v}" class="${role() === v ? 'on' : ''}">${v === 'none' ? 'zwykły widok' : `${ROLE_G[v] === 'g3' ? 'G3' : 'G2'}: ${l}`}</button>`).join('')}</div></div>` : ''}
        <h3 class="m-sec">Ten utwór</h3>
        <div class="m-row"><label>Tonacja (brzmi)</label>
          <div class="stepper"><button id="m-down">−</button>
          <select id="m-key">${ALL_KEYS.map((k) => {
            const name = minor ? transposeKey(k + 'm', 0) : k;
            const semis = interval(orig, name);
            return `<option value="${semis > 6 ? semis - 12 : semis}" ${((p.transpose % 12) + 12) % 12 === semis ? 'selected' : ''}>${esc(formatKey(name, s.chord))}${semis === 0 ? ' (oryg.)' : ''}</option>`;
          }).join('')}</select><button id="m-up">+</button></div></div>
        ${inst === 'guitar' && !/^bass/.test(s.guitar.tuning) ? `<div class="m-row"><label>Capo</label><select id="m-capo">${capoOpts.map((o) => `<option value="${o.capo}" ${o.capo === song.capo ? 'selected' : ''}>${o.capo ? 'próg ' + o.capo : 'bez capo'} – chwyty ${esc(formatKey(o.shapeKey, s.chord))}${o.easy ? ' ✓' : ''}</option>`).join('')}</select></div>` : ''}
        ${inst === 'guitar' && song.capo ? `<div class="m-row"><label>Nazwy dźwięków przy capo</label><div class="seg" id="m-capolab"><button data-v="shape" class="${s.guitar.capoLabels !== 'sound' ? 'on' : ''}">jak w chwytach</button><button data-v="sound" class="${s.guitar.capoLabels === 'sound' ? 'on' : ''}">brzmiące</button></div></div>` : ''}
        <div class="m-row m-play"><label>Tempo</label>
          <div class="stepper"><button id="m-bpm-down">−</button><span class="bpm-val">${bpm() ? Math.round(bpm()) : '—'} BPM</span><button id="m-bpm-up">+</button>
          <button class="btn" id="m-tap">Tap</button></div></div>
        <div class="m-row m-play"><label>Prowadzenie</label>
          <div class="seg big" id="m-follow"><button data-v="form" class="${s.stage.follow === 'form' ? 'on' : ''}">Forma utworu</button><button data-v="loop" class="${s.stage.follow === 'loop' ? 'on' : ''}">Pętla sekcji</button></div></div>
        <div class="m-row m-play"><label>Klik metronomu</label><label class="check"><input type="checkbox" id="m-click" ${s.stage.clickWhileFollowing ? 'checked' : ''}> podczas prowadzenia</label></div>
        <div class="m-row m-play"><label>Podkład</label>
          <select id="m-style">${STYLES.map((o) => `<option value="${o.value}" ${o.value === s.sound.style ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
          <select id="m-comp">${COMP_VOICES.map((o) => `<option value="${o.value}" ${o.value === s.sound.comp ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        ${planHTML()}
        ${raw.notes ? `<details class="m-notes"><summary>Notatki</summary><p>${song.notesParts.map((x) => (x.chord ? `<b>${esc(x.chord)}</b>` : esc(x.text))).join('')}</p></details>` : ''}
        <h3 class="m-sec">Co pokazać</h3>
        <div class="m-row"><label>Prosty ekran</label><label class="check"><input type="checkbox" id="m-simple" ${s.stage.simple ? 'checked' : ''}> bez tempa, podkładu i formy – tylko akordy i gryf</label></div>
        <div class="m-row"><label>Instrument</label>
          <div class="seg big" id="m-inst"><button data-v="guitar" class="${inst === 'guitar' ? 'on' : ''}">Gitara</button><button data-v="piano" class="${inst === 'piano' ? 'on' : ''}">Pianino</button></div></div>
        ${inst === 'piano' ? `<div class="m-row"><label>Obie ręce na ekranie</label><div class="seg" id="m-hview">${[['one', 'jedna klawiatura'], ['rows', 'dwie klawiatury'], ['wide', 'szeroka ze strefami']].map(([v, l]) => `<button data-v="${v}" class="${(s.piano.handsView || 'one') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>` : ''}
        ${inst === 'piano' ? `<div class="m-row"><label>Ręce przy improwizacji</label><div class="seg" id="m-hands"><button data-v="lh" class="${(s.piano.hands || 'lh') === 'lh' ? 'on' : ''}">lewa: bas + akord, prawa: skala</button><button data-v="split" class="${s.piano.hands === 'split' ? 'on' : ''}">lewa: bas, prawa: akord</button></div></div>` : ''}
        <div class="m-row"><label>Skala na ${inst === 'guitar' ? 'gryfie' : 'klawiaturze'}</label>
          <select id="m-scale">${SCALE_VIEWS.map((v) => `<option value="${v.value}" ${v.value === s.improv.scaleView ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
          <a class="m-help" href="#/learn/skale">Która skala kiedy?</a>
          <label class="check"><input type="checkbox" id="m-hold" ${s.improv.holdPosition ? 'checked' : ''}> trzymaj jedną pozycję w całym utworze</label></div>
        <div class="m-row"><label>Współbrzmienia</label>
          <select id="m-harm">${HARMONY_MODES.map((m) => `<option value="${m.value}" ${m.value === (s.improv.shapes || 'off') ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
        <h3 class="m-sec">To urządzenie</h3>
        <div class="m-row"><label>Motyw</label><div class="seg big" id="m-theme"><button data-v="dark" class="${s.display.theme !== 'light' ? 'on' : ''}">Ciemny (scena)</button><button data-v="light" class="${s.display.theme === 'light' ? 'on' : ''}">Jasny</button></div></div>
        ${layoutMenuHTML()}
        <div class="m-actions">
          <button class="btn ghost" id="m-reset">Przywróć oryginał utworu</button>
          <button class="btn ghost" id="m-tour">Samouczek</button>
        </div>
        <details class="m-keys-d"><summary>Pedał i klawiatura</summary><p class="m-keys"> <b>→</b> następna sekcja · <b>←</b> poprzednia · przytrzymaj <b>→</b> jeszcze raz ta sekcja · przytrzymaj <b>←</b> skok od następnego taktu · krótko <b>←</b> po zapisanym skoku – odwołaj · <b>X</b> odwołaj · <b>E</b> zakończ po tej sekcji · <b>O</b> do ostatniej sekcji · <b>spacja</b> start/stop · <b>numer</b> sekcja (1 i 2 szybko = 12) · <b>S</b> wszystkie sekcje · <b>P</b> jeszcze raz · <b>N</b> teraz · <b>R</b> „raz” od początku taktu · <b>L</b> forma/pętla · <b>W</b> współbrzmienia · <b>B</b> podkład · <b>A</b> skala/akordy/razem · <b>I</b> gitara/pianino · <b>C</b> wiele akordów wł./wył.</p></details>
      </div>`;
    if (keepY) { const mc = el.querySelector('.menu-card'); if (mc) mc.scrollTop = keepY; }
    ui.menuY = 0;
    const re = () => { rerender(); drawShell(); if (ui.following) { drawBeats(); updateGo(); } };
    el.querySelector('#m-close').onclick = closeMenu;
    el.querySelectorAll('a[href^="#"]').forEach((x) => x.addEventListener('click', () => { ui.menu = false; ui.secs = false; })); // link z menu – nie traktuj jak „wstecz”
    bindLayoutMenu(el);
    el.onclick = (e) => { if (e.target === el) closeMenu(); };
    el.querySelector('#m-simple').onchange = (e) => { if (e.target.checked && ui.following) stopFollow(); store.setSetting('stage.simple', e.target.checked); re(); };
    el.querySelector('#m-inst').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { store.setSongPref(id, 'instrument', b.dataset.v); store.setSetting('instrument', b.dataset.v); re(); } };
    const setTr = (v) => { store.setSongPref(id, 'transpose', (((v + 6) % 12) + 12) % 12 - 6); re(); easyCapo(); };
    el.querySelector('#m-down').onclick = () => setTr(prefs().transpose - 1);
    el.querySelector('#m-up').onclick = () => setTr(prefs().transpose + 1);
    el.querySelector('#m-key').onchange = (e) => { store.setSongPref(id, 'transpose', Number(e.target.value)); re(); easyCapo(); };
    el.querySelector('#m-capolab')?.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { store.setSetting('guitar.capoLabels', b.dataset.v); drawShell(); } });
    el.querySelector('#m-role')?.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { ui.menu = false; setRole(b.dataset.v); } });
    el.querySelector('#m-hview')?.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { store.setSetting('piano.handsView', b.dataset.v); ui.voicing = null; drawShell(); } });
    el.querySelector('#m-hands')?.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { store.setSetting('piano.hands', b.dataset.v); ui.voicing = null; drawShell(); } });
    el.querySelector('#m-capo')?.addEventListener('change', (e) => { store.setSongPref(id, 'capo', Number(e.target.value)); re(); });
    el.querySelector('#m-harm').onchange = (e) => { store.setSetting('improv.shapes', e.target.value); drawViz(); drawNow(); };
    el.querySelector('#m-theme').onclick = (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      store.setSetting('display.theme', b.dataset.v); window.dispatchEvent(new Event('improvizator:theme'));
      el.querySelectorAll('#m-theme button').forEach((x) => x.classList.toggle('on', x === b));
    };
    el.querySelector('#m-hold').onchange = (e) => { store.setSetting('improv.holdPosition', e.target.checked); drawShell(); };
    el.querySelector('#m-scale').onchange = (e) => { store.setSetting('improv.scaleView', e.target.value); drawShell(); };
    const setBpm = (v) => {
      store.setSongPref(id, 'bpm', Math.max(30, Math.min(260, Math.round(v))));
      player.update({ bpm: bpm() });
      el.querySelector('.bpm-val').textContent = `${Math.round(bpm())} BPM`;
      const b = document.querySelector('.st-tempo .bpm'); if (b) b.innerHTML = `${Math.round(bpm())}<small> BPM</small>`;
      if (!ui.following) { const go = document.getElementById('st-go'); if (go) go.innerHTML = goLabel(); }
    };
    el.querySelector('#m-bpm-down').onclick = () => setBpm((bpm() || 72) - 1);
    el.querySelector('#m-bpm-up').onclick = () => setBpm((bpm() || 72) + 1);
    el.querySelector('#m-tap').onclick = () => {
      const now = performance.now();
      if (taps.length && now - taps.at(-1) > 2500) taps.length = 0;
      taps.push(now); if (taps.length > 6) taps.shift();
      if (taps.length >= 3) {
        const iv = (taps.at(-1) - taps[0]) / (taps.length - 1);
        store.setSongPref(id, 'bpm', Math.round(60000 / iv));
        player.update({ bpm: Math.round(60000 / iv) });
        el.querySelector('.bpm-val').textContent = `${Math.round(60000 / iv)} BPM`;
        document.querySelector('.st-tempo .bpm').innerHTML = `${Math.round(60000 / iv)}<small> BPM</small>`;
        const go = document.getElementById('st-go'); if (!ui.following) go.innerHTML = goLabel();
      }
    };
    el.querySelector('#m-follow').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { store.setSetting('stage.follow', b.dataset.v); if (ui.follower) ui.follower.mode = b.dataset.v; drawShell(); } };
    el.querySelector('#m-click').onchange = (e) => { store.setSetting('stage.clickWhileFollowing', e.target.checked); player.update({ metronome: e.target.checked }); };
    el.querySelector('#m-style').onchange = (e) => { store.setSetting('sound.style', e.target.value); player.update({ style: e.target.value }); };
    el.querySelector('#m-comp').onchange = (e) => { store.setSetting('sound.comp', e.target.value); };
    el.querySelector('#m-reset').onclick = async () => {
      if (await askConfirm('Przywrócić oryginalną tonację, tempo, capo i instrument dla tego utworu?', { title: 'Przywrócić?', okLabel: 'Przywróć' })) { store.resetSongPrefs(id); re(); player.update({ bpm: bpm() || undefined }); }
    };
    el.querySelector('#m-edit').onclick = () => onEdit(id);
    el.querySelector('#m-tour').onclick = () => { closeMenu(); startTour(); };
  }
  /** Wszystkie sekcje na jednym ekranie (zamiast przewijania paska) + powtórka, skok „teraz” i skok do rodzaju sekcji. */
  function drawSecs() {
    const el = document.getElementById('st-secs'); if (!el) return;
    const kinds = [];
    const count = {};
    song.sections.forEach((sec) => { const k = kindOf(sec.name); count[k] = (count[k] || 0) + 1; });
    song.sections.forEach((sec) => {
      const k = kindOf(sec.name);
      if (k && (count[k] > 1 || k === 'bridge') && !kinds.some(([x]) => x === k)) kinds.push([k, sec.name.replace(/\s*\d+$/, '')]);
    });
    const at = st().stage.jumpAt || 'end';
    const q = ui.follower?.queued ?? null;
    el.innerHTML = `<div class="menu-card secs-card">
      <div class="menu-head"><strong>Sekcje</strong><button class="btn ghost" data-close aria-label="Zamknij">${UI.close}</button></div>
      ${ui.following ? `<div class="secs-actions">
        <button class="btn" data-more>${UI.loop} Jeszcze raz: ${esc(secLabel(ui.s))}</button>
        <button class="btn" data-now ${q === null && ui.s + 1 >= song.sections.length ? 'disabled' : ''}>Skocz od następnego taktu${q !== null ? `: ${esc(secLabel(q))}` : ''}</button>
        ${q !== null || ui.follower.endAfter ? `<button class="btn" data-cancel>${UI.close} Odwołaj ${q !== null ? `skok: ${esc(secLabel(q))}` : 'zakończenie'}</button>` : ''}
        <button class="btn" data-finish>Zakończ po tej sekcji</button>
        ${ui.s < song.sections.length - 1 ? `<button class="btn" data-outro>Do końca: ${esc(secLabel(song.sections.length - 1))}</button>` : ''}
      </div>` : ''}
      ${kinds.length ? `<div class="secs-kinds"><span class="muted small">Najbliższy:</span>${kinds.map(([k, n]) => `<button class="btn small" data-kind="${esc(k)}">${esc(n)}</button>`).join('')}</div>` : ''}
      <div class="secs-grid">${song.sections.map((sec, i) => `<button data-sec="${i}" class="${i === ui.s ? 'on' : ''}${q === i ? ' queued' : ''}"><b class="tn">${G.canon.indexOf(G.of[i]) + 1}</b><span>${esc(sec.name)}</span>${sec.repeat > 1 ? `<small>×${sec.repeat}</small>` : ''}<em>${esc(sec.displayChords.slice(0, 4).join(' '))}</em></button>`).join('')}</div>
      <div class="m-row"><label>Skok w trakcie prowadzenia</label><div class="seg" data-jump>
        <button data-v="end" class="${at === 'end' ? 'on' : ''}">po dograniu sekcji</button><button data-v="bar" class="${at === 'bar' ? 'on' : ''}">od następnego taktu</button></div></div>
      <p class="muted small">Zakładka dotknięta drugi raz – skok od następnego taktu. Pedał: przytrzymaj → „jeszcze raz”, przytrzymaj ← „teraz”. Krótko ← – odwołaj zapisany skok. Klawiatura: numer sekcji (np. 1 i 2 = 12), P – jeszcze raz, N – teraz, X – odwołaj, E – zakończ po tej sekcji, O – do ostatniej sekcji.</p>
    </div>`;
    el.onclick = (e) => {
      if (e.target === el || e.target.closest('[data-close]')) { closeSecs(); return; }
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.sec !== undefined) { closeSecs(); goSection(Number(b.dataset.sec)); scrollToCurrent(); return; }
      if ('more' in b.dataset) { closeSecs(); more(); return; }
      if ('now' in b.dataset) { closeSecs(); jumpNow(); return; }
      if ('cancel' in b.dataset) { closeSecs(); cancelJump(); return; }
      if ('finish' in b.dataset) { closeSecs(); finishAfter(); return; }
      if ('outro' in b.dataset) { closeSecs(); toOutro(); return; }
      if (b.dataset.kind) { const i = nextOfKind(b.dataset.kind); closeSecs(); if (i !== null) { goSection(i); scrollToCurrent(); } return; }
      if (b.closest('[data-jump]')) { store.setSetting('stage.jumpAt', b.dataset.v); drawSecs(); }
    };
  }
  function openSecs() { const el = document.getElementById('st-secs'); if (!el) return; ui.secs = true; el.hidden = false; drawSecs(); }
  function closeSecs() { ui.secs = false; const el = document.getElementById('st-secs'); if (el) el.hidden = true; }

  /** Po zmianie tonacji (gitara): gdy obecne capo daje trudne chwyty – ustaw najbliższe z łatwymi (✓) i powiedz o tym. */
  function easyCapo() {
    if (instrument() !== 'guitar' || /^bass/.test(st().guitar.tuning)) return;
    const opts = capoOptions(song.soundingKey, 9);
    const cur = opts.find((o) => o.capo === (song.capo || 0));
    if (cur?.easy) return;
    const easy = opts.filter((o) => o.easy).sort((a, b) => Math.abs(a.capo - (song.capo || 0)) - Math.abs(b.capo - (song.capo || 0)))[0];
    if (!easy) return;
    store.setSongPref(id, 'capo', easy.capo);
    rerender(); drawShell();
    flash(easy.capo ? `Capo ${easy.capo} – chwyty ${formatKey(easy.shapeKey, st().chord)}` : `Bez capo – chwyty ${formatKey(easy.shapeKey, st().chord)}`);
  }

  function openMenu() { ui.menu = true; const el = document.getElementById('st-menu'); el.hidden = false; drawMenu(); }
  function closeMenu() { ui.menu = false; ui.menuY = 0; const el = document.getElementById('st-menu'); if (el) el.hidden = true; }

  /* ───── zdarzenia ───── */

  function bindShell() {
    document.getElementById('st-go').onclick = () => (ui.following ? stopFollow() : startFollow());
    document.getElementById('st-key').onclick = openMenu;
    document.getElementById('st-menu-btn').onclick = openMenu;
    document.getElementById('st-mode').onclick = toggleMode;
    document.getElementById('st-backing').onclick = toggleBacking;
    document.getElementById('st-view').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && b.dataset.v !== ui.view) setView(b.dataset.v); };
    const multiEl = document.getElementById('st-multi');
    if (multiEl) multiEl.onclick = toggleMulti;
    document.getElementById('st-inst').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b && b.dataset.v !== instrument()) setInstrument(b.dataset.v); };
    // tablet w pionie: cała forma zwinięta (klawiatura i taśma akordów dostają ekran), przycisk ją rozwija
    const formTg = document.getElementById('st-form-tg');
    if (formTg) formTg.onclick = () => {
      ui.formOpen = !ui.formOpen;
      const stg = document.querySelector('.stage'); stg.classList.toggle('form-shut', !ui.formOpen);
      formTg.textContent = ui.formOpen ? 'Zwiń' : 'Pokaż'; formTg.setAttribute('aria-expanded', String(ui.formOpen));
      fitHeight();
      if (ui.formOpen) requestAnimationFrame(() => document.getElementById('st-sections')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    };
    document.getElementById('st-sections').onclick = (e) => {
      const pl = e.target.closest('[data-play]');
      if (pl) { if (!ui.following && pl.dataset.play) previewNotes(pl.dataset.play.split(',').map(Number), st().practice.volume, instrument()); return; }
      const nt = e.target.closest('[data-midi]');
      if (nt) { if (!ui.following) previewNote(Number(nt.dataset.midi), st().practice.volume, instrument()); return; }
      const chip = e.target.closest('.sc');
      const card = e.target.closest('.scard'); if (!card) return;
      const s = pickMember(Number(card.dataset.sec));
      if (ui.following) { followTap(s); return; }
      if (chip && !ui.following) {
        // dotknięcie akordu: pokaż jego dźwięki (drugie dotknięcie — wyłącz)
        const c = Number(chip.dataset.c);
        if (ui.chordOn && ui.s === s && ui.c === c) ui.chordOn = false; else { ui.s = s; ui.c = c; ui.chordOn = true; }
        drawViz(); drawNow(); markSections(); return;
      }
      goSection(s);
    };
    const tabs = document.getElementById('st-tabs');
    // „›” / „‹”: przewija pasek sekcji, gdy nie mieści się na ekranie
    const tabMore = document.getElementById('st-tabmore');
    if (tabMore) {
      tabMore.onclick = () => {
        const end = tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 2;
        tabs.scrollBy({ left: end ? -tabs.scrollWidth : Math.max(120, tabs.clientWidth * 0.7), behavior: 'smooth' });
      };
      tabs.addEventListener('scroll', updTabMore, { passive: true });
    }
    tabs.onclick = (e) => {
      const b = e.target.closest('[data-sec]'); if (!b) return;
      // zakładka = grupa powtórek: gra – ta sama sekcja; zapisany skok w tę grupę – to samo wystąpienie (drugi raz: od następnego taktu);
      // inaczej najbliższe wystąpienie dalej w formie
      const c = Number(b.dataset.sec), q = ui.follower?.queued ?? null;
      const i = G.of[ui.s] === c ? ui.s : q !== null && G.of[q] === c ? q : pickMember(c);
      // dotknięcie sekcji, która gra: odwołaj zapisany skok – nigdy przypadkowe „jeszcze raz”
      if (ui.following && i === ui.s && ui.follower.queued === null) { if (!cancelJump()) flash(`Gra: ${secLabel(i)} · „Jeszcze raz” – w Sekcjach`); return; }
      if (ui.following && i === ui.s) { cancelJump(); return; }
      goSection(i); if (overviewMode()) scrollToCurrent();
    };
    const touched = () => { ui.tabTouched = performance.now(); };
    tabs.addEventListener('pointerdown', touched, { passive: true });
    tabs.addEventListener('wheel', touched, { passive: true });
    tabs.addEventListener('touchmove', touched, { passive: true });
    document.getElementById('st-secbtn').onclick = openSecs;
    const sheet = document.getElementById('st-sheet');
    if (sheet) sheet.onclick = (e) => {
      const chip = e.target.closest('.sc'); if (!chip) return;
      const s = Number(chip.dataset.s), c = Number(chip.dataset.c);
      if (ui.following) { followTap(s); return; }
      if (s !== ui.s) { goSection(s); return; }
      if (ui.chordOn && ui.c === c) ui.chordOn = false; else { ui.c = c; ui.chordOn = true; }
      drawViz(); drawNow(); markSections();
    };
    document.getElementById('st-now').onclick = (e) => {
      if (e.target.closest('#st-harm')) cycleHarmony();
      if (e.target.closest('[data-cancel]')) cancelJump();
    };
    document.getElementById('st-bar')?.addEventListener('click', (e) => { if (e.target.closest('[data-cancel]')) cancelJump(); });
    if (sheet) sheet.addEventListener('click', (e) => { if (e.target.closest('[data-cancel]')) { e.stopPropagation(); cancelJump(); } }, true);
    bindLongPress(document.getElementById('st-sections'), '.scard');
    if (sheet) bindLongPress(sheet, '.sh-next');
    document.getElementById('st-viz').onclick = (e) => {
      const tile = e.target.closest('[data-play]');
      if (tile) { if (!ui.following && tile.dataset.play) previewNotes(tile.dataset.play.split(',').map(Number), st().practice.volume, instrument()); return; }
      const sh = e.target.closest('[data-shape]');
      if (sh) { previewNotes(sh.dataset.shape.split(',').map(Number), st().practice.volume, instrument()); return; }
      const t = e.target.closest('[data-midi]');
      if (t && !ui.following) previewNote(Number(t.dataset.midi), st().practice.volume, instrument());
    };
    drawBeats();
  }

  /** W trakcie prowadzenia: zwykłe dotknięcie karty / ściągi nie skacze (łatwo trafić niechcący) – trzeba przytrzymać. */
  function followTap(s) {
    if (ui.lpFired) { ui.lpFired = false; return; }
    if (s !== ui.s) flash(`Przytrzymaj, żeby przejść: ${secLabel(s)}`);
  }
  function bindLongPress(root, sel) {
    if (!root) return;
    let t = null, x0 = 0, y0 = 0;
    const clear = () => { clearTimeout(t); t = null; };
    root.addEventListener('pointerdown', (e) => {
      if (!ui.following) return;
      const el = e.target.closest(sel) || e.target.closest('[data-s]'); if (!el) return;
      let s = Number(el.dataset.sec ?? el.dataset.s ?? el.querySelector('[data-s]')?.dataset.s);
      if (el.classList.contains('scard') && !Number.isNaN(s)) s = pickMember(s);
      if (Number.isNaN(s)) return;
      x0 = e.clientX; y0 = e.clientY; ui.lpFired = false;
      t = setTimeout(() => { t = null; ui.lpFired = true; navigator.vibrate?.(20); goSection(s); }, 550);
    }, { passive: true });
    root.addEventListener('pointermove', (e) => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > 12) clear(); }, { passive: true });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) root.addEventListener(ev, clear, { passive: true });
    root.addEventListener('contextmenu', (e) => { if (ui.following) e.preventDefault(); });
  }

  function toggleView() { setView(VIEWS[(VIEWS.findIndex(([v]) => v === ui.view) + 1) % VIEWS.length][0]); }
  function setView(v) {
    ui.view = v;
    ui.gridKey = null;
    store.setSetting('stage.view', ui.view);
    ui.chordPrev = null;
    drawShell();
  }
  function toggleMulti() {
    if (bothMode()) { toggleBoxes(); return; } // „Razem”: klawisz C – chwyty akordów pokaż / ukryj
    ui.multi = multiOn() ? 'one' : 'song';
    store.setSetting('stage.chordScope', ui.multi);
    const b = document.getElementById('st-multi');
    if (b) { b.classList.toggle('on', multiOn()); b.setAttribute('aria-pressed', multiOn()); }
    ui.gridKey = null;
    if (bothMode()) { drawShell(); return; }
    drawViz(); drawNow();
  }
  /** Zmiana instrumentu bez zatrzymywania prowadzenia (podkład gra dalej). */
  function setInstrument(v) {
    store.setSongPref(id, 'instrument', v); store.setSetting('instrument', v);
    ui.chordPrev = null; ui.voicing = null;
    rerender();
    drawShell();
    if (ui.following) { drawBeats(); updateGo(); }
  }

  function toggleBacking() {
    ui.backing = !ui.backing;
    if (!fromLesson) store.setSetting('stage.backing', ui.backing);
    const b = document.getElementById('st-backing');
    if (b) { b.classList.toggle('on', ui.backing); b.setAttribute('aria-pressed', ui.backing); }
    if (ui.following) {
      if (ui.backing) warmChords(song.sections.flatMap((sec, s) => sec.chords.map((_, c) => { try { const { sounding, soundKey } = soundOf(s, c); const t = chordTones(sounding, keyPrefersFlats(soundKey)); return t.tones.length ? { tones: t.tones, bass: t.bass || t.root } : null; } catch { return null; } })).filter(Boolean), instrument());
      player.update({ backing: ui.backing ? {} : null });
      flash(ui.backing ? 'Podkład włączony' : 'Podkład wyłączony');
    }
  }

  function toggleMode() {
    const v = st().stage.follow === 'loop' ? 'form' : 'loop';
    store.setSetting('stage.follow', v);
    if (ui.follower) { ui.follower.mode = v; ui.follower.cancel(); ui.next = ui.follower.peek(); }
    const b = document.getElementById('st-mode'); if (b) { b.innerHTML = modeLabel(); b.setAttribute('aria-label', st().stage.follow === 'loop' ? 'Pętla' : 'Forma'); }
    setFollowingClass();
    if (ui.following) { flash(v === 'loop' ? `Pętla: ${secLabel(ui.s)}` : 'Forma utworu'); drawNow(); markSections(); }
  }

  // pedał: krótko – następna/poprzednia sekcja; przytrzymanie (pół sekundy) – „jeszcze raz” / „teraz”
  const NEXT_KEYS = ['ArrowRight', 'PageDown', 'ArrowDown'], PREV_KEYS = ['ArrowLeft', 'PageUp', 'ArrowUp'];
  const held = new Map();
  const pedal = (k, long) => {
    const nextKey = NEXT_KEYS.includes(k);
    if (long && ui.following) { if (nextKey) more(); else jumpNow(); return; }
    if (!nextKey && ui.following && cancelJump()) return;
    goSection((ui.follower?.queued ?? ui.s) + (nextKey ? 1 : -1));
  };
  const onKeyUp = (e) => {
    if (!held.has(e.key)) return;
    const t = held.get(e.key); held.delete(e.key);
    if (t.done) return;
    clearTimeout(t.timer); pedal(e.key, false);
  };
  let digits = '', digitT = null;
  const onKey = (e) => {
    if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('.dlg-back')) return;
    const k = e.key;
    if (NEXT_KEYS.includes(k) || PREV_KEYS.includes(k)) {
      e.preventDefault();
      if (e.repeat || held.has(k)) return;
      const t = { done: false };
      t.timer = setTimeout(() => { t.done = true; pedal(k, true); }, 500);
      held.set(k, t);
      return;
    }
    if (k === ' ' || k === 'Enter') { e.preventDefault(); ui.following ? stopFollow() : startFollow(); }
    else if (/^[0-9]$/.test(k)) {
      // numer sekcji: jedna cyfra od razu, dwie wpisane szybko po sobie – sekcja 10–99
      clearTimeout(digitT);
      digits = (digits + k).slice(-2);
      const n = Number(digits);
      if (digits.length === 2 && n >= 1 && n <= G.canon.length) { tabGo(n); digits = ''; return; }
      if (n * 10 > G.canon.length || digits.length === 2) { if (n >= 1) tabGo(n); digits = ''; return; }
      digitT = setTimeout(() => { if (Number(digits) >= 1) tabGo(Number(digits)); digits = ''; }, 600);
    }
    else if (k === 'p' || k === 'P') more();
    else if (k === 'n' || k === 'N') jumpNow();
    else if (k === 'x' || k === 'X' || k === 'Backspace') cancelJump();
    else if (k === 'e' || k === 'E') finishAfter();
    else if (k === 'o' || k === 'O') toOutro();
    else if (k === 's' || k === 'S') (ui.secs ? closeSecs() : openSecs());
    else if (k === 'r' || k === 'R') resync();
    else if (k === 'l' || k === 'L') toggleMode();
    else if (k === 'w' || k === 'W') cycleHarmony();
    else if (k === 'b' || k === 'B') toggleBacking();
    else if (k === 'a' || k === 'A') toggleView();
    else if (k === 'i' || k === 'I') setInstrument(instrument() === 'guitar' ? 'piano' : 'guitar');
    else if ((k === 'c' || k === 'C') && (chordMode() || bothMode())) toggleMulti();
    else if (k === 'Escape') { closeMenu(); closeSecs(); if (!ui.menu && !ui.secs) cancelJump(); }
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKeyUp);

  cleanup = () => {
    player.stop();
    ui.ro?.disconnect();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('keyup', onKeyUp);
    held.forEach((t) => clearTimeout(t.timer));
    closeTour();
    document.removeEventListener('visibilitychange', onVis);
    intercept = () => null;
    window.removeEventListener('orientationchange', onTurn);
    wakeLock?.release?.().catch(() => {});
    document.body.classList.remove('stage-mode');
    cleanup = null;
  };

  function startTour() {
    if (ui.following) stopFollow();
    runTour(stageTourSteps(instrument()), { onDone: () => store.setSetting('help.stageTour', true) });
  }

  drawShell();
  if (!st().help.stageTour) setTimeout(() => { if (document.getElementById('st-viz')) startTour(); }, 350);
}

export function leaveStage() { cleanup?.(); }
