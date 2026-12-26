import { FLOOR_TOP_PX, LEFT_WALL_INNER_PX, RIGHT_WALL_INNER_PX } from '../../sim/constants';
import { INTENSITY } from './intensity';

export interface Point { x: number; y: number }

/** What the picture shows: centre and size in world px. */
export interface View { x: number; y: number; w: number; h: number }

/** A slow lean toward one spot; `zoom` 0.1 makes everything a tenth larger. */
export interface CloseUp extends Point { zoom: number }

const CENTRE_X = (LEFT_WALL_INNER_PX + RIGHT_WALL_INNER_PX) / 2;
/** The whole court with its gravestones fits. */
const COURT = { width: 1130, height: 720, below: 78 } as const;

/** Moves `value` toward `target` with no overshoot, whatever the frame rate. */
const approach = (value: number, target: number, rate: number, dt: number) => target + (value - target) * Math.exp(-rate * dt);

/**
 * A locked-off camera: it shows the whole court and stays put through a rally.
 * Only a super or a scored point makes it lean in, and only blasts rattle it.
 */
export class Camera {
  private x = CENTRE_X;
  private y = 0;
  private zoom = 1;
  private trauma = 0;
  private kick = { x: 0, y: 0, zoom: 0 };
  private clock = 0;
  private aspect = 16 / 9;
  private settled = false;

  setAspect(aspect: number): void {
    if (aspect !== this.aspect) this.settled = false;
    this.aspect = aspect;
  }

  /** The view that shows the whole court. The floor sits near the bottom edge; tall screens split the spare room. */
  get rest(): View {
    const h = Math.max(COURT.height, COURT.width / this.aspect);
    return { x: CENTRE_X, y: FLOOR_TOP_PX + COURT.below + (h > 900 ? (h - 900) * 0.3 : 0) - h / 2, w: h * this.aspect, h };
  }

  /** Rattle the picture; blows add up but never past 1. */
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  /** A short shove and punch-in that springs back. */
  punch(x: number, y: number, zoom: number): void { this.kick.x += x; this.kick.y += y; this.kick.zoom += zoom; }
  cut(): void { this.settled = false; }

  update(dt: number, close: CloseUp | null, still: boolean): View {
    const { rest } = this;
    const zoom = still || !close ? 1 : 1 + close.zoom;
    // Leaning in never shows anything the resting picture does not.
    const roomX = rest.w * (1 - 1 / zoom) / 2, roomY = rest.h * (1 - 1 / zoom) / 2;
    const x = close ? Math.max(rest.x - roomX, Math.min(rest.x + roomX, close.x)) : rest.x;
    const y = close ? Math.max(rest.y - roomY, Math.min(rest.y + roomY, close.y)) : rest.y;
    if (!this.settled || still) {
      this.settled = true;
      this.x = x; this.y = y; this.zoom = zoom;
    }
    const rate = close ? 3.5 : 2.2;
    this.x = approach(this.x, x, rate, dt);
    this.y = approach(this.y, y, rate, dt);
    this.zoom = approach(this.zoom, zoom, rate, dt);
    this.clock += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    for (const key of ['x', 'y', 'zoom'] as const) this.kick[key] = approach(this.kick[key], 0, key === 'zoom' ? 5 : 8, dt);
    if (still) return rest;

    const t = this.clock * 34, force = this.trauma * this.trauma * INTENSITY.shake, shove = INTENSITY.punch;
    const wobble = (seed: number) => Math.sin(t * 1.13 + seed * 7.1) * 0.6 + Math.sin(t * 2.31 + seed * 3.3) * 0.4;
    const h = rest.h / (this.zoom * (1 + this.kick.zoom * shove));
    return {
      x: this.x + this.kick.x * shove + wobble(1) * force * 24,
      y: this.y + this.kick.y * shove + wobble(2) * force * 20,
      h, w: h * this.aspect,
    };
  }
}

export { CENTRE_X };
