import { Vec2, type Body } from 'planck';
import {
  BALL, BODYTYPE, BOT, COURT, FLOOR_TOP_PX, LANDING_CENTRE_M, LEFT_WALL_INNER_PX, NET_X_PX, OPTIONS, RIGHT_WALL_INNER_PX,
  TIME_STEP, toM, toPx, type PartName,
} from '../sim/constants';
import { SHARP_SPIKE } from '../sim/centerObstacle';
import { seededRandom } from '../sim/executerVariants';
import type { PointReason } from '../sim/game';
import type { Player, PlayerId } from '../sim/player';
import { bodyTypeOf, ud } from '../sim/types';
import { GameWorld, type GameWorldOptions, type Strike } from '../sim/world';
import {
  BAT_INTERVAL_SCALE, BLAST, CLUTCH, FLIP_COOLDOWN_FRAMES, FURY, HEAT, HEAT_GAIN, heatLevelFor, KNOCKDOWN, SPIKE, SUPER, SUPERS,
  TORN_BY_METEOR, type HeatLevel, type HellfireEvent, type SuperId,
} from './rules';

/** A ghost ball: it flies the same kind of arc but touches nothing. World px and px per physics second. */
export interface GhostBall {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  gravity: number;
}

export interface Shot {
  readonly owner: PlayerId;
  /** A super, or a plain spike. */
  readonly kind: SuperId | 'spike';
  /** Frames since the hit, not counting the hit-stop. */
  age: number;
  /** The gravity the shot flies under, m/s². */
  readonly gravity: number;
  readonly ghosts: GhostBall[];
}

/** While a full-fury flip is in the air, before its legs reach the ball. */
interface PendingSuper {
  readonly id: PlayerId;
  frames: number;
}

const other = (id: PlayerId): PlayerId => (id === 1 ? 2 : 1);
/** Fixtures that share a negative group never collide. */
const SHOT_GROUP = -7;

/** The classic court and dolls under the Hellfire rules (see rules.ts). */
export class HellfireWorld extends GameWorld {
  /** Rally heat, and the stage it has reached. */
  heat = 0;
  heatLevel: HeatLevel = 0;
  /** Times the ball has changed hands this rally. */
  volleys = 0;
  readonly fury: Record<PlayerId, number> = { 1: 0, 2: 0 };
  /** The aimed shot in the air, until someone touches it or it lands. */
  shot: Shot | null = null;
  /** The kick to turn into a spike once this frame's touch has been counted. */
  private spike: { id: PlayerId; power: number } | null = null;
  private readonly wantsSpike: Record<PlayerId, boolean> = { 1: false, 2: false };
  /** Frames the whole world still holds still for. */
  hitStop = 0;
  /** Set while the ball is blown to pieces after a point. */
  ballGone = false;
  /** Frames since the last point, or -1 during play. */
  blastAge = -1;
  /** What happened since the last drain(). */
  private events: HellfireEvent[] = [];
  private lastOwner: PlayerId | null = null;
  private readonly wasTouching: Record<PlayerId, boolean> = { 1: false, 2: false };
  private pending: PendingSuper | null = null;
  private clutchLeft = 0;
  private clutchReady = true;
  private finaleLeft = 0;
  private readonly guard: Record<PlayerId, number> = { 1: 0, 2: 0 };
  private lastBallPart: { id: PlayerId; part: PartName } | null = null;
  private readonly luck: () => number;
  /** How long each CPU sits on a full meter before looking for its super, frames. */
  private readonly patience: Record<PlayerId, number> = { 1: 0, 2: 0 };

  constructor(opts: GameWorldOptions = {}) {
    super(opts);
    this.luck = seededRandom((opts.executerSeed ?? 0x2545f491) ^ 0x9e3779b9);
    this.bees.intervalScale = BAT_INTERVAL_SCALE;
    this.game.pointValue = HEAT[0].value;
    this.world.on('post-solve', contact => {
      const a = contact.getFixtureA().getBody(), b = contact.getFixtureB().getBody();
      const doll = a === this.ball.body ? b : b === this.ball.body ? a : null;
      if (!doll || bodyTypeOf(doll) !== BODYTYPE.PLAYER) return;
      const { playerId, part } = ud(doll);
      if (playerId && part) this.lastBallPart = { id: playerId, part };
    });
  }

