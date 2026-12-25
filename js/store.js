// store.js — stan aplikacji trwale zapisany na urządzeniu (localStorage)
// - books: śpiewniki (każdy wczytany plik to osobny śpiewnik; „Moje utwory” istnieje zawsze)
// - songs: utwory użytkownika (aplikacja nie ma wbudowanej bazy); song.book = id śpiewnika
// - settings: ustawienia globalne
// - songPrefs: ustawienia per utwór (transpozycja, capo, instrument, skala, tempo)
// - favorites: ulubione, recent: ostatnio grane, learn: postęp w lekcjach

const KEY = 'improvizator.v2';
export const MY_BOOK = 'moje';
const MY_BOOK_NAME = 'Moje utwory';

export const DEFAULT_APP_SETTINGS = {
  chord: {
    complexity: 'full',        // simple | standard | full
    notation: 'international', // international | polish | german | solfege | nashville
    symbols: 'text',           // text | jazz
    accidentals: 'auto',       // auto | sharp | flat
    showBass: true,
  },
  instrument: 'guitar',        // guitar | piano
  guitar: { frets: 12, leftHanded: false, tuning: 'standard', labels: 'notes', capoLabels: 'shape' }, // capoLabels: shape – nazwy wg chwytów | sound – brzmiące
  piano: { octaves: 4, startOctave: 2, labels: 'notes', voicing: true, hands: 'lh', handsView: 'one', level: 2, improvDots: true, bassLine: true, simpleLeft: false, layout: 2 }, // hands: lh – lewa: bas+akord, prawa improwizuje | split – lewa bas, prawa akord; handsView: one | rows (dwie klawiatury) | wide (strefy rąk)
  improv: {
    mode: 'key',               // key — skala tonacji | chord — pod bieżący akord
    scaleView: 'auto',         // auto — dobierana dla utworu i sekcji | penta+ — pentatonika + reszta skali | penta | full | chord | mode:*
    highlightChordTones: true,
    holdPosition: false,       // jedna pozycja na cały utwór (bez przeskakiwania między sekcjami)
    shapes: 'off',             // współbrzmienia: off | thirds | sixths | triads
    coach: true,               // pasek podpowiedzi i plan improwizacji dla utworu
    positions: true,           // pozycja na gryfie / rejestr klawiatury dla każdej sekcji
  },
  stage: {
    follow: 'form',            // form — idzie formą utworu | loop — pętla sekcji do zmiany
    jumpAt: 'end',             // skok do wskazanej sekcji: end — po dograniu bieżącej | bar — od następnego taktu
    showNext: true,
    countIn: true,             // odliczanie 4-3-2-1 przed startem prowadzenia
    keepAwake: true,
    clickWhileFollowing: false,
    backing: false,            // „Prowadź” gra pełny podkład (perkusja, bas, akompaniament)
    view: 'both',              // improv – skala | chords – jak zagrać akordy (chwyty, palce) | both – oba: osobny gryf/klawiatura na akord
    chordScope: 'one',         // Akordy/Razem: one – bieżący i następny (duże) | song – wszystkie akordy utworu, po 3 na stronę
    partShow: true,            // pasek z partią 2./3. gitary (tabulatura bieżącej sekcji, przewija się w tempie)
    partAudio: true,           // „Prowadź” gra też zapisane partie gitar
    partGuitar: 'g2',          // która partia na pasku
    role: 'none',
    simple: false,             // prosty ekran: bez tempa, podkładu, formy i partii – tylko akordy i gryf (dla grających bez odtwarzania)
    chordBoxes: 'show',        // „Razem”: show – chwyty pod nazwami akordów | hide – znam akordy: same nazwy, więcej miejsca na improwizację              // układ sceny pod rolę gitary: none | riff | delay | swell | harm
  },
  display: { theme: 'dark', fontScale: 1, showCues: true },
  // układ ekranu utworu – każde urządzenie pamięta własny (dane leżą w pamięci przeglądarki/aplikacji na tym urządzeniu)
  layout: {
    preset: 'auto',            // auto | phone | tablet | laptop | big | custom
    scale: 1,                  // rozmiar widoku (A− / A+): 0.8 … 1.4
    frets: 0,                  // ile progów naraz: 0 = tyle, ile się zmieści
    octaves: 0,                // ile oktaw klawiatury: 0 = tyle, ile się zmieści
    sheet: 'm',                // akordy w ściądze: s | m | l
    wide: 'auto',              // szeroki ekran: auto | stack (pod sobą) | side (obok siebie)
    legend: true, next: true, form: true,
  },
  editor: { guitar: 'simple', piano: 'simple', tips: false, ptips: false, tempo: 1 }, // edytor partii: tryb Prosty/Pełny dla instrumentu, wskazówki trybu Pełnego obejrzane, tempo odsłuchu
  help: { homeTour: false, libraryTour: false, stageTour: false, learnTour: false }, // samouczki już obejrzane
  practice: { metronome: true, pad: true, bass: true, countIn: true, volume: 0.7 },
  sound: {
    lead: 'auto',              // melodia i podgląd dźwięków: auto | guitar | eguitar | piano | epiano | synth
    comp: 'auto',              // akompaniament w podkładzie: auto | piano | epiano | guitar | eguitar | pad | organ
    style: 'calm',             // calm (spokojny: instrument + plama) | auto | ballad | worship | pop | ambient
    drums: true, bass: true, reverb: true,         // perkusja i bas – tylko w stylach zespołowych
    v: 2,
  },
};

