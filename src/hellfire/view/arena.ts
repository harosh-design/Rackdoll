import { SHARP_SPIKE } from '../../sim/centerObstacle';
import { COURT, FLOOR_TOP_PX, LEFT_WALL_INNER_PX, NET_X_PX, PRIZE_BUTTONS, RIGHT_WALL_INNER_PX } from '../../sim/constants';
import { seededRandom } from '../../sim/executerVariants';
import type { GameMapId } from '../../sim/maps';
import type { PlayerId } from '../../sim/player';
import type { Tomb } from '../../sim/tomb';
import { SOLES_PX } from '../../render/renderer';
import { drawTombFloor } from '../../render/tombArt';
import { burn, fuelOf, ink } from './field';
import { INTENSITY } from './intensity';

type Draw = CanvasRenderingContext2D;

/** Flame bowls on the walls: one side burns orange, the other green. */
export const BRAZIERS: Record<PlayerId, { x: number; y: number }> = {
  1: { x: LEFT_WALL_INNER_PX + 26, y: 66 }, 2: { x: RIGHT_WALL_INNER_PX - 26, y: 66 },
};

interface MapLook { ambient: [number, number, number]; fog: [number, number, number]; key: [number, number, number]; keyHot: [number, number, number]; top: [number, number, number]; low: [number, number, number]; style: number; disc: { x: number; y: number; r: number }; stone: string; lip: string }

/** Each arena's own light, before the heat takes over. */
export const LOOKS: Record<GameMapId, MapLook> = {
  graveyard: {
    style: 0, disc: { x: NET_X_PX, y: 18, r: 226 }, ambient: [0.74, 0.7, 0.9], fog: [0.2, 0.15, 0.33],
    key: [0.95, 0.86, 0.78], keyHot: [1.25, 0.3, 0.12], top: [0.03, 0.022, 0.085], low: [0.19, 0.1, 0.27], stone: '#3b2f49', lip: '#93809c',
  },
  crematorium: {
    style: 1, disc: { x: NET_X_PX, y: 34, r: 214 }, ambient: [0.84, 0.68, 0.7], fog: [0.27, 0.11, 0.1],
    key: [1.05, 0.46, 0.16], keyHot: [1.45, 0.42, 0.1], top: [0.04, 0.02, 0.03], low: [0.22, 0.07, 0.06], stone: '#432d31', lip: '#a8745f',
  },
  'dead-circus': {
    style: 2, disc: { x: NET_X_PX, y: 26, r: 202 }, ambient: [0.84, 0.72, 0.76], fog: [0.26, 0.13, 0.19],
    key: [1.1, 0.62, 0.24], keyHot: [1.4, 0.34, 0.12], top: [0.05, 0.015, 0.04], low: [0.22, 0.08, 0.14], stone: '#452e36', lip: '#a97a68',
  },
  tomb: {
    style: 3, disc: { x: NET_X_PX, y: 6, r: 208 }, ambient: [0.74, 0.68, 0.86], fog: [0.16, 0.12, 0.27],
    key: [0.78, 0.46, 0.95], keyHot: [1.3, 0.3, 0.16], top: [0.03, 0.02, 0.055], low: [0.14, 0.08, 0.2], stone: '#382d42', lip: '#8a7690',
  },
};

const LEFT = LEFT_WALL_INNER_PX, RIGHT = RIGHT_WALL_INNER_PX;
const SURFACE = FLOOR_TOP_PX - 4, LIP = SOLES_PX + 15, DEPTH = 420;

interface Crack { points: number[]; width: number }
/** Forked cracks run through the paving; heat wells up in them. */
const CRACKS: Crack[] = (() => {
  const rng = seededRandom(0xc4ac), cracks: Crack[] = [];
  const run = (x: number, y: number, dir: number, length: number, width: number) => {
    const points = [x, y];
    for (let i = 0; i < length; i++) {
      x += dir * (13 + rng() * 21); y += (rng() - 0.46) * 11;
      y = Math.max(SURFACE + 3, Math.min(LIP + 30, y));
      points.push(x, y);
      if (length > 3 && rng() < 0.3) run(x, y, rng() < 0.5 ? dir : -dir, Math.floor(length / 2), width * 0.6);
    }
    cracks.push({ points, width });
  };
  for (let x = LEFT + 40; x < RIGHT; x += 210) run(x + rng() * 40, SURFACE + 8 + rng() * 14, rng() < 0.5 ? 1 : -1, 5, 2.6);
  return cracks;
})();

/** Smoothly wavering firelight, 0.75..1.05, different for each flame. */
export const flicker = (seconds: number, seed: number): number =>
  0.9 + 0.09 * Math.sin(seconds * 11.3 + seed * 5) + 0.06 * Math.sin(seconds * 23.7 + seed * 9);

const floors = new Map<GameMapId, HTMLCanvasElement>();
const FLOOR_SCALE = 1.6;

