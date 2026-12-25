// learn.js — nauka improwizacji: lista lekcji, lekcja z podkładem i frazą przykładową, jam w dowolnej tonacji.
// Wspólny „pokój ćwiczeń”: gryf/klawiatura z dźwiękami bieżącego akordu, podkład (Player) i melodia przykładu,
// której dźwięki zapalają się na instrumencie w chwili zabrzmienia.

import { PATHS, lessonsOfPath } from './editorLessons.js';
import { formatChord, formatKey, chordTones, parseChord, scaleNotes, noteToPc, keyPrefersFlats } from '../src/lib/chordTools.js';
import { store, TUNINGS, session } from './store.js';
import { fretboardSVG, pianoSVG, stringMidis, noteLabel, fitFrets, fitOctaves } from './instruments.js';
import { guitarShapes, pianoShapes, HARMONY_MODES } from './harmony.js';
import { Player, previewNote, previewNotes, warmChords } from './audio.js';
import { STYLES } from './arranger.js';
import { vizSets, SCALE_VIEWS } from './stage.js';
import {
  LESSONS, PROGRESSIONS, MAJOR_KEYS, MINOR_KEYS, lessonById, textFor, parsePhrase, progressionChords, tonicMidi,
  COLOR_DEGREE, degreeToSemis, lessonExercises,
} from './lessons.js';
import { ICONS, UI } from './icons.js';
import { boxWindow, songsForLesson } from './coach.js';
import { runTour, learnTourSteps } from './tour.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BEATS = 4;

let cleanup = null;
export function leaveLearn() { cleanup?.(); cleanup = null; }

/* ═════════════ LISTA LEKCJI ═════════════ */

// ikona grupy lekcji (tylko z zestawu ICONS)
const GROUP_ICON = {
  Podstawy: 'learn', Melodia: 'sample', Współbrzmienia: 'piano', Uwielbienie: 'star', Moll: 'jam',
  'Skale w praktyce': 'list', Solo: 'play', 'Partie 2. i 3. gitary': 'guitar',
};
const PATH_ICON = { g: 'guitar', p: 'piano', z: 'list' };
const pathName = (p) => p.title.replace(/^Tworzenie – /, '').replace(/ i tryb Pełny$/, '').replace(/^./, (c) => c.toUpperCase());

