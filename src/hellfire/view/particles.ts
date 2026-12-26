import { FLOOR_TOP_PX, LEFT_WALL_INNER_PX, RIGHT_WALL_INNER_PX } from '../../sim/constants';
import { burn, ink, type Fuel } from './field';
import { INTENSITY } from './intensity';

interface Mote {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; size: number;
}
interface Spark extends Mote { fuel: Fuel; pull: number }
interface Puff extends Mote { fuel: Fuel; grow: number; heat: number }
interface Smoke extends Mote { grow: number; shade: string; dark: number }
interface Shard extends Mote { angle: number; spin: number; shape: Path2D; fill: string; edge: string; hot: Fuel | null; rest: boolean }
interface Ring { x: number; y: number; age: number; life: number; reach: number; fuel: Fuel; heat: number; flat: number }

const LIMIT = { sparks: 420, puffs: 260, smoke: 70, shards: 130 } as const;
const between = (low: number, high: number) => low + Math.random() * (high - low);
/** A scaled count keeps its fraction as a chance, so single particles thin out too. */
const some = (count: number, share: number) => Math.floor(count * share + Math.random());
const trim = (list: unknown[], limit: number) => { if (list.length > limit) list.splice(0, list.length - limit); };

let smokeSprite: HTMLCanvasElement | undefined;
function smokeBlob(): HTMLCanvasElement {
  if (smokeSprite) return smokeSprite;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  // A few overlapping lobes read as a rolling cloud, not a disc.
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = i ? 17 : 0, x = 48 + Math.cos(a) * r, y = 48 + Math.sin(a) * r;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 28);
    glow.addColorStop(0, 'rgba(38,26,42,0.42)'); glow.addColorStop(0.6, 'rgba(26,16,32,0.2)'); glow.addColorStop(1, 'rgba(18,10,24,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, 96, 96);
  }
  return (smokeSprite = canvas);
}

