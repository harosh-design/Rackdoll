import { World, type Body } from 'planck';
import type { Character } from '../characters';
import { PARTS, type PartName } from '../sim/constants';
import { Player, type PlayerId } from '../sim/player';
import { drawUniform, facesAway } from './beachArt';
import type { Artwork } from './characterArt';
import { closeJoints } from './dollPose';
import type { Pose } from './interp';

let rig: Player | undefined;

/** The fitting room uses a separate rig, even if the match is paused mid-injury. */
export function drawCourtPreview(canvas: HTMLCanvasElement, look: Character, id: PlayerId, sheet: Artwork, t: number) {
  if (!rig) {
    const world = new World();
    rig = new Player(world, world.createBody(), 0, 0, 1);
  }
  const athlete = rig;
  const sway = Math.sin(t * 2.4), reach = Math.cos(t * 2.4);
  const angles: Record<PartName, number> = {
    Head: -0.07 + 0.06 * reach, Tors: 0.025 * sway, Ass: -0.02 * sway,
    ArmLeft: -1.08 + 0.08 * sway, HandLeft: -1.24 + 0.1 * reach, FingerLeft: -1.22 + 0.1 * reach,
    ArmRight: 0.94 + 0.1 * sway, HandRight: 1.22 + 0.13 * reach, FingerRight: 1.15 + 0.13 * reach,
    LegLeft: 0.17, FootLeft: 0.08, LegRight: -0.19, FootRight: -0.08,
  };
  const raw = new Map<Body, Pose>();
  for (const part of PARTS) raw.set(athlete.part(part.name), { x: part.dx, y: part.dy, a: angles[part.name] });
  const closed = new Map<Body, Pose>();
  closeJoints(athlete, { pose: body => raw.get(body)! }, 1, closed);
  const ctx = canvas.getContext('2d')!;
  const scale = canvas.height / 136;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, 20 * scale);
  drawUniform(ctx, look, id, sheet, name => closed.get(athlete.part(name))!, () => 1);
  ctx.restore();
}

export function paintPreview(canvas: HTMLCanvasElement, image: Artwork, look: Character, id: PlayerId, face = false) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  if (facesAway(look, id)) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  if (face) ctx.drawImage(image, 10, 12, 268, 268, 0, 0, canvas.width, canvas.height);
  else ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.restore();
}
