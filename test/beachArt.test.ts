import { beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultCharacter } from '../src/characters';
import { athleteName, drawAthletes, equipCharacters, loadBeachArt } from '../src/render/beachArt';
import { Interpolator } from '../src/render/interp';
import type { Player } from '../src/sim/player';
import { world } from './helpers';

// Record the actual draw commands in a body's local frame before its world rotation.
function sprites(player: Player) {
  let sx = 1, sy = 1;
  const calls: { file: string; cell: number; side: number; point(x: number, y: number): number[] }[] = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {},
    scale(x: number, y: number) { sx = x; sy = y; },
    drawImage(image: HTMLImageElement, u: number, v: number, w: number, h: number,
      x: number, y: number, width: number, height: number) {
      const dx = sx, dy = sy;
      calls.push({
        file: image.src, cell: u / w + 4 * v / h, side: Math.sign(dx),
        point: (a, b) => [(x + a * width / w) * dx, (y + b * height / h) * dy],
      });
    },
  };
  drawAthletes(ctx as unknown as CanvasRenderingContext2D, [player], new Interpolator(), 1);
  return calls;
}

describe('beach athlete sprites', () => {
  beforeAll(async () => {
    vi.stubGlobal('Image', class {
      naturalWidth = 1280;
      async decode() {}
    });
    try { await loadBeachArt(); } finally { vi.unstubAllGlobals(); }
  });

  it('can swap athletes and face the net without mirroring the arm and leg rig', () => {
    const { p1, p2 } = world();
    const original = sprites(p1);
    try {
      equipCharacters({ 1: { ...defaultCharacter(2), name: 'Sky' }, 2: defaultCharacter(1) });
      expect(athleteName(1)).toBe('Sky');
      for (const player of [p1, p2]) {
        const parts = sprites(player);
        expect(parts.every(p => p.file.endsWith(player.id === 1 ? '/kai.webp' : '/sol.webp'))).toBe(true);
        expect(parts.map(p => p.side)).toEqual(original.map(p => p.cell === 0 ? -1 : p.side));
      }
    } finally {
      equipCharacters({ 1: defaultCharacter(1), 2: defaultCharacter(2) });
    }
  });

  it.each([2 / 3, 1, 1.5])('aligns the artwork with both sides of the rig at scale %s', scale => {
    const { p1, p2 } = world();
    for (const player of [p1, p2]) {
      player.setSizeScale(scale);
      const parts = sprites(player);
      expect(parts).toHaveLength(13);
      expect(parts.every(p => p.file.endsWith(player.id === 1 ? '/sol.webp' : '/kai.webp'))).toBe(true);
      // The wristbands overlay the palms and the trunks overlay both thigh roots.
      expect(parts.map(p => p.cell)).toEqual([7, 7, 6, 6, 1, 2, 5, 5, 4, 4, 3, 3, 0]);
      for (const side of [-1, 1]) {
        const part = (cell: number) => parts.find(p => p.cell === cell && p.side === side)!;
        // Coordinates in a 320 px tile, with the waist tracked at subpixel precision.
        expect(part(4).point(288, 160)).toEqual([side * 12 * scale, 0]);
        expect(part(5).point(71, 160)[0]).toBeCloseTo(-side * scale, 1);
        expect(part(6).point(152, 80)).toEqual([-side * scale, -13 * scale]);
        expect(part(6).point(152, 272)).toEqual([-side * scale, 11 * scale]);
        expect(part(7).point(152, 40)).toEqual([-side * scale, -10 * scale]);
      }
      expect(parts[4].point(160, 278.26)[1]).toBeCloseTo(13 * scale, 3);
      expect(parts[5].point(160, 110)).toEqual([0, -5 * scale]);
    }
  });

  it('keeps the wristband and palm together when the attached arm grows', () => {
    const { p1 } = world();
    expect(p1.sever('HandLeft')).toBe(true);
    p1.setSizeScale(1.5);
    const parts = sprites(p1);
    expect(parts[6].point(71, 160)[0]).toBeCloseTo(1, 1);
    expect(parts[8].point(288, 160)).toEqual([-12, 0]);
    expect(parts[9].point(288, 160)).toEqual([18, 0]);
  });
});
