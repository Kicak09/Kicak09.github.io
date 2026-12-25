// audioView.js — ekran „Rozpoznaj z audio (MP3)” z podglądem akordów, sekcji,
// transkrypcją tekstu (Whisper AI + dyktowanie + ręczna edycja), tabulaturą gitary/pianina oraz eksportem PDF/TXT.

import { analyzeAudioFile, pianoTabSVG, pianoPartToText } from './audioAnalyze.js';
import {
  WHISPER_MODELS, defaultWhisperModel, transcribeAudioWhisper, alignChunksToSections, distributeChordsOverLyrics, startDictation,
} from './lyricsTranscribe.js';
import { buildFullArrangementText, exportFullArrangementPdf, downloadBlob } from './songExport.js';
import { store, TUNINGS, MY_BOOK } from './store.js';
import { formatChord, formatKey, chordTones, keyPrefersFlats } from '../src/lib/chordTools.js';
import { guitarChord, chordBoxSVG, pianoChordSVG } from './chords.js';
import { stringMidis, noteLabel, pianoVoicing } from './instruments.js';
import { tabSVG, partToText } from './parts.js';
import { slugify } from './songText.js';
import { Player, previewNotes } from './audio.js';
import { UI } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cleanupAudio = null;
// Błąd programu (nie komunikat dla użytkownika): dopisz miejsce, żeby dało się go szybko naprawić
function errWhere(e) {
  if (!(e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError)) return '';
  const m = String(e.stack || '').match(/([A-Za-z0-9_-]+\.(?:js|mjs|html)):(\d+)(?::\d+)?/);
  return m ? ` (miejsce: ${m[1]}:${m[2]})` : '';
}

export function leaveAudio() { cleanupAudio?.(); cleanupAudio = null; }

