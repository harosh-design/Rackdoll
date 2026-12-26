import type { PartName } from '../sim/constants';
import type { Player, PlayerId } from '../sim/player';
import { outlinePath } from './dollArt';
import type { PoseSource } from './dollPose';
import { drawLigaments } from './ligamentArt';

const atlases = new Map<PlayerId, HTMLImageElement>();
let loading: Promise<void> | undefined;

export function loadBeachArt(): Promise<void> {
  loading ??= Promise.all(([1, 2] as const).map(async id => {
    const file = id === 1 ? 'sol.webp' : 'kai.webp';
    const image = new Image();
    image.src = import.meta.env.BASE_URL + 'art/beach/' + file;
    try {
      await image.decode();
      atlases.set(id, image);
    } catch {
      console.warn('Could not load player art: ' + file);
    }
  })).then(() => {});
  return loading;
}

// Both 4 × 2 sheets use the same local coordinates. Limb art mirrors
// around each body's own origin.
type Tile = readonly [cell: number, x: number, y: number, size: number];
const arm: Tile = [3, -17, -17, 34];
const forearm: Tile = [4, -15, -15, 30];
const palm: Tile = [5, -5, -9, 18];
const thigh: Tile = [6, -20, -23, 40];
const shin: Tile = [7, -20, -15, 40];
// Paint from the feet up. Thighs cover the knees, the waistband covers the
// thigh roots, and the wristbands sit on top of the palms.
const tiles: Record<PartName, Tile> = {
  FootLeft: shin, FootRight: shin, LegLeft: thigh, LegRight: thigh,
  Tors: [1, -23, -27, 46], Ass: [2, -16, -16, 32],
  FingerLeft: palm, FingerRight: palm, HandLeft: forearm, HandRight: forearm,
  ArmLeft: arm, ArmRight: arm, Head: [0, -18, -18, 36],
};
const drawOrder = Object.keys(tiles) as PartName[];

/** The same sprites and transforms also cut the players out of Hellfire's light field. */
export function drawAthletes(ctx: CanvasRenderingContext2D, players: readonly Player[], poses: PoseSource, alpha: number): void {
  ctx.save();
  ctx.imageSmoothingQuality = 'medium';
  for (const player of players) {
    const atlas = atlases.get(player.id);
    drawLigaments(ctx, player, poses, alpha);
    for (const name of drawOrder) {
      const pose = poses.pose(player.part(name), alpha);
      const scale = player.partScale(name);
      ctx.save();
      ctx.translate(pose.x, pose.y);
      ctx.rotate(pose.a);
      if (atlas) {
        const [cell, x, y, size] = tiles[name];
        const span = atlas.naturalWidth / 4;
        ctx.scale(name.endsWith('Left') ? -scale : scale, scale);
        ctx.drawImage(atlas, cell % 4 * span, Math.floor(cell / 4) * span, span, span, x, y, size, size);
      } else {
        ctx.scale(scale, scale);
        const path = outlinePath(name);
        ctx.fillStyle = player.id === 1 ? '#f54435' : '#1ed6ce';
        ctx.fill(path); ctx.strokeStyle = '#111019'; ctx.lineWidth = 1.4; ctx.stroke(path);
      }
      ctx.restore();
    }
  }
  ctx.restore();
}
