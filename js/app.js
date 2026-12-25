// app.js — Improvizator: router, biblioteka, import, ustawienia, edytor

import { renderSong, formatChord, formatKey, transposeKey, CHORD_FORMAT_OPTIONS, chordTones } from '../src/lib/chordTools.js';
import { store, TUNINGS, MY_BOOK, session, LAYOUT_PRESETS } from './store.js';
import { songToText, textToSong } from './songText.js';
import { parseImport, normalizeSong, AI_PROMPT } from './importer.js';
import { parsePdfSongbook } from './pdfImport.js';
import { viewStage, leaveStage, SCALE_VIEWS, stageIntercept } from './stage.js';
import { HARMONY_MODES } from './harmony.js';
import { runTour, closeTour, libraryTourSteps, homeTourSteps } from './tour.js';
import { viewLearn, viewLesson, viewJam, leaveLearn } from './learn.js';
import { viewParts, leaveParts } from './partsView.js';
import { viewAudio, leaveAudio } from './audioView.js';
import { LESSONS } from './lessons.js';
import { ICONS, UI } from './icons.js';
import { coverHTML, coverOf, COVER_COLORS, COVER_NAMES } from './covers.js';
import { askConfirm, askText } from './dialog.js';
import { Player, configureSound } from './audio.js';
import { SAMPLE_VOICES, listPacks, savePack, setActive, deletePack } from './samples.js';
import { STYLES, LEAD_VOICES, COMP_VOICES } from './arranger.js';
import { progressionChords, parsePhrase, tonicMidi } from './lessons.js';
import { initWindowControls } from './windowControls.js';
import { landing, boxWindow } from './coach.js';
import { noteLabel } from './instruments.js';
import { transposeChord, scaleNotes, noteToPc } from '../src/lib/chordTools.js';

/** '' = przeglądarka/PWA, 'ios' = aplikacja Capacitor, 'desktop' = aplikacja Electron. */
export const PLATFORM = window.Capacitor?.isNativePlatform?.() ? 'ios' : (window.desktop || /Electron/.test(navigator.userAgent)) ? 'desktop' : '';
document.documentElement.dataset.platform = PLATFORM || 'web';

const APP_VERSION = '2.29.1';
const $view = document.getElementById('view');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
const chordCfg = () => store.settings.chord;

function toast(msg, action = null) {
  const el = document.getElementById('toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="btn small" id="toast-action">${esc(action.label)}</button>` : ''}`;
  el.hidden = false;
  if (action) document.getElementById('toast-action').onclick = () => { el.hidden = true; action.run(); };
  clearTimeout(toast.t);
  if (!action) toast.t = setTimeout(() => { el.hidden = true; }, 2500);
}

configureSound(() => ({ ...store.settings.sound, instrument: store.settings.instrument }));
window.addEventListener('improvizator:storage-full', () => toast('Brak miejsca na urządzeniu – nie udało się zapisać zmian.'));

function applyDisplaySettings() {
  const d = store.settings.display;
  document.documentElement.dataset.theme = d.theme;
  document.documentElement.style.setProperty('--font-scale', d.fontScale);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', d.theme === 'light' ? '#f4f1ea' : '#0e0d0c');
  themeButton();
}

/** Szybki przełącznik motywu: ☾ ciemny (scena) / ☀ jasny – w górnym pasku i w menu utworu. */
const MOON = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M16.5 12.25A7 7 0 0 1 7.75 3.5a7 7 0 1 0 8.75 8.75z"/></svg>';
const SUN = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><circle cx="10" cy="10" r="3.5"/><path d="M10 1.75v2M10 16.25v2M1.75 10h2M16.25 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4"/></svg>';
function themeButton() {
  const dark = store.settings.display.theme !== 'light';
  let b = document.getElementById('theme-btn');
  if (!b) {
    b = document.createElement('button');
    b.id = 'theme-btn'; b.className = 'btn ghost theme-btn';
    b.onclick = () => toggleTheme();
    document.getElementById('win-ctrl-top')?.before(b);
  }
  b.innerHTML = dark ? SUN : MOON;
  b.title = dark ? 'Przełącz na jasny motyw' : 'Przełącz na ciemny motyw';
  b.setAttribute('aria-label', b.title);
}
function toggleTheme() {
  store.setSetting('display.theme', store.settings.display.theme === 'light' ? 'dark' : 'light');
  applyDisplaySettings();
}
window.addEventListener('improvizator:theme', () => applyDisplaySettings());

function setNav(active) {
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === active));
}

/* ───────────── router ───────────── */

// Dokąd prowadzi „←” z utworu: ostatnia lista, z której go otwarto (start, wszystkie utwory, śpiewnik).
const backHref = () => session.get('back') || '#/';
const rememberBack = () => session.set('back', location.hash || '#/');

let settingsCleanup = null;
let scrollHintOff = null; // Start: wskazówka „niżej jest więcej” (scrollHint)
const SET_COLS_MQ = matchMedia('(min-width: 1500px)'); // Ustawienia: dwie kolumny działów (balanceSettings)
const chordOf = (ch) => { const t = chordTones(ch); return { tones: t.tones, bass: t.bass || t.root }; };

// „wstecz” w przeglądarce na scenie: najpierw zamyka otwarty panel, a w trakcie prowadzenia pyta przed wyjściem
let curHash = location.hash, passGuard = false;
// Błąd programu: krótki opis z miejscem w kodzie, żeby dało się go zgłosić i szybko naprawić
function errText(e) {
  const m = String(e?.stack || '').match(/([A-Za-z0-9_-]+\.(?:js|mjs|html)):(\d+)(?::\d+)?/);
  return `${e?.message || e}${m ? ` (miejsce: ${m[1]}:${m[2]})` : ''}`;
}
let lastErrAt = 0;
function reportError(e) {
  if (!e || e?.name === 'AbortError' || Date.now() - lastErrAt < 4000) return;
  lastErrAt = Date.now();
  console.error(e);
  try { toast(`Błąd: ${errText(e)}`); } catch { /* pomiń */ }
}
window.addEventListener('error', (ev) => { if (ev.error) reportError(ev.error); });
window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason));

