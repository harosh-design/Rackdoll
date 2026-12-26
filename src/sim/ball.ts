import { Circle, Vec2, type Body, type World } from 'planck';
import { BALL, BODYTYPE, COLLISION, SPAWN_BALL_PX, toM } from './constants';
import type { BodyUserData } from './types';

/** §9 Ball. */
export class Ball {
  readonly body: Body;
  /** 0 while in flight, otherwise the id of whoever holds it. */
  ballOfPlayer: 0 | 1 | 2 = 0;
  readonly radiusPx: number;
  /** Speed limits, m/s. Only editions with faster shots raise them. */
  maxVx: number = BALL.maxVx;
  maxVy: number = BALL.maxVy;

  constructor(world: World, xPx = SPAWN_BALL_PX.x, yPx = SPAWN_BALL_PX.y) {
    this.radiusPx = BALL.radiusPx;
    this.body = world.createBody({
      type: 'dynamic',
      position: Vec2(toM(xPx), toM(yPx)),
      angularDamping: 0,
      linearDamping: 0,
      // §16.9 — restitution 1 at up to 20 m/s tunnels without CCD.
      bullet: true,
    });
    this.body.createFixture({
      shape: Circle(toM(this.radiusPx)),
      density: BALL.density,
      friction: BALL.friction, // the contact listener identifies the ball by this
      restitution: BALL.restitution,
      filterCategoryBits: COLLISION.BALL,
    });
    // §16.3 — explicit, after CreateShape, overriding the density.
    this.body.setMassData({
      mass: BALL.mass,
      center: Vec2(0, 0),
      I: BALL.inertia,
    });
    this.body.setUserData({ e_bodytype: BODYTYPE.BALL, sprite: 'Ball' } as BodyUserData);
  }

  /** Preserve the original mass/inertia ratio while tuning the ball. */
  setMass(mass: number): void {
    const inertia = BALL.inertia * (mass / BALL.mass);
    if (this.body.getMass() === mass && this.body.getInertia() === inertia) return;
    this.body.setMassData({ mass, center: Vec2(0, 0), I: inertia });
  }

  /** §9 — run LAST in every frame. Four independent clamps. */
  update(): void {
    const v = this.body.getLinearVelocity();
    let { x, y } = v;
    if (y > this.maxVy) y = this.maxVy;
    if (y < -this.maxVy) y = -this.maxVy;
    if (x > this.maxVx) x = this.maxVx;
    if (x < -this.maxVx) x = -this.maxVx;
    if (x !== v.x || y !== v.y) this.body.setLinearVelocity(Vec2(x, y));
  }

  get position(): Vec2 { return this.body.getWorldCenter(); }
  get velocity(): Vec2 { return this.body.getLinearVelocity(); }
  get held(): boolean { return this.body.getJointList() != null; }

  reset(xPx = SPAWN_BALL_PX.x, yPx = SPAWN_BALL_PX.y): void {
    this.body.setTransform(Vec2(toM(xPx), toM(yPx)), 0);
    this.body.setLinearVelocity(Vec2(0, 0));
    this.body.setAngularVelocity(0);
    this.ballOfPlayer = 0;
    this.body.setGravityScale(1);
  }
}
