import {
  Box, Circle, DistanceJoint, PrismaticJoint, RevoluteJoint, RopeJoint, Vec2, WheelJoint,
  type Body, type RevoluteJoint as RevoluteJointT, type Vec2Value, type World,
} from 'planck';
import {
  ACTIONS, BODYTYPE, clamp01, DEG, DIVE, FLIP, FLOOR_TOP_PX, JOINTS, PARTS, PLAYER_FRICTION,
  PRISM_DENSITY, PRISM_FRICTION, PRISM_HALF_PX, PRISM_RESTITUTION, PRISM_Y_PX,
  RAIL_H_LIMITS, RAIL_V_LIMITS, SERVE, SIZE, SPAWN_P1_PX, SPAWN_P2_PX, STAND_POSE, SLIDE,
  STUN, toM, toPx, type JointDef, type PartName, WINDUP,
} from './constants';
import { bodyTypeOf, ud, type BodyUserData } from './types';
import type { PowerId } from './powerUps';

export type PlayerId = 1 | 2;

const TURN = Math.PI * 2;

const PART_DEFS = new Map(PARTS.map((p) => [p.name, p]));

interface Ligament {
  def: JointDef;
  spring: DistanceJoint;
  limit: RopeJoint;
  referenceAngle: number;
  /** Frames since neither end has been caught, or null while one still is. */
  healing: number | null;
}

/**
 * A freed part's elastic links stiffen to this spring, and each becomes a
 * hinge again once its gap closes to `gapPx` (at full size), or after
 * `maxFrames` even if a flailing doll keeps it open.
 */
const LIGAMENT_HEAL = { frequencyHz: 6, dampingRatio: 1, gapPx: 4, maxFrames: 20 } as const;

/** Getting up after a knockdown: the head's top climbing speed, m/s, and when to give up, frames. */
const LIMP = { riseSpeed: 7, maxRiseFrames: 26 } as const;

/** The part next to `name` on its way to `root` through the whole skeleton. */
function towardRoot(root: PartName, name: PartName): PartName | null {
  const parent = new Map<PartName, PartName>();
  const queue = [root];
  for (let i = 0; i < queue.length; i++) for (const j of JOINTS) {
    const next = j.a === queue[i] ? j.b : j.b === queue[i] ? j.a : null;
    if (next && next !== root && !parent.has(next)) { parent.set(next, queue[i]); queue.push(next); }
  }
  return parent.get(name) ?? null;
}

/** Head centre to sole at full size, px: the Head part's dy 2 to the Foot's 90 + 11. */
const HEAD_TO_SOLE_PX = 99;
/**
 * At full size the rail's limit hangs the soles this far above the floor, and
 * the doll's weight sags it the rest of the way down onto its feet.
 */
const RAIL_SOLE_GAP_PX = 4;

/**
 * The vertical rail's lower limit is where the head hangs, so it decides how
 * far the feet reach. It moves with the doll's height, and the gap shrinks
 * with its weight (scale²), since a lighter doll sags less into the limit.
 * With the full-size limit a ⅔-size doll dangled ~17 px up, too high for
 * jump() to see it as grounded.
 */
const railLowerFor = (scale: number): number =>
  RAIL_V_LIMITS.lower + toM(HEAD_TO_SOLE_PX * (scale - 1) + RAIL_SOLE_GAP_PX * (scale * scale - 1));

const norm = (v: Vec2): Vec2 => {
  const len = Math.sqrt(v.x * v.x + v.y * v.y);
  if (len < 1e-9) return Vec2(0, 0);
  return Vec2(v.x / len, v.y / len);
};

/**
 * §5, §6, §8. Thirteen bodies, twelve revolute joints, and the two prismatic
 * rails that make the doll hang rather than balance.
 */
export class Player {
  readonly id: PlayerId;
  readonly parts = new Map<PartName, Body>();
  /** Bodies still controlled by this player. */
  readonly bodies: Body[] = [];
  readonly detachedBodies: Body[] = [];
  private readonly detachedJoints: RevoluteJointT[] = [];
  private controlPart: PartName = 'Head';
  /** The sensor body that rides the horizontal rail (§6). */
  readonly prismBody: Body;
  readonly railH: PrismaticJoint;
  /** Swapped for a wheel joint during flips and dives, so it is not readonly. */
  railV: PrismaticJoint;
  readonly revolutes: RevoluteJointT[] = [];
  /** Elastic replacements for the hinges next to an impaled body part. */
  readonly ligaments: Ligament[] = [];
  private readonly impaledParts = new Set<PartName>();

  /** Consecutive touches this rally. > 3 gives the point away (§11.3). */
  contact = 0;
  /** Debounce flag, cleared by a 200 ms timer (§11). */
  bContact = false;
  /** A short stumble after a hazard's blow: steering is locked while it runs. */
  recoilFrames = 0;
  /** Head-hit dizziness weakens actions without disabling the controls. */
  stunFrames = 0;
  /** Velocity change dealt by hazards and opponents since the last physics step, m/s. */
  readonly blows = Vec2(0, 0);
  power: PowerId | null = null;
  /** Current collision scale. Eases toward targetScale in tickSize(). */
  sizeScale = 1;
  targetScale = 1;
  movementSpeed = 1;
  jumpStrength = 1;

  private readonly world: World;
  private ballJoint: RevoluteJointT | null = null;
  /** The flip in progress: the wheel joint standing in for railV, and how far round. */
  private flipState: { joint: WheelJoint; startAngle: number; dir: 1 | -1; frames: number } | null = null;
  /** Off the rail and tumbling freely, then climbing back up. */
  private limpState: { joint: WheelJoint; frames: number; rising: number } | null = null;
  private mobilityState: { kind: 'dive' | 'slide'; joint: WheelJoint; dir: 1 | -1; frames: number } | null = null;
  /** railV's frame, kept so the rail can be rebuilt exactly after a flip. */
  private readonly railAnchorA: Vec2;
  private railAnchorB: Vec2;
  private railReference: number;