/** Gotowe układy ekranu – wybór ustawia wszystko, potem można dalej zmieniać. */
export const LAYOUT_PRESETS = {
  auto: { label: 'Auto', hint: 'dopasowuje się sam do ekranu', set: { scale: 1, frets: 0, octaves: 0, sheet: 'm', wide: 'auto', legend: true, next: true, form: true } },
  phone: { label: 'Telefon', hint: 'mniej progów, duże kropki, bez legendy', set: { scale: 1, frets: 6, octaves: 2, sheet: 'm', wide: 'stack', legend: false, next: true, form: true } },
  tablet: { label: 'Tablet', hint: '8 progów, duże akordy', set: { scale: 1.1, frets: 8, octaves: 2, sheet: 'l', wide: 'auto', legend: true, next: true, form: true } },
  laptop: { label: 'Laptop', hint: 'gryf obok ściągi', set: { scale: 1, frets: 0, octaves: 3, sheet: 'm', wide: 'side', legend: true, next: true, form: true } },
  big: { label: 'Duży ekran', hint: 'wszystko większe, gryf obok ściągi', set: { scale: 1.25, frets: 0, octaves: 3, sheet: 'l', wide: 'side', legend: true, next: true, form: true } },
};

export const TUNINGS = {
  standard: { label: 'Standard (E A D G B E)', notes: ['E', 'A', 'D', 'G', 'B', 'E'] },
  dropD: { label: 'Drop D (D A D G B E)', notes: ['D', 'A', 'D', 'G', 'B', 'E'] },
  halfDown: { label: 'Pół tonu niżej (Eb Ab Db Gb Bb Eb)', notes: ['Eb', 'Ab', 'Db', 'Gb', 'Bb', 'Eb'] },
  dadgad: { label: 'DADGAD', notes: ['D', 'A', 'D', 'G', 'A', 'D'] },
  openG: { label: 'Open G (D G D G B D)', notes: ['D', 'G', 'D', 'G', 'B', 'D'] },
  bass4: { label: 'Bas 4-str. (E A D G)', notes: ['E', 'A', 'D', 'G'] },
};

function deepMerge(base, over) {
  if (!over || typeof over !== 'object') return structuredClone(base);
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (!(k in base)) continue; // ignoruj usunięte opcje
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? deepMerge(base[k], v) : v;
  }
  return out;
}

const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'spiewnik';

/** Utwór sprzed wersji 2.4 (bez śpiewnika): własne utwory → „Moje utwory”, reszta → wczytany śpiewnik. */
function isOwnLegacy(song) {
  return String(song.id || '').startsWith('moje-') || (song.category === 'Moje' && song.page == null);
}

