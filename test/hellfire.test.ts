import { Vec2 } from 'planck';
import { describe, expect, it } from 'vitest';
import { BALL, CHARGE, FLIP, FLOOR_TOP_PX, FPS, NET_X_PX, OPTIONS, toM, toPx } from '../src/sim/constants';
import { SHARP_SPIKE } from '../src/sim/centerObstacle';
import { KEYS } from '../src/sim/control';
import type { PlayerId } from '../src/sim/player';
import { GameWorld, type GameWorldOptions } from '../src/sim/world';
import { FLIP_COOLDOWN_FRAMES, FURY, HEAT, heatLevelFor, KNOCKDOWN, SUPER, type HellfireEvent } from '../src/hellfire/rules';
import { HellfireWorld } from '../src/hellfire/world';
import { run } from './helpers';

const SEED = 20090;
const make = (opts: GameWorldOptions = {}) =>
  new HellfireWorld({ singlePlayer: false, hazards: false, bees: false, executerSeed: SEED, ...opts });

/** Let go of the serve and leave the ball at a spot, world px. */
function free(gw: HellfireWorld, x: number, y: number, vx = 0, vy = 0): void {
  for (const player of [gw.p1, gw.p2]) {
    const joint = player.holdingJoint;
    if (!joint) continue;
    gw.world.destroyJoint(joint);
    player.forgetBallJoint();
  }
  gw.ball.ballOfPlayer = 0;
  gw.ball.body.setTransform(Vec2(toM(x), toM(y)), 0);
  gw.ball.body.setLinearVelocity(Vec2(vx, vy));
}

type EventOf<T extends HellfireEvent['type']> = Extract<HellfireEvent, { type: T }>;
/** Step until an event of this type turns up, keeping everything that happened on the way. */
function until<T extends HellfireEvent['type']>(gw: HellfireWorld, type: T, cap = 400, each: () => void = () => {}): { event: EventOf<T>; frames: number } {
  for (let frames = 0; frames < cap; frames++) {
    const event = gw.drain().find((e): e is EventOf<T> => e.type === type);
    if (event) return { event, frames };
    each(); gw.step(); gw.reap();
  }
  throw new Error(`No ${type} within ${cap} frames`);
}

const drop = (gw: HellfireWorld, side: PlayerId) => {
  // Out of everyone's reach, straight down.
  (side === 1 ? gw.p1 : gw.p2).standPlayer(side === 1 ? 240 : 400, 256);
  free(gw, side === 1 ? -120 : 760, 200, 0, 12);
};

