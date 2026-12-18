/**
 * Mathematical utilities, world constants, terrain heightmap, and procedural wind field.
 * World coordinate system: 1200 x 760 logical units (100 units = 1 meter).
 */

export const WORLD = {
  WIDTH: 1200,
  HEIGHT: 760,
  PIXELS_PER_METER: 100,
  ROOT_X: 600,
  BASE_GROUND_Y: 668,
};

/**
 * Mulberry32 deterministic PRNG for reproducible organic tree generation.
 */
export function createRNG(seed = 42197) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Wrap angle into (-PI, PI].
 */
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Closest point on segment AB to point P.
 * Returns { x, y, t, distSq, dist, nx, ny } where (nx, ny) points from segment to P.
 */
export function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = 0;
  if (lenSq > 1e-8) {
    t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  }
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  const distSq = dx * dx + dy * dy;
  const dist = Math.sqrt(distSq);
  let nx = 0;
  let ny = -1;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  } else if (lenSq > 1e-8) {
    const invL = 1 / Math.sqrt(lenSq);
    nx = -aby * invL;
    ny = abx * invL;
  }
  return { x: cx, y: cy, t, distSq, dist, nx, ny };
}

/**
 * Gently rolling meadow terrain heightmap (y increases downward).
 * Creates a natural slight mound around the apple tree roots so fallen apples
 * roll gently down slight slopes and settle organically in hollows.
 */
export function getGroundY(x) {
  const dx = x - WORLD.ROOT_X;
  // Subtle root mound centered at the trunk + gentle rolling orchard meadow
  const mound = -12 * Math.exp(-(dx * dx) / (155 * 155));
  const undulation =
    Math.sin(x * 0.0048 + 0.4) * 7.5 +
    Math.sin(x * 0.0115 - 1.2) * 3.2;
  return WORLD.BASE_GROUND_Y + mound + undulation;
}

/**
 * Unit surface normal pointing upward from the meadow ground at position x.
 */
export function getGroundNormal(x) {
  const eps = 2.0;
  const slope = (getGroundY(x + eps) - getGroundY(x - eps)) / (2 * eps);
  const invLen = 1 / Math.sqrt(1 + slope * slope);
  // Tangent is (1, slope); upward normal is (slope, -1) normalized
  return { nx: slope * invLen, ny: -1 * invLen, slope };
}

/**
 * Multi-octave smooth ambient wind velocity at world position (x, y) and time t.
 * Returns { vx, vy } in world units/second equivalent wind speed.
 */
export function sampleAmbientWind(x, y, time, windStrength) {
  if (windStrength <= 0.001) return { vx: 0, vy: 0 };

  // Traveling wave across the orchard + local eddy turbulence
  const wave1 = Math.sin(time * 1.15 - x * 0.0055 + y * 0.002);
  const wave2 = Math.sin(time * 2.45 - x * 0.012 - y * 0.004) * 0.45;
  const wave3 = Math.cos(time * 0.48 - x * 0.0022) * 0.6;
  const gustEnvelope = 0.65 + 0.35 * Math.sin(time * 0.37 + 0.9);

  // Wind increases gently with height above ground (atmospheric boundary layer)
  const heightAboveGround = Math.max(0, WORLD.BASE_GROUND_Y - y);
  const heightFactor = 0.45 + 0.55 * clamp(heightAboveGround / 380, 0, 1.25);

  const baseSpeed = windStrength * 340 * heightFactor;
  const vx = baseSpeed * (0.72 * gustEnvelope + 0.38 * wave1 + 0.18 * wave2 + 0.18 * wave3);
  const vy = baseSpeed * 0.16 * (Math.cos(time * 1.9 - x * 0.009) + 0.5 * wave2);

  return { vx, vy };
}
