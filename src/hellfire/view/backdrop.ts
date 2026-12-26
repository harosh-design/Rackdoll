import { seededRandom } from '../../sim/executerVariants';
import type { GameMapId } from '../../sim/maps';
import type { PlayerId } from '../../sim/player';
import type { View } from './camera';
import { CENTRE_X } from './camera';

/** The silhouettes cover this much of the world, px. */
const AREA = { left: -760, top: -620, right: 1390, bottom: 520 } as const;
const PLATE_SCALE = 0.8;
const GROUND = 352;
const FAR = '#251a35', NEAR = '#130b1d';

type Draw = CanvasRenderingContext2D;
type Rng = () => number;

const poly = (ctx: Draw, points: readonly number[]) => {
  ctx.beginPath(); ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath(); ctx.fill();
};
/** Mirror a drawing about the middle of the court, so the light stays framed. */
const bothSides = (ctx: Draw, draw: (side: 0 | 1) => void) => {
  draw(0);
  ctx.save(); ctx.translate(CENTRE_X * 2, 0); ctx.scale(-1, 1); draw(1); ctx.restore();
};

function glow(ctx: Draw, x: number, y: number, r: number, rgb: string, strength = 1): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${strength})`); g.addColorStop(0.3, `rgba(${rgb},${0.35 * strength})`); g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function tree(ctx: Draw, rng: Rng, x: number, y: number, length: number, angle: number, width: number, depth: number): void {
  // Each limb bows, then forks into two or three thinner ones.
  const ex = x + Math.cos(angle) * length, ey = y + Math.sin(angle) * length;
  const bow = (rng() - 0.5) * length * 0.35;
  ctx.lineWidth = width; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, y);
  ctx.quadraticCurveTo((x + ex) / 2 + Math.sin(angle) * bow, (y + ey) / 2 - Math.cos(angle) * bow, ex, ey); ctx.stroke();
  if (depth <= 0) return;
  const forks = depth > 3 ? 3 : 2;
  for (let i = 0; i < forks; i++) {
    const turn = (i - (forks - 1) / 2) * 0.75 + (rng() - 0.5) * 0.5;
    tree(ctx, rng, ex, ey, length * (0.62 + rng() * 0.2), angle + turn, width * 0.62, depth - 1);
  }
}

function cross(ctx: Draw, x: number, y: number, h: number, tilt: number): void {
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  const w = h * 0.16;
  ctx.fillRect(-w / 2, -h, w, h + 20); ctx.fillRect(-h * 0.29, -h * 0.76, h * 0.58, w);
  ctx.beginPath(); ctx.lineWidth = w * 0.4; ctx.arc(0, -h * 0.68, h * 0.2, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function stone(ctx: Draw, x: number, y: number, w: number, h: number, tilt: number): void {
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  ctx.beginPath(); ctx.moveTo(-w / 2, 20); ctx.lineTo(-w / 2, -h + w / 2);
  ctx.arc(0, -h + w / 2, w / 2, Math.PI, 0); ctx.lineTo(w / 2, 20); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function chain(ctx: Draw, x: number, top: number, bottom: number, end: 'hook' | 'cage' | 'none'): void {
  ctx.lineWidth = 3.2; ctx.lineCap = 'round';
  for (let y = top; y < bottom; y += 13) {
    ctx.beginPath(); ctx.ellipse(x, y, 3.6, 7.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 10); ctx.stroke();
  }
  if (end === 'hook') {
    ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x, bottom); ctx.lineTo(x, bottom + 16);
    ctx.arc(x - 11, bottom + 18, 11, 0, Math.PI * 1.15); ctx.stroke();
  } else if (end === 'cage') {
    ctx.lineWidth = 4;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(x, bottom); ctx.quadraticCurveTo(x + i * 17, bottom + 8, x + i * 13, bottom + 84); ctx.stroke();
    }
    for (const y of [28, 58, 84]) { ctx.beginPath(); ctx.ellipse(x, bottom + y, 27, 5, 0, 0, Math.PI * 2); ctx.stroke(); }
    // Whoever is inside has been there a while.
    ctx.beginPath(); ctx.arc(x - 4, bottom + 48, 8, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(x - 13, bottom + 55, 19, 28);
  }
}

const hill = (ctx: Draw, base: number, height: number, rough: number, seed: number) => {
  ctx.beginPath(); ctx.moveTo(AREA.left, AREA.bottom);
  for (let x = AREA.left; x <= AREA.right; x += 14) {
    const edge = Math.min(1, Math.abs(x - CENTRE_X) / 760);
    ctx.lineTo(x, base - height * edge ** 1.4 - Math.sin(x * 0.013 + seed) * rough - Math.sin(x * 0.041 + seed * 2) * rough * 0.35);
  }
  ctx.lineTo(AREA.right, AREA.bottom); ctx.closePath(); ctx.fill();
};

function graveyard(ctx: Draw, rng: Rng): void {
  ctx.fillStyle = ctx.strokeStyle = FAR;
  hill(ctx, 250, 130, 13, 1);
  // The chapel leans on the hill to the left.
  ctx.save(); ctx.translate(-255, 170);
  poly(ctx, [-90, 80, -90, -70, -30, -122, 30, -70, 30, 80]);
  poly(ctx, [28, 80, 28, -150, 52, -262, 78, -150, 78, 80]);
  ctx.fillRect(50, -300, 4.5, 48); ctx.fillRect(41, -287, 23, 4.5);
  ctx.restore();
  for (const [x, h, t] of [[60, 80, -0.1], [600, 92, 0.09]]) cross(ctx, x, 262 - Math.abs(x - CENTRE_X) * 0.05, h, t);
  ctx.save(); ctx.translate(-255, 170);
  for (const [x, y, w, h] of [[-52, -30, 17, 42], [-14, -30, 17, 42], [46, -112, 13, 34]]) {
    ctx.fillStyle = '#ff9a3c'; ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y); ctx.quadraticCurveTo(x + w / 2, y - 17, x + w, y); ctx.lineTo(x + w, y + h); ctx.fill();
    glow(ctx, x + w / 2, y + h / 2, 40, '255,120,30', 0.2);
    ctx.fillStyle = FAR; ctx.fillRect(x + w / 2 - 1.2, y - 14, 2.4, h + 16); ctx.fillRect(x, y + h * 0.4, w, 2.4);
  }
  ctx.restore();
  ctx.fillStyle = ctx.strokeStyle = NEAR;
  hill(ctx, 322, 60, 8, 4);
  tree(ctx, rng, -205, 330, 128, -1.5, 27, 4);
  tree(ctx, rng, 846, 330, 132, -1.66, 28, 4);
  tree(ctx, rng, 1120, 330, 110, -1.5, 22, 3);
  tree(ctx, rng, -490, 330, 116, -1.7, 24, 3);
  for (let i = 0; i < 11; i++) {
    const x = AREA.left + 60 + i * 192 + rng() * 40, tilt = (rng() - 0.5) * 0.35;
    if (i % 3) stone(ctx, x, 325, 34 + rng() * 16, 48 + rng() * 34, tilt); else cross(ctx, x, 325, 74 + rng() * 22, tilt);
  }
}

function crematorium(ctx: Draw, rng: Rng): void {
  ctx.fillStyle = ctx.strokeStyle = FAR;
  bothSides(ctx, side => {
    // Ribbed vaults step back toward the furnace.
    for (let i = 0; i < 4; i++) {
      const x = -640 + i * 178, w = 44 - i * 4;
      ctx.fillRect(x, AREA.top, w, 1200); ctx.fillRect(x - 9, -40 + i * 16, w + 18, 17); ctx.fillRect(x - 12, 300, w + 24, 60);
      ctx.beginPath(); ctx.lineWidth = 22 - i * 3;
      ctx.moveTo(x + w / 2, -30); ctx.quadraticCurveTo(x + 60, -230, x + 200, -290 + i * 10); ctx.stroke();
    }
    // Furnace doors glow between the columns.
    for (const x of [-560, -380, -204]) {
      ctx.fillStyle = '#7a2c14'; ctx.beginPath(); ctx.arc(x + 62, 250, 32, Math.PI, 0); ctx.lineTo(x + 94, 300); ctx.lineTo(x + 30, 300); ctx.fill();
      glow(ctx, x + 62, 262, 80, '255,96,20', 0.18);
      ctx.fillStyle = FAR; for (let b = 0; b < 5; b++) ctx.fillRect(x + 36 + b * 12, 214, 4, 90);
    }
    ctx.lineWidth = 17; ctx.beginPath(); ctx.moveTo(-760, -160 - side * 40); ctx.lineTo(-330, -160 - side * 40); ctx.lineTo(-330, -330); ctx.stroke();
  });
  ctx.fillStyle = ctx.strokeStyle = NEAR;
  for (const [x, y, end] of [[-120, -118, 'cage'], [752, -90, 'hook'], [-300, -110, 'hook'], [930, -120, 'cage']] as const) {
    chain(ctx, x, AREA.top, y, end);
  }
  bothSides(ctx, () => {
    ctx.fillRect(-760, 300, 620, 220);
    for (let i = 0; i < 8; i++) { const h = 40 + rng() * 40; ctx.fillRect(-740 + i * 76, 320 - h, 52, h); ctx.fillRect(-746 + i * 76, 320 - h, 64, 9); }
    // A pressure wheel and its pipe.
    ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(-330, 320); ctx.lineTo(-330, 170); ctx.lineTo(-240, 170); ctx.lineTo(-240, 320); ctx.stroke();
    ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(-285, 168, 27, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(-285, 168); ctx.lineTo(-285 + Math.cos(i * 1.047) * 27, 168 + Math.sin(i * 1.047) * 27); ctx.stroke(); }
  });
}

function circus(ctx: Draw, rng: Rng): void {
  ctx.fillStyle = ctx.strokeStyle = FAR;
  // A wheel nobody has ridden for years.
  const wheel = { x: -236, y: 92, r: 178 };
  ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(wheel.x, wheel.y, wheel.r, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(wheel.x, wheel.y, wheel.r * 0.8, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, cx = wheel.x + Math.cos(a) * wheel.r, cy = wheel.y + Math.sin(a) * wheel.r;
    ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(wheel.x, wheel.y); ctx.lineTo(cx, cy); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + 14, 15, 0, Math.PI); ctx.fill(); ctx.fillRect(cx - 15, cy + 2, 30, 4);
  }
  ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(wheel.x - 92, 340); ctx.lineTo(wheel.x, wheel.y); ctx.lineTo(wheel.x + 92, 340); ctx.stroke();
  for (const [x, w, h] of [[770, 330, 290], [1090, 300, 230], [-600, 320, 250]]) {
    const top = 330 - h;
    ctx.beginPath(); ctx.moveTo(x - w / 2, 340); ctx.lineTo(x - w / 2 + 14, 330 - h * 0.42);
    ctx.quadraticCurveTo(x - 24, 330 - h * 0.62, x, top); ctx.quadraticCurveTo(x + 24, 330 - h * 0.62, x + w / 2 - 14, 330 - h * 0.42);
    ctx.lineTo(x + w / 2, 340); ctx.fill();
    ctx.fillRect(x - 2.5, top - 48, 5, 52); poly(ctx, [x, top - 48, x + 42, top - 36, x, top - 22]);
    for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.arc(x - w / 2 + 22 + i * (w - 44) / 8, 330 - h * 0.41, w / 17, 0, Math.PI); ctx.fill(); }
  }
  ctx.fillStyle = ctx.strokeStyle = NEAR;
  // The big top's king poles and slack ropes of dead bulbs, a few still lit.
  for (const x of [-196, 818]) { ctx.fillRect(x - 10, AREA.top, 20, 1100); ctx.fillRect(x - 17, -30, 34, 13); ctx.fillRect(x - 17, 250, 34, 13); }
  for (const [x1, y1, x2, y2, sag] of [[-196, -170, 312, -300, 150], [312, -300, 818, -170, 150], [-760, -210, -196, -170, 110], [818, -170, 1390, -220, 110]]) {
    ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 + sag, x2, y2); ctx.stroke();
    for (let i = 1; i < 13; i++) {
      const t = i / 13, u = 1 - t, x = u * u * x1 + 2 * u * t * (x1 + x2) / 2 + t * t * x2, y = u * u * y1 + 2 * u * t * ((y1 + y2) / 2 + sag) + t * t * y2;
      if (rng() < 0.6) { ctx.beginPath(); ctx.arc(x, y + 8, 5, 0, Math.PI * 2); ctx.fill(); continue; }
      glow(ctx, x, y + 9, 24, '255,170,70', 0.25);
      ctx.fillStyle = '#b98a55'; ctx.beginPath(); ctx.arc(x, y + 9, 5, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = NEAR;
    }
  }
  ctx.fillRect(AREA.left, 322, AREA.right - AREA.left, 200);
  for (let x = AREA.left; x < AREA.right; x += 62) { ctx.beginPath(); ctx.arc(x + 31, 322, 28, Math.PI, 0); ctx.fill(); }
}

function tomb(ctx: Draw, rng: Rng): void {
  ctx.fillStyle = ctx.strokeStyle = FAR;
  bothSides(ctx, () => {
    for (let i = 0; i < 4; i++) {
      const x = -690 + i * 172, w = 54;
      ctx.fillRect(x, AREA.top, w, 1200);
      for (const inset of [-8, 62]) ctx.fillRect(x + inset, AREA.top, 5, 1200);
      ctx.fillRect(x - 14, -72, w + 28, 14); ctx.fillRect(x - 8, -58, w + 16, 12); ctx.fillRect(x - 14, 280, w + 28, 80);
      // Pointed arch to the next column, with a skull at its key.
      ctx.beginPath(); ctx.lineWidth = 20; ctx.moveTo(x + w, -66); ctx.quadraticCurveTo(x + w + 12, -178, x + 113, -226); ctx.quadraticCurveTo(x + 160, -178, x + 172, -66); ctx.stroke();
    }
    // A hooded guardian leans on its sword.
    const x = -92, y = 330;
    ctx.beginPath(); ctx.moveTo(x - 72, y); ctx.quadraticCurveTo(x - 62, y - 190, x - 34, y - 252); ctx.quadraticCurveTo(x - 32, y - 318, x, y - 336);
    ctx.quadraticCurveTo(x + 32, y - 318, x + 34, y - 252); ctx.quadraticCurveTo(x + 62, y - 190, x + 72, y); ctx.fill();
  });
  bothSides(ctx, () => {
    const x = -92, y = 330;
    ctx.fillStyle = NEAR; ctx.beginPath(); ctx.ellipse(x, y - 288, 18, 27, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(x - 4, y - 218, 8, 218); ctx.fillRect(x - 25, y - 190, 50, 8); ctx.beginPath(); ctx.arc(x, y - 222, 8, 0, Math.PI * 2); ctx.fill();
    for (const s of [-7, 7]) { glow(ctx, x + s, y - 291, 12, '190,90,255', 0.35); ctx.fillStyle = '#a184b4'; ctx.beginPath(); ctx.arc(x + s, y - 291, 2.4, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.fillStyle = ctx.strokeStyle = NEAR;
  for (const [x, y] of [[-150, -20], [776, -20]]) {
    chain(ctx, x, AREA.top, y, 'none');
    ctx.fillStyle = NEAR; poly(ctx, [x - 20, y + 14, x, y - 4, x + 20, y + 14, x + 13, y + 40, x - 13, y + 40]);
    glow(ctx, x, y + 22, 50, '255,140,50', 0.25); ctx.fillStyle = '#b98a55'; ctx.fillRect(x - 10, y + 17, 20, 7); ctx.fillStyle = NEAR;
  }
  ctx.fillRect(AREA.left, 318, AREA.right - AREA.left, 210);
  for (let i = 0; i < 15; i++) {
    const x = AREA.left + 40 + i * 142 + rng() * 34;
    if (i % 4 === 0) { poly(ctx, [x - 26, 330, x - 34, 258, x - 16, 226, x + 16, 226, x + 34, 258, x + 26, 330]); continue; }
    for (let c = 0; c < 3; c++) {
      const cx = x + c * 13 - 13, h = 16 + rng() * 34;
      ctx.fillStyle = '#3a2540'; ctx.fillRect(cx - 4, 322 - h, 8, h);
      glow(ctx, cx, 316 - h, 18, '255,150,60', 0.25);
      ctx.fillStyle = '#b98a55'; ctx.beginPath(); ctx.ellipse(cx, 315 - h, 2.4, 5.6, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = NEAR;
    }
  }
}

const PAINT: Record<GameMapId, (ctx: Draw, rng: Rng) => void> = { graveyard, crematorium, 'dead-circus': circus, tomb };

// ---------------------------------------------------------------------------
// The crowd
// ---------------------------------------------------------------------------

const GHOULS = 7, GHOUL = { w: 92, h: 150 } as const;
const EYES: Record<PlayerId, string> = { 1: '#9c5226', 2: '#3a8f74' };

/** Seven shapes of the dead, each with arms down and arms up, in either side's eyes. */
function paintGhoul(ctx: Draw, kind: number, up: boolean, side: PlayerId): void {
  ctx.fillStyle = ctx.strokeStyle = '#110919';
  ctx.lineCap = ctx.lineJoin = 'round';
  const x = 46, head = 62;
  ctx.beginPath(); ctx.moveTo(x - 27, 150); ctx.quadraticCurveTo(x - 30, 96, x - 13, 88); ctx.lineTo(x + 13, 88); ctx.quadraticCurveTo(x + 30, 96, x + 27, 150); ctx.fill();
  ctx.lineWidth = 8.5;
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x + s * 21, 101);
    if (up) {
      const lean = (kind * 7 + (s > 0 ? 3 : 0)) % 9;
      ctx.lineTo(x + s * 33, 74); ctx.lineTo(x + s * (28 + lean), 40 - lean); ctx.stroke();
      ctx.lineWidth = 3.4;
      for (let f = -1; f <= 1; f++) { ctx.beginPath(); ctx.moveTo(x + s * (28 + lean), 40 - lean); ctx.lineTo(x + s * (28 + lean) + f * 7, 27 - lean); ctx.stroke(); }
      ctx.lineWidth = 8.5;
    } else { ctx.lineTo(x + s * 29, 128); ctx.lineTo(x + s * 18, 150); ctx.stroke(); }
  }
  ctx.fillRect(x - 6, 72, 12, 22);
  ctx.beginPath(); ctx.ellipse(x, head - 3, 15.5, 17.5, 0, 0, Math.PI * 2); ctx.fill();
  if (kind !== 3) { ctx.beginPath(); ctx.roundRect(x - 9.5, head + 6, 19, 14, 5); ctx.fill(); }
  switch (kind) {
    case 1: ctx.fillRect(x - 14, 14, 28, 34); ctx.fillRect(x - 23, 44, 46, 5.5); break;
    case 2: for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + s * 7, 47); ctx.quadraticCurveTo(x + s * 25, 40, x + s * 23, 20); ctx.quadraticCurveTo(x + s * 14, 34, x + s * 1, 43); ctx.fill(); } break;
    case 3: ctx.beginPath(); ctx.moveTo(x - 24, 96); ctx.quadraticCurveTo(x - 25, 40, x, 32); ctx.quadraticCurveTo(x + 25, 40, x + 24, 96); ctx.fill(); break;
    case 4: for (const [dx, dy] of [[-17, -8], [17, -8], [-12, -16], [12, -16]]) { ctx.beginPath(); ctx.arc(x + dx, head + dy, 8.5, 0, Math.PI * 2); ctx.fill(); } break;
    case 5: ctx.lineWidth = 3; for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.moveTo(x + i * 4, 48); ctx.lineTo(x + i * 6.5, 30 + Math.abs(i) * 3); ctx.stroke(); } break;
    case 6: ctx.beginPath(); ctx.moveTo(x - 15, 50); ctx.lineTo(x + 5, 12); ctx.lineTo(x + 15, 50); ctx.fill(); ctx.beginPath(); ctx.arc(x + 5, 12, 4.5, 0, Math.PI * 2); ctx.fill(); break;
  }
  for (const s of [-1, 1]) {
    glow(ctx, x + s * 6, head - 3, 8, side === 1 ? '255,110,30' : '60,255,180', 0.2);
    ctx.fillStyle = EYES[side]; ctx.beginPath(); ctx.ellipse(x + s * 6, head - 3, 2.7, 2.1, 0, 0, Math.PI * 2); ctx.fill();
  }
}

/** Parallax: what is further away moves less than the court does. */
export function layerView(view: View, rest: View, follow: number): View {
  const mix = (from: number, to: number) => from + (to - from) * follow;
  return { x: mix(rest.x, view.x), y: mix(rest.y, view.y), w: mix(rest.w, view.w), h: mix(rest.h, view.h) };
}

/** What stands behind the court: scenery cut out against the light, and the crowd. */
export class Backdrop {
  private readonly plates = new Map<GameMapId, HTMLCanvasElement>();
  private ghouls: HTMLCanvasElement | null = null;
  private readonly seats: { x: number; y: number; scale: number; kind: number; phase: number; side: PlayerId }[] = [];
  /** How worked up each side's fans are, 0..1. */
  readonly cheer: Record<PlayerId, number> = { 1: 0, 2: 0 };

  constructor() {
    const rng = seededRandom(0x51ab);
    // One low row: heads just above the edge of the court, out of the ball's way.
    for (let x = AREA.left + 40; x < AREA.right; x += 50) {
      const at = x + (rng() - 0.5) * 18;
      this.seats.push({ x: at, y: 330 + rng() * 8, scale: 0.62 * (0.92 + rng() * 0.18), kind: Math.floor(rng() * GHOULS), phase: rng() * Math.PI * 2, side: at < CENTRE_X ? 1 : 2 });
    }
  }

  private plate(map: GameMapId): HTMLCanvasElement {
    let canvas = this.plates.get(map);
    if (canvas) return canvas;
    canvas = document.createElement('canvas');
    canvas.width = (AREA.right - AREA.left) * PLATE_SCALE; canvas.height = (AREA.bottom - AREA.top) * PLATE_SCALE;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(PLATE_SCALE, 0, 0, PLATE_SCALE, -AREA.left * PLATE_SCALE, -AREA.top * PLATE_SCALE);
    PAINT[map](ctx, seededRandom(0x7e0 + map.length));
    this.plates.set(map, canvas);
    return canvas;
  }

  private sheet(): HTMLCanvasElement {
    if (this.ghouls) return this.ghouls;
    const canvas = document.createElement('canvas');
    canvas.width = GHOUL.w * GHOULS; canvas.height = GHOUL.h * 4;
    const ctx = canvas.getContext('2d')!;
    const cell = document.createElement('canvas');
    cell.width = GHOUL.w; cell.height = GHOUL.h;
    const one = cell.getContext('2d')!;
    for (let row = 0; row < 4; row++) for (let kind = 0; kind < GHOULS; kind++) {
      const paint = (rim: boolean) => {
        one.globalCompositeOperation = 'source-over'; one.clearRect(0, 0, GHOUL.w, GHOUL.h);
        paintGhoul(one, kind, row % 2 === 1, row < 2 ? 1 : 2);
        if (!rim) return;
        one.globalCompositeOperation = 'source-in'; one.fillStyle = '#3f2b4d'; one.fillRect(0, 0, GHOUL.w, GHOUL.h);
      };
      // A lit edge along the top parts each head from the ones behind it.
      paint(true); ctx.drawImage(cell, kind * GHOUL.w, row * GHOUL.h - 1.6);
      paint(false); ctx.drawImage(cell, kind * GHOUL.w, row * GHOUL.h);
    }
    return (this.ghouls = canvas);
  }

  excite(side: PlayerId, amount: number): void { this.cheer[side] = Math.min(1, this.cheer[side] + amount); }

  update(dt: number): void {
    for (const id of [1, 2] as const) this.cheer[id] *= Math.exp(-dt * 0.8);
  }

  draw(ctx: Draw, map: GameMapId, seconds: number, still: boolean): void {
    ctx.drawImage(this.plate(map), AREA.left, AREA.top, AREA.right - AREA.left, AREA.bottom - AREA.top);
    const sheet = this.sheet();
    for (const seat of this.seats) {
      const cheer = this.cheer[seat.side];
      // Fans of the same side bounce nearly together, like a real terrace.
      const beat = still ? 0 : Math.abs(Math.sin(seconds * (2.1 + cheer * 3.2) + seat.phase * (0.9 - cheer * 0.6)));
      const up = cheer > 0.34 + 0.09 * (seat.kind % 4);
      const hop = beat * (1 + 22 * cheer * cheer) * seat.scale;
      const lean = still ? 0 : Math.sin(seconds * 1.3 + seat.phase) * 0.02;
      const w = GHOUL.w * seat.scale, h = GHOUL.h * seat.scale;
      ctx.save();
      ctx.translate(seat.x, seat.y + 58 * seat.scale - hop); ctx.rotate(lean);
      ctx.drawImage(sheet, seat.kind * GHOUL.w, (seat.side === 1 ? 0 : 2) * GHOUL.h + (up ? GHOUL.h : 0), GHOUL.w, GHOUL.h, -w / 2, -h, w, h);
      ctx.restore();
    }
    ctx.fillStyle = '#0d0714'; ctx.fillRect(AREA.left, GROUND + 4, AREA.right - AREA.left, AREA.bottom - GROUND);
  }
}