export function viewLearn($view) {
  leaveLearn();
  const done = new Set(store.lessonsDone());
  const n = LESSONS.filter((l) => done.has(l.id)).length;
  const next = LESSONS.find((l) => !done.has(l.id));
  const piano = store.settings.instrument === 'piano';
  const pct = (k, all) => Math.round((k / Math.max(1, all)) * 100);
  const item = (l, num, href) => `
        <li><a class="lr-item${done.has(l.id) ? ' done' : ''}${l === next ? ' next' : ''}" href="${href}">
          <span class="lr-num" aria-hidden="true">${done.has(l.id) ? ICONS.check : num}</span>
          <span class="lr-t"><strong>${esc(l.title)}</strong><small>${esc(l.short)}</small></span>
          ${done.has(l.id) ? '<span class="sr-only">ukończona</span>' : l === next ? `<span class="lr-tag">${n ? 'Dalej' : 'Zacznij'}</span>` : ''}
        </a></li>`;
  const group = (icon, title, list, num, href) => {
    const k = list.filter((l) => done.has(l.id)).length;
    return `
    <section class="lr-grp${k === list.length ? ' full' : ''}">
      <header class="lr-gh"><span class="lr-ico">${ICONS[icon] || ICONS.learn}</span><h3>${esc(title)}</h3><small>${k} z ${list.length}</small></header>
      <div class="lr-bar" role="progressbar" aria-label="${esc(title)}" aria-valuemin="0" aria-valuemax="${list.length}" aria-valuenow="${k}"><i style="width:${pct(k, list.length)}%"></i></div>
      <ol class="lr-list">${list.map((l, i) => item(l, num(l, i), href(l))).join('')}</ol>
    </section>`;
  };
  const groups = [...new Set(LESSONS.map((l) => l.group))];
  const improv = groups.map((g) => group(GROUP_ICON[g], g, LESSONS.filter((l) => l.group === g),
    (l) => LESSONS.indexOf(l) + 1, (l) => `#/learn/${l.id}`)).join('');
  const paths = (piano ? [PATHS[1], PATHS[0], PATHS[2]] : PATHS).map((p) => group(PATH_ICON[p.id], pathName(p), lessonsOfPath(p.id),
    (l, i) => i + 1, (l) => `#/tworz/${l.id}`)).join('');
  const nextCard = next ? `
    <a class="lr-next" href="#/learn/${next.id}">
      <span class="lr-ico big">${ICONS[GROUP_ICON[next.group]] || ICONS.learn}</span>
      <span class="lr-t"><em>${n ? 'Następna lekcja' : 'Zacznij tutaj'} · ${LESSONS.indexOf(next) + 1} z ${LESSONS.length}</em><strong>${esc(next.title)}</strong><small>${esc(next.short)}</small></span>
      <span class="lr-prog"><small>Ukończone ${n} z ${LESSONS.length}</small><span class="lr-bar"><i style="width:${pct(n, LESSONS.length)}%"></i></span></span>
      <span class="btn primary">${n ? 'Graj dalej' : 'Zacznij'}</span>
    </a>` : `
    <div class="lr-next all">
      <span class="lr-ico big">${ICONS.check}</span>
      <span class="lr-t"><em>Ukończone ${n} z ${LESSONS.length}</em><strong>Wszystkie lekcje za Tobą</strong><small>Graj dalej w tonacji albo na swoich utworach.</small></span>
      <a class="btn primary" href="#/jam">Jam w tonacji</a>
    </div>`;
  $view.innerHTML = `
  <section class="learn lr">
    <header class="lib-head">
      <div class="lib-title"><h1>Nauka</h1></div>
      <div class="lib-actions"><a class="btn" href="#/jam">Jam w tonacji</a></div>
    </header>
    ${nextCard}
    <div class="lr-sec">
      <h2 class="lr-h">Improwizacja<small>Posłuchaj, zagraj na zmianę, potem sam do podkładu.</small></h2>
      <div class="lr-groups">${improv}</div>
    </div>
    <div class="lr-sec">
      <h2 class="lr-h">Tworzenie partii<small>Krótkie zadania w edytorze, na utworze ćwiczebnym. Twoje utwory zostają bez zmian.</small></h2>
      <div class="lr-groups">${paths}</div>
    </div>
  </section>`;
}

/* ═════════════ POKÓJ ĆWICZEŃ (lekcja i jam) ═════════════ */

/** Wybór struny i progu dla każdego dźwięku frazy: jak najbliżej pozycji i poprzedniego dźwięku. */
export function placeOnFretboard(events, midis, frets, win) {
  let prevF = null;
  return events.map((ev) => {
    const used = new Set();
    return ev.midis.map((m) => {
      let best = null;
      midis.forEach((open, s) => {
        const f = m - open;
        if (f < 0 || f > frets || used.has(s)) return;
        const out = f < win[0] ? win[0] - f : f > win[1] ? f - win[1] : 0;
        const cost = out * 4 + (prevF === null ? 0 : Math.abs(f - prevF) * 0.4) + (f === 0 && win[0] > 0 ? 2 : 0);
        if (!best || cost < best.cost) best = { s, f, cost };
      });
      if (best) { used.add(best.s); prevF = best.f; }
      return best && { s: best.s, f: best.f };
    });
  });
}

/**
 * cfg: { key, prog, bpm, view, shapes, demo, window, jam }
 * Elementy w DOM: #ls-viz, #ls-now, #ls-play, #ls-opts.
 */
