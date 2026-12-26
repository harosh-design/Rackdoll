import { OPEN, type Music } from '../audio/music';
import type { PlayerId } from '../sim/player';
import type { HellfireEvent } from './rules';
import type { HellfireFrame } from './view/renderer';
import type { HellfireWorld } from './world';

const BPM = 138, STEPS = 16;
const STEP_SECONDS = 60 / BPM / 4;
/** Schedule this far ahead of the speakers, seconds. */
const LOOKAHEAD = 0.18;
/** The soundtrack gets louder with every heat stage; `music` is the synthesised score. */
const LEVEL = { master: 0.62, music: 0.42, sfx: 0.9, soundtrack: 0.55, heat: 0.05 } as const;

/** D Phrygian: the flat second is what makes it sound like trouble. Bars of root notes, semitones over D. */
const ROOTS = [0, 0, 1, 0, 0, 0, 3, 1] as const;
const D1 = 36.71;
const note = (semitones: number, octave = 0) => D1 * 2 ** (octave + semitones / 12);
/** Sixteenths: 2 is an accent. */
const GALLOP = [2, 0, 1, 1, 2, 0, 1, 1, 2, 0, 1, 1, 2, 1, 1, 1] as const;
const STAB = [2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0] as const;
const LEAD = [
  [12, 0, 0, 13, 0, 0, 12, 0, 8, 0, 0, 0, 7, 0, 8, 0], [7, 0, 0, 0, 0, 0, 5, 0, 7, 0, 0, 8, 0, 0, 7, 0],
  [13, 0, 0, 12, 0, 0, 13, 0, 15, 0, 0, 0, 13, 0, 12, 0], [12, 0, 0, 0, 8, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0],
] as const;

/**
 * Hellfire's own sound: impacts, explosions and a mix for the soundtrack that follows the match.
 * If no track can be loaded, a synthesised score that climbs with the rally plays instead.
 */