function ensureBooks(st) {
  if (!st.books.some((b) => b.id === MY_BOOK)) st.books.unshift({ id: MY_BOOK, name: MY_BOOK_NAME, created: 0 });
  const ids = new Set(st.books.map((b) => b.id));
  let legacy = null;
  for (const s of st.songs) {
    if (s.book && ids.has(s.book)) continue;
    if (isOwnLegacy(s)) { s.book = MY_BOOK; continue; }
    if (!legacy) {
      legacy = { id: 'wczytany', name: 'Wczytany śpiewnik', created: Date.now() };
      if (ids.has(legacy.id)) legacy.id += '-' + Date.now().toString(36);
      st.books.push(legacy); ids.add(legacy.id);
    }
    s.book = legacy.id;
  }
  for (const s of st.songs) if (s.book === MY_BOOK && s.category === 'Moje') delete s.category;
}

/** Klawiatura 2.14: od C2, 4 oktawy (rejestry pianisty) – stare ustawienia C3/3 oktawy przechodzą na nowe. */
function migrateSettings(st, raw) {
  if (raw?.piano && (raw.piano.layout || 0) < 2) st.piano = { ...st.piano, startOctave: 2, octaves: 4, layout: 2 };
  return st;
}

function load() {
  let st;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    st = {
      settings: migrateSettings(deepMerge(DEFAULT_APP_SETTINGS, raw.settings), raw.settings),
      songPrefs: raw.songPrefs || {},
      songs: raw.songs || [],
      books: raw.books || [],
      favorites: raw.favorites || [],
      recent: raw.recent || [],
      learn: { done: [], ...(raw.learn || {}) },
      parts: raw.parts || {},
    };
    // 2.6: domyślny podkład to „spokojny” – dotychczasowe nieruszone „auto” przechodzi na niego
    if (raw.settings?.sound && raw.settings.sound.v !== 2) { if (st.settings.sound.style === 'auto') st.settings.sound.style = 'calm'; st.settings.sound.v = 2; }
    // 2.5: podpowiedzi dla utworu – dotychczasowa domyślna skala przechodzi na automatyczną
    if (raw.settings?.improv && !('coach' in raw.settings.improv) && st.settings.improv.scaleView === 'penta+') st.settings.improv.scaleView = 'auto';
  } catch {
    st = { settings: structuredClone(DEFAULT_APP_SETTINGS), songPrefs: {}, songs: [], books: [], favorites: [], recent: [], learn: { done: [] }, parts: {} };
  }
  ensureBooks(st);
  return st;
}

const state = load();

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { globalThis.dispatchEvent?.(new Event('improvizator:storage-full')); }
}

/** Pamięć na czas sesji (filtry, ostatnia lekcja). Bywa niedostępna (osadzona ramka, tryb prywatny) – wtedy po prostu nie pamięta. */
export const session = {
  get(k, def = null) { try { const v = sessionStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* brak pamięci sesji */ } },
};

