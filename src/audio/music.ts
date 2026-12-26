/**
 * The soundtrack: an endless, shuffled playlist of the tracks in public/audio/music/.
 *
 * scripts/extend-music.py ends every track in OVERLAP seconds of echoes and opens it with a
 * muffled swell. A transition is therefore a plain overlap: the next track starts on the beat
 * where the echoes begin. A new match skips ahead with a short fade instead. Only the current
 * and the next track are held in memory.
 */
export const TRACKS: readonly string[] = [
  'jungle-55616', 'jungle-61638', 'jungle-72571', 'jungle-81939',
  'jungle-8226', 'jungle-90021', 'jungle-90470', 'jungle-93460',
];
/** Seconds two tracks share; TAIL in scripts/extend-music.py. */
export const OVERLAP = 4.5;
/** Fade-out of a track that is cut short, seconds. */
export const SKIP_FADE = 1.6;
/** A lowpass this high changes nothing. */
export const OPEN = 20000;

interface Voice {
  name: string;
  buffer: AudioBuffer;
  source: AudioBufferSourceNode;
  gain: GainNode;
  startsAt: number;
}

export class Music {
  /** No track could be loaded. The next match tries again. */
  failed = false;
  private ctx: AudioContext | null = null;
  private tone: BiquadFilterNode | null = null;
  private bus: GainNode | null = null;
  private muted = false;
  /** A match has asked for music. */
  private wanted = false;
  private loading = false;
  private current: Voice | null = null;
  private queued: Voice | null = null;
  private deck: string[] = [];
  private lastDealt = '';
  private cutoff = OPEN;
  private volume = 0;

  /** Browsers only allow audio after a user gesture; call from one. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) { this.failed = true; return; }
      this.ctx = new AC();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = this.volume;
      this.bus.connect(this.ctx.destination);
      this.tone = this.ctx.createBiquadFilter();
      this.tone.type = 'lowpass';
      this.tone.frequency.value = this.cutoff;
      this.tone.connect(this.bus);
    }
    if (!this.muted) void this.ctx.resume();
  }

  /** Move on to a fresh track: every match opens with its own. */
  next(): void {
    this.wanted = true;
    this.failed = false;
    if (!this.ctx || this.muted) return;      // Unmuting picks it up.
    const now = this.ctx.currentTime;
    if (this.current) this.fadeOut(this.current);
    this.current = null;
    if (this.queued) {
      // Bring the next track forward, unless its transition is already under way.
      const { name, buffer, startsAt } = this.queued;
      if (startsAt > now) this.silence(this.queued);
      this.current = startsAt > now ? this.begin(name, buffer, now + 0.05) : this.queued;
      this.queued = null;
    }
    void this.enqueue();
  }

  /** Stop the clock, keeping every track's position. Nothing is downloaded while muted. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx) return;
    if (muted) { void this.ctx.suspend(); return; }
    void this.ctx.resume();
    if (this.wanted) void this.enqueue();
  }

  /** Set the mix: muffled for a pause, a menu or slow motion, and as loud as the edition's effects allow. */
  mood(cutoff: number, glide: number, volume: number): void {
    this.cutoff = cutoff;
    this.volume = volume;
    if (!this.ctx) return;
    this.tone!.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, glide);
    this.bus!.gain.setTargetAtTime(volume, this.ctx.currentTime, glide);
  }

  /** Load the next track and schedule it over the end of the current one. */
  private async enqueue(): Promise<void> {
    if (this.queued || this.loading) return;
    this.loading = true;
    const loaded = await this.load();
    this.loading = false;
    if (!loaded) { this.failed = !this.current; return; }
    const now = this.ctx!.currentTime + 0.05;
    const { current } = this;
    if (current) {
      const handover = current.startsAt + current.buffer.duration - OVERLAP;
      this.queued = this.begin(loaded.name, loaded.buffer, Math.max(now, handover));
      return;
    }
    this.current = this.begin(loaded.name, loaded.buffer, now);
    void this.enqueue();
  }

  /** The next track that downloads and decodes, or null if none of them do. */
  private async load(): Promise<{ name: string; buffer: AudioBuffer } | null> {
    for (let attempt = 0; attempt < TRACKS.length; attempt++) {
      const name = this.deal();
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}audio/music/${name}.mp3`);
        if (!response.ok) continue;
        return { name, buffer: await this.ctx!.decodeAudioData(await response.arrayBuffer()) };
      } catch {
        // Try the next one.
      }
    }
    return null;
  }

  /** Every track once in random order, then again, never the same one twice in a row. */
  private deal(): string {
    if (this.deck.length === 0) {
      this.deck = [...TRACKS];
      for (let i = this.deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
      }
      if (this.deck.at(-1) === this.lastDealt) this.deck.unshift(this.deck.pop()!);
    }
    return this.lastDealt = this.deck.pop()!;
  }

  private begin(name: string, buffer: AudioBuffer, startsAt: number): Voice {
    const ctx = this.ctx!, source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(this.tone!);
    source.start(startsAt);
    const voice: Voice = { name, buffer, source, gain, startsAt };
    source.onended = () => this.ended(voice);
    return voice;
  }

  private ended(voice: Voice): void {
    voice.source.disconnect();
    voice.gain.disconnect();
    if (voice !== this.current) return;       // Faded out by next().
    this.current = this.queued;
    this.queued = null;
    void this.enqueue();
  }

  private fadeOut({ source, gain }: Voice): void {
    const now = this.ctx!.currentTime;
    gain.gain.setValueAtTime(1, now);
    gain.gain.linearRampToValueAtTime(0, now + SKIP_FADE);
    source.stop(now + SKIP_FADE);
  }

  private silence({ source, gain }: Voice): void {
    source.onended = null;
    source.stop();
    source.disconnect();
    gain.disconnect();
  }
}