  constructor(
    world: World,
    /** The world's shared static ground body — the original's GetGroundBody(). */
    groundBody: Body,
    xPx: number,
    yPx: number,
    id: PlayerId,
  ) {
    this.world = world;
    this.id = id;
    const friction = PLAYER_FRICTION[id];

    // --- §5 the 13 bodies, in the original's creation order ------------------
    for (const p of PARTS) {
      const body = world.createBody({
        type: 'dynamic',
        position: Vec2(toM(xPx + p.dx), toM(yPx + p.dy)),
        angularDamping: 0,
        linearDamping: 0,
      });
      body.createFixture({
        shape:
          p.shape.kind === 'box'
            ? Box(toM(p.shape.hw), toM(p.shape.hh))
            : Circle(toM(p.shape.r)),
        density: p.density,
        // Friction is the player's identity (§5, §16.2).
        friction,
        restitution: p.restitution,
      });
      body.resetMassData(); // the original's SetMassFromShapes()
      const data: BodyUserData = {
        e_bodytype: BODYTYPE.PLAYER,
        part: p.name,
        playerId: id,
        sprite: p.name,
      };
      body.setUserData(data);
      this.parts.set(p.name, body);
      this.bodies.push(body);
    }

    // --- §5 the 12 revolute joints, all with limits enabled ------------------
    // The reference angle is whatever the pose is at creation (arms out
    // horizontally), so limits are relative to the spawn pose.
    for (const j of JOINTS) {
      const bodyA = this.part(j.a);
      const bodyB = this.part(j.b);
      const anchor = Vec2(toM(xPx + j.dx), toM(yPx + j.dy));
      this.revolutes.push(
        world.createJoint(
          new RevoluteJoint(
            {
              enableLimit: true,
              lowerAngle: j.lower * DEG,
              upperAngle: j.upper * DEG,
              enableMotor: false,
              maxMotorTorque: 0,
              motorSpeed: 0,
            },
            bodyA,
            bodyB,
            anchor,
          ),
        )!,
      );
    }

    // --- §6 the rails --------------------------------------------------------
    // A tiny sensor body, ~0.004 kg, i.e. negligible next to the doll.
    this.prismBody = world.createBody({
      type: 'dynamic',
      position: Vec2(toM(xPx), toM(PRISM_Y_PX)),
      fixedRotation: true,
      angularDamping: 0,
      linearDamping: 0,
    });
    this.prismBody.createFixture({
      shape: Box(toM(PRISM_HALF_PX), toM(PRISM_HALF_PX)),
      density: PRISM_DENSITY,
      friction: PRISM_FRICTION,
      restitution: PRISM_RESTITUTION,
      isSensor: true, // so it never collides with anything
    });
    this.prismBody.resetMassData();
    this.prismBody.setUserData({ e_bodytype: null, playerId: id } as BodyUserData);

    // Horizontal rail: world's static ground body <-> PrismBody, axis (1,0).
    // The limits are what keep each player on their own half; both stop just
    // short of the net.
    const hl = RAIL_H_LIMITS[id];
    this.railH = world.createJoint(
      new PrismaticJoint(
        {
          enableLimit: true,
          lowerTranslation: hl.lower,
          upperTranslation: hl.upper,
          enableMotor: false, // §16.6 — the rails constrain, they never drive
          maxMotorForce: 0,
          motorSpeed: 0,
        },
        groundBody,
        this.prismBody,
        this.prismBody.getWorldCenter(),
        Vec2(1, 0),
      ),
    )!;

    // Vertical rail: PrismBody <-> Head, axis (0,-1), limits [0.2, 55] m.
    // A prismatic joint locks relative rotation, so with PrismBody at fixed
    // rotation the head can never rotate; and the horizontal rail locks
    // PrismBody's y, so the head only ever moves along one vertical line.
    this.railV = world.createJoint(
      new PrismaticJoint(
        {
          enableLimit: true,
          lowerTranslation: RAIL_V_LIMITS.lower,
          upperTranslation: RAIL_V_LIMITS.upper,
          enableMotor: false,
          maxMotorForce: 0,
          motorSpeed: 0,
        },
        this.prismBody,
        this.part('Head'),
        this.part('Head').getWorldCenter(),
        Vec2(0, -1),
      ),
    )!;
    this.railAnchorA = this.railV.getLocalAnchorA();
    this.railAnchorB = this.railV.getLocalAnchorB();
    this.railReference = this.railV.getReferenceAngle();
  }

  part(name: PartName): Body {
    const b = this.parts.get(name);
    if (!b) throw new Error(`no such part: ${name}`);
    return b;
  }

  /** The surviving body on the rail also serves as the controls' reference. */
  get head(): Body { return this.part(this.controlPart); }
  get tors(): Body { return this.activePart('Tors'); }
  get ass(): Body { return this.activePart('Ass'); }
  get injured(): boolean { return this.detachedBodies.length > 0; }
  get impaled(): boolean { return this.impaledParts.size > 0; }
  /** Elastic links remain while a freed part's hinges heal. */
  get stretched(): boolean { return this.ligaments.length > 0; }
  get skeletonJoints(): (RevoluteJointT | DistanceJoint)[] {
    return [...this.revolutes, ...this.ligaments.map(link => link.spring)];
  }

  /** Mass of the parts still attached. */
  get mass(): number { return this.bodies.reduce((sum, body) => sum + body.getMass(), 0); }

  isAttached(name: PartName): boolean { return this.bodies.includes(this.part(name)); }
  activePart(name: PartName): Body { return this.isAttached(name) ? this.part(name) : this.head; }
  partScale(name: PartName): number { return ud(this.part(name)).detachedScale ?? this.sizeScale; }

  /** The caught part stays pinned while its neighbours pull on bounded springs. */
  stretchAt(name: PartName): void {
    if (!this.isAttached(name)) return;
    this.impaledParts.add(name);
    const body = this.part(name);
    for (let i = this.revolutes.length - 1; i >= 0; i--) {
      const joint = this.revolutes[i];
      if (joint.getBodyA() !== body && joint.getBodyB() !== body) continue;
      const def = JOINTS.find(j => this.part(j.a) === joint.getBodyA() && this.part(j.b) === joint.getBodyB())!;
      const anchors = {
        bodyA: joint.getBodyA(), bodyB: joint.getBodyB(),
        localAnchorA: joint.getLocalAnchorA().clone(), localAnchorB: joint.getLocalAnchorB().clone(),
        collideConnected: false,
      };
      const referenceAngle = joint.getReferenceAngle();
      this.world.destroyJoint(joint);
      this.revolutes.splice(i, 1);
      this.ligaments.push({
        def, referenceAngle, healing: null,
        spring: this.world.createJoint(new DistanceJoint({
          ...anchors, length: toM(0.5 * this.sizeScale), frequencyHz: 1.8, dampingRatio: 0.7,
        }))!,
        limit: this.world.createJoint(new RopeJoint({ ...anchors, maxLength: toM(48 * this.sizeScale) }))!,
      });
    }
  }

