/**
 * Coupled physical entities for the apple tree ecosystem:
 * - Apples with real 2-way XPBD stem constraints, tension/fatigue snapping,
 *   branch/apple/ground collisions, and meadow rolling.
 * - Hundreds of individual botanical leaves with spring flutter, shockwave/projectile
 *   detachment, and aerodynamic lift/drag glide physics.
 * - Launchable projectiles (river stone, rubber ball, heavy log, pinecone cluster)
 *   with exact mass-weighted impulse transfer to branches, apples, and foliage.
 * - Organic impact particles, shockwave rings, and wind ribbons.
 */

import {
  WORLD,
  createRNG,
  clamp,
  wrapAngle,
  closestPointOnSegment,
  getGroundY,
  getGroundNormal,
} from './math.js';

export const PROJECTILE_TYPES = {
  stone: {
    id: 'stone',
    label: 'Sasso',
    mass: 2.4,
    radius: 13,
    restitution: 0.28,
    friction: 0.52,
    count: 1,
    color: '#7a756c',
    highlight: '#b5afa4',
  },
  ball: {
    id: 'ball',
    label: 'Palla Elastica',
    mass: 1.35,
    radius: 15,
    restitution: 0.85,
    friction: 0.20,
    count: 1,
    color: '#d9534f',
    highlight: '#ff9a96',
  },
  log: {
    id: 'log',
    label: 'Ceppo Pesante',
    mass: 9.2,
    radius: 21,
    restitution: 0.20,
    friction: 0.62,
    count: 1,
    color: '#6b472b',
    highlight: '#a6764c',
  },
  pinecone: {
    id: 'pinecone',
    label: 'Pigne (×3)',
    mass: 0.8,
    radius: 9.5,
    restitution: 0.44,
    friction: 0.42,
    count: 3,
    color: '#7d5333',
    highlight: '#b8885e',
  },
};

export class EntityWorld {
  constructor(tree, audio) {
    this.tree = tree;
    this.audio = audio;

    this.apples = [];
    this.leaves = [];
    this.projectiles = [];
    this.particles = [];
    this.windRibbons = [];

    // Cached leaf count per tree node (for aerodynamic wind sail area)
    this.leafCountByNode = new Int32Array(tree.nodes.length);

    // Counters for HUD telemetry
    this.stats = {
      applesAttached: 0,
      applesFallen: 0,
      leavesAttached: 0,
      leavesFallen: 0,
      totalImpacts: 0,
    };

    this.populateFoliageAndFruit(tree.seed + 101);
  }