  /** Hand over everything that happened since the last call. */
  drain(): HellfireEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  /** The super in the air, if there is one. */
  get superKind(): SuperId | null { return this.shot && this.shot.kind !== 'spike' ? this.shot.kind : null; }
  get stake(): number { return HEAT[this.heatLevel].value; }
  isUnleashing(id: PlayerId): boolean { return this.pending?.id === id; }
  /** A full meter, with the flip key held down for it. */
  windingSuper(id: PlayerId): number | null {
    if (this.fury[id] < FURY.full || this.game.phase !== 'play') return null;
    return this.control.chargeLevel(id)?.power ?? null;
  }

  private playerOf(id: PlayerId): Player { return id === 1 ? this.p1 : this.p2; }
  private get ballPx(): { x: number; y: number } {
    return { x: toPx(this.ball.position.x), y: toPx(this.ball.position.y) };
  }

  // -------------------------------------------------------------------------
  // The frame
  // -------------------------------------------------------------------------

  step(): void {
    if (this.paused) return;
    if (this.hitStop > 0) {
      this.hitStop -= 1;
      this.frame += 1;
      return;
    }
    this.lastBallPart = null;
    for (const id of [1, 2] as const) if (this.guard[id] > 0) this.guard[id] -= 1;
    this.gripBall();
    this.flyShot();
    for (const id of [1, 2] as const) {
      const ai = this.ais[id];
      if (ai) ai.flightGravity = this.shot?.gravity ?? null;
    }
    super.step();
    if (this.game.phase === 'play') {
      this.noticeKnockdowns();
      this.noticeTouches();
      this.launchSpike();
      this.connectSuper();
      this.playCpuFlips();
      this.tickClutch();
    } else if (this.blastAge >= 0) {
      this.blastAge += 1;
      this.celebrate();
    }
  }

  protected get swingCooldownFrames(): number { return FLIP_COOLDOWN_FRAMES; }

  protected stepSeconds(): number {
    if (this.game.phase !== 'play') {
      const ramp = Math.min(1, Math.max(0, (this.blastAge - BLAST.slowFrames) / BLAST.rampFrames));
      return BLAST.slowStep + (BLAST.fullStep - BLAST.slowStep) * ramp * ramp;
    }
    let scale = HEAT[this.heatLevel].tempo;
    if (this.windingSuper(1) !== null || this.windingSuper(2) !== null) scale = SUPER.windupTimeScale;
    else if (this.pending) scale = 0.75;
    else if (this.clutchLeft > 0) scale = CLUTCH.timeScale;
    else return super.stepSeconds() * scale;
    return TIME_STEP * scale;
  }

  /** The slabs still crack and break on Tomb, but the dolls get the blast like everywhere else. */
  protected get tombGoalScene(): boolean { return false; }

  protected tickTimers(): void {
    if (this.finaleLeft > 0) {
      this.finaleLeft -= 1;
      return;
    }
    super.tickTimers();
  }

  // -------------------------------------------------------------------------
  // Heat and fury
  // -------------------------------------------------------------------------

  private addHeat(amount: number): void {
    this.heat += amount;
    const level = heatLevelFor(this.heat);
    if (level === this.heatLevel) return;
    this.heatLevel = level;
    this.game.pointValue = HEAT[level].value;
    this.events.push({ type: 'heat', level });
  }

  addFury(id: PlayerId, amount: number): void {
    const before = this.fury[id];
    this.fury[id] = Math.min(FURY.full, before + amount);
    if (before < FURY.full && this.fury[id] >= FURY.full) {
      // A sharper CPU recognises its moment sooner.
      this.patience[id] = Math.round(this.luck() * (7 - this.levelOf(id)) * 45);
      this.events.push({ type: 'fury', id });
    }
  }