/** Paving seen edge-on: a lit top face, a worn lip, and rough blocks below. */
function floorPlate(map: GameMapId): HTMLCanvasElement {
  let canvas = floors.get(map);
  if (canvas) return canvas;
  const { stone, lip } = LOOKS[map], width = RIGHT - LEFT, height = 120, rng = seededRandom(0xf100 + map.length);
  canvas = document.createElement('canvas');
  canvas.width = width * FLOOR_SCALE; canvas.height = height * FLOOR_SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(FLOOR_SCALE, FLOOR_SCALE); ctx.translate(-LEFT, -SURFACE);
  const face = ctx.createLinearGradient(0, SURFACE, 0, LIP);
  face.addColorStop(0, '#1d1428'); face.addColorStop(0.25, stone); face.addColorStop(1, lip);
  ctx.fillStyle = face; ctx.fillRect(LEFT, SURFACE, width, LIP - SURFACE);
  // Joints converge on the light, as on a real floor.
  ctx.strokeStyle = '#150d1e'; ctx.lineWidth = 1.5;
  for (let i = -11; i <= 11; i++) {
    const near = NET_X_PX + i * 54, far = NET_X_PX + i * 48.5;
    ctx.beginPath(); ctx.moveTo(far, SURFACE); ctx.lineTo(near, LIP); ctx.stroke();
  }
  ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.moveTo(LEFT, SURFACE + 9.5); ctx.lineTo(RIGHT, SURFACE + 9.5); ctx.stroke(); ctx.globalAlpha = 1;
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rng() < 0.5 ? 'rgba(16,9,24,0.5)' : 'rgba(255,232,214,0.13)';
    ctx.fillRect(LEFT + rng() * width, SURFACE + 2 + rng() * (LIP - SURFACE), 2 + rng() * 13, 0.7 + rng());
  }
  ctx.strokeStyle = '#0f0817'; ctx.lineJoin = 'round';
  for (const crack of CRACKS) {
    ctx.lineWidth = crack.width; ctx.beginPath(); ctx.moveTo(crack.points[0], crack.points[1]);
    for (let p = 2; p < crack.points.length; p += 2) ctx.lineTo(crack.points[p], crack.points[p + 1]);
    ctx.stroke();
  }
  ctx.fillStyle = '#f0d9c4'; ctx.globalAlpha = 0.34; ctx.fillRect(LEFT, LIP - 1.6, width, 1.6); ctx.globalAlpha = 1;
  const drop = ctx.createLinearGradient(0, LIP, 0, LIP + 86);
  drop.addColorStop(0, '#33253d'); drop.addColorStop(1, '#0a0510');
  ctx.fillStyle = drop; ctx.fillRect(LEFT, LIP, width, 100);
  ctx.strokeStyle = '#0c0713'; ctx.lineWidth = 2.4;
  for (let row = 0; row < 3; row++) {
    const y = LIP + row * 29;
    ctx.beginPath(); ctx.moveTo(LEFT, y + 29); ctx.lineTo(RIGHT, y + 29); ctx.stroke();
    for (let x = LEFT + (row % 2) * 39; x < RIGHT; x += 78) { const at = x + rng() * 10; ctx.beginPath(); ctx.moveTo(at, y); ctx.lineTo(at - 1, y + 29); ctx.stroke(); }
  }
  floors.set(map, canvas);
  return canvas;
}

function drawWall(ctx: Draw, side: PlayerId, map: GameMapId): void {
  const inward = side === 1 ? 1 : -1, face = side === 1 ? LEFT : RIGHT;
  const { stone } = LOOKS[map];
  ctx.save(); ctx.translate(face, 0); ctx.scale(-inward, 1);
  ctx.fillStyle = '#0a0610'; ctx.fillRect(0, -3000, 3000, 3700);
  const shade = ctx.createLinearGradient(0, 0, 74, 0);
  shade.addColorStop(0, stone); shade.addColorStop(0.16, '#2c2038'); shade.addColorStop(1, '#0a0610');
  ctx.fillStyle = shade; ctx.fillRect(0, -3000, 74, 3700);
  ctx.strokeStyle = '#0b0611'; ctx.lineWidth = 2.5;
  for (let y = -1000; y < LIP + 90; y += 44) {
    const odd = ((y + 1000) / 44) % 2;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(74, y); ctx.moveTo(odd ? 26 : 46, y); ctx.lineTo(odd ? 26 : 46, y + 44); ctx.stroke();
  }
  ctx.fillStyle = '#d9bfc6'; ctx.globalAlpha = 0.35; ctx.fillRect(0, -3000, 1.5, 3700); ctx.globalAlpha = 1;
  ctx.restore();
}

