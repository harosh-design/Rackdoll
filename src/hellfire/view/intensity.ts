/**
 * How loud the picture is. Every value scales one kind of effect: 0 turns it
 * off, 1 is everything at once. Keep these low enough that the ball and the two
 * dolls are always the first thing you see.
 */
export const INTENSITY = {
  /** Sparks thrown by hits and blasts. */
  sparks: 0.5,
  /** Licks of flame in explosions and supers. */
  flames: 0.6,
  /** Size of the explosion's fireball and rings. */
  blast: 0.85,
  smoke: 0.6,
  /** Embers drifting up during a rally. */
  embers: 0.22,
  /** Glowing cracks in the floor. */
  lava: 0.55,
  /** Camera rattle, and the shove that goes with a blow. */
  shake: 0.3,
  punch: 0.25,
  /** Shock waves and hot air bending the picture. */
  warp: 0.4,
  /** Colour fringes at the edges of the lens. */
  fringe: 0.25,
  flash: 0.4,
  /** How far the arena turns red as a rally heats up. */
  mood: 0.6,
} as const;