  private noticeTouches(): void {
    const { x, y } = this.ballPx;
    for (const id of [1, 2] as const) {
      const player = this.playerOf(id);
      const touched = player.bContact && !this.wasTouching[id];
      this.wasTouching[id] = player.bContact;
      if (!touched) continue;
      this.wantsSpike[id] = this.luck() < SPIKE.cpuChance + SPIKE.cpuChancePerLevel * this.levelOf(id);
      if (this.shot && this.shot.owner !== id) {
        if (this.superKind) {
          this.blockSuper(id);
          continue;
        }
        this.endShot();
      }
      const save = player.diving || player.sliding;
      this.addFury(id, save ? FURY.save : FURY.touch);
      this.events.push({ type: 'touch', id, x, y, speed: this.ball.velocity.length(), save });
    }
    const owner = this.ball.ballOfPlayer === 0 ? this.game.ballOwner : null;
    if (owner !== null && owner !== this.lastOwner) {
      if (this.lastOwner !== null) {
        this.volleys += 1;
        this.events.push({ type: 'volley', id: owner, count: this.volleys });
        this.addHeat(HEAT_GAIN.volley);
      }
      this.lastOwner = owner;
      this.clutchReady = true;
    }
  }

  protected ballKicked(id: PlayerId, strike: Strike): void {
    const { x, y } = this.ballPx;
    this.addFury(id, FURY.kick);
    this.addHeat(HEAT_GAIN.kick);
    this.hitStop = Math.max(this.hitStop, 4);
    this.spike = { id, power: strike.power };
    this.events.push({ type: 'kick', id, x, y, power: strike.power });
  }

  protected flipsClashed(): void {
    const { x, y } = this.ballPx;
    for (const id of [1, 2] as const) this.addFury(id, FURY.clash);
    this.addHeat(HEAT_GAIN.clash);
    this.hitStop = Math.max(this.hitStop, 9);
    this.events.push({ type: 'clash', x, y });
  }

  /** A kick that reaches the opponent puts them on the floor, instead of the classic three-second stun. */
  private noticeKnockdowns(): void {
    for (const id of [1, 2] as const) {
      const hit = this.opponentHitEffects[id];
      if (hit.frame !== this.frame - 1) continue;
      const player = this.playerOf(id);
      player.stunFrames = 0;
      if (this.guard[id] > 0) continue;
      this.guard[id] = KNOCKDOWN.guardFrames;
      const at = player.tors.getWorldCenter();
      this.events.push({ type: 'knockdown', id, x: toPx(at.x), y: toPx(at.y) });
      this.addFury(other(id), FURY.knockdown);
      this.hitStop = Math.max(this.hitStop, 5);
      this.fling(player, Vec2((id === 1 ? -1 : 1) * KNOCKDOWN.throwX, KNOCKDOWN.throwY), KNOCKDOWN.limpFrames);
    }
  }

  // -------------------------------------------------------------------------
  // Supers
  // -------------------------------------------------------------------------

  /** A full meter and a full wind-up turn the flip into a super. The CPU asks for one with full power. */
  protected startFlip(player: Player, power: number): boolean {
    const unleash = this.fury[player.id] >= FURY.full && power >= 1 && !this.shot && !this.pending;
    if (!super.startFlip(player, power)) return false;
    if (unleash) this.pending = { id: player.id, frames: 0 };
    return true;
  }

  /** While the super winds up, a ball on this side is dragged toward the kick. */
  private gripBall(): void {
    if (this.game.phase !== 'play' || this.ball.held || this.ball.ballOfPlayer !== 0 || this.shot) return;
    for (const id of [1, 2] as const) {
      const winding = this.windingSuper(id) !== null || this.pending?.id === id;
      const player = this.playerOf(id);
      if (!winding || !this.onSide(id, this.ball.position.x)) continue;
      const pull = Vec2.sub(player.kickPoint, this.ball.position);
      const distance = pull.length();
      if (distance > toM(SUPER.reachPx * 1.5) || distance < 0.01) continue;
      const v = this.ball.velocity;
      const want = Vec2.mul(pull, Math.min(14, distance * 9) / distance);
      const change = Vec2.sub(want, v);
      const limit = SUPER.gripAccel * TIME_STEP * SUPER.windupTimeScale;
      if (change.length() > limit) change.mul(limit / change.length());
      this.ball.body.setLinearVelocity(Vec2.add(v, change));
    }
  }

  private onSide(id: PlayerId, x: number): boolean {
    return id === 1 ? x < LANDING_CENTRE_M : x > LANDING_CENTRE_M;
  }