async function guardedRoute() {
  const target = location.hash;
  if (!passGuard && target !== curHash) {
    let what = null; try { what = stageIntercept(); } catch (e) { reportError(e); }
    if (what) {
      passGuard = true; location.hash = curHash; // wróć na scenę (ten hashchange przejdzie bez routingu)
      if (what === 'following' && await askConfirm('Prowadzenie jest włączone. Wyjść z utworu i zatrzymać?', { title: 'Wyjść z utworu?', okLabel: 'Wyjdź' })) {
        passGuard = true; location.hash = target;
      }
      return;
    }
  }
  if (passGuard && location.hash === curHash) { passGuard = false; return; }
  passGuard = false;
  if (!/^#\/song\//.test(curHash)) scrollMem.set(curHash, window.scrollY); // powrót na listę – w to samo miejsce
  curHash = location.hash;
  try { route(); } catch (e) {
    reportError(e);
    $view.innerHTML = `<div class="card errors-card"><strong>Nie udało się otworzyć tej strony.</strong><p class="muted">${esc(errText(e))}</p><p><a class="btn" href="#/">Wróć na start</a></p></div>`;
  }
  const y = scrollMem.get(location.hash);
  if (y && /^(#\/?|#\/songs|#\/book\/.*)$/.test(location.hash || '#/')) requestAnimationFrame(() => window.scrollTo(0, y));
}
const scrollMem = new Map();

function route() {
  settingsCleanup?.(); settingsCleanup = null;
  scrollHintOff?.(); scrollHintOff = null;
  leaveStage();
  leaveParts();
  leaveLearn();
  leaveAudio();
  closeTour();
  const [, view, id, extra] = location.hash.replace(/^#\/?/, '#/').split('/');
  const arg = id ? decodeURIComponent(id) : null;
  // podstrony z własnym „wstecz” (Pracownia, edycja, wczytywanie, jam, lekcja): na telefonie bez górnego paska i dolnej nawigacji
  document.body.classList.toggle('sub-mode', ['parts', 'edit', 'new', 'import', 'jam', 'tworz'].includes(view) || (view === 'learn' && !!arg));
  applyDisplaySettings();
  window.scrollTo(0, 0);
  const TITLES = { parts: 'Pracownia partii', audio: 'Z nagrania', settings: 'Ustawienia', import: 'Wczytaj śpiewnik', edit: 'Edycja utworu', new: 'Nowy utwór', songs: 'Wszystkie utwory', book: 'Śpiewnik', learn: 'Nauka', jam: 'Jam w tonacji', tworz: 'Lekcja tworzenia' };
  document.title = view === 'song' && arg ? `${store.getSong(arg)?.title || 'Utwór'} – Improvizator` : TITLES[view] ? `${TITLES[view]} – Improvizator` : 'Improvizator';
  if (view === 'song' && arg) {
    store.touchRecent(arg);
    // #/song/<id>/<lekcja> – utwór otwarty z lekcji: baner z zadaniem i podkład od razu włączony
    const lesson = extra ? decodeURIComponent(extra) : null;
    return viewStage($view, arg, { lesson, backHref: lesson ? `#/learn/${encodeURIComponent(lesson)}` : backHref(), onEdit: (sid) => { location.hash = `#/edit/${encodeURIComponent(sid)}`; } });
  }
  if (view === 'tworz' && arg) { setNav('learn'); return viewParts($view, null, { lesson: arg }); }
  if (view === 'parts' && arg) { setNav('library'); return viewParts($view, arg, { print: /^print/.test(extra || '') ? extra : false }); }
  if (view === 'audio') { setNav('library'); return viewAudio($view, arg, { toast }); }
  if (view === 'settings') return viewSettings();
  if (view === 'import') return viewImport(arg);
  if (view === 'edit') return viewEditor(arg, null);
  if (view === 'new') return viewEditor(null, arg);
  if (view === 'songs') return viewLibrary(null);
  if (view === 'book' && arg) return viewLibrary(arg);
  if (view === 'learn') { setNav('learn'); return arg ? viewLesson($view, arg) : viewLearn($view); }
  if (view === 'jam') { setNav('learn'); return viewJam($view); }
  return viewHome();
}
window.addEventListener('hashchange', guardedRoute);

/** Zapis pliku: na iOS przez „Udostępnij” (Pliki, AirDrop…) albo schowek, gdzie indziej zwykłe pobranie. */
async function saveFile(name, json, title) {
  if (PLATFORM === 'ios') {
    try {
      const file = new File([json], name, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(json); toast('Skopiowano do schowka – wklej np. do Notatek albo wiadomości. Wczytasz to przez „Wklej”.'); }
    catch { toast('Nie udało się zapisać pliku na tym urządzeniu.'); }
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const fileSlug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'spiewnik';
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? few : many}`;
const songsCount = (n) => plural(n, 'utwór', 'utwory', 'utworów');

function songRow(s, { showBook = false, showCat = false } = {}) {
  const favs = store.favorites;
  const pref = store.songPrefs(s.id);
  const key = transposeKey(s.soundingKey || s.key, pref.transpose);
  const bpm = pref.bpm || s.bpm;
  const book = showBook ? store.getBook(s.book)?.name : null;
  const sub = [s.subtitle, s.artist, book, s.page ? `str. ${s.page}` : null].filter(Boolean).join(' · ');
  const hasLyrics = (s.sections || []).some((sec) => Array.isArray(sec.lines) && sec.lines.length);
  return `<li class="song-row">
    <a href="#/song/${encodeURIComponent(s.id)}" class="song-item">
      <span class="si-main"><span class="si-title">${esc(s.title)}${hasLyrics ? ' <span class="tag lyr-tag">Tekst</span>' : ''}</span>
      <span class="si-sub"${sub.length > 30 ? ` title="${esc(sub)}"` : ''}>${esc(sub)}</span></span>
      <span class="si-meta"><span class="key-badge">${esc(formatKey(key, chordCfg()))}</span>
      <span class="si-bpm">${bpm ? Math.round(bpm) + ' BPM' : ''}</span></span>
    </a>
    <button class="fav-btn ${favs.includes(s.id) ? 'on' : ''}" data-fav="${esc(s.id)}" aria-label="Ulubione">${favs.includes(s.id) ? UI.starOn : UI.star}</button>
  </li>`;
}

function bindFavs(list) {
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fav]'); if (!b) return;
    store.toggleFavorite(b.dataset.fav);
    const on = store.favorites.includes(b.dataset.fav);
    b.classList.toggle('on', on); b.innerHTML = on ? UI.starOn : UI.star;
  });
}

const matches = (s, q) => {
  if (!q) return true;
  if (fold(`${s.title} ${s.subtitle || ''} ${s.artist || ''} ${s.category || ''} ${s.key}`).includes(q)) return true;
  return (s.sections || []).some((sec) => (sec.lines || []).some((ln) => fold(ln).includes(q)));
};

/* ═════════════ START ═════════════ */

/** Grafika w nagłówku startu: fragment gryfu z „pudełkiem” pentatoniki i klawiatura – rysunek liniowy, wygasa w lewo. */
/** Podgląd sceny „Razem” na stronie startowej: pasek akordów z dźwiękami do lądowania nad wycinkiem gryfu. */
function heroDemo(inst = 'guitar') {
  if (inst === 'piano') return pianoDemo();
  const chips = [['G', 'B', 'now'], ['D', 'F#', 'next'], ['Em', 'G', ''], ['C', 'E', '']];
  const nn = (n) => esc(noteLabel(n, chordCfg(), 'notes'));
  return `<div class="hero2-demo" aria-hidden="true">
    <div class="hd-chips">${chips.map(([n, l, c]) => `<span class="hd-ch ${c}"><b>${esc(formatChord(n, chordCfg(), 'G'))}</b><small>ląduj ${nn(l)}</small></span>`).join('')}</div>
    ${heroPlayBoard('G', 'G', { demo: true })}
    <div class="hd-legend"><span><i class="lg target"></i>ląduj tu</span><span><i class="lg tone"></i>dźwięki akordu</span><span><i class="lg scale"></i>skala</span><span><i class="lg win"></i>pozycja</span></div>
  </div>`;
}
/** To samo dla pianisty: klawiatura z dźwiękami G-dur, akord w lewej ręce i dźwięk do lądowania. */
function pianoDemo() {
  const chips = [['G', 'B', 'now'], ['D', 'F#', 'next'], ['Em', 'G', ''], ['C', 'E', '']];
  const W = [0, 2, 4, 5, 7, 9, 11], kw = 25, n = 14, H = 110, bh = 66;
  let wk = '', bk = '', dots = '';
  const scale = new Set([7, 9, 11, 0, 2, 4, 6]), tones = new Set([7, 11, 2]);
  for (let i = 0; i < n; i++) {
    const pc = W[i % 7], oct = Math.floor(i / 7), m = 48 + oct * 12 + pc, x = 1 + i * kw;
    const held = oct === 0 && [7, 11].includes(pc);
    wk += `<rect x="${x}" y="1" width="${kw - 1}" height="${H}" rx="3" class="pd-w${held ? ' held' : ''}"/>`;
    if (oct === 1 && scale.has(pc)) dots += `<circle cx="${x + kw / 2}" cy="${H - 16}" r="${pc === 11 ? 8.5 : 7}" class="hd-dot${pc === 11 ? ' land' : tones.has(pc) ? ' tone' : ''}${pc === 7 ? ' tonic' : ''}"/>`;
    if ([0, 1, 3, 4, 5].includes(i % 7) && i < n - 1) {
      const bx = x + kw - 7;
      bk += `<rect x="${bx}" y="1" width="14" height="${bh}" rx="2" class="pd-b"/>`;
      if (oct === 1 && scale.has(pc + 1)) dots += `<circle cx="${bx + 7}" cy="${bh - 12}" r="6" class="hd-dot"/>`;
    }
  }
  return `<div class="hero2-demo" aria-hidden="true">
    <div class="hd-chips">${chips.map(([c, l, k]) => `<span class="hd-ch ${k}"><b>${c}</b><small>ląduj ${l}</small></span>`).join('')}</div>
    <svg viewBox="0 0 ${n * kw + 2} ${H + 2}" class="hd-board hd-piano">${wk}${bk}${dots}</svg>
    <div class="hd-legend"><span><i class="lg target"></i>ląduj tu</span><span><i class="lg tone"></i>dźwięki akordu</span><span><i class="lg scale"></i>skala</span><span><i class="lg lh"></i>lewa ręka</span></div>
  </div>`;
}
function heroArt() {
  const fx = (f) => 130 + f * 66, sy = (s) => 26 + s * 22;
  const box = [[0, 0], [0, 3], [1, 0], [1, 2], [2, 0], [2, 2], [3, 0], [3, 2], [4, 0], [4, 3], [5, 0], [5, 3]];
  const roots = new Set(['0,0', '5,0', '3,2']);
  let g = '';
  for (let s = 0; s < 6; s++) g += `<line x1="70" x2="600" y1="${sy(s)}" y2="${sy(s)}" class="ha-str" style="stroke-width:${0.8 + s * 0.35}"/>`;
  for (let f = 0; f <= 6; f++) g += `<line x1="${fx(f)}" x2="${fx(f)}" y1="${sy(0)}" y2="${sy(5)}" class="ha-fret"/>`;
  g += `<rect x="${fx(0) + 6}" y="${sy(0) - 14}" width="${66 * 4 - 12}" height="${22 * 5 + 28}" rx="10" class="ha-box"/>`;
  for (const [s, k] of box) g += `<circle cx="${fx(k) + 33}" cy="${sy(s)}" r="8.5" class="${roots.has(`${s},${k}`) ? 'ha-root' : 'ha-dot'}"/>`;
  let keys = '';
  for (let i = 0; i < 15; i++) keys += `<rect x="${150 + i * 30}" y="176" width="28" height="44" rx="3" class="ha-key"/>`;
  for (const i of [0, 1, 3, 4, 5, 7, 8, 10, 11, 12]) keys += `<rect x="${150 + i * 30 + 19}" y="176" width="17" height="27" rx="2" class="ha-bkey"/>`;
  return `<svg class="hero-art" viewBox="0 0 600 220" preserveAspectRatio="xMaxYMid meet" aria-hidden="true">${g}${keys}</svg>`;
}

/** „Graj dalej”: ostatni utwór – sekcje, akordy z dźwiękiem do lądowania i pozycja pentatoniki na gryfie. */
function heroPlayData(s) {
  const t = store.songPrefs(s.id).transpose || 0;
  const key = transposeKey(s.soundingKey || s.key || 'C', t);
  const secs = [];
  for (const [i, sec] of (s.sections || []).entries()) {
    if (!sec?.chords?.length || secs.some((x) => x.name === sec.name)) continue;
    const chords = [];
    for (const c of sec.chords) {
      let ch; try { ch = transposeChord(c, t, { targetKey: key }); } catch { continue; }
      if (chords[chords.length - 1] !== ch) chords.push(ch);
    }
    if (chords.length) secs.push({ i, name: sec.name || `Sekcja ${secs.length + 1}`, chords: chords.slice(0, 4) });
  }
  return { key, secs };
}
function heroPlayBoard(key, chord, { demo = false } = {}) {
  const minor = /m$/.test(key), tonic = minor ? key.slice(0, -1) : key;
  let scale = [], tones = [], land = null, tonicPc = 0, names = [];
  try { const sn = scaleNotes(tonic, minor ? 'minorPentatonic' : 'majorPentatonic'); scale = sn.map(noteToPc); tonicPc = noteToPc(tonic); names = [...scaleNotes(tonic, minor ? 'naturalMinor' : 'major'), ...sn]; } catch { /* nieznana tonacja */ }
  try { const ct = chordTones(chord).tones; tones = ct.map(noteToPc); names = [...ct, ...names]; land = noteToPc(landing(chord, key).note); } catch { /* nieznany akord */ }
  const midis = [40, 45, 50, 55, 59, 64];
  let win = [0, 3]; try { win = boxWindow(key, midis, 15); } catch { /* domyślnie */ }
  // jak na scenie: przy niskiej pozycji siodełko i puste struny, wyżej – wycinek gryfu z numerami progów
  // demo na starcie: wyższy gryf (proporcje jak dawny rysunek), „Graj dalej”: niższy i szerszy
  const N = demo ? 6 : 7, nut = win[1] <= N, a = nut ? 0 : win[0] - 1;
  const W0 = demo ? 430 : 466, sh = demo ? 24 : 21, R = demo ? 10.5 : 9.5, P = R + 2.5, L = 16, T = P + 1, OW = nut ? 34 : 0, fw = (W0 - 2 * L - OW) / N;
  const x0 = L + OW; // linia progu a (siodełko albo pierwszy próg wycinka)
  const fx = (f) => x0 + (f - a - 1) * fw, cxOf = (f) => (nut && f === 0 ? L + OW / 2 - 2 : fx(f) + fw / 2);
  const sy = (str) => T + (5 - str) * sh; // wysoka struna u góry
  let g = '';
  for (let k = 0; k <= N; k++) g += `<line x1="${x0 + k * fw}" x2="${x0 + k * fw}" y1="${sy(5)}" y2="${sy(0)}" class="${nut && !k ? 'hd-nut' : 'hd-fret'}"/>`;
  for (let str = 0; str < 6; str++) g += `<line x1="${L}" x2="${x0 + N * fw}" y1="${sy(str)}" y2="${sy(str)}" class="hd-str" style="stroke-width:${0.8 + (5 - str) * 0.3}"/>`;
  for (let k = 1; k <= N; k++) g += `<text x="${fx(a + k) + fw / 2}" y="${sy(0) + P + 18}" class="hd-num">${a + k}</text>`;
  const w0 = Math.max(win[0], nut ? 0 : a + 1), w1 = Math.min(win[1], a + N);
  const bx = w0 === 0 && nut ? L - 2 : fx(w0) + 4;
  g += `<rect x="${bx}" y="${sy(5) - P}" width="${fx(w1) + fw - 4 - bx}" height="${sh * 5 + 2 * P}" rx="9" class="hd-box"/>`;
  const nameOf = (pc) => { const n = names.find((m) => noteToPc(m) === pc); return n ? esc(noteLabel(n, chordCfg(), 'notes')) : ''; };
  for (let str = 0; str < 6; str++) for (let f = nut ? 0 : a + 1; f <= a + N; f++) {
    const pc = (midis[str] + f) % 12;
    const cls = pc === land ? 'land' : tones.includes(pc) ? 'tone' : scale.includes(pc) ? (pc === tonicPc ? 'tonic' : '') : null;
    if (cls === null) continue;
    const cx = cxOf(f), cy = sy(str);
    g += `<g class="hd-dot ${cls}"><circle cx="${cx}" cy="${cy}" r="${R}"/><text x="${cx}" y="${cy + 4.2}" class="hd-lbl">${nameOf(pc)}</text></g>`;
  }
  return `<svg viewBox="0 0 ${W0} ${T + sh * 5 + P + 23}" class="hd-board hd-fb${demo ? ' hd-demo' : ''}" aria-hidden="true">${g}</svg>`;
}
function heroPlayChips(key, chords, cur) {
  const nn = (n) => esc(noteLabel(n, chordCfg(), 'notes'));
  return chords.map((c, i) => {
    let l = ''; try { l = nn(landing(c, key).note); } catch { /* */ }
    return `<button class="hd-ch ${i === cur ? 'now' : i === cur + 1 ? 'next' : ''}" data-ci="${i}"><b>${esc(formatChord(c, chordCfg(), key))}</b><small>${l ? `ląduj ${l}` : ''}</small></button>`;
  }).join('');
}
function heroPlay(s) {
  const { key, secs } = heroPlayData(s);
  const id = encodeURIComponent(s.id);
  const sec = secs[0];
  return `<div class="hero4" id="hero4">
    <div class="h4-l">
      <p class="eyebrow">Graj dalej</p>
      <h1>${esc(s.title)}</h1>
      <div class="h4-pills" id="h4-secs"><span class="h4-pill key">${esc(formatKey(key, chordCfg()))}</span>${secs.slice(0, 4).map((x, i) => `<button class="h4-pill${i ? '' : ' on'}" data-si="${i}">${esc(x.name)}</button>`).join('')}</div>
      <div class="h4-go"><a class="btn primary" href="#/song/${id}">${ICONS.play} Graj</a><a class="btn" href="#/parts/${id}">Partie gitar</a></div>
    </div>
    <div class="h4-r">${sec ? `<div class="hd-chips" id="h4-chips">${heroPlayChips(key, sec.chords, 0)}</div><div id="h4-board">${heroPlayBoard(key, sec.chords[0])}</div>`
      : `<div id="h4-board">${heroPlayBoard(key, key)}</div>`}</div>
    <div class="h4-sub" id="home-actions">
      <div class="h4-q"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="hq" placeholder="Szukaj utworu…" autocomplete="off"></div>
      <a class="btn" href="#/new/${MY_BOOK}">Dodaj utwór</a>
      <a class="btn" href="#/audio">Z nagrania</a>
      <a class="btn" href="#/songs">${ICONS.list} Wszystkie</a>
      <a class="btn" href="#/jam">Jam</a>
    </div>
    <ul class="song-list home-results" id="hres" hidden></ul>
  </div>`;
}
function bindHeroPlay(s) {
  const root = document.getElementById('hero4'); if (!root) return;
  const { key, secs } = heroPlayData(s);
  let si = 0, ci = 0;
  const draw = () => {
    const sec = secs[si]; if (!sec) return;
    document.getElementById('h4-chips').innerHTML = heroPlayChips(key, sec.chords, ci);
    document.getElementById('h4-board').innerHTML = heroPlayBoard(key, sec.chords[ci]);
    root.querySelectorAll('#h4-secs [data-si]').forEach((b) => b.classList.toggle('on', +b.dataset.si === si));
  };
  root.addEventListener('click', (e) => {
    const p = e.target.closest('[data-si]'); if (p) { si = +p.dataset.si; ci = 0; draw(); return; }
    const c = e.target.closest('[data-ci]'); if (c) { ci = +c.dataset.ci; draw(); }
  });
}

/** Propozycje „Do zagrania” na Start: najpierw ulubione, potem utwory zmieniające się codziennie. */
function dashPicks(songs, recent) {
  const skip = new Set(recent.map((s) => s.id)), out = [];
  const add = (s) => { if (s && !skip.has(s.id) && out.length < 10) { skip.add(s.id); out.push(s); } };
  store.favorites.forEach((id) => add(store.getSong(id)));
  if (songs.length) {
    const day = Math.floor(Date.now() / 864e5), step = 7919 % songs.length || 1;
    for (let i = 0, k = (day * 31) % songs.length; i < songs.length && out.length < 10; i++, k = (k + step) % songs.length) add(songs[k]);
  }
  return out;
}

/**
 * Start na szerokim ekranie: obie kolumny kończą się na tej samej wysokości bez rozciągania kart.
 * Przenośne panele („Partie gitar”, „Na czym grasz?”) trafiają do krótszej kolumny,
 * a resztę miejsca wypełnia lista „Do zagrania” – tyle wierszy, ile się mieści.
 */
function balanceDash() {
  const grid = document.querySelector('.home .dash-grid'); if (!grid) return;
  const main = grid.querySelector('.dash-main'), side = grid.querySelector('.dash-side'), wide = document.querySelector('.home .dash-wide');
  const parts = document.getElementById('p-parts'), inst = document.getElementById('p-inst'), more = document.getElementById('p-more');
  const rows = more ? [...more.querySelectorAll('.dl-row')] : [];
  const showRows = (n) => rows.forEach((r, i) => { r.hidden = i >= n; });
  // układ wyjściowy (telefon, tablet pionowo): kolejność jak w kodzie
  if (parts) main.append(parts);
  if (inst) wide.append(inst);
  if (more) { more.hidden = true; grid.append(more); }
  wide.hidden = false;
  if (getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length < 2) return;
  grid.classList.add('dash-measure');
  const heights = () => [main, side].map((c) => c.getBoundingClientRect().height);
  const movable = [parts, inst].filter(Boolean);
  let best = null;
  for (let mask = 0; mask < 1 << movable.length; mask++) {
    movable.forEach((p, i) => ((mask >> i) & 1 ? side : main).append(p));
    if (more) { more.hidden = true; grid.append(more); }
    const [hm, hs] = heights();
    const consider = (n, d) => { const score = Math.abs(d) + mask * 2; if (!best || score < best.score) best = { score, mask, n, col: hm <= hs ? main : side }; };
    consider(0, hm - hs);
    if (!rows.length || Math.abs(hm - hs) < 60) continue;
    const col = hm <= hs ? main : side, other = Math.max(hm, hs);
    col.append(more); more.hidden = false;
    for (let n = 1; n <= rows.length; n++) {
      showRows(n);
      const h = col.getBoundingClientRect().height;
      consider(n, h - other);
      if (h > other) break;
    }
  }
  movable.forEach((p, i) => ((best.mask >> i) & 1 ? side : main).append(p));
  if (more) {
    more.hidden = !best.n;
    if (best.n) { best.col.append(more); showRows(best.n); } else grid.append(more);
  }
  wide.hidden = !wide.querySelector('.panel');
  grid.classList.remove('dash-measure');
}
let dashW = 0;
window.addEventListener('resize', () => {
  if (!document.querySelector('.home .dash-grid') || innerWidth === dashW) return;
  dashW = innerWidth; clearTimeout(balanceDash.t); balanceDash.t = setTimeout(balanceDash, 120);
});

/** Start: delikatne wygaszenie u dołu ekranu ze strzałką, gdy niżej są kolejne karty; znika po przewinięciu. */
function scrollHint() {
  scrollHintOff?.();
  const el = document.createElement('div');
  el.className = 'scroll-hint'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  document.body.appendChild(el);
  let gone = false;
  const upd = () => {
    if (window.scrollY > 40) gone = true;
    const nav = document.querySelector('.topbar .nav');
    const fixedNav = nav && getComputedStyle(nav).position === 'fixed';
    el.style.bottom = fixedNav ? `${Math.max(0, innerHeight - nav.getBoundingClientRect().top)}px` : '0px';
    const rest = document.documentElement.scrollHeight - innerHeight - window.scrollY;
    el.classList.toggle('on', !gone && rest > 80);
  };
  const on = () => requestAnimationFrame(upd);
  addEventListener('scroll', on, { passive: true }); addEventListener('resize', on);
  upd(); setTimeout(upd, 400);
  scrollHintOff = () => { removeEventListener('scroll', on); removeEventListener('resize', on); el.remove(); };
}

function viewHome() {
  setNav('home');
  rememberBack();
  const songs = store.allSongs();
  const books = store.books();
  const recent = store.recent().slice(0, 6);
  const inst = store.settings.instrument;
  const done = store.lessonsDone().filter((d) => LESSONS.some((l) => l.id === d)).length;
  const hasImported = books.some((b) => b.id !== MY_BOOK);
  const withParts = store.songsWithParts().map((id) => store.getSong(id)).filter(Boolean).slice(0, 8);
  const partsCount = (id) => { const n = Object.values(store.songParts(id)).reduce((a, sec) => a + (sec?.g2 ? 1 : 0) + (sec?.g3 ? 1 : 0), 0); return n === 1 ? '1 partia' : n < 5 ? `${n} partie` : `${n} partii`; };
  const tile = (href, icon, title, sub, cls = '') => `<a class="tile ${cls}" href="${href}">${ICONS[icon]}<span class="t-txt"><strong>${esc(title)}</strong><small>${esc(sub)}</small></span></a>`;
  const bookTile = (b, sub) => `<a class="tile book-tile" href="#/book/${encodeURIComponent(b.id)}">${coverHTML(b, { size: 'sm' })}<span class="t-txt"><strong>${esc(b.name)}</strong><small>${esc(sub)}</small></span></a>`;

  const keyOf = (s) => esc(formatKey(transposeKey(s.soundingKey || s.key, store.songPrefs(s.id).transpose), chordCfg()));
  const row = (href, title, meta, badge = '', id = '') => `<a class="dl-row" href="${href}"${id ? ` id="${id}"` : ''}><span class="dl-t"><strong>${esc(title)}</strong>${meta ? `<small>${esc(meta)}</small>` : ''}</span>${badge ? `<span class="key-badge">${badge}</span>` : ''}<span class="dl-go" aria-hidden="true">›</span></a>`;
  const pct = Math.round((done / Math.max(1, LESSONS.length)) * 100);
  const nonEmptyBooks = books.filter((b) => store.bookSongs(b.id).length);
  const picks = dashPicks(songs, recent);

  $view.innerHTML = `
  <section class="home dash">
    ${recent[0] ? heroPlay(recent[0]) : `    <div class="hero2">
      <div class="hero2-txt">
        <p class="eyebrow">${songs.length ? `${esc(plural(nonEmptyBooks.length, 'śpiewnik', 'śpiewniki', 'śpiewników'))} · ${esc(songsCount(songs.length))}` : (inst === 'piano' ? 'Partia pianina · improwizacja' : 'Partie 2. i 3. gitary · improwizacja')}</p>
        <h1>${songs.length ? 'Co dziś gramy?' : 'Improwizuj z akordów, nie z kartki'}</h1>
        <p class="hero-sub">${inst === 'piano' ? 'Akordy utworu, a pod nimi klawiatura: skala, chwyt lewej ręki i dźwięk do lądowania przy każdym akordzie.' : 'Akordy utworu, a pod nimi gryf: skala, pozycja i dźwięk do lądowania przy każdym akordzie. Dla 2. i 3. gitary – gotowe partie.'}</p>
        ${songs.length ? `<input type="search" id="hq" placeholder="Szukaj utworu" autocomplete="off">
          <ul class="song-list home-results" id="hres" hidden></ul>` : ''}
        <div class="hero2-cta" id="home-actions">
          ${songs.length ? `<a class="btn primary" href="#/songs">Utwory</a>` : ''}
          <a class="btn${songs.length ? '' : ' primary'}" href="#/new/${MY_BOOK}">Dodaj utwór</a>
          <a class="btn" href="#/audio">Z nagrania</a>
          ${songs.length ? '' : `<a class="btn" href="#/import">${ICONS.upload} Wczytaj śpiewnik</a>`}
          <a class="btn" href="#/jam">Jam</a>
        </div>
      </div>
      ${heroDemo(inst)}
    </div>`}

    <div class="dash-grid">
      <div class="dash-main">
        ${recent.length ? `<div class="panel" id="p-first">
          <div class="panel-h"><h2>Ostatnio grane</h2><a href="#/songs">Wszystkie</a></div>
          <div class="dl">${recent.map((s) => row(`#/song/${encodeURIComponent(s.id)}`, s.title, s.artist || s.subtitle || '', keyOf(s))).join('')}</div>
        </div>` : `<div class="panel" id="p-first">
          <div class="panel-h"><h2>Jak zacząć</h2></div>
          <ol class="steps">
            <li><b>1</b><span><strong>Wpisz akordy</strong><small>Tytuł, sekcje w nawiasach i akordy w taktach – tonację aplikacja rozpozna sama.</small></span></li>
            <li><b>2</b><span><strong>Otwórz widok „Razem”</strong><small>${inst === 'piano' ? 'Nad klawiaturą akordy sekcji, na klawiszach skala' : 'Nad gryfem akordy sekcji, na gryfie skala i pozycja'}, przy każdym akordzie dźwięk do lądowania.</small></span></li>
            <li><b>3</b><span><strong>Graj z zespołem</strong><small>Przełączaj sekcje palcem albo pedałem. Prosty ekran w ☰ chowa wszystko, czego nie potrzebujesz.</small></span></li>
          </ol>
          ${hasImported ? '' : `<div class="panel-cta"><a class="btn" href="#/import">${ICONS.upload} Wczytaj śpiewnik</a></div>`}
        </div>`}
        ${songs.length && inst !== 'piano' ? `<div class="panel" id="p-parts">
          <div class="panel-h"><h2>Partie gitar</h2><a href="#/songs">Wybierz utwór</a></div>
          ${withParts.length || recent[0] ? `<div class="dl">${withParts.map((s) => row(`#/parts/${encodeURIComponent(s.id)}`, s.title, 'Pracownia partii', esc(partsCount(s.id)))).join('')}
            ${recent[0] && !withParts.some((s) => s.id === recent[0].id) ? row(`#/parts/${encodeURIComponent(recent[0].id)}`, `+ ${recent[0].title}`, (inst === 'piano' ? 'nowa partia pianina' : 'nowa partia 2. i 3. gitary')) : ''}</div>`
            : '<p class="panel-empty">Otwórz utwór i stuknij „Partie”, żeby ułożyć partię 2. albo 3. gitary.</p>'}
        </div>` : ''}
      </div>

      <aside class="dash-side">
        <div class="panel" id="p-books">
          <div class="panel-h"><h2>Śpiewniki</h2><a href="#/import">Wczytaj</a></div>
          <div class="dl books-dl" id="home-books">
            ${books.map((b) => { const n = store.bookSongs(b.id).length; return `<a class="dl-row" href="#/book/${encodeURIComponent(b.id)}">${coverHTML(b, { size: 'sm' })}<span class="dl-t"><strong>${esc(b.name)}</strong><small>${esc(b.id === MY_BOOK && !n ? 'tu trafiają Twoje utwory' : songsCount(n))}</small></span><span class="dl-go" aria-hidden="true">›</span></a>`; }).join('')}
            ${hasImported || !recent.length ? '' : `<a class="dl-row ghost" href="#/import">${ICONS.upload}<span class="dl-t"><strong>Wczytaj śpiewnik</strong><small>plik .json z utworami</small></span></a>`}
          </div>
        </div>
        <div class="panel" id="p-learn">
          <div class="panel-h"><h2>Nauka improwizacji</h2><a href="#/learn">Lekcje</a></div>
          <a class="learn-card" href="#/learn"><span class="dl-t"><strong>${done ? `Ukończone ${done} z ${LESSONS.length}` : `${LESSONS.length} lekcji z podkładem`}</strong><small>${done ? 'graj dalej – kolejna lekcja czeka' : (inst === 'piano' ? 'od skali do własnej partii pianina' : 'od pentatoniki do partii 2. i 3. gitary')}</small></span></a>
${done ? `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${LESSONS.length}" aria-valuenow="${done}"><i style="width:${pct}%"></i></div>` : ''}
        </div>
      </aside>
      ${picks.length ? `<div class="panel" id="p-more" hidden>
        <div class="panel-h"><h2>Do zagrania</h2><a href="#/songs">Wszystkie</a></div>
        <div class="dl">${picks.map((s) => row(`#/song/${encodeURIComponent(s.id)}`, s.title, s.artist || s.subtitle || '', keyOf(s))).join('')}</div>
      </div>` : ''}
    </div>
    <div class="dash-wide">
        <div class="panel" id="p-inst">
          <div class="panel-h"><h2>Na czym grasz?</h2><a href="#/settings">Ustawienia</a></div>
          <div class="seg big" id="w-inst"><button data-v="guitar" class="${inst === 'guitar' ? 'on' : ''}">${UI.guitar} Gitara</button><button data-v="piano" class="${inst === 'piano' ? 'on' : ''}">${UI.piano} Pianino</button></div>
        </div>
    </div>
    <footer class="dash-foot">Improvizator ${APP_VERSION} · działa bez internetu · utwory i ustawienia zostają na tym urządzeniu</footer>
  </section>`;

  document.getElementById('w-inst').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    store.setSetting('instrument', b.dataset.v);
    viewHome(); // przykład na górze i panele – dla wybranego instrumentu
  };
  if (recent[0]) bindHeroPlay(recent[0]);
  balanceDash();
  document.fonts?.ready.then(() => balanceDash());
  scrollHint();
  const hq = document.getElementById('hq');
  if (hq) {
    const res = document.getElementById('hres');
    hq.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = res.querySelector('a[href^="#/song/"]'); if (first) { e.preventDefault(); location.hash = first.getAttribute('href'); }
    });
    hq.addEventListener('input', () => {
      const q = fold(hq.value.trim());
      if (!q) { res.hidden = true; res.innerHTML = ''; return; }
      const found = songs.filter((s) => matches(s, q)).slice(0, 30);
      res.hidden = false;
      res.innerHTML = found.length ? found.map((s) => songRow(s, { showBook: books.length > 1 })).join('') : '<li class="empty">Nic nie znaleziono.</li>';
    });
    bindFavs(res);
  }
  if (!store.settings.help.homeTour) {
    setTimeout(() => {
      if (document.getElementById('home-actions') && /^#?\/?$/.test(location.hash)) {
        runTour(homeTourSteps(), { onDone: () => store.setSetting('help.homeTour', true) });
      }
    }, 300);
  }
}

/* ═════════════ UTWORY: wszystkie albo jeden śpiewnik ═════════════ */

const libState = session.get('lib', { q: '', cat: 'all', ctx: '' });
if (!libState.sort) libState.sort = 'book';
if (libState.key == null) libState.key = '';
const LIB_SORTS = [['book', 'Kolejność'], ['az', 'A–Z'], ['recent', 'Ostatnio grane'], ['key', 'Tonacja'], ['bpm', 'Tempo']];
/** Tonacja wiersza tak, jak ją widać na liście (z transpozycją), i klucz do sortowania: od C, dur przed moll. */
const shownKey = (s) => transposeKey(s.soundingKey || s.key, store.songPrefs(s.id).transpose) || '';
const keyRank = (k) => { const m = /m$/.test(k); let pc = 99; try { pc = noteToPc(m ? k.slice(0, -1) : k); } catch { /* brak tonacji */ } return pc * 2 + (m ? 1 : 0); };
const saveLib = () => session.set('lib', libState);

function viewLibrary(bookId) {
  setNav('library');
  const book = bookId ? store.getBook(bookId) : null;
  if (bookId && !book) { $view.innerHTML = '<p class="empty">Nie ma takiego śpiewnika. <a href="#/">Wróć na start</a></p>'; return; }
  rememberBack();
  const ctx = bookId || 'all';
  if (libState.ctx !== ctx) { libState.ctx = ctx; libState.cat = 'all'; libState.key = ''; saveLib(); }
  const songs = book ? store.bookSongs(book.id) : store.allSongs();
  const books = store.books();
  const favs = store.favorites;
  const target = book ? book.id : MY_BOOK;

  // Kolejność działów (zakładek ze spisu treści)
  const bookCats = book
    ? store.bookCategories(book.id)
    : [...new Set(books.flatMap((b) => store.bookCategories(b.id)).concat(songs.map((s) => s.category).filter(Boolean)))];
  const countByCat = (list, c) => list.filter((s) => (c === '__none__' ? !s.category : s.category === c)).length;
  const hasUncat = book && bookCats.length > 0 && songs.some((s) => !s.category);

  // Filtry główne: w śpiewniku – jego działy ze spisu treści z liczbą utworów; we wszystkich – śpiewniki
  const filters = book
    ? [
      ...bookCats.map((c) => [`cat:${c}`, `${c} (${countByCat(songs, c)})`]),
      ...(hasUncat ? [['cat:__none__', `Bez działu (${countByCat(songs, '__none__')})`]] : []),
    ]
    : books.filter((b) => store.bookSongs(b.id).length).map((b) => [`book:${b.id}`, b.name]);
  const keys = [...new Set(songs.map(shownKey).filter(Boolean))].sort((a, b) => keyRank(a) - keyRank(b));
  if (libState.key && !keys.includes(libState.key)) libState.key = '';
  const sorts = bookCats.length ? [LIB_SORTS[0], ['toc', 'Działy'], ...LIB_SORTS.slice(1)] : LIB_SORTS;
  if (libState.sort === 'toc' && !bookCats.length) libState.sort = 'book';

  $view.innerHTML = `
    <section class="library">
      <header class="lib-head">
        ${book ? `<a href="#/" class="btn ghost back" aria-label="Start">←</a>` : ''}
        ${book ? `<button class="lib-cover" id="b-cover-btn" title="Zmień okładkę">${coverHTML(book, { size: 'md' })}<span class="lc-edit">${UI.edit}</span></button>` : ''}
        <div class="lib-title"><h1>${esc(book ? book.name : 'Wszystkie utwory')}</h1><span class="muted">${songsCount(songs.length)}</span></div>
        ${book ? `<div class="book-actions" id="book-actions">
          <button class="btn small" id="b-cover">Okładka</button>
          <details class="more"><summary class="btn small" aria-label="Więcej">⋯</summary><div class="more-menu">
          <button class="btn ghost" id="b-export" ${songs.length ? '' : 'disabled'}>Eksportuj plik</button>
          ${book.id !== MY_BOOK ? '<button class="btn ghost" id="b-rename">Zmień nazwę</button>' : ''}
          <button class="btn ghost danger" id="b-del" ${book.id === MY_BOOK && !songs.length ? 'disabled' : ''}>${book.id === MY_BOOK ? 'Usuń utwory' : 'Usuń śpiewnik'}</button>
          </div></details>
        </div>` : ''}
      </header>
      ${book ? '<div class="cover-ed" id="cover-ed" hidden></div>' : ''}
      <div class="lib-tools">
        <input type="search" id="q" placeholder="Szukaj utworu" value="${esc(libState.q)}" autocomplete="off">
        <a class="btn" href="#/audio${book ? '/' + encodeURIComponent(book.id) : ''}">Z nagrania</a>
        <a class="btn" href="#/import${book ? '/' + encodeURIComponent(book.id) : ''}">Wczytaj</a>
        <a class="btn primary" href="#/new/${encodeURIComponent(target)}">+ Utwór</a>
      </div>
      <div class="lib-bar">
        <div class="chips" id="cats">
          ${[['all', `Wszystkie (${songs.length})`], ['fav', 'Ulubione'], ...filters]
            .map(([v, l]) => `<button class="chip ${libState.cat === v ? 'on' : ''}" data-cat="${esc(v)}">${esc(l)}</button>`).join('')}
        </div>
        ${songs.length > 1 ? `<div class="lib-order">
          <select id="lib-key" aria-label="Tonacja">${[['', 'Każda tonacja'], ...keys.map((k) => [k, formatKey(k, chordCfg())])]
            .map(([v, l]) => `<option value="${esc(v)}"${libState.key === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <select id="lib-sort" aria-label="Sortowanie">${sorts
            .map(([v, l]) => `<option value="${v}"${libState.sort === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
        </div>` : ''}
      </div>
      <nav class="az-jump" id="az-jump" aria-label="Skok do litery" hidden></nav>
      <div id="list-wrap"><ul class="song-list" id="list"></ul></div>
    </section>`;

  const listWrap = document.getElementById('list-wrap');
  let list = listWrap;
  const draw = () => {
    const q = fold(libState.q);
    const cat = libState.cat;
    const items = songs.filter((s) => {
      if (cat === 'fav' && !favs.includes(s.id)) return false;
      if (cat === 'cat:__none__' && s.category) return false;
      if (cat.startsWith('cat:') && cat !== 'cat:__none__' && s.category !== cat.slice(4)) return false;
      if (cat.startsWith('book:') && s.book !== cat.slice(5)) return false;
      if (libState.key && shownKey(s) !== libState.key) return false;
      return matches(s, q);
    });
    const recentIdx = new Map(store.recent().map((s, i) => [s.id, i]));
    const by = {
      az: (a, b) => a.title.localeCompare(b.title, 'pl'),
      recent: (a, b) => (recentIdx.get(a.id) ?? 1e9) - (recentIdx.get(b.id) ?? 1e9),
      key: (a, b) => keyRank(shownKey(a)) - keyRank(shownKey(b)),
      bpm: (a, b) => ((store.songPrefs(a.id).bpm || a.bpm) || 1e9) - ((store.songPrefs(b.id).bpm || b.bpm) || 1e9),
    }[libState.sort];
    if (by) items.sort((a, b) => by(a, b) || a.title.localeCompare(b.title, 'pl'));
    const showBook = !book && filters.length > 1;
    if (items.length && libState.sort === 'toc' && bookCats.length) {
      const groups = [];
      for (const c of [...bookCats, '__none__']) {
        const grp = items.filter((s) => (c === '__none__' ? !s.category : s.category === c));
        if (!grp.length) continue;
        groups.push(`<section class="toc-group"><div class="toc-head"><h2>${esc(c === '__none__' ? 'Pozostałe' : c)}</h2><span class="toc-cnt">${songsCount(grp.length)}</span></div>
          <ul class="song-list">${grp.map((s) => songRow(s, { showBook })).join('')}</ul></section>`);
      }
      listWrap.innerHTML = groups.join('');
    } else {
      listWrap.innerHTML = `<ul class="song-list" id="list">${items.length ? items.map((s) => songRow(s, { showBook })).join('')
        : `<li class="empty">${songs.length ? 'Brak utworów dla tego filtra.' : book?.id === MY_BOOK
          ? `<span class="empty-cov">${coverHTML(book, { size: 'lg' })}</span><span class="empty-txt"><strong class="empty-h">Tu będą Twoje utwory</strong><span>Wpisz tytuł i akordy przyciskiem „+ Utwór” albo dodaj utwór z nagrania MP3.</span></span>`
          : 'Ten śpiewnik jest pusty.'}</li>`}</ul>`;
    }
    list = listWrap.querySelector('#list') || listWrap;
    drawAz(items);
  };
  // A–Z: pasek liter – skok do pierwszego utworu na daną literę (wiersze listy zostają równej wysokości)
  const az = document.getElementById('az-jump');
  const azLetter = (t) => { const m = /[\p{L}\d]/u.exec(t || ''); if (!m) return '#'; const c = m[0].toLocaleUpperCase('pl'); return /\d/.test(c) ? '#' : c; };
  const drawAz = (items) => {
    const on = libState.sort === 'az' && items.length > 12;
    az.hidden = !on; az.innerHTML = '';
    if (!on) return;
    const rows = list.querySelectorAll(':scope > .song-row');
    const seen = new Map();
    items.forEach((s, i) => { const l = azLetter(s.title); if (!seen.has(l) && rows[i]) { seen.set(l, i); rows[i].id = `az-${i}`; rows[i].classList.add('az-first'); } });
    if (seen.size < 3) { az.hidden = true; return; }
    az.innerHTML = [...seen].map(([l, i]) => `<a href="#az-${i}" data-az="${i}">${esc(l)}</a>`).join('');
  };
  az.addEventListener('click', (e) => {
    const a = e.target.closest('[data-az]'); if (!a) return;
    e.preventDefault(); // bez zmiany adresu – hash to trasa aplikacji
    const row = document.getElementById(`az-${a.dataset.az}`); if (!row) return;
    row.scrollIntoView({ behavior: 'instant', block: 'start' });
    row.querySelector('.song-item')?.focus({ preventScroll: true });
    row.classList.remove('az-hit'); void row.offsetWidth; row.classList.add('az-hit');
  });
  draw();
  document.getElementById('q').addEventListener('input', (e) => { libState.q = e.target.value; saveLib(); draw(); });
  document.getElementById('cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    libState.cat = b.dataset.cat; saveLib();
    document.querySelectorAll('#cats .chip').forEach((c) => c.classList.toggle('on', c === b));
    draw();
  });
  bindFavs(listWrap);
  for (const [id, k] of [['lib-key', 'key'], ['lib-sort', 'sort']]) {
    document.getElementById(id)?.addEventListener('change', (e) => { libState[k] = e.target.value; saveLib(); draw(); });
  }

  if (book) {
    document.getElementById('b-export').onclick = () => saveFile(`${fileSlug(book.name)}.json`, store.exportBook(book.id), book.name);
    const ed = document.getElementById('cover-ed');
    const drawCoverEd = () => {
      const c = coverOf(store.getBook(book.id));
      ed.innerHTML = `<div class="ce-preview">${coverHTML(store.getBook(book.id), { size: 'lg', count: songsCount(songs.length) })}</div>
        <div class="ce-opts">
          <div class="ce-row"><label>Kolor</label><div class="ce-swatches">${COVER_COLORS.map((col) => `<button class="sw${col === c.color ? ' on' : ''}" data-color="${col}" style="--cv:${col}" title="${COVER_NAMES[col]}" aria-label="${COVER_NAMES[col]}"></button>`).join('')}</div></div>
          <div class="ce-fields">
            <label class="ce-f"><span>Inicjał</span><input id="ce-initial" maxlength="2" value="${esc(c.initial)}"></label>
            <label class="ce-f wide"><span>Podtytuł</span><input id="ce-sub" maxlength="40" placeholder="${esc(songsCount(songs.length))}" value="${esc(c.sub)}"></label>
            <label class="ce-f"><span>Nº</span><input id="ce-no" maxlength="4" inputmode="numeric" value="${esc(c.no)}"></label>
          </div>
        </div>
        <button class="btn ghost ce-x" id="ce-done" aria-label="Zamknij">${UI.close}</button>`;
    };
    const toggleCoverEd = () => { ed.hidden = !ed.hidden; if (!ed.hidden) drawCoverEd(); };
    document.getElementById('b-cover').onclick = toggleCoverEd;
    document.getElementById('b-cover-btn').onclick = toggleCoverEd;
    ed.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'ce-done') { ed.hidden = true; return; }
      if (!b.dataset.color) return;
      store.setBookCover(book.id, { color: b.dataset.color });
      drawCoverEd(); redrawCover();
    };
    const redrawCover = () => {
      document.querySelector('#b-cover-btn .cov').outerHTML = coverHTML(store.getBook(book.id), { size: 'md' });
      const pv = ed.querySelector('.ce-preview'); if (pv) pv.innerHTML = coverHTML(store.getBook(book.id), { size: 'lg', count: songsCount(songs.length) });
    };
    ed.oninput = (e) => {
      const key = { 'ce-initial': 'initial', 'ce-sub': 'sub', 'ce-no': 'no' }[e.target.id]; if (!key) return;
      store.setBookCover(book.id, { [key]: e.target.value }); redrawCover();
    };
    document.getElementById('b-rename')?.addEventListener('click', async () => {
      const name = await askText('Nazwa śpiewnika', book.name);
      if (name && name !== book.name) { store.renameBook(book.id, name); toast('Zmieniono nazwę śpiewnika.'); viewLibrary(book.id); }
    });
    document.getElementById('b-del').onclick = async () => {
      const msg = book.id === MY_BOOK
        ? `Usunąć wszystkie ${songsCount(songs.length)} z „Moje utwory”?`
        : `Usunąć śpiewnik „${book.name}” razem z ${songsCount(songs.length)}? Inne śpiewniki zostaną bez zmian.`;
      if (!(await askConfirm(msg, { okLabel: 'Usuń', danger: true }))) return;
      store.deleteBook(book.id);
      toast(book.id === MY_BOOK ? 'Usunięto Twoje utwory.' : 'Śpiewnik usunięty.');
      location.hash = book.id === MY_BOOK ? `#/book/${MY_BOOK}` : '#/';
      if (book.id === MY_BOOK) viewLibrary(MY_BOOK);
    };
  }

  if (!store.settings.help.libraryTour && songs.length) {
    setTimeout(() => {
      if (document.querySelector('.song-item')) {
        runTour(libraryTourSteps(!!book), { onDone: () => store.setSetting('help.libraryTour', true) });
      }
    }, 300);
  }
}

/* ═════════════ WCZYTYWANIE ŚPIEWNIKA ═════════════ */

function viewImport(arg) {
  setNav('library');
  const preBook = arg && arg !== 'sample' && store.getBook(arg) ? arg : null;
  const pre = preBook ? store.getBook(preBook) : null;
  $view.innerHTML = `
  <section class="import">
    <header class="lib-head">
      <a href="${pre ? `#/book/${encodeURIComponent(pre.id)}` : '#/'}" class="btn ghost back" aria-label="Wróć">←</a>
      <div class="lib-title"><h1>Wczytaj śpiewnik</h1>${pre ? `<span class="muted">do: ${esc(pre.name)}</span>` : ''}</div>
    </header>
    <p class="muted">Każdy wczytany plik to osobny śpiewnik z zachowaniem działów (zakładek ze spisu treści) oraz opcjonalnym tekstem z akordami. Nowe utwory, które wpisujesz sam, trafiają do „Moje utwory”.</p>
    <div class="card">
      <h2>Z pliku (PDF, JSON lub TXT)</h2>
      <p class="muted">Wybierz śpiewnik w <b>PDF</b> (aplikacja odczytuje zakładki / spis treści, akordy i tekst), plik <b>JSON</b> (wyeksportowany śpiewnik, kopia zapasowa albo plik z AI) lub plik tekstowy <b>TXT</b>.</p>
      <div class="btn-row">
        <label class="btn primary big">Wybierz plik PDF / JSON / TXT…<input type="file" id="file" accept=".pdf,.json,.txt,application/pdf,application/json,text/plain" hidden></label>
        <a class="btn big" href="#/audio${pre ? '/' + encodeURIComponent(pre.id) : ''}">Rozpoznaj z pliku MP3 / audio →</a>
      </div>
    </div>
    <div class="card">
      <h2>Wklej</h2>
      <textarea id="paste" placeholder="Wklej JSON albo utwory w formacie tekstowym (oddzielone linią ---)"></textarea>
      <button class="btn" id="paste-go">Wczytaj wklejone</button>
    </div>
    <div class="card">
      <h2>PDF ze skanu albo trudny układ? Użyj promptu AI</h2>
      <p class="muted">Jeśli PDF to skany (bez warstwy tekstowej), skopiuj prompt, wklej go do asystenta AI razem z PDF-em — prompt zachowuje <b>działy ze spisu treści (zakładki)</b> oraz <b>tekst z akordami</b>.</p>
      <pre class="prompt" id="prompt">${esc(AI_PROMPT)}</pre>
      <button class="btn" id="copy">Kopiuj prompt</button>
    </div>
    <div id="result"></div>
  </section>`;

  const res = document.getElementById('result');
  const show = (html) => { res.innerHTML = html; res.scrollIntoView({ behavior: 'instant', block: 'start' }); };
  const errorsList = (errors, open = false) => (errors.length
    ? `<details ${open ? 'open' : ''}><summary>Ostrzeżenia (${errors.length})</summary><ul class="errors">${errors.slice(0, 50).map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>` : '');

  const showParsedDestination = ({ songs, errors, name, categories = null, extraNote = '' }, fallbackName = '') => {
    if (!songs.length) {
      show(`<div class="card errors-card"><strong>Nie wczytano żadnego utworu.</strong>${errors.length ? `<ul class="errors">${errors.slice(0, 20).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}</div>`);
      return;
    }
    const books = store.books();
    const others = books.filter((b) => b.id !== MY_BOOK);
    const fname = (name || fallbackName || '').trim();
    const same = fname ? store.bookByName(fname) : null;
    let def = 'new';
    if (preBook) def = 'append';
    else if (same && same.id !== MY_BOOK) def = 'replace';
    else if (songs.length === 1 && !name) def = 'append';
    const appendSel = preBook || MY_BOOK;
    const opt = (b, sel) => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)} (${store.bookSongs(b.id).length})</option>`;
    const detected = songs.filter((s) => s.keyDetected).length;
    const withLyrics = songs.filter((s) => (s.sections || []).some((sec) => sec.lines?.length)).length;
    const catList = categories?.length ? categories : [...new Set(songs.map((s) => s.category).filter(Boolean))];
    show(`<div class="card dest-card">
      <strong>W pliku: ${songsCount(songs.length)}${name ? ` – „${esc(name)}”` : ''}.</strong>
      ${extraNote ? `<p class="muted">${esc(extraNote)}</p>` : ''}
      ${catList.length ? `<p class="muted">Działy ze spisu treści (${catList.length}): <b>${esc(catList.slice(0, 10).join(', '))}${catList.length > 10 ? '…' : ''}</b></p>` : ''}
      ${withLyrics ? `<p class="muted">Tekst z akordami rozpoznano w ${songsCount(withLyrics)} (dostępny w zakładce „Tekst”).</p>` : ''}
      ${detected ? `<p class="muted">Tonację rozpoznano automatycznie w ${detected} (można ją poprawić w edytorze).</p>` : ''}
      <p>Gdzie je zapisać?</p>
      <label class="radio"><input type="radio" name="dest" value="new" ${def === 'new' ? 'checked' : ''}>
        <span>Nowy śpiewnik <input type="text" id="d-name" value="${esc(fname || 'Nowy śpiewnik')}" aria-label="Nazwa śpiewnika"></span></label>
      ${others.length ? `<label class="radio"><input type="radio" name="dest" value="replace" ${def === 'replace' ? 'checked' : ''}>
        <span>Zaktualizuj śpiewnik (zastąp jego zawartość) <select id="d-replace">${others.map((b) => opt(b, same?.id || preBook)).join('')}</select></span></label>` : ''}
      <label class="radio"><input type="radio" name="dest" value="append" ${def === 'append' ? 'checked' : ''}>
        <span>Dopisz do <select id="d-append">${books.map((b) => opt(b, appendSel)).join('')}</select></span></label>
      <div class="btn-row"><button class="btn primary" id="d-go">Wczytaj</button></div>
      ${errorsList(errors)}
    </div>`);
    const pick = (v) => { const r = res.querySelector(`input[name="dest"][value="${v}"]`); if (r) r.checked = true; };
    document.getElementById('d-name').addEventListener('focus', () => pick('new'));
    document.getElementById('d-replace')?.addEventListener('change', () => pick('replace'));
    document.getElementById('d-append').addEventListener('change', () => pick('append'));
    document.getElementById('d-go').onclick = () => {
      const dest = res.querySelector('input[name="dest"]:checked')?.value || 'new';
      let book; let mode = 'append';
      if (dest === 'new') book = store.createBook(document.getElementById('d-name').value, { categories: catList });
      else if (dest === 'replace') { book = document.getElementById('d-replace').value; mode = 'replace'; }
      else book = document.getElementById('d-append').value;
      book = store.importSongs(songs, { book, mode, categories: catList });
      const b = store.getBook(book);
      show(`<div class="card ok-card"><strong>Wczytano ${songsCount(songs.length)} do „${esc(b.name)}”.</strong>
        <a class="btn primary" href="#/book/${encodeURIComponent(book)}">Otwórz śpiewnik</a></div>`);
    };
  };

  const doImport = (text, fallbackName = '') => {
    let backup = null;
    try { const d = JSON.parse(text); if (d && d.format === 'improvizator-backup') backup = d; } catch { /* tekst */ }
    const parsed = parseImport(text);
    if (backup && parsed.songs.length) {
      const nb = new Set(parsed.songs.map((s) => s.book).filter(Boolean)).size;
      show(`<div class="card dest-card"><strong>Kopia zapasowa: ${songsCount(parsed.songs.length)}${nb ? ` w ${plural(nb, 'śpiewniku', 'śpiewnikach', 'śpiewnikach')}` : ''} + ustawienia.</strong>
        <p class="muted">Śpiewniki i utwory zostaną dołączone do tych, które już masz (te same utwory zaktualizowane).</p>
        <button class="btn primary" id="d-go">Przywróć kopię</button>${errorsList(parsed.errors)}</div>`);
      document.getElementById('d-go').onclick = () => {
        store.restoreBackup(backup, parsed.songs);
        applyDisplaySettings();
        show(`<div class="card ok-card"><strong>Przywrócono kopię zapasową.</strong><a class="btn primary" href="#/">Przejdź na start</a></div>`);
      };
      return;
    }
    showParsedDestination(parsed, fallbackName);
  };

  document.getElementById('file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      show('<div class="card"><p class="muted">Odczytuję PDF (zakładki, spis treści, akordy i tekst)…</p></div>');
      try {
        const parsed = await parsePdfSongbook(await f.arrayBuffer(), { filename: f.name });
        const note = `Przeanalizowano ${parsed.pagesCount} str. PDF${parsed.outline.length ? ` · zakładek PDF: ${parsed.outline.length}` : ''}.`;
        showParsedDestination({ ...parsed, extraNote: note }, f.name.replace(/\.pdf$/i, ''));
      } catch (err) {
        show(`<div class="card errors-card"><strong>Nie udało się odczytać pliku PDF.</strong><p class="muted">${esc(err?.message || err)}</p></div>`);
      }
      return;
    }
    doImport(await f.text(), f.name.replace(/\.(json|txt)$/i, ''));
  };
  document.getElementById('paste-go').onclick = () => doImport(document.getElementById('paste').value);
  document.getElementById('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(AI_PROMPT); toast('Prompt skopiowany.'); }
    catch { const r = document.createRange(); r.selectNodeContents(document.getElementById('prompt')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Zaznaczono – skopiuj ręcznie.'); }
  };
}

/* ═════════════ USTAWIENIA ═════════════ */

/** Jaki gotowy układ wybrałby „Auto” dla tego ekranu – tylko jako informacja. */
function screenKind() {
  const w = window.innerWidth, h = window.innerHeight, s = Math.min(w, h);
  if (s < 520) return 'telefon';
  if (Math.max(w, h) < 1100 || (navigator.maxTouchPoints > 0 && s < 1100)) return 'tablet';
  return w >= 1700 ? 'duży ekran' : 'laptop / komputer';
}
function drawLayoutCard() {
  const el = document.getElementById('layout-card'); if (!el) return;
  const l = store.settings.layout;
  const seg = (key, opts) => `<div class="seg" data-lay="${key}">${opts.map(([v, t]) => `<button data-v="${v}" class="${String(l[key]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  const row = (label, ctrl, hint = '') => `<div class="set-row"><div><span>${esc(label)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</div><div>${ctrl}</div></div>`;
  const tg = (key, label) => `<label class="check"><input type="checkbox" data-lay-chk="${key}" ${l[key] ? 'checked' : ''}> ${esc(label)}</label>`;
  el.innerHTML = `<h2>Układ ekranu utworu</h2>
    <p class="lay-screen">Ten ekran: ${window.innerWidth} × ${window.innerHeight} px – ${screenKind()}. Każde urządzenie pamięta własny układ, więc telefon, tablet i komputer możesz ustawić różnie.</p>
    <div class="lay-presets">${Object.entries(LAYOUT_PRESETS).map(([k, p]) => `<button class="lay-preset${l.preset === k ? ' on' : ''}" data-preset="${k}"><strong>${esc(p.label)}</strong><small>${esc(p.hint)}</small></button>`).join('')}
      ${l.preset === 'custom' ? '<button class="lay-preset on" disabled><strong>Własny</strong><small>zmieniony ręcznie</small></button>' : ''}</div>
    ${row('Rozmiar widoku', `<input type="range" min="0.6" max="1.4" step="0.1" data-lay-range="scale" value="${l.scale}"> <b>${Math.round(l.scale * 100)}%</b>`, 'Mniejszy mieści więcej, większy czytasz z daleka. W utworze: A− / A+ w menu ☰.')}
    ${store.settings.instrument === 'piano' ? '' : row('Progi naraz (gitara)', `<select data-lay-sel="frets">${[0, 4, 5, 6, 7, 8, 9, 10, 12, 15].map((n) => `<option value="${n}" ${l.frets === n ? 'selected' : ''}>${n ? n : 'Auto – ile się zmieści'}</option>`).join('')}</select>`, 'Mniej progów = większe kropki. Pozycja sekcji zawsze widoczna.')}
    ${row('Oktawy (pianino)', `<select data-lay-sel="octaves">${[0, 2, 3, 4].map((n) => `<option value="${n}" ${l.octaves === n ? 'selected' : ''}>${n ? n : 'Auto – ile się zmieści'}</option>`).join('')}</select>`)}
    ${row('Akordy w ściądze', seg('sheet', [['s', 'Małe'], ['m', 'Średnie'], ['l', 'Duże']]))}
    ${row('Szeroki ekran', seg('wide', [['auto', 'Auto'], ['stack', 'Pod sobą'], ['side', 'Obok siebie']]), 'Obok siebie: gryf z lewej, akordy z prawej – bez przewijania na laptopie.')}
    ${row('Na ekranie', `${tg('legend', 'legenda kolorów')} ${tg('next', 'co dalej')} ${tg('form', 'cała forma utworu')}`)}`;
  const apply = () => drawLayoutCard();
  el.onclick = (e) => {
    const p = e.target.closest('[data-preset]'); if (p) { store.applyLayoutPreset(p.dataset.preset); apply(); return; }
    const b = e.target.closest('[data-lay] button'); if (b) { store.setLayout(b.closest('[data-lay]').dataset.lay, b.dataset.v); apply(); }
  };
  el.onchange = (e) => {
    const t = e.target;
    if (t.dataset.layChk) store.setLayout(t.dataset.layChk, t.checked);
    else if (t.dataset.laySel) store.setLayout(t.dataset.laySel, Number(t.value));
    else if (t.dataset.layRange) store.setLayout(t.dataset.layRange, Number(t.value));
    else return;
    apply();
  };
  el.oninput = (e) => { if (e.target.dataset.layRange) e.target.nextElementSibling.textContent = `${Math.round(Number(e.target.value) * 100)}%`; };
}

function viewSettings() {
  setNav('settings');
  const st = store.settings;
  const sel = (path, options, value) => `<select data-set="${path}">${options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  const chk = (path, value, label) => `<label class="check"><input type="checkbox" data-set="${path}" ${value ? 'checked' : ''}> ${esc(label)}</label>`;
  const row = (label, ctrl, hint = '') => `<div class="set-row"><div><span>${esc(label)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</div><div>${ctrl}</div></div>`;
  const labelOpts = [{ value: 'notes', label: 'Nazwy dźwięków' }, { value: 'degrees', label: 'Stopnie (1, b3, 5…)' }, { value: 'none', label: 'Bez opisów' }];
  const demo = ['Cmaj7', 'Am7', 'Dm9', 'G7sus4', 'C/E', 'F#m7b5', 'Bb', 'Ebadd9'];

  const guitarCard = `
    <div class="card" id="set-gitara">
      <h2>Gitara</h2>
      ${row('Strój gitary', sel('guitar.tuning', Object.entries(TUNINGS).map(([value, t]) => ({ value, label: t.label })), st.guitar.tuning))}
      ${row('Progi na gryfie', sel('guitar.frets', [7, 9, 12, 15, 17, 19, 22].map((n) => ({ value: n, label: String(n) })), st.guitar.frets), 'Mniej progów = większe kropki.')}
      ${row('Opisy na gryfie', sel('guitar.labels', labelOpts, st.guitar.labels))}
      ${row('Chwyty akordów (widok Razem)', sel('stage.chordBoxes', [{ value: 'show', label: 'Pokaż – chwyt pod każdym akordem' }, { value: 'hide', label: 'Ukryj – znam akordy, więcej miejsca na improwizację' }], store.settings.stage.chordBoxes || 'show'))}
      ${row('Leworęczny', chk('guitar.leftHanded', st.guitar.leftHanded, 'odwróć gryf'))}
    </div>`;
  const pianoCard = `
    <div class="card" id="set-pianino">
      <h2>Pianino</h2>
      ${row('Układ klawiatury', sel('piano.handsView', [
        { value: 'one', label: 'Jedna klawiatura C2–C6' },
        { value: 'rows', label: 'Zawsze dwie: prawa ręka na górze, lewa pod spodem' },
        { value: 'wide', label: 'Jedna szeroka klawiatura ze strefą lewej i prawej ręki' }], st.piano.handsView || 'one'), 'Na telefonie jedna klawiatura dzieli się na dwie.')}
      ${row('Ręce przy improwizacji', sel('piano.hands', [
        { value: 'lh', label: 'Lewa trzyma akord, prawa improwizuje' },
        { value: 'split', label: 'Lewa gra bas, prawa akord i melodię nad nim' }], st.piano.hands || 'lh'))}
      ${row('Poziom', sel('piano.level', [
        { value: 1, label: '1 – start: lewa sam bas, prawa dźwięki akordu' },
        { value: 2, label: '2 – oktawa w basie, skala i lądowanie' },
        { value: 3, label: '3 – dźwięk przejściowy w basie przed zmianą' },
        { value: 4, label: '4 – podejścia chromatyczne' }], st.piano.level || 2))}
      ${row('Chwyt na klawiaturze', chk('piano.voicing', st.piano.voicing, 'kolor to ręka: bursztyn – lewa, niebieski – prawa; cyfra to palec'))}
      ${row('Lewa: sam bas', chk('piano.simpleLeft', !!st.piano.simpleLeft, 'bez chwytu w lewej ręce'))}
      ${row('Opisy klawiszy', sel('piano.labels', labelOpts, st.piano.labels))}
    </div>`;

  $view.innerHTML = `
  <section class="settings">
    <h1>Ustawienia</h1>
    <nav class="set-anchors" aria-label="Działy ustawień">
      <button data-goto="set-scena">Scena</button><button data-goto="layout-card">Układ</button><button data-goto="sound-card">Podkład</button><button data-goto="set-akordy">Akordy</button>${st.instrument === 'piano' ? '<button data-goto="set-pianino">Pianino</button>' : '<button data-goto="set-gitara">Gitara</button>'}<button data-goto="set-wyglad">Wygląd</button><button data-goto="set-dane">Dane</button><button data-goto="set-pedal">Pedał</button>
    </nav>

    <div class="card" id="set-scena">
      <h2>Scena</h2>
      ${row('Instrument', sel('instrument', [{ value: 'guitar', label: 'Gitara' }, { value: 'piano', label: 'Pianino' }], st.instrument), 'Każdy utwór może mieć własny wybór (menu ☰ w utworze).')}
      ${row(st.instrument === 'piano' ? 'Skala na klawiaturze' : 'Skala na gryfie', sel('improv.scaleView', SCALE_VIEWS, st.improv.scaleView), 'Automatycznie: skala dobrana do akordów sekcji. Więcej w Nauce.')}
      ${row('Podpowiedzi dla utworu', chk('improv.coach', st.improv.coach, 'pasek „co grać” pod akordem'), st.instrument === 'piano' ? 'Skala i dźwięk do lądowania dla bieżącej sekcji.' : 'Skala, pozycja i dźwięk do lądowania dla bieżącej sekcji.')}
      ${st.instrument === 'piano' ? '' : row('Pozycja dla każdej sekcji', chk('improv.positions', st.improv.positions, 'pokaż ramkę pozycji'), 'Zwrotka nisko, refren wyżej – ramka idzie za sekcją.')}
      ${row('Współbrzmienia', sel('improv.shapes', HARMONY_MODES, st.improv.shapes), 'Gotowe dwu- i trójdźwięki z bieżącego akordu.')}
      ${row('Wyróżniaj dźwięki akordu', chk('improv.highlightChordTones', st.improv.highlightChordTones, 'przy bieżącym akordzie'))}
      ${row('Prowadzenie w tempie', sel('stage.follow', [{ value: 'form', label: 'Forma utworu (sekcje po kolei)' }, { value: 'loop', label: 'Pętla sekcji (zmieniam pedałem)' }], st.stage.follow))}
      ${row('Prosty ekran', chk('stage.simple', !!st.stage.simple, st.instrument === 'piano' ? 'tylko akordy i klawiatura' : 'tylko akordy i gryf'), (st.instrument === 'piano' ? 'Sam przełączasz sekcje i akordy, klawiatura jest wyżej.' : 'Sam przełączasz sekcje i akordy, gryf jest wyżej.') + ' Spacja wraca do odtwarzania.')}
      ${row('Pokazuj następny akord', chk('stage.showNext', st.stage.showNext, 'podczas prowadzenia'))}
      ${row('Klik metronomu', chk('stage.clickWhileFollowing', st.stage.clickWhileFollowing, 'podczas prowadzenia'))}
      ${row('Odliczanie przed startem', chk('stage.countIn', st.stage.countIn !== false, '4… 3… 2… 1'))}
      ${st.instrument === 'piano' ? '' : row('Jedna pozycja w całym utworze', chk('improv.holdPosition', st.improv.holdPosition, 'ramka stoi w miejscu'))}
      ${row('Nie wygaszaj ekranu', chk('stage.keepAwake', st.stage.keepAwake, 'w widoku utworu'))}
    </div>

    <div class="card" id="layout-card"></div>

    <div class="card" id="sound-card">
      <h2>Brzmienie i podkład</h2>
      ${row('Podkład przy „Prowadź”', chk('stage.backing', st.stage.backing, 'perkusja, bas i akompaniament z akordów utworu'), 'Na próbie z zespołem wyłącz. W utworze: „Podkład” albo klawisz B.')}
      ${row('Styl podkładu', sel('sound.style', STYLES, st.sound.style), 'Uwielbienie spokojne: ósemki, bit w refrenie. Narastające: budowanie do refrenu. Chill, Pop i Zespół z perkusją i basem.')}
      ${row('Akompaniament', sel('sound.comp', COMP_VOICES, st.sound.comp), 'Auto: ten sam instrument co Twój.')}
      ${row('Brzmienie melodii', sel('sound.lead', LEAD_VOICES, st.sound.lead), 'Przykłady w lekcjach i dotknięcia gryfu lub klawiatury.')}
      ${row('Perkusja i bas', `${chk('sound.drums', st.sound.drums, 'perkusja')} ${chk('sound.bass', st.sound.bass, 'bas')}`, 'Tylko w stylach zespołowych – styl Spokojny gra bez nich.')}
      ${row('Pogłos', chk('sound.reverb', st.sound.reverb, 'przestrzeń jak w kościele / sali'))}
      ${row('Głośność', `<input type="range" min="0.2" max="1" step="0.05" data-set="practice.volume" value="${st.practice.volume}">`)}
      <div class="btn-row"><button class="btn" id="snd-test">${UI.play} Posłuchaj</button><span class="muted small">4 takty: zwrotka → refren, z melodią</span></div>
      <h3 class="set-sub">Własne brzmienia</h3>
      <p class="muted small">Twoje nagrania zamiast dźwięków syntetycznych. Pliki nazwane nutą, np. <b>C4.wav</b>, <b>F#3.ogg</b> – wystarczy co 3–4 dźwięki. Zostają na tym urządzeniu.</p>
      <div class="smp-add">
        <select id="smp-voice">${SAMPLE_VOICES.map((v) => `<option value="${v.value}">${esc(v.label)}</option>`).join('')}</select>
        <label class="btn">Wybierz pliki<input type="file" id="smp-files" accept="audio/*,.wav,.mp3,.ogg,.m4a,.flac" multiple hidden></label>
        <label class="btn ghost">Wybierz folder<input type="file" id="smp-dir" webkitdirectory multiple hidden></label>
      </div>
      <div id="smp-msg" class="muted small"></div>
      <ul class="smp-list" id="smp-list"></ul>
    </div>

    <div class="card" id="set-akordy">
      <h2>Format akordów</h2>
      <div class="preview" id="chord-preview"></div>
      ${row('Szczegółowość', sel('chord.complexity', CHORD_FORMAT_OPTIONS.complexity, st.chord.complexity))}
      ${row('Notacja', sel('chord.notation', CHORD_FORMAT_OPTIONS.notation, st.chord.notation), 'Międzynarodowa = angielska (C D E F G A B). Polska: H, B=Bb, moll małą literą.')}
      ${row('Symbole', sel('chord.symbols', CHORD_FORMAT_OPTIONS.symbols, st.chord.symbols))}
      ${row('Krzyżyki / bemole', sel('chord.accidentals', CHORD_FORMAT_OPTIONS.accidentals, st.chord.accidentals))}
      ${row('Bas akordów łamanych', chk('chord.showBass', st.chord.showBass, 'pokazuj (D/F#)'))}
    </div>

${st.instrument === 'piano' ? pianoCard + guitarCard : guitarCard + pianoCard}
    <div class="card" id="set-wyglad">
      <h2>Wygląd</h2>
      ${row('Motyw', sel('display.theme', [{ value: 'dark', label: 'Ciemny (scena)' }, { value: 'light', label: 'Jasny' }], st.display.theme))}
      ${row('Wielkość akordów w sekcjach', `<input type="range" min="0.8" max="1.8" step="0.1" data-set="display.fontScale" value="${st.display.fontScale}">`)}
      ${row('Wskazówki aranżacyjne', chk('display.showCues', st.display.showCues, 'np. „drums in”'))}
    </div>

    <div class="card" id="set-pedal">
      <h2>Pedał i klawiatura</h2>
      <p class="muted small">Pedał Bluetooth (page turner) lub klawiatura w widoku utworu:</p>
      <ul class="pedal-help">
        <li><b>→</b> krótko – następna sekcja (po dograniu bieżącej) · przytrzymaj – „jeszcze raz” ta sekcja</li>
        <li><b>←</b> krótko – poprzednia sekcja, a po zapisanym skoku – odwołanie · przytrzymaj – skok od następnego taktu</li>
        <li><b>spacja</b> start/stop · <b>1–9</b> sekcja · <b>S</b> wszystkie sekcje · <b>X</b> odwołaj · <b>E</b> zakończ po tej sekcji · <b>O</b> do ostatniej sekcji</li>
        <li><b>L</b> forma/pętla · <b>B</b> podkład · <b>R</b> „raz” od początku taktu · <b>A</b> skala/akordy/razem · <b>I</b> gitara/pianino</li>
      </ul>
    </div>

    <div class="card" id="set-dane">
      <h2>Dane</h2>
      <p class="muted">Śpiewniki, zmiany tonacji, postęp nauki i ustawienia są zapisane na tym urządzeniu. Kopia zapasowa przenosi wszystko na inne urządzenie (wczytaj ją w „Wczytaj śpiewnik”). Pojedynczy śpiewnik wyeksportujesz z jego strony.</p>
      <div class="btn-row">
        <a class="btn" href="#/import">Wczytaj śpiewnik</a>
        <button class="btn" id="tours">Pokaż samouczki ponownie</button>
        <button class="btn" id="export">Kopia zapasowa (JSON)</button>
        <button class="btn danger" id="clear">Usuń wszystkie śpiewniki</button>
        <button class="btn danger" id="reset">Domyślne ustawienia</button>
      </div>
      <p class="muted small">Improvizator ${APP_VERSION} · ${plural(store.books().length, 'śpiewnik', 'śpiewniki', 'śpiewników')} · ${songsCount(store.allSongs().length)}</p>
      <p class="muted small">Akordy z nagrań rozpoznaje model F. Korzeniowskiego i G. Widmera z biblioteki madmom (JKU Linz), licencja CC BY-NC-SA 4.0: tylko do użytku niekomercyjnego. Głos od instrumentów oddziela model Kim Vocal 2 (KimberleyJensen) z projektu Ultimate Vocal Remover (Anjok07, aufr33), na zasadach MIT i za zgodą autorki. Wklejony tekst do nagrania dopasowuje model MMS (Meta), licencja CC BY-NC 4.0: tylko do użytku niekomercyjnego.</p>
    </div>
  </section>`;

  const drawPreview = () => {
    document.getElementById('chord-preview').innerHTML = demo.map((ch) => `<span class="cchip static">${esc(formatChord(ch, store.settings.chord, 'C'))}</span>`).join('');
  };
  drawPreview();
  drawLayoutCard();
  bindSamples();
  $view.querySelectorAll('[data-set]').forEach((el) => {
    el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'range' || /^(guitar\.frets|piano\.(octaves|startOctave|level))$/.test(el.dataset.set)) v = Number(v);
      store.setSetting(el.dataset.set, v);
      // inny instrument: opisy i kolejność kart (najpierw karta wybranego instrumentu)
      if (el.dataset.set === 'instrument') { const y = window.scrollY; settingsCleanup?.(); viewSettings(); window.scrollTo(0, y); return; }
      if (el.dataset.set.startsWith('chord.')) drawPreview();
      if (el.dataset.set.startsWith('display.')) applyDisplaySettings();
      if (el.dataset.set.startsWith('sound.') && soundTest.playing) playSoundTest();
    });
  });
  // Safari (iPhone/iPad) potrafi po zmianie ustawienia przeskoczyć na górę strony – wracamy tam, gdzie był palec
  let keepY = null, keepT = 0;
  const remember = (e) => { if (!e.target.closest('[data-goto]')) { keepY = window.scrollY; keepT = Date.now(); } };
  const restore = () => {
    if (keepY === null || Date.now() - keepT > 1500) return;
    const y = keepY;
    // tylko skok na samą górę (to robi Safari); własne przewinięcie palcem zostaje
    for (const d of [0, 50, 200, 450]) setTimeout(() => { if (keepY === y && y > 150 && window.scrollY < 60) window.scrollTo(0, y); }, d);
  };
  $view.addEventListener('pointerdown', remember, true);
  $view.addEventListener('focusin', remember, true);
  const forget = () => { keepY = null; };
  window.addEventListener('wheel', forget, { passive: true }); window.addEventListener('touchmove', forget, { passive: true });
  const onAct = (e) => { if (!e.target.closest('[data-goto]')) restore(); };
  for (const ev of ['change', 'click', 'input']) $view.addEventListener(ev, onAct);
  const unkeep = () => { $view.removeEventListener('pointerdown', remember, true); $view.removeEventListener('focusin', remember, true); window.removeEventListener('wheel', forget); window.removeEventListener('touchmove', forget); for (const ev of ['change', 'click', 'input']) $view.removeEventListener(ev, onAct); };
  const soundTest = new Player();
  document.querySelector('.set-anchors')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]'); if (b) document.getElementById(b.dataset.goto)?.scrollIntoView({ behavior: 'instant', block: 'start' });
  });
  // aktywny dział w pasku zakładek: ten, którego nagłówek jest najbliżej góry ekranu
  const anchors = [...document.querySelectorAll('.set-anchors [data-goto]')];
  const spy = () => {
    if (!anchors[0]?.isConnected) { window.removeEventListener('scroll', spy, true); return; }
    let cur = anchors[0];
    let best = -Infinity;
    for (const a of anchors) { const t = document.getElementById(a.dataset.goto)?.getBoundingClientRect().top; if (t !== undefined && t < 160 && t > best) { best = t; cur = a; } }
    for (const a of anchors) a.classList.toggle('on', a === cur);
    if (cur.offsetLeft < cur.parentElement.scrollLeft || cur.offsetLeft + cur.offsetWidth > cur.parentElement.scrollLeft + cur.parentElement.clientWidth) cur.parentElement.scrollLeft = cur.offsetLeft - 12;
  };
  window.addEventListener('scroll', spy, { passive: true, capture: true }); spy();
  const testBtn = document.getElementById('snd-test');
  function playSoundTest() {
    const inst = store.settings.instrument;
    const chords = progressionChords('I-V-vi-IV', 'G');
    const melody = parsePhrase("- 5 6 1' | 2':2 1' 6 | 5:3 3 | 5 6 1':2").events.map((e) => ({ ...e, midis: e.semis.map((x) => tonicMidi('G', inst) + x) }));
    let bar = 0;
    soundTest.start({
      bpm: 80, timeSignature: '4/4', options: { volume: store.settings.practice.volume, instrument: inst, backing: {}, countIn: false },
      nextStep: () => (bar < 8 ? { s: 0, c: bar % 4, beats: 4, barStart: true, bar: bar++ } : null),
      getChord: (step) => {
        const ch = chords[step.c];
        const level = step.bar < 4 ? 1 : 3;
        return { ...chordOf(ch), level, sectionStart: step.bar === 4, fill: step.bar === 3, nextLevel: 3 };
      },
      getMelody: (from, to) => melody.filter((e) => e.beat + 16 >= from && e.beat + 16 < to).map((e) => ({ ...e, beat: e.beat + 16 })),
      onEnd: () => { testBtn.innerHTML = `${UI.play} Posłuchaj`; },
    });
    testBtn.innerHTML = `${UI.stop} Stop`;
  }
  testBtn.onclick = () => { if (soundTest.playing) { soundTest.stop(); testBtn.innerHTML = `${UI.play} Posłuchaj`; } else playSoundTest(); };
  settingsCleanup = () => { soundTest.stop(); unkeep(); };
  document.getElementById('tours').onclick = () => {
    ['homeTour', 'libraryTour', 'stageTour', 'learnTour'].forEach((k) => store.setSetting(`help.${k}`, false));
    toast('Samouczki pokażą się na starcie, w liście utworów, w utworze i w nauce.');
    location.hash = '#/';
  };
  document.getElementById('export').onclick = () => saveFile(`improvizator-kopia-${new Date().toISOString().slice(0, 10)}.json`, store.exportData(), 'Kopia Improvizatora');
  document.getElementById('clear').onclick = async () => { if (await askConfirm('Usunąć wszystkie śpiewniki i utwory z tego urządzenia?', { okLabel: 'Usuń', danger: true })) { store.clearLibrary(); toast('Wszystkie śpiewniki usunięte.'); settingsCleanup?.(); viewSettings(); } };
  document.getElementById('reset').onclick = async () => { if (await askConfirm('Przywrócić domyślne ustawienia?', { okLabel: 'Przywróć' })) { store.resetSettings(); applyDisplaySettings(); settingsCleanup?.(); viewSettings(); } };
  balanceSettings();
}

