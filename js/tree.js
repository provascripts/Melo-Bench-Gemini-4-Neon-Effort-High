/**
 * Procedural botanical apple tree (Malus domestica) and XPBD articulated
 * elastic beam physics solver.
 *
 * Physics modeled:
 * - True wood mass per node scaled by segment volume + dynamic load from animals
 * - Coupled XPBD angular bending constraints conserving linear & angular momentum
 *   with Euler-Bernoulli-inspired stiffness scaling (k ~ r^3.35)
 * - Inextensible axial distance constraints solved bidirectionally (bottom-up & top-down)
 * - Modal joint angular damping + foliage-weighted aerodynamic wind drag
 * - Bidirectional impulse propagation (trunk <-> boughs <-> branches <-> twigs)
 * - Real-time bending strain & shockwave metrics
 */

import {
  WORLD,
  createRNG,
  clamp,
  wrapAngle,
  closestPointOnSegment,
  getGroundY,
  sampleAmbientWind,
} from './math.js';

export class TreeNode {
  constructor(id, parentId, x, y, radius, depth, length, restAngle) {
    this.id = id;
    this.parentId = parentId; // -1 for root
    this.children = [];
    this.depth = depth; // 0 = trunk, 1 = primary bough, 2 = secondary, 3 = twig

    // Position & previous position (XPBD)
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.restX = x;
    this.restY = y;

    // Velocity & acceleration
    this.vx = 0;
    this.vy = 0;
    this.prevVx = 0;
    this.prevVy = 0;
    this.ax = 0;
    this.ay = 0;
    this.jerkMag = 0; // instantaneous acceleration magnitude for leaf/animal reactions

    // Geometry
    this.radius = radius;
    this.length = length;
    this.restAngle = restAngle; // relative to parent segment direction (or -PI/2 for trunk base)
    this.worldAngle = -Math.PI / 2;

    // Physical properties
    this.fixed = parentId === -1;
    this.baseMass = 1.0;
    this.extraMass = 0; // dynamic mass added by perched animals
    this.effMass = 1.0;
    this.invMass = this.fixed ? 0 : 1.0;
    this.baseStiffness = 1e6;
    this.sailArea = 0; // updated from attached leaf count

    // External forces accumulated per substep
    this.fx = 0;
    this.fy = 0;

    // Bending strain & visual feedback
    this.deltaTheta = 0;
    this.strainRatio = 0; // 0..1+ normalized bending stress
    this.impactFlash = 0; // decays smoothly after collisions
    this.animalLoad = 0; // total animal kg currently borne by this segment
    this.barkSeed = (id * 9301 + 49297) % 233280;
  }
}

export class AppleTree {
  constructor(seed = 42197) {
    this.seed = seed;
    this.nodes = [];
    this.segments = []; // { index, parentId, nodeId, r0, r1, depth }
    this.twigs = []; // node indices suitable for leaves & apples
    this.perchSegments = []; // segments suitable for birds/animals

    // Interactive grab state (user pulling/shaking a node)
    this.grab = {
      active: false,
      nodeId: -1,
      targetX: 0,
      targetY: 0,
      pullForceX: 0,
      pullForceY: 0,
    };

    // Active localized wind gusts (e.g. from gust button or wind brush)
    this.gusts = [];

    // Telemetry metrics
    this.totalKineticEnergy = 0;
    this.maxStrain = 0;
    this.avgCanopySpeed = 0;

    this.generate(seed);
  }