  /** The legs come round: anything in reach is caught. A miss keeps the meter. */
  private connectSuper(): void {
    const pending = this.pending;
    if (!pending) return;
    const player = this.playerOf(pending.id);
    pending.frames += 1;
    if (!player.flipping && pending.frames > 1) {
      this.pending = null;
      return;
    }
    if (player.flipProgress < SUPER.connectAt || this.ball.ballOfPlayer !== 0) return;
    const head = player.head.getWorldCenter();
    const inReach = Vec2.distance(head, this.ball.position) < toM(SUPER.reachPx)
      && this.onSide(pending.id, this.ball.position.x);
    if (!inReach) return;
    this.pending = null;
    this.launchSuper(player);
  }

  launchSuper(player: Player): void {
    const { id } = player;
    const kind = SUPERS[id].id;
    this.fury[id] = 0;
    const from = this.ballPx;
    const frames = SUPER.flightFrames[kind];
    const lane = this.pickLane(id);
    const ghosts: GhostBall[] = [];
    if (kind === 'phantom') {
      SUPER.lanesPx.forEach((_, i) => {
        if (i === lane) return;
        const shot = this.aim(id, from, SUPER.lanesPx[i], frames + Math.round((this.luck() * 2 - 1) * SUPER.ghostSpreadFrames));
        ghosts.push({ ...from, prevX: from.x, prevY: from.y, vx: toPx(shot.vx), vy: toPx(shot.vy), gravity: toPx(shot.gravity) });
      });
    }
    this.ais[other(id)]?.misread((this.luck() < 0.5 ? -1 : 1) * SUPER.misreadMs[kind] * (0.4 + 0.6 * this.luck()));
    this.shoot(id, kind, SUPER.lanesPx[lane], frames, ghosts);
    // It counts as this side's touch, but never as the one too many.
    const opponent = this.playerOf(other(id));
    player.contact = Math.min(Math.max(1, player.contact), 3);
    opponent.contact = 0;
    this.strikes[1] = this.strikes[2] = null;
    this.addHeat(HEAT_GAIN.super);
    this.hitStop = SUPER.hitStopFrames;
    this.events.push({ type: 'super', id, kind, ...from });
  }

  /** The kick's own touch has popped the ball up by now; send it where it was aimed instead. */
  private launchSpike(): void {
    const spike = this.spike;
    if (!spike) return;
    this.spike = null;
    if (this.shot || this.ball.ballOfPlayer !== 0 || !this.onSide(spike.id, this.ball.position.x)) return;
    const frames = Math.round(SPIKE.slowFrames + (SPIKE.fastFrames - SPIKE.slowFrames) * spike.power);
    this.shoot(spike.id, 'spike', SUPER.lanesPx[this.pickLane(spike.id)], frames);
  }

  private shoot(id: PlayerId, kind: Shot['kind'], lane: number, frames: number, ghosts: GhostBall[] = []): void {
    const aim = this.aim(id, this.ballPx, lane, frames);
    this.shot = { owner: id, kind, age: 0, gravity: aim.gravity, ghosts };
    this.ball.maxVx = this.ball.maxVy = 60;
    this.ball.body.setLinearVelocity(Vec2(aim.vx, aim.vy));
    this.ball.body.setAngularVelocity((id === 1 ? 1 : -1) * 30);
    this.setShotGroup(id, SHOT_GROUP);
  }

  /** Steer deep or short with the movement keys; otherwise go where the defender is not. */
  private pickLane(id: PlayerId): number {
    const forward = id === 1 ? 1 : -1;
    const held = this.isCpu(id) ? 0 : this.control.heldDirection(id).x * forward;
    if (held !== 0) return held > 0 ? 2 : 0;
    const defender = toPx(this.playerOf(other(id)).head.getWorldCenter().x);
    let best = 0, bestScore = -Infinity;
    SUPER.lanesPx.forEach((lane, i) => {
      const score = Math.abs(NET_X_PX + forward * lane - defender) + this.luck() * 160;
      if (score > bestScore) { best = i; bestScore = score; }
    });
    return best;
  }

