// lessons.js — treść nauki improwizacji: lekcje, progresje podkładu i zapis fraz przykładowych.
//
// Fraza (demo) to stopnie skali względem toniki tonacji lekcji, z długością w uderzeniach:
//   „3:2” – 3. stopień przez 2 uderzenia, „5” – 5. stopień przez 1 uderzenie, „-” – pauza,
//   „b3”, „#4” – stopień obniżony / podwyższony, „1'” – oktawa wyżej, „6,” – oktawa niżej,
//   „3+5:2” – dwa dźwięki razem (współbrzmienie). Kreski „|” oddzielają takty (tylko dla czytelności).

import { transposeChord, noteToPc } from '../src/lib/chordTools.js';

const DEGREE = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };

/** Półtony stopnia względem toniki, np. "b3" → 3, "1'" → 12, "6," → -3. */
export function degreeToSemis(tok) {
  const m = /^([b#]?)([1-7])('*|,*)$/.exec(tok);
  if (!m) throw new Error(`Nieznany stopień „${tok}”`);
  const acc = m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0;
  const oct = m[3].startsWith("'") ? m[3].length : -m[3].length;
  return DEGREE[m[2]] + acc + 12 * oct;
}

/** Fraza → { events: [{ beat, dur, semis:[...] }], beats } (pauzy nie są zdarzeniami). */
export function parsePhrase(src) {
  const events = [];
  let beat = 0;
  for (const tok of String(src || '').replace(/\|/g, ' ').split(/\s+/).filter(Boolean)) {
    const [notes, d] = tok.split(':');
    const dur = d === undefined ? 1 : Number(d);
    if (!(dur > 0)) throw new Error(`Zła długość w „${tok}”`);
    if (notes !== '-') events.push({ beat, dur, semis: notes.split('+').map(degreeToSemis) });
    beat += dur;
  }
  return { events, beats: beat };
}

/** Progresje podkładu zapisane w C-dur / a-moll; transponowane do tonacji lekcji. */
export const PROGRESSIONS = {
  'I-V-vi-IV': { mode: 'major', label: 'I – V – vi – IV', chords: ['C', 'G', 'Am', 'F'] },
  'I-IV-V-I': { mode: 'major', label: 'I – IV – V – I', chords: ['C', 'F', 'G', 'C'] },
  'I-vi-IV-V': { mode: 'major', label: 'I – vi – IV – V', chords: ['C', 'Am', 'F', 'G'] },
  'vi-IV-I-V': { mode: 'major', label: 'vi – IV – I – V', chords: ['Am', 'F', 'C', 'G'] },
  'I-IV': { mode: 'major', label: 'I – IV (dwa akordy)', chords: ['C', 'C', 'F', 'F'] },
  'ii-V-I': { mode: 'major', label: 'ii – V – I (jazzowo)', chords: ['Dm7', 'G7', 'Cmaj7', 'Cmaj7'] },
  'I-II': { mode: 'major', label: 'I – II (lidyjsko)', chords: ['C', 'D', 'C', 'D'] },
  'I-bVII-IV-I': { mode: 'major', label: 'I – bVII – IV – I (miksolidyjsko)', chords: ['C', 'Bb', 'F', 'C'] },
  'i-VI-III-VII': { mode: 'minor', label: 'i – VI – III – VII', chords: ['Am', 'F', 'C', 'G'] },
  'i-iv-v-i': { mode: 'minor', label: 'i – iv – v – i', chords: ['Am', 'Dm', 'Em', 'Am'] },
  'i-VII-VI-VII': { mode: 'minor', label: 'i – VII – VI – VII', chords: ['Am', 'G', 'F', 'G'] },
  'i-IV': { mode: 'minor', label: 'i – IV (dorycko)', chords: ['Am', 'D', 'Am', 'D'] },
  'i-V7': { mode: 'minor', label: 'i – V7 (harmonicznie)', chords: ['Am', 'E7', 'Am', 'E7'] },
};

export const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const MINOR_KEYS = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

/** Akordy progresji w tonacji key ('G', 'Em'…). */
export function progressionChords(progId, key) {
  const p = PROGRESSIONS[progId];
  const from = p.mode === 'minor' ? 'A' : 'C';
  const tonic = key.replace(/m$/, '');
  const semis = ((noteToPc(tonic) - noteToPc(from)) % 12 + 12) % 12;
  return p.chords.map((c) => transposeChord(c, semis, { targetKey: key }));
}

/** MIDI toniki frazy: rejestr wygodny dla instrumentu (gitara E3–D#4, klawiatura G3–F#4). */
export function tonicMidi(key, instrument) {
  const pc = noteToPc(key.replace(/m$/, ''));
  return instrument === 'piano' ? 55 + ((pc - 7 + 12) % 12) : 52 + ((pc - 4 + 12) % 12);
}

/*
 * Lekcje. Pola: id, group, title, short, key (domyślna tonacja), prog, bpm, view (co widać na instrumencie:
 * penta | penta+ | full), shapes (współbrzmienia na gryfie: thirds | sixths), demo (fraza), what (na czym polega),
 * steps (zadania), tip. Tekst zależny od instrumentu: { guitar, piano }.
 */
export const LESSONS = [
  {
    id: 'akordy', group: 'Podstawy', title: 'Akordy – gdzie położyć ręce', short: 'Zanim zaczniesz improwizować: zagraj podkład do piosenki', guide: true,
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    what: 'Nie musisz umieć grać, żeby zacząć. W widoku utworu przełącz „Skala” na „Akordy”: aplikacja pokaże dokładnie, gdzie położyć palce dla każdego akordu piosenki – i co będzie następne. Z podkładem usłyszysz, czy trafiasz.',
    steps: [
      { guitar: 'Diagram to gryf widziany z przodu: pionowe linie to struny (najgrubsza – z brzegu oznaczonego basem; dla leworęcznych odwrotnie), poziome – progi. Cyfra w kółku to palec ręki na gryfie: 1 wskazujący, 2 środkowy, 3 serdeczny, 4 mały.', piano: 'Lewa ręka gra jeden klawisz – bas (złoty, małym palcem). Prawa ręka gra trzy klawisze naraz – akord (niebieskie, palcami 1–3–5, czyli kciuk, środkowy i mały).' },
      { guitar: '× nad struną – tej struny nie uderzaj; o – pusta struna, gra bez dociskania. Złota kropka to bas akordu: od tej struny zaczynasz uderzenie.', piano: 'Przerywane kółka to klawisze następnego akordu. Często jeden albo dwa klawisze zostają na miejscu – przesuwasz tylko resztę palców.' },
      'Otwórz utwór poniżej (albo dowolny), włącz „Akordy” i dotykaj kolejnych akordów w sekcjach. Ćwicz zmianę między dwoma akordami, aż pójdzie bez patrzenia.',
      'Włącz „♫ Podkład” i „Prowadź” w wolnym tempie (menu ☰ → Tempo). Na początek graj tylko na „raz” każdego taktu – akord zmienia się razem z podkładem.',
      'Gdy akordy idą płynnie, przełącz na „Skala” – i zacznij od lekcji „Pięć bezpiecznych dźwięków”.',
    ],
    tip: 'Przełącznik Gitara / Pianino jest nad instrumentem – możesz zmieniać w trakcie piosenki, bez zatrzymywania.',
  },
  {
    id: 'pentatonika', group: 'Podstawy', title: 'Pięć bezpiecznych dźwięków', short: 'Pentatonika durowa – od niej wszystko się zaczyna',
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta',
    demo: "1 2 3 5 | 6 1' 2' 1' | 6 5 3 2 | 1:4",
    what: 'Pentatonika durowa to pięć dźwięków skali tonacji: 1, 2, 3, 5 i 6. Brakuje w niej 4 i 7 – właśnie tych, które najczęściej „gryzą się” z akordami. Dlatego w tonacji utworu prawie każdy jej dźwięk zabrzmi dobrze na każdym akordzie.',
    steps: [
      'Posłuchaj przykładu: skala w górę i w dół, po jednym dźwięku na uderzenie.',
      'Włącz „Na zmianę” – takt przykładu, takt Twój. Powtarzaj to samo.',
      { guitar: 'Zagraj skalę do podkładu w podświetlonej pozycji (4 progi pod palcami), aż przestaniesz patrzeć na gryf.', piano: 'Zagraj skalę prawą ręką do podkładu – klawisze z kropkami, od toniki (kropka z białą obwódką) w górę i z powrotem.' },
    ],
    tip: 'Kropka z białą obwódką to tonika. Na niej frazy brzmią na „koniec zdania”.',
  },
  {
    id: 'ladowanie', group: 'Podstawy', title: 'Lądowanie na dźwiękach akordu', short: 'Złote i niebieskie kropki – gdzie się zatrzymać',
    key: 'G', prog: 'I-V-vi-IV', bpm: 70, view: 'penta+',
    demo: '3:2 2 1 | 2:3 1 | 3:2 5 3 | 1:3 -',
    what: 'Melodia brzmi pewnie, gdy na początku taktu – tam, gdzie zmienia się akord – stoi dźwięk tego akordu. Pomiędzy możesz chodzić po skali dowolnie. Na instrumencie dźwięki bieżącego akordu są wyróżnione i zmieniają się razem z podkładem.',
    steps: [
      'Włącz „Podkład”. Na każdą zmianę akordu zagraj JEDEN długi dźwięk akordu (złoty – podstawa albo niebieski).',
      'Teraz dodaj 2–3 dźwięki skali przed nim – tak, żeby na „raz” trafić w dźwięk akordu.',
      'Posłuchaj przykładu i porównaj: każdy takt zaczyna się od dźwięku akordu.',
    ],
    tip: 'Nie musisz trafiać zawsze – wystarczy na „raz” i na końcu frazy.',
  },
  {
    id: 'pytanie-odpowiedz', group: 'Melodia', title: 'Pytanie i odpowiedź', short: 'Frazy, które ze sobą rozmawiają',
    key: 'G', prog: 'I-IV-V-I', bpm: 72, view: 'penta+',
    demo: '1 2 3:2 | 5:3 - | 2 3 5:2 | 3 2 1:2',
    what: 'Improwizacja to rozmowa. „Pytanie” (2 takty) kończy się otwarcie – na 2 albo 5. „Odpowiedź” (kolejne 2 takty) zaczyna się podobnie, ale kończy na 1 – i wtedy brzmi jak kropka na końcu zdania.',
    steps: [
      'Posłuchaj: pytanie kończy się zawieszonym 5. stopniem, odpowiedź wraca do toniki.',
      'Włącz „Na zmianę”. Gdy aplikacja zagra frazę, odpowiedz własną – podobnym rytmem, inną melodią.',
      'Graj z podkładem: 2 takty pytania, 2 takty odpowiedzi, a między nimi oddech.',
    ],
    tip: 'Krótko i z pauzami. Dwie frazy z oddechem brzmią lepiej niż ciągły strumień dźwięków.',
  },
  {
    id: 'rytm', group: 'Melodia', title: 'Rytm ważniejszy niż dźwięki', short: 'Trzy dźwięki, dużo muzyki',
    key: 'G', prog: 'I-V-vi-IV', bpm: 76, view: 'penta+',
    demo: '3:.5 3:.5 2 3:2 | - 2:.5 2:.5 2:2 | 3:.5 3:.5 5 3:2 | - 2:.5 1:.5 1:2',
    what: 'Słuchacz pamięta rytm, a nie wysokość dźwięków. Ten przykład używa tylko trzech dźwięków (1., 2. i 3. stopnia skali), a brzmi jak melodia – bo ma powtarzający się rytm i pauzy. Pauza na „raz” to mocny efekt: fraza wchodzi chwilę później.',
    steps: [
      'Wybierz 2 sąsiednie dźwięki skali. Graj tylko nimi, zmieniając rytm: długie, krótkie, pauzy.',
      'Powtórz jeden rytm przez 4 takty – zmieniaj tylko dźwięki.',
      'Na zmianę z aplikacją: odpowiadaj dokładnie tym samym rytmem.',
    ],
    tip: 'Zacznij frazę na „i” (między uderzeniami) albo po pauzie na „raz” – od razu brzmi ciekawiej.',
  },
  {
    id: 'motyw', group: 'Melodia', title: 'Motyw i sekwencja', short: 'Jeden pomysł przesuwany po skali',
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    demo: "1 2 3:2 | 2 3 5:2 | 3 5 6:2 | 5 6 1':2",
    what: 'Nie trzeba ciągle wymyślać nowych fraz. Weź krótki motyw (3 dźwięki) i zagraj go od kolejnego dźwięku skali – to sekwencja. Ucho słyszy powtórzenie i rozwój naraz, a solo ma kierunek.',
    steps: [
      'Posłuchaj: ten sam rytm i kształt, za każdym razem stopień wyżej.',
      'Wymyśl własny motyw 3–4 dźwięków i przesuwaj go w górę, potem w dół.',
      'Graj motyw 2 razy bez zmian, a za trzecim razem zmień jego koniec.',
    ],
    tip: 'Dobry motyw zaśpiewasz. Jeśli nie da się go zanucić – jest za długi.',
  },
  {
    id: 'przejsciowe', group: 'Melodia', title: 'Dźwięki przejściowe: 4 i 7', short: 'Pełna skala – puste kółka w ruchu',
    key: 'G', prog: 'I-V-vi-IV', bpm: 70, view: 'penta+',
    demo: '3 4 5:2 | 7, 1 2:2 | 3:2 2 1 | 6, 7, 1:2',
    what: 'Małe kółka to pozostałe dźwięki skali – 4. i 7. stopień (w G-dur: C i F#). Są dobre „w przejściu”, pomiędzy dźwiękami pentatoniki, ale nie warto się na nich zatrzymywać. Wyjątek: gdy należą do bieżącego akordu – 7 na akordzie V (D), 4 na akordzie IV (C) – wtedy wolno na nich stać.',
    steps: [
      'Posłuchaj: 4 łączy 3 z 5, a 7 jest dźwiękiem akordu V – tu można się zatrzymać.',
      'Graj pentatonikę i dodawaj puste kółka tylko pomiędzy dwiema pełnymi kropkami.',
      'Sprawdź uchem: zatrzymaj się na 4 przy akordzie I (zgrzyta), a potem przy akordzie IV (pięknie).',
    ],
    tip: 'Szybko przez puste kółka, wolno na pełnych.',
  },
  {
    id: 'tercje', group: 'Współbrzmienia', title: 'Tercje – dwa dźwięki razem', short: 'Najprostsze współbrzmienie, które zawsze pasuje',
    key: 'G', prog: 'I-V-vi-IV', bpm: 68, view: 'penta+', shapes: 'thirds',
    demo: '3+5:2 2+4 3+5 | 7,+2:2 1+3 7,+2 | 1+3:3 7,+2 | 6,+1:4',
    what: 'Tercja to dwa dźwięki skali odległe o jeden: 1+3, 2+4, 3+5… Brzmią słodko i pełniej niż pojedynczy dźwięk. Na instrumencie kształty połączone linią to tercje z dźwięków bieżącego akordu – grasz je razem.',
    steps: [
      { guitar: 'Graj kształty z linią na dwóch sąsiednich strunach (zwykle dwóch najwyższych), jeden kształt na akord.', piano: 'Graj prawą ręką dwa dźwięki naraz (palce 1+3 albo 2+4), jeden kształt na akord.' },
      'Posłuchaj przykładu: tercje idą równolegle w górę i w dół po skali.',
      'W widoku utworu włącz „Współbrzmienia: tercje” (przycisk przy akordzie albo klawisz W) – aplikacja pokaże kształty dla każdego akordu piosenki.',
    ],
    tip: 'Tercje w górnym rejestrze nad zespołem brzmią jak drugi głos – idealne do refrenu.',
  },
  {
    id: 'seksty', group: 'Współbrzmienia', title: 'Seksty – szerzej i cieplej', short: 'Odwrócone tercje z przestrzenią w środku',
    key: 'G', prog: 'I-V-vi-IV', bpm: 66, view: 'penta+', shapes: 'sixths',
    demo: "3+1':2 5+3':2 | 2+7:2 7,+5:2 | 1+6:2 3+1':2 | 1+6:2 6,+4:2",
    what: 'Seksta to tercja odwrócona: dolny dźwięk idzie o oktawę w górę i powstaje szerszy interwał. Brzmi ciepło i „gospelowo”, dobrze sprawdza się w spokojnych utworach.',
    steps: [
      { guitar: 'Kształty sekst leżą na strunach z jedną struną pomiędzy – tłum środkową struną albo graj palcami.', piano: 'Graj prawą ręką kciukiem i 4.–5. palcem – sekstą obejmiesz dwa dźwięki akordu.' },
      'Na każdy akord jedna seksta: posłuchaj przykładu, potem graj na zmianę.',
      'Przesuwaj sekstę o stopień skali w górę lub w dół na długich akordach.',
    ],
    tip: 'Seksty + przytrzymanie dźwięku = gotowe tło pod modlitwę lub słowo.',
  },
  {
    id: 'arpeggio', group: 'Współbrzmienia', title: 'Akord rozłożony (arpeggio)', short: 'Melodia zbudowana z samego akordu',
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    demo: "1 3 5 3 | 5, 7, 2 5 | 6, 1 3 6 | 4, 6, 1 4",
    what: 'Arpeggio to dźwięki akordu zagrane po kolei. Każdy takt brzmi wtedy dokładnie jak harmonia – to najpewniejszy sposób, żeby słuchacz usłyszał zmianę akordu w samej melodii.',
    steps: [
      'Posłuchaj: w każdym takcie wyłącznie dźwięki bieżącego akordu.',
      'Graj z podkładem arpeggio w górę na każdy akord, potem w dół.',
      'Połącz: pół taktu arpeggio, pół taktu skala – i na „raz” znów dźwięk akordu.',
    ],
    tip: 'Szukaj najbliższego dźwięku następnego akordu – ręka prawie się nie rusza.',
  },
  {
    id: 'sus', group: 'Uwielbienie', title: 'Ozdobniki sus: 4 i 2', short: 'Najczęstszy ozdobnik w muzyce uwielbienia',
    key: 'G', prog: 'I-V-vi-IV', bpm: 68, view: 'penta+',
    demo: '3:2 4 3 | 7,:2 1 7, | 1:2 2 1 | 6,:2 5, 6,',
    what: 'Na każdym akordzie zamień na chwilę jego tercję na sąsiedni dźwięk – 4 (sus4) albo 2 (sus2) – i wróć. Brzmi „otwarcie” i nigdy nie zgrzyta, bo zaraz wraca do akordu. To ozdobnik, który słychać w niemal każdej spokojnej piosence uwielbienia.',
    steps: [
      { guitar: 'Na gitarze: tercja akordu, hammer-on na dźwięk wyżej, pull-off z powrotem – jednym palcem.', piano: 'Na pianinie: w chwycie prawej ręki zamień tercję na sąsiedni klawisz i wróć (jak przednutka).' },
      'Posłuchaj: na G, D i Em ozdobnik idzie w górę (sus4), na C w dół (sus2) – bo sus4 do C wyszedłby spoza tonacji.',
      'W widoku utworu włącz „Współbrzmienia: trójdźwięki” – kółka „4” i „2” pokazują, gdzie leży ozdobnik dla każdego akordu.',
    ],
    tip: 'Ozdobnik zagraj raz na akord, najlepiej na końcu frazy wokalu – nie w trakcie śpiewu.',
  },
  {
    id: 'dron', group: 'Uwielbienie', title: 'Dźwięk wspólny (dron)', short: 'Jeden dźwięk przez cały refren – akordy zmieniają się pod nim',
    key: 'G', prog: 'I-V-vi-IV', bpm: 66, view: 'penta+',
    demo: "5+5':4 | 5+5':4 | 5+5':2 2+2':2 | 2+2':4",
    what: 'Niektóre dźwięki pasują do każdego akordu progresji – w G–D–Em–C to D (5) i A (2). Trzymasz je, a harmonia zmienia się pod spodem: raz brzmią stabilnie, raz jak rozmarzone add9. To podstawa ambientowych partii gitary i padów na klawiszach.',
    steps: [
      { guitar: 'Graj ten sam dźwięk w dwóch oktawach (kształt oktawy: dwie struny z jedną pomiędzy) i pozwól mu wybrzmieć.', piano: 'Trzymaj prawą ręką oktawę tego samego dźwięku, a lewą zmieniaj bas akordów.' },
      'Posłuchaj: przez 3 takty ten sam dźwięk, potem przejście na drugi wspólny dźwięk.',
      'Z podkładem: wybierz dźwięk wspólny i graj go rytmicznie (ósemki) przez cały obieg – a potem zmień na drugi.',
    ],
    tip: 'Dźwięk wspólny znajdziesz sam: to ten, który jest kropką (nie małym kółkiem) przy każdym akordzie utworu.',
  },
  {
    id: 'moll', group: 'Moll', title: 'Moll: ta sama skala, inny dom', short: 'Pentatonika molowa w utworach molowych',
    key: 'Em', prog: 'i-VI-III-VII', bpm: 72, view: 'penta',
    demo: "1 b3 4 5 | b7 1':3 | b7 5 4 b3 | 4:3 -",
    what: 'Pentatonika molowa to te same dźwięki co durowa tonacji równoległej – e-moll ma dźwięki G-dur – tylko „domem” jest tonika molowa. W utworze molowym zaczynaj i kończ frazy na niej, a brzmienie od razu zrobi się molowe.',
    steps: [
      'Posłuchaj przykładu: frazy krążą wokół toniki (biała obwódka).',
      { guitar: 'Zagraj skalę w pozycji przy siodełku (progi 0–3) – to najpopularniejszy kształt w muzyce gitarowej.', piano: 'Zagraj skalę od toniki w górę i w dół – w e-moll to same białe klawisze.' },
      'Na zmianę z aplikacją, potem sam: każda Twoja fraza kończy się na tonice.',
    ],
    tip: 'Każda tonacja durowa ma swoją molową bliźniaczkę 3 półtony niżej: G – e, D – h, C – a.',
  },
  {
    id: 'skale', group: 'Skale w praktyce', title: 'Która skala kiedy?', short: 'Czym skale różnią się w praktyce – bez teorii', guide: true,
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    what: 'Skala to po prostu zestaw dźwięków, które pasują do akordów. Różnią się jednym, dwoma dźwiękami – i to one dają kolor. Nie musisz znać teorii: wystarczy wiedzieć, jak skala brzmi i jaki akord w piosence ją „wywołuje”.',
    table: [
      { name: 'Pentatonika durowa', sound: 'jasno, bezpiecznie, śpiewnie', when: 'zawsze w utworze durowym – od niej zaczynaj', lesson: 'pentatonika' },
      { name: 'Pentatonika + reszta skali (domyślna)', sound: 'jak melodia piosenki', when: 'gdy chcesz grać schodkami; puste kółka tylko w przejściu', lesson: 'przejsciowe' },
      { name: 'Pentatonika molowa', sound: 'poważnie, głęboko, trochę bluesowo', when: 'utwory molowe', lesson: 'moll' },
      { name: 'Lidyjska', sound: 'marzycielsko, „unosi się”', when: 'spokojne intro, modlitwa; w piosence pojawia się akord II-dur (w G: A-dur)', lesson: 'lidyjska' },
      { name: 'Miksolidyjska', sound: 'radośnie, rockowo, z energią', when: 'w piosence jest akord bVII (w G: F-dur); żywe refreny', lesson: 'miksolidyjska' },
      { name: 'Dorycka', sound: 'moll, ale jasny – z nadzieją', when: 'utwór molowy z akordem IV-dur (w e-moll: A-dur)', lesson: 'dorycka' },
      { name: 'Molowa harmoniczna', sound: 'dramatycznie, orientalnie, napięcie', when: 'utwór molowy z akordem V-dur (w e-moll: H7) – np. przed refrenem', lesson: 'harmoniczna' },
      { name: 'Pod bieżący akord', sound: 'skala zmienia się z każdym akordem', when: 'gdy akordy wychodzą poza tonację – dla zaawansowanych', lesson: null },
    ],
    steps: [
      'Nie wiesz, którą wybrać? Zostaw domyślną: pentatonika + reszta skali. Pasuje do 9 na 10 utworów.',
      'Tryby (lidyjski, miksolidyjski, dorycki, harmoniczna) włączaj tylko wtedy, gdy w piosence jest akord, który je „wywołuje” – patrz tabela. Aplikacja pokazuje takie akordy w podpowiedzi „spoza tonacji”.',
      'W każdej lekcji skali posłuchaj przykładu dwa razy: za pierwszym razem całości, za drugim – tylko charakterystycznego dźwięku.',
      'Skalę zmienisz w widoku utworu (menu ☰) albo w Ustawieniach → Scena.',
    ],
    tip: 'Różnicę najlepiej słychać na jednym, długim akordzie. W jamie wybierz progresję, która „wywołuje” skalę, i porównaj ze zwykłą pentatoniką.',
  },
  {
    id: 'lidyjska', group: 'Skale w praktyce', title: 'Lidyjska – marzycielsko', short: 'Podwyższona 4: dźwięk, który się unosi',
    key: 'G', prog: 'I-II', bpm: 64, view: 'mode:lydian',
    demo: "3 #4 5:2 | #4:2 3 2 | 3 #4 5 6 | #4:3 -",
    what: 'Skala lidyjska to zwykła skala durowa z jednym zmienionym dźwiękiem: 4 jest o pół tonu wyżej (w G: C# zamiast C). Ten dźwięk nie chce wrócić – zawisa w powietrzu. Pasuje, gdy po akordzie I pojawia się akord II-dur (w G: A-dur).',
    steps: [
      'Posłuchaj: charakterystyczny dźwięk to #4 (C#) – w drugim i czwartym takcie stoi na nim fraza.',
      'Z podkładem G–A graj zwykłą pentatonikę, a potem dodaj #4 na akordzie A. Usłysz różnicę.',
      'Spróbuj długiego #4 na akordzie G – to „filmowe”, marzycielskie brzmienie.',
    ],
    tip: 'Idealna do cichego intro albo podkładu pod modlitwę. W szybkim refrenie raczej nie.',
  },
  {
    id: 'miksolidyjska', group: 'Skale w praktyce', title: 'Miksolidyjska – z energią', short: 'Obniżona 7: radośnie i rockowo',
    key: 'G', prog: 'I-bVII-IV-I', bpm: 84, view: 'mode:mixolydian',
    demo: '1 3 5 b7 | b7:3 5 | 4:2 5 4 | 3 2 1:2',
    what: 'Miksolidyjska to skala durowa z obniżoną 7 (w G: F zamiast F#). Słychać ją, gdy w piosence w G pojawia się akord F-dur – bardzo częste w żywych, radosnych refrenach. Zwykła skala durowa z F# zgrzytałaby na tym akordzie.',
    steps: [
      'Posłuchaj: w drugim takcie na akordzie F fraza stoi na b7 (F).',
      'Zagraj ze zwykłą skalą durową (F#) na akordzie F – usłyszysz zgrzyt. Teraz z F – pasuje.',
      'Jam: graj pentatonikę, a na akordzie bVII dodawaj b7.',
    ],
    tip: 'W piosence w G widzisz akord F? To sygnał: włącz skalę miksolidyjską albo „pod bieżący akord”.',
  },
  {
    id: 'dorycka', group: 'Skale w praktyce', title: 'Dorycka – moll z nadzieją', short: 'Podwyższona 6: jasny moll',
    key: 'Em', prog: 'i-IV', bpm: 76, view: 'mode:dorian',
    demo: '1 b3 4 5 | 6:2 5 4 | b3 4 5 b7 | 6:3 -',
    what: 'Dorycka to skala molowa z podwyższoną 6 (w e-moll: C# zamiast C). Brzmi jaśniej niż zwykły moll – smutek z nadzieją. Pasuje, gdy w utworze molowym pojawia się akord IV-dur (w e-moll: A-dur).',
    steps: [
      'Posłuchaj: na akordzie A fraza ląduje na 6 (C#) – to tercja tego akordu.',
      'Porównaj: na akordzie A zagraj C (zwykły moll) i C# (dorycka). C zgrzyta, C# pasuje.',
      'Z podkładem Em–A graj pentatonikę molową i dodawaj C# tylko na akordzie A.',
    ],
    tip: 'Molowa piosenka z akordem IV-dur? Dorycka zamiast zwykłej molowej.',
  },
  {
    id: 'harmoniczna', group: 'Skale w praktyce', title: 'Molowa harmoniczna – napięcie', short: 'Podwyższona 7: dramatycznie, orientalnie',
    key: 'Em', prog: 'i-V7', bpm: 70, view: 'mode:harmonicMinor',
    demo: "1 b3 5 b3 | 7:2 1' 7 | b3 5 b6 5 | 7,:3 2",
    what: 'Molowa harmoniczna ma podwyższoną 7 (w e-moll: D# zamiast D). Ten dźwięk ciągnie z powrotem do toniki – stąd napięcie i „orientalny” odcień. Pasuje, gdy w utworze molowym pojawia się akord V-dur (w e-moll: H albo H7), często tuż przed refrenem.',
    steps: [
      'Posłuchaj: na akordzie H7 fraza stoi na 7 (D#), które zaraz wraca do E.',
      'Z podkładem Em–H7: na Em graj pentatonikę molową, na H7 – dźwięki z D#.',
      'Zakończ każdą frazę przejściem D# → E na zmianie akordu.',
    ],
    tip: 'Używaj krótko – na akordzie V. Przez cały utwór brzmi zbyt egzotycznie.',
  },
  {
    id: 'luk', group: 'Solo', title: 'Budowanie solo: łuk', short: 'Od cichego początku do szczytu i z powrotem',
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    demo: "1:2 - 2 | 2:3 - | 3 5 6 5 | 6:2 - 1' | 1' 2' 3':2 | 2':3 1' | 3':3 2' | 1':2 6 5",
    what: 'Dobre solo ma kształt łuku: zaczyna się nisko, rzadko i cicho, potem rośnie – wyżej, gęściej, głośniej – a na końcu spokojnie wraca. Słuchacz czuje, że solo dokądś prowadzi.',
    steps: [
      'Posłuchaj 8 taktów przykładu: pierwsze dwa to prawie same pauzy, szczyt jest w 7. takcie.',
      'Zagraj własne 8 taktów: takty 1–2 dwa dźwięki, 3–4 krótkie frazy, 5–7 wyżej i gęściej, 8 – powrót na tonikę.',
      'Nagraj się telefonem i posłuchaj, czy słychać łuk.',
    ],
    tip: 'Najwyższy dźwięk solo zostaw na koniec – jeśli zagrasz go od razu, nie będzie dokąd rosnąć.',
  },
  {
    id: 'w-utworze', group: 'Solo', title: 'Jak to zagrać w utworze', short: 'Wszystko razem w widoku scenicznym', guide: true,
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    what: 'Widok utworu pokazuje dokładnie to, czego używałeś w lekcjach – w tonacji piosenki, z capo i transpozycją policzonymi za Ciebie.',
    steps: [
      'Duże kropki to pentatonika tonacji – bezpieczna przez cały utwór. Małe kółka to dźwięki przejściowe.',
      'Włącz „Prowadź”: na gryfie pojawią się dźwięki bieżącego akordu – ląduj na nich na „raz”.',
      'Przycisk „Współbrzmienia” (albo klawisz W) pokazuje tercje, seksty i trójdźwięki do każdego akordu.',
      'W zwrotkach graj mało i nisko, w refrenie wyżej i więcej – łuk z lekcji „Budowanie solo” to też cała piosenka.',
      'Brak zespołu? „Jam w tonacji” gra podkład w dowolnej tonacji i progresji.',
      'Skala do utworu: menu ☰ → Skala. Która kiedy – lekcja „Która skala kiedy?”.',
    ],
    tip: 'Na próbie zacznij od jednego utworu, który znasz najlepiej, i improwizuj tylko w intro i między zwrotkami.',
  },
  {
    id: 'partia-rola', group: 'Partie 2. i 3. gitary', title: 'Partia, nie solo', short: 'Co gra druga i trzecia gitara – i jak pomaga w tym Pracownia', guide: true,
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+',
    what: 'Druga i trzecia gitara nie improwizują przez cały utwór – grają przemyślaną partię: krótki riff, linię pod delay, swelle albo harmonię do pierwszej gitary. Partia ma rolę w aranżu: wypełnia miejsce, którego nie zajmuje wokal i reszta zespołu. Lekcje z tej grupy pokazują cztery takie role, a Pracownia partii pomaga je wymyślić do konkretnego utworu.',
    steps: [
      'Otwórz utwór i dotknij „Partie” (ołówek w nagłówku albo ☰ → Partie gitar).',
      'Wybierz sekcję, gitarę (2 albo 3) i rolę: Riff, Delay, Swelle albo Harmonia. Aplikacja proponuje trzy warianty – posłuchaj każdego z podkładem.',
      '„Wybierz” zapisuje wariant jako Twoją partię. Potem poprawiaj dźwięk po dźwięku: wyżej/niżej, dłużej/krócej, „do akordu”.',
      'Gotową partię skopiuj do sekcji z tymi samymi akordami, a „Taby dla zespołu” wydrukuj albo wyślij jako tekst.',
      'Na scenie partia przewija się pod gryfem w tempie – podświetla się dźwięk, który grasz teraz.',
      'Dobra zasada na start: gitara 2 – riff albo delay, gitara 3 – swelle albo harmonia do gitary 2.',
    ],
    tip: 'Mniej znaczy więcej: jedna dobra partia na refren, powtarzana co raz, robi więcej niż nowe pomysły w każdym takcie.',
  },
  {
    id: 'riff-hak', group: 'Partie 2. i 3. gitary', title: 'Riff, który wraca', short: 'Krótki „hak” powtarzany na każdym akordzie',
    key: 'G', prog: 'I-V-vi-IV', bpm: 76, view: 'penta+',
    demo: "5:.5 3:.5 5 6:.5 5:.5 3 | 5:.5 3:.5 5 6:.5 5:.5 2 | 6:.5 3:.5 6 1':.5 6:.5 3 | 6:.5 4:.5 6 1':2",
    what: 'Riff to jeden krótki motyw (1 takt), który wraca na każdym akordzie. Rytm zostaje ten sam, zmienia się tylko jeden–dwa dźwięki, żeby pasowały do akordu. Słuchacz zapamiętuje go po dwóch powtórzeniach – i czeka na niego w każdym refrenie.',
    steps: [
      'Posłuchaj: takty 1 i 2 to ten sam riff, w 3. przesuwa się wyżej, w 4. kończy się długim dźwiękiem.',
      'Wymyśl rytm na jeden takt (np. dwie ósemki i ćwierćnuta, dwa razy) i graj go na każdym akordzie z dźwięków akordu.',
      'W Pracowni wybierz rolę „Riff” – wariant „Motyw i sekwencja” robi dokładnie to; popraw dźwięki tak, żeby riff dało się zanucić.',
    ],
    tip: 'Ostatni takt riffu zmień – długi dźwięk albo pauza mówią „koniec frazy” i riff nie nudzi się po czterech powtórkach.',
  },
  {
    id: 'delay-osemki', group: 'Partie 2. i 3. gitary', title: 'Linia pod delay', short: 'Równe ósemki z dźwiękiem pedałowym',
    key: 'G', prog: 'I-V-vi-IV', bpm: 72, view: 'penta+', style: 'ambient',
    demo: "1':.5 5:.5 3:.5 5:.5 1':.5 5:.5 3:.5 5:.5 | 7:.5 5:.5 2:.5 5:.5 7:.5 5:.5 2:.5 5:.5 | 1':.5 5:.5 3:.5 5:.5 6:.5 5:.5 3:.5 5:.5 | 1':.5 5:.5 4:.5 5:.5 6:.5 5:.5 4:.5 5:.5",
    what: 'Klasyczna partia drugiej gitary w muzyce uwielbienia: równe ósemki, w których co drugi dźwięk to ten sam „pedał” (tu 5. stopień – D), a pomiędzy nimi dźwięki akordu. Delay ustawiony na ósemkę z kropką dopowiada echa pomiędzy – z prostej linii robi się migoczący dywan.',
    steps: [
      'Posłuchaj: dźwięk D wraca co drugą ósemkę, zmieniają się tylko dźwięki akordu pomiędzy.',
      'Ustaw delay na ósemkę z kropką (Pracownia podpowiada, ile to ms w tempie utworu), mix 30–40%, 2–3 powtórzenia.',
      'Graj równo i cicho, tłumiąc struny dłonią – delay potrzebuje miejsca, nie siły.',
      'W Pracowni wybierz „Delay” – wariant „Ósemki z pedałem” buduje taką linię pod akordy Twojego utworu.',
    ],
    tip: 'Pedał wybierz z dźwięków wspólnych dla akordów sekcji – wtedy pasuje cały czas, a zmieniasz tylko jeden palec.',
  },
  {
    id: 'swelle', group: 'Partie 2. i 3. gitary', title: 'Swelle i pady', short: 'Długie dwudźwięki wprowadzane gałką głośności',
    key: 'G', prog: 'I-V-vi-IV', bpm: 64, view: 'penta+', style: 'ambient',
    demo: '3+5:4 | 2+5:4 | 3+6:4 | 4+6:4',
    what: 'Swell to dźwięk bez ataku: uderzasz przy skręconej głośności i powoli ją podkręcasz (gałką albo pedałem głośności). Dwa dźwięki akordu wysoko na gryfie, jeden na akord, trzymane cały takt – to „pad”, który wypełnia przestrzeń jak klawisze, ale nie zabiera miejsca wokalowi.',
    steps: [
      'Posłuchaj: na każdy akord jeden dwudźwięk – tercja i kwinta albo kwinta i seksta – bez wyraźnego uderzenia.',
      'Znajdź dwudźwięki na dwóch najwyższych strunach, jak najbliżej siebie – ręka prawie się nie rusza.',
      'Zagraj z podkładem: uderzenie przy zerowej głośności, podkręcenie przez 1–2 uderzenia, wyciszenie przed zmianą akordu.',
      'W Pracowni rola „Swelle” daje warianty z kwintą, noną i tercją – nona (2) brzmi szczególnie przestrzennie.',
    ],
    tip: 'Dużo pogłosu, trochę delay – i nie bój się dźwięków wspólnych: jeden dźwięk trzymany przez dwa akordy brzmi najpiękniej.',
  },
  {
    id: 'harmonia-gitar', group: 'Partie 2. i 3. gitary', title: 'Harmonia do drugiej gitary', short: 'Ta sama linia, tercję wyżej – dwie gitary jak jeden instrument',
    key: 'G', prog: 'I-V-vi-IV', bpm: 70, view: 'penta+', shapes: 'thirds',
    demo: '1+3 2+4 3+5:2 | 7,+2:2 2+4 7,+2 | 6,+1:2 1+3 3+5 | 6,+1:3 -',
    what: 'Gdy gitara 2 ma już linię, gitara 3 gra tę samą melodię i ten sam rytm, ale tercję wyżej (albo sekstę niżej) – w tonacji, więc raz to tercja wielka, raz mała. Dwie gitary w tercjach to brzmienie z wielu klasycznych nagrań: pełne, a wciąż czytelne.',
    steps: [
      'Posłuchaj: dolny dźwięk to linia gitary 2, górny – harmonia gitary 3. Rytm identyczny.',
      'Zagraj dolną linię, potem górną – osobno, z podkładem. Dopiero wtedy na dwie gitary (albo z aplikacją).',
      'W Pracowni: najpierw zapisz partię gitary 2, potem gitara 3 → „Harmonia”. Warianty: tercje wyżej, seksty niżej, oktawa wyżej.',
    ],
    tip: 'Harmonia nie musi iść przez całą frazę – często wystarczy dołączyć na jej końcu, żeby zabrzmiało „szerzej”.',
  },
  {
    id: 'kontrmelodia', group: 'Partie 2. i 3. gitary', title: 'Odpowiedź na wokal', short: 'Grasz w przerwach – tam, gdzie wokalista oddycha',
    key: 'G', prog: 'I-V-vi-IV', bpm: 74, view: 'penta+',
    demo: "- - - 5:.5 6:.5 | 5:2 - - | - - - 1':.5 2':.5 | 1':2 - -",
    what: 'Najlepsza partia gitary rozmawia z wokalem: gdy wokalista śpiewa, gitara czeka; gdy kończy frazę i trzyma dźwięk, gitara odpowiada krótkim motywem. Przykład to trzy uderzenia ciszy, przednutka i jeden dźwięk akordu na „raz” – tyle wystarczy.',
    steps: [
      'Posłuchaj: gitara wchodzi dopiero pod koniec taktu i ląduje na „raz” na dźwięku akordu.',
      'Zaśpiewaj (albo wyobraź sobie) melodię zwrotki i zagraj tylko w miejscach, gdzie wokal milknie.',
      'Graj wyżej niż śpiewa wokal (12.–15. próg) – wtedy gitara nie wchodzi mu w drogę nawet, gdy się spóźni.',
      'W Pracowni wariant „Oszczędnie” zostawia dużo powietrza – usuń z niego dźwięki, które nachodzą na śpiew.',
    ],
    tip: 'Odpowiedź może być za każdym razem ta sama – to też jest riff, tylko wpleciony w przerwy wokalu.',
  },
];

/*
 * Kolejne ćwiczenia każdej lekcji (ćwiczenie 1 to pola samej lekcji): ten sam pomysł w innej tonacji,
 * progresji, tempie i stylu podkładu. Opis lekcji odnosi się do ćwiczenia 1 – stopnie (1, 3, 5…) są te same.
 */
const VARIANTS = {
  pentatonika: [
    { key: 'D', prog: 'vi-IV-I-V', bpm: 76, demo: '6, 1 2 3 | 5 3 2 1 | 2 3 5 6 | 5:4' },
    { key: 'C', prog: 'I-IV-V-I', bpm: 84, style: 'pop', demo: '5 3 2 1 | 6, 1 2:2 | 3 5 6 5 | 3 2 1:2' },
  ],
  ladowanie: [
    { key: 'D', prog: 'I-vi-IV-V', bpm: 74, demo: '3:2 2 1 | 1:3 2 | 6:2 5 3 | 2:3 -' },
    { key: 'A', prog: 'I-IV-V-I', bpm: 80, demo: '5:2 6 5 | 6:2 5 4 | 5:2 4 3 | 3:3 -' },
  ],
  'pytanie-odpowiedz': [
    { key: 'C', prog: 'I-IV-V-I', bpm: 66, style: 'ballad', demo: '1:.5 2:.5 3 5 3 | 2:3 - | 1:.5 2:.5 3 5 6 | 5 3 1:2' },
    { key: 'A', prog: 'I-IV-V-I', bpm: 84, demo: '5 5 6 5 | 3:2 2:2 | 5 5 6 5 | 3:.5 2:.5 1:3' },
  ],
  rytm: [
    { key: 'D', prog: 'I-IV-V-I', bpm: 80, demo: '1:1.5 2:.5 3:2 | - 3:.5 2:.5 1:2 | 2:1.5 3:.5 5:2 | - 3:.5 2:.5 1:2' },
    { key: 'C', prog: 'vi-IV-I-V', bpm: 70, demo: '-:.5 1:.5 1:.5 2:.5 3:2 | -:.5 1:.5 1:.5 2:.5 1:2 | -:.5 1:.5 1:.5 2:.5 3 5 | 2:4' },
  ],
  motyw: [
    { key: 'C', prog: 'I-vi-IV-V', bpm: 72, demo: '1 2 3:2 | 6, 7, 1:2 | 4, 5, 6,:2 | 5, 6, 7,:2' },
    { key: 'A', prog: 'I-V-vi-IV', bpm: 84, demo: "1' 6 5:2 | 7 5 4:2 | 6 4 3:2 | 5 4 1:2" },
  ],
  przejsciowe: [
    { key: 'D', prog: 'I-IV-V-I', bpm: 72, demo: '1 2 3 4 | 6:2 5 4 | 2 7, 5,:2 | 1:3 -' },
    { key: 'A', prog: 'vi-IV-I-V', bpm: 78, demo: '1 7, 6,:2 | 1 2 4:2 | 3 4 5 3 | 2 7, 5,:2' },
  ],
  tercje: [
    { key: 'D', prog: 'I-IV-V-I', bpm: 70, demo: "1+3:2 3+5:2 | 4+6:2 6+1':2 | 5+7:2 2+4 7,+2 | 1+3:4" },
    { key: 'C', prog: 'vi-IV-I-V', bpm: 66, style: 'ballad', demo: '6,+1:2 1+3:2 | 4,+6,:2 6,+1:2 | 3+5:2 1+3:2 | 7,+2:2 5,+7,:2' },
  ],
  seksty: [
    { key: 'D', prog: 'I-IV-V-I', bpm: 68, demo: '3,+1:2 5,+3:2 | 6,+4:2 1+6:2 | 7,+5:2 2,+7,:2 | 3,+1:4' },
    { key: 'C', prog: 'vi-IV-I-V', bpm: 62, style: 'ambient', demo: "1+6:2 3+1':2 | 1+6:2 6,+4:2 | 5,+3:2 3+1':2 | 2+7:2 7,+5:2" },
  ],
  arpeggio: [
    { key: 'D', prog: 'I-vi-IV-V', bpm: 76, demo: "1 3 5 1' | 6, 1 3 6 | 4, 6, 1 4 | 5, 7, 2 5" },
    { key: 'Am', prog: 'i-VI-III-VII', bpm: 76, view: 'penta+', demo: 'b3 1 b3 5 | b6, 1 b3 1 | b3 5 b7 5 | b7, 2 4 2' },
  ],
  sus: [
    { key: 'D', prog: 'I-IV-V-I', bpm: 70, demo: '3:2 4 3 | 6:2 5 6 | 7,:2 1 7, | 3:2 2 3' },
    { key: 'A', prog: 'vi-IV-I-V', bpm: 64, style: 'ambient', demo: '1:2 2 1 | 6,:2 5, 6, | 3:2 4 3 | 7,:2 1 7,' },
  ],
  dron: [
    { key: 'A', prog: 'vi-IV-I-V', bpm: 70, demo: "5+5':4 | 5+5':4 | 5+5':2 3+3':2 | 2+2':4" },
    { key: 'C', prog: 'I-IV', bpm: 60, style: 'ambient', demo: "5+1':4 | 5+1':2 5+1':2 | 5+1':4 | 6+1':4" },
  ],
  moll: [
    { key: 'Am', prog: 'i-iv-v-i', bpm: 74, demo: '1 b3 4 5 | 4:2 b3 1 | 5:2 b7 5 | 1:4' },
    { key: 'Dm', prog: 'i-VII-VI-VII', bpm: 80, demo: '1 b3 5:2 | 4 b3 2:2 | b3 1 b6,:2 | b7, 1 2:2' },
  ],
  lidyjska: [
    { key: 'C', prog: 'I-II', bpm: 60, style: 'ambient', demo: '5 #4 3:2 | 2:2 3 #4 | 5:3 - | #4:4' },
    { key: 'D', prog: 'I-II', bpm: 70, demo: '1 3 5 #4 | 6:2 #4 2 | 3 5 3 1 | 2:2 #4:2' },
  ],
  miksolidyjska: [
    { key: 'D', prog: 'I-bVII-IV-I', bpm: 92, style: 'pop', demo: '1 2 3 5 | 4:2 b7, 2 | 1:2 6, 1 | 1:4' },
    { key: 'A', prog: 'I-bVII-IV-I', bpm: 100, style: 'pop', demo: '5 3 1 3 | 2:2 b7, 2 | 1 6, 4, 6, | 1:3 -' },
  ],
  dorycka: [
    { key: 'Am', prog: 'i-IV', bpm: 80, demo: '1 b3 4 5 | 6:2 4 b3 | 1:2 b3 5 | 4:3 -' },
    { key: 'Dm', prog: 'i-IV', bpm: 72, style: 'ballad', demo: '5 4 b3 1 | 6,:2 1 4 | 5:2 b7 5 | 6:3 -' },
  ],
  harmoniczna: [
    { key: 'Am', prog: 'i-V7', bpm: 72, demo: '1 b3 5 b3 | 7,:2 2 7, | 1:2 b3 1 | 5,:3 7,' },
    { key: 'Dm', prog: 'i-V7', bpm: 66, style: 'ballad', demo: '5 4 b3 2 | 7,:2 2 4 | b3 2 1 5, | 7,:2 b6, 7,' },
  ],
  'riff-hak': [
    { key: 'A', prog: 'vi-IV-I-V', bpm: 80, demo: "6:.5 1':.5 6 3:.5 6:.5 1' | 6:.5 1':.5 6 4:.5 6:.5 1' | 5:.5 1':.5 5 3:.5 5:.5 1' | 5:.5 7:.5 5 2:2" },
    { key: 'D', prog: 'I-IV-V-I', bpm: 84, style: 'pop', demo: '1:.5 3:.5 5 3:.5 1:.5 5, | 1:.5 4:.5 6 4:.5 1:.5 6, | 2:.5 5:.5 7 5:.5 2:.5 7, | 1:2 3:2' },
  ],
  'delay-osemki': [
    { key: 'C', prog: 'I-IV-V-I', bpm: 76, style: 'ambient', demo: "3:.5 5:.5 1':.5 5:.5 3:.5 5:.5 1':.5 5:.5 | 4:.5 5:.5 1':.5 5:.5 6:.5 5:.5 1':.5 5:.5 | 2:.5 5:.5 7:.5 5:.5 2:.5 5:.5 7:.5 5:.5 | 3:.5 5:.5 1':.5 5:.5 3:.5 5:.5 1':.5 5:.5" },
    { key: 'E', prog: 'vi-IV-I-V', bpm: 70, style: 'ambient', demo: "6:.5 3:.5 1':.5 3:.5 6:.5 3:.5 1':.5 3:.5 | 6:.5 3:.5 1':.5 3:.5 4:.5 3:.5 1':.5 3:.5 | 5:.5 3:.5 1':.5 3:.5 5:.5 3:.5 1':.5 3:.5 | 5:.5 3:.5 7:.5 3:.5 5:.5 3:.5 2':.5 3:.5" },
  ],
  swelle: [
    { key: 'Em', prog: 'i-VI-III-VII', bpm: 62, style: 'ambient', demo: 'b3+5:4 | b3+b6:4 | 5+b7:4 | 2+4:4' },
    { key: 'D', prog: 'I-IV', bpm: 60, style: 'ambient', demo: "5+2':4 | 3+5:4 | 6+2':4 | 4+6:4" },
  ],
  'harmonia-gitar': [
    { key: 'C', prog: 'I-vi-IV-V', bpm: 72, demo: "1+3:2 3+5:2 | 1+3:2 6,+1:2 | 4+6:2 6+1':2 | 7,+2:2 5,+7,:2" },
    { key: 'D', prog: 'I-IV-V-I', bpm: 76, demo: "3+5 1+3 3+5 5+7 | 4+6:2 6+1':2 | 5+7:2 7+2':2 | 3+5:3 -" },
  ],
  kontrmelodia: [
    { key: 'E', prog: 'I-IV-V-I', bpm: 80, demo: "- - - 2:.5 3:.5 | 1:2 - - | - - - 6:.5 7:.5 | 1':2 - -" },
    { key: 'A', prog: 'I-vi-IV-V', bpm: 76, demo: "- - - 3:.5 5:.5 | 6:2 - - | - - - 1':.5 6:.5 | 5:2 - -" },
  ],
  luk: [
    { key: 'D', prog: 'vi-IV-I-V', bpm: 72, demo: "6,:2 - 1 | 1:3 - | 3 5 3 2 | 2:2 - 3 | 3 5 6:2 | 6:3 5 | 1':3 6 | 5:2 3 2" },
    { key: 'E', prog: 'I-IV-V-I', bpm: 80, style: 'pop', demo: "1:2 - 3 | 1:3 - | 2 3 5:2 | 3:3 - | 5 6 1':2 | 6 1' 6 4 | 7 1' 2':2 | 1':3 -" },
  ],
};

/** Co robić, gdy lekcję ćwiczysz na własnym utworze (baner w widoku utworu). */
const IN_SONG = {
  akordy: 'graj akordy razem z podkładem – na „raz” każdego taktu',
  pentatonika: 'graj tylko pełnymi kropkami (pentatonika) przez cały utwór',
  ladowanie: 'na każdą zmianę akordu zatrzymaj się na dźwięku akordu (kolorowe kropki)',
  'pytanie-odpowiedz': 'w przerwach wokalu: 2 takty pytania, 2 takty odpowiedzi kończonej na tonice',
  rytm: 'wybierz 2–3 dźwięki i graj nimi jeden powtarzany rytm przez całą zwrotkę',
  motyw: 'wymyśl motyw 3 dźwięków i przesuwaj go po skali przez refren',
  przejsciowe: 'puste kółka tylko w przejściu – zatrzymuj się na pełnych kropkach',
  tercje: 'włącz „Współbrzmienia: tercje” (klawisz W) i graj jeden kształt na akord w refrenie',
  seksty: 'włącz „Współbrzmienia: seksty” (klawisz W) – jedna seksta na akord, długo',
  arpeggio: 'na każdy akord zagraj jego dźwięki po kolei (kolorowe kropki)',
  sus: 'na końcu fraz wokalu dodaj ozdobnik: tercja akordu → dźwięk wyżej → z powrotem',
  dron: 'znajdź dźwięk wspólny (pasek podpowiedzi) i trzymaj go przez całą sekcję',
  moll: 'zaczynaj i kończ frazy na tonice molowej (biała obwódka)',
  lidyjska: 'w sekcjach z akordem II-dur dodaj #4 – podpowiedź pokazuje, gdzie',
  miksolidyjska: 'na akordzie bVII graj b7 zamiast 7 – podpowiedź pokazuje, gdzie',
  dorycka: 'na akordzie IV-dur graj 6 (dorycką) zamiast b6',
  harmoniczna: 'na akordzie V-dur graj 7 (podwyższoną) i rozwiązuj ją na tonikę',
  luk: 'solo przez całą sekcję: zacznij nisko i rzadko, szczyt pod koniec',
  'w-utworze': 'zwrotka nisko i mało, refren wyżej – ramka na gryfie pokazuje gdzie',
  'partia-rola': 'otwórz „Partie” i wybierz jedną rolę dla refrenu',
  'riff-hak': 'jeden riff na takt, ten sam rytm na każdym akordzie refrenu',
  'delay-osemki': 'równe ósemki z jednym powtarzanym dźwiękiem – delay ósemka z kropką',
  swelle: 'jeden dwudźwięk na akord, wysoko, wprowadzany głośnością',
  'harmonia-gitar': 'ta sama linia co gitara 2, tercję wyżej (Współbrzmienia: tercje – klawisz W)',
  kontrmelodia: 'graj tylko w przerwach wokalu i ląduj na „raz” na dźwięku akordu',
};

for (const l of LESSONS) {
  l.variants = VARIANTS[l.id] || [];
  l.inSong = IN_SONG[l.id] || '';
}

/** Wszystkie ćwiczenia lekcji: [ćwiczenie 1 (z lekcji), …warianty]. */
export function lessonExercises(l) {
  if (!l || l.guide) return [];
  const base = { key: l.key, prog: l.prog, bpm: l.bpm, demo: l.demo, style: l.style, view: l.view };
  return [base, ...l.variants.map((v) => ({ ...base, style: undefined, ...v }))];
}

/** Charakterystyczny dźwięk trybu (stopień względem toniki tonacji) – wyróżniany na instrumencie. */
export const COLOR_DEGREE = { 'mode:lydian': '#4', 'mode:mixolydian': 'b7', 'mode:dorian': '6', 'mode:harmonicMinor': '7', 'mode:phrygian': 'b2' };

export const lessonById = (id) => LESSONS.find((l) => l.id === id) || null;
export const textFor = (t, instrument) => (t && typeof t === 'object' ? t[instrument] || t.guitar : t);