function practice(cfg) {
  const st = () => store.settings;
  const inst = () => st().instrument;
  const player = new Player();
  const ui = { ...cfg, mode: null, lastMode: cfg.demo ? 'alt' : 'backing', bar: -1, beat: -1, metronome: store.settings.sound.drums === false, hits: new Map() };
  ui.style = cfg.style || 'auto';
  let chords = [], demo = null, events = [], positions = [], loopBeats = BEATS * 4;

  function compute() {
    chords = progressionChords(ui.prog, ui.key);
    demo = ui.demo ? parsePhrase(ui.demo) : null;
    const base = tonicMidi(ui.key, inst());
    events = demo ? demo.events.map((e, idx) => ({ ...e, idx, midis: e.semis.map((x) => base + x) })) : [];
    const bars = Math.max(chords.length, demo ? Math.ceil(demo.beats / BEATS) : 0);
    loopBeats = bars * BEATS;
    if (inst() === 'guitar') {
      const g = guitar();
      positions = placeOnFretboard(events, g.midis, g.frets, boxWindow(ui.key, g.midis, g.frets));
    } else positions = [];
  }
  function guitar() {
    const tuning = TUNINGS[st().guitar.tuning]?.notes || TUNINGS.standard.notes;
    return { tuning, midis: stringMidis(tuning), frets: st().guitar.frets };
  }
  const curChord = () => (ui.bar >= 0 ? chords[ui.bar % chords.length] : null);

  /* ── rysowanie ── */
  function drawViz() {
    const el = document.getElementById('ls-viz'); if (!el) return;
    const s = st();
    const chord = curChord();
    const sets = vizSets(ui.view, ui.key, chord || chords[0]);
    const flats = keyPrefersFlats(ui.key);
    const tonic = ui.key.replace(/m$/, '');
    const tones = chord ? chordTones(chord, flats).tones : [];
    const common = {
      scale: sets.scale, main: sets.main, tones, root: chord ? parseChord(chord).root : null, tonic,
      refRoot: sets.ref, chordSettings: s.chord, highlightChordTones: true,
    };
    const shapeChord = ui.shapes && ui.shapes !== 'off' ? (chord || chords[0]) : null;
    const scalePcs = new Set(scaleNotes(tonic, /m$/.test(ui.key) ? 'naturalMinor' : 'major').map(noteToPc));
    const shapeTones = shapeChord ? [...chordTones(shapeChord, flats).tones, ...sets.scale] : [];
    if (inst() === 'guitar') {
      const g = guitar();
      const w = Math.max(200, el.clientWidth || window.innerWidth - 24);
      const win = ui.window ? boxWindow(ui.key, g.midis, g.frets) : null;
      // wąski ekran: wycinek gryfu wokół pozycji ćwiczenia (bez przewijania)
      const fit = fitFrets(w, g.frets, win || boxWindow(ui.key, g.midis, g.frets));
      const sh = guitarShapes(shapeChord, ui.shapes || 'off', { midis: g.midis, capo: 0, frets: fit.frets, scalePcs });
      el.innerHTML = fretboardSVG({ ...common, labels: s.guitar.labels, tuning: g.tuning, ...fit, capo: 0,
        leftHanded: s.guitar.leftHanded, window: win, ...sh, shapeTones });
    } else {
      const oct = Math.min(3, fitOctaves(Math.max(200, el.clientWidth || window.innerWidth - 24), s.piano.octaves));
      const so = Math.max(3, s.piano.startOctave);   // ćwiczenia prawej ręki: od C3 w górę
      const low = 12 * (so + 1), high = low + 12 * oct;
      const sh = pianoShapes(shapeChord, ui.shapes || 'off', { low: low + (oct >= 2 ? 12 : 0), high, scalePcs });
      el.innerHTML = pianoSVG({ ...common, labels: s.piano.labels, octaves: oct, startOctave: so,
        voicing: null, ...sh, shapeTones });
    }
    el.dataset.label = sets.label;
    const color = COLOR_DEGREE[ui.view];
    if (color) {
      const pc = (noteToPc(tonic) + degreeToSemis(color) + 120) % 12;
      el.querySelectorAll('.fb-dot[data-midi]').forEach((n) => { if (Number(n.dataset.midi) % 12 === pc) n.classList.add('color-note'); });
    }
    reapplyHits();
  }

  function drawNow() {
    const el = document.getElementById('ls-now'); if (!el) return;
    const s = st();
    const chord = curChord();
    const cyc = ui.bar >= 0 ? Math.floor((ui.bar * BEATS) / loopBeats) : 0;
    const turn = ui.mode === 'alt' ? (cyc % 2 ? 'Twoja kolej' : 'Przykład') : ui.mode === 'demo' ? 'Przykład' : ui.mode === 'backing' ? 'Grasz Ty' : '';
    const cur = ui.bar >= 0 ? ui.bar % chords.length : -1;
    el.innerHTML = `
      <div class="now-chord">${chord ? `<span class="cur">${esc(formatChord(chord, s.chord, ui.key))}</span>` : `<span class="idle">${esc(formatKey(ui.key, s.chord))}</span>`}
        ${turn ? `<span class="turn ${turn === 'Twoja kolej' || turn === 'Grasz Ty' ? 'you' : ''}">${turn}</span>` : ''}</div>
      <div class="ls-prog">${chords.map((c, i) => `<span class="cchip static ${i === cur ? 'on' : ''}">${esc(formatChord(c, s.chord, ui.key))}</span>`).join('')}
        ${COLOR_DEGREE[ui.view] ? `<span class="color-lg"><i></i>charakterystyczny dźwięk skali (${COLOR_DEGREE[ui.view]})</span>` : ''}
        <span class="beats">${Array.from({ length: BEATS }, (_, i) => `<i class="${i === ui.beat ? 'on' : ''} ${i === 0 ? 'one' : ''}"></i>`).join('')}</span></div>`;
  }

  function drawPlay() {
    const el = document.getElementById('ls-play'); if (!el) return;
    const btn = (mode, label, title) => `<button class="btn big ${ui.mode === mode ? 'primary' : ''}" data-mode="${mode}" title="${title}">${ui.mode === mode ? `${UI.stop} Stop` : label}</button>`;
    el.innerHTML = ui.jam
      ? btn('backing', `${UI.play} Graj`, 'Podkład w pętli (spacja)')
      : (demo ? btn('demo', `${UI.play} Przykład`, 'Fraza przykładowa z podkładem') + btn('alt', `${UI.swap} Na zmianę`, 'Przykład i Twoja kolej na przemian') : '')
        + btn('backing', `${UI.backing} Podkład`, 'Sam podkład do ćwiczenia (spacja)');
  }

  function drawOpts() {
    const el = document.getElementById('ls-opts'); if (!el) return;
    const s = st();
    const minor = PROGRESSIONS[ui.prog].mode === 'minor';
    const keys = minor ? MINOR_KEYS : MAJOR_KEYS;
    const sel = (id, opts, val) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    el.innerHTML = `
      <label>Tonacja ${sel('o-key', keys.map((k) => [k, formatKey(k, s.chord)]), ui.key)}</label>
      ${ui.jam ? `<label>Progresja ${sel('o-prog', Object.entries(PROGRESSIONS).map(([k, p]) => [k, `${p.label} (${p.mode === 'minor' ? 'moll' : 'dur'})`]), ui.prog)}</label>
        <label>Skala ${sel('o-view', SCALE_VIEWS.filter((v) => v.value !== 'auto').map((v) => [v.value, v.label]), ui.view)}</label>
        <label>Współbrzmienia ${sel('o-shapes', HARMONY_MODES.map((m) => [m.value, m.label]), ui.shapes || 'off')}</label>` : ''}
      <div class="o-tempo"><span>Tempo</span><div class="stepper"><button id="o-slow" aria-label="Wolniej">−</button><b>${ui.bpm}</b><button id="o-fast" aria-label="Szybciej">+</button></div></div>
      <div class="seg" id="o-inst"><button data-v="guitar" class="${inst() === 'guitar' ? 'on' : ''}">Gitara</button><button data-v="piano" class="${inst() === 'piano' ? 'on' : ''}">Pianino</button></div>
      <label>Podkład ${sel('o-style', STYLES.map((o) => [o.value, o.label.split(' – ')[0]]), ui.style)}</label>
      <label class="check"><input type="checkbox" id="o-click" ${ui.metronome ? 'checked' : ''}> metronom</label>`;
  }

  const drawAll = () => { compute(); drawViz(); drawNow(); drawPlay(); drawOpts(); };

  /* ── podświetlanie granych dźwięków ── */
  function hitSelectors(ev) {
    return ev.midis.map((m, i) => {
      if (inst() === 'guitar') {
        const p = positions[ev.idx]?.[i];
        return p ? `.fb-dot[data-midi="${m}"][data-s="${p.s}"]` : `.fb-dot[data-midi="${m}"]`;
      }
      return `#ls-viz [data-midi="${m}"]`;
    });
  }
  function reapplyHits() {
    const now = performance.now();
    for (const [sel, until] of ui.hits) {
      if (until <= now) { ui.hits.delete(sel); continue; }
      document.querySelectorAll(sel).forEach((n) => n.classList.add('hit'));
    }
  }
  function hit(ev) {
    const ms = Math.max(140, (ev.dur * 60000) / ui.bpm - 40);
    for (const sel of hitSelectors(ev)) {
      ui.hits.set(sel, performance.now() + ms);
      document.querySelectorAll(sel).forEach((n) => n.classList.add('hit'));
      setTimeout(() => {
        if ((ui.hits.get(sel) || 0) > performance.now() + 5) return; // ten sam dźwięk zagrany ponownie
        ui.hits.delete(sel);
        document.querySelectorAll(sel).forEach((n) => n.classList.remove('hit'));
      }, ms);
    }
  }

  /* ── granie ── */
  function start(mode) {
    stop(false);
    compute();
    ui.mode = mode; ui.lastMode = mode; ui.bar = -1;
    let bar = 0;
    const chordObjs = chords.map((c) => { const t = chordTones(c, keyPrefersFlats(ui.key)); return { tones: t.tones, bass: t.bass || t.root }; });
    warmChords(chordObjs, inst());
    player.start({
      bpm: ui.bpm, timeSignature: '4/4',
      // z przykładem podkład gra lżej (poziom 1), żeby melodia była dobrze słyszalna
      options: { metronome: ui.metronome, countIn: true, volume: st().practice.volume, instrument: inst(), backing: { level: mode === 'backing' ? 2 : 1, style: ui.style } },
      nextStep: () => ({ s: 0, c: bar % chords.length, beats: BEATS, barStart: true, bar: bar++ }),
      getChord: (step) => chordObjs[step.c],
      getMelody: (from, to) => {
        if (!demo || (ui.mode !== 'demo' && ui.mode !== 'alt')) return [];
        const cyc = Math.floor(from / loopBeats);
        if (ui.mode === 'alt' && cyc % 2) return [];
        const off = cyc * loopBeats;
        return events.filter((e) => e.beat + off >= from && e.beat + off < to).map((e) => ({ ...e, beat: e.beat + off }));
      },
      onMelody: hit,
      onStep: (step) => { ui.bar = step.bar; drawViz(); drawNow(); },
      onBeat: (b) => { ui.beat = b; drawBeats(); },
    });
    drawPlay(); drawNow();
  }
  function drawBeats() {
    document.querySelectorAll('#ls-now .beats i').forEach((n, i) => n.classList.toggle('on', i === ui.beat));
  }
  function stop(redraw = true) {
    player.stop();
    ui.mode = null; ui.bar = -1; ui.beat = -1;
    ui.hits.clear();
    if (redraw) { drawViz(); drawNow(); drawPlay(); }
  }
  const restart = () => { const m = ui.mode; if (m) start(m); else drawAll(); };

  /* ── zdarzenia ── */
  function onClick(e) {
    const m = e.target.closest('[data-mode]')?.dataset.mode;
    if (m) { if (ui.mode === m) stop(); else start(m); return; }
    if (e.target.closest('#o-slow')) { ui.bpm = Math.max(40, ui.bpm - 4); drawOpts(); restart(); cfg.onChange?.(ui); return; }
    if (e.target.closest('#o-fast')) { ui.bpm = Math.min(180, ui.bpm + 4); drawOpts(); restart(); cfg.onChange?.(ui); return; }
    const ib = e.target.closest('#o-inst [data-v]');
    if (ib) { store.setSetting('instrument', ib.dataset.v); ui.hits.clear(); drawAll(); if (ui.mode) start(ui.mode); return; }
    const shape = e.target.closest('[data-shape]');
    if (shape) { previewNotes(shape.dataset.shape.split(',').map(Number), st().practice.volume, inst()); return; }
    const dot = e.target.closest('#ls-viz [data-midi]');
    if (dot && !ui.mode) previewNote(Number(dot.dataset.midi), st().practice.volume, inst());
  }
  function onChange(e) {
    const t = e.target;
    if (t.id === 'o-key') { ui.key = t.value; ui.hits.clear(); restart(); drawOpts(); }
    else if (t.id === 'o-prog') {
      const was = PROGRESSIONS[ui.prog].mode, now = PROGRESSIONS[t.value].mode;
      ui.prog = t.value;
      if (was !== now) ui.key = now === 'minor' ? `${ui.key}m` : ui.key.replace(/m$/, '');
      if (!(now === 'minor' ? MINOR_KEYS : MAJOR_KEYS).includes(ui.key)) ui.key = now === 'minor' ? 'Em' : 'G';
      drawOpts(); restart();
    } else if (t.id === 'o-view') { ui.view = t.value; drawViz(); }
    else if (t.id === 'o-shapes') { ui.shapes = t.value; drawViz(); }
    else if (t.id === 'o-click') { ui.metronome = t.checked; restart(); }
    else if (t.id === 'o-style') { ui.style = t.value; restart(); }
    cfg.onChange?.(ui);
  }
  function onKey(e) {
    if (e.target.closest?.('input, select, textarea')) return;
    if (e.key === ' ') { e.preventDefault(); if (ui.mode) stop(); else start(ui.lastMode); }
    else if (e.key === 'Escape' && ui.mode) stop();
  }
  return {
    mount(root) {
      drawAll();
      root.addEventListener('click', onClick);
      root.addEventListener('change', onChange);
      window.addEventListener('keydown', onKey);
      return () => {
        player.stop();
        root.removeEventListener('click', onClick);
        root.removeEventListener('change', onChange);
        window.removeEventListener('keydown', onKey);
      };
    },
  };
}