/* ═════════════ EDYTOR ═════════════ */

const NEW_TEMPLATE = `Tytuł: Nowy utwór
Wykonawca:
Kategoria:
Tonacja:
BPM: 72
Metrum: 4/4
Capo: 0

[Intro]
| G | D/F# | Em7 | Cadd9 |
[Zwrotka 1]
| G | D/F# | Em7 | Cadd9 |
[Refren] x2
| C | G/B | D | Em |`;

function viewEditor(id, bookArg) {
  setNav('library');
  const existing = id ? store.getSong(id) : null;
  const bookId = existing?.book || (bookArg && store.getBook(bookArg) ? bookArg : MY_BOOK);
  const back = existing ? `#/song/${encodeURIComponent(id)}` : bookArg ? `#/book/${encodeURIComponent(bookId)}` : backHref();
  $view.innerHTML = `
  <section class="editor">
    <header class="song-head">
      <a href="${back}" class="btn ghost back">←</a>
      <div class="song-title"><h1>${existing ? 'Edycja: ' + esc(existing.title) : 'Nowy utwór'}</h1></div>
    </header>
    <label class="ed-book">Śpiewnik: <select id="ed-book">${store.books().map((b) => `<option value="${esc(b.id)}" ${b.id === bookId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
      <small class="muted">${existing ? 'zmiana przeniesie utwór' : 'nowe utwory domyślnie trafiają do „Moje utwory”'}</small></label>
    <div class="ed-grid">
      <div>
        <textarea id="src" spellcheck="false">${esc(existing ? songToText(existing) : NEW_TEMPLATE)}</textarea>
        <details class="help"><summary>Składnia</summary>
          <p><code>[Nazwa sekcji] x2 {Em} (wskazówka)</code> – nagłówek sekcji: powtórzenia, opcjonalna tonacja sekcji i wskazówka.</p>
          <p>Akordy w taktach <code>| G | D/F# Em |</code> lub po spacji. Można pisać po polsku: <code>a fis7 H D/Fis</code> (mała litera = moll).</p>
          <p><b>Tekst z akordami (zakładka „Tekst”):</b> wpisz linię od <code>&gt;</code> lub z akordami w nawiasach, np. <code>&gt; [G]Święty, [D/F#]Święty [Em7]Pan</code>.</p>
          <p><b>Dział ze spisu treści:</b> pole <code>Kategoria:</code> (np. <code>Msza</code>, <code>Do Ducha Świętego</code>).</p>
          <p>Wielka litera <code>B</code> to H (zapis międzynarodowy); B-dur wpisz jako <code>Bb</code>, b-moll jako <code>b</code> lub <code>Bbm</code>.</p>
          <p>Puste pole „Tonacja” – aplikacja rozpozna ją z akordów.</p>
        </details>
      </div>
      <div class="ed-side">
        <div id="ed-errors"></div>
        <div id="ed-preview"></div>
      </div>
    </div>
    <div class="btn-row sticky">
      <button class="btn primary" id="save">Zapisz</button>
      ${existing ? '<button class="btn danger" id="del">Usuń utwór</button>' : ''}
    </div>
  </section>`;

  const src = document.getElementById('src');
  let result;
  const update = () => {
    const parsed = textToSong(src.value, { id: existing ? id : null });
    const raw = parsed.song;
    const n = normalizeSong(raw, { usedIds: new Set(store.songIds().filter((x) => x !== existing?.id)) });
    if (n.song && existing) { n.song.id = existing.id; n.song.page = existing.page ?? null; }
    result = { song: n.song, errors: [...parsed.errors, ...n.errors] };
    document.getElementById('ed-errors').innerHTML = result.errors.length
      ? `<ul class="errors">${result.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
      : `<p class="ok">✓ Poprawny zapis${n.song?.keyDetected ? ` · rozpoznana tonacja: <b>${esc(formatKey(n.song.key, chordCfg()))}</b>` : ''}</p>`;
    document.getElementById('ed-preview').innerHTML = n.song
      ? renderSong(n.song, { ...chordCfg() }).sections.map((sec) => `<div class="ed-sec"><strong>${esc(sec.name)}${sec.repeat > 1 ? ` ×${sec.repeat}` : ''}</strong>
        <div class="flow">${sec.displayChords.map((c) => `<span class="cchip static">${esc(c)}</span>`).join('')}</div></div>`).join('')
      : '';
  };
  src.addEventListener('input', update);
  update();

  document.getElementById('save').onclick = () => {
    update();
    if (!result.song || result.errors.length) { toast('Popraw błędy przed zapisem.'); document.getElementById('ed-errors').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    result.song.book = document.getElementById('ed-book').value;
    store.saveSong(result.song);
    toast(`Zapisano w „${store.getBook(result.song.book)?.name || 'Moje utwory'}”.`);
    location.hash = `#/song/${encodeURIComponent(result.song.id)}`;
  };
  document.getElementById('del')?.addEventListener('click', async () => {
    if (await askConfirm('Usunąć ten utwór?', { okLabel: 'Usuń', danger: true })) { store.deleteSong(id); location.hash = `#/book/${encodeURIComponent(bookId)}`; }
  });
}

/* ═════════════ PWA ═════════════ */

// Aplikacja natywna (Capacitor na iOS, Electron na Windows) ma pliki u siebie – bez service workera.
if (!PLATFORM && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Dostępna nowa wersja aplikacji.', { label: 'Odśwież', run: () => w.postMessage('skipWaiting') });
        }
      });
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  // Pierwsze wejście: strona nie jest jeszcze izolowana (nagłówki dodaje service worker) – przeładuj raz,
  // żeby modele AI mogły liczyć na kilku wątkach
  const coiReload = () => {
    if (window.top === window && !globalThis.crossOriginIsolated && navigator.serviceWorker.controller && !sessionStorage.getItem('coi-reload')) {
      sessionStorage.setItem('coi-reload', '1'); location.reload();
    }
  };
  // tylko przy starcie (strona otwarta przez starszą wersję bez nagłówków); nigdy w trakcie pracy –
  // przy pierwszym wejściu izolacja włączy się sama przy następnym otwarciu
  if (hadController) coiReload();
}

