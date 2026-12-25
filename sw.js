// sw.js — offline: cała aplikacja w cache; nowa wersja = zmiana CACHE
const CACHE = 'improvizator-v2.29.1';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css', './css/fonts.css', './css/rubryka.css', './css/r17-scena.css', './css/r17-edytor.css', './css/r17-ekrany.css', './css/r22-scena.css', './css/r22-edytor.css', './css/r22-ekrany.css', './css/r24-scena.css', './css/r24-edytor.css', './css/r24-ekrany.css', './css/r25-scena.css', './css/r25-edytor.css', './css/r25-ekrany.css', './css/r26-scena.css', './css/r26-edytor.css', './css/r26-ekrany.css', './css/r27-nagranie.css',
  './fonts/ibm-plex-sans-latin-400-normal.woff2', './fonts/ibm-plex-sans-latin-ext-400-normal.woff2', './fonts/ibm-plex-sans-latin-600-normal.woff2', './fonts/ibm-plex-sans-latin-500-normal.woff2', './fonts/ibm-plex-sans-latin-ext-500-normal.woff2', './fonts/ibm-plex-sans-latin-ext-600-normal.woff2',
  './fonts/ibm-plex-sans-condensed-latin-600-normal.woff2', './fonts/ibm-plex-sans-condensed-latin-ext-600-normal.woff2', './fonts/source-serif-4-latin-wght-normal.woff2', './fonts/source-serif-4-latin-ext-wght-normal.woff2',
  './js/app.js', './js/store.js', './js/stage.js', './js/harmony.js', './js/learn.js', './js/lessons.js', './js/icons.js', './js/covers.js', './js/coach.js', './js/arranger.js',
  './js/chords.js', './js/guitarShapes.js', './js/dialog.js', './js/tour.js', './js/windowControls.js', './js/importer.js', './js/pdfImport.js', './js/audioAnalyze.js', './js/audioView.js', './js/lyricsTranscribe.js', './js/vocalSep.js', './js/lyricsAlign.js', './js/whisperWorker.js', './js/chordNet.js', './js/chordNetWasm.js', './js/chordNetWeights.js', './js/songExport.js', './js/audio.js', './js/timeline.js', './js/parts.js', './js/partsView.js',
  './js/instruments.js', './js/songText.js', './js/samples.js', './js/creator.js', './js/editor.js', './js/editorView.js', './js/pianoEditor.js', './js/pianoEditorView.js', './js/engrave.js', './js/engravePiano.js', './js/editorLessons.js', './src/lib/chordTools.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

// Izolacja strony (COOP/COEP): pozwala modelom AI liczyć na kilku wątkach procesora (kilka razy szybciej).
// Dotyczy tylko dokumentu aplikacji; pliki z CDN i modele są pobierane przez CORS, więc dalej działają.
function isolate(res) {
  if (!res || res.type === 'opaque' || res.status === 0) return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// cache-first dla plików aplikacji, sieć jako zapas (i dociąganie do cache)
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // tylko samodzielne okno aplikacji; w ramce (np. podgląd na claude.ai) bez zmian
  // wątki w tle (Whisper) muszą mieć te same nagłówki co strona izolowana
  const doc = (e.request.mode === 'navigate' && e.request.destination === 'document') || e.request.destination === 'worker';
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('./index.html'))).then((res) => (doc ? isolate(res) : res))
  );
});