/* ═════════════ LEKCJA ═════════════ */

const lessonKeys = session.get('lessonKeys', {});
const lessonEx = session.get('lessonEx', {}); // wybrane ćwiczenie w lekcji

function exLabel(ex, s) {
  const p = PROGRESSIONS[ex.prog];
  return `${formatKey(ex.key, s.chord)} · ${p.label.replace(/ \(.*\)$/, '')} · ${ex.bpm} BPM`;
}

export function viewLesson($view, id) {
  leaveLearn();
  const l = lessonById(id);
  if (!l) { $view.innerHTML = '<p class="empty">Nie ma takiej lekcji. <a href="#/learn">Wróć do listy</a></p>'; return; }
  const i = LESSONS.indexOf(l);
  const next = LESSONS[i + 1];
  const s = store.settings;
  const inst = s.instrument;
  const exercises = lessonExercises(l);
  let exIdx = Math.min(lessonEx[id] || 0, Math.max(0, exercises.length - 1));
  const songs = l.guide && l.id === 'skale' ? [] : songsForLesson(l, store.allSongs(), {
    noteName: (n) => noteLabel(n, s.chord, 'notes'),
    chordName: (c, key) => formatChord(c, s.chord, key),
  });
  const hasSongs = store.allSongs().length > 0;
  $view.innerHTML = `
  <section class="lesson ${l.guide ? 'guide' : ''}">
    <header class="lib-head">
      <a href="#/learn" class="btn ghost back" aria-label="Lista lekcji">←</a>
      <div class="lib-title"><small class="muted">Lekcja ${i + 1} z ${LESSONS.length} · ${esc(l.group)}</small><h1>${esc(l.title)}</h1></div>
    </header>
    ${exercises.length ? `<div class="ex-tabs" id="ls-ex" role="tablist">${exercises.map((ex, k) => `
      <button class="ex-tab ${k === exIdx ? 'on' : ''}" data-ex="${k}" role="tab" aria-selected="${k === exIdx}">
        <b>Ćwiczenie ${k + 1}</b><small>${esc(exLabel(ex, s))}</small></button>`).join('')}</div>` : ''}
    ${l.guide ? '' : `<div class="ls-viz st-viz" id="ls-viz"></div>
    <div class="ls-now" id="ls-now"></div>
    <div class="ls-play" id="ls-play"></div>
    <div class="ls-opts" id="ls-opts"></div>`}
    <div class="ls-text card" id="ls-text">
      <p class="what">${esc(l.what)}</p>
      <p class="muted small ex-note" id="ls-exnote" ${exIdx ? '' : 'hidden'}>Opis i zadania odnoszą się do ćwiczenia 1 – w innych tonacjach dźwięki mają inne nazwy, ale stopnie (1, 3, 5…) i kolory kropek są te same.</p>
      ${l.table ? `<div class="scale-table">${l.table.map((r) => `
        <div class="sc-row"><strong>${esc(r.name)}</strong><span><em>brzmi:</em> ${esc(r.sound)}</span><span><em>kiedy:</em> ${esc(r.when)}</span>
          ${r.lesson ? `<a class="btn small" href="#/learn/${r.lesson}">Posłuchaj →</a>` : '<span></span>'}</div>`).join('')}</div>` : ''}
      <h2>${l.guide ? 'Krok po kroku' : 'Zadania'}</h2>
      <ol class="steps">${l.steps.map((x) => `<li>${esc(textFor(x, inst))}</li>`).join('')}</ol>
      ${l.tip ? `<p class="tip"><b>Wskazówka:</b> ${esc(l.tip)}</p>` : ''}
      ${l.guide ? `<div class="btn-row"><a class="btn primary" href="#/songs">Otwórz utwory</a><a class="btn" href="#/jam">Jam w tonacji</a></div>` : ''}
    </div>
    ${l.id === 'skale' ? '' : `<div class="card ls-songs" id="ls-songs">
      <h2>Ćwicz na swoich utworach</h2>
      ${songs.length ? `<p class="muted small">Utwór otworzy się z podkładem i zadaniem z tej lekcji: ${esc(l.inSong)}.</p>
        <ul class="song-list">${songs.map(({ song, why }) => `
          <li class="song-row"><a class="song-item" href="#/song/${encodeURIComponent(song.id)}/${encodeURIComponent(l.id)}">
            <span class="si-main"><span class="si-title">${esc(song.title)}</span><span class="si-sub">${esc(why)}</span></span>
            <span class="si-meta"><span class="key-badge">${esc(formatKey(song.soundingKey || song.key, s.chord))}</span><span class="si-bpm">z podkładem</span></span></a></li>`).join('')}</ul>`
        : hasSongs ? '<p class="muted small">W Twoich śpiewnikach nie ma utworu, który pasuje do tej lekcji. Spróbuj „Jam w tonacji”.</p>'
        : '<p class="muted small">Wczytaj śpiewnik, a tutaj pojawią się Twoje utwory, na których najlepiej przećwiczyć tę lekcję.</p><a class="btn" href="#/import">Wczytaj śpiewnik</a>'}
    </div>`}
    <div class="btn-row ls-foot">
      <button class="btn ${store.lessonsDone().includes(id) ? 'done' : ''}" id="ls-done">${store.lessonsDone().includes(id) ? `${UI.check} Ukończona` : 'Oznacz jako ukończoną'}</button>
      ${next ? `<a class="btn primary" href="#/learn/${next.id}">Następna: ${esc(next.title)} →</a>` : '<a class="btn primary" href="#/learn">Wszystkie lekcje</a>'}
    </div>
  </section>`;

  document.getElementById('ls-done').onclick = (e) => {
    const on = !store.lessonsDone().includes(id);
    store.setLessonDone(id, on);
    e.currentTarget.classList.toggle('done', on);
    e.currentTarget.innerHTML = on ? `${UI.check} Ukończona` : 'Oznacz jako ukończoną';
  };
  if (l.guide) return;

  const root = $view.querySelector('.lesson');
  let unmount = null;
  const mountEx = (k) => {
    unmount?.();
    exIdx = k;
    lessonEx[id] = k; session.set('lessonEx', lessonEx);
    const ex = exercises[k];
    const kk = `${id}#${k}`;
    const saved = lessonKeys[kk] || {};
    const room = practice({
      key: saved.key || ex.key, prog: ex.prog, bpm: saved.bpm || ex.bpm, view: ex.view || l.view, shapes: l.shapes || null,
      demo: ex.demo, window: true, style: ex.style,
      onChange: (u) => { lessonKeys[kk] = { key: u.key, bpm: u.bpm }; session.set('lessonKeys', lessonKeys); },
    });
    unmount = room.mount(root);
    document.querySelectorAll('#ls-ex .ex-tab').forEach((b) => { const on = Number(b.dataset.ex) === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    document.getElementById('ls-exnote').hidden = !k;
  };
  document.getElementById('ls-ex').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (b && Number(b.dataset.ex) !== exIdx) mountEx(Number(b.dataset.ex));
  });
  mountEx(exIdx);
  cleanup = () => unmount?.();
  if (!store.settings.help.learnTour) {
    setTimeout(() => {
      if (document.getElementById('ls-viz')) runTour(learnTourSteps(), { onDone: () => store.setSetting('help.learnTour', true) });
    }, 350);
  }
}