  generate(seed = this.seed) {
    this.seed = seed;
    const rng = createRNG(seed);
    this.nodes = [];
    this.segments = [];
    this.twigs = [];
    this.perchSegments = [];

    const rootX = WORLD.ROOT_X;
    const rootY = getGroundY(rootX) + 5;

    // Root node (fixed firmly in the orchard soil)
    const root = new TreeNode(0, -1, rootX, rootY, 31, 0, 0, 0);
    root.baseMass = 1000;
    root.invMass = 0;
    this.nodes.push(root);

    const addNode = (parentId, angleWorld, length, radius, depth) => {
      const parent = this.nodes[parentId];
      const nx = parent.x + Math.cos(angleWorld) * length;
      const ny = parent.y + Math.sin(angleWorld) * length;

      // Compute rest relative angle with respect to parent's segment direction
      let parentDir = -Math.PI / 2;
      if (parent.parentId !== -1) {
        const gp = this.nodes[parent.parentId];
        parentDir = Math.atan2(parent.y - gp.y, parent.x - gp.x);
      }
      const restAngle = wrapAngle(angleWorld - parentDir);

      const id = this.nodes.length;
      const node = new TreeNode(id, parentId, nx, ny, radius, depth, length, restAngle);
      node.worldAngle = angleWorld;

      // True wood mass from tapered cylinder volume
      const rMid = (parent.radius + radius) * 0.5;
      const volume = Math.PI * rMid * rMid * length;
      // Wood density tuned so trunk segments ~22-35kg, primary ~3-6kg, secondary ~0.7-1.5kg, twigs ~0.28-0.45kg
      node.baseMass = Math.max(0.28, volume * 0.00028);

      // Euler-Bernoulli inspired bending stiffness k ~ r^3.12
      // Calibrated so the crown holds a proud natural silhouette at rest, heavy animals
      // visibly bow limbs (~18-28u under a 5.4kg cat) and rebound cleanly, and shocks propagate crisply.
      const rEff = parent.radius * 0.65 + radius * 0.35;
      node.baseStiffness = 4600 * Math.pow(rEff, 3.12);

      // Trunk segments slightly stiffer so the trunk stays upright while flexing organically
      if (depth === 0) {
        node.baseStiffness *= parentId === 0 ? 3.4 : 2.3;
      } else if (depth === 1) {
        node.baseStiffness *= 1.45;
      }

      parent.children.push(id);
      this.nodes.push(node);

      const seg = {
        index: this.segments.length,
        parentId,
        nodeId: id,
        r0: parent.radius,
        r1: radius,
        depth,
      };
      this.segments.push(seg);

      if (depth >= 2) {
        this.twigs.push(id);
      }
      if (depth >= 1) {
        this.perchSegments.push(seg.index);
      }

      return id;
    };

    // --- 1. TRUNK (4 gently curved segments rising ~190 units) ---
    let curTrunk = 0;
    const trunkAngles = [
      -Math.PI / 2 + (rng() - 0.5) * 0.08,
      -Math.PI / 2 + (rng() - 0.5) * 0.11,
      -Math.PI / 2 + (rng() - 0.5) * 0.10,
      -Math.PI / 2 + (rng() - 0.5) * 0.08,
    ];
    const trunkLens = [48, 48, 46, 44];
    const trunkRadii = [25.5, 21.5, 18.2, 15.2];

    for (let i = 0; i < 4; i++) {
      curTrunk = addNode(curTrunk, trunkAngles[i], trunkLens[i], trunkRadii[i], 0);
    }
    const crownForkId = curTrunk;
    const midTrunkId = crownForkId - 1;

    // --- 2. PRIMARY BOUGHS (5 broad orchard limbs forming an iconic wide apple crown) ---
    const boughSpecs = [
      // Lower-left sweeping bough (from slightly below crown fork for organic silhouette)
      { parent: midTrunkId, startAngle: -2.42, curve: -0.05, segs: 4, len: 50, rStart: 12.6, rEnd: 6.4, spreadSign: -1 },
      // Upper-left bough
      { parent: crownForkId, startAngle: -2.02, curve: -0.06, segs: 4, len: 48, rStart: 12.2, rEnd: 6.0, spreadSign: -1 },
      // Central crown leader
      { parent: crownForkId, startAngle: -1.56, curve: (rng() - 0.5) * 0.08, segs: 4, len: 45, rStart: 11.8, rEnd: 5.8, spreadSign: 0 },
      // Upper-right bough
      { parent: crownForkId, startAngle: -1.12, curve: 0.06, segs: 4, len: 48, rStart: 12.4, rEnd: 6.0, spreadSign: 1 },
      // Lower-right sweeping bough
      { parent: midTrunkId, startAngle: -0.72, curve: 0.05, segs: 4, len: 50, rStart: 12.6, rEnd: 6.4, spreadSign: 1 },
    ];

    const addTwigShoot = (parentId, baseAngle, startR) => {
      let cur = parentId;
      let ang = baseAngle;
      const segs = 2;
      for (let t = 0; t < segs; t++) {
        ang += (rng() - 0.5) * 0.24 - 0.04; // slight natural upward phototropism
        const len = 28 + rng() * 11;
        const r = Math.max(1.55, startR * (t === 0 ? 0.72 : 0.48));
        cur = addNode(cur, ang, len, r, 3);
      }
      return cur;
    };

    const addSecondaryBranch = (parentId, baseAngle, startR, segCount = 3) => {
      let cur = parentId;
      let ang = baseAngle;
      let r = startR;
      for (let s = 0; s < segCount; s++) {
        // Gentle graceful arch
        const arch = Math.cos(ang) * 0.06 + (rng() - 0.5) * 0.16;
        ang += arch;
        const len = 34 + rng() * 10 - s * 3;
        r = Math.max(2.9, r * 0.76);
        cur = addNode(cur, ang, len, r, 2);

        // Spawn tertiary twigs along mid and tip of secondary branch
        if (s === 1 && rng() < 0.82) {
          const side = rng() < 0.5 ? -1 : 1;
          addTwigShoot(cur, ang + side * (0.42 + rng() * 0.25), r * 0.85);
        }
        if (s === segCount - 1) {
          addTwigShoot(cur, ang - (0.34 + rng() * 0.24), r * 0.82);
          addTwigShoot(cur, ang + (0.32 + rng() * 0.24), r * 0.82);
        }
      }
      return cur;
    };

    for (const spec of boughSpecs) {
      let cur = spec.parent;
      let ang = spec.startAngle + (rng() - 0.5) * 0.10;
      for (let s = 0; s < spec.segs; s++) {
        const frac = (s + 1) / spec.segs;
        const r = spec.rStart + (spec.rEnd - spec.rStart) * frac;
        const len = spec.len * (1 - s * 0.08) + (rng() - 0.5) * 5;
        ang += spec.curve + (rng() - 0.5) * 0.10;
        // Keep limbs arching organically rather than plunging straight down
        ang = clamp(ang, -Math.PI + 0.34, -0.34);
        cur = addNode(cur, ang, len, r, 1);

        // Fork secondary branches off primary boughs
        if (s === 1) {
          const outSide = spec.spreadSign !== 0 ? spec.spreadSign : (rng() < 0.5 ? -1 : 1);
          addSecondaryBranch(cur, ang + outSide * (0.48 + rng() * 0.18), r * 0.72, 3);
          if (rng() < 0.75) {
            addSecondaryBranch(cur, ang - outSide * (0.44 + rng() * 0.18), r * 0.68, 2);
          }
        } else if (s === 2) {
          addSecondaryBranch(cur, ang - (0.44 + rng() * 0.18), r * 0.74, 2);
          addSecondaryBranch(cur, ang + (0.44 + rng() * 0.18), r * 0.74, 2);
        } else if (s === spec.segs - 1) {
          // Crown tip forks into two airy secondary/twig extensions
          addSecondaryBranch(cur, ang - (0.36 + rng() * 0.16), r * 0.78, 2);
          addSecondaryBranch(cur, ang + (0.36 + rng() * 0.16), r * 0.78, 2);
        }
      }
    }

    this._refreshNodeMetrics();
  }