initWindowControls();
route();

/* ───── Ustawienia → Własne brzmienia (paczki dźwięków) ───── */
function bindSamples() {
  const list = document.getElementById('smp-list'); if (!list) return;
  const msg = document.getElementById('smp-msg');
  const voiceName = (v) => SAMPLE_VOICES.find((x) => x.value === v)?.label || v;
  const draw = async () => {
    let packs = [];
    try { packs = await listPacks(); } catch (e) { msg.textContent = e.message; return; }
    list.innerHTML = packs.length ? packs.map((p) => `<li><label class="check"><input type="checkbox" data-smp-on="${esc(p.id)}" ${p.active ? 'checked' : ''}> <b>${esc(p.name)}</b> <span class="muted">· ${esc(voiceName(p.voice))} · ${p.count} ${p.count === 1 ? 'plik' : p.count < 5 ? 'pliki' : 'plików'}</span></label><button class="chip-btn" data-smp-del="${esc(p.id)}">Usuń</button></li>`).join('')
      : '<li class="muted small">Brak wgranych brzmień – gra wbudowany syntezator.</li>';
  };
  const add = async (input) => {
    const files = [...input.files]; input.value = '';
    if (!files.length) return;
    const voice = document.getElementById('smp-voice').value;
    const folder = files[0].webkitRelativePath?.split('/')[0];
    msg.textContent = 'Wczytuję…';
    try {
      const r = await savePack(folder || `${voiceName(voice)} – własne`, voice, files);
      const pl = (n) => (n === 1 ? 'dźwięk' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'dźwięki' : 'dźwięków');
      msg.textContent = r.count ? `Wgrano ${r.count} ${pl(r.count)} (${voiceName(voice)}).${r.skipped.length ? ` Pominięto ${r.skipped.length} – w nazwie brak nuty, np. ${r.skipped[0]}.` : ''}`
        : `Nie znalazłem dźwięków z nutą w nazwie${r.skipped.length ? ` (np. ${r.skipped[0]})` : ''}. Nazwij pliki np. C4.wav, F#3.wav.`;
    } catch (e) { msg.textContent = 'Nie udało się zapisać: ' + (e.message || e); }
    draw();
  };
  document.getElementById('smp-files').onchange = (e) => add(e.target);
  document.getElementById('smp-dir').onchange = (e) => add(e.target);
  list.onclick = async (e) => {
    const d = e.target.closest('[data-smp-del]'); if (!d) return;
    if (!(await askConfirm('Usunąć to brzmienie z urządzenia?', { okLabel: 'Usuń', danger: true }))) return;
    await deletePack(d.dataset.smpDel); draw();
  };
  list.onchange = async (e) => { const c = e.target.closest('[data-smp-on]'); if (c) { await setActive(c.dataset.smpOn, c.checked); draw(); } };
  draw();
}