/* ═════════════ JAM ═════════════ */

export function viewJam($view) {
  leaveLearn();
  const saved = session.get('jam', {});
  $view.innerHTML = `
  <section class="lesson jam">
    <header class="lib-head">
      <a href="#/" class="btn ghost back" aria-label="Start">←</a>
      <div class="lib-title"><small class="muted">Podkład + skala</small><h1>Jam w tonacji</h1></div>
    </header>
    <div class="ls-viz st-viz" id="ls-viz"></div>
    <div class="ls-now" id="ls-now"></div>
    <div class="ls-play" id="ls-play"></div>
    <div class="ls-opts" id="ls-opts"></div>
    <p class="muted small">Pełne kropki – pentatonika, puste kółka – reszta skali, obwódka – tonika, fioletowa – dźwięk, który właśnie gra przykład. Spacja: start/stop. Dotknij kropki, żeby usłyszeć dźwięk.</p>
  </section>`;
  const room = practice({
    key: saved.key || 'G', prog: saved.prog || 'I-V-vi-IV', bpm: saved.bpm || 80,
    view: saved.view || (store.settings.improv.scaleView === 'auto' ? 'penta+' : store.settings.improv.scaleView), shapes: saved.shapes || 'off', demo: null, window: false, jam: true,
    style: saved.style || 'auto',
    onChange: (u) => session.set('jam', { key: u.key, prog: u.prog, bpm: u.bpm, view: u.view, shapes: u.shapes, style: u.style }),
  });
  cleanup = room.mount($view.querySelector('.lesson'));
}