  /**
   * The flattest flight from `from` px that clears the spike and lands `lane`
   * px beyond the net after `frames`. A lower ball gets a steeper arc by
   * flying under stronger gravity.
   */
  private aim(id: PlayerId, from: { x: number; y: number }, lane: number, frames: number): { vx: number; vy: number; gravity: number } {
    const sign = id === 1 ? 1 : -1;
    const wall = id === 1 ? RIGHT_WALL_INNER_PX : LEFT_WALL_INNER_PX;
    const target = NET_X_PX + sign * Math.min(lane, Math.abs(wall - NET_X_PX) - BALL.radiusPx * 2);
    const seconds = frames * TIME_STEP;
    const vx = toM(target - from.x) / seconds;
    const drop = toM(FLOOR_TOP_PX - BALL.radiusPx - from.y);
    const ceiling = toM(SHARP_SPIKE.topPx - BALL.radiusPx - SUPER.netClearancePx);
    let vy = 0, gravity = 0;
    for (gravity = 4; gravity <= 160; gravity += 6) {
      vy = (drop - 0.5 * gravity * seconds * seconds) / seconds;
      const clears = [-BALL.radiusPx - 8, 0, BALL.radiusPx + 8].every(offset => {
        const t = toM(NET_X_PX + offset - from.x) / vx;
        return t <= 0 || toM(from.y) + vy * t + 0.5 * gravity * t * t <= ceiling;
      });
      if (clears) break;
    }
    return { vx, vy, gravity };
  }

  private setShotGroup(id: PlayerId, group: number): void {
    const apply = (body: Body) => {
      for (let f = body.getFixtureList(); f; f = f.getNext()) {
        f.setFilterData({ groupIndex: group, categoryBits: f.getFilterCategoryBits(), maskBits: f.getFilterMaskBits() });
      }
    };
    apply(this.ball.body);
    for (const body of this.playerOf(id).bodies) apply(body);
  }

  private flyShot(): void {
    const shot = this.shot;
    if (!shot || this.game.phase !== 'play') return;
    shot.age += 1;
    if (shot.age === SUPER.clearFrames) this.setShotGroup(shot.owner, 0);
    if (shot.age > SUPER.maxFrames) {
      this.endShot();
      return;
    }
    const dt = this.stepSeconds();
    const defender = this.playerOf(other(shot.owner));
    for (let i = shot.ghosts.length - 1; i >= 0; i--) {
      const ghost = shot.ghosts[i];
      ghost.prevX = ghost.x; ghost.prevY = ghost.y;
      ghost.vy += ghost.gravity * dt;
      ghost.x += ghost.vx * dt;
      ghost.y += ghost.vy * dt;
      const caught = defender.bodies.some(body => {
        const p = body.getWorldCenter();
        return Math.hypot(toPx(p.x) - ghost.x, toPx(p.y) - ghost.y) < BALL.radiusPx + 9;
      });
      if (!caught && ghost.y < FLOOR_TOP_PX - BALL.radiusPx) continue;
      shot.ghosts.splice(i, 1);
      this.events.push({ type: 'ghost', x: ghost.x, y: Math.min(ghost.y, FLOOR_TOP_PX - BALL.radiusPx) });
    }
  }

  protected applyFeather(): void {
    if (this.shot && this.game.phase === 'play') {
      this.ball.body.setGravityScale(this.shot.gravity / Math.max(0.1, this.physics.gravity));
      return;
    }
    super.applyFeather();
  }

  private endShot(): void {
    const shot = this.shot;
    if (!shot) return;
    this.shot = null;
    this.setShotGroup(shot.owner, 0);
    for (const ghost of shot.ghosts) this.events.push({ type: 'ghost', x: ghost.x, y: ghost.y });
    this.ball.maxVx = BALL.maxVx;
    this.ball.maxVy = BALL.maxVy;
    this.ball.body.setGravityScale(1);
  }

  /** Someone got a body part in the way. A meteor takes them off their feet, and an arm with it. */
  private blockSuper(id: PlayerId): void {
    const shot = this.shot!;
    const kind = this.superKind!;
    const player = this.playerOf(id);
    const { x, y } = this.ballPx;
    const sign = shot.owner === 1 ? 1 : -1;
    const part = this.lastBallPart?.id === id ? this.lastBallPart.part : null;
    this.endShot();
    this.addFury(id, FURY.block);
    let torn = false;
    if (kind === 'meteor') {
      const { block } = SUPER;
      // The shoulder is the joint that gives, so the whole arm goes.
      const arm = part && TORN_BY_METEOR.has(part) ? (part.endsWith('Left') ? 'ArmLeft' : 'ArmRight') : null;
      if (arm && player.isAttached(arm)) {
        torn = player.sever(arm);
        for (const body of player.detachedBodies) body.setLinearVelocity(Vec2(sign * (4 + 5 * this.luck()), -8 - 5 * this.luck()));
      }
      this.fling(player, Vec2(sign * block.throwX, block.throwY), block.limpFrames);
      this.guard[id] = KNOCKDOWN.guardFrames;
      this.ball.body.setLinearVelocity(Vec2(-sign * block.popX, block.popY));
      this.hitStop = 8;
    } else {
      this.ball.body.setLinearVelocity(Vec2(-sign * SUPER.block.popX, -11));
      this.hitStop = 4;
    }
    this.events.push({ type: 'block', id, kind, x, y, torn });
  }