export class HellfireAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private tone!: BiquadFilterNode;
  private sfx!: GainNode;
  private grit!: WaveShaperNode;
  private riser: { gain: GainNode; pitch: AudioParam; stop: (at: number) => void } | null = null;
  private noise!: AudioBuffer;
  private muted = false;
  private step = 0;
  private nextAt = 0;
  private level = 0;
  private lastHush = '';

  constructor(private readonly soundtrack: Pick<Music, 'failed' | 'mood'>) {}

  /** Browsers only start audio from a click or a key press. */
  unlock(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    if (typeof AudioContext === 'undefined') return;
    this.build(new AudioContext());
  }

  /** Wire the desk. Also used with an OfflineAudioContext to check levels. */
  build(ctx: BaseAudioContext): void {
    this.ctx = ctx as AudioContext;
    const gain = (value: number, to: AudioNode) => { const node = ctx.createGain(); node.gain.value = value; node.connect(to); return node; };
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.ratio.value = 8; limiter.knee.value = 8; limiter.attack.value = 0.003; limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    this.master = gain(LEVEL.master, limiter);
    this.sfx = gain(LEVEL.sfx, this.master);
    this.music = gain(this.muted ? 0 : LEVEL.music, this.master);
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 16000; this.tone.Q.value = 0.7;
    this.tone.connect(this.music);
    this.grit = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 511.5 - 1) * 7) * 0.8;
    this.grit.curve = curve; this.grit.oversample = '2x';
    const cab = ctx.createBiquadFilter(); cab.type = 'lowpass'; cab.frequency.value = 3400;
    this.grit.connect(cab).connect(this.tone);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.nextAt = ctx.currentTime + 0.08;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx) this.music.gain.setTargetAtTime(muted ? 0 : LEVEL.music, this.ctx.currentTime, 0.05);
  }

  /** Leave the edition: nothing keeps running behind Classic. */
  stop(): void { this.endRiser(); this.lastHush = ''; void this.ctx?.suspend(); }

  startMatch(): void {
    if (!this.ctx) return;
    this.step = 0; this.level = 0;
    this.nextAt = this.ctx.currentTime + 0.1;
    this.bell(0.5, 0);
  }

  // -------------------------------------------------------------------------
  // The mix
  // -------------------------------------------------------------------------

  update(gw: HellfireWorld, { running, attract }: HellfireFrame): void {
    const { ctx } = this;
    if (!ctx || ctx.state !== 'running') return;
    const winding = Math.max(gw.windingSuper(1) ?? -1, gw.windingSuper(2) ?? -1);
    this.level = attract ? 0 : gw.heatLevel;
    // Slow motion pulls the music under water; a pause leaves it in the next room.
    const hush = !running ? 'paused' : attract ? 'menu' : gw.hitStop > 0 || winding >= 0 || (gw.blastAge >= 0 && gw.blastAge < 26) ? 'slow' : 'play';
    if (hush + this.level !== this.lastHush) {
      this.lastHush = hush + this.level;
      const [cutoff, glide] = { paused: [420, 0.12], menu: [900, 0.4], slow: [520, 0.03], play: [OPEN, 0.25] }[hush];
      this.tone.frequency.setTargetAtTime(cutoff, ctx.currentTime, glide);
      this.soundtrack.mood(cutoff, glide, LEVEL.soundtrack + LEVEL.heat * this.level);
    }
    this.wind(winding, winding >= 0 && gw.windingSuper(1) !== null ? 1 : 2);
    if (!this.soundtrack.failed) return;
    if (this.nextAt < ctx.currentTime - 0.3) this.nextAt = ctx.currentTime + 0.02;
    while (this.nextAt < ctx.currentTime + LOOKAHEAD) {
      this.playStep(this.step, this.nextAt, this.level);
      this.step += 1;
      this.nextAt += STEP_SECONDS;
    }
  }

  /** One sixteenth of the score. Every heat stage adds players; none ever drop out mid-bar. */
  playStep(step: number, at: number, level: number): void {
    const beat = step % STEPS, bar = Math.floor(step / STEPS) % ROOTS.length, root = ROOTS[bar];
    const accent = GALLOP[beat];
    if (level === 0 ? beat % 4 === 0 : accent) this.bass(note(root, 1), at, level === 0 ? 0.3 : 0.2 + 0.09 * accent, level === 0 ? 0.24 : 0.11);
    const kick = level === 0 ? beat === 0 || beat === 10 : level < 3 ? beat % 4 === 0 : beat % 4 === 0 || beat % 4 === 2 || (beat % 4 === 3 && bar % 2 === 1);
    if (kick) this.kick(at, level === 0 ? 0.6 : beat % 4 === 0 ? 0.95 : 0.55);
    if (level > 0 && beat % 8 === 4) this.snare(at, 0.5 + 0.1 * level);
    if (level > 0 && beat % 2 === 0) this.hat(at, beat % 4 === 2 ? 0.17 : 0.08, beat % 4 === 2 ? 0.07 : 0.03);
    if (level === 0 && beat % 4 === 2) this.hat(at, 0.05, 0.03);
    if (level > 1 && STAB[beat]) this.chord(root, at, STAB[beat] === 2 ? 0.2 : 0.09, 0.14 + 0.05 * level);
    if (level > 2) { const pitch = LEAD[bar % LEAD.length][beat]; if (pitch) this.voice(note(pitch, 3), at, 0.22, 0.11); }
    if (beat === 0 && bar % 2 === 0) this.pad(root, at, STEP_SECONDS * STEPS * 2, level === 0 ? 0.075 : 0.045);
  }

  // -------------------------------------------------------------------------
  // Instruments
  // -------------------------------------------------------------------------

  private env(at: number, peak: number, attack: number, decay: number, to: AudioNode): GainNode {
    const gain = this.ctx!.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    gain.connect(to);
    return gain;
  }

  private osc(type: OscillatorType, frequency: number, at: number, seconds: number, to: AudioNode, slideTo?: number, slide = seconds): OscillatorNode {
    const osc = this.ctx!.createOscillator();
    osc.type = type; osc.frequency.setValueAtTime(frequency, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + slide);
    osc.connect(to); osc.start(at); osc.stop(at + seconds + 0.05);
    return osc;
  }

  private hiss(at: number, seconds: number, type: BiquadFilterType, from: number, to: number, q: number, out: AudioNode): void {
    const ctx = this.ctx!, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    source.buffer = this.noise; source.loop = true;
    filter.type = type; filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at); filter.frequency.exponentialRampToValueAtTime(to, at + seconds);
    source.connect(filter).connect(out); source.start(at, Math.random()); source.stop(at + seconds + 0.05);
  }

  private bass(f: number, at: number, peak: number, length: number): void {
    const filter = this.ctx!.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 5;
    filter.frequency.setValueAtTime(900, at); filter.frequency.exponentialRampToValueAtTime(160, at + length);
    filter.connect(this.env(at, peak, 0.004, length, this.tone));
    this.osc('sawtooth', f, at, length, filter); this.osc('square', f * 1.005, at, length, filter);
  }
  private kick(at: number, peak: number): void {
    this.osc('sine', 160, at, 0.24, this.env(at, peak, 0.002, 0.22, this.tone), 43, 0.09);
    this.hiss(at, 0.02, 'highpass', 2000, 2500, 0.5, this.env(at, peak * 0.2, 0.001, 0.02, this.tone));
  }
  private snare(at: number, peak: number): void {
    this.hiss(at, 0.17, 'bandpass', 2600, 1500, 0.7, this.env(at, peak, 0.001, 0.16, this.tone));
    this.osc('triangle', 210, at, 0.1, this.env(at, peak * 0.6, 0.001, 0.09, this.tone), 130);
  }
  private hat(at: number, peak: number, length: number): void { this.hiss(at, length, 'highpass', 7600, 8200, 0.6, this.env(at, peak, 0.001, length, this.tone)); }
  private chord(root: number, at: number, length: number, peak: number): void {
    const out = this.env(at, peak, 0.004, length, this.grit);
    for (const interval of [0, 7, 12]) for (const detune of [0.997, 1.004]) this.osc('sawtooth', note(root + interval, 2) * detune, at, length, out);
  }
  private voice(f: number, at: number, length: number, peak: number): void {
    const out = this.env(at, peak, 0.03, length, this.tone), formant = this.ctx!.createBiquadFilter();
    formant.type = 'bandpass'; formant.frequency.value = 940; formant.Q.value = 1.1; formant.connect(out);
    for (const detune of [0.993, 1, 1.008]) this.osc('sawtooth', f * detune, at, length + 0.05, formant);
  }
  private pad(root: number, at: number, length: number, peak: number): void {
    const out = this.env(at, peak, length * 0.35, length * 0.75, this.tone), dark = this.ctx!.createBiquadFilter();
    dark.type = 'lowpass'; dark.frequency.value = 700; dark.connect(out);
    for (const interval of [0, 7, 15]) for (const detune of [0.995, 1.006]) this.osc('sawtooth', note(root + interval, 2) * detune, at, length * 1.1, dark);
  }

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  private pan(side: PlayerId | 0): AudioNode {
    if (!side) return this.sfx;
    const node = this.ctx!.createStereoPanner(); node.pan.value = side === 1 ? -0.35 : 0.35; node.connect(this.sfx);
    return node;
  }

  /** A blast: the crack, the weight under it, and rubble coming down. */
  private boom(power: number, side: PlayerId | 0): void {
    const at = this.ctx!.currentTime, out = this.pan(side);
    this.osc('sine', 130, at, 1.5 * power, this.env(at, 0.95, 0.003, 1.3 * power, out), 27, 0.5 * power);
    this.osc('triangle', 74, at, 0.7, this.env(at, 0.5, 0.004, 0.6 * power, out), 34);
    this.hiss(at, 0.5 * power, 'lowpass', 7000, 260, 0.6, this.env(at, 0.8, 0.002, 0.45 * power, out));
    this.hiss(at + 0.05, 1.8 * power, 'bandpass', 900, 120, 0.5, this.env(at + 0.05, 0.34, 0.05, 1.7 * power, out));
    for (let i = 0; i < 12 * power; i++) {
      const later = at + 0.18 + Math.random() * 1.1;
      this.hiss(later, 0.03, 'bandpass', 700 + Math.random() * 2600, 600, 3, this.env(later, 0.05 + Math.random() * 0.12, 0.001, 0.04, out));
    }
  }

  private whoosh(from: number, to: number, seconds: number, peak: number, side: PlayerId | 0): void {
    const at = this.ctx!.currentTime;
    this.hiss(at, seconds, 'bandpass', from, to, 1.1, this.env(at, peak, seconds * 0.25, seconds * 0.75, this.pan(side)));
  }

  private thump(peak: number, side: PlayerId | 0, pitch = 150): void {
    const at = this.ctx!.currentTime, out = this.pan(side);
    this.osc('sine', pitch, at, 0.22, this.env(at, peak, 0.002, 0.2, out), pitch * 0.3, 0.12);
    this.hiss(at, 0.06, 'lowpass', 3800, 600, 0.6, this.env(at, peak * 0.7, 0.001, 0.06, out));
  }

  /** Struck iron: partials that refuse to line up. */
  private clang(base: number, peak: number, seconds: number): void {
    const at = this.ctx!.currentTime;
    for (const [ratio, share] of [[1, 1], [1.53, 0.7], [2.31, 0.6], [2.97, 0.4], [4.18, 0.3], [5.42, 0.18]]) this.osc('sine', base * ratio, at, seconds, this.env(at, peak * share, 0.002, seconds / Math.sqrt(ratio), this.sfx));
  }
  private bell(peak: number, side: PlayerId | 0): void {
    const at = this.ctx!.currentTime, out = this.pan(side);
    for (const [ratio, share] of [[0.5, 0.7], [1, 1], [1.19, 0.6], [1.5, 0.35], [2, 0.5], [2.66, 0.22]]) this.osc('sine', 147 * ratio, at, 3, this.env(at, peak * share * 0.4, 0.004, 2.8 / ratio ** 0.5, out));
  }

  private stinger(side: PlayerId): void {
    const at = this.ctx!.currentTime, out = this.env(at, 0.34, 0.012, 1.1, this.pan(side)), formant = this.ctx!.createBiquadFilter();
    formant.type = 'bandpass'; formant.Q.value = 0.8; formant.frequency.setValueAtTime(700, at); formant.frequency.exponentialRampToValueAtTime(1500, at + 0.5); formant.connect(out);
    for (const interval of side === 1 ? [0, 7, 13, 19] : [0, 6, 12, 15]) for (const detune of [0.992, 1.007]) this.osc('sawtooth', note(interval, 2) * detune, at, 1.1, formant);
  }

  /** The super's wind-up: a climb that only the release can end. */
  private wind(power: number, side: PlayerId): void {
    const { ctx } = this;
    if (power < 0) { this.endRiser(); return; }
    if (!this.riser) {
      const at = ctx!.currentTime, gain = ctx!.createGain(), osc = ctx!.createOscillator(), low = ctx!.createOscillator(), source = ctx!.createBufferSource(), band = ctx!.createBiquadFilter();
      gain.gain.value = 0; gain.connect(this.pan(side));
      osc.type = low.type = 'sawtooth'; osc.frequency.value = 110; low.frequency.value = 55;
      const soft = ctx!.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 1300; osc.connect(soft); low.connect(soft); soft.connect(gain);
      source.buffer = this.noise; source.loop = true; band.type = 'bandpass'; band.frequency.value = 1100; band.Q.value = 1.3; source.connect(band).connect(gain);
      osc.start(at); low.start(at); source.start(at);
      this.riser = { gain, pitch: osc.frequency, stop: later => { osc.stop(later); low.stop(later); source.stop(later); } };
    }
    this.riser.gain.gain.setTargetAtTime(0.05 + 0.13 * power, ctx!.currentTime, 0.06);
    this.riser.pitch.setTargetAtTime(110 + 330 * power * power, ctx!.currentTime, 0.05);
  }
  private endRiser(): void {
    if (!this.riser || !this.ctx) return;
    this.riser.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    this.riser.stop(this.ctx.currentTime + 0.3);
    this.riser = null;
  }

  handle(events: readonly HellfireEvent[], gw: HellfireWorld): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
    for (const e of events) {
      switch (e.type) {
        case 'touch':
          this.thump(0.42 + Math.min(0.4, e.speed / 40), e.id, 170 + 20 * gw.heatLevel);
          break;
        case 'kick': this.thump(1.3, e.id, 210); this.whoosh(3200, 420, 0.4, 0.8, e.id); break;
        case 'clash': this.clang(410, 0.3, 1.1); this.boom(0.6, 0); break;
        case 'knockdown': this.thump(1.4, e.id, 120); break;
        case 'heat': if (e.level > 0) { this.whoosh(260, 1900, 0.7, 0.2 + 0.08 * e.level, 0); if (e.level > 1) this.clang(e.level === 3 ? 196 : 262, 0.16, 1.8); } break;
        case 'fury': this.bell(0.55, e.id); this.whoosh(300, 2600, 0.6, 0.24, e.id); break;
        case 'super': this.boom(0.75, e.id); this.stinger(e.id); this.whoosh(5200, 300, 0.7, 0.5, e.id); break;
        case 'ghost': this.whoosh(1400, 3400, 0.34, 0.6, 0); break;
        case 'block': this.clang(330, 0.3, 0.9); this.thump(0.9, e.id, 130); break;
        case 'clutch': this.thump(0.5, 0, 68); break;
        case 'blast':
          this.boom((e.finale ? 1.6 : 0.85) + 0.15 * e.level, e.x < 320 ? 1 : 2);
          if (e.finale) { this.bell(0.8, 0); this.stinger(e.winner); }
          break;
        case 'round': if (e.matchPoint) this.bell(0.8, e.matchPoint); break;
      }
    }
  }
}