/** A jagged chip, about one unit across. */
function chip(points: number): Path2D {
  const path = new Path2D();
  for (let i = 0; i < points; i++) {
    const a = (i + between(-0.3, 0.3)) / points * Math.PI * 2, r = between(0.55, 1);
    if (i) path.lineTo(Math.cos(a) * r, Math.sin(a) * r); else path.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  path.closePath();
  return path;
}

/** Everything small that flies: sparks, flame, smoke, and broken ball. World px and seconds. */
export class Particles {
  private readonly sparks: Spark[] = [];
  private readonly puffs: Puff[] = [];
  private readonly smokes: Smoke[] = [];
  private readonly shards: Shard[] = [];
  private readonly rings: Ring[] = [];

  clear(): void {
    for (const list of [this.sparks, this.puffs, this.smokes, this.shards, this.rings]) list.length = 0;
  }

  /** Sparks fly out around `heading`; a spread of PI sends them everywhere. */
  spray(fuel: Fuel, x: number, y: number, count: number, speed: number, heading = 0, spread = Math.PI, life = 0.6, pull = 900): void {
    for (let i = some(count, INTENSITY.sparks); i > 0; i--) {
      const a = heading + between(-spread, spread), v = speed * between(0.25, 1);
      this.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: life * between(0.5, 1.2), size: between(0.7, 2), fuel: Math.random() < 0.3 ? 'light' : fuel, pull });
    }
    trim(this.sparks, LIMIT.sparks);
  }

  /** One lick of flame. */
  flame(fuel: Fuel, x: number, y: number, size: number, heat = 0.7, life = 0.35, vx = 0, vy = -60, grow = -0.4): void {
    if (Math.random() > INTENSITY.flames) return;
    this.puffs.push({ x, y, vx, vy, age: 0, life, size, fuel, grow, heat });
    trim(this.puffs, LIMIT.puffs);
  }

  smoke(x: number, y: number, count: number, size: number, speed: number, dark = 1): void {
    for (let i = some(count, INTENSITY.smoke); i > 0; i--) {
      const a = between(0, Math.PI * 2);
      this.smokes.push({ x: x + Math.cos(a) * size * 0.3, y: y + Math.sin(a) * size * 0.2, vx: Math.cos(a) * speed * between(0.3, 1), vy: Math.sin(a) * speed * 0.6 - speed * 0.5, age: 0, life: between(0.7, 1.7), size: size * between(0.6, 1.2), grow: between(0.7, 1.5), shade: '', dark });
    }
    trim(this.smokes, LIMIT.smoke);
  }

  ring(fuel: Fuel, x: number, y: number, reach: number, life: number, heat = 0.8, flat = 1): void {
    this.rings.push({ x, y, age: 0, life, reach, fuel, heat, flat });
  }

  /** Broken pieces that tumble, bounce and lie on the court. */
  burst(x: number, y: number, count: number, speed: number, size: [number, number], fills: readonly string[], hot: Fuel | null, heading = -Math.PI / 2, spread = Math.PI): void {
    for (let i = 0; i < count; i++) {
      const a = heading + between(-spread, spread), v = speed * between(0.3, 1);
      this.shards.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.2, age: 0, life: between(2.2, 4), size: between(...size),
        angle: between(0, 6), spin: between(-14, 14), shape: chip(5 + i % 3), fill: fills[i % fills.length], edge: '#100a16', hot, rest: false,
      });
    }
    trim(this.shards, LIMIT.shards);
  }

  update(dt: number): void {
    const move = (list: Mote[], step: (mote: never) => void) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const mote = list[i];
        mote.age += dt;
        if (mote.age >= mote.life) { list.splice(i, 1); continue; }
        step(mote as never);
        mote.x += mote.vx * dt; mote.y += mote.vy * dt;
      }
    };
    move(this.sparks, (s: Spark) => {
      s.vy += s.pull * dt;
      const drag = Math.exp(-1.6 * dt); s.vx *= drag; s.vy *= drag;
      if (s.y > FLOOR_TOP_PX + 6 && s.vy > 0) { s.vy *= -0.42; s.vx *= 0.7; }
    });
    move(this.puffs, (p: Puff) => { const drag = Math.exp(-2.4 * dt); p.vx *= drag; p.vy = p.vy * drag - 90 * dt; });
    move(this.smokes, (s: Smoke) => { const drag = Math.exp(-1.7 * dt); s.vx *= drag; s.vy = s.vy * drag - 26 * dt; });
    move(this.shards, (s: Shard) => {
      if (s.rest) { s.vx = s.vy = 0; return; }
      s.vy += 1000 * dt; s.angle += s.spin * dt;
      const floor = FLOOR_TOP_PX + 9 - s.size * 0.4;
      if (s.y > floor && s.vy > 0) {
        s.y = floor; s.vy *= -0.38; s.vx *= 0.6; s.spin *= 0.5;
        if (Math.abs(s.vy) < 55) s.rest = true;
      }
      if (s.x < LEFT_WALL_INNER_PX + s.size || s.x > RIGHT_WALL_INNER_PX - s.size) s.vx *= -0.5;
      s.x = Math.max(LEFT_WALL_INNER_PX + s.size, Math.min(RIGHT_WALL_INNER_PX - s.size, s.x));
    });
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].age += dt;
      if (this.rings[i].age >= this.rings[i].life) this.rings.splice(i, 1);
    }
  }

  /** Solid things, for the lit layer. */
  drawSolid(ctx: CanvasRenderingContext2D): void {
    for (const s of this.shards) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (s.life - s.age) * 2);
      ctx.translate(s.x, s.y); ctx.rotate(s.angle); ctx.scale(s.size, s.size);
      ctx.fillStyle = s.fill; ctx.fill(s.shape);
      ctx.strokeStyle = s.edge; ctx.lineWidth = Math.min(0.3, 1.2 / s.size); ctx.stroke(s.shape);
      ctx.restore();
    }
  }

  drawSmoke(ctx: CanvasRenderingContext2D): void {
    for (const s of this.smokes) {
      const p = s.age / s.life, r = s.size * (1 + p * s.grow);
      ctx.globalAlpha = s.dark * Math.min(1, p * 8) * (1 - p) ** 1.4;
      ctx.drawImage(smokeBlob(), s.x - r, s.y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
  }

  drawHeat(ctx: CanvasRenderingContext2D): void {
    for (const p of this.puffs) {
      const k = p.age / p.life;
      burn(ctx, p.fuel, p.x, p.y, p.size * (1 + k * p.grow), p.heat * (1 - k * k));
    }
    for (const s of this.shards) if (s.hot) burn(ctx, s.hot, s.x, s.y, s.size * 2.2, 0.6 * (1 - s.age / s.life) ** 2);
    ctx.lineCap = 'round';
    for (const s of this.sparks) {
      const k = 1 - s.age / s.life;
      const tail = 0.022 + 0.02 * k;
      ctx.strokeStyle = ink(s.fuel, 0.5 + 0.5 * k);
      ctx.lineWidth = s.size * (0.5 + k) * 1.5;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * tail, s.y - s.vy * tail); ctx.stroke();
    }
    for (const r of this.rings) {
      const k = r.age / r.life, radius = r.reach * (1 - (1 - k) ** 3);
      // It stays hot to the end: a dim ring would turn into a thin red thread.
      for (const [width, heat] of [[17, 0.42], [8, 0.6]]) {
        ctx.strokeStyle = ink(r.fuel, r.heat * heat * (1 - k ** 5));
        ctx.lineWidth = width * (1 - k) + 2.2;
        ctx.beginPath(); ctx.ellipse(r.x, r.y, radius, radius * r.flat, 0, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }
}