  /**
   * The part came off the spike. Its links heal back into hinges once their
   * gaps close; links to a part that is still caught stay elastic.
   */
  freePart(name: PartName): void {
    this.impaledParts.delete(name);
    for (const link of this.ligaments) {
      if (link.healing !== null || this.impaledParts.has(link.def.a) || this.impaledParts.has(link.def.b)) continue;
      // Stiffen the free link so it draws its joint closed.
      link.healing = 0;
      link.spring.setFrequency(LIGAMENT_HEAL.frequencyHz);
      link.spring.setDampingRatio(LIGAMENT_HEAL.dampingRatio);
    }
  }

  /**
   * Force carried by the elastic link that joins a caught part to the rest of
   * the body, N. Read it only after a step: a link has no force before one.
   */
  tendonTension(name: PartName, invDt: number): number {
    const toward = towardRoot(this.controlPart, name);
    const link = this.ligaments.find(l => (l.def.a === name && l.def.b === toward) || (l.def.b === name && l.def.a === toward));
    return link ? link.spring.getReactionForce(invDt).length() + link.limit.getReactionForce(invDt).length() : 0;
  }

  /**
   * The tendons joining a caught part to the body tore: cut its branch away,
   * and keep every other caught part on its elastic links.
   */
  tearAt(name: PartName): boolean {
    const caught = [...this.impaledParts].filter(other => other !== name);
    if (!this.sever(name)) return false;
    for (const other of caught) if (this.isAttached(other)) this.stretchAt(other);
    return true;
  }

  /** Run after the solver, once a frame: rehinge every free link whose gap has closed. */
  healLigaments(): void {
    for (let i = this.ligaments.length - 1; i >= 0; i--) {
      const link = this.ligaments[i];
      if (link.healing === null) continue;
      const gap = Vec2.distance(link.spring.getAnchorA(), link.spring.getAnchorB());
      if (gap > toM(LIGAMENT_HEAL.gapPx * this.sizeScale) && link.healing++ < LIGAMENT_HEAL.maxFrames) continue;
      this.world.destroyJoint(link.spring); this.world.destroyJoint(link.limit);
      this.revolutes.push(this.makeJoint(link.def, this.sizeScale, link.referenceAngle));
      this.ligaments.splice(i, 1);
    }
  }

  /** Restore the ordinary hinges before a round reset moves the doll. */
  releaseImpalement(): void {
    for (const link of this.ligaments) {
      this.world.destroyJoint(link.spring); this.world.destroyJoint(link.limit);
      this.revolutes.push(this.makeJoint(link.def, this.sizeScale, link.referenceAngle));
    }
    this.ligaments.length = 0;
    this.impaledParts.clear();
  }

