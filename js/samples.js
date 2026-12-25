// Paczki dźwięków (sample): własne nagrania instrumentów zamiast syntezy.
// Pliki WAV / MP3 / OGG / M4A nazwane nutą (C4.wav, Piano_F#3.ogg, Db5.mp3) albo numerem MIDI (060.wav).
// Trzymane w IndexedDB przeglądarki – działają offline, nic nie wychodzi z urządzenia.

const DB = 'improvizator-samples', STORE = 'packs';
export const SAMPLE_VOICES = [
  { value: 'piano', label: 'Fortepian' },
  { value: 'epiano', label: 'Piano elektryczne' },
  { value: 'pad', label: 'Plama (pad)' },
  { value: 'guitar', label: 'Gitara akustyczna' },
  { value: 'eguitar', label: 'Gitara elektryczna' },
  { value: 'organ', label: 'Organy' },
];

const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 };
/** Nuta z nazwy pliku → MIDI (C4 = 60) albo null. */
export function midiFromName(name) {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  const m = base.match(/(?:^|[^A-Za-z])([A-H])(#|♯|b|♭|s)?(-?[0-8])(?![0-9])/) || base.match(/^([A-H])(#|♯|b|♭|s)?(-?[0-8])$/);
  if (m) {
    const acc = m[2] === '#' || m[2] === '♯' || m[2] === 's' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
    const midi = 12 * (Number(m[3]) + 1) + NOTE[m[1]] + acc;
    return midi >= 12 && midi <= 120 ? midi : null;
  }
  const n = base.match(/(?:^|\D)(\d{2,3})(?:\D|$)/);
  if (n && Number(n[1]) >= 21 && Number(n[1]) <= 108) return Number(n[1]);
  return null;
}

function open() {
  return new Promise((res, rej) => {
    if (!globalThis.indexedDB) { rej(new Error('Ta przeglądarka nie zapisuje plików dźwiękowych.')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}

/** Lista paczek (bez plików): [{ id, name, voice, count, active }]. */
export async function listPacks() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).map(({ id, name, voice, files, active }) => ({ id, name, voice, count: files.length, active: !!active }));
}

/** Zapis paczki z plików; zwraca { id, count, skipped:[nazwy bez nuty] }. Nowa paczka staje się aktywna dla swojego instrumentu. */
export async function savePack(name, voice, fileList) {
  const files = [], skipped = [];
  for (const f of fileList) {
    if (!/\.(wav|mp3|ogg|oga|m4a|aac|flac|webm)$/i.test(f.name)) continue;
    const midi = midiFromName(f.name);
    if (midi === null) { skipped.push(f.name); continue; }
    files.push({ midi, name: f.name, data: await f.arrayBuffer() });
  }
  if (!files.length) return { id: null, count: 0, skipped };
  const id = `${voice}-${Date.now()}`;
  const all = await tx('readonly', (s) => s.getAll());
  await tx('readwrite', (s) => {
    for (const p of all || []) if (p.voice === voice && p.active) s.put({ ...p, active: false });
    s.put({ id, name: name || `Paczka ${new Date().toLocaleDateString('pl-PL')}`, voice, files, active: true });
  });
  invalidate();
  return { id, count: files.length, skipped };
}

export async function setActive(id, on) {
  const all = await tx('readonly', (s) => s.getAll());
  const pack = (all || []).find((p) => p.id === id); if (!pack) return;
  await tx('readwrite', (s) => {
    for (const p of all) if (p.voice === pack.voice && p.active && p.id !== id) s.put({ ...p, active: false });
    s.put({ ...pack, active: !!on });
  });
  invalidate();
}

export async function deletePack(id) {
  await tx('readwrite', (s) => s.delete(id));
  invalidate();
}

/* ───── wczytanie do AudioContext: głos → posortowane [{ midi, buffer }] ───── */
let loaded = null, loading = null;
const listeners = new Set();
export function onSamplesChange(fn) { listeners.add(fn); }
function invalidate() { loaded = null; loading = null; for (const fn of listeners) fn(); }

/** Dekoduje aktywne paczki (raz na zmianę). */
export async function loadActive(ctx) {
  if (loaded) return loaded;
  if (loading) return loading;
  loading = (async () => {
    const out = {};
    let all = [];
    try { all = await tx('readonly', (s) => s.getAll()); } catch { all = []; }
    for (const p of all || []) {
      if (!p.active) continue;
      const list = [];
      for (const f of p.files) {
        try { list.push({ midi: f.midi, buffer: await ctx.decodeAudioData(f.data.slice(0)) }); } catch { /* plik nie do odczytania – pomijamy */ }
      }
      if (list.length) out[p.voice] = list.sort((a, b) => a.midi - b.midi);
    }
    loaded = out;
    return out;
  })();
  return loading;
}
/** Najbliższa próbka dla dźwięku (bez czekania – null, gdy paczka jeszcze się nie wczytała). */
export function nearestSample(voice, midi) {
  const list = loaded?.[voice]; if (!list?.length) return null;
  let best = list[0];
  for (const s of list) if (Math.abs(s.midi - midi) < Math.abs(best.midi - midi)) best = s;
  return best;
}