  /**
   * Populate rich layered leaves and ripe apples across the apple tree canopy.
   */
  populateFoliageAndFruit(seed = 42300) {
    const rng = createRNG(seed);
    const tree = this.tree;
    this.apples = [];
    this.leaves = [];
    this.leafCountByNode = new Int32Array(tree.nodes.length);

    // --- 1. LEAVES (~520 crisp individual botanical leaves along secondary & twig segments) ---
    for (let s = 0; s < tree.segments.length; s++) {
      const seg = tree.segments[s];
      if (seg.depth < 2) continue;

      const countForSeg = seg.depth === 3 ? 2 + Math.floor(rng() * 3) : 2 + Math.floor(rng() * 2);
      const p = tree.nodes[seg.parentId];
      const c = tree.nodes[seg.nodeId];
      const segAngle = Math.atan2(c.y - p.y, c.x - p.x);

      for (let k = 0; k < countForSeg; k++) {
        const t = 0.12 + rng() * 0.96;
        const side = rng() < 0.5 ? -1 : 1;
        const offsetDist = (seg.r0 + (seg.r1 - seg.r0) * t) + 3 + rng() * 16;
        const offsetAngle = side * (0.62 + rng() * 1.18);
        const ax = p.x + (c.x - p.x) * t + Math.cos(segAngle + offsetAngle) * offsetDist;
        const ay = p.y + (c.y - p.y) * t + Math.sin(segAngle + offsetAngle) * offsetDist;

        // Sunlit warm-green on upper/right leaves, deeper emerald/olive in interior
        const heightNorm = clamp((520 - ay) / 340, 0, 1);
        const sunBias = clamp((ax - 350) / 500, 0, 1);
        const hue = 86 + rng() * 32 - sunBias * 8;
        const sat = 44 + rng() * 22 + heightNorm * 10;
        const light = 25 + heightNorm * 19 + sunBias * 7 + (rng() - 0.5) * 10;
        const layer = rng() < 0.42 ? 0 : 1; // 0 = behind branches, 1 = in front

        this.leaves.push({
          attached: true,
          settled: false,
          segIndex: s,
          nodeId: seg.nodeId,
          segT: clamp(t, 0, 1),
          offsetDist,
          offsetAngle,
          localRestAngle: offsetAngle + (rng() - 0.5) * 0.45,
          x: ax,
          y: ay,
          vx: 0,
          vy: 0,
          angle: segAngle + offsetAngle,
          omega: 0,
          size: 11.5 + rng() * 8.5,
          aspect: 0.48 + rng() * 0.16,
          layer,
          hue,
          sat,
          light: layer === 0 ? light - 7 : light,
          // Petiole strength varies widely so gusts shed a handful, hits shed local bursts
          detachAccel: 2600 + rng() * 6800,
          flutterPhase: rng() * Math.PI * 2,
          flutterFreq: 3.4 + rng() * 2.8,
          ageOnGround: 0,
          alpha: 1,
        });
      }
    }

    // --- 2. APPLES (~34 apples spaced naturally across outer branches & twigs) ---
    const candidateSegs = tree.segments.filter((seg) => seg.depth >= 2);
    // Shuffle deterministically
    for (let i = candidateSegs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [candidateSegs[i], candidateSegs[j]] = [candidateSegs[j], candidateSegs[i]];
    }

    const targetApples = 34;
    for (const seg of candidateSegs) {
      if (this.apples.length >= targetApples) break;
      const t = 0.45 + rng() * 0.5;
      const pt = tree.getSegmentPoint(seg.index, t);

      // Enforce natural orchard spacing so apples don't overlap on spawn
      let tooClose = false;
      for (const existing of this.apples) {
        const dx = existing.x - pt.x;
        const dy = existing.y - (pt.y + 15);
        if (dx * dx + dy * dy < 34 * 34) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const radius = 9.8 + rng() * 2.8;
      // Mass proportional to volume (~0.24 - 0.38 kg)
      const mass = 0.26 * Math.pow(radius / 10.8, 3);
      const ripeness = 0.38 + rng() * 0.62; // riper apples are deeper crimson & snap slightly easier
      const stemLength = 11 + rng() * 5;

      // Color variety: honeycrisp crimson, blush rose-gold, crisp orchard red-green
      const isGoldenBlush = rng() < 0.22;
      const ax = pt.x + (rng() - 0.5) * 4;
      const ay = pt.y + stemLength + radius * 0.72;

      this.apples.push({
        id: this.apples.length,
        attached: true,
        segIndex: seg.index,
        segT: t,
        stemLength,
        x: ax,
        y: ay,
        prevX: ax,
        prevY: ay,
        vx: 0,
        vy: 0,
        angle: (rng() - 0.5) * 0.16,
        omega: 0,
        radius,
        mass,
        invMass: 1 / mass,
        ripeness,
        isGoldenBlush,
        hasLeaf: rng() < 0.55,
        leafSide: rng() < 0.5 ? -1 : 1,
        // Stem breaking tension threshold in sim-force units (resting weight is ~mass * 981)
        // Natural range (~2.2x to 3.9x resting weight): rock-solid at rest, progressive drop on shocks!
        baseBreakForce: mass * 981 * (4.35 - ripeness * 2.15),
        tension: 0,
        tensionSmooth: 0,
        tensionRatio: 0,
        fatigue: 0,
        detachedTime: 0,
        ignoreSegIndex: -1,
        bruise: 0,
      });
    }

    this._recountTelemetry();
  }

  /**
   * Regrow missing apples & leaves without resetting the tree's current momentum.
   */
  regrowAll() {
    this.populateFoliageAndFruit(this.tree.seed + Math.floor(Math.random() * 10000));
  }

  /**
   * Launch a projectile (or pinecone burst) from (x, y) with initial velocity (vx, vy).
   */
  spawnProjectile(typeId, x, y, vx, vy) {
    const spec = PROJECTILE_TYPES[typeId] || PROJECTILE_TYPES.stone;
    const count = spec.count || 1;
    for (let i = 0; i < count; i++) {
      const spreadAngle = count > 1 ? (i - (count - 1) / 2) * 0.085 : 0;
      const cos = Math.cos(spreadAngle);
      const sin = Math.sin(spreadAngle);
      const pvx = vx * cos - vy * sin;
      const pvy = vx * sin + vy * cos;
      const speedScale = count > 1 ? 0.94 + Math.random() * 0.12 : 1;

      this.projectiles.push({
        type: spec.id,
        x: x + (count > 1 ? (Math.random() - 0.5) * 10 : 0),
        y: y + (count > 1 ? (Math.random() - 0.5) * 10 : 0),
        vx: pvx * speedScale,
        vy: pvy * speedScale,
        angle: Math.random() * Math.PI * 2,
        omega: (pvx >= 0 ? 1 : -1) * (3 + Math.random() * 6),
        radius: spec.radius * (0.94 + Math.random() * 0.12),
        mass: spec.mass,
        invMass: 1 / spec.mass,
        restitution: spec.restitution,
        friction: spec.friction,
        color: spec.color,
        highlight: spec.highlight,
        age: 0,
        groundedTime: 0,
        trail: [],
        seed: Math.random() * 1000,
      });
    }

    // Keep projectile list bounded cleanly
    if (this.projectiles.length > 26) {
      this.projectiles.splice(0, this.projectiles.length - 26);
    }
  }

  /**
   * Compute attached leaf counts per node so wind drag reflects real foliage density.
   */
  refreshLeafSailCounts() {
    this.leafCountByNode.fill(0);
    for (let i = 0; i < this.leaves.length; i++) {
      const l = this.leaves[i];
      if (l.attached) {
        this.leafCountByNode[l.nodeId]++;
      }
    }
    return this.leafCountByNode;
  }

  /**
   * Pre-substep integration for hanging apples (before tree XPBD constraint pass).
   */
  preSubstepApples(dt, time, params) {
    const g = params.gravity;
    const windStrength = params.wind;
    for (let i = 0; i < this.apples.length; i++) {
      const a = this.apples[i];
      if (!a.attached) continue;

      const wind = this.tree.getWindAt(a.x, a.y, time, windStrength);
      const dragFx = (wind.vx - a.vx) * 0.09;
      const dragFy = (wind.vy - a.vy) * 0.09;

      a.vx += (dragFx * a.invMass) * dt;
      a.vy += (g + dragFy * a.invMass) * dt;

      a.prevX = a.x;
      a.prevY = a.y;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.tension = 0;
    }
  }

  /**
   * 2-way coupled XPBD stem constraint solver — called INSIDE AppleTree.substep!
   * Simultaneously pulls the hanging apple toward its branch anchor AND pulls the
   * branch segment downward by the apple's true weight & inertial swing force!
   */
  solveAttachedAppleStems(dt, iter) {
    const tree = this.tree;
    const invDt2 = 1 / (dt * dt);

    for (let i = 0; i < this.apples.length; i++) {
      const a = this.apples[i];
      if (!a.attached) continue;

      const seg = tree.segments[a.segIndex];
      const p = tree.nodes[seg.parentId];
      const c = tree.nodes[seg.nodeId];
      const t = a.segT;
      const w0 = 1 - t;
      const w1 = t;

      // Anchor point on branch surface
      const ax = p.x * w0 + c.x * w1;
      const ay = p.y * w0 + c.y * w1;

      const dx = a.x - ax;
      const dy = a.y - ay;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const restDist = a.stemLength + a.radius * 0.72;

      if (dist > restDist && dist > 1e-5) {
        const nx = dx / dist;
        const ny = dy / dist;
        const err = dist - restDist;

        const wAnchor = w0 * w0 * p.invMass + w1 * w1 * c.invMass;
        const alphaTilde = invDt2 / 1.8e6; // very taut organic stem fiber
        const denom = a.invMass + wAnchor + alphaTilde;

        if (denom > 1e-10) {
          const lambda = err / denom;

          // Move apple toward branch anchor
          a.x -= nx * lambda * a.invMass;
          a.y -= ny * lambda * a.invMass;

          // Equal-and-opposite pull on branch endpoints (2-way mass coupling!)
          if (!p.fixed) {
            p.x += nx * lambda * w0 * p.invMass;
            p.y += ny * lambda * w0 * p.invMass;
          }
          if (!c.fixed) {
            c.x += nx * lambda * w1 * c.invMass;
            c.y += ny * lambda * w1 * c.invMass;
          }

          // Accumulate physical stem tension force (units: kg * world_units / s^2)
          if (iter === 0) {
            a.tension += Math.abs(lambda) * invDt2;
          }
        }
      }
    }
  }

  /**
   * Post-substep velocity derivation, tension-based stem snapping, and free-body apple physics.
   */
  postSubstepApples(dt, time, params) {
    const tree = this.tree;
    const invDt = 1 / dt;
    const g = params.gravity;
    const stemMult = params.stemStrength;

    for (let i = 0; i < this.apples.length; i++) {
      const a = this.apples[i];

      if (a.attached) {
        a.vx = (a.x - a.prevX) * invDt;
        a.vy = (a.y - a.prevY) * invDt;

        // Subtle pendulum damping so hanging apples settle cleanly
        const seg = tree.segments[a.segIndex];
        const p = tree.nodes[seg.parentId];
        const c = tree.nodes[seg.nodeId];
        const w0 = 1 - a.segT;
        const w1 = a.segT;
        const anchorVx = p.vx * w0 + c.vx * w1;
        const anchorVy = p.vy * w0 + c.vy * w1;

        a.vx = anchorVx + (a.vx - anchorVx) * Math.exp(-2.2 * dt);
        a.vy = anchorVy + (a.vy - anchorVy) * Math.exp(-2.2 * dt);

        // Align apple visually along stem direction
        const ax = p.x * w0 + c.x * w1;
        const ay = p.y * w0 + c.y * w1;
        const stemAngle = Math.atan2(a.y - ay, a.x - ax) - Math.PI / 2;
        const angDiff = wrapAngle(stemAngle - a.angle);
        a.angle = wrapAngle(a.angle + angDiff * Math.min(1, 22 * dt));
        a.omega = angDiff * 6;

        // Evaluate substep-invariant physical stem tension + branch jerk whipping
        const tensionAlpha = 1 - Math.exp(-dt / 0.036);
        a.tensionSmooth += (clamp(a.tension, 0, a.baseBreakForce * 4) - a.tensionSmooth) * tensionAlpha;
        const breakThreshold = Math.max(160, a.baseBreakForce * stemMult);
        const branchJerk = Math.max(p.jerkMag, c.jerkMag);
        // Combined tensile + bending-whip load on the stem
        const effectiveTension = a.tensionSmooth + a.mass * branchJerk * 0.44;
        a.tensionRatio = clamp(effectiveTension / breakThreshold, 0, 1.8);

        if (a.tensionRatio > 0.68) {
          // Repeated heavy oscillation fatigues the stem naturally
          a.fatigue += (a.tensionRatio - 0.64) * dt * 2.8;
        } else {
          // Slow elastic recovery if stress subsides
          a.fatigue = Math.max(0, a.fatigue - dt * 0.22);
        }

        if (effectiveTension > breakThreshold || a.fatigue >= 1.0) {
          this.detachApple(a);
        }
      } else {
        // --- FREE FALLING / BOUNCING / ROLLING APPLE ---
        a.detachedTime += dt;
        const wind = tree.getWindAt(a.x, a.y, time, params.wind);
        const airDrag = 0.04;
        a.vx += ((wind.vx - a.vx) * airDrag) * dt;
        a.vy += (g + (wind.vy - a.vy) * airDrag) * dt;

        a.x += a.vx * dt;
        a.y += a.vy * dt;
        a.angle += a.omega * dt;

        // Soft world boundary walls so apples don't roll off-screen forever
        const minX = -120;
        const maxX = WORLD.WIDTH + 120;
        if (a.x < minX + a.radius) {
          a.x = minX + a.radius;
          a.vx = Math.abs(a.vx) * 0.35;
        } else if (a.x > maxX - a.radius) {
          a.x = maxX - a.radius;
          a.vx = -Math.abs(a.vx) * 0.35;
        }

        // Collide falling apple with tree branches (deflects realistically & nudges branch!)
        this._collideBodyWithTree(a, 0.34, 0.35, a.detachedTime < 0.18 ? a.ignoreSegIndex : -1, false);

        // Collide with contoured meadow ground
        this._collideBodyWithGround(a, 0.27, 0.58, true);
      }
    }

    // --- APPLE <-> APPLE COLLISIONS (triggers chain-reaction knockdowns & natural ground piles!) ---
    const n = this.apples.length;
    for (let i = 0; i < n; i++) {
      const a = this.apples[i];
      for (let j = i + 1; j < n; j++) {
        const b = this.apples[j];
        if (a.attached && b.attached) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.radius + b.radius;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;

          // Position separation
          const wSum = a.invMass + b.invMass;
          const sepA = overlap * (a.invMass / wSum);
          const sepB = overlap * (b.invMass / wSum);
          a.x -= nx * sepA;
          a.y -= ny * sepA;
          b.x += nx * sepB;
          b.y += ny * sepB;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const e = 0.38;
            const jImp = (-(1 + e) * vn) / wSum;
            a.vx -= jImp * nx * a.invMass;
            a.vy -= jImp * ny * a.invMass;
            b.vx += jImp * nx * b.invMass;
            b.vy += jImp * ny * b.invMass;

            // Tangential spin
            const tx = -ny;
            const ty = nx;
            const vt = rvx * tx + rvy * ty;
            a.omega += (vt / a.radius) * 0.15;
            b.omega -= (vt / b.radius) * 0.15;

            const impactSpeed = -vn;
            // Chain reaction: a fast falling apple hitting a hanging apple can knock it loose!
            if (impactSpeed > 135) {
              if (a.attached) {
                a.fatigue += (impactSpeed / 260);
                if (a.fatigue >= 0.85 || impactSpeed > 260) this.detachApple(a);
              }
              if (b.attached) {
                b.fatigue += (impactSpeed / 260);
                if (b.fatigue >= 0.85 || impactSpeed > 260) this.detachApple(b);
              }
              if (this.audio && impactSpeed > 90) {
                this.audio.playAppleBounce(impactSpeed / 450, true);
              }
            }
          }
        }
      }
    }
  }

  /**
   * Detach a hanging apple cleanly, imparting subtle upward recoil onto the branch
   * and spawning a tiny snap particle.
   */
  detachApple(apple) {
    if (!apple.attached) return;
    apple.attached = false;
    apple.detachedTime = 0;
    apple.ignoreSegIndex = apple.segIndex;
    apple.tension = 0;
    apple.tensionRatio = 0;

    // Slight realistic release impulse & spin
    apple.omega += (Math.random() - 0.5) * 4.5;

    // Small upward release recoil on the twig (the branch also naturally rebounds via XPBD!)
    this.tree.applySegmentImpulse(apple.segIndex, apple.segT, 0, -apple.mass * 55, 0.25);

    if (this.audio) {
      this.audio.playStemSnap();
    }

    // Tiny botanical stem/dew puff at detachment site
    const pt = this.tree.getSegmentPoint(apple.segIndex, apple.segT);
    this.spawnParticles(pt.x, pt.y, 4, '#6d8a3c', 55, 0.45);
  }

  /**
   * Step projectiles with full capsule collision against tree branches, apples, foliage, and ground.
   */
  stepProjectiles(dt, time, params) {
    const g = params.gravity;
    const windStrength = params.wind;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;

      const wind = this.tree.getWindAt(p.x, p.y, time, windStrength);
      const drag = p.type === 'pinecone' ? 0.14 : 0.035;
      p.vx += ((wind.vx - p.vx) * drag) * dt;
      p.vy += (g + (wind.vy - p.vy) * drag) * dt;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.angle += p.omega * dt;

      // Record graceful motion trail while airborne & fast
      const speedSq = p.vx * p.vx + p.vy * p.vy;
      if (speedSq > 140 * 140) {
        if (p.trail.length === 0 || Math.hypot(p.x - p.trail[p.trail.length - 1].x, p.y - p.trail[p.trail.length - 1].y) > 8) {
          p.trail.push({ x: p.x, y: p.y });
          if (p.trail.length > 14) p.trail.shift();
        }
      } else if (p.trail.length > 0) {
        p.trail.shift();
      }

      // 1. Collide with tree trunk & branches (real momentum transfer!)
      const hitTree = this._collideBodyWithTree(p, p.restitution, p.friction, -1, true);
      if (hitTree) {
        this.stats.totalImpacts++;
      }

      // 2. Collide with apples (knocks hanging apples off & scatters ground apples!)
      for (let aIdx = 0; aIdx < this.apples.length; aIdx++) {
        const a = this.apples[aIdx];
        const dx = a.x - p.x;
        const dy = a.y - p.y;
        const minDist = p.radius + a.radius;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          const wSum = p.invMass + a.invMass;
          p.x -= nx * overlap * (p.invMass / wSum);
          p.y -= ny * overlap * (p.invMass / wSum);
          a.x += nx * overlap * (a.invMass / wSum);
          a.y += ny * overlap * (a.invMass / wSum);

          const rvx = a.vx - p.vx;
          const rvy = a.vy - p.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const e = Math.max(p.restitution, 0.35);
            const jImp = (-(1 + e) * vn) / wSum;
            p.vx -= jImp * nx * p.invMass;
            p.vy -= jImp * ny * p.invMass;
            a.vx += jImp * nx * a.invMass;
            a.vy += jImp * ny * a.invMass;
            a.omega += (Math.random() - 0.5) * 14;

            if (a.attached && -vn > 75) {
              this.detachApple(a);
              this.spawnParticles(a.x, a.y, 7, '#d93829', 140, 0.55);
            }
            if (this.audio && -vn > 60) {
              this.audio.playAppleBounce(-vn / 400, true);
            }
          }
        }
      }

      // 3. Slash through canopy foliage (fast projectiles detach leaves along their path!)
      if (speedSq > 170 * 170) {
        const slashR = p.radius + 16;
        const slashRSq = slashR * slashR;
        for (let lIdx = 0; lIdx < this.leaves.length; lIdx++) {
          const l = this.leaves[lIdx];
          if (!l.attached) continue;
          const dx = l.x - p.x;
          const dy = l.y - p.y;
          if (dx * dx + dy * dy < slashRSq) {
            if (Math.random() < 0.42) {
              this._detachLeaf(l, p.vx * 0.25 + (Math.random() - 0.5) * 90, p.vy * 0.25 - 40);
            }
          }
        }
      }

      // 4. Collide with meadow ground
      const onGround = this._collideBodyWithGround(p, p.restitution, p.friction, false);
      if (onGround && speedSq < 28 * 28) {
        p.groundedTime += dt;
      } else {
        p.groundedTime = Math.max(0, p.groundedTime - dt * 2);
      }

      // Clean up projectiles that flew far away or rested on grass for >13s
      if (p.x < -380 || p.x > WORLD.WIDTH + 380 || p.y > WORLD.HEIGHT + 220 || p.groundedTime > 13) {
        this.projectiles.splice(i, 1);
      }
    }

    // Projectile <-> Projectile collisions
    for (let i = 0; i < this.projectiles.length; i++) {
      const a = this.projectiles[i];
      for (let j = i + 1; j < this.projectiles.length; j++) {
        const b = this.projectiles[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.radius + b.radius;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          const wSum = a.invMass + b.invMass;
          a.x -= nx * overlap * (a.invMass / wSum);
          a.y -= ny * overlap * (a.invMass / wSum);
          b.x += nx * overlap * (b.invMass / wSum);
          b.y += ny * overlap * (b.invMass / wSum);

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const e = Math.min(0.88, (a.restitution + b.restitution) * 0.55);
            const jImp = (-(1 + e) * vn) / wSum;
            a.vx -= jImp * nx * a.invMass;
            a.vy -= jImp * ny * a.invMass;
            b.vx += jImp * nx * b.invMass;
            b.vy += jImp * ny * b.invMass;
          }
        }
      }
    }
  }

  /**
   * Exact circle-vs-tapered-capsule collision against all tree segments,
   * conserving linear momentum and propagating real impulses into the tree solver!
   */
  _collideBodyWithTree(body, restitution, friction, ignoreSegIndex, isProjectile) {
    const tree = this.tree;
    let hitAny = false;

    for (let s = 0; s < tree.segments.length; s++) {
      if (s === ignoreSegIndex) continue;
      const seg = tree.segments[s];
      // Falling apples skip ultra-thin outer twigs they were near unless hitting at decent speed
      if (!isProjectile && seg.depth === 3 && body.vy < 120) continue;

      const p = tree.nodes[seg.parentId];
      const c = tree.nodes[seg.nodeId];

      // Quick AABB rejection for speed
      const pad = body.radius + Math.max(seg.r0, seg.r1) + 2;
      if (
        body.x < Math.min(p.x, c.x) - pad ||
        body.x > Math.max(p.x, c.x) + pad ||
        body.y < Math.min(p.y, c.y) - pad ||
        body.y > Math.max(p.y, c.y) + pad
      ) {
        continue;
      }

      const cp = closestPointOnSegment(body.x, body.y, p.x, p.y, c.x, c.y);
      const segR = seg.r0 + (seg.r1 - seg.r0) * cp.t;
      const minDist = body.radius + segR;

      if (cp.dist < minDist) {
        const w0 = 1 - cp.t;
        const w1 = cp.t;
        const segVx = p.vx * w0 + c.vx * w1;
        const segVy = p.vy * w0 + c.vy * w1;

        const rvx = body.vx - segVx;
        const rvy = body.vy - segVy;
        const vn = rvx * cp.nx + rvy * cp.ny;

        // Separate overlap proportionally to inverse masses
        const overlap = minDist - cp.dist;
        const segInvMass = w0 * w0 * p.invMass + w1 * w1 * c.invMass;
        const totalInvMass = body.invMass + segInvMass;
        if (totalInvMass <= 1e-10) continue;

        body.x += cp.nx * overlap * (body.invMass / totalInvMass);
        body.y += cp.ny * overlap * (body.invMass / totalInvMass);
        if (!p.fixed) {
          p.x -= cp.nx * overlap * (w0 * p.invMass / totalInvMass);
          p.y -= cp.ny * overlap * (w0 * p.invMass / totalInvMass);
        }
        if (!c.fixed) {
          c.x -= cp.nx * overlap * (w1 * c.invMass / totalInvMass);
          c.y -= cp.ny * overlap * (w1 * c.invMass / totalInvMass);
        }

        if (vn < 0) {
          const jNormal = (-(1 + restitution) * vn) / totalInvMass;

          // Tangential friction impulse
          const tx = -cp.ny;
          const ty = cp.nx;
          const vt = rvx * tx + rvy * ty;
          const jTan = clamp(-vt / totalInvMass, -friction * jNormal, friction * jNormal);

          const jx = jNormal * cp.nx + jTan * tx;
          const jy = jNormal * cp.ny + jTan * ty;

          // Apply impulse to body
          body.vx += jx * body.invMass;
          body.vy += jy * body.invMass;
          body.omega = clamp(body.omega + (vt / Math.max(6, body.radius)) * 0.45, -24, 24);

          // Apply equal-and-opposite impulse to branch segment (amplified slightly on projectiles for dramatic wave visibility)
          const transferBoost = isProjectile ? 1.15 : 1.0;
          const flash = clamp((-vn * body.mass) / 900, 0.15, 1.0);
          tree.applySegmentImpulse(s, cp.t, -jx * transferBoost, -jy * transferBoost, flash);

          const impactIntensity = clamp((-vn * Math.sqrt(body.mass)) / 650, 0, 1);
          if (impactIntensity > 0.12) {
            hitAny = true;
            if (this.audio) {
              this.audio.playWoodImpact(impactIntensity, segR, body.type === 'ball');
            }
            if (isProjectile && impactIntensity > 0.22) {
              this.spawnParticles(cp.x, cp.y, Math.ceil(4 + impactIntensity * 9), '#7c5333', 130 + impactIntensity * 140, 0.65);
              this.spawnShockwave(cp.x, cp.y, 18 + impactIntensity * 42, body.type === 'ball' ? '#e86f68' : '#d6a45c');
            }
          }
        }
      }
    }

    return hitAny;
  }

  /**
   * Circle vs contoured meadow ground collision with rolling torque & grass damping.
   */
  _collideBodyWithGround(body, restitution, friction, isApple) {
    const gy = getGroundY(body.x);
    const pen = body.y + body.radius - gy;
    if (pen <= 0) return false;

    const { nx, ny } = getGroundNormal(body.x);
    body.x += nx * pen;
    body.y += ny * pen;

    const vn = body.vx * nx + body.vy * ny;
    if (vn < 0) {
      const impactSpeed = -vn;
      const bounceE = impactSpeed > 65 ? restitution : 0;
      const jn = -(1 + bounceE) * vn;
      body.vx += nx * jn;
      body.vy += ny * jn;

      // Tangential rolling & grass friction
      const tx = -ny;
      const ty = nx;
      const vt = body.vx * tx + body.vy * ty;
      const grassDrag = impactSpeed > 65 ? friction * 0.35 : friction * 0.09;
      const newVt = vt * (1 - clamp(grassDrag, 0, 0.85));
      const dVt = newVt - vt;
      body.vx += tx * dVt;
      body.vy += ty * dVt;

      // Physically consistent rolling angular velocity omega = vt / r
      body.omega = body.omega * 0.4 + (newVt / Math.max(5, body.radius)) * 0.6;

      if (impactSpeed > 110) {
        if (isApple) {
          body.bruise = Math.min(1, body.bruise + impactSpeed / 900);
          if (this.audio) this.audio.playAppleBounce(impactSpeed / 520, false);
        } else if (this.audio) {
          this.audio.playWoodImpact(clamp(impactSpeed / 700, 0.08, 0.65), 14, body.type === 'ball');
        }
        this.spawnParticles(body.x, gy - 2, Math.ceil(3 + impactSpeed / 140), '#5e8537', 85, 0.55);
      }
    } else {
      // Gentle rolling friction when resting on meadow grass
      body.vx *= 0.992;
      body.omega = body.vx / Math.max(5, body.radius);
      if (Math.abs(body.vx) < 2.5) {
        body.vx *= 0.9;
        body.omega *= 0.9;
      }
    }
    return true;
  }

  /**
   * Update all leaves: attached spring flutter + shockwave detachment + aerodynamic falling glide.
   */
  stepLeaves(dt, time, params) {
    const tree = this.tree;
    const g = params.gravity;
    const windStrength = params.wind;
    let groundLeafCount = 0;

    for (let i = this.leaves.length - 1; i >= 0; i--) {
      const l = this.leaves[i];

      if (l.attached) {
        const seg = tree.segments[l.segIndex];
        const p = tree.nodes[seg.parentId];
        const c = tree.nodes[seg.nodeId];
        const w0 = 1 - l.segT;
        const w1 = l.segT;
        const bx = p.x * w0 + c.x * w1;
        const by = p.y * w0 + c.y * w1;
        const bAngle = c.worldAngle;

        const targetAngle = bAngle + l.offsetAngle;
        l.x = bx + Math.cos(targetAngle) * l.offsetDist;
        l.y = by + Math.sin(targetAngle) * l.offsetDist;

        // Flutter angular spring excited by wind + branch velocity
        const wind = tree.getWindAt(l.x, l.y, time, windStrength);
        const relVx = wind.vx - c.vx;
        const relVy = wind.vy - c.vy;
        const flutterTorque =
          Math.sin(time * l.flutterFreq + l.flutterPhase) * (Math.hypot(relVx, relVy) * 0.014 + 0.8) +
          (relVx * 0.0022);
        const restDir = bAngle + l.localRestAngle;
        const angErr = wrapAngle(restDir - l.angle);
        l.omega += (angErr * 42 + flutterTorque * 12 - l.omega * 5.5) * dt;
        l.angle = wrapAngle(l.angle + l.omega * dt);

        // Detach if local branch acceleration / shockwave or fierce wind gust exceeds petiole strength
        const localJerk = p.jerkMag * w0 + c.jerkMag * w1;
        const windStress = Math.hypot(wind.vx, wind.vy) * 4.2;
        if (localJerk + windStress > l.detachAccel) {
          this._detachLeaf(l, c.vx * 0.55 + wind.vx * 0.18, c.vy * 0.55 - 20);
        }
      } else if (!l.settled) {
        // --- AERODYNAMIC FALLING LEAF (quadratic drag + oscillating gliding lift) ---
        const wind = tree.getWindAt(l.x, l.y, time, windStrength);
        const relVx = l.vx - wind.vx * 0.65;
        const relVy = l.vy - wind.vy * 0.45;

        // Blade normal & tangent for anisotropic drag (leaves resist falling flat!)
        const cos = Math.cos(l.angle);
        const sin = Math.sin(l.angle);
        const vPar = relVx * cos + relVy * sin;
        const vPerp = -relVx * sin + relVy * cos;

        // High normal drag slows descent; asymmetric lift creates gentle side-to-side flutter glide
        const fPar = -vPar * 1.1;
        const fPerp = -vPerp * 6.8;
        const flutterLift = Math.sin(time * l.flutterFreq + l.flutterPhase) * 85;

        const ax = fPar * cos - fPerp * sin + flutterLift * 0.9;
        const ay = g * 0.16 + fPar * sin + fPerp * cos;

        l.vx += ax * dt;
        l.vy += ay * dt;
        // Soft terminal speed cap for delicate floating leaf feel
        l.vy = clamp(l.vy, -180, 135);
        l.vx = clamp(l.vx, -360, 360);

        l.x += l.vx * dt;
        l.y += l.vy * dt;

        // Tumbling flutter rotation
        l.omega += (Math.sin(time * l.flutterFreq * 1.1 + l.flutterPhase) * 14 - l.omega * 2.8) * dt;
        l.angle = wrapAngle(l.angle + l.omega * dt);

        const gy = getGroundY(l.x) - 2;
        if (l.y >= gy) {
          l.y = gy;
          l.vx = 0;
          l.vy = 0;
          l.omega = 0;
          l.settled = true;
          const { slope } = getGroundNormal(l.x);
          l.angle = Math.atan(slope) + (Math.random() - 0.5) * 0.25;
        }
      } else {
        groundLeafCount++;
        l.ageOnGround += dt;
        // Gently stir settled ground leaves if a strong wind gust sweeps past
        if (windStrength > 0.55 || tree.gusts.length > 0) {
          const wind = tree.getWindAt(l.x, l.y, time, windStrength);
          if (Math.hypot(wind.vx, wind.vy) > 220 && Math.random() < 0.03) {
            l.settled = false;
            l.vy = -50 - Math.random() * 60;
            l.vx = wind.vx * 0.5;
          }
        }
        // Keep ground litter rich yet bounded
        if (groundLeafCount > 140 && l.ageOnGround > 18) {
          l.alpha -= dt * 0.25;
          if (l.alpha <= 0) {
            this.leaves.splice(i, 1);
          }
        }
      }
    }
  }

  _detachLeaf(leaf, initVx, initVy) {
    if (!leaf.attached) return;
    leaf.attached = false;
    leaf.settled = false;
    leaf.vx = initVx + (Math.random() - 0.5) * 45;
    leaf.vy = initVy + (Math.random() - 0.5) * 35;
    leaf.omega = (Math.random() - 0.5) * 8;
  }

  /**
   * Spawn small organic debris/dust particles.
   */
  spawnParticles(x, y, count, color, speed = 110, life = 0.6) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.8) * speed;
      this.particles.push({
        kind: 'dot',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 35,
        size: 1.8 + Math.random() * 2.8,
        color,
        life: life * (0.7 + Math.random() * 0.5),
        maxLife: life,
      });
    }
    if (this.particles.length > 180) {
      this.particles.splice(0, this.particles.length - 180);
    }
  }

  /**
   * Spawn an expanding subtle impact ring for clear visual collision feedback.
   */
  spawnShockwave(x, y, maxRadius = 38, color = '#d6a45c') {
    this.particles.push({
      kind: 'ring',
      x,
      y,
      radius: 4,
      maxRadius,
      color,
      life: 0.34,
      maxLife: 0.34,
    });
  }

  /**
   * Spawn graceful semi-transparent wind ribbons during strong breeze or gusts.
   */
  spawnWindRibbon(x, y, vx, vy) {
    this.windRibbons.push({
      x,
      y,
      vx,
      vy,
      points: [{ x, y }],
      life: 0.75 + Math.random() * 0.45,
      maxLife: 1.1,
    });
    if (this.windRibbons.length > 26) {
      this.windRibbons.shift();
    }
  }

  stepFX(dt, time, params) {
    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (pt.kind === 'dot') {
        pt.vy += params.gravity * 0.45 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
      } else if (pt.kind === 'ring') {
        const progress = 1 - pt.life / pt.maxLife;
        pt.radius = 4 + (pt.maxRadius - 4) * (1 - Math.pow(1 - progress, 2));
      }
    }

    // Spawn ambient wind ribbons proportionally to wind + active gusts
    const spawnChance = params.wind * 0.14 + this.tree.gusts.length * 0.22;
    if (Math.random() < spawnChance) {
      const rx = 120 + Math.random() * (WORLD.WIDTH - 240);
      const ry = 140 + Math.random() * 440;
      const w = this.tree.getWindAt(rx, ry, time, params.wind);
      if (Math.hypot(w.vx, w.vy) > 95) {
        this.spawnWindRibbon(rx, ry, w.vx, w.vy);
      }
    }

    // Advance wind ribbons
    for (let i = this.windRibbons.length - 1; i >= 0; i--) {
      const r = this.windRibbons[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.windRibbons.splice(i, 1);
        continue;
      }
      const w = this.tree.getWindAt(r.x, r.y, time, params.wind);
      r.vx = r.vx * 0.85 + w.vx * 0.15;
      r.vy = r.vy * 0.85 + w.vy * 0.15;
      r.x += r.vx * 0.72 * dt;
      r.y += r.vy * 0.72 * dt;
      r.points.push({ x: r.x, y: r.y });
      if (r.points.length > 14) r.points.shift();
    }

    this._recountTelemetry();
  }

  _recountTelemetry() {
    let aAtt = 0;
    let aFall = 0;
    for (let i = 0; i < this.apples.length; i++) {
      if (this.apples[i].attached) aAtt++;
      else aFall++;
    }
    let lAtt = 0;
    let lFall = 0;
    for (let i = 0; i < this.leaves.length; i++) {
      if (this.leaves[i].attached) lAtt++;
      else lFall++;
    }
    this.stats.applesAttached = aAtt;
    this.stats.applesFallen = aFall;
    this.stats.leavesAttached = lAtt;
    this.stats.leavesFallen = lFall;
  }
}
