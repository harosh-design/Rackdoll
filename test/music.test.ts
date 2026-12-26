import { existsSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Music, OVERLAP, SKIP_FADE, TRACKS } from '../src/audio/music';

const DURATION = 120;

/** Just enough of Web Audio to follow what plays when. The clock only moves through advance(). */
class FakeSource {
  buffer: { name: string } | null = null;
  startsAt = Infinity;
  endsAt = Infinity;
  onended: (() => void) | null = null;
  constructor(private readonly ctx: FakeContext) { ctx.sources.push(this); }
  connect<T>(to: T): T { return to; }
  disconnect(): void {}
  start(at: number): void { this.startsAt = at; this.endsAt = at + DURATION; }
  stop(at = this.ctx.currentTime): void { this.endsAt = Math.min(this.endsAt, at); }
}
const param = () => ({ value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
class FakeContext {
  static last: FakeContext;
  currentTime = 0;
  state = 'running';
  destination = {};
  sources: FakeSource[] = [];
  filter = { type: '', frequency: param(), connect: <T>(to: T) => to };
  constructor() { FakeContext.last = this; }
  createGain() { return { gain: param(), connect: <T>(to: T) => to, disconnect() {} }; }
  createBiquadFilter() { return this.filter; }
  createBufferSource() { return new FakeSource(this); }
  async decodeAudioData(name: string) { return { name, duration: DURATION }; }
  async resume() { this.state = 'running'; }
  async suspend() { this.state = 'suspended'; }
  async advance(to: number): Promise<void> {
    if (this.state !== 'running') return;
    this.currentTime = to;
    for (const source of this.sources) {
      if (source.endsAt <= to && source.onended) { const ended = source.onended; source.onended = null; ended(); }
    }
    await settle();
  }
}
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

let online = true;
const request = vi.fn(async (url: string) => ({ ok: online, arrayBuffer: async () => url.replace(/.*\/|\.mp3$/g, '') }));

beforeEach(() => {
  online = true;
  request.mockClear();
  vi.stubGlobal('window', { AudioContext: FakeContext });
  vi.stubGlobal('fetch', request);
});
afterEach(() => vi.unstubAllGlobals());

async function playing(): Promise<{ music: Music; ctx: FakeContext }> {
  const music = new Music();
  music.unlock();
  music.next();
  await settle();
  return { music, ctx: FakeContext.last };
}

describe('soundtrack', () => {
  it('ships exactly the tracks it lists', () => {
    expect(readdirSync('public/audio/music').filter(f => f.endsWith('.mp3')).sort()).toEqual(TRACKS.map(t => `${t}.mp3`).sort());
    for (const track of TRACKS) expect(existsSync(`public/audio/music/${track}.mp3`)).toBe(true);
  });

  it('starts each track over the echoes of the last, through the whole list without a repeat', async () => {
    const { ctx } = await playing();
    for (let i = 0; i < TRACKS.length * 3; i++) await ctx.advance(ctx.sources[i].endsAt);
    const names = ctx.sources.map(s => s.buffer!.name);
    for (let i = 1; i < ctx.sources.length; i++) {
      expect(ctx.sources[i].startsAt).toBeCloseTo(ctx.sources[i - 1].endsAt - OVERLAP);
      expect(names[i]).not.toBe(names[i - 1]);
    }
    for (let round = 0; round < 3; round++) {
      expect(new Set(names.slice(round * TRACKS.length, (round + 1) * TRACKS.length)).size).toBe(TRACKS.length);
    }
  });

  it('keeps only the current and the next track loaded', async () => {
    await playing();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('fades to the track already waiting when a new match starts', async () => {
    const { music, ctx } = await playing();
    const [first, waiting] = ctx.sources;
    await ctx.advance(30);
    music.next();
    await settle();
    const opened = ctx.sources[2];
    expect(first.endsAt).toBeCloseTo(30 + SKIP_FADE);
    expect(waiting.endsAt).toBeLessThan(waiting.startsAt);
    expect(opened.buffer!.name).toBe(waiting.buffer!.name);
    expect(opened.startsAt).toBeCloseTo(30.05);
    await ctx.advance(first.endsAt);
    expect(ctx.sources[3].startsAt).toBeCloseTo(opened.endsAt - OVERLAP);
    expect(ctx.sources).toHaveLength(4);
  });

  it('does not restart a track whose transition is already under way', async () => {
    const { music, ctx } = await playing();
    await ctx.advance(ctx.sources[1].startsAt + 1);
    music.next();
    await settle();
    expect(ctx.sources[1].endsAt).toBeCloseTo(ctx.sources[1].startsAt + DURATION);
    expect(ctx.sources[2].startsAt).toBeCloseTo(ctx.sources[1].endsAt - OVERLAP);
  });

  it('downloads nothing while muted and starts once unmuted', async () => {
    const music = new Music();
    music.setMuted(true);
    music.unlock();
    music.next();
    await settle();
    expect(request).not.toHaveBeenCalled();
    music.setMuted(false);
    await settle();
    expect(FakeContext.last.sources).toHaveLength(2);
    expect(FakeContext.last.state).toBe('running');
  });

  it('reports a failure when nothing loads and recovers with the next match', async () => {
    online = false;
    const { music, ctx } = await playing();
    expect(music.failed).toBe(true);
    expect(request).toHaveBeenCalledTimes(TRACKS.length);
    online = true;
    music.next();
    await settle();
    expect(music.failed).toBe(false);
    expect(ctx.sources).toHaveLength(2);
  });

  it('remembers a mood set before the first match', () => {
    const music = new Music();
    music.mood(420, 0.1, 0.2);
    music.unlock();
    expect(FakeContext.last.filter.frequency.value).toBe(420);
  });
});
