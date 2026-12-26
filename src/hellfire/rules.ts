import { FPS, type PartName } from '../sim/constants';
import type { PlayerId } from '../sim/player';

/**
 * Hellfire's rules, on top of the classic court and physics. Every rally
 * heats the ball: the longer it lives, the more the point is worth and the
 * harder it goes off. Touches build fury, and a full meter buys one super.
 */

export type HeatLevel = 0 | 1 | 2 | 3;

export interface HeatStage {
  name: string;
  /** Rally heat needed to reach this stage. */
  from: number;
  /** Points for winning the rally at this stage. */
  value: number;
  /** The whole match runs this much faster. */
  tempo: number;
  /** Speed the blast throws a doll at point blank, m/s. */
  blast: number;
}

export const HEAT: readonly HeatStage[] = [
  { name: 'Cold', from: 0, value: 1, tempo: 1, blast: 9 },
  { name: 'Ember', from: 2, value: 1, tempo: 1.04, blast: 11 },
  { name: 'Blaze', from: 5, value: 2, tempo: 1.08, blast: 13.5 },
  { name: 'Hellfire', from: 9, value: 3, tempo: 1.12, blast: 16 },
];

/** Rally heat: one for each time the ball changes hands, more for a kick. */
export const HEAT_GAIN = { volley: 1, kick: 1, clash: 3, super: 3 } as const;

export const heatLevelFor = (heat: number): HeatLevel =>
  (HEAT.filter(stage => heat >= stage.from).length - 1) as HeatLevel;

export const FURY = {
  full: 100,
  touch: 7,
  /** A touch made in a dive or a slide. */
  save: 16,
  kick: 14,
  clash: 20,
  /** Kicking the opponent off their feet. */
  knockdown: 12,
  /** The side that loses a point gets most of the comeback. */
  lostPoint: 24,
  wonPoint: 6,
  /** Surviving the opponent's super. */
  block: 35,
} as const;

/** Flips are the heart of Hellfire, so they come back quickly. */
export const FLIP_COOLDOWN_FRAMES = 5 * FPS;

export type SuperId = 'meteor' | 'phantom';
export const SUPERS: Record<PlayerId, { id: SuperId; name: string; blurb: string }> = {
  1: { id: 'meteor', name: 'Meteor', blurb: 'A burning ball, straight down. Blocking it costs an arm.' },
  2: { id: 'phantom', name: 'Phantom', blurb: 'Three balls come over. Only one is real.' },
};

export const SUPER = {
  /** The ball must be this close to the kick to be caught by it, px. */
  reachPx: 190,
  /** The legs come through the ball at this fraction of the flip. */
  connectAt: 0.3,
  /** Everything holds still on the hit, frames. */
  hitStopFrames: 13,
  /** While a full-fury flip winds up, time crawls and the ball is dragged in. */
  windupTimeScale: 0.32,
  gripAccel: 120,
  /** Flight time to the floor, frames, and the ghosts' spread around it. */
  flightFrames: { meteor: 17, phantom: 38 },
  ghostSpreadFrames: 4,
  /** The attacker's own limbs stay out of the ball's way this long, frames. */
  clearFrames: 12,
  /** Clearance above the spike, px. */
  netClearancePx: 14,
  /** Landing spots, px beyond the net: short, middle, deep. */
  lanesPx: [95, 270, 480],
  /** Gives the ball back to ordinary physics after this long, frames. */
  maxFrames: 80,
  /** How far off the CPU reads the real ball among the ghosts, m/s. */
  misreadMs: { meteor: 9, phantom: 7 },
  /** What blocking a meteor does to the blocker. */
  block: { throwX: 8, throwY: -6, limpFrames: 24, popX: 1.4, popY: -14.5 },
} as const;

/**
 * An ordinary kick is a spike: flat, fast and aimed, not a lob. More charge
 * makes it faster, and the movement keys pick a deep or a short landing.
 */
export const SPIKE = {
  slowFrames: 36,
  fastFrames: 23,
  /** Chance per possession that a CPU goes for one: base, plus this per level. */
  cpuChance: 0.2,
  cpuChancePerLevel: 0.09,
} as const;

/** Blocking a meteor with one of these costs the arm it belongs to. */
export const TORN_BY_METEOR: ReadonlySet<PartName> = new Set<PartName>([
  'ArmLeft', 'ArmRight', 'HandLeft', 'HandRight', 'FingerLeft', 'FingerRight',
]);

export const KNOCKDOWN = {
  limpFrames: 16,
  throwX: 5,
  throwY: -5,
  /** A doll that was just floored cannot be floored again for this long, frames. */
  guardFrames: 5 * FPS,
} as const;

export const BLAST = {
  /** Reach of a point's explosion, px. The losing doll always goes flying. */
  radiusPx: 420,
  hitStopFrames: 5,
  /** Slow motion first, then the ragdolls get to fall, physics seconds a frame. */
  slowFrames: 20,
  slowStep: 0.0065,
  rampFrames: 22,
  fullStep: 0.03,
  /** The last point of a match: extra time to watch, frames. */
  finaleFrames: 66,
} as const;

/** A hot ball about to be saved or lost slows time for a heartbeat. */
export const CLUTCH = {
  fromLevel: 2 as HeatLevel,
  heightPx: 100,
  reachPx: 130,
  timeScale: 0.45,
  frames: 9,
} as const;

/** Bats bring powers twice as often. */
export const BAT_INTERVAL_SCALE = 0.55;

/** Everything that just happened, for the picture and the sound. World px. */
export type HellfireEvent =
  | { type: 'touch'; id: PlayerId; x: number; y: number; speed: number; save: boolean }
  | { type: 'volley'; id: PlayerId; count: number }
  | { type: 'heat'; level: HeatLevel }
  | { type: 'kick'; id: PlayerId; x: number; y: number; power: number }
  | { type: 'clash'; x: number; y: number }
  | { type: 'knockdown'; id: PlayerId; x: number; y: number }
  | { type: 'fury'; id: PlayerId }
  | { type: 'super'; id: PlayerId; kind: SuperId; x: number; y: number }
  | { type: 'ghost'; x: number; y: number }
  | { type: 'block'; id: PlayerId; kind: SuperId; x: number; y: number; torn: boolean }
  | { type: 'clutch' }
  | { type: 'blast'; winner: PlayerId; x: number; y: number; value: number; level: HeatLevel; superKind: SuperId | null; finale: boolean }
  | { type: 'round'; matchPoint: PlayerId | 0 };
