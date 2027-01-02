import type { PartName } from '../sim/constants';
import type { Player, PlayerId } from '../sim/player';
import { outlinePath } from './dollArt';
import type { PoseSource } from './dollPose';
import { drawLigaments } from './ligamentArt';
import { defaultCharacter, players, type Character, type Roster } from '../characters';
import { dress, original, type Artwork } from './characterArt';
import type { Pose } from './interp';

export { loadBeachArt } from './characterArt';

let roster: Roster = { 1: defaultCharacter(1), 2: defaultCharacter(2) };
const atlases = new Map<PlayerId, Artwork>();

export function equipCharacters(next: Roster): ReadonlyMap<PlayerId, Artwork> {
  roster = next;
  for (const id of players) {
    const sheet = dress(next[id], 'atlas');
    if (sheet) atlases.set(id, sheet);
    else atlases.delete(id);
  }
  return atlases;
}

export const athleteName = (id: PlayerId) => roster[id].name;
export const facesAway = (look: Character, id: PlayerId) => (look.model === 'sol') !== (id === 1);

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

export function drawUniform(ctx: CanvasRenderingContext2D, look: Character, id: PlayerId,
  atlas: Artwork | undefined, poseOf: (name: PartName) => Pose, scaleOf: (name: PartName) => number): void {
  for (const name of drawOrder) {
    const pose = poseOf(name), scale = scaleOf(name);
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.a);
    if (atlas) {
      const [cell, x, y, size] = tiles[name];
      const span = ('naturalWidth' in atlas ? atlas.naturalWidth : atlas.width) / 4;
      const flip = name.endsWith('Left') || (name === 'Head' && facesAway(look, id));
      ctx.scale(flip ? -scale : scale, scale);
      ctx.drawImage(atlas, cell % 4 * span, Math.floor(cell / 4) * span, span, span, x, y, size, size);
    } else {
      ctx.scale(scale, scale);
      ctx.fillStyle = look.kit;
      const path = outlinePath(name);
      ctx.fill(path); ctx.strokeStyle = '#111019'; ctx.lineWidth = 1.4; ctx.stroke(path);
    }
    ctx.restore();
  }
}

/** The same sprites and transforms also cut the players out of Hellfire's light field. */
export function drawAthletes(ctx: CanvasRenderingContext2D, players: readonly Player[], poses: PoseSource, alpha: number): void {
  ctx.save();
  ctx.imageSmoothingQuality = 'medium';
  for (const player of players) {
    const look = roster[player.id];
    const atlas = atlases.get(player.id) ?? original(look.model, 'atlas');
    drawLigaments(ctx, player, poses, alpha);
    drawUniform(ctx, look, player.id, atlas, name => poses.pose(player.part(name), alpha), name => player.partScale(name));
  }
  ctx.restore();
}