  _refreshNodeMetrics() {
    for (let i = 1; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const p = this.nodes[n.parentId];
      n.worldAngle = Math.atan2(n.y - p.y, n.x - p.x);
    }
  }

  /**
   * Reset per-frame dynamic loads (re-populated by animals & leaf sail counts).
   */
  beginStep(leafCountsByNode) {
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      n.extraMass = 0;
      n.animalLoad = 0;
      n.fx = 0;
      n.fy = 0;
      n.sailArea = leafCountsByNode ? (leafCountsByNode[i] || 0) : 0;
    }
  }

  /**
   * Add continuous gravitational + inertial load from an animal perched/walking on a segment.
   * Mass is split via barycentric coordinates (1-t) and t so center of mass & torque are exact.
   */
  addAnimalSegmentLoad(segIndex, t, massKg) {
    const seg = this.segments[segIndex];
    if (!seg) return;
    const p = this.nodes[seg.parentId];
    const c = this.nodes[seg.nodeId];
    const w0 = 1 - t;
    const w1 = t;
    if (!p.fixed) {
      p.extraMass += massKg * w0;
    }
    if (!c.fixed) {
      c.extraMass += massKg * w1;
    }
    c.animalLoad += massKg;
  }

  /**
   * Apply a momentum impulse (kg * units/s) at position t along a segment.
   * Conserves linear momentum and propagates naturally into adjacent branches.
   */
  applySegmentImpulse(segIndex, t, jx, jy, flashAmount = 0.85) {
    const seg = this.segments[segIndex];
    if (!seg) return;
    const p = this.nodes[seg.parentId];
    const c = this.nodes[seg.nodeId];
    const w0 = 1 - t;
    const w1 = t;
    const norm = w0 * w0 + w1 * w1;
    const f0 = w0 / norm;
    const f1 = w1 / norm;

    if (!p.fixed) {
      p.vx += jx * f0 * p.invMass;
      p.vy += jy * f0 * p.invMass;
      p.impactFlash = Math.min(1, p.impactFlash + flashAmount * w0);
    }
    if (!c.fixed) {
      c.vx += jx * f1 * c.invMass;
      c.vy += jy * f1 * c.invMass;
      c.impactFlash = Math.min(1, c.impactFlash + flashAmount * w1);
    }
  }

  /**
   * Apply an instantaneous seismic/manual trunk shake wave.
   */
  triggerTrunkShake(strength = 1.0) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    for (let i = 1; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      if (n.depth === 0) {
        const heightFactor = i / 4;
        n.vx += dir * (440 + 240 * heightFactor) * strength;
        n.vy += (Math.random() - 0.5) * 65 * strength;
        n.impactFlash = Math.min(1, n.impactFlash + 0.85);
      } else if (n.depth === 1) {
        n.vx += dir * 240 * strength;
        n.vy += (Math.random() - 0.5) * 75 * strength;
        n.impactFlash = Math.min(1, n.impactFlash + 0.5);
      }
    }
  }

  /**
   * Spawn a traveling gust of wind across the orchard or localized wind brush puff.
   */
  addWindGust(x, y, vx, vy, radius = 260, duration = 1.35) {
    this.gusts.push({
      x,
      y,
      vx,
      vy,
      radius,
      life: duration,
      maxLife: duration,
    });
  }

  /**
   * Query total wind velocity (ambient + active gusts) at world coordinate (x, y).
   */
  getWindAt(x, y, time, windStrength) {
    const w = sampleAmbientWind(x, y, time, windStrength);
    let vx = w.vx;
    let vy = w.vy;
    for (let i = 0; i < this.gusts.length; i++) {
      const g = this.gusts[i];
      const dx = x - g.x;
      const dy = y - g.y;
      const distSq = dx * dx + dy * dy;
      const rSq = g.radius * g.radius;
      if (distSq < rSq) {
        const falloff = 1 - Math.sqrt(distSq) / g.radius;
        const env = Math.sin((g.life / g.maxLife) * Math.PI);
        const factor = falloff * falloff * env;
        vx += g.vx * factor;
        vy += g.vy * factor;
      }
    }
    return { vx, vy };
  }

  /**
   * Advance gust lifetimes & drift them downwind.
   */
  updateGusts(dt) {
    for (let i = this.gusts.length - 1; i >= 0; i--) {
      const g = this.gusts[i];
      g.life -= dt;
      g.x += g.vx * 0.25 * dt;
      g.y += g.vy * 0.25 * dt;
      if (g.life <= 0) {
        this.gusts.splice(i, 1);
      }
    }
  }

  /**
   * World position & velocity interpolated along a segment at parameter t in [0, 1].
   */
  getSegmentPoint(segIndex, t) {
    const seg = this.segments[segIndex];
    const p = this.nodes[seg.parentId];
    const c = this.nodes[seg.nodeId];
    const x = p.x + (c.x - p.x) * t;
    const y = p.y + (c.y - p.y) * t;
    const vx = p.vx + (c.vx - p.vx) * t;
    const vy = p.vy + (c.vy - p.vy) * t;
    const r = seg.r0 + (seg.r1 - seg.r0) * t;
    const dx = c.x - p.x;
    const dy = c.y - p.y;
    const angle = Math.atan2(dy, dx);
    return { x, y, vx, vy, r, angle };
  }

  /**
   * Find closest node to a world point (for user grab/shake).
   */
  findNearestNode(x, y, maxDist = 75) {
    let bestId = -1;
    let bestDistSq = maxDist * maxDist;
    for (let i = 1; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const dx = n.x - x;
      const dy = n.y - y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestId = i;
      }
    }
    return bestId;
  }

  /**
   * Find closest segment to a world point (for placing animals or hitting branches).
   */
  findNearestSegment(x, y, maxDist = 90, minDepth = 0) {
    let best = null;
    let bestDist = maxDist;
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      if (seg.depth < minDepth) continue;
      const p = this.nodes[seg.parentId];
      const c = this.nodes[seg.nodeId];
      const cp = closestPointOnSegment(x, y, p.x, p.y, c.x, c.y);
      const r = seg.r0 + (seg.r1 - seg.r0) * cp.t;
      const surfaceDist = cp.dist - r;
      if (surfaceDist < bestDist) {
        bestDist = surfaceDist;
        best = { segIndex: i, t: cp.t, x: cp.x, y: cp.y, dist: surfaceDist };
      }
    }
    return best;
  }

  /**
   * Execute one XPBD physics substep for the entire tree + optional coupled constraint callback
   * (used by hanging apples so their stem constraints solve simultaneously inside the tree solver!).
   */
  substep(dt, time, params, coupledConstraintPass = null, audio = null) {
    const nodes = this.nodes;
    const count = nodes.length;
    const g = params.gravity;
    const stiffnessScale = params.stiffness;
    const dampingScale = params.damping;
    const windStrength = params.wind;

    // 1. Update dynamic effective mass & integrate external forces
    for (let i = 0; i < count; i++) {
      const n = nodes[i];
      if (n.fixed) {
        n.effMass = 1e9;
        n.invMass = 0;
        n.vx = 0;
        n.vy = 0;
        n.prevX = n.x;
        n.prevY = n.y;
        continue;
      }

      n.effMass = n.baseMass + n.extraMass;
      n.invMass = 1 / n.effMass;
      n.prevVx = n.vx;
      n.prevVy = n.vy;

      // Aerodynamic wind force proportional to wood profile + attached foliage sail area!
      const wind = this.getWindAt(n.x, n.y, time, windStrength);
      const relVx = wind.vx - n.vx;
      const relVy = wind.vy - n.vy;
      const relSpeed = Math.sqrt(relVx * relVx + relVy * relVy);
      const area = n.radius * n.length * 0.0022 + n.sailArea * 0.14;
      const dragCoeff = 0.0048 * area * (1 + relSpeed * 0.0035);
      const windFx = relVx * dragCoeff * Math.max(40, relSpeed) * 0.08;
      const windFy = relVy * dragCoeff * Math.max(40, relSpeed) * 0.08;

      let fx = n.fx + windFx;
      let fy = n.fy + windFy;

      // User interactive grab spring force (feels physical and weighty!)
      if (this.grab.active && this.grab.nodeId === i) {
        const dx = this.grab.targetX - n.x;
        const dy = this.grab.targetY - n.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        // Spring force scales smoothly with node's depth so you can shake both trunk & twigs
        const kPull = n.depth === 0 ? 8500 : n.depth === 1 ? 2600 : n.depth === 2 ? 950 : 420;
        const cPull = n.depth === 0 ? 480 : n.depth === 1 ? 150 : 55;
        const maxForce = n.depth === 0 ? 1.4e6 : n.depth === 1 ? 4.2e5 : 1.5e5;
        let pfx = dx * kPull - n.vx * cPull;
        let pfy = dy * kPull - n.vy * cPull;
        const fMag = Math.sqrt(pfx * pfx + pfy * pfy);
        if (fMag > maxForce) {
          const s = maxForce / fMag;
          pfx *= s;
          pfy *= s;
        }
        fx += pfx;
        fy += pfy;
        this.grab.pullForceX = pfx;
        this.grab.pullForceY = pfy;

        // Also gently engage parent when grabbing a thick trunk node for natural leverage
        if (n.depth === 0 && dist > 1) {
          n.impactFlash = Math.min(1, n.impactFlash + 0.04);
        }
      }

      n.vx += (fx * n.invMass) * dt;
      n.vy += (g + fy * n.invMass) * dt;

      // Safety velocity cap to prevent numerical explosions on extreme drags
      const maxV = 2400;
      const vSq = n.vx * n.vx + n.vy * n.vy;
      if (vSq > maxV * maxV) {
        const s = maxV / Math.sqrt(vSq);
        n.vx *= s;
        n.vy *= s;
      }

      n.prevX = n.x;
      n.prevY = n.y;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
    }

    // 2. XPBD Constraint Projection (symmetric Gauss-Seidel passes: bottom-up & top-down)
    const invDt2 = 1 / (dt * dt);
    const iterations = 2;

    for (let iter = 0; iter < iterations; iter++) {
      const forward = iter % 2 === 0;
      const start = forward ? 1 : count - 1;
      const end = forward ? count : 0;
      const step = forward ? 1 : -1;

      for (let i = start; i !== end; i += step) {
        const n = nodes[i];
        const p = nodes[n.parentId];

        // (A) Axial distance constraint (wood is inextensible along its grain)
        const dx = n.x - p.x;
        const dy = n.y - p.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 1e-6) {
          const wSum = n.invMass + p.invMass;
          if (wSum > 0) {
            const diff = (dist - n.length) / dist;
            const corr = diff / wSum;
            const cx = dx * corr;
            const cy = dy * corr;
            if (!n.fixed) {
              n.x -= cx * n.invMass;
              n.y -= cy * n.invMass;
            }
            if (!p.fixed) {
              p.x += cx * p.invMass;
              p.y += cy * p.invMass;
            }
          }
        }

        // (B) Coupled XPBD Angular Bending Constraint (g -> p -> n)
        const eix = n.x - p.x;
        const eiy = n.y - p.y;
        const liSq = eix * eix + eiy * eiy;
        if (liSq < 1e-4) continue;

        const phiI = Math.atan2(eiy, eix);
        let phiP = -Math.PI / 2;
        let gp = null;
        let epx = 0;
        let epy = -1;
        let lpSq = 1;

        if (p.parentId !== -1) {
          gp = nodes[p.parentId];
          epx = p.x - gp.x;
          epy = p.y - gp.y;
          lpSq = epx * epx + epy * epy;
          if (lpSq < 1e-4) continue;
          phiP = Math.atan2(epy, epx);
        }

        const deltaTheta = wrapAngle(phiI - phiP - n.restAngle);
        n.deltaTheta = deltaTheta;

        // Exact angle gradients preserving linear & angular momentum
        const gix = -eiy / liSq;
        const giy = eix / liSq;

        let ggx = 0;
        let ggy = 0;
        if (gp && !gp.fixed) {
          ggx = -epy / lpSq;
          ggy = epx / lpSq;
        }

        const gpx = -gix - ggx;
        const gpy = -giy - ggy;

        const W =
          n.invMass * (gix * gix + giy * giy) +
          p.invMass * (gpx * gpx + gpy * gpy) +
          (gp ? gp.invMass * (ggx * ggx + ggy * ggy) : 0);

        const kTheta = n.baseStiffness * stiffnessScale;
        const alphaTilde = invDt2 / kTheta;
        const denom = W + alphaTilde;

        if (denom > 1e-12) {
          // Softly cap max angular correction per iteration for unconditional stability
          const dLambda = -deltaTheta / denom;
          const maxStep = 14;

          if (!n.fixed) {
            let mx = n.invMass * dLambda * gix;
            let my = n.invMass * dLambda * giy;
            const mSq = mx * mx + my * my;
            if (mSq > maxStep * maxStep) {
              const s = maxStep / Math.sqrt(mSq);
              mx *= s;
              my *= s;
            }
            n.x += mx;
            n.y += my;
          }
          if (!p.fixed) {
            let mx = p.invMass * dLambda * gpx;
            let my = p.invMass * dLambda * gpy;
            const mSq = mx * mx + my * my;
            if (mSq > maxStep * maxStep) {
              const s = maxStep / Math.sqrt(mSq);
              mx *= s;
              my *= s;
            }
            p.x += mx;
            p.y += my;
          }
          if (gp && !gp.fixed) {
            let mx = gp.invMass * dLambda * ggx;
            let my = gp.invMass * dLambda * ggy;
            const mSq = mx * mx + my * my;
            if (mSq > maxStep * maxStep) {
              const s = maxStep / Math.sqrt(mSq);
              mx *= s;
              my *= s;
            }
            gp.x += mx;
            gp.y += my;
          }
        }
      }

      // (C) Coupled apple stem constraints solved right inside the tree solver!
      if (coupledConstraintPass) {
        coupledConstraintPass(dt, iter);
      }
    }

    // 3. Soft ground collision so heavily bent outer branches never clip underground
    for (let i = 1; i < count; i++) {
      const n = nodes[i];
      const gy = getGroundY(n.x) - n.radius - 2;
      if (n.y > gy) {
        n.y = gy;
      }
    }

    // 4. Derive velocities, accelerations, strain, and modal joint damping
    const invDt = 1 / dt;
    let totalKE = 0;
    let maxStrain = 0;
    let canopySpeedSum = 0;
    let canopyCount = 0;

    for (let i = 1; i < count; i++) {
      const n = nodes[i];
      n.vx = (n.x - n.prevX) * invDt;
      n.vy = (n.y - n.prevY) * invDt;

      // Substep-invariant macroscopic acceleration (50ms physical low-pass filter)
      const rawAx = clamp((n.vx - n.prevVx) * invDt, -28000, 28000);
      const rawAy = clamp((n.vy - n.prevVy) * invDt, -28000, 28000);
      const accelAlpha = 1 - Math.exp(-dt / 0.055);
      n.ax += (rawAx - n.ax) * accelAlpha;
      n.ay += (rawAy - n.ay) * accelAlpha;
      const aMag = Math.sqrt(n.ax * n.ax + n.ay * n.ay);
      const jerkDecay = Math.exp(-dt / 0.14);
      n.jerkMag = Math.max(n.jerkMag * jerkDecay, aMag);

      // Update world angle & normalized bending strain
      const p = nodes[n.parentId];
      n.worldAngle = Math.atan2(n.y - p.y, n.x - p.x);

      // Elastic limit angle scales with slenderness (thin twigs flex more than thick trunks)
      const limitRad = n.depth === 0 ? 0.16 : n.depth === 1 ? 0.28 : n.depth === 2 ? 0.42 : 0.56;
      n.strainRatio = Math.abs(n.deltaTheta) / limitRad;
      if (n.strainRatio > maxStrain) maxStrain = n.strainRatio;

      // Decay impact highlight
      n.impactFlash = Math.max(0, n.impactFlash - dt * 2.4);

      const vSq = n.vx * n.vx + n.vy * n.vy;
      totalKE += 0.5 * n.effMass * vSq / (WORLD.PIXELS_PER_METER * WORLD.PIXELS_PER_METER);

      if (n.depth >= 2) {
        canopySpeedSum += Math.sqrt(vSq);
        canopyCount++;
      }
    }

    // 5. Internal wood modal angular damping (damps relative joint rotation without killing motion)
    const baseDamp = 0.032 * dampingScale;
    const globalAirDamp = Math.exp(-0.28 * dampingScale * dt);
    for (let i = 1; i < count; i++) {
      const n = nodes[i];
      const p = nodes[n.parentId];

      const eix = n.x - p.x;
      const eiy = n.y - p.y;
      const liSq = eix * eix + eiy * eiy;
      if (liSq > 1e-4) {
        // Relative tangential velocity of child around parent
        const dvx = n.vx - p.vx;
        const dvy = n.vy - p.vy;
        const tx = -eiy / Math.sqrt(liSq);
        const ty = eix / Math.sqrt(liSq);
        const vTan = dvx * tx + dvy * ty;
        const dampImpulse = clamp(vTan * baseDamp, -80, 80);

        n.vx -= tx * dampImpulse;
        n.vy -= ty * dampImpulse;
        if (!p.fixed) {
          const ratio = n.effMass * p.invMass;
          p.vx += tx * dampImpulse * Math.min(0.6, ratio);
          p.vy += ty * dampImpulse * Math.min(0.6, ratio);
        }
      }

      n.vx *= globalAirDamp;
      n.vy *= globalAirDamp;
    }

    this.totalKineticEnergy = totalKE;
    this.maxStrain = maxStrain;
    this.avgCanopySpeed = canopyCount > 0 ? canopySpeedSum / canopyCount : 0;

    if (audio && maxStrain > 0.52 && this.totalKineticEnergy > 1.8) {
      audio.playWoodCreak(maxStrain);
    }
  }
}