export const store = {
  get settings() { return state.settings; },
  get favorites() { return state.favorites; },

  setSetting(path, value) {
    const parts = path.split('.');
    let o = state.settings;
    for (const p of parts.slice(0, -1)) o = o[p];
    o[parts.at(-1)] = value;
    persist();
  },
  applyLayoutPreset(name) {
    const p = LAYOUT_PRESETS[name]; if (!p) return;
    state.settings.layout = { ...state.settings.layout, ...p.set, preset: name }; persist();
  },
  /** Zmiana jednego elementu układu – gotowy układ zmienia się wtedy na „własny”. */
  setLayout(key, value) {
    state.settings.layout[key] = value;
    state.settings.layout.preset = 'custom'; persist();
  },
  resetSettings() { state.settings = structuredClone(DEFAULT_APP_SETTINGS); persist(); },

  allSongs() { return state.songs; },
  getSong(id) { return state.songs.find((s) => s.id === id) || null; },
  songIds() { return state.songs.map((s) => s.id); },

  /* ── śpiewniki ── */
  books() { return state.books; },
  getBook(id) { return state.books.find((b) => b.id === id) || null; },
  bookSongs(id) { return state.songs.filter((s) => s.book === id); },
  bookByName(name) { const n = slug(name); return state.books.find((b) => slug(b.name) === n) || null; },
  createBook(name, { categories = null } = {}) {
    const nm = String(name || '').trim() || 'Nowy śpiewnik';
    let id = slug(nm); const base = id; let n = 2;
    while (state.books.some((b) => b.id === id)) id = `${base}-${n++}`;
    const book = { id, name: nm, created: Date.now() };
    if (Array.isArray(categories) && categories.length) book.categories = [...new Set(categories.map((c) => String(c).trim()).filter(Boolean))];
    state.books.push(book);
    persist();
    return id;
  },
  /** Kolejność działów (zakładek ze spisu treści) śpiewnika: najpierw zapisana w śpiewniku, potem pozostałe z utworów. */
  bookCategories(id) {
    const b = this.getBook(id);
    const fromSongs = [...new Set(this.bookSongs(id).map((s) => s.category).filter(Boolean))];
    if (!b?.categories?.length) return fromSongs;
    const present = new Set(fromSongs);
    const ordered = b.categories.filter((c) => present.has(c));
    for (const c of fromSongs) if (!ordered.includes(c)) ordered.push(c);
    return ordered;
  },
  setBookCover(id, cover) {
    const b = this.getBook(id); if (!b) return;
    b.cover = { ...(b.cover || {}), ...cover }; persist();
  },
  renameBook(id, name) {
    const b = this.getBook(id); if (!b || !String(name).trim()) return;
    b.name = String(name).trim(); persist();
  },
  /** Usuwa śpiewnik razem z jego utworami. „Moje utwory” tylko się opróżnia. */
  deleteBook(id) {
    const gone = new Set(this.bookSongs(id).map((s) => s.id));
    state.songs = state.songs.filter((s) => !gone.has(s.id));
    gone.forEach((sid) => delete state.songPrefs[sid]);
    state.favorites = state.favorites.filter((f) => !gone.has(f));
    state.recent = state.recent.filter((r) => !gone.has(r));
    if (id !== MY_BOOK) state.books = state.books.filter((b) => b.id !== id);
    persist();
  },
  /**
   * Wczytuje utwory do śpiewnika. mode: 'append' – dopisz (ten sam id w tym śpiewniku = aktualizacja),
   * 'replace' – zastąp zawartość śpiewnika. Utwory innych śpiewników nigdy nie są nadpisywane:
   * kolizja id z innym śpiewnikiem dostaje nowy id.
   */
  importSongs(songs, { book, mode = 'append', categories = null } = {}) {
    if (!this.getBook(book)) book = MY_BOOK;
    const bObj = this.getBook(book);
    if (mode === 'replace') {
      const keep = new Set(songs.map((s) => s.id));
      const gone = this.bookSongs(book).filter((s) => !keep.has(s.id)).map((s) => s.id);
      state.songs = state.songs.filter((s) => !gone.includes(s.id));
      gone.forEach((sid) => delete state.songPrefs[sid]);
    }
    const taken = new Set(state.songs.filter((s) => s.book !== book).map((s) => s.id));
    for (const raw of songs) {
      const s = { ...raw, book };
      if (taken.has(s.id)) { let n = 2; while (taken.has(`${s.id}-${n}`)) n++; s.id = `${s.id}-${n}`; }
      const i = state.songs.findIndex((x) => x.id === s.id);
      if (i >= 0) state.songs[i] = s; else state.songs.push(s);
      taken.add(s.id);
    }
    if (bObj && Array.isArray(categories) && categories.length) {
      const clean = [...new Set(categories.map((c) => String(c).trim()).filter(Boolean))];
      bObj.categories = mode === 'replace' ? clean : [...new Set([...(bObj.categories || []), ...clean])];
    }
    persist();
    return book;
  },
  /** Plik śpiewnika (ten sam format, który się wczytuje). */
  exportBook(id) {
    const b = this.getBook(id);
    const songs = this.bookSongs(id).map(({ book, ...s }) => s);
    const categories = this.bookCategories(id);
    return JSON.stringify({
      format: 'improvizator-songbook', version: 1, name: b?.name || 'Śpiewnik',
      ...(categories.length ? { categories } : {}),
      exportedAt: new Date().toISOString(), songs,
    }, null, 1);
  },

  saveSong(song) {
    if (!song.book || !this.getBook(song.book)) song.book = MY_BOOK;
    const i = state.songs.findIndex((s) => s.id === song.id);
    if (i >= 0) state.songs[i] = song; else state.songs.unshift(song);
    persist();
  },
  deleteSong(id) {
    state.songs = state.songs.filter((s) => s.id !== id);
    delete state.songPrefs[id];
    state.favorites = state.favorites.filter((f) => f !== id);
    state.recent = state.recent.filter((r) => r !== id);
    persist();
  },
  clearLibrary() {
    state.songs = []; state.songPrefs = {}; state.favorites = []; state.recent = [];
    state.books = state.books.filter((b) => b.id === MY_BOOK);
    persist();
  },

  /* ── ostatnio grane ── */
  recent() { return state.recent.map((id) => this.getSong(id)).filter(Boolean); },
  touchRecent(id) {
    if (!this.getSong(id)) return;
    state.recent = [id, ...state.recent.filter((r) => r !== id)].slice(0, 8);
    persist();
  },

  /* ── nauka ── */
  lessonsDone() { return state.learn.done; },
  setLessonDone(id, done = true) {
    state.learn.done = done ? [...new Set([...state.learn.done, id])] : state.learn.done.filter((d) => d !== id);
    persist();
  },

  songPrefs(id) {
    return { transpose: 0, capo: null, instrument: null, scaleIndex: 0, bpm: null, ...(state.songPrefs[id] || {}) };
  },
  setSongPref(id, key, value) { state.songPrefs[id] = { ...this.songPrefs(id), [key]: value }; persist(); },
  resetSongPrefs(id) { delete state.songPrefs[id]; persist(); },

  /* ── partie gitar (2. i 3. gitara): { [sekcja]: { g2: partia, g3: partia } } ── */
  songParts(id) { return state.parts[id] || {}; },
  /** Utwory, w których są zapisane partie gitar. */
  songsWithParts() { return Object.keys(state.parts).filter((id) => Object.values(state.parts[id] || {}).some((sec) => sec && (sec.g2 || sec.g3)) && this.getSong(id)); },
  part(id, sIdx, g) { return state.parts[id]?.[sIdx]?.[g] || null; },
  setPart(id, sIdx, g, part) {
    const all = { ...(state.parts[id] || {}) };
    const sec = { ...(all[sIdx] || {}) };
    if (part) sec[g] = part; else delete sec[g];
    if (Object.keys(sec).length) all[sIdx] = sec; else delete all[sIdx];
    if (Object.keys(all).length) state.parts[id] = all; else delete state.parts[id];
    persist();
  },

  toggleFavorite(id) {
    state.favorites = state.favorites.includes(id) ? state.favorites.filter((f) => f !== id) : [...state.favorites, id];
    persist();
  },

  exportData() {
    return JSON.stringify({ format: 'improvizator-backup', version: 3, exportedAt: new Date().toISOString(), ...state }, null, 1);
  },
  /**
   * Przywraca kopię zapasową: śpiewniki, utwory (już znormalizowane przez importer, z polem book),
   * ustawienia, preferencje, ulubione i postęp nauki.
   */
  restoreBackup(data, songs) {
    for (const b of data.books || []) {
      if (b && b.id && !this.getBook(b.id)) {
        const nb = { id: String(b.id), name: String(b.name || b.id), created: b.created || Date.now() };
        if (b.cover) nb.cover = b.cover;
        if (Array.isArray(b.categories) && b.categories.length) nb.categories = [...b.categories];
        state.books.push(nb);
      }
    }
    for (const s of songs) {
      const i = state.songs.findIndex((x) => x.id === s.id);
      if (i >= 0) state.songs[i] = s; else state.songs.push(s);
    }
    ensureBooks(state);
    if (data.settings) state.settings = deepMerge(DEFAULT_APP_SETTINGS, data.settings);
    if (data.songPrefs) Object.assign(state.songPrefs, data.songPrefs);
    if (data.parts) Object.assign(state.parts, data.parts);
    if (data.favorites) state.favorites = [...new Set([...state.favorites, ...data.favorites])];
    if (data.learn?.done) state.learn.done = [...new Set([...state.learn.done, ...data.learn.done])];
    persist();
  },
};
