import type { Body } from 'planck';
import {
  BALL, CHARGE, FLIP, FLOOR_TOP_PX, LEFT_WALL_INNER_PX, NET_X_PX, PRIZE_BUTTONS,
} from '../../sim/constants';
import type { GameMapId } from '../../sim/maps';
import type { Player, PlayerId } from '../../sim/player';
import { BallSquash } from '../../render/ballDeformation';
import { closedPoses, type PoseSource } from '../../render/dollPose';
import { drawFamiliarPops, drawFamiliars } from '../../render/familiars';
import { drawFeatherAirflow } from '../../render/featherAirflow';
import { drawAthletes } from '../../render/beachArt';
import type { Interpolator } from '../../render/interp';
import { SOLES_PX, type Renderer } from '../../render/renderer';
import type { HellfireEvent } from '../rules';
import type { HellfireWorld } from '../world';
import { BRAZIERS, burnArena, drawArena, flicker, LOOKS } from './arena';
import { Backdrop, layerView } from './backdrop';
import { Camera, type CloseUp, type Point, type View } from './camera';
import { burn, fuelOf, ink, mixFuel, type Fuel } from './field';
import { INTENSITY } from './intensity';
import { Particles } from './particles';
import { Pipeline, type Uniforms } from './pipeline';

type Vec3 = [number, number, number];
interface Light { x: number; y: number; reach: number; strength: number; color: Vec3 }
interface Wave { x: number; y: number; age: number; speed: number; strength: number }
interface TrailPoint { x: number; y: number; at: number; heat: number; fuel: Fuel }

const FIRE: Record<Fuel, Vec3> = { hell: [1, 0.44, 0.13], ghost: [0.2, 0.95, 0.68], light: [1, 0.93, 0.86] };
/** Two-tone colours of the impact frame. */
const IMPACT: Record<Fuel, Vec3> = { hell: [1, 0.22, 0.05], ghost: [0.05, 0.85, 0.62], light: [1, 0.75, 0.3] };
/** Bright flashes never come faster than this, seconds. */
const FLASH_GAP = 0.42;
const TRAIL_SECONDS = 0.38;
/** Pixels in the two full-size layers; the camera never needs more. */
const MAX_PIXELS = 2_300_000;
const MIN_SCALE = 0.45;
const SHARDS = ['#c9a053', '#7b5588', '#ecdbac', '#3b2a44'] as const;
const STONES = ['#6b5566', '#4a3a50', '#8a6f7c', '#2f2337'] as const;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const between = (low: number, high: number) => low + Math.random() * (high - low);

export interface HellfireFrame {
  alpha: number;
  running: boolean;
  /** Behind the menu there is a crowd and a fire, but no match. */
  attract: boolean;
}

/** Draws a Hellfire match: ink-drawn layers, lit and set on fire by the GPU. */
export class HellfireRenderer {
  readonly camera = new Camera();
  private readonly pipeline: Pipeline | null;
  private readonly plain: CanvasRenderingContext2D | null = null;
  private readonly back = document.createElement('canvas');
  private readonly front = document.createElement('canvas');
  private readonly field = document.createElement('canvas');
  private readonly backCtx = this.back.getContext('2d')!;
  private readonly frontCtx = this.front.getContext('2d')!;
  private readonly fieldCtx = this.field.getContext('2d', { alpha: false })!;
  private readonly backdrop = new Backdrop();
  private readonly particles = new Particles();
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly squashes = new WeakMap<HellfireWorld, BallSquash>();
  private trail: TrailPoint[] = [];
  private ghostTrails: { x: number; y: number; at: number }[] = [];
  private waves: Wave[] = [];
  private seconds = 0;
  private lastDraw: number | null = null;
  private flash = { rgb: [1, 1, 1] as Vec3, amount: 0, fade: 5 };
  private impact = { frames: 0, color: IMPACT.light };
  private lastFlash = -10;
  private split = 0;
  private heat = 0;
  private pulse = 0;
  private blast: { x: number; y: number; at: number; fuel: Fuel; power: number; finale: boolean } | null = null;
  private flare: Record<PlayerId, number> = { 1: 0, 2: 0 };
  private view: View = { x: NET_X_PX, y: 90, w: 1200, h: 690 };
  private rest: View = this.view;
  /** Slow machines render fewer pixels; see watchPace. */
  private quality = 1;
  private pace = { frames: 0, slow: 0 };

  constructor(readonly canvas: HTMLCanvasElement, private readonly classic: Renderer) {
    let pipeline: Pipeline | null = null;
    try { pipeline = new Pipeline(canvas); }
    catch (error) {
      console.warn('Hellfire is falling back to flat drawing.', error);
    }
    this.pipeline = pipeline;
    // A canvas that already gave out a WebGL context cannot give a 2D one.
    if (!pipeline) this.plain = canvas.getContext('2d');
    this.resize();
  }

