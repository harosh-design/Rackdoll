import '@fontsource-variable/grenze-gotisch';
import '@fontsource-variable/sofia-sans-extra-condensed';
import './hellfire.css';
import type { Music } from '../audio/music';
import type { Interpolator } from '../render/interp';
import type { Renderer } from '../render/renderer';
import type { GameWorldOptions } from '../sim/world';
import { HellfireAudio } from './audio';
import { HellfireHud, type HudContext } from './hud';
import { HellfireRenderer, type HellfireFrame } from './view/renderer';
import { HellfireWorld } from './world';

/** Everything the page needs to run a Hellfire match, loaded only when it is chosen. */
export class Hellfire {
  readonly renderer: HellfireRenderer;
  readonly audio: HellfireAudio;
  private readonly hud: HellfireHud;

  constructor(readonly canvas: HTMLCanvasElement, hud: HTMLElement, classic: Renderer, context: Omit<HudContext, 'project' | 'wallInset'>, music: Music) {
    this.audio = new HellfireAudio(music);
    this.renderer = new HellfireRenderer(canvas, classic);
    this.hud = new HellfireHud(hud, { ...context, project: (x, y) => this.renderer.project(x, y), wallInset: () => this.renderer.wallInset });
    new ResizeObserver(() => this.renderer.resize()).observe(canvas);
  }

  createWorld(options: GameWorldOptions): HellfireWorld { return new HellfireWorld(options); }

  startMatch(gw: HellfireWorld): void {
    this.renderer.startMatch(gw);
    this.hud.startMatch();
    this.audio.startMatch();
  }

  /** Call after every simulation frame. */
  afterFrame(gw: HellfireWorld): void {
    const events = gw.drain();
    this.renderer.handle(events, gw);
    this.hud.handle(events, gw);
    this.audio.handle(events, gw);
  }

  draw(gw: HellfireWorld, frames: Interpolator, frame: HellfireFrame): void {
    this.renderer.draw(gw, frames, frame);
    this.audio.update(gw, frame);
    if (!frame.attract) this.hud.update(gw);
  }
}

export { HellfireWorld };