  /** A CPU with a full meter waits for a ball it can reach, then unleashes. */
  private playCpuFlips(): void {
    for (const id of [1, 2] as const) {
      const ai = this.ais[id];
      if (!ai || ai.DisableAI || this.pending) continue;
      this.playCpuSpike(id);
      if (this.fury[id] < FURY.full || this.shot) continue;
      if (this.patience[id] > 0) { this.patience[id] -= 1; continue; }
      const player = this.playerOf(id);
      if (!this.canSwing(player) || this.ball.ballOfPlayer !== 0 || player.contact >= 3) continue;
      const p = this.ball.position, v = this.ball.velocity;
      if (!this.onSide(id, p.x) || v.y < 0) continue;
      // Where the ball will be as the legs come over.
      const t = 6 * TIME_STEP;
      const head = player.head.getWorldCenter();
      const at = Vec2(p.x + v.x * t, p.y + v.y * t);
      const near = Vec2.distance(at, Vec2(head.x, head.y - toM(60))) < toM(SUPER.reachPx * 0.6);
      if (near && toPx(at.y) < 260) this.flip(player, 1);
    }
  }

  /** A CPU that fancies a spike flips when the ball is about to drop through its kick zone. */
  private playCpuSpike(id: PlayerId): void {
    const player = this.playerOf(id);
    if (!this.wantsSpike[id] || !this.canSwing(player) || this.ball.ballOfPlayer !== 0 || player.contact >= 3) return;
    const { flipZone } = BOT;
    const p = this.ball.position, v = this.ball.velocity, head = player.head.getWorldCenter();
    if (!this.onSide(id, p.x)) return;
    const t = flipZone.leadFrames * TIME_STEP * HEAT[this.heatLevel].tempo;
    const ahead = toPx(p.x + v.x * t - head.x) * (id === 1 ? 1 : -1) / player.sizeScale;
    const below = toPx(p.y + v.y * t + 0.5 * this.physics.gravity * t * t - head.y) / player.sizeScale;
    if (ahead < flipZone.aheadPx[0] || ahead > flipZone.aheadPx[1] || below < flipZone.belowPx[0] || below > flipZone.belowPx[1]) return;
    this.wantsSpike[id] = false;
    this.flip(player, 0.35 + 0.1 * this.levelOf(id));
  }

  // -------------------------------------------------------------------------
  // Blasts
  // -------------------------------------------------------------------------

  /** Throw the whole doll with a tumble, and leave it to fall. */
  private fling(player: Player, velocity: Vec2, limpFrames: number): void {
    player.goLimp(limpFrames);
    const spin = Math.sign(velocity.x || 1) * (5 + 5 * this.luck());
    const centre = player.tors.getWorldCenter().clone();
    for (const body of player.bodies) {
      const p = body.getWorldCenter();
      body.setLinearVelocity(Vec2(velocity.x - spin * (p.y - centre.y), velocity.y + spin * (p.x - centre.x)));
      body.setAngularVelocity(spin);
    }
    player.prismBody.setLinearVelocity(Vec2(velocity.x, 0));
  }

