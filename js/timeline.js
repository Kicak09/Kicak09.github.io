// timeline.js — struktura taktów utworu (dla widoku taktowego i odtwarzacza)

/** Liczba „uderzeń” w takcie i akcenty dla metrum. BPM w bazie odnosi się do tej jednostki (w 6/8 — ósemki). */
export function meter(timeSignature) {
  const [n, d] = String(timeSignature || '4/4').split('/').map(Number);
  const beats = n > 0 ? n : 4;
  const compound = d === 8 && beats % 3 === 0;
  const accents = compound ? Array.from({ length: beats }, (_, i) => i % 3 === 0) : Array.from({ length: beats }, (_, i) => i === 0);
  return { beats, accents, compound };
}

/**
 * Takty sekcji jako tablice indeksów do section.chords.
 * Struktura pochodzi z kanonicznego pola `bars` (liczba akordów w każdym takcie);
 * gdy go brak lub się nie zgadza — każdy akord to jeden takt.
 */
export function sectionBars(section) {
  const n = section.chords.length;
  if (section.bars) {
    const counts = section.bars.split('|').map((b) => b.trim()).filter(Boolean)
      .map((b) => b.split(/\s+/).filter((t) => /^[A-G]/.test(t)).length);
    if (counts.reduce((a, b) => a + b, 0) === n && counts.every((c) => c > 0)) {
      let k = 0;
      return counts.map((c) => Array.from({ length: c }, () => k++));
    }
  }
  return section.chords.map((_, i) => [i]);
}

/**
 * Pełna oś czasu do odtwarzania: lista kroków { s, c, beats } (sekcja, akord, liczba uderzeń).
 * Akordy w takcie dzielą uderzenia po równo (reszta trafia do pierwszego).
 * onlySection — odtwarzaj tylko wskazaną sekcję (pętla).
 */
export function buildTimeline(song, { onlySection = null } = {}) {
  const { beats } = meter(song.timeSignature);
  const steps = [];
  song.sections.forEach((sec, s) => {
    if (onlySection !== null && s !== onlySection) return;
    const reps = onlySection !== null ? 1 : Math.max(1, sec.repeat || 1);
    const bars = sectionBars(sec);
    for (let r = 0; r < reps; r++) {
      for (const bar of bars) {
        const base = Math.floor(beats / bar.length);
        let extra = beats - base * bar.length;
        bar.forEach((c, j) => {
          const b = base + (j === 0 ? extra : 0);
          if (j === 0) extra = 0;
          steps.push({ s, c, beats: Math.max(1, b), barStart: j === 0 });
        });
      }
    }
  });
  return steps;
}

/**
 * Prowadzenie po utworze w trakcie grania (scena).
 * - mode 'form': sekcja gra się `repeat` razy, potem następna (forma z danych)
 * - mode 'loop': bieżąca sekcja w pętli, aż muzyk wskaże inną
 * queue(s, at) — przejście do sekcji s: at 'end' (domyślnie) – po dograniu bieżącego przebiegu sekcji,
 *   at 'bar' – od początku następnego taktu.
 * more() — bieżąca sekcja zagra się jeszcze raz (np. „jeszcze raz refren”).
 */
export class Follower {
  constructor(song, { mode = 'form', start = 0 } = {}) {
    this.song = song;
    this.mode = mode;
    this.bars = song.sections.map(sectionBars);
    this.beats = meter(song.timeSignature).beats;
    this.s = start; this.bar = 0; this.k = 0; this.rep = 0; this.extra = 0;
    this.queued = null; this.queuedAt = 'end'; this.started = false; this.endAfter = false;
  }

  queue(s, at = 'end') {
    if (s === null || (s === this.s && !this.started)) { this.queued = null; return; }
    this.queued = s; this.queuedAt = at;
  }

  /** Ile razy gra się bieżąca sekcja (z powtórkami dołożonymi na żywo). */
  reps() { return Math.max(1, this.song.sections[this.s].repeat || 1) + this.extra; }

  /** Ostatnie polecenie wygrywa: „jeszcze raz” kasuje zapisany skok (i zakończenie). */
  more() { this.queued = null; this.endAfter = false; if (this.mode === 'form') this.extra++; else this.queue(this.s, 'end'); }

  /** Odwołanie zapisanego skoku / zakończenia. Zwraca true, gdy było co odwołać. */
  cancel() { const had = this.queued !== null || this.endAfter; this.queued = null; this.endAfter = false; return had; }

  /** Zakończ utwór po dograniu bieżącego przebiegu sekcji. */
  finish() { this.queued = null; this.endAfter = true; }

  /** Ile taktów zostało do końca utworu (forma), null w pętli. */
  barsToEnd() {
    if (this.mode !== 'form') return this.endAfter ? this.barsLeft() + 1 : null;
    let n = this.barsLeft() + 1 + (this.reps() - this.rep - 1) * this.bars[this.s].length;
    if (this.endAfter) return this.barsLeft() + 1;
    if (this.queued !== null) return null;
    for (let i = this.s + 1; i < this.bars.length; i++) n += this.bars[i].length * Math.max(1, this.song.sections[i].repeat || 1);
    return n;
  }

  /** Pełne takty do końca bieżącego przebiegu sekcji (po bieżącym). */
  barsLeft() { return this.bars[this.s].length - this.bar - 1; }

  _jump(s) { this.s = s; this.queued = null; this.bar = 0; this.rep = 0; this.extra = 0; }

  _make() {
    const bar = this.bars[this.s][this.bar];
    const base = Math.floor(this.beats / bar.length);
    const extra = this.beats - base * bar.length;
    return {
      s: this.s, c: bar[this.k], bar: this.bar, bars: this.bars[this.s].length, rep: this.rep, reps: this.reps(),
      beats: Math.max(1, base + (this.k === 0 ? extra : 0)), barStart: this.k === 0,
    };
  }

  next() {
    if (!this.started) { this.started = true; return this._make(); }
    this.k++;
    if (this.k >= this.bars[this.s][this.bar].length) {
      this.k = 0; this.bar++;
      const passEnd = this.bar >= this.bars[this.s].length;
      if (passEnd && this.endAfter) return null;
      if (this.queued !== null && (this.queuedAt === 'bar' || passEnd)) {
        this._jump(this.queued);
      } else if (passEnd) {
        this.bar = 0; this.rep++;
        if (this.mode === 'form' && this.rep >= this.reps()) {
          this._jump(this.s + 1);
          if (this.s >= this.bars.length) return null;
        }
      }
    }
    return this._make();
  }

  /** Podgląd następnego kroku bez przesuwania pozycji. */
  peek() {
    const copy = Object.assign(Object.create(Follower.prototype), this);
    return copy.next();
  }
}