  /** Cut the hit part's branch away from the surviving rail-mounted body. */
  sever(name: PartName): boolean {
    if (!this.isAttached(name) || this.bodies.length === 1) return false;
    if (this.mobilityState || this.limpState) this.endFlip();
    this.releaseImpalement();
    const hit = this.part(name);
    if (hit === this.head) {
      // Transfer the rail before removing its current host, including mid-flip.
      this.endFlip();
      const joint = this.revolutes.find(j => j.getBodyA() === hit || j.getBodyB() === hit)!;
      const next = joint.getBodyA() === hit ? joint.getBodyB() : joint.getBodyA();
      this.world.destroyJoint(this.railV);
      this.controlPart = ud(next).part!;
      const def = PART_DEFS.get(this.controlPart)!;
      this.railAnchorB = Vec2(toM(-def.dx * this.sizeScale), toM((2 - def.dy) * this.sizeScale));
      this.railReference = 0;
      this.buildRail();
    }
    // The skeleton is a tree. Remove the first edge on the path from hit to host.
    const parents = new Map<Body, Body>();
    const queue = [this.head];
    for (let i = 0; i < queue.length; i++) for (const joint of this.revolutes) {
      const a = joint.getBodyA(), b = joint.getBodyB();
      const next = a === queue[i] ? b : b === queue[i] ? a : null;
      if (next && next !== this.head && !parents.has(next)) {
        parents.set(next, queue[i]); queue.push(next);
      }
    }
    const detached = new Set<Body>([hit]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [body, from] of parents) if (detached.has(from) && !detached.has(body)) {
        detached.add(body); changed = true;
      }
    }
    for (let i = this.revolutes.length - 1; i >= 0; i--) {
      const joint = this.revolutes[i];
      const a = detached.has(joint.getBodyA()), b = detached.has(joint.getBodyB());
      if (!a && !b) continue;
      this.revolutes.splice(i, 1);
      if (a && b) this.detachedJoints.push(joint);
      else this.world.destroyJoint(joint);
    }
    const held = this.ballJoint?.getBodyB();
    const handCut = this.ballJoint && detached.has(this.ballJoint.getBodyA());
    if (handCut) {
      this.world.destroyJoint(this.ballJoint!);
      this.ballJoint = null;
    }
    for (const body of detached) {
      this.bodies.splice(this.bodies.indexOf(body), 1);
      this.detachedBodies.push(body);
      ud(body).e_bodytype = BODYTYPE.DEBRIS;
      ud(body).detachedScale = this.sizeScale;
      body.getFixtureList()!.setFriction(0.45);
      body.setAwake(true);
    }
    // A held ball stays playable even when its serving hand is cut away.
    if (handCut && held) this.takeBall(held);
    return true;
  }

  /** Rebuild the complete skeleton before the next round or match. */
  restoreBody(): void {
    this.releaseImpalement();
    if (!this.injured) return;
    this.endFlip();
    this.world.destroyJoint(this.railV);
    for (const joint of [...this.revolutes, ...this.detachedJoints]) this.world.destroyJoint(joint);
    this.revolutes.length = this.detachedJoints.length = 0;
    this.bodies.length = this.detachedBodies.length = 0;
    for (const def of PARTS) {
      const body = this.part(def.name);
      ud(body).e_bodytype = BODYTYPE.PLAYER;
      delete ud(body).detachedScale;
      body.destroyFixture(body.getFixtureList()!);
      body.createFixture({
        shape: def.shape.kind === 'box' ? Box(toM(def.shape.hw * this.sizeScale), toM(def.shape.hh * this.sizeScale)) : Circle(toM(def.shape.r * this.sizeScale)),
        density: def.density, friction: PLAYER_FRICTION[this.id], restitution: def.restitution,
      });
      body.resetMassData();
      body.setAngularVelocity(0);
      this.bodies.push(body);
    }
    this.controlPart = 'Head';
    this.railAnchorB = Vec2(0, 0);
    this.railReference = 0;
    this.buildRail();
    for (const def of JOINTS) this.revolutes.push(this.makeJoint(def, this.sizeScale, 0));
  }

  private makeJoint(def: JointDef, scale: number, referenceAngle: number): RevoluteJointT {
    const localAnchor = (name: PartName) => {
      const part = PART_DEFS.get(name)!;
      return Vec2(toM((def.dx - part.dx) * scale), toM((def.dy - part.dy) * scale));
    };
    return this.world.createJoint(new RevoluteJoint({
      bodyA: this.part(def.a), bodyB: this.part(def.b),
      localAnchorA: localAnchor(def.a), localAnchorB: localAnchor(def.b),
      enableLimit: true, lowerAngle: def.lower * DEG, upperAngle: def.upper * DEG,
      referenceAngle, enableMotor: false, maxMotorTorque: 0, motorSpeed: 0,
    }))!;
  }

  private buildRail(): void {
    this.railV = this.world.createJoint(new PrismaticJoint({
      bodyA: this.prismBody, bodyB: this.head,
      localAnchorA: this.railAnchorA, localAnchorB: this.railAnchorB,
      localAxisA: Vec2(0, -1), referenceAngle: this.railReference,
      enableLimit: true, lowerTranslation: railLowerFor(this.sizeScale), upperTranslation: RAIL_V_LIMITS.upper,
      enableMotor: false, maxMotorForce: 0, motorSpeed: 0,
    }))!;
  }
  get controlScale(): number { return this.stunFrames > 0 ? STUN.controlScale : 1; }
  private get massFactor(): number { return this.sizeScale * this.sizeScale; }
  /**
   * A shrunken doll's head starts lower, so it gets extra lift to peak at a
   * full-size doll's height. A giant keeps its natural, higher peak.
   */
  private get jumpBoost(): number {
    return this.sizeScale < 1 ? 1 + SIZE.shrunkJumpBoost * (1 - this.sizeScale) : 1;
  }
  /** Height-based checks scale toward the floor with the doll. */
  private scaledFromFloor(px: number): number {
    return FLOOR_TOP_PX - (FLOOR_TOP_PX - px) * this.sizeScale;
  }
  /** turn() and turnComp() push the hips on the ground and the head in the air. */
  get grounded(): boolean {
    return toPx(this.head.getWorldCenter().y) > this.scaledFromFloor(ACTIONS.groundedHeadPx);
  }

  /** Actual floor contact by any attached part; walls, sensors and debris do not count. */
  get touchingGround(): boolean {
    return this.bodies.some(body => {
      for (let edge = body.getContactList(); edge; edge = edge.next) {
        const contact = edge.contact;
        if (edge.other && bodyTypeOf(edge.other) === BODYTYPE.GROUND &&
            contact.isEnabled() && contact.isTouching() &&
            !contact.getFixtureA().isSensor() && !contact.getFixtureB().isSensor()) return true;
      }
      return false;
    });
  }

  get performingAcrobatics(): boolean { return this.flipping || this.mobilityState !== null || this.limpState !== null; }

  /**
   * Set the size the doll grows or shrinks toward. `immediate` snaps instead,
   * which is only safe when the doll is re-stood straight after.
   */
  resizeTo(scale: number, immediate = false): void {
    this.targetScale = scale;
    if (immediate) this.setSizeScale(scale);
  }

  /**
   * One step of easing toward targetScale. Growing in one jump teleports a
   * limb straight through the 2 px net; small steps let the solver push it
   * back out on the correct side.
   */
  tickSize(): void {
    if (this.sizeScale === this.targetScale) return;
    const step = SIZE.stepPerFrame;
    this.setSizeScale(this.sizeScale < this.targetScale
      ? Math.min(this.targetScale, this.sizeScale + step)
      : Math.max(this.targetScale, this.sizeScale - step));
  }

  /** Resize the actual ragdoll fixtures and joint anchors around its feet. */
  setSizeScale(scale: number): void {
    if (scale === this.sizeScale) return;
    const ratio = scale / this.sizeScale;
    const left = this.activePart('FootLeft').getWorldCenter();
    const right = this.activePart('FootRight').getWorldCenter();
    // Keep the rail-mounted head on its horizontal line while the soles keep
    // their height; scaling around the feet in x would pull the head off rail.
    const pivot = Vec2(this.head.getWorldCenter().x, (left.y + right.y) / 2 + toM(11 * this.sizeScale));
    const transform = (p: Vec2Value) => Vec2(pivot.x + (p.x - pivot.x) * ratio, pivot.y + (p.y - pivot.y) * ratio);
    const surviving = JOINTS.filter(def => this.isAttached(def.a) && this.isAttached(def.b));
    const caught = [...this.impaledParts];
    this.releaseImpalement();
    const referenceAngles = surviving.map(def => this.revolutes.find(j => j.getBodyA() === this.part(def.a) && j.getBodyB() === this.part(def.b))!.getReferenceAngle());
    for (const joint of this.revolutes) this.world.destroyJoint(joint);
    this.revolutes.length = 0;

    for (const def of PARTS) {
      if (!this.isAttached(def.name)) continue;
      const body = this.part(def.name);
      const fixture = body.getFixtureList()!;
      body.destroyFixture(fixture);
      const s = scale;
      body.createFixture({
        shape: def.shape.kind === 'box'
          ? Box(toM(def.shape.hw * s), toM(def.shape.hh * s))
          : Circle(toM(def.shape.r * s)),
        density: def.density,
        friction: PLAYER_FRICTION[this.id],
        restitution: def.restitution,
      });
      body.resetMassData();
      body.setTransform(transform(body.getWorldCenter()), body.getAngle());
    }

    // Rebuild only surviving joints; size powers must never reconnect a cut.
    surviving.forEach((def, i) => this.revolutes.push(this.makeJoint(def, scale, referenceAngles[i])));
    if (this.controlPart !== 'Head') {
      this.railAnchorB.mul(ratio);
      if (!this.performingAcrobatics) {
        this.world.destroyJoint(this.railV);
        this.buildRail();
      }
    }
    this.sizeScale = scale;
    for (const name of caught) this.stretchAt(name);
    // Acrobatics use a wheel joint; endFlip() rebuilds the rail at this size.
    if (!this.performingAcrobatics) this.railV.setLimits(railLowerFor(scale), RAIL_V_LIMITS.upper);
    if (this.ballJoint) {
      this.ballJoint.getBodyB().setTransform(this.servingFinger.getWorldCenter(), 0);
    }
  }
  /** The hand that holds the ball: right for player 1, left for player 2. */
  get servingFinger(): Body {
    const preferred: PartName[] = this.id === 1
      ? ['FingerRight', 'FingerLeft', 'HandRight', 'HandLeft', 'ArmRight', 'ArmLeft', 'Tors']
      : ['FingerLeft', 'FingerRight', 'HandLeft', 'HandRight', 'ArmLeft', 'ArmRight', 'Tors'];
    const name = preferred.find(part => this.isAttached(part));
    return name ? this.part(name) : this.head;
  }
  // -------------------------------------------------------------------------
  // §8 Player actions. Exact, in the original's order.
  //
  // Box2D's ApplyImpulse(impulse, point) adds the FULL linear impulse
  // regardless of the point; the point only contributes torque. jump() leans
  // on this.
  // -------------------------------------------------------------------------

  jump(): void {
    if (this.performingAcrobatics) return; // it would interrupt the current action
    const ass = this.ass;
    // Only when the hips are low, i.e. grounded.
    const restHeight = 256 + PART_DEFS.get(this.controlPart)!.dy - 5;
    const jumpThreshold = this.isAttached('Ass') ? ACTIONS.jumpHipsBelowPx : restHeight;
    if (!(ass.getWorldCenter().y > toM(this.scaledFromFloor(jumpThreshold)))) return;

    const head = this.head;
    const d = head === this.tors ? Vec2(0, -1) : Vec2.sub(head.getWorldCenter(), this.tors.getWorldCenter());
    const v = Vec2.mul(norm(d), ACTIONS.jumpLeanImpulse * this.massFactor * this.controlScale * this.jumpStrength);
    // The rail and ragdoll joints absorb much of the extra impulse. A 2x
    // launch impulse produces about 1.5x measured head height.
    const lift = ACTIONS.jumpLift * this.massFactor * this.jumpBoost * (this.power === 'feather' ? 2 : 1) * this.controlScale * this.jumpStrength;

    ass.setLinearVelocity(Vec2(0, 0));
    head.setLinearVelocity(Vec2(0, 0));
    head.applyLinearImpulse(Vec2(0, -lift), head.getWorldCenter(), true);
    // §16.7 — applied to the HEAD, at the fingertips' positions. Not a slip.
    head.applyLinearImpulse(v, this.activePart('FingerLeft').getWorldCenter(), true);
    head.applyLinearImpulse(v, this.activePart('FingerRight').getWorldCenter(), true);
    ass.applyLinearImpulse(Vec2(0, -lift), head.getWorldCenter(), true);
  }

  /**
   * Sideways movement. Zeroing the hips' velocity first and then kicking is
   * what gives the game its twitchy feel (§1.6).
   */
  turn(impulse: Vec2Value): void {
    // Zeroing the hips mid-flip would stop the spin dead.
    if (this.recoilFrames > 0 || this.performingAcrobatics) return;
    const ass = this.ass;
    const head = this.head;
    ass.setLinearVelocity(Vec2(0, 0));
    const boost = this.massFactor * (this.power === 'speed' ? 1.5 : 1) * this.controlScale * this.movementSpeed;
    const moved = Vec2(impulse.x * boost, impulse.y * boost);
    if (this.grounded) {
      ass.applyLinearImpulse(moved, ass.getWorldCenter(), true); // grounded
    } else {
      head.applyLinearImpulse(moved, head.getWorldCenter(), true); // airborne
    }
  }

  /** The AI's softer variant. Note the inverted grounded/airborne branches. */
  turnComp(impulse: Vec2Value): void {
    if (this.recoilFrames > 0 || this.performingAcrobatics) return;
    const ass = this.ass;
    const head = this.head;
    ass.setLinearVelocity(Vec2(0, 0));
    head.setLinearVelocity(Vec2(0, 0));
    const boost = this.massFactor * (this.power === 'speed' ? 1.5 : 1) * this.controlScale * this.movementSpeed;
    const moved = Vec2(impulse.x * boost, impulse.y * boost);
    if (this.grounded) {
      const half = Vec2(moved.x * 0.5, moved.y * 0.5);
      head.applyLinearImpulse(half, head.getWorldCenter(), true);
      ass.applyLinearImpulse(half, ass.getWorldCenter(), true);
    } else {
      ass.applyLinearImpulse(moved, ass.getWorldCenter(), true);
    }
  }

  /** AI only. */
  turnUp(): void {
    const head = this.head;
    if (head.getWorldCenter().y * 30 > ACTIONS.turnUpHeadPx) {
      head.applyLinearImpulse(Vec2(0, -ACTIONS.turnUpImpulse * this.controlScale), head.getWorldCenter(), true);
    }
  }

  turnDown(): void {
    if (this.mobilityState) return;
    const fl = this.activePart('FootLeft');
    const fr = this.activePart('FootRight');
    const impulse = ACTIONS.turnDownImpulse * this.massFactor * this.controlScale;
    fl.applyLinearImpulse(Vec2(0, impulse), fl.getWorldCenter(), true);
    fr.applyLinearImpulse(Vec2(0, impulse), fr.getWorldCenter(), true);
  }

  /** AI only, lean toward a body. Applied twice, identically. */
  turnHands(target: Body): void {
    const head = this.head;
    const d = Vec2.sub(target.getWorldCenter(), head.getWorldCenter());
    const v = Vec2.mul(norm(d), ACTIONS.turnHandsImpulse * this.controlScale);
    head.applyLinearImpulse(v, head.getWorldCenter(), true);
    head.applyLinearImpulse(v, head.getWorldCenter(), true);
  }

  setLinVelZero(): void {
    for (const b of this.bodies) b.setLinearVelocity(Vec2(0, 0));
    this.prismBody.setLinearVelocity(Vec2(0, 0));
  }

  /**
   * A hazard's blow. `dv` is a change of velocity given to every part alike,
   * so the whole doll is thrown with nothing in it stretched; `jolt` is an
   * extra change to the part it landed on, so a leg is swept or the head
   * snaps back. Both in m/s. Steering is locked for `frames` so the throw
   * carries (turn() would zero it); jump and swing stay free.
   * Returns whether it landed.
   */
  knock(dv: Vec2Value, frames: number, part?: Body, jolt?: Vec2Value): boolean {
    for (const b of [...this.bodies, this.prismBody]) {
      const m = b.getMass();
      b.applyLinearImpulse(Vec2(dv.x * m, dv.y * m), b.getWorldCenter(), true);
    }
    if (part && this.bodies.includes(part) && jolt) {
      const m = part.getMass();
      part.applyLinearImpulse(Vec2(jolt.x * m, jolt.y * m), part.getWorldCenter(), true);
    }
    this.blows.add(dv);
    this.recoilFrames = Math.max(this.recoilFrames, frames);
    return true;
  }

  tickRecoil(): void {
    if (this.recoilFrames > 0) this.recoilFrames -= 1;
  }

  stun(): void {
    this.stunFrames = STUN.frames;
  }

  tickStun(): void {
    if (this.stunFrames > 0) this.stunFrames -= 1;
  }

  /** §8 standPlayer(x, y) — the round reset. */
  standPlayer(xPx: number, yPx: number): void {
    this.endFlip();
    this.recoilFrames = 0;
    this.stunFrames = 0;
    this.setLinVelZero();
    for (const p of STAND_POSE) {
      if (!this.isAttached(p.name)) continue;
      const footOffset = 101;
      this.part(p.name).setTransform(Vec2(
        toM(xPx + p.dx * this.sizeScale),
        toM(yPx + footOffset + (p.dy - footOffset) * this.sizeScale),
      ), 0);
    }
    // Deliberately NOT reset: PrismBody's position, and every part's angular
    // velocity. The original leaves both. The rails pull PrismBody back into
    // line within a step or two — it is ~500x lighter than the doll, so the
    // position solver moves it rather than the head.
    this.setLinVelZero();
  }

  // -------------------------------------------------------------------------
  // §8 Holding and serving
  // -------------------------------------------------------------------------

  takeBall(ballBody: Body): void {
    if (ballBody.getJointList() != null) return;
    const hand = this.servingFinger;
    ballBody.setTransform(hand.getWorldCenter(), 0);
    this.ballJoint = this.world.createJoint(
      new RevoluteJoint(
        {
          // Limits are set but NOT enabled — faithful to the original.
          lowerAngle: SERVE.ballJointLower * DEG,
          upperAngle: SERVE.ballJointUpper * DEG,
          enableLimit: false,
        },
        hand,
        ballBody,
        ballBody.getWorldCenter(),
      ),
    ) as RevoluteJointT;
  }

  get holdingJoint(): RevoluteJointT | null {
    return this.ballJoint;
  }

  /** Called when someone else destroys the joint (e.g. the serve clock). */
  forgetBallJoint(): void {
    this.ballJoint = null;
  }

  /**
   * §8 pas() — the serve. Most of it is the hand being flung and hitting the
   * ball; the ball's own impulse is tiny (dv = 7, -5 m/s).
   * Every serve gets the same impulse, regardless of button hold time.
   * Returns true if the serve actually happened.
   */
  pas(ballBody: Body, ballOfPlayer: number, serveCentreM: number): boolean {
    if (ballBody.getJointList() == null || this.ballJoint == null) return false;
    if (ballOfPlayer !== this.id) return false;
    const x = ballBody.getWorldCenter().x;
    // Must still be on your own half.
    if (this.id === 1 && !(x < serveCentreM)) return false;
    if (this.id === 2 && !(x > serveCentreM)) return false;

    const sign = this.id === 1 ? 1 : -1;
    this.world.destroyJoint(this.ballJoint);
    this.ballJoint = null;

    const hand = this.servingFinger;
    hand.applyLinearImpulse(
      Vec2(sign * SERVE.handImpulseX * this.massFactor * this.controlScale, SERVE.handImpulseY * this.massFactor * this.controlScale),
      hand.getWorldCenter(),
      true,
    );
    ballBody.applyLinearImpulse(
      Vec2(sign * SERVE.ballImpulseX * this.controlScale, SERVE.ballImpulseY * this.controlScale),
      ballBody.getWorldCenter(),
      true,
    );
    return true;
  }

  // -------------------------------------------------------------------------
  // Flips, dives and slides — not in the original
  // -------------------------------------------------------------------------

  get flipping(): boolean { return this.flipState !== null; }
  get diving(): boolean { return this.mobilityState?.kind === 'dive'; }
  get sliding(): boolean { return this.mobilityState?.kind === 'slide'; }
  /** Knocked down: no controls until the doll is back on its feet. */
  get limp(): boolean { return this.limpState !== null; }

  /**
   * Let go of the rail, so the doll tumbles and falls over like a true
   * ragdoll for `frames`, then climbs back to its feet. Unused by the classic
   * rules.
   */
  goLimp(frames: number): void {
    if (this.limpState) {
      this.limpState.frames = Math.max(this.limpState.frames, frames);
      this.limpState.rising = 0;
      this.limpState.joint.setMaxMotorTorque(0);
      return;
    }
    this.endFlip();
    this.limpState = { joint: this.releaseRotation(0, 0), frames, rising: 0 };
  }

  private tickLimp(): void {
    const limp = this.limpState!;
    if (limp.frames > 0) {
      limp.frames -= 1;
      return;
    }
    // Turn upright and lift the head to standing height before the rail returns.
    limp.rising += 1;
    const error = this.railReference - (this.head.getAngle() - this.prismBody.getAngle());
    const turn = Math.atan2(Math.sin(error), Math.cos(error));
    const standing = toPx(this.prismBody.getPosition().y + this.railAnchorA.y - railLowerFor(this.sizeScale) - this.railAnchorB.y);
    const below = toPx(this.head.getWorldCenter().y) - standing;
    if ((Math.abs(turn) < 0.15 && below < 6) || limp.rising >= LIMP.maxRiseFrames) {
      this.endFlip();
      return;
    }
    limp.joint.setMaxMotorTorque(FLIP.maxMotorTorque * this.massFactor * this.massFactor);
    limp.joint.setMotorSpeed(Math.max(-DIVE.maxSpin, Math.min(DIVE.maxSpin, turn * DIVE.turnGain)));
    const lift = Vec2(0, -Math.min(LIMP.riseSpeed, Math.max(0, below) * 0.12));
    for (const body of [this.head, this.tors]) body.setLinearVelocity(Vec2(body.getLinearVelocity().x * 0.8, lift.y));
  }

  /** Release the head's rotation while retaining both players' court boundaries. */
  private releaseRotation(speed: number, torque: number = FLIP.maxMotorTorque): WheelJoint {
    this.world.destroyJoint(this.railV);
    const joint = this.world.createJoint(new WheelJoint({
      bodyA: this.prismBody, bodyB: this.head,
      localAnchorA: this.railAnchorA, localAnchorB: this.railAnchorB,
      localAxisA: Vec2(0, -1), frequencyHz: 0,
      enableMotor: true,
      maxMotorTorque: torque * this.massFactor * this.massFactor,
      motorSpeed: speed,
    }))!;
    // Unsprung Planck wheels still read these otherwise uninitialized terms.
    Object.assign(joint, { m_sAx: 0, m_sBx: 0 });
    return joint;
  }

  /** Launch toward the ball with both arms reaching forward and the legs trailing. */
  dive(target: Vec2Value): boolean {
    const dx = target.x - this.head.getWorldCenter().x;
    const dir: 1 | -1 = dx === 0 ? (this.id === 1 ? 1 : -1) : dx > 0 ? 1 : -1;
    return this.startMobility('dive', dir);
  }

  /** Lead with the feet in the requested direction, with the torso leaning back. */
  slide(direction: 1 | -1): boolean {
    return this.startMobility('slide', direction);
  }

  private startMobility(kind: 'dive' | 'slide', dir: 1 | -1): boolean {
    if (this.performingAcrobatics) return false;
    const tuning = kind === 'dive' ? DIVE : SLIDE;
    const spin = dir * tuning.maxSpin * (kind === 'slide' ? -1 : 1);
    const joint = this.releaseRotation(spin, tuning.maxMotorTorque);
    this.mobilityState = { kind, joint, dir, frames: 0 };
    const vx = dir * tuning.forwardSpeed * Math.sqrt(this.sizeScale) * this.controlScale * this.movementSpeed;
    const vy = -tuning.lift * Math.sqrt(this.sizeScale) * this.controlScale;
    const center = Vec2(0, 0);
    const mass = this.mass;
    for (const body of this.bodies) center.add(Vec2.mul(body.getWorldCenter(), body.getMass() / mass));
    for (const body of this.bodies) {
      const position = body.getWorldCenter();
      body.setLinearVelocity(Vec2(vx - spin * (position.y - center.y), vy + spin * (position.x - center.x)));
      body.setAngularVelocity(spin);
    }
    this.prismBody.setLinearVelocity(Vec2(vx, 0));
    this.poseMobility();
    return true;
  }

  private poseMobility(): void {
    const tuning = this.sliding ? SLIDE : DIVE;
    for (const joint of this.revolutes) {
      const arm = ud(joint.getBodyA()).part;
      const shoulder = ud(joint.getBodyB()).part === 'Tors';
      const target = shoulder && arm === 'ArmRight' ? joint.getUpperLimit()
        : shoulder && arm === 'ArmLeft' ? joint.getLowerLimit() : 0;
      joint.enableMotor(true);
      joint.setMaxMotorTorque(tuning.poseTorque * this.massFactor * this.massFactor);
      joint.setMotorSpeed(Math.max(-tuning.maxSpin, Math.min(tuning.maxSpin,
        (target - joint.getJointAngle()) * tuning.turnGain)));
    }
  }

  private tickMobility(): void {
    const movement = this.mobilityState!;
    const tuning = movement.kind === 'dive' ? DIVE : SLIDE;
    movement.frames++;
    const recovering = movement.frames > tuning.reachFrames;
    const lean = movement.dir * tuning.angle * (movement.kind === 'slide' ? -1 : 1);
    const target = this.railReference + (recovering ? 0 : lean);
    const error = target - (this.head.getAngle() - this.prismBody.getAngle());
    if (movement.frames >= tuning.maxFrames || (recovering && Math.abs(error) < FLIP.settleRad)) {
      this.endFlip();
      return;
    }
    movement.joint.setMotorSpeed(Math.max(-tuning.maxSpin, Math.min(tuning.maxSpin, error * tuning.turnGain)));
    this.poseMobility();
  }

  /** How far round the flip is, 0..1, or 0 when not flipping. */
  get flipProgress(): number {
    const f = this.flipState;
    return f ? clamp01(this.flipTurned(f) / TURN) : 0;
  }

  /**
   * Where the feet will come down: in front of and above the head. A
   * charging flip draws a nearby ball toward it.
   */
  get kickPoint(): Vec2 {
    const h = this.head.getWorldCenter();
    const sign = this.id === 1 ? 1 : -1;
    return Vec2(h.x + sign * toM(FLIP.kickAheadPx * this.sizeScale), h.y - toM(FLIP.kickAbovePx * this.sizeScale));
  }

  /** The legs: what a flip strikes with. */
  isStrikingPart(part: PartName): boolean {
    return this.isAttached(part) && (FLIP.strikingParts as readonly PartName[]).includes(part);
  }

  /**
   * The rally attack: a front flip toward the opponent. The doll lunges at
   * the net and turns once, feet coming over the top and down in front. The head's rail forbids rotation, so it is
   * swapped for a wheel joint on the same line — the head still slides along
   * it and still drags the horizontal rail, but may now turn — whose motor
   * keeps the spin going. The whole doll is set spinning about its centre of
   * mass as one rigid body, so no joint is wrenched at take-off. Returns
   * false if a flip is already under way.
   */
  flip(): boolean {
    if (this.performingAcrobatics) return false;
    // A front flip toward the opponent: player 1 faces +x, so it turns clockwise.
    const forward = this.id === 1 ? 1 : -1;
    const dir: 1 | -1 = forward;
    const head = this.head;
    const joint = this.releaseRotation(dir * FLIP.spin);
    this.flipState = { joint, startAngle: head.getAngle() - this.prismBody.getAngle(), dir, frames: 0 };

    let mass = 0;
    let cx = 0, cy = 0, vx = 0, vy = 0;
    for (const b of this.bodies) {
      const m = b.getMass();
      const p = b.getWorldCenter();
      const v = b.getLinearVelocity();
      mass += m; cx += m * p.x; cy += m * p.y; vx += m * v.x; vy += m * v.y;
    }
    cx /= mass; cy /= mass; vx /= mass; vy /= mass;
    const w = dir * FLIP.spin;
    const lift = FLIP.lift * Math.sqrt(this.sizeScale) * this.jumpBoost;
    const up = Math.min(vy, 0) - lift;
    const ahead = forward * FLIP.forwardSpeed * Math.sqrt(this.sizeScale);
    vx = forward * Math.max(vx * forward, 0) + ahead;
    for (const b of this.bodies) {
      const p = b.getWorldCenter();
      b.setLinearVelocity(Vec2(vx - w * (p.y - cy), up + w * (p.x - cx)));
      b.setAngularVelocity(w);
    }
    this.prismBody.setLinearVelocity(Vec2(vx, 0));
    return true;
  }

  private flipTurned(f: NonNullable<Player['flipState']>): number {
    return (this.head.getAngle() - this.prismBody.getAngle() - f.startAngle) * f.dir;
  }

  /** Once per frame: finish the current move, then lock the rail. */
  tickFlip(): void {
    if (this.limpState) {
      this.tickLimp();
      return;
    }
    if (this.mobilityState) {
      this.tickMobility();
      return;
    }
    const f = this.flipState;
    if (!f) return;
    f.frames += 1;
    const left = TURN - this.flipTurned(f);
    if (left <= FLIP.settleRad || f.frames >= FLIP.maxFrames) {
      this.endFlip();
      return;
    }
    f.joint.setMotorSpeed(f.dir * Math.min(FLIP.spin, Math.max(FLIP.minSpin, left * FLIP.easeGain)));
  }

  /**
   * Put the prismatic rail back. Every part's angle is wound back by the
   * whole turns it made, which leaves every joint angle unchanged, so the
   * rebuilt rail sees an upright head and only trims what is left over.
   */
  endFlip(): void {
    const wasMobilityMove = this.mobilityState !== null || this.limpState !== null;
    const f = this.flipState ?? this.mobilityState ?? this.limpState;
    if (!f) return;
    this.world.destroyJoint(f.joint);
    this.flipState = null;
    this.mobilityState = null;
    this.limpState = null;
    if (wasMobilityMove) for (const joint of this.revolutes) {
      joint.enableMotor(false);
      joint.setMotorSpeed(0);
      joint.setMaxMotorTorque(0);
    }
    const head = this.head;
    this.stopSpin();
    // Wind back the whole turns, and turn the doll rigidly about the head by
    // whatever is left over, so the rail starts with nothing to correct.
    const off = head.getAngle() - this.prismBody.getAngle() - this.railReference;
    const turns = Math.round(off / TURN);
    const residual = off - turns * TURN;
    const pivot = head.getWorldCenter().clone();
    const c = Math.cos(-residual);
    const sn = Math.sin(-residual);
    for (const b of this.bodies) {
      const p = b.getPosition();
      const dx = p.x - pivot.x;
      const dy = p.y - pivot.y;
      b.setTransform(Vec2(pivot.x + c * dx - sn * dy, pivot.y + sn * dx + c * dy), b.getAngle() - turns * TURN - residual);
    }
    if (wasMobilityMove) {
      // Recovery must not place a trailing leg through the floor.
      let bottom = -Infinity;
      for (const body of this.bodies) {
        const def = PART_DEFS.get(ud(body).part!)!;
        const a = body.getAngle();
        const extent = def.shape.kind === 'circle' ? def.shape.r
          : Math.abs(Math.sin(a)) * def.shape.hw + Math.abs(Math.cos(a)) * def.shape.hh;
        bottom = Math.max(bottom, toPx(body.getPosition().y) + extent * this.sizeScale);
      }
      const shift = toM(Math.min(0, FLOOR_TOP_PX - bottom));
      for (const body of this.bodies) {
        const position = body.getPosition();
        body.setTransform(Vec2(position.x, position.y + shift), body.getAngle());
      }
    }
    this.railV = this.world.createJoint(new PrismaticJoint({
      bodyA: this.prismBody,
      bodyB: head,
      localAnchorA: this.railAnchorA,
      localAnchorB: this.railAnchorB,
      localAxisA: Vec2(0, -1),
      referenceAngle: this.railReference,
      enableLimit: true,
      lowerTranslation: railLowerFor(this.sizeScale),
      upperTranslation: RAIL_V_LIMITS.upper,
      enableMotor: false,
      maxMotorForce: 0,
      motorSpeed: 0,
    }))!;
  }

  /**
   * Take the doll's spin about its centre of mass out of every part, keeping
   * its flight. Otherwise the torso carries on round after the head has
   * landed upright and wrenches it against the rail.
   */
  private stopSpin(): void {
    let mass = 0;
    let cx = 0, cy = 0, vx = 0, vy = 0;
    for (const b of this.bodies) {
      const m = b.getMass();
      const p = b.getWorldCenter();
      const v = b.getLinearVelocity();
      mass += m; cx += m * p.x; cy += m * p.y; vx += m * v.x; vy += m * v.y;
    }
    cx /= mass; cy /= mass; vx /= mass; vy /= mass;
    let momentum = 0;
    let inertia = 0;
    for (const b of this.bodies) {
      const m = b.getMass();
      const p = b.getWorldCenter();
      const v = b.getLinearVelocity();
      const rx = p.x - cx;
      const ry = p.y - cy;
      momentum += m * (rx * (v.y - vy) - ry * (v.x - vx)) + b.getInertia() * b.getAngularVelocity();
      inertia += m * (rx * rx + ry * ry) + b.getInertia();
    }
    const w = momentum / inertia;
    for (const b of this.bodies) {
      const p = b.getWorldCenter();
      const v = b.getLinearVelocity();
      b.setLinearVelocity(Vec2(v.x + w * (p.y - cy), v.y - w * (p.x - cx)));
      b.setAngularVelocity(b.getAngularVelocity() - w);
    }
  }

  /**
   * Not in the original, and never called for a serve charge — only while
   * charging a flip. Called every held frame with the 0..1 charge fraction:
   * the doll tucks, drawing its feet up and back as the power builds.
   */
  windUp(power: number): void {
    if (this.performingAcrobatics) return;
    const back = this.id === 1 ? -1 : 1;
    // Scaled with the limb's mass, so a giant's or tiny's legs tuck as far.
    const k = clamp01(power) * this.massFactor * this.controlScale;
    for (const name of ['FootLeft', 'FootRight'] as const) {
      if (!this.isAttached(name)) continue;
      const foot = this.part(name);
      foot.applyLinearImpulse(Vec2(back * WINDUP.footImpulseX * k, -WINDUP.footImpulseY * k), foot.getWorldCenter(), true);
    }
  }
}

export const spawnFor = (id: PlayerId) => (id === 1 ? SPAWN_P1_PX : SPAWN_P2_PX);
