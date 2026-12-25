// tour.js — samouczek „gdzie co jest”: podświetla kolejne elementy ekranu z krótkim opisem.
// steps: [{ target: 'selektor CSS' | null, title, text }] — krok bez celu (lub z celem, którego nie ma) jest wyśrodkowany.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let active = null;

export function tourActive() { return !!active; }
export function closeTour() { active?.finish(false); }

export function runTour(steps, { onDone } = {}) {
  active?.finish(false);
  const root = document.createElement('div');
  root.className = 'tour';
  root.innerHTML = '<div class="tour-spot"></div><div class="tour-card" role="dialog" aria-modal="true" aria-live="polite"></div>';
  document.body.append(root);
  const spot = root.querySelector('.tour-spot');
  const card = root.querySelector('.tour-card');
  let i = 0;
  let settle = 0;

  const targetOf = (step) => {
    const el = step.target ? document.querySelector(step.target) : null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width || r.height ? el : null; // ukryty na tym ekranie – krok pomijamy
  };

  function place() {
    const step = steps[i];
    if (!step || !root.isConnected) return; // samouczek już zamknięty
    const el = targetOf(step);
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(400, vw - 24);
    card.style.width = `${w}px`;
    const ch = card.offsetHeight;
    if (!el) {
      spot.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`;
      card.style.left = `${(vw - w) / 2}px`;
      card.style.top = `${Math.max(12, (vh - ch) / 2)}px`;
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 6;
    const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
    const bottom = Math.min(vh - 4, r.bottom + pad), right = Math.min(vw - 4, r.right + pad);
    spot.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
    let y;
    if (bottom + 12 + ch <= vh - 8) y = bottom + 12;            // pod elementem
    else if (top - 12 - ch >= 8) y = top - 12 - ch;             // nad elementem
    else y = vh - ch - 12;                                       // duży element – karta na dole ekranu
    const x = Math.min(Math.max(12, (left + right) / 2 - w / 2), vw - w - 12);
    card.style.left = `${x}px`;
    card.style.top = `${Math.max(8, y)}px`;
  }

  function show(dir = 1) {
    // pomiń kroki, których element nie istnieje na tym ekranie (np. brak podpowiedzi w utworze)
    while (steps[i] && steps[i].target && !targetOf(steps[i]) && !steps[i].optionalCenter) i += dir;
    if (i < 0) i = 0;
    if (i >= steps.length) { finish(true); return; }
    const step = steps[i];
    const last = i === steps.length - 1;
    card.innerHTML = `
      <div class="tour-step">${i + 1} / ${steps.length}</div>
      <h3>${esc(step.title)}</h3>
      <p>${step.html || esc(step.text)}</p>
      <div class="tour-actions">
        <button class="btn ghost" data-t="skip">${last ? '' : 'Pomiń samouczek'}</button>
        <span>
          ${i > 0 ? '<button class="btn" data-t="prev">Wstecz</button>' : ''}
          <button class="btn primary" data-t="next">${last ? 'Gotowe – gramy!' : 'Dalej'}</button>
        </span>
      </div>`;
    if (last) card.querySelector('[data-t="skip"]').remove();
    targetOf(step)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    requestAnimationFrame(() => { place(); card.querySelector('[data-t="next"]').focus({ preventScroll: true }); });
    clearTimeout(settle); settle = setTimeout(place, 400); // po płynnym przewinięciu strony
  }

  function finish(done) {
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    clearTimeout(settle);
    window.removeEventListener('keydown', onKey, true);
    root.remove();
    active = null;
    onDone?.(done);
  }

  function onKey(e) {
    // samouczek przejmuje klawisze (pedał też), żeby nie sterować utworem pod spodem
    const k = e.key;
    if (['ArrowRight', 'PageDown', 'ArrowDown', 'Enter', ' '].includes(k)) { e.preventDefault(); i++; show(1); }
    else if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(k)) { e.preventDefault(); if (i > 0) { i--; show(-1); } }
    else if (k === 'Escape') { e.preventDefault(); finish(false); }
    else return;
    e.stopImmediatePropagation();
  }

  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (t === 'next') { i++; show(1); }
    else if (t === 'prev') { i--; show(-1); }
    else if (t === 'skip') finish(false);
  });
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  window.addEventListener('keydown', onKey, true);
  active = { finish };
  show(1);
}

/* ───── treść samouczków ───── */

export function homeTourSteps() {
  return [
    { target: null, title: 'Ekran startowy', text: 'Stąd zaczynasz: śpiewniki, nowy utwór, nauka improwizacji i jam. Wrócisz tu zawsze przez „Start” albo logo.' },
    { target: '#hq', title: 'Szukaj wszędzie', text: 'Szukanie we wszystkich śpiewnikach naraz – tytuł, wykonawca albo tonacja.' },
    { target: '#home-books', title: 'Śpiewniki', text: 'Każdy wczytany plik to osobny śpiewnik. „Moje utwory” to Twoje własne – nowe utwory trafiają tam i nie mieszają się ze śpiewnikami.' },
    { target: '#home-actions', title: 'Co chcesz zrobić?', text: 'Dodaj utwór, ucz się improwizacji w krótkich lekcjach z podkładem albo włącz jam w dowolnej tonacji i po prostu graj.' },
    { target: '#w-inst', title: 'Twój instrument', text: 'Gitara albo pianino – lekcje, jam i utwory pokażą właściwy gryf lub klawiaturę.' },
  ];
}

export function libraryTourSteps(inBook = false) {
  return [
    { target: '#q', title: 'Szukaj', text: 'Wpisz tytuł, wykonawcę albo tonację. Polskie znaki nie są potrzebne.' },
    { target: '#cats', title: 'Filtry', text: inBook ? 'Wszystkie utwory śpiewnika, ulubione i kategorie z pliku.' : 'Wszystkie utwory, ulubione i poszczególne śpiewniki.' },
    { target: '.song-list .fav-btn', title: 'Ulubione', text: 'Gwiazdka dodaje utwór do ulubionych – np. zestaw na najbliższą próbę albo nabożeństwo.' },
    { target: '.song-list .song-item', title: 'Otwórz utwór', text: 'Dotknij utworu, żeby przejść do widoku scenicznego. Tam samouczek pokaże resztę.' },
    { target: '.lib-tools', title: 'Wczytaj i dodaj', text: inBook ? '„+ Utwór” dopisuje nowy utwór do tego śpiewnika, „Wczytaj” dodaje utwory z pliku.' : '„+ Utwór” trafia do „Moje utwory”, „Wczytaj” dodaje nowy śpiewnik z pliku.' },
    { target: '#book-actions', title: 'Śpiewnik', text: 'Eksport do pliku (np. dla zespołu albo na inne urządzenie), zmiana nazwy i usunięcie – tylko tego śpiewnika.' },
  ];
}

export function learnTourSteps() {
  return [
    { target: '#ls-viz', title: 'Tu grasz', html: 'Kropki to dźwięki lekcji. Gdy gra podkład, <b>złota</b> to pryma akordu, a <i>niebieskie</i> – reszta akordu, który właśnie brzmi. Jasny prostokąt to pozycja, w której ćwiczysz. W przykładzie zapalają się kolejne grane dźwięki.' },
    { target: '#ls-play', title: 'Posłuchaj i graj', html: '<b>Przykład</b> – aplikacja gra frazę z podkładem. <b>Na zmianę</b> – takt przykładu, potem Twoja kolej. <b>Podkład</b> – sam akompaniament do ćwiczenia.' },
    { target: '#ls-opts', title: 'Tonacja i tempo', text: 'Zmień tonację albo zwolnij tempo – przykład i gryf przestawią się same.' },
    { target: '#ls-text', title: 'Zadania', text: 'Krótko: o co chodzi i co zrobić. Gdy ćwiczenie idzie swobodnie, oznacz lekcję jako ukończoną.' },
  ];
}

export function stageTourSteps(instrument) {
  const piano = instrument === 'piano';
  return [
    { target: null, title: 'Widok sceniczny', text: 'Wszystko, czego potrzebujesz w trakcie grania, jest na jednym ekranie. Pokażę w pół minuty, gdzie co jest.' },
    piano
      ? { target: '#st-viz', title: 'Klawiatura – tu grasz', html: 'Po wybraniu akordu <b>złoty klawisz</b> to bas (lewa ręka), a <i>niebieskie</i> to chwyt prawej ręki. Kropki to skala do improwizacji: pełne – pentatonika, puste kółka – reszta skali, biała obwódka – tonika. Dotknij klawisza, żeby go usłyszeć.' }
      : { target: '#st-viz', title: 'Gryf – tu grasz', html: '<b>Złota</b> kropka to podstawa granego akordu, <i>niebieskie</i> – jego pozostałe dźwięki. Pełne szare kropki to pentatonika – bezpieczne przez cały utwór, puste kółka to reszta skali. Biała obwódka – tonika, „dom” tonacji. Przy capo kropki nazywają się tak jak w chwytach. Dotknij kropki, żeby usłyszeć dźwięk.' },
    { target: '#st-now .now-chord', title: 'Bieżący akord', text: 'Duży akord to ten, który gra teraz. W trakcie prowadzenia obok pojawia się strzałka z następnym akordem.' },
    { target: '#st-coach', title: 'Co grać w tej sekcji', html: 'Podpowiedzi policzone z akordów <b>tego utworu</b>: skala (i dlaczego), pozycja, dźwięk, na którym warto wylądować przy bieżącym akordzie, dźwięk wspólny i akordy, przy których zmienia się jeden dźwięk. Zmienia się razem z sekcją.' },
    { target: '#st-viz .fb-window', title: 'Pozycja sekcji', text: 'Jasna ramka to miejsce na gryfie (albo rejestr klawiatury) dla bieżącej sekcji: zwrotka nisko, refren wyżej. Cały plan utworu znajdziesz w menu ☰.' },
    { target: '.st-hints', title: 'Podpowiedzi', text: 'Akordy spoza tonacji i zmiany tonacji w sekcjach – policzone z akordów, żeby nic cię nie zaskoczyło.' },
    { target: '#st-tabs', title: 'Sekcje', text: 'Każda sekcja ma numer. W trakcie prowadzenia dotknięcie zakładki ustawia skok po dograniu bieżącej sekcji; drugie dotknięcie tej samej – od następnego taktu. Przycisk obok pokazuje wszystkie sekcje naraz i „jeszcze raz”.' },
    { target: '.st-sections .scard', title: 'Forma utworu', text: 'Wszystkie sekcje po kolei. Dotknij akordu – podświetli się na instrumencie. Dotknij nazwy sekcji, żeby do niej przejść.' },
    { target: '#st-key', title: 'Tonacja i capo', text: 'Dotknij, żeby zmienić tonację (półtonami albo z listy) i capo. Akordy, skala i kształty przestawią się same.' },
    { target: '#st-go', title: 'Prowadź', text: 'Aplikacja sama idzie przez utwór w tempie – nie musisz niczego klikać. Przycisk obok wybiera: Forma (sekcje po kolei) albo Pętla (sekcja powtarza się, aż ją zmienisz). Brak tempa? Wystukaj je w menu (Tap).' },
    { target: '#st-menu-btn', title: 'Menu utworu', text: 'Gitara albo pianino, tempo, rodzaj skali, współbrzmienia i edycja utworu. Stąd uruchomisz też ten samouczek ponownie.' },
    { target: null, title: 'Pedał i klawiatura', html: 'Ręce zostają na instrumencie: <b>→</b> następna sekcja, <b>←</b> poprzednia, przytrzymaj <b>→</b> – jeszcze raz ta sekcja, przytrzymaj <b>←</b> – skok od następnego taktu, <b>spacja</b> start/stop, numer – skok do sekcji. Współbrzmienia (tercje, seksty) włączysz w menu ☰ albo klawiszem <b>W</b>. Większość pedałów Bluetooth do nut działa od razu.' },
  ];
}