  protected pointScored(winner: PlayerId, _reason: PointReason): void {
    const level = this.heatLevel;
    const { superKind } = this;
    const at = this.ball.position.clone();
    const { x, y } = this.ballPx;
    const finale = this.game.score[winner] >= OPTIONS.gameSet;
    this.endShot();
    this.pending = null;
    this.spike = null;
    this.clutchLeft = 0;
    this.blastAge = 0;
    this.hitStop = BLAST.hitStopFrames;
    this.addFury(winner, FURY.wonPoint);
    this.addFury(other(winner), FURY.lostPoint);

    const loser = this.playerOf(other(winner));
    const strength = HEAT[finale ? 3 : level].blast;
    if (finale) {
      this.finaleLeft = BLAST.finaleFrames;
      for (const limb of ['ArmLeft', 'LegRight', 'ArmRight', 'LegLeft', 'Head'] as const) loser.sever(limb);
    }
    for (const player of [loser, this.playerOf(winner)]) {
      const away = Vec2.sub(player.tors.getWorldCenter(), at);
      const distance = toPx(away.length());
      const reach = Math.max(player === loser ? 0.55 : 0, 1 - distance / BLAST.radiusPx);
      if (reach <= 0) continue;
      away.normalize();
      // The floor turns the blast upward.
      const dv = Vec2(away.x * strength * reach, Math.min(away.y, 0) * strength * reach * 0.5 - strength * reach * 0.8);
      if (player === loser) this.fling(player, dv, 1000);
      else player.knock(Vec2.mul(dv, 0.4), 8);
    }
    for (const body of loser.detachedBodies) {
      const spread = Vec2.sub(body.getWorldCenter(), at);
      spread.normalize();
      body.setLinearVelocity(Vec2(spread.x * strength + (this.luck() - 0.5) * 12, -strength * (0.5 + 0.7 * this.luck())));
      body.setAngularVelocity((this.luck() - 0.5) * 40);
    }
    for (const e of this.executers) {
      if (e.dead || !e.solid) continue;
      const away = Vec2.sub(e.body.getWorldCenter(), at);
      const reach = 1 - toPx(away.length()) / BLAST.radiusPx;
      if (reach <= 0) continue;
      away.normalize();
      e.hitByPlayer(Vec2.mul(away, strength * reach * e.body.getMass() * 0.7));
    }
    // The ball itself is in pieces until the next serve.
    this.ballGone = true;
    this.ball.body.setActive(false);
    this.events.push({ type: 'blast', winner, x, y, value: this.game.pointValue, level, superKind, finale });
  }

  private celebrate(): void {
    const winner = this.playerOf(this.game.win1 ? 1 : 2);
    if (this.blastAge === 34 || this.blastAge === 52) winner.jump();
  }

  protected roundEnding(): void {
    this.endShot();
    this.ball.body.setActive(true);
    this.ballGone = false;
  }

  protected roundStarted(): void {
    this.heat = 0;
    this.heatLevel = 0;
    this.game.pointValue = HEAT[0].value;
    this.volleys = 0;
    this.lastOwner = null;
    this.wasTouching[1] = this.wasTouching[2] = false;
    this.guard[1] = this.guard[2] = 0;
    this.pending = null;
    this.spike = null;
    this.blastAge = -1;
    this.hitStop = 0;
    this.clutchLeft = 0;
    this.clutchReady = true;
    const need = OPTIONS.gameSet - 1;
    const { score } = this.game;
    const matchPoint = score[1] >= need && score[1] >= score[2] ? 1 : score[2] >= need ? 2 : 0;
    this.events.push({ type: 'round', matchPoint });
  }

  // -------------------------------------------------------------------------
  // Clutch
  // -------------------------------------------------------------------------

  /** A hot ball just above the floor with a defender within a dive of it: time stretches once per volley. */
  private tickClutch(): void {
    if (this.clutchLeft > 0) { this.clutchLeft -= 1; return; }
    if (!this.clutchReady || this.heatLevel < CLUTCH.fromLevel || this.ball.ballOfPlayer !== 0) return;
    const { x, y } = this.ballPx;
    if (this.ball.velocity.y <= 2 || y < FLOOR_TOP_PX - CLUTCH.heightPx || Math.abs(x - COURT.net.x) < 20) return;
    const defender = this.playerOf(x < NET_X_PX ? 1 : 2);
    const gap = Math.min(...defender.bodies.map(b => Math.hypot(toPx(b.getWorldCenter().x) - x, toPx(b.getWorldCenter().y) - y)));
    if (gap > CLUTCH.reachPx || gap < 32) return;
    this.clutchReady = false;
    this.clutchLeft = CLUTCH.frames;
    this.events.push({ type: 'clutch' });
  }
}