export function viewAudio($view, bookArg, { toast }) {
  leaveAudio();
  const targetBook = bookArg && store.getBook(bookArg) ? bookArg : MY_BOOK;
  const st = store.settings;
  let result = null;
  let objectUrl = null;
  let fileObj = null;
  let mode = 'full';
  let targetInst = 'both';
  let activeSec = 0;
  let tabInst = st.instrument === 'piano' ? 'piano' : 'guitar';
  let chordInst = st.instrument === 'piano' ? 'piano' : 'guitar';
  let pastedText = ''; let pasteOpen = false; let abortCtl = null;
  let sectionLyrics = []; // edytowalny tekst (wieloliniowy string) dla każdej sekcji
  let stopDict = null;
  let dictTargetSec = 0;
  const player = new Player();

  cleanupAudio = () => {
    abortCtl?.abort(); // wyjście z widoku przerywa spisywanie
    player.stop();
    stopDict?.(); stopDict = null;
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  };

  $view.innerHTML = `
  <section class="audio-view">
    <header class="lib-head">
      <a href="${bookArg ? `#/book/${encodeURIComponent(targetBook)}` : '#/'}" class="btn ghost back" aria-label="Wróć">←</a>
      <div class="lib-title">
        <h1>Utwór z nagrania</h1>
        <span class="muted">Akordy, tonacja i tempo z pliku MP3</span>
      </div>
    </header>

    <div class="card au-upload" id="au-drop">
      <div class="au-opts">
        <div class="au-opt">
          <label>Instrument</label>
          <div class="seg small" id="au-inst">
            <button data-v="both" class="on">Gitara i pianino</button>
            <button data-v="guitar">Gitara</button>
            <button data-v="piano">Pianino</button>
          </div>
        </div>
        <div class="au-opt">
          <label>Akordy</label>
          <div class="seg small" id="au-mode">
            <button data-v="full" class="on" title="Z septymami, sus i basem">Pełne</button>
            <button data-v="simple" title="Tylko dur i moll">Proste</button>
          </div>
        </div>
      </div>
      <div class="au-pick">
        <label class="btn primary big">Wybierz plik MP3
          <input type="file" id="au-file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac" hidden>
        </label>
        <span class="muted small au-note">Plik nie opuszcza urządzenia.</span>
        <span class="au-fname" id="au-fname"></span>
      </div>
      <div class="au-prog" id="au-prog" hidden>
        <div class="au-prog-top"><span id="au-prog-lbl">Dekodowanie…</span><b id="au-prog-pct">0%</b></div>
        <div class="progress"><i id="au-prog-bar" style="width:0%"></i></div>
      </div>
      <div id="au-err" class="au-err" hidden></div>
      <ul class="au-gets" aria-label="Co dostaniesz">
        <li><b>Tonacja i tempo</b><span>Z metrum i liczbą taktów</span></li>
        <li><b>Akordy w taktach</b><span>Podzielone na zwrotki i refreny</span></li>
        <li><b>Improwizacja</b><span>Skala i podpowiedzi w widoku utworu</span></li>
        <li><b>Zapis i eksport</b><span>Do śpiewnika, PDF albo TXT</span></li>
      </ul>
      <p class="au-drop-hint">Możesz też przeciągnąć plik na to pole.</p>
    </div>

    <div id="au-res"></div>
  </section>`;

  const progEl = document.getElementById('au-prog');
  const progLbl = document.getElementById('au-prog-lbl');
  const progPct = document.getElementById('au-prog-pct');
  const progBar = document.getElementById('au-prog-bar');
  const errEl = document.getElementById('au-err');
  const resEl = document.getElementById('au-res');

  const runAnalysis = async (f) => {
    if (!f) return;
    fileObj = f;
    player.stop();
    stopDict?.(); stopDict = null;
    errEl.hidden = true;
    progEl.hidden = false;
    progLbl.textContent = 'Dekodowanie pliku audio…';
    progPct.textContent = '2%';
    progBar.style.width = '2%';

    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(f);

    try {
      result = await analyzeAudioFile(f, {
        mode,
        instrument: targetInst,
        tuning: st.guitar.tuning,
        frets: Math.max(12, st.guitar.frets),
        onProgress: (pct, label) => {
          progLbl.textContent = label;
          progPct.textContent = `${pct}%`;
          progBar.style.width = `${pct}%`;
        },
      });
      activeSec = 0;
      dictTargetSec = 0;
      sectionLyrics = result.song.sections.map(() => '');
      if (targetInst === 'guitar') { tabInst = 'guitar'; chordInst = 'guitar'; }
      else if (targetInst === 'piano') { tabInst = 'piano'; chordInst = 'piano'; }
      progEl.hidden = true;
      $view.querySelector('.audio-view')?.classList.add('has-res');
      const pick = $view.querySelector('.au-pick .btn');
      if (pick?.firstChild) pick.firstChild.textContent = 'Inne nagranie';
      const nm = document.getElementById('au-fname'); if (nm) nm.textContent = f.name;
      drawResult();
    } catch (e) {
      progEl.hidden = true;
      errEl.hidden = false;
      errEl.textContent = `Nie udało się odczytać nagrania. ${e?.message || e}${errWhere(e)}`;
    }
  };

  document.getElementById('au-file').onchange = (e) => {
    const f = e.target.files[0];
    if (f) runAnalysis(f);
  };
  const drop = document.getElementById('au-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) runAnalysis(f);
  });

  document.getElementById('au-inst').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    targetInst = b.dataset.v;
    document.querySelectorAll('#au-inst button').forEach((x) => x.classList.toggle('on', x === b));
    if (fileObj) runAnalysis(fileObj);
  };
  document.getElementById('au-mode').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    mode = b.dataset.v;
    document.querySelectorAll('#au-mode button').forEach((x) => x.classList.toggle('on', x === b));
    if (fileObj) runAnalysis(fileObj);
  };

  /** Buduje aktualny obiekt utworu z edytowanych pól (tytuł, dział, BPM oraz tekst każdej sekcji). */
  function buildCurrentSong() {
    const song = structuredClone(result.song);
    const titleEl = document.getElementById('au-title');
    if (titleEl) song.title = titleEl.value.trim() || result.song.title;
    const artist = document.getElementById('au-artist')?.value.trim() || '';
    song.artist = artist || null;
    const cat = document.getElementById('au-cat')?.value.trim() || '';
    if (cat) song.category = cat; else delete song.category;
    const bpmVal = Number(document.getElementById('au-bpm')?.value);
    if (Number.isFinite(bpmVal) && bpmVal >= 40 && bpmVal <= 240) song.bpm = bpmVal;
    song.sections.forEach((sec, idx) => {
      const txt = (sectionLyrics[idx] || '').trim();
      if (txt) {
        sec.lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      } else {
        delete sec.lines;
      }
    });
    return song;
  }

  function chordBoxHTML(ch, inst) {
    const cfg = store.settings.chord;
    const key = result.key;
    const disp = formatChord(ch, cfg, key);
    let info;
    try { info = chordTones(ch, keyPrefersFlats(key)); } catch { return ''; }
    if (!info?.tones?.length) return '';
    if (inst === 'guitar') {
      const open = stringMidis(TUNINGS[st.guitar.tuning]?.notes || TUNINGS.standard.notes);
      const shape = guitarChord(info, open, { frets: Math.max(12, st.guitar.frets) });
      const play = shape ? shape.frets.map((f, i) => (f < 0 ? null : open[i] + f)).filter((m) => m !== null) : [];
      const svg = chordBoxSVG({ name: disp, open, shape, leftHanded: st.guitar.leftHanded, small: true, capo: 0, noteName: (pc) => noteLabel(['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][pc], cfg, 'notes') });
      return `<button class="au-cbox" data-play="${play.join(',')}" title="Dotknij, żeby usłyszeć ${esc(disp)}"><b>${esc(disp)}</b>${svg}</button>`;
    }
    const v = pianoVoicing(info, null, {});
    const play = v ? [v.bass, ...v.notes].filter((m) => m != null) : [];
    const svg = pianoChordSVG({ name: disp, bass: v?.bass, notes: v?.notes || [], small: true, noteName: (pc) => noteLabel(['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][pc], cfg, 'notes') });
    return `<button class="au-cbox piano" data-play="${play.join(',')}" title="Dotknij, żeby usłyszeć ${esc(disp)}"><b>${esc(disp)}</b>${svg}</button>`;
  }

  function playSectionPreview(sIdx) {
    if (!result) return;
    if (player.playing) { player.stop(); updatePlayBtn(false); return; }
    const sec = result.song.sections[sIdx];
    const gp = result.guitarParts[sIdx];
    const pp = result.pianoParts[sIdx];
    const beatsPerBar = result.timeSignature === '3/4' ? 3 : result.timeSignature === '6/8' ? 6 : 4;
    const barTokens = (sec.bars || sec.chords.join(' ')).split('|').map((b) => b.trim()).filter(Boolean);
    const steps = [];
    barTokens.forEach((bt, bIdx) => {
      const chs = bt.split(/\s+/).filter(Boolean);
      const base = Math.floor(beatsPerBar / chs.length);
      chs.forEach((ch, j) => {
        const d = Math.max(1, base + (j === 0 ? beatsPerBar - base * chs.length : 0));
        steps.push({ chord: ch, beats: d, barStart: j === 0, bar: bIdx });
      });
    });
    const leadNotes = tabInst === 'piano' && pp
      ? pp.right.map((n) => ({ beat: n.t, dur: n.d, midis: [n.m] }))
      : (gp?.part?.notes || []).map((n) => ({ beat: n.t, dur: n.d, midis: [n.m] }));

    let i = 0;
    updatePlayBtn(true);
    player.start({
      bpm: Number(document.getElementById('au-bpm')?.value) || result.bpm || 90,
      timeSignature: result.timeSignature,
      options: {
        volume: store.settings.practice.volume,
        instrument: tabInst,
        backing: {},
        countIn: false,
      },
      nextStep: () => (i < steps.length ? { s: sIdx, c: i, ...steps[i++] } : null),
      getChord: (step) => {
        const t = chordTones(step.chord, keyPrefersFlats(result.key));
        return { tones: t.tones, bass: t.bass || t.root, level: 2, sectionStart: step.c === 0 };
      },
      getMelody: (from, to) => leadNotes.filter((n) => n.beat >= from && n.beat < to),
      onEnd: () => updatePlayBtn(false),
    });
  }

  function updatePlayBtn(on) {
    const b = document.getElementById('au-play-sec');
    if (b) b.innerHTML = on ? `${UI.stop} Stop` : `${UI.play} Posłuchaj`;
  }

  /** Nazwy sekcji do przycisków: powtórzona nazwa dostaje numer (Refren, Refren 2). */
  function secLabels() {
    const seen = new Map();
    return result.song.sections.map((s) => {
      const n = (seen.get(s.name) || 0) + 1; seen.set(s.name, n);
      return `${s.name}${n > 1 ? ` ${n}` : ''}${s.repeat > 1 ? ` ×${s.repeat}` : ''}`;
    });
  }

  function drawTabArea() {
    const box = document.getElementById('au-tab-box');
    if (!box) return;
    if (!box || !result) return;
    const sec = result.song.sections[activeSec];
    const gp = result.guitarParts[activeSec];
    const pp = result.pianoParts[activeSec];
    const cfg = store.settings.chord;
    const cn = sec.chords.map((c) => formatChord(c, cfg, result.key));

    let body = '';
    let copyTxt = '';
    const both = gp?.part?.notes?.length && pp;
    if (both) {
      body = `<h3 class="au-mel-h">Gitara</h3><div class="au-tab-scroll" tabindex="0" aria-label="Tabulatura, przewijana w bok">${tabSVG(gp.part, gp.ctx, { width: Math.max(560, box.clientWidth - 8), gap: 22, chordNames: cn, scale: innerWidth < 700 ? 1 : 0.8 })}</div>
        <h3 class="au-mel-h">Pianino</h3><div class="au-tab-scroll" tabindex="0" aria-label="Zapis pianina, przewijany w bok">${pianoTabSVG(pp, { width: Math.max(560, box.clientWidth - 32), chordSettings: cfg, key: result.key })}</div>`;
      copyTxt = tabInst === 'piano' ? pianoPartToText(pp) : partToText(gp.part, gp.ctx, TUNINGS[st.guitar.tuning]?.notes || TUNINGS.standard.notes);
    } else if (tabInst === 'guitar' && gp) {
      const hasNotes = gp.part.notes.length > 0;
      body = hasNotes
        ? `<div class="au-tab-scroll" tabindex="0" aria-label="Tabulatura, przewijana w bok">${tabSVG(gp.part, gp.ctx, { width: Math.max(560, box.clientWidth - 8), gap: 22, chordNames: cn, scale: innerWidth < 700 ? 1 : 0.8 })}</div>`
        : '<p class="muted small">W tej sekcji nie słychać wyraźnej melodii.</p>';
      copyTxt = partToText(gp.part, gp.ctx, TUNINGS[st.guitar.tuning]?.notes || TUNINGS.standard.notes);
    } else if (tabInst === 'piano' && pp) {
      body = `<div class="au-tab-scroll" tabindex="0" aria-label="Zapis pianina, przewijany w bok">${pianoTabSVG(pp, { width: Math.max(560, box.clientWidth - 32), chordSettings: cfg, key: result.key })}</div>`;
      copyTxt = pianoPartToText(pp);
    } else {
      body = '<p class="muted small">Wybierz instrument.</p>';
    }

    box.innerHTML = `
      <div class="au-tab-head">
        <div class="au-sec-pills">${secLabels().map((l, idx) => `<button class="chip sm ${idx === activeSec ? 'on' : ''}" data-asec="${idx}">${esc(l)}</button>`).join('')}</div>
        <div class="au-tab-acts">
          ${result.guitarParts[activeSec] && result.pianoParts[activeSec] ? `<div class="seg small" id="au-tab-inst" aria-label="Odsłuch i kopiowanie">
            <button data-ti="guitar" class="${tabInst === 'guitar' ? 'on' : ''}">Gitara</button>
            <button data-ti="piano" class="${tabInst === 'piano' ? 'on' : ''}">Pianino</button>
          </div>` : ''}
          <button class="btn small" id="au-play-sec">${player.playing ? `${UI.stop} Stop` : `${UI.play} Posłuchaj`}</button>
          ${copyTxt ? '<button class="btn small ghost" id="au-copy-tab">Kopiuj</button>' : ''}
        </div>
      </div>
      ${body}`;
    // Zapis zachowuje czytelną wielkość (napisy ≥ 12 px) i przewija się w bok zamiast się kurczyć
    const sc = 1.15;
    box.querySelectorAll('.au-tab-scroll svg').forEach((svg) => {
      const vb = svg.viewBox?.baseVal; if (!vb?.width) return;
      const w = Math.max(svg.parentElement.clientWidth, Math.round(vb.width * sc));
      Object.assign(svg.style, { width: `${w}px`, minWidth: `${w}px`, maxWidth: 'none', height: `${Math.round(vb.height * (w / vb.width))}px` });
    });

    box.querySelectorAll('[data-asec]').forEach((b) => {
      b.onclick = () => { player.stop(); activeSec = Number(b.dataset.asec); drawTabArea(); };
    });
    box.querySelector('#au-tab-inst')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ti]'); if (!b) return;
      player.stop(); tabInst = b.dataset.ti; drawTabArea();
    });
    box.querySelector('#au-play-sec').onclick = () => playSectionPreview(activeSec);
    box.querySelector('#au-copy-tab')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(copyTxt); toast('Skopiowano.'); }
      catch { toast('Nie udało się skopiować do schowka.'); }
    });
  }

  // Niepewne akordy: pewność sieci poniżej progu → znak zapytania i podpowiedzi 2–3 innych akordów
  const UNSURE = 0.4;
  function sureLabel() {
    const all = (result.sectionBars || []).flatMap((bars) => bars.flatMap((b) => b.conf.map((c, j) => c >= UNSURE || !b.alts[j]?.length)));
    if (!all.length) return result.alternativeKeys?.[0] ? `Albo ${formatKey(result.alternativeKeys[0], store.settings.chord)}` : '';
    const pct = Math.round((all.filter(Boolean).length / all.length) * 100);
    return `Pewne akordy: ${pct}%`;
  }
  function hasUnsure() {
    return (result.sectionBars || []).some((bars) => bars?.some((b) => b.conf.some((c, j) => c < UNSURE && b.alts[j]?.length)));
  }
  function barsHTML(idx, sec) {
    const info = result.sectionBars?.[idx];
    if (!info) return `<code>${esc(sec.bars || sec.chords.join(' '))}</code>`;
    const cfg = store.settings.chord;
    return `<span class="au-bars">${info.map((b, bi) => `<span class="au-bar">${b.chords.map((ch, j) => {
      const unsure = b.conf[j] < UNSURE && b.alts[j]?.length;
      const disp = esc(formatChord(ch, cfg, result.key));
      return unsure
        ? `<button class="au-ch unsure" data-uc="${idx},${bi},${j}" aria-label="Niepewny akord ${disp}, wybierz inny">${disp}?</button>`
        : `<span class="au-ch">${disp}</span>`;
    }).join('')}</span>`).join('')}</span>`;
  }
  function applyBarInfo(idx) {
    const info = result.sectionBars[idx]; const sec = result.song.sections[idx];
    sec.bars = `| ${info.map((b) => b.chords.join(' ')).join(' | ')} |`;
    sec.chords = info.flatMap((b) => b.chords);
    if (result.guitarParts[idx]) result.guitarParts[idx].ctx.chords = sec.chords;
  }
  function openChordPicker(btn) {
    document.querySelector('.au-chpick')?.remove();
    const [idx, bi, j] = btn.dataset.uc.split(',').map(Number);
    const b = result.sectionBars[idx][bi];
    const cfg = store.settings.chord;
    const opts = [b.chords[j], ...b.alts[j].filter((x) => x && x !== b.chords[j])];
    const pop = document.createElement('div');
    pop.className = 'au-chpick'; pop.setAttribute('role', 'menu');
    pop.innerHTML = `<small>Który akord?</small><div>${opts.map((o, k) => `<button role="menuitem" data-o="${esc(o)}" class="${k === 0 ? 'on' : ''}">${esc(formatChord(o, cfg, result.key))}</button>`).join('')}</div>`;
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    pop.style.top = `${r.bottom + 6 + scrollY}px`;
    const close = (e) => { if (!pop.contains(e.target) && e.target !== btn) { pop.remove(); document.removeEventListener('pointerdown', close, true); } };
    setTimeout(() => document.addEventListener('pointerdown', close, true));
    pop.querySelectorAll('button').forEach((ob) => ob.addEventListener('click', () => {
      const ch = ob.dataset.o;
      b.chords[j] = ch; b.conf[j] = 1;
      applyBarInfo(idx);
      // dźwięk wybranego akordu – łatwiej porównać ze słuchu
      try {
        const v = pianoVoicing(chordTones(ch, keyPrefersFlats(result.key)), null, {});
        const ms = v ? [v.bass, ...v.notes].filter((m) => m != null) : [];
        if (ms.length) previewNotes(ms, store.settings.practice.volume, 'piano');
      } catch { /* bez dźwięku */ }
      const sh = btn.closest('.au-lyr-sh');
      const tmp = document.createElement('div'); tmp.innerHTML = barsHTML(idx, result.song.sections[idx]);
      sh.querySelector('.au-bars').replaceWith(tmp.firstElementChild);
      pop.remove(); document.removeEventListener('pointerdown', close, true);
      if (!hasUnsure()) document.querySelector('.au-unsure-note')?.remove();
    }));
    pop.querySelector('button')?.focus();
  }

  function syncLyricsInputs() {
    resEl.querySelectorAll('[data-lsec-ed]').forEach((ta) => {
      const idx = Number(ta.dataset.lsecEd);
      ta.value = sectionLyrics[idx] || '';
    });
  }

  function drawResult() {
    if (!result) return;
    const cfg = store.settings.chord;
    const books = store.books();
    const durMin = Math.floor(result.durationSec / 60);
    const durSec = String(Math.round(result.durationSec % 60)).padStart(2, '0');
    const hasGuitarParts = Object.values(result.guitarParts).some((g) => g?.part?.notes?.length);
    const hasMelody = Object.keys(result.guitarParts).length + Object.keys(result.pianoParts).length > 0;
    const existingCats = [...new Set(store.allSongs().map((s) => s.category).filter(Boolean))];

    resEl.innerHTML = `
      <div class="card au-summary">
        <div class="au-stats">
          <div class="au-stat"><small>Tonacja</small><strong>${esc(formatKey(result.key, cfg))}</strong><span>${sureLabel()}</span></div>
          <div class="au-stat"><small>Tempo</small><strong>${result.bpm} BPM, ${esc(result.timeSignature)}</strong><span>${result.barCount} taktów, ${durMin}:${durSec}</span></div>
          <div class="au-stat"><small>Strój</small><strong>${Math.abs(result.tuningCents) >= 10 ? `${result.tuningCents > 0 ? '+' : ''}${result.tuningCents} ct` : '440 Hz'}</strong><span>${result.suggestedCapo ? `Na gitarze łatwiej z capo ${result.suggestedCapo.capo}` : 'Gitara bez capo'}</span></div>
        </div>
        ${objectUrl ? `<audio class="au-player" controls src="${objectUrl}"></audio>` : ''}
      </div>

      <div class="card">
        <div class="au-card-h">
          <h2>Akordy</h2>
          <div class="seg small" id="au-ch-inst">
            <button data-ci="guitar" class="${chordInst === 'guitar' ? 'on' : ''}">Gitara</button>
            <button data-ci="piano" class="${chordInst === 'piano' ? 'on' : ''}">Pianino</button>
          </div>
        </div>
                <div class="au-cboxes" id="au-cboxes">${result.mainChords.slice(0, 6).map((x) => chordBoxHTML(x.chord, chordInst)).join('')}</div>
      </div>

      <div class="card au-lyrics-card">
        <div class="au-card-h">
          <h2>Sekcje i tekst</h2>
        </div>
        <p class="muted small">Tekst możesz wpisać, podyktować albo spisać z nagrania. Spisywanie za pierwszym razem pobiera wybrany model i wymaga internetu. Najlepszy model najlepiej działa na komputerze. Oddzielenie głosu od instrumentów (33 MB) daje mniej błędów. Bez karty graficznej w przeglądarce trwa kilka razy dłużej niż nagranie.</p>
        <div class="au-tr-bar">
          <select id="au-tr-model" aria-label="Model transkrypcji">${WHISPER_MODELS.map((m) => `<option value="${esc(m.id)}"${m.id === defaultWhisperModel() ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
          <select id="au-tr-lang" aria-label="Język wokalu">
            <option value="polish" selected>Polski</option>
            <option value="english">Angielski</option>
            <option value="ukrainian">Ukraiński</option>
          </select>
          <label class="au-tr-sep" title="${globalThis.navigator?.gpu ? '' : 'Bez karty graficznej w przeglądarce oddzielanie trwa kilka razy dłużej niż nagranie.'}"><input type="checkbox" id="au-tr-sep"${globalThis.navigator?.gpu ? ' checked' : ''}> Oddziel głos</label>
          <button class="btn primary small" id="au-tr-go">Spisz tekst</button>
          <button class="btn small" id="au-have" aria-expanded="${pasteOpen}">Mam tekst</button>
          <button class="btn small" id="au-dict" title="Dyktuj tekst do zaznaczonej sekcji">Dyktuj</button>
          <button class="btn small" id="au-fit-ch" title="Rozkłada akordy sekcji nad wersami tekstu">Wstaw akordy</button>
        </div>
        <div class="au-paste" id="au-paste-box"${pasteOpen ? '' : ' hidden'}>
          <label for="au-paste" class="au-paste-h">Wklej cały tekst piosenki</label>
          <textarea id="au-paste" rows="8" placeholder="Tekst w kolejności śpiewania. Nagłówki typu Refren: zostaną pominięte.">${esc(pastedText)}</textarea>
          <div class="au-paste-row">
            <button class="btn primary small" id="au-align-go">Dopasuj do nagrania</button>
            <span class="muted small">Język rozpozna sam. Akordy staną nad słowami, przy których zmienia się harmonia. Trwa kilka minut, za pierwszym razem pobiera około 1 GB modeli.</span>
          </div>
        </div>
        <div class="au-prog" id="au-tr-prog" hidden>
          <div class="au-prog-top"><span id="au-tr-lbl">Przygotowanie…</span><b id="au-tr-pct">0%</b></div>
          <div class="progress"><i id="au-tr-bar" style="width:0%"></i></div>
          <div class="au-prog-act"><button class="btn small" id="au-tr-stop">Zatrzymaj</button></div>
        </div>
        <div id="au-tr-msg" class="au-tr-msg" hidden></div>
        ${hasUnsure() ? '<p class="au-unsure-note"><span class="au-ch unsure" aria-hidden="true">G?</span>Akordy ze znakiem zapytania są niepewne. Dotknij, żeby wybrać inny.</p>' : ''}
        <div class="au-lyr-grid">
          ${result.song.sections.map((sec, idx) => `<div class="au-lyr-sec">
            <div class="au-lyr-sh"><strong>${esc(secLabels()[idx])}</strong>${barsHTML(idx, sec)}</div>
            <textarea class="au-lyr-ta" data-lsec-ed="${idx}" rows="3" placeholder="Tekst: ${esc(sec.name)}">${esc(sectionLyrics[idx] || '')}</textarea>
          </div>`).join('')}
        </div>
      </div>

      ${hasMelody ? `<div class="card">
        <div class="au-card-h">
          <h2>Melodia</h2>
        </div>
        <div id="au-tab-box"></div>
      </div>` : ''}

      <div class="card au-save">
        <h2>Zapisz utwór</h2>
        <div class="au-form">
          <label>Tytuł <input type="text" id="au-title" value="${esc(result.song.title)}"></label>
          <label>Wykonawca <input type="text" id="au-artist" placeholder="Opcjonalnie"></label>
          <label>Dział <input type="text" id="au-cat" list="au-cat-list" placeholder="Opcjonalnie">
            <datalist id="au-cat-list">${existingCats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label>Śpiewnik <select id="au-book">${books.map((b) => `<option value="${esc(b.id)}" ${b.id === targetBook ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
          <label>Tempo <input type="number" id="au-bpm" min="40" max="220" value="${result.bpm}"></label>
        </div>
        ${hasGuitarParts ? `<label class="check au-save-parts"><input type="checkbox" id="au-keep-parts" checked> Zapisz melodię jako partię 2. gitary</label>` : ''}
        <div class="btn-row">
          <button class="btn primary" id="au-save-go">Zapisz i graj</button>
          <button class="btn" id="au-save-edit">Zapisz i edytuj</button>
          <button class="btn" id="au-exp-pdf">Pobierz PDF</button>
          <button class="btn" id="au-exp-txt">Pobierz TXT</button>
        </div>
      </div>`;

    document.getElementById('au-ch-inst').onclick = (e) => {
      const b = e.target.closest('[data-ci]'); if (!b) return;
      chordInst = b.dataset.ci;
      document.querySelectorAll('#au-ch-inst button').forEach((x) => x.classList.toggle('on', x === b));
      document.getElementById('au-cboxes').innerHTML = result.mainChords.slice(0, 6).map((x) => chordBoxHTML(x.chord, chordInst)).join('');
    };
    document.getElementById('au-cboxes').onclick = (e) => {
      const b = e.target.closest('[data-play]'); if (!b) return;
      const ms = b.dataset.play.split(',').map(Number).filter(Number.isFinite);
      if (ms.length) previewNotes(ms, store.settings.practice.volume, chordInst);
    };

    // Edycja pól tekstu per sekcja
    resEl.querySelectorAll('[data-lsec-ed]').forEach((ta) => {
      const idx = Number(ta.dataset.lsecEd);
      ta.addEventListener('focus', () => { dictTargetSec = idx; });
      ta.addEventListener('input', () => { sectionLyrics[idx] = ta.value; });
    });

    // Transkrypcja tekstu z MP3 (Whisper AI)
    const trBtn = document.getElementById('au-tr-go');
    const trProg = document.getElementById('au-tr-prog');
    const trLbl = document.getElementById('au-tr-lbl');
    const trPct = document.getElementById('au-tr-pct');
    const trBar = document.getElementById('au-tr-bar');
    const trMsg = document.getElementById('au-tr-msg');

    const trStop = document.getElementById('au-tr-stop');
    trStop.onclick = () => { abortCtl?.abort(); trStop.disabled = true; trLbl.textContent = 'Zatrzymywanie…'; };
    const startJob = () => { abortCtl = new AbortController(); trStop.disabled = false; return abortCtl.signal; };
    const stoppedMsg = (err) => {
      if (err?.name !== 'AbortError') return false;
      trMsg.hidden = false; trMsg.className = 'au-tr-msg warn'; trMsg.textContent = 'Zatrzymano. Tekst w sekcjach został bez zmian.';
      return true;
    };

    trBtn.onclick = async () => {
      if (!result?.channels) { toast('Najpierw wybierz nagranie.'); return; }
      const signal = startJob();
      trBtn.disabled = true;
      trMsg.hidden = true;
      trProg.hidden = false;
      trLbl.textContent = 'Uruchamianie…';
      trPct.textContent = '2%';
      trBar.style.width = '2%';
      try {
        const modelId = document.getElementById('au-tr-model').value;
        const language = document.getElementById('au-tr-lang').value;
        const tr = await transcribeAudioWhisper(result.channels, result.sampleRate, {
          modelId,
          language,
          phrases: store.allSongs().map((x) => x.title).filter(Boolean),
          separate: document.getElementById('au-tr-sep')?.checked,
          signal,
          onProgress: (pct, lbl) => {
            trLbl.textContent = lbl;
            trPct.textContent = `${pct}%`;
            trBar.style.width = `${pct}%`;
          },
        });
        const aligned = alignChunksToSections(tr.chunks, result.sectionTiming || [], result.chordEvents || []);
        const totalLines = aligned.reduce((a, x) => a + x.length, 0);
        if (totalLines) {
          sectionLyrics = aligned.map((lines) => lines.join('\n'));
          syncLyricsInputs();
          trMsg.hidden = false;
          trMsg.className = 'au-tr-msg ok';
          trMsg.textContent = `Spisano ${totalLines} wersów z akordami. Sprawdź tekst przed zapisem.`;
        } else {
          trMsg.hidden = false;
          trMsg.className = 'au-tr-msg warn';
          trMsg.textContent = 'Nie słychać wyraźnego śpiewu. Wpisz tekst w polach sekcji.';
        }
      } catch (err) {
        if (stoppedMsg(err)) return;
        trMsg.hidden = false;
        trMsg.className = 'au-tr-msg err';
        trMsg.textContent = `${err?.message || err}${errWhere(err)} Tekst możesz wpisać ręcznie.`;
      } finally {
        trProg.hidden = true;
        trBtn.disabled = false;
      }
    };

    document.getElementById('au-have').onclick = () => {
      pasteOpen = !pasteOpen;
      document.getElementById('au-paste-box').hidden = !pasteOpen;
      document.getElementById('au-have').setAttribute('aria-expanded', String(pasteOpen));
      if (pasteOpen) document.getElementById('au-paste').focus();
    };
    document.getElementById('au-paste').oninput = (e) => { pastedText = e.target.value; };
    const alBtn = document.getElementById('au-align-go');
    alBtn.onclick = async () => {
      if (!result?.channels) { toast('Najpierw wybierz nagranie.'); return; }
      if (!pastedText.trim()) { toast('Wklej tekst piosenki.'); return; }
      const signal = startJob();
      alBtn.disabled = true; trBtn.disabled = true;
      trMsg.hidden = true; trProg.hidden = false;
      trLbl.textContent = 'Uruchamianie…'; trPct.textContent = '1%'; trBar.style.width = '1%';
      try {
        const { alignPastedLyrics } = await import('./lyricsAlign.js');
        const r = await alignPastedLyrics(result.channels, result.sampleRate, pastedText, {
          language: 'auto', // język wynika z wklejonego tekstu
          separate: document.getElementById('au-tr-sep')?.checked,
          sectionTiming: result.sectionTiming || [],
          chordEvents: result.chordEvents || [],
          barTiming: result.barTiming || null,
          signal,
          onProgress: (pct, lbl) => { trLbl.textContent = lbl; trPct.textContent = `${pct}%`; trBar.style.width = `${pct}%`; },
        });
        globalThis.__lastAlign = r;
        const n = r.perSection.reduce((a, x) => a + x.length, 0);
        if (r.sections?.length >= 2) {
          // sekcje według tekstu: zwrotki, refren, bridge w czasie śpiewu, akordy z taktów nagrania
          result.song.sections = r.sections.map((x) => ({ name: x.name, repeat: 1, chords: x.chords, bars: x.bars }));
          result.sectionBars = r.sections.map((x) => x.barInfo);
          result.sectionTiming = r.sections.map((x) => ({ name: x.name, startSec: x.startSec, endSec: x.endSec, chords: x.chords }));
          result.guitarParts = {}; result.pianoParts = {};
          sectionLyrics = r.sections.map((x) => x.lines.join('\n'));
          activeSec = 0;
          drawResult();
          const m2 = document.getElementById('au-tr-msg');
          if (m2) {
            const kinds = [...new Set(r.structure.map((x) => x.replace(/ \d+$/, '')))].map((x) => x.toLowerCase());
            m2.hidden = false; m2.className = 'au-tr-msg ok';
            m2.textContent = `Ułożono ${r.sections.length} sekcji według tekstu (${kinds.join(', ')}). Akordy stoją nad słowami według nagrania.`;
          }
          return;
        }
        sectionLyrics = r.perSection.map((lines) => lines.join('\n'));
        syncLyricsInputs();
        trMsg.hidden = false;
        if (r.matched < 0.25) {
          trMsg.className = 'au-tr-msg warn';
          trMsg.textContent = `Rozpoznano tylko ${Math.round(r.matched * 100)}% słów. Sprawdź, czy tekst pasuje do nagrania.`;
        } else {
          trMsg.className = 'au-tr-msg ok';
          trMsg.textContent = `Dopasowano ${n} wersów (tekst ${({ english: 'angielski', ukrainian: 'ukraiński' })[r.language] || 'polski'}). Akordy stoją nad słowami według nagrania.`;
          const ls = document.getElementById('au-tr-lang'); if (ls) ls.value = r.language;
        }
        pasteOpen = false;
        document.getElementById('au-paste-box').hidden = true;
      } catch (err) {
        if (stoppedMsg(err)) return;
        trMsg.hidden = false; trMsg.className = 'au-tr-msg err';
        trMsg.textContent = `${err?.message || err}${errWhere(err)}`;
      } finally {
        trProg.hidden = true; alBtn.disabled = false; trBtn.disabled = false;
      }
    };

    // Dyktowanie przez mikrofon (Web Speech API)
    const dictBtn = document.getElementById('au-dict');
    dictBtn.onclick = () => {
      if (stopDict) {
        stopDict(); stopDict = null;
        dictBtn.classList.remove('on');
        dictBtn.textContent = 'Dyktuj';
        return;
      }
      const lang = ({ english: 'en-US', ukrainian: 'uk-UA' })[document.getElementById('au-tr-lang').value] || 'pl-PL';
      const base = sectionLyrics[dictTargetSec] || '';
      const stop = startDictation({
        lang,
        onText: (fin, interim) => {
          const joined = [base, fin, interim].filter(Boolean).join('\n');
          sectionLyrics[dictTargetSec] = joined;
          syncLyricsInputs();
        },
        onError: (msg) => {
          trMsg.hidden = false; trMsg.className = 'au-tr-msg err'; trMsg.textContent = msg;
          stopDict = null; dictBtn.classList.remove('on'); dictBtn.textContent = 'Dyktuj';
        },
        onEnd: () => {
          stopDict = null; dictBtn.classList.remove('on'); dictBtn.textContent = 'Dyktuj (mikrofon)';
        },
      });
      if (stop) {
        stopDict = stop;
        dictBtn.classList.add('on');
        dictBtn.textContent = `Zakończ: ${result.song.sections[dictTargetSec]?.name || 'sekcja'}`;
      }
    };

    // Automatyczne wstawienie akordów sekcji nad wklejonym czystym tekstem
    resEl.querySelector('.au-lyr-grid')?.addEventListener('click', (e) => {
      const ub = e.target.closest('[data-uc]');
      if (ub) openChordPicker(ub);
    });
    document.getElementById('au-fit-ch').onclick = () => {
      let changed = 0;
      result.song.sections.forEach((sec, idx) => {
        if (!sectionLyrics[idx]?.trim()) return;
        const lines = distributeChordsOverLyrics(sectionLyrics[idx], sec.chords);
        sectionLyrics[idx] = lines.join('\n');
        changed++;
      });
      syncLyricsInputs();
      toast(changed ? 'Wstawiono akordy nad tekstem.' : 'Najpierw wpisz tekst w sekcjach.');
    };

    // Eksport pełnego opracowania do PDF / TXT
    document.getElementById('au-exp-txt').onclick = async () => {
      const song = buildCurrentSong();
      const txt = buildFullArrangementText(song, {
        chordSettings: store.settings.chord,
        tuning: st.guitar.tuning,
        guitarParts: result.guitarParts,
        pianoParts: result.pianoParts,
        includeGuitar: targetInst !== 'piano',
        includePiano: targetInst !== 'guitar',
      });
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      await downloadBlob(blob, `${slugify(song.title)}-opracowanie.txt`, `${song.title} – opracowanie`);
      toast('Pobrano plik TXT.');
    };

    document.getElementById('au-exp-pdf').onclick = async () => {
      const btn = document.getElementById('au-exp-pdf');
      btn.disabled = true;
      btn.textContent = 'Tworzenie…';
      try {
        const song = buildCurrentSong();
        const blob = await exportFullArrangementPdf(song, {
          chordSettings: store.settings.chord,
          tuning: st.guitar.tuning,
          guitarParts: result.guitarParts,
          pianoParts: result.pianoParts,
          includeGuitar: targetInst !== 'piano',
          includePiano: targetInst !== 'guitar',
        });
        await downloadBlob(blob, `${slugify(song.title)}-opracowanie.pdf`, `${song.title} – opracowanie PDF`);
        toast('Pobrano plik PDF.');
      } catch (err) {
        toast(`Nie udało się wygenerować PDF: ${err?.message || err}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Pobierz PDF';
      }
    };

    const doSave = (openEditor = false) => {
      const song = buildCurrentSong();
      song.book = document.getElementById('au-book').value || MY_BOOK;
      const used = new Set(store.songIds());
      if (used.has(song.id)) song.id = `${song.id}-${Date.now().toString(36)}`;
      store.saveSong(song);
      if (document.getElementById('au-keep-parts')?.checked) {
        for (const [sIdx, gp] of Object.entries(result.guitarParts)) {
          if (gp?.part?.notes?.length) store.setPart(song.id, Number(sIdx), 'g2', gp.part);
        }
      }
      toast(`Zapisano „${song.title}” w „${store.getBook(song.book)?.name || 'Moje utwory'}”.`);
      location.hash = openEditor ? `#/edit/${encodeURIComponent(song.id)}` : `#/song/${encodeURIComponent(song.id)}`;
    };

    document.getElementById('au-save-go').onclick = () => doSave(false);
    document.getElementById('au-save-edit').onclick = () => doSave(true);
    drawTabArea();
  }
}