  get lit(): boolean { return this.pipeline !== null && this.pipeline.alive; }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (rect.width * rect.height * dpr * dpr))) * this.quality * dpr;
    const width = Math.max(2, Math.round(rect.width * scale)), height = Math.max(2, Math.round(rect.height * scale));
    this.camera.setAspect(rect.width / rect.height);
    const size = (canvas: HTMLCanvasElement, share: number) => {
      const w = Math.max(2, Math.round(width * share)), h = Math.max(2, Math.round(height * share));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    };
    size(this.front, 1); size(this.back, 0.6); size(this.field, 0.55);
    if (this.pipeline) this.pipeline.resize(width, height);
    else size(this.canvas, 1);
  }

  /** Halve the work a step at a time when frames keep arriving late, and only then. */
  private watchPace(dt: number): void {
    if (!this.pipeline || document.hidden || dt > 0.2) return;
    this.pace.frames += 1;
    if (dt > 1 / 43) this.pace.slow += 1;
    if (this.pace.frames < 90) return;
    if (this.pace.slow > 50 && this.quality > MIN_SCALE) {
      this.quality = Math.max(MIN_SCALE, this.quality * 0.82);
      this.resize();
    }
    this.pace = { frames: 0, slow: 0 };
  }

  startMatch(gw: HellfireWorld): void {
    this.reset();
    this.squashes.set(gw, new BallSquash(gw));
    this.camera.cut();
  }

  private reset(): void {
    this.particles.clear();
    this.trail = []; this.ghostTrails = []; this.waves = [];
    this.blast = null; this.flash.amount = 0; this.impact.frames = 0; this.split = 0; this.heat = 0;
  }

  /** Where a world point is on the canvas, in CSS px from its top left corner. */
  project(x: number, y: number): Point {
    const { view } = this, rect = this.canvas.getBoundingClientRect();
    return { x: ((x - view.x) / view.w + 0.5) * rect.width, y: ((y - view.y) / view.h + 0.5) * rect.height };
  }

  /** Room between the edge of the canvas and the wall buttons at rest, CSS px. */
  get wallInset(): number {
    const { rest } = this.camera;
    return ((LEFT_WALL_INNER_PX + 40 - rest.x) / rest.w + 0.5) * this.canvas.getBoundingClientRect().width;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  private flashOf(fuel: Fuel, amount: number, impactFrames: number, fade = 5): void {
    if (this.reduced.matches || this.seconds - this.lastFlash < FLASH_GAP) return;
    this.lastFlash = this.seconds;
    this.flash = { rgb: mix3(FIRE[fuel], [1, 1, 1], 0.45), amount: amount * INTENSITY.flash, fade };
    this.impact = { frames: impactFrames, color: IMPACT[fuel] };
  }

  private wave(x: number, y: number, strength: number, speed = 1150): void {
    if (!this.reduced.matches) this.waves.push({ x, y, age: 0, speed, strength: strength * INTENSITY.warp });
    if (this.waves.length > 4) this.waves.shift();
  }

  handle(events: readonly HellfireEvent[], gw: HellfireWorld): void {
    const { camera, particles } = this;
    for (const e of events) {
      switch (e.type) {
        case 'touch': {
          const fuel = fuelOf(e.id), force = clamp01(e.speed / 16);
          particles.spray(fuel, e.x, e.y, e.save ? 26 : 9 + Math.round(12 * force), 300 + 260 * force, -Math.PI / 2, 1.6, 0.45);
                    if (e.save) {
            particles.smoke(e.x, FLOOR_TOP_PX, 5, 24, 90, 0.7);
            this.backdrop.excite(e.id, 0.3);
          }
          break;
        }
        case 'kick': {
          const fuel = fuelOf(e.id), aim = e.id === 1 ? -0.1 : Math.PI + 0.1;
          particles.spray(fuel, e.x, e.y, 40, 900, aim, 0.8, 0.5);
          for (let i = 0; i < 9; i++) particles.flame(fuel, e.x, e.y, between(18, 34), 0.8, 0.3, Math.cos(aim) * between(80, 420), between(-160, 90));
          this.wave(e.x, e.y, 9);
          break;
        }
        case 'clash':
          particles.spray('hell', e.x, e.y, 50, 900); particles.spray('ghost', e.x, e.y, 50, 900);
          particles.ring('light', e.x, e.y, 120, 0.4, 1);
          camera.shake(0.7); camera.punch(0, 0, 0.12); this.wave(e.x, e.y, 16); this.split = 1;
          this.flashOf('light', 0.35, 0);
          this.backdrop.excite(1, 0.7); this.backdrop.excite(2, 0.7);
          break;
        case 'knockdown':
          particles.spray('light', e.x, e.y, 26, 620);
          particles.burst(e.x, e.y - 10, 7, 420, [2, 4.5], ['#ecdbac', '#c9a053'], null);
          camera.shake(0.4);
          this.backdrop.excite(e.id === 1 ? 2 : 1, 0.6);
          break;
        case 'heat':
          if (e.level > 0) {
            this.pulse = 1;
            for (const id of [1, 2] as const) { this.flare[id] = 1; this.backdrop.excite(id, 0.14 * e.level); }
          }
          break;
        case 'fury': {
          const player = e.id === 1 ? gw.p1 : gw.p2, at = this.centreOf(player);
          particles.ring(fuelOf(e.id), at.x, at.y, 80, 0.45, 1);
          particles.spray(fuelOf(e.id), at.x, at.y, 44, 560, -Math.PI / 2, 1, 0.9, 200);
          this.flare[e.id] = 1; this.backdrop.excite(e.id, 0.4);
          break;
        }
        case 'super': {
          const fuel = fuelOf(e.id);
          particles.spray(fuel, e.x, e.y, 90, 1300, e.id === 1 ? 0.2 : Math.PI - 0.2, 1.3, 0.7);
          particles.ring(fuel, e.x, e.y, 150, 0.45, 1);
          for (let i = 0; i < 26; i++) { const a = between(0, 6.28), v = between(80, 520); particles.flame(fuel, e.x, e.y, between(24, 52), 0.36, between(0.3, 0.6), Math.cos(a) * v, Math.sin(a) * v); }
          camera.shake(0.85); camera.punch(e.id === 1 ? -26 : 26, 8, 0.16);
          this.wave(e.x, e.y, 24); this.split = 1; this.pulse = 1;
          this.flashOf(fuel, 0.4, 0);
          this.backdrop.excite(e.id, 1);
          break;
        }
        case 'ghost':
          particles.spray('ghost', e.x, e.y, 20, 360, -Math.PI / 2, 1.4, 0.6, 200);
          particles.ring('ghost', e.x, e.y, 62, 0.36, 0.9);
          for (let i = 0; i < 5; i++) particles.flame('ghost', e.x, e.y, between(16, 30), 0.7, 0.5, between(-60, 60), between(-120, -20));
          break;
        case 'block': {
          const fuel = fuelOf(e.id === 1 ? 2 : 1);
          particles.spray('light', e.x, e.y, 60, 1000); particles.spray(fuel, e.x, e.y, 50, 900);
          particles.ring('light', e.x, e.y, 120, 0.4, 1); particles.smoke(e.x, e.y, 9, 34, 200);
          if (e.torn) particles.burst(e.x, e.y, 10, 560, [2, 5], ['#8d1230', '#c51635', '#ecdbac'], null);
          camera.shake(0.9); camera.punch(e.id === 1 ? -22 : 22, 0, 0.14); this.wave(e.x, e.y, 20); this.split = 1;
          this.flashOf('light', 0.3, 0);
          this.backdrop.excite(e.id, 1);
          break;
        }
        case 'clutch': this.split = Math.max(this.split, 0.35); break;
        case 'blast': this.explode(e, gw); break;
        case 'round':
          this.trail = []; this.ghostTrails = []; this.blast = null;
          break;
      }
    }
  }

  private explode(e: Extract<HellfireEvent, { type: 'blast' }>, gw: HellfireWorld): void {
    const { camera, particles } = this;
    const fuel = fuelOf(e.winner), power = INTENSITY.blast * (e.finale ? 1.5 : 1) * (0.62 + 0.16 * e.level + (e.superKind ? 0.2 : 0));
    this.blast = { x: e.x, y: e.y, at: this.seconds, fuel, power, finale: e.finale };
    for (let i = 0; i < 46 * power; i++) {
      const a = between(-Math.PI, 0.25), v = between(60, 760) * power;
      particles.flame(fuel, e.x, e.y, between(26, 72) * power, 0.3, between(0.35, 0.95), Math.cos(a) * v, Math.sin(a) * v, 0.5);
    }
    for (let i = 0; i < 6; i++) particles.flame('light', e.x, e.y, between(26, 62) * power, 0.26, between(0.1, 0.24), between(-260, 260), between(-260, 60), 0.4);
    particles.spray(fuel, e.x, e.y, Math.round(130 * power), 1500 * power, -Math.PI / 2, 1.75, 1.1);
    particles.ring(fuel, e.x, e.y, 360 * power, 0.6, 1);
    particles.burst(e.x, e.y, 20, 900 * power, [4, 9], SHARDS, fuel, -Math.PI / 2, 1.5);
    if (e.y > FLOOR_TOP_PX - 60) particles.burst(e.x, FLOOR_TOP_PX - 2, Math.round(26 * power), 780 * power, [3, 11], STONES, null, -Math.PI / 2, 1.1);
    particles.smoke(e.x, e.y, Math.round(16 * power), 54, 300);
    camera.shake(0.75 + 0.35 * power); camera.punch(0, 12, 0.12 * power);
    this.wave(e.x, e.y, 30 * power, 1350);
    this.split = 1; this.pulse = 1; this.flare[e.winner] = 1;
    this.flashOf(fuel, 0.62, e.finale ? 4 : 0, 3.6);
    this.backdrop.excite(e.winner, 1); this.backdrop.cheer[e.winner === 1 ? 2 : 1] = 0;
    if (e.finale) {
      const loser = e.winner === 1 ? gw.p2 : gw.p1, at = this.centreOf(loser);
      particles.burst(at.x, at.y, 26, 900, [2, 7], ['#8d1230', '#ecdbac', '#c51635'], null);
      this.wave(at.x, at.y, 22, 900);
    }
  }

  private centreOf(player: Player): Point {
    const p = player.tors.getWorldCenter();
    return { x: p.x * 30, y: p.y * 30 };
  }

  // -------------------------------------------------------------------------
  // The frame
  // -------------------------------------------------------------------------

  draw(gw: HellfireWorld, frames: Interpolator, { alpha, running, attract }: HellfireFrame): void {
    const wall = performance.now() / 1000;
    const elapsed = this.lastDraw === null ? 0 : wall - this.lastDraw;
    this.lastDraw = wall;
    this.step(gw, frames, { alpha, running, attract }, Math.min(0.1, elapsed));
    this.watchPace(elapsed);
  }

  /** Draw one picture `dt` seconds after the last. */
  step(gw: HellfireWorld, frames: Interpolator, { alpha, running, attract }: HellfireFrame, dt: number): void {
    const still = this.reduced.matches;
    const live = running || attract ? dt : 0;
    this.seconds += live;
    // Effects slow down together with the match.
    const pace = gw.hitStop > 0 ? 0.08 : gw.blastAge >= 0 ? 0.42 + 0.58 * clamp01((gw.blastAge - 16) / 22)
      : gw.windingSuper(1) !== null || gw.windingSuper(2) !== null ? 0.4 : 1;
    const flow = live * pace;
    const decay = (value: number, rate: number) => value * Math.exp(-rate * live);
    this.flash.amount = decay(this.flash.amount, this.flash.fade);
    this.split = decay(this.split, 3.4); this.pulse = decay(this.pulse, 1.6);
    for (const id of [1, 2] as const) this.flare[id] = decay(this.flare[id], 1.5);
    const wanted = attract ? 0.24 + 0.12 * Math.sin(this.seconds * 0.4) : gw.blastAge >= 0 ? this.heat : [0, 0.34, 0.68, 1][gw.heatLevel];
    this.heat += (wanted - this.heat) * (1 - Math.exp(-2.2 * live));
    for (const wave of this.waves) wave.age += live * (0.3 + 0.7 * pace);
    this.waves = this.waves.filter(wave => wave.age < 0.75);

    const players = [gw.p1, gw.p2];
    const poses = closedPoses(frames, alpha, players, gw.ball.body);
    const ball = poses.pose(gw.ball.body, alpha);
    this.view = this.aimCamera(gw, poses, alpha, live, attract, still);
    if (live > 0) {
      this.emit(gw, poses, alpha, attract, still);
      this.particles.update(flow);
      this.backdrop.update(live);
    }
    const lights = this.lights(gw, poses, alpha, attract);

    this.drawBack(gw.mapId, still);
    this.drawFront(gw, players, poses, ball, alpha, attract, still);
    mixFuel(this.lit);
    this.drawField(gw, players, poses, ball, alpha, attract);
    if (this.lit) this.compose(gw.mapId, lights, gw, poses, alpha, still);
    else this.composePlain();
    if (this.impact.frames > 0) this.impact.frames -= 1;
  }

  private aimCamera(gw: HellfireWorld, poses: PoseSource, alpha: number, dt: number, attract: boolean, still: boolean): View {
    const { camera } = this;
    this.rest = camera.rest;
    if (attract) return this.rest;
    const at = (b: Body): Point => poses.pose(b, alpha);
    let close: CloseUp | null = null;
    for (const id of [1, 2] as const) {
      const winding = gw.windingSuper(id);
      if (winding !== null || gw.isUnleashing(id)) close = { ...at((id === 1 ? gw.p1 : gw.p2).tors), zoom: 0.1 * (winding ?? 1) };
    }
    if (this.blast && gw.blastAge >= 0) {
      const loser = at((gw.game.win1 ? gw.p2 : gw.p1).tors), { x, y, finale } = this.blast;
      if (gw.blastAge < (finale ? 70 : 34)) close = { x: (x + loser.x) / 2, y: (y + loser.y) / 2, zoom: finale ? 0.18 : 0.07 };
    }
    return camera.update(dt, close, still);
  }

  /** Whatever burns keeps shedding flame. */
  private emit(gw: HellfireWorld, poses: PoseSource, alpha: number, attract: boolean, still: boolean): void {
    const { particles } = this;
    const now = this.seconds;
    // Embers rise off the court, more of them as the rally heats up.
    if (!still && Math.random() < (0.16 + 0.6 * this.heat) * INTENSITY.embers) {
      const x = this.view.x + (Math.random() - 0.5) * this.view.w;
      particles.spray('hell', x, FLOOR_TOP_PX + between(-20, 40), 1, between(50, 150), -Math.PI / 2, 0.5, 3, -24);
    }
    if (attract) return;
    const ball = poses.pose(gw.ball.body, alpha);
    this.trail = this.trail.filter(p => now - p.at < TRAIL_SECONDS);
    if (gw.ballGone || gw.ball.ballOfPlayer !== 0) this.trail = [];
    else {
      const v = gw.ball.velocity, speed = Math.hypot(v.x, v.y);
      const { shot } = gw, blazing = gw.superKind !== null;
      const fuel = shot ? fuelOf(shot.owner) : fuelOf(gw.ballTint.player);
      const heat = clamp01((speed - 2) / 15) * (0.42 + 0.5 * this.heat) + (shot ? 0.45 : 0);
      const last = this.trail.at(-1);
      if (last && Math.hypot(last.x - ball.x, last.y - ball.y) > 190) this.trail = [];
      this.trail.push({ x: ball.x, y: ball.y, at: now, heat, fuel });
      if (blazing) {
        for (let i = 0; i < 3; i++) particles.flame(fuel, ball.x + between(-10, 10), ball.y + between(-10, 10), between(15, 31), 0.42, between(0.25, 0.5), v.x * -4 + between(-60, 60), v.y * -4 + between(-60, 40));
        particles.spray(fuel, ball.x, ball.y, 3, 380, Math.atan2(-v.y, -v.x), 0.6, 0.6);
      } else if (gw.heatLevel >= 2 && Math.random() < 0.5) particles.flame(fuel, ball.x + between(-9, 9), ball.y + between(-9, 9), between(12, 24), 0.62, 0.34);
    }
    if (gw.shot) {
      for (const ghost of gw.shot.ghosts) this.ghostTrails.push({ x: ghost.prevX + (ghost.x - ghost.prevX) * alpha, y: ghost.prevY + (ghost.y - ghost.prevY) * alpha, at: now });
    }
    this.ghostTrails = this.ghostTrails.filter(p => now - p.at < 0.3);
    for (const player of [gw.p1, gw.p2]) {
      const full = gw.fury[player.id] >= 100, winding = gw.windingSuper(player.id);
      if (!full || gw.blastAge >= 0) continue;
      const count = winding !== null ? 5 : 1;
      for (let i = 0; i < count; i++) {
        const body = player.bodies[Math.floor(Math.random() * player.bodies.length)], p = poses.pose(body, alpha);
        particles.flame(fuelOf(player.id), p.x + between(-7, 7), p.y + between(-6, 4), between(11, 21) * (winding !== null ? 1.4 : 1), 0.62, between(0.25, 0.5), between(-14, 14), between(-130, -50));
      }
    }
  }

  private lights(gw: HellfireWorld, poses: PoseSource, alpha: number, attract: boolean): Light[] {
    const { seconds, heat } = this, list: Light[] = [];
    for (const id of [1, 2] as const) {
      const at = BRAZIERS[id];
      list.push({ x: at.x, y: at.y - 16, reach: 270, strength: flicker(seconds, id) * (0.78 + 0.6 * this.flare[id]), color: FIRE[fuelOf(id)] });
    }
    if (attract) return list;
    if (this.blast) {
      const age = seconds - this.blast.at, strength = Math.max(0, 1 - age / 1.5) ** 1.6 * 2.6 * this.blast.power;
      list.push({ x: this.blast.x, y: this.blast.y - 24, reach: 430, strength, color: mix3(FIRE[this.blast.fuel], [1, 0.9, 0.8], clamp01(1 - age * 4)) });
    }
    if (!gw.ballGone) {
      const p = poses.pose(gw.ball.body, alpha), fuel = gw.shot ? fuelOf(gw.shot.owner) : fuelOf(gw.ballTint.player);
      list.push({ x: p.x, y: p.y, reach: gw.superKind ? 330 : 190, strength: gw.superKind ? 1.7 : 0.3 + 0.75 * heat, color: FIRE[fuel] });
      for (const ghost of gw.shot?.ghosts ?? []) list.push({ x: ghost.x, y: ghost.y, reach: 230, strength: 1.1, color: FIRE.ghost });
    }
    for (const player of [gw.p1, gw.p2]) {
      if (gw.fury[player.id] < 100) continue;
      const p = poses.pose(player.tors, alpha), winding = gw.windingSuper(player.id);
      list.push({ x: p.x, y: p.y + 20, reach: 200, strength: winding !== null ? 0.8 + winding : 0.5 * flicker(seconds, 7), color: FIRE[fuelOf(player.id)] });
    }
    return list.slice(0, 8);
  }

  // -------------------------------------------------------------------------
  // Layers
  // -------------------------------------------------------------------------

  /** Point a layer's canvas at `view`. */
  private frame(ctx: CanvasRenderingContext2D, view: View): void {
    const { width, height } = ctx.canvas, s = width / view.w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(width / 2, height / 2); ctx.scale(s, s); ctx.translate(-view.x, -view.y);
  }

  private drawBack(map: GameMapId, still: boolean): void {
    const ctx = this.backCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, this.back.width, this.back.height);
    this.frame(ctx, layerView(this.view, this.rest, 0.6));
    this.backdrop.draw(ctx, map, this.seconds, still);
  }

  private drawFront(gw: HellfireWorld, players: Player[], poses: PoseSource, ball: { x: number; y: number; a: number }, alpha: number, attract: boolean, still: boolean): void {
    const ctx = this.frontCtx, { classic } = this, now = gw.frame - 1 + alpha;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, this.front.width, this.front.height);
    this.frame(ctx, this.view);
    drawArena(ctx, gw.mapId, gw.tomb, gw.frame, still);
    classic.drawPrizeButtons(ctx, gw, now);
    classic.drawCenterObstacle(ctx, gw, poses, alpha, this.seconds);
    if (attract) { this.particles.drawSolid(ctx); return; }
    drawFeatherAirflow(ctx, gw, now);
    for (const e of gw.executers) if (!e.dead && e.variant.id === 'magnet') classic.drawMagnetField(ctx, e, poses, alpha);
    this.drawShadows(ctx, gw, players, poses, ball, alpha);
    drawAthletes(ctx, players, poses, alpha);
    drawFamiliars(ctx, gw, now, alpha);
    if (!gw.ballGone) {
      const skin = classic.ballSkinFor(gw), squash = this.squashes.get(gw)?.sample(now) ?? null;
      if (gw.shot) for (const ghost of gw.shot.ghosts) {
        ctx.globalAlpha = 0.85;
        classic.ballArt(ctx, { x: ghost.prevX + (ghost.x - ghost.prevX) * alpha, y: ghost.prevY + (ghost.y - ghost.prevY) * alpha, a: ball.a }, skin);
        ctx.globalAlpha = 1;
      }
      classic.ballArt(ctx, ball, skin, null, squash);
    }
    drawFamiliarPops(ctx, gw, poses, alpha, now);
    for (const e of gw.executers) if (!e.dead) classic.drawExecuter(ctx, e, poses, alpha);
    this.particles.drawSolid(ctx);
    this.particles.drawSmoke(ctx);
  }

  private drawShadows(ctx: CanvasRenderingContext2D, gw: HellfireWorld, players: Player[], poses: PoseSource, ball: Point, alpha: number): void {
    ctx.fillStyle = '#07030c';
    const blot = (x: number, height: number, radius: number) => {
      ctx.globalAlpha = 0.5 / (1 + height / 110);
      ctx.beginPath(); ctx.ellipse(x, SOLES_PX, radius * (1 + height * 0.0012), 4, 0, 0, Math.PI * 2); ctx.fill();
    };
    for (const p of players) { const hips = poses.pose(p.ass, alpha); blot(hips.x, Math.max(0, FLOOR_TOP_PX - 78 - hips.y), 27 * p.sizeScale); }
    // The ball's own shadow says where it will come down.
    if (!gw.ballGone && gw.ball.ballOfPlayer === 0) blot(ball.x, Math.max(0, FLOOR_TOP_PX - ball.y) * 0.5, 17);
    ctx.globalAlpha = 1;
  }

  private drawField(gw: HellfireWorld, players: Player[], poses: PoseSource, ball: Point, alpha: number, attract: boolean): void {
    const ctx = this.fieldCtx, { seconds } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.field.width, this.field.height);
    this.frame(ctx, this.view);
    ctx.globalCompositeOperation = 'lighter';
    burnArena(ctx, seconds, this.heat, gw.tomb, this.flare, gw.centerObstacle.isSpike);
    for (const b of PRIZE_BUTTONS) {
      const armed = gw.ground.prizeButtons.find(p => p.side === b.side)?.armed;
      if (armed) burn(ctx, fuelOf(b.side === 1 ? 2 : 1), b.x, b.y + 4, 54, 0.16 + 0.05 * Math.sin(seconds * 3 + b.side));
    }
    if (attract) { this.particles.drawHeat(ctx); return; }

    for (const player of players) {
      const full = gw.fury[player.id] >= 100 && gw.blastAge < 0;
      if (full) {
        const fuel = fuelOf(player.id), wind = gw.windingSuper(player.id) ?? 0;
        for (const body of player.bodies) { const p = poses.pose(body, alpha); burn(ctx, fuel, p.x, p.y - 4, 21 + 13 * wind, 0.34 + 0.3 * wind); }
      }
    }
    this.particles.drawHeat(ctx);
    if (gw.blastAge < 0 || gw.blastAge > 6) {
      // Erasing on the opaque field leaves zero fuel under the exact sprite silhouettes.
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-out';
      drawAthletes(ctx, players, poses, alpha);
      ctx.globalCompositeOperation = 'lighter';
    }

    this.drawTrail(ctx);
    for (const p of this.ghostTrails) { const k = 1 - (seconds - p.at) / 0.3; burn(ctx, 'ghost', p.x, p.y, 13 + 17 * k, 0.45 * k); }
    for (const player of players) { this.drawFlipArc(ctx, gw, player, poses, alpha); this.drawCharge(ctx, gw, player, poses, ball, alpha); }
    if (!gw.ballGone) this.drawBallHeat(ctx, gw, ball, alpha);
    for (const e of gw.executers) if (!e.dead && e.variant.id === 'comet') { const p = poses.pose(e.body, alpha); burn(ctx, 'hell', p.x, p.y - 14, 34, 0.42); }
  }

  /** One tapering ribbon of fire along the ball's real path. */
  private drawTrail(ctx: CanvasRenderingContext2D): void {
    const { trail, seconds } = this;
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1], b = trail[i], life = 1 - (seconds - b.at) / TRAIL_SECONDS;
      const heat = b.heat * life, length = Math.hypot(b.x - a.x, b.y - a.y);
      if (heat < 0.03) continue;
      const steps = Math.max(1, Math.ceil(length / 7));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        burn(ctx, b.fuel, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, BALL.radiusPx * (0.35 + 1.15 * life) * (0.75 + 0.35 * b.heat), heat * 0.42);
      }
    }
  }

  private drawBallHeat(ctx: CanvasRenderingContext2D, gw: HellfireWorld, ball: Point, alpha: number): void {
    const { shot } = gw, blazing = gw.superKind !== null, r = BALL.radiusPx;
    const fuel = shot ? fuelOf(shot.owner) : fuelOf(gw.ballTint.player);
    const heat = blazing ? 1 : (shot ? 0.62 : 0) + [0.12, 0.34, 0.52, 0.72][gw.heatLevel];
    burn(ctx, fuel, ball.x, ball.y, r * (blazing ? 3.3 : 1.75 + 0.5 * this.heat), heat);
    if (blazing) burn(ctx, 'light', ball.x, ball.y, r * 2, 0.45);
    const cut = (x: number, y: number, radius: number) => {
      ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#000';       ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'lighter';
    };
    for (const ghost of shot?.ghosts ?? []) {
      const x = ghost.prevX + (ghost.x - ghost.prevX) * alpha, y = ghost.prevY + (ghost.y - ghost.prevY) * alpha;
      burn(ctx, 'ghost', x, y, r * 3.3, 1); burn(ctx, 'light', x, y, r * 2, 0.45); cut(x, y, r * 0.8);
    }
    cut(ball.x, ball.y, r * (blazing ? 0.8 : 1.02));
    // A thin bright rim keeps the ball findable in any mess.
    ctx.strokeStyle = ink(fuel, 0.75); ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(ball.x, ball.y, r + 1, 0, Math.PI * 2); ctx.stroke();
  }

  /** The feet leave a crescent of fire as they come over. */
  private drawFlipArc(ctx: CanvasRenderingContext2D, gw: HellfireWorld, p: Player, poses: PoseSource, alpha: number): void {
    const effect = gw.swingEffects[p.id], age = gw.frame - 1 + alpha - effect.frame;
    if (!p.flipping || age < 0 || age >= FLIP.maxFrames) return;
    const hips = poses.pose(p.ass, alpha), head = poses.pose(p.head, alpha);
    const cx = (hips.x + head.x) / 2, cy = (hips.y + head.y) / 2;
    const names = (['FootLeft', 'FootRight', 'LegLeft', 'LegRight'] as const).filter(name => p.isAttached(name)).slice(0, 2);
    if (!names.length) return;
    const feet = names.map(name => poses.pose(p.part(name), alpha));
    const fx = feet.reduce((s, f) => s + f.x, 0) / feet.length, fy = feet.reduce((s, f) => s + f.y, 0) / feet.length;
    const radius = Math.hypot(fx - cx, fy - cy) + 6, at = Math.atan2(fy - cy, fx - cx);
    const back = p.id === 1 ? -1 : 1, tail = Math.min(Math.PI * 1.25, p.flipProgress * Math.PI * 2);
    const fuel = fuelOf(p.id), power = 0.55 + 0.45 * effect.power + (gw.isUnleashing(p.id) ? 0.5 : 0);
    ctx.lineCap = 'butt';
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const t = i / steps, k = (1 - t) ** 1.3;
      for (const [width, heat] of [[30, 0.32], [15, 0.4], [5, 0.5]]) {
        ctx.strokeStyle = ink(width === 5 ? 'light' : fuel, heat * k * power); ctx.lineWidth = width * k * power + 1;
        ctx.beginPath(); ctx.arc(cx, cy, radius, at + back * tail * t, at + back * tail * (t + 1.15 / steps), back < 0); ctx.stroke();
      }
    }
  }

  /** The wind-up: fire gathers where the kick will land, and closes into a ring at full power. */
  private drawCharge(ctx: CanvasRenderingContext2D, gw: HellfireWorld, p: Player, poses: PoseSource, ball: Point, alpha: number): void {
    const info = gw.control.chargeLevel(p.id);
    if (!info || gw.game.phase !== 'play') return;
    const head = poses.pose(p.head, alpha), sign = p.id === 1 ? 1 : -1, fuel = fuelOf(p.id), full = gw.fury[p.id] >= 100;
    const x = head.x + sign * FLIP.kickAheadPx * p.sizeScale, y = head.y - FLIP.kickAbovePx * p.sizeScale;
    const radius = 34 - 12 * info.power, spin = this.seconds * 7 * sign;
    ctx.lineCap = 'round';
    for (const [width, heat] of [[8, 0.35], [3, 0.7]]) {
      ctx.strokeStyle = ink(info.power >= 1 ? 'light' : fuel, heat); ctx.lineWidth = width * (full ? 1.5 : 1);
      ctx.beginPath(); ctx.arc(x, y, radius, spin, spin + Math.PI * 2 * Math.max(0.06, info.power)); ctx.stroke();
    }
    burn(ctx, fuel, x, y, 10 + 16 * info.power, 0.3 + 0.5 * info.power);
    const reach = CHARGE.attractRadiusPx, gap = Math.hypot(ball.x - x, ball.y - y);
    if (gw.ball.held || gw.ballGone || gap > reach || gap < 20) return;
    // Sparks run from the ball to the kick while it is being drawn in.
    for (let i = 0; i < 5; i++) {
      const t = (this.seconds * 2.2 + i / 5) % 1;
      burn(ctx, fuel, ball.x + (x - ball.x) * t, ball.y + (y - ball.y) * t + Math.sin(t * Math.PI) * -12, 7, 0.55 * (1 - gap / reach) + 0.2);
    }
  }

  // -------------------------------------------------------------------------
  // Compositing
  // -------------------------------------------------------------------------

  private compose(map: GameMapId, lights: Light[], gw: HellfireWorld, poses: PoseSource, alpha: number, still: boolean): void {
    const look = LOOKS[map], { view } = this, heat = this.heat * INTENSITY.mood;
    const far = layerView(view, this.rest, 0.22), back = layerView(view, this.rest, 0.6);
    const four = (v: View) => [v.x, v.y, v.w, v.h];
    const positions = new Float32Array(32), colors = new Float32Array(24);
    lights.forEach((l, i) => { positions.set([l.x, l.y, l.reach, l.strength], i * 4); colors.set(l.color, i * 3); });
    const waves = new Float32Array(16);
    this.waves.forEach((w, i) => { const k = 1 - w.age / 0.75; waves.set([w.x, w.y, w.age * w.speed, w.strength * k * k], i * 4); });
    const winding = Math.max(gw.windingSuper(1) ?? 0, gw.windingSuper(2) ?? 0);
    const focusId = (gw.windingSuper(1) ?? -1) >= (gw.windingSuper(2) ?? -1) ? 1 : 2;
    const focus = poses.pose((focusId === 1 ? gw.p1 : gw.p2).tors, alpha);
    const ball = poses.pose(gw.ball.body, alpha);
    const hazeAt = this.blast ?? ball;
    const key = mix3(look.key, look.keyHot, heat);
    const shared: Uniforms = { uTime: this.seconds, uHeat: heat };
    this.pipeline!.render(
      { back: this.back, front: this.front, field: this.field }, shared,
      {
        uCam: four(far), uDisc: [look.disc.x, look.disc.y, look.disc.r], uStyle: look.style, uPulse: this.pulse * 0.4,
        uFlash: 0, uTop: look.top, uLow: look.low, uCold: look.key, uHot: look.keyHot,
      },
      {
        uCam: four(view), uBackCam: four(back), uFarCam: four(far), uDisc: [look.disc.x, look.disc.y, look.disc.r],
        uAmbient: mix3(look.ambient, [0.95, 0.6, 0.6], heat * 0.5), uKey: key,
        uFog: mix3(look.fog, [0.4, 0.07, 0.05], heat * 0.8), uFloor: SOLES_PX, uLight: positions, uLightColor: colors,
      },
      {
        uCam: four(view), uWave: waves,
        uHaze: [hazeAt.x, hazeAt.y, this.blast ? 330 : 190, still || !this.blast ? 0 : Math.max(0, 1.6 - (this.seconds - this.blast.at) * 0.8) * INTENSITY.warp],
        uSplit: still ? 0 : this.split * INTENSITY.fringe, uFocus: winding * 0.4, uLines: still ? 0 : clamp01(winding) * 0.3,
        uLinesAt: [focus.x, focus.y], uImpact: this.impact.frames > 0 ? 1 : 0, uImpactColor: this.impact.color,
        uFlash: [...this.flash.rgb, this.flash.amount], uDim: 0,
      },
    );
  }

  /** Without a GPU the layers are simply stacked; it still plays and still glows. */
  private composePlain(): void {
    const ctx = this.plain;
    if (!ctx) return;
    const { width, height } = this.canvas;
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#120b24'); sky.addColorStop(1, `rgb(${Math.round(70 + 90 * this.heat)},24,48)`);
    ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height);
    ctx.drawImage(this.back, 0, 0, width, height);
    ctx.drawImage(this.front, 0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.field, 0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
}