function drawBrazier(ctx: Draw, side: PlayerId): void {
  const { x, y } = BRAZIERS[side], inward = side === 1 ? 1 : -1;
  ctx.save(); ctx.translate(x, y); ctx.scale(inward, 1);
  ctx.strokeStyle = '#120b19'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-26, 32); ctx.quadraticCurveTo(-4, 34, 0, 16); ctx.stroke();
  ctx.strokeStyle = '#6b5561'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.fillStyle = '#3a2a3d'; ctx.strokeStyle = '#120b19'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-17, 0); ctx.lineTo(17, 0); ctx.quadraticCurveTo(13, 18, 0, 19); ctx.quadraticCurveTo(-13, 18, -17, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#8a6f74'; ctx.fillRect(-19, -3, 38, 4.5); ctx.strokeRect(-19, -3, 38, 4.5);
  ctx.restore();
}

/** Floor, walls and braziers. */
export function drawArena(ctx: Draw, map: GameMapId, tomb: Tomb | null | undefined, frame: number, still: boolean): void {
  drawWall(ctx, 1, map); drawWall(ctx, 2, map);
  ctx.drawImage(floorPlate(map), LEFT, SURFACE, RIGHT - LEFT, 120);
  ctx.fillStyle = '#0a0510'; ctx.fillRect(LEFT - 2, SURFACE + 119, RIGHT - LEFT + 4, DEPTH);
  if (tomb) {
    drawTombFloor(ctx, tomb, null, frame, still);
    // A broken slab leaves a hole.
    for (const slab of tomb.slabs) if (slab.state === 'broken') {
      ctx.fillStyle = '#07030b'; ctx.fillRect(slab.left + 1, FLOOR_TOP_PX, slab.right - slab.left - 2, 22);
    }
  }
  for (const button of PRIZE_BUTTONS) {
    const inward = button.side === 1 ? 1 : -1, wall = button.x - inward * (button.hw + 1);
    ctx.fillStyle = '#0d0815'; ctx.fillRect(inward === 1 ? wall - 14 : wall, button.y - button.hh - 5, 14, button.hh * 2 + 10);
  }
  drawBrazier(ctx, 1); drawBrazier(ctx, 2);
}

/** Lava in the cracks, coals in the braziers, and the white-hot rim of the spike. */
export function burnArena(ctx: Draw, seconds: number, heat: number, tomb: Tomb | null | undefined, surge: Record<PlayerId, number>, spiky: boolean): void {
  for (const id of [1, 2] as const) {
    const { x, y } = BRAZIERS[id], fuel = fuelOf(id), strength = flicker(seconds, id) * (0.8 + 0.5 * surge[id]);
    for (let i = 0; i < 5; i++) {
      const rise = (seconds * 1.5 + i * 0.2) % 1, sway = Math.sin(seconds * 5 + i * 2.1 + id) * 5 * rise;
      burn(ctx, fuel, x + sway, y - 6 - rise * (32 + 40 * surge[id]), (19 - rise * 11) * (0.85 + 0.6 * surge[id]), strength * (1 - rise * 0.8) * 0.75);
    }
    burn(ctx, fuel, x, y - 5, 17, 0.7);
  }
  const lava = Math.max(0, 1.15 * heat - 0.06) * INTENSITY.lava;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (!tomb) for (const [i, crack] of CRACKS.entries()) {
    if (lava <= 0) break;
    const pulse = lava * (0.72 + 0.28 * Math.sin(seconds * 2.2 + i * 1.7));
    for (const [width, share] of [[3.6, 0.35], [1.4, 0.75]]) {
      ctx.strokeStyle = ink('hell', pulse * share); ctx.lineWidth = crack.width * width * (0.55 + 0.45 * heat);
      ctx.beginPath(); ctx.moveTo(crack.points[0], crack.points[1]);
      for (let p = 2; p < crack.points.length; p += 2) ctx.lineTo(crack.points[p], crack.points[p + 1]);
      ctx.stroke();
    }
  } else for (const slab of tomb.slabs) {
    if (slab.state === 'intact') continue;
    // A slab that will not hold again is lit from below.
    const open = slab.state === 'broken' ? 1 : 0.42 + 0.14 * Math.sin(seconds * 5 + slab.index), width = slab.right - slab.left;
    for (let i = 0; i < 5; i++) burn(ctx, 'hell', slab.left + width * (i + 0.5) / 5, FLOOR_TOP_PX + 13, 19, open * 0.7);
  }
  if (spiky) {
    const base = 0.16 + 0.55 * heat;
    ctx.strokeStyle = ink('hell', base * 0.7); ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(NET_X_PX, FLOOR_TOP_PX); ctx.lineTo(NET_X_PX, FLOOR_TOP_PX - 90 * heat); ctx.stroke();
    burn(ctx, 'light', NET_X_PX, SHARP_SPIKE.topPx + 3, 9 + 3 * Math.sin(seconds * 3), 0.42);
  }
  burn(ctx, 'hell', NET_X_PX, COURT.net.y + COURT.net.hh + 6, 15, lava * 0.6);
}