describe('rally heat', () => {
  it('raises the value of a point in stages', () => {
    expect(HEAT.map(stage => stage.value)).toEqual([1, 1, 2, 3]);
    expect([0, 1, 2, 4, 5, 8, 9, 40].map(heatLevelFor)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });

  it('pays out what the point was worth, and cools down for the next one', () => {
    const gw = make();
    gw.heat = 8; (gw as unknown as { addHeat(n: number): void }).addHeat(1);
    expect(gw.stake).toBe(3);
    drop(gw, 2);
    const { event } = until(gw, 'blast');
    expect(event).toMatchObject({ winner: 1, value: 3, level: 3, finale: false });
    expect(gw.game.score).toMatchObject({ 1: 3, 2: 0 });
    until(gw, 'round');
    expect(gw.heatLevel).toBe(0);
    expect(gw.stake).toBe(1);
    expect(gw.volleys).toBe(0);
  });
});

describe('fury and supers', () => {
  it('fills to the brim once and says so', () => {
    const gw = make();
    gw.addFury(1, 70); gw.addFury(1, 70); gw.addFury(1, 70);
    expect(gw.fury[1]).toBe(FURY.full);
    expect(gw.drain().filter(e => e.type === 'fury')).toHaveLength(1);
  });

  it.each([1, 2] as const)('player %s unleashes by holding the serve key with a full bar, and the shot lands across the net', id => {
    const gw = make();
    const player = id === 1 ? gw.p1 : gw.p2, forward = id === 1 ? 1 : -1;
    gw.p1.standPlayer(120, 256); gw.p2.standPlayer(520, 256);
    free(gw, id === 1 ? 150 : 490, 40, 0, 0);
    gw.fury[id] = FURY.full;
    gw.control.press(KEYS[id].serve);
    run(gw, CHARGE.maxFrames + 3);
    expect(gw.windingSuper(id)).toBeGreaterThanOrEqual(1);
    gw.control.release(KEYS[id].serve);
    const { event } = until(gw, 'super', FLIP.maxFrames + 4);
    expect(event).toMatchObject({ id, kind: id === 1 ? 'meteor' : 'phantom' });
    expect(gw.fury[id]).toBe(0);
    expect(gw.superKind).toBe(event.kind);
    expect(gw.shot!.ghosts).toHaveLength(id === 1 ? 0 : 2);
    expect(player.contact).toBeLessThanOrEqual(3);
    expect(gw.hitStop).toBeGreaterThan(0);

    // Get the defender out of the way and follow the ball down.
    let crossed = false;
    const defender = id === 1 ? gw.p2 : gw.p1;
    const { event: blast } = until(gw, 'blast', 200, () => {
      defender.standPlayer(NET_X_PX + forward * 30, -500);
      const x = toPx(gw.ball.position.x), y = toPx(gw.ball.position.y);
      if (!crossed && (x - NET_X_PX) * forward > 0) { crossed = true; expect(y).toBeLessThan(SHARP_SPIKE.topPx); }
    });
    expect(crossed).toBe(true);
    expect((blast.x - NET_X_PX) * forward).toBeGreaterThan(0);
    expect(blast).toMatchObject({ winner: id, superKind: event.kind });
  });

  it('keeps the bar when the flip misses the ball', () => {
    const gw = make();
    free(gw, 600, -300);
    gw.fury[1] = FURY.full;
    gw.flip(gw.p1, 1);
    expect(gw.isUnleashing(1)).toBe(true);
    run(gw, FLIP.maxFrames + 2);
    expect(gw.isUnleashing(1)).toBe(false);
    expect(gw.fury[1]).toBeGreaterThanOrEqual(FURY.full);
    expect(gw.shot).toBeNull();
  });

  it('floors whoever stops a meteor, and gives the ball back to ordinary physics', () => {
    const gw = make();
    gw.p1.standPlayer(100, 256); gw.p2.standPlayer(590, 256);
    free(gw, 150, 60);
    gw.launchSuper(gw.p1);
    const { event } = until(gw, 'block', 60, () => {
      // Aim it at the defender's arm.
      const hand = gw.p2.part('HandLeft').getWorldCenter(), to = Vec2.sub(hand, gw.ball.position);
      to.normalize();
      if (gw.hitStop === 0) gw.ball.body.setLinearVelocity(Vec2.mul(to, 26));
    });
    expect(event).toMatchObject({ id: 2, kind: 'meteor' });
    expect(gw.p2.limp).toBe(true);
    expect(gw.superKind).toBeNull();
    expect(gw.ball.maxVx).toBe(BALL.maxVx);
    expect(gw.fury[2]).toBeGreaterThanOrEqual(FURY.block);
    if (event.torn) expect(gw.p2.isAttached('HandLeft')).toBe(false);
    run(gw, SUPER.block.limpFrames + 60);
    if (gw.game.phase === 'play') expect(gw.p2.limp).toBe(false);
  });
});

describe('flips', () => {
  it('come back after five seconds, and turn a kick into a shot over the net', () => {
    expect(FLIP_COOLDOWN_FRAMES).toBe(5 * FPS);
    const gw = make();
    gw.p1.standPlayer(150, 256); gw.p2.standPlayer(700, 256);
    free(gw, 0, 0);
    gw.flip(gw.p1, 1);
    expect(gw.swingCooldownFramesLeft(1)).toBeLessThanOrEqual(FLIP_COOLDOWN_FRAMES);
    // Hold the ball where the feet will come through.
    until(gw, 'kick', FLIP.maxFrames, () => {
      gw.ball.body.setPosition(gw.p1.kickPoint);
      gw.ball.body.setLinearVelocity(Vec2(0, 0));
    });
    run(gw, 8);
    expect(gw.shot).toMatchObject({ owner: 1, kind: 'spike' });
    expect(gw.ball.velocity.x).toBeGreaterThan(5);
  });

  it('floor the opponent instead of stunning them, and they get up again', () => {
    const gw = make();
    gw.p1.standPlayer(210, 256); gw.p2.standPlayer(420, 256);
    free(gw, 760, -400);
    gw.flip(gw.p1, 1);
    until(gw, 'knockdown', FLIP.maxFrames + 2);
    expect(gw.p2.limp).toBe(true);
    expect(gw.p2.stunFrames).toBe(0);
    let frames = 0;
    while (gw.p2.limp && frames < 90) {
      // The rally itself is not what is being tested.
      gw.ball.body.setTransform(Vec2(toM(760), toM(-400)), 0); gw.ball.body.setLinearVelocity(Vec2(0, 0));
      run(gw, 1); frames++;
    }
    expect(frames).toBeGreaterThanOrEqual(KNOCKDOWN.limpFrames);
    expect(frames).toBeLessThan(90);
    expect(gw.p2.head.getWorldCenter().y).toBeLessThan(gw.p2.ass.getWorldCenter().y);
  });
});

describe('a point', () => {
  it('blows up the ball, throws the loser, and puts everything back', () => {
    const gw = make();
    drop(gw, 1);
    until(gw, 'blast');
    expect(gw.ballGone).toBe(true);
    expect(gw.ball.body.isActive()).toBe(false);
    expect(gw.p1.limp).toBe(true);
    until(gw, 'round');
    expect(gw.ballGone).toBe(false);
    expect(gw.ball.body.isActive()).toBe(true);
    expect(gw.p1.limp).toBe(false);
    expect(gw.blastAge).toBe(-1);
    expect(gw.game.phase).toBe('play');
  });

  it('takes the loser apart when it ends the match', () => {
    const over: PlayerId[] = [];
    const gw = make({ events: { onMatchOver: winner => over.push(winner) } });
    gw.game.score[2] = OPTIONS.gameSet - 1;
    drop(gw, 1);
    const { event } = until(gw, 'blast');
    expect(event.finale).toBe(true);
    for (const limb of ['Head', 'ArmLeft', 'ArmRight', 'LegLeft', 'LegRight'] as const) expect(gw.p1.isAttached(limb)).toBe(false);
    expect(gw.p2.injured).toBe(false);
    run(gw, 260);
    expect(over).toEqual([2]);
  });

  it.each(['graveyard', 'crematorium', 'dead-circus', 'tomb'] as const)('is always decided on %s, with every body where it should be', map => {
    const gw = make({ singlePlayer: true, botVsBot: true, level: 5, p1Level: 5, hazards: true, bees: true, map });
    let points = 0;
    for (let f = 0; f < 90 * FPS; f++) {
      gw.step(); gw.reap();
      points += gw.drain().filter(e => e.type === 'blast').length;
      if (f % 15) continue;
      for (const body of [...gw.p1.bodies, ...gw.p2.bodies, gw.ball.body]) {
        const { x, y } = body.getPosition();
        expect(Number.isFinite(x + y)).toBe(true);
        expect(toPx(y)).toBeLessThan(FLOOR_TOP_PX + 40);
      }
      expect(gw.game.phase !== 'play' || !gw.ballGone).toBe(true);
      if (gw.game.phase === 'matchOver') break;
    }
    expect(points).toBeGreaterThan(0);
  });
});

describe('the two versions', () => {
  const trace = (gw: GameWorld, frames: number) => {
    let sum = 0;
    for (let f = 0; f < frames; f++) { gw.step(); gw.reap(); sum = (sum * 31 + gw.ball.position.x + gw.ball.position.y * 3) % 1e6; }
    return sum;
  };

  it('replays the same way from the same seed', () => {
    const start = () => make({ singlePlayer: false });
    expect(trace(start(), 300)).toBe(trace(start(), 300));
  });

  it('leaves Classic worth one point, with its own cooldown and no blasts', () => {
    const gw = new GameWorld({ singlePlayer: false, hazards: false, bees: false });
    expect(gw.game.pointValue).toBe(1);
    expect(gw.bees.intervalScale).toBe(1);
    expect(gw.ball.maxVx).toBe(BALL.maxVx);
    expect(gw.p1.limp).toBe(false);
  });
});