/* Ustawienia na szerokim ekranie: działy w dwóch kolumnach o możliwie równej wysokości
   (CSS columns tnie tylko w kolejności kart – przy dużym „Brzmieniu” prawa kolumna kończyła się dużo wyżej). */
function balanceSettings() {
  const sec = document.querySelector('main > .settings');
  if (!sec) return;
  const wrap = sec.querySelector(':scope > .set-cols');
  // najpierw karty wracają do sekcji w pierwotnej kolejności (CSS columns = ta sama szerokość kolumny do pomiaru)
  if (wrap) { const order = (sec.dataset.order || '').split(','); const cards = [...wrap.querySelectorAll('.set-col > .card')];
    cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).forEach((c) => sec.appendChild(c)); wrap.remove(); }
  const cards = [...sec.querySelectorAll(':scope > .card')];
  sec.dataset.order = cards.map((c) => c.id).join(',');
  if (!SET_COLS_MQ.matches || cards.length < 3) return;
  const GAP = 14;
  const h = cards.map((c) => c.getBoundingClientRect().height + GAP);
  // pierwszy dział (Scena) zawsze w lewej kolumnie; reszta – podział z najmniejszą różnicą wysokości
  let best = 0, bestD = Infinity;
  for (let m = 0; m < 1 << (cards.length - 1); m++) {
    let l = h[0], r = 0;
    for (let i = 1; i < cards.length; i++) if (m & (1 << (i - 1))) r += h[i]; else l += h[i];
    const d = Math.abs(l - r);
    if (d < bestD - 0.5) { bestD = d; best = m; }
  }
  const cols = document.createElement('div'); cols.className = 'set-cols';
  const L = document.createElement('div'), R = document.createElement('div'); L.className = R.className = 'set-col';
  cards.forEach((c, i) => (i && best & (1 << (i - 1)) ? R : L).appendChild(c));
  cols.append(L, R); sec.appendChild(cols);
}
{
  let t = 0;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(balanceSettings, 200); });
}

/* Paski przewijane w bok (sekcje, działy ustawień): wygaszona krawędź tam, gdzie jest coś dalej – zamiast uciętego kafelka. */
{
  const SEL = '.st-tabs, .pt-secs, .set-anchors, .az-jump, .pt-props .pt-tab, #cr-tab';
  let queued = false;
  const upd = () => {
    queued = false;
    document.querySelectorAll(SEL).forEach((el) => {
      el.classList.toggle('more-l', el.scrollLeft > 2);
      el.classList.toggle('more-r', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    });
  };
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(upd); } };
  document.addEventListener('scroll', (e) => { if (e.target.matches?.(SEL)) later(); }, true);
  addEventListener('resize', later);
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
}

// dolna nawigacja na telefonie: ikona nad podpisem (na większych ekranach ukryta)
document.querySelectorAll('.nav a[data-nav]').forEach((a) => {
  const ic = ICONS[{ home: 'home', library: 'list', learn: 'learn', settings: 'settings' }[a.dataset.nav]];
  if (ic && !a.querySelector('.nav-ic')) a.insertAdjacentHTML('afterbegin', `<span class="nav-ic">${ic}</span>`);
});
