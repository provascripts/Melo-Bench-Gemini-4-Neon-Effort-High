/**
 * Living fauna physically coupled to the apple tree:
 * - Pettirosso (Robin, 0.28 kg): flies, perches lightly on twigs, hops, chirps, startles on jolts.
 * - Corvo (Crow, 1.85 kg): swoops in with heavy landing impulse, walks along branches, shakes fruit.
 * - Scoiattolo (Red Squirrel, 1.3 kg): climbs trunk, traverses branch graph, leaps ballistically
 *   between limbs with Newton's 3rd-law push-off & landing impulses, nudges apples.
 * - Gatto (Tabby Cat, 5.4 kg): climbs onto sturdy boughs, visibly bows limbs under heavy shifting
 *   load, balances with swaying tail, leaps gracefully off under extreme sway.
 */

import {
  WORLD,
  clamp,
  wrapAngle,
  getGroundY,
  getGroundNormal,
} from './math.js';

export const ANIMAL_SPECS = {
  robin: {
    id: 'robin',
    label: 'Pettirosso',
    mass: 0.28,
    radius: 10,
    canFly: true,
    minDepth: 2,
    maxDepth: 3,
    walkSpeed: 38,
    startleJerk: 1450,
    colorPrimary: '#7d5b42',
    colorAccent: '#e2632b',
  },
  crow: {
    id: 'crow',
    label: 'Corvo',
    mass: 1.85,
    radius: 15,
    canFly: true,
    minDepth: 1,
    maxDepth: 2,
    walkSpeed: 46,
    startleJerk: 2550,
    colorPrimary: '#242933',
    colorAccent: '#4b5568',
  },
  squirrel: {
    id: 'squirrel',
    label: 'Scoiattolo',
    mass: 1.32,
    radius: 13,
    canFly: false,
    minDepth: 0,
    maxDepth: 3,
    walkSpeed: 108,
    startleJerk: 3250,
    colorPrimary: '#c65d28',
    colorAccent: '#f2d3b1',
  },
  cat: {
    id: 'cat',
    label: 'Gatto',
    mass: 5.4,
    radius: 20,
    canFly: false,
    minDepth: 0,
    maxDepth: 2,
    walkSpeed: 64,
    startleJerk: 3700,
    colorPrimary: '#d98a3c',
    colorAccent: '#fae5c8',
  },
};

export class AnimalSystem {
  constructor(tree, entities, audio) {
    this.tree = tree;
    this.entities = entities;
    this.audio = audio;

    this.animals = [];
    this.autonomous = true;
    this.spawnTimer = 3.5;
    this.nextId = 1;
    this.totalAnimalLoadKg = 0;

    // Seed an inviting living scene right away: a robin gliding in + a squirrel on the tree
    this.spawnAnimal('robin', null);
    this.spawnAnimal('squirrel', null);
  }

  /**
   * Spawn an animal. If targetPos { x, y } is provided, directs it to the closest suitable branch!
   */
  spawnAnimal(speciesId, targetPos = null) {
    const spec = ANIMAL_SPECS[speciesId] || ANIMAL_SPECS.robin;
    const tree = this.tree;

    // Cap population gracefully so performance stays crisp
    if (this.animals.length >= 12) {
      this.animals.shift();
    }

    let targetSegIndex = -1;
    let targetT = 0.55;

    if (targetPos) {
      const nearest = tree.findNearestSegment(targetPos.x, targetPos.y, 260, spec.minDepth);
      if (nearest) {
        const seg = tree.segments[nearest.segIndex];
        if (seg.depth <= spec.maxDepth) {
          targetSegIndex = nearest.segIndex;
          targetT = clamp(nearest.t, 0.2, 0.85);
        }
      }
    }

    if (targetSegIndex === -1) {
      targetSegIndex = this._pickRandomBranch(spec.minDepth, spec.maxDepth);
      targetT = 0.35 + Math.random() * 0.45;
    }

    const fromLeft = targetPos ? targetPos.x < WORLD.ROOT_X : Math.random() < 0.5;

    const animal = {
      id: this.nextId++,
      species: spec.id,
      label: spec.label,
      mass: spec.mass,
      radius: spec.radius,
      canFly: spec.canFly,
      spec,

      // State: 'flying' | 'perched' | 'walking_ground' | 'climbing' | 'leaping' | 'leaving'
      state: 'flying',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      facing: fromLeft ? 1 : -1,
      bodyAngle: 0,

      // Branch attachment state
      segIndex: -1,
      segT: 0.5,
      segDir: 1, // +1 moving toward child node, -1 moving toward parent node

      // Navigation targets
      targetSegIndex,
      targetT,
      stateTimer: 1.5 + Math.random() * 3.0,
      decisionTimer: 1.2 + Math.random() * 2.5,
      lifetime: 0,
      maxLifetime: 38 + Math.random() * 28,

      // Animation state
      wingPhase: Math.random() * Math.PI * 2,
      stridePhase: Math.random() * Math.PI * 2,
      tailAngle: 0,
      tailVel: 0,
      peckPhase: 0,
      startleCooldown: 0,
    };

    if (spec.canFly) {
      // Birds enter gracefully from off-screen sky (or directly toward clicked branch)
      animal.state = 'flying';
      animal.x = fromLeft ? -45 : WORLD.WIDTH + 45;
      animal.y = 85 + Math.random() * 190;
      animal.vx = fromLeft ? 210 : -210;
      animal.vy = 10;
    } else {
      // Squirrel or Cat: if user clicked a specific branch, let them leap/climb right toward it;
      // otherwise trot in from the orchard meadow toward the trunk!
      if (targetPos && targetPos.y < WORLD.BASE_GROUND_Y - 75) {
        // Place directly at base of trunk or leaping onto target branch for instant responsive fun
        const pt = tree.getSegmentPoint(targetSegIndex, targetT);
        animal.state = 'leaping';
        animal.x = pt.x + (fromLeft ? -70 : 70);
        animal.y = pt.y - 68;
        animal.vx = (pt.x - animal.x) * 2.2;
        animal.vy = -80;
        animal.facing = animal.vx >= 0 ? 1 : -1;
      } else {
        animal.state = 'walking_ground';
        animal.x = fromLeft ? 70 + Math.random() * 110 : WORLD.WIDTH - 70 - Math.random() * 110;
        animal.y = getGroundY(animal.x) - spec.radius * 0.7;
        animal.facing = animal.x < WORLD.ROOT_X ? 1 : -1;
      }
    }

    this.animals.push(animal);
    return animal;
  }

  clearAll() {
    this.animals = [];
    this.totalAnimalLoadKg = 0;
  }

  _pickRandomBranch(minDepth, maxDepth, excludeSegIndex = -1) {
    const candidates = [];
    for (let i = 0; i < this.tree.segments.length; i++) {
      const seg = this.tree.segments[i];
      if (seg.depth >= minDepth && seg.depth <= maxDepth && i !== excludeSegIndex) {
        candidates.push(i);
      }
    }
    if (candidates.length === 0) return 0;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  /**
   * Apply continuous gravitational + inertial loads of all perched/climbing animals
   * onto the tree nodes BEFORE the XPBD tree physics step!
   */
  applyLoadsToTree() {
    let totalLoad = 0;
    for (let i = 0; i < this.animals.length; i++) {
      const a = this.animals[i];
      if ((a.state === 'perched' || a.state === 'climbing') && a.segIndex >= 0) {
        this.tree.addAnimalSegmentLoad(a.segIndex, a.segT, a.mass);
        totalLoad += a.mass;
      }
    }
    this.totalAnimalLoadKg = totalLoad;
  }

  /**
   * Step all animals (behavior, flight, branch graph walking, ballistic leaping, startle reactions).
   */
  step(dt, time, params) {
    const tree = this.tree;
    const g = params.gravity;

    // Autonomous living orchard spawner
    if (this.autonomous) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = 6.5 + Math.random() * 5.5;
        if (this.animals.length < 4) {
          const r = Math.random();
          const sp = r < 0.44 ? 'robin' : r < 0.72 ? 'squirrel' : r < 0.90 ? 'crow' : 'cat';
          this.spawnAnimal(sp, null);
        }
      }
    }

    for (let i = this.animals.length - 1; i >= 0; i--) {
      const a = this.animals[i];
      a.lifetime += dt;
      a.startleCooldown = Math.max(0, a.startleCooldown - dt);

      if (a.state === 'flying') {
        this._stepFlying(a, dt, time);
      } else if (a.state === 'leaving') {
        this._stepLeaving(a, dt);
        if (a.x < -140 || a.x > WORLD.WIDTH + 140 || a.y < -140) {
          this.animals.splice(i, 1);
          continue;
        }
      } else if (a.state === 'walking_ground') {
        this._stepGroundWalk(a, dt);
        if (a.lifetime > a.maxLifetime && (a.x < -90 || a.x > WORLD.WIDTH + 90)) {
          this.animals.splice(i, 1);
          continue;
        }
      } else if (a.state === 'perched' || a.state === 'climbing') {
        this._stepOnBranch(a, dt, time, g);
      } else if (a.state === 'leaping') {
        this._stepLeaping(a, dt, g);
      }

      // Secondary physics: springy tail motion reacting to acceleration & orientation
      const targetTail = -a.bodyAngle * 0.65 - clamp(a.vx * 0.0022, -0.7, 0.7);
      const tailErr = wrapAngle(targetTail - a.tailAngle);
      a.tailVel += (tailErr * 28 - a.tailVel * 5.2) * dt;
      a.tailAngle = wrapAngle(a.tailAngle + a.tailVel * dt);
    }
  }

  _stepFlying(a, dt, time) {
    const pt = this.tree.getSegmentPoint(a.targetSegIndex, a.targetT);
    // Aim slightly above the branch surface to swoop cleanly onto it
    const goalX = pt.x;
    const goalY = pt.y - pt.r - a.radius * 0.78;
    const dx = goalX - a.x;
    const dy = goalY - a.y;
    const dist = Math.hypot(dx, dy);

    a.wingPhase += dt * (a.species === 'robin' ? 24 : 13.5);

    const cruiseSpeed = a.species === 'robin' ? 255 : 225;
    const desiredSpeed = Math.min(cruiseSpeed, 80 + dist * 2.4);
    const desVx = dist > 1 ? (dx / dist) * desiredSpeed : 0;
    const desVy = dist > 1 ? (dy / dist) * desiredSpeed + Math.sin(time * 5 + a.id) * 18 : 0;

    a.vx += (desVx - a.vx) * Math.min(1, 5.2 * dt);
    a.vy += (desVy - a.vy) * Math.min(1, 5.2 * dt);
    a.x += a.vx * dt;
    a.y += a.vy * dt;

    if (Math.abs(a.vx) > 15) a.facing = a.vx >= 0 ? 1 : -1;
    a.bodyAngle = clamp(a.vy * 0.0022 * a.facing, -0.45, 0.45);

    // Touchdown on branch! Apply REAL landing momentum impulse!
    if (dist < 16) {
      a.state = 'perched';
      a.segIndex = a.targetSegIndex;
      a.segT = a.targetT;
      a.decisionTimer = 1.6 + Math.random() * 3.2;

      // Landing impact impulse transferred to the branch (crow makes a noticeable dip & bounce!)
      const landingVy = Math.max(135, Math.abs(a.vy) + 95);
      const jx = a.vx * a.mass * 0.65;
      const jy = landingVy * a.mass * 1.35;
      this.tree.applySegmentImpulse(a.segIndex, a.segT, jx, jy, clamp(a.mass * 0.35, 0.15, 0.9));

      if (this.audio) {
        if (a.mass > 1.0) {
          this.audio.playWoodImpact(clamp(a.mass * 0.25, 0.15, 0.55), pt.r, false);
        }
        if (Math.random() < 0.72) {
          this.audio.playAnimalSound(a.species);
        }
      }
      if (a.mass > 1.0) {
        this.entities.spawnShockwave(pt.x, pt.y, 24, '#8db564');
      }
    }
  }

  _stepLeaving(a, dt) {
    a.wingPhase += dt * (a.species === 'robin' ? 26 : 15);
    const dir = a.facing >= 0 ? 1 : -1;
    a.vx += (dir * 290 - a.vx) * Math.min(1, 3.5 * dt);
    a.vy += (-115 - a.vy) * Math.min(1, 2.8 * dt);
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.bodyAngle = -0.25 * dir;
  }

  _stepGroundWalk(a, dt) {
    const rootX = WORLD.ROOT_X;
    const leaving = a.lifetime > a.maxLifetime;
    const goalX = leaving ? (a.x < rootX ? -120 : WORLD.WIDTH + 120) : rootX;
    const dir = goalX >= a.x ? 1 : -1;
    a.facing = dir;

    const speed = a.spec.walkSpeed * (a.species === 'squirrel' ? 1.1 : 0.95);
    a.vx = dir * speed;
    a.x += a.vx * dt;
    a.y = getGroundY(a.x) - a.radius * 0.62;
    const { slope } = getGroundNormal(a.x);
    a.bodyAngle = Math.atan(slope);
    a.stridePhase += dt * (speed * 0.17);

    // Reached tree trunk -> hop onto trunk and climb up!
    if (!leaving && Math.abs(a.x - rootX) < 28) {
      a.state = 'climbing';
      a.segIndex = 0; // base trunk segment
      a.segT = 0.15;
      a.segDir = 1;
      a.decisionTimer = 0.8 + Math.random() * 1.4;
      // Push-off hop onto trunk
      this.tree.applySegmentImpulse(0, 0.2, dir * a.mass * 40, -a.mass * 50, 0.25);
    }
  }

  _stepOnBranch(a, dt, time, g) {
    const tree = this.tree;
    const seg = tree.segments[a.segIndex];
    const p = tree.nodes[seg.parentId];
    const c = tree.nodes[seg.nodeId];

    // Check if branch is jolting violently or a projectile just passed nearby -> STARTLE!
    const localJerk = p.jerkMag * (1 - a.segT) + c.jerkMag * a.segT;
    let nearProjectile = false;
    for (let k = 0; k < this.entities.projectiles.length; k++) {
      const pr = this.entities.projectiles[k];
      const dSq = (pr.x - a.x) * (pr.x - a.x) + (pr.y - a.y) * (pr.y - a.y);
      if (dSq < 68 * 68 && (pr.vx * pr.vx + pr.vy * pr.vy) > 150 * 150) {
        nearProjectile = true;
        break;
      }
    }

    if (a.startleCooldown <= 0 && (localJerk > a.spec.startleJerk || nearProjectile)) {
      this._triggerStartle(a, g);
      return;
    }

    // Movement along branch (shifting center of mass in real time!)
    a.decisionTimer -= dt;
    const segLen = Math.max(12, c.length);

    if (a.state === 'climbing') {
      // Squirrels and cats traverse the tree graph (trunk -> boughs -> secondary -> twigs)
      const moveSpeed = a.spec.walkSpeed * (seg.depth === 0 ? 1.1 : 0.92);
      const dtParam = (moveSpeed / segLen) * dt * a.segDir;
      a.segT += dtParam;
      a.stridePhase += dt * (moveSpeed * 0.18);

      // Occasionally pause to perch/balance on a scenic limb
      if (seg.depth >= 1 && a.decisionTimer <= 0) {
        a.state = 'perched';
        a.decisionTimer = a.species === 'cat' ? 3.2 + Math.random() * 3.8 : 1.4 + Math.random() * 2.2;
      }

      // Handle segment transitions along the connected tree hierarchy
      if (a.segT >= 1.0) {
        // Reached child node -> pick a child branch within depth limits, or leap/turn around
        const childSegs = [];
        for (let s = 0; s < tree.segments.length; s++) {
          const cand = tree.segments[s];
          if (cand.parentId === seg.nodeId && cand.depth <= a.spec.maxDepth) {
            childSegs.push(s);
          }
        }
        if (childSegs.length > 0) {
          a.segIndex = childSegs[Math.floor(Math.random() * childSegs.length)];
          a.segT = 0.04;
          a.segDir = 1;
        } else {
          // Reached tip of branch! Squirrel may leap to another branch; cat turns back carefully
          if (a.species === 'squirrel' && Math.random() < 0.65) {
            this._leapToNearbyBranch(a, g);
            return;
          } else {
            a.segT = 0.96;
            a.segDir = -1;
            a.state = 'perched';
            a.decisionTimer = 1.6 + Math.random() * 2.0;
          }
        }
      } else if (a.segT <= 0.0) {
        // Reached parent node -> climb down to parent segment or branch out to sibling
        if (seg.parentId === 0) {
          // Back at ground!
          a.state = 'walking_ground';
          a.segIndex = -1;
          a.y = getGroundY(a.x) - a.radius * 0.62;
          return;
        }
        const parentNode = tree.nodes[seg.parentId];
        // Either pick a sibling branch or go down toward trunk
        const siblingSegs = [];
        for (let s = 0; s < tree.segments.length; s++) {
          const cand = tree.segments[s];
          if (cand.parentId === seg.parentId && s !== a.segIndex && cand.depth <= a.spec.maxDepth) {
            siblingSegs.push(s);
          }
        }
        if (siblingSegs.length > 0 && a.lifetime < a.maxLifetime && Math.random() < 0.58) {
          a.segIndex = siblingSegs[Math.floor(Math.random() * siblingSegs.length)];
          a.segT = 0.05;
          a.segDir = 1;
        } else {
          // Find segment ending at parentNode
          const downSeg = tree.segments.findIndex((cand) => cand.nodeId === parentNode.id);
          if (downSeg >= 0) {
            a.segIndex = downSeg;
            a.segT = 0.96;
            a.segDir = -1;
          } else {
            a.segT = 0.05;
            a.segDir = 1;
          }
        }
      }
    } else if (a.state === 'perched') {
      // Birds occasionally hop gently along their twig or fly to a new branch
      if (a.canFly) {
        a.peckPhase = Math.max(0, a.peckPhase - dt * 4);
        if (a.decisionTimer <= 0) {
          if (a.lifetime > a.maxLifetime && this.autonomous) {
            this._takeOff(a, true);
            return;
          }
          const roll = Math.random();
          if (roll < 0.42) {
            // Short playful hop along same branch (shifting load slightly!)
            const hopDir = a.segT > 0.72 ? -1 : a.segT < 0.28 ? 1 : (Math.random() < 0.5 ? -1 : 1);
            a.segT = clamp(a.segT + hopDir * (0.14 + Math.random() * 0.16), 0.15, 0.88);
            a.facing = hopDir * (Math.cos(c.worldAngle) >= 0 ? 1 : -1);
            this.tree.applySegmentImpulse(a.segIndex, a.segT, 0, a.mass * 75, 0.15);
            a.decisionTimer = 1.4 + Math.random() * 2.5;
          } else if (roll < 0.72) {
            // Chirp / peck nearby apple!
            a.peckPhase = 1.0;
            if (this.audio && Math.random() < 0.55) this.audio.playAnimalSound(a.species);
            this._nudgeNearbyApple(a, 140);
            a.decisionTimer = 1.6 + Math.random() * 2.6;
          } else {
            // Fly to another branch!
            this._takeOff(a, false);
            return;
          }
        }
      } else {
        // Squirrel or Cat perched on a branch
        if (a.decisionTimer <= 0) {
          if (a.species === 'squirrel') {
            this._nudgeNearbyApple(a, 240);
            if (Math.random() < 0.45) {
              this._leapToNearbyBranch(a, g);
              return;
            }
          } else if (a.species === 'cat') {
            this._nudgeNearbyApple(a, 320);
            // If branch is bending very steeply under the cat, leap gracefully to ground!
            if (Math.abs(Math.sin(c.worldAngle)) > 0.85 && seg.depth >= 2) {
              this._leapToGround(a, g);
              return;
            }
          }
          a.state = 'climbing';
          a.segDir = a.lifetime > a.maxLifetime ? -1 : (Math.random() < 0.62 ? 1 : -1);
          a.decisionTimer = 1.6 + Math.random() * 2.5;
        }
      }
    }

    // Update exact world pose anchored atop the branch surface
    const pt = tree.getSegmentPoint(a.segIndex, a.segT);
    const branchAngle = pt.angle;
    // Normal pointing generally upward relative to branch
    let nx = Math.sin(branchAngle);
    let ny = -Math.cos(branchAngle);
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }

    const offset = pt.r + a.radius * 0.66;
    a.x = pt.x + nx * offset;
    a.y = pt.y + ny * offset;
    a.vx = pt.vx;
    a.vy = pt.vy;

    // Facing & body tilt matching branch slope
    if (a.state === 'climbing') {
      const moveX = Math.cos(branchAngle) * a.segDir;
      if (Math.abs(moveX) > 0.15) a.facing = moveX >= 0 ? 1 : -1;
      // Align body with branch tangent
      const tangentAngle = a.segDir > 0 ? branchAngle : wrapAngle(branchAngle + Math.PI);
      const localTilt = a.facing > 0 ? tangentAngle : wrapAngle(Math.PI - tangentAngle);
      a.bodyAngle = clamp(localTilt, -1.35, 1.35);
    } else {
      // Perched upright with subtle branch sway coupling
      const gentleSlope = Math.atan2(ny, nx) + Math.PI / 2;
      a.bodyAngle = clamp(gentleSlope * 0.65, -0.55, 0.55);
    }
  }

  _takeOff(a, leaveScene) {
    // Newton's 3rd law: wing push-off kicks the departure branch downward!
    if (a.segIndex >= 0) {
      this.tree.applySegmentImpulse(a.segIndex, a.segT, 0, a.mass * 165, 0.25);
    }
    a.segIndex = -1;
    a.vy = -135;
    a.vx = a.facing * 140;
    if (leaveScene) {
      a.state = 'leaving';
    } else {
      a.state = 'flying';
      a.targetSegIndex = this._pickRandomBranch(a.spec.minDepth, a.spec.maxDepth, a.segIndex);
      a.targetT = 0.28 + Math.random() * 0.55;
    }
    if (this.audio && Math.random() < 0.6) {
      this.audio.playAnimalSound(a.species);
    }
  }

  _leapToNearbyBranch(a, g) {
    const tree = this.tree;
    // Find an appealing branch 70..230 units away
    let bestSeg = -1;
    let bestT = 0.5;
    let bestScore = -1e9;
    for (let s = 0; s < tree.segments.length; s++) {
      const seg = tree.segments[s];
      if (s === a.segIndex || seg.depth < 1 || seg.depth > a.spec.maxDepth) continue;
      const t = 0.4 + Math.random() * 0.35;
      const pt = tree.getSegmentPoint(s, t);
      const dist = Math.hypot(pt.x - a.x, pt.y - a.y);
      if (dist > 65 && dist < 245) {
        const score = -Math.abs(dist - 140) + (Math.random() * 60);
        if (score > bestScore) {
          bestScore = score;
          bestSeg = s;
          bestT = t;
        }
      }
    }

    if (bestSeg === -1) {
      this._leapToGround(a, g);
      return;
    }

    const pt = tree.getSegmentPoint(bestSeg, bestT);
    const flightTime = clamp(Math.hypot(pt.x - a.x, pt.y - a.y) / 310, 0.32, 0.72);
    const vx = (pt.x - a.x) / flightTime;
    const vy = (pt.y - pt.r - a.radius * 0.7 - a.y - 0.5 * g * flightTime * flightTime) / flightTime;

    // Equal-and-opposite Newton's 3rd-law kick on departure branch!!
    if (a.segIndex >= 0) {
      this.tree.applySegmentImpulse(a.segIndex, a.segT, -vx * a.mass * 0.9, -vy * a.mass * 0.95, 0.55);
    }

    a.state = 'leaping';
    a.segIndex = -1;
    a.targetSegIndex = bestSeg;
    a.targetT = bestT;
    a.vx = clamp(vx, -460, 460);
    a.vy = clamp(vy, -560, 120);
    a.facing = a.vx >= 0 ? 1 : -1;
    a.startleCooldown = 0.45;
  }

  _leapToGround(a, g) {
    const dir = a.x < WORLD.ROOT_X ? -1 : 1;
    const vx = dir * (110 + Math.random() * 90);
    const vy = -170 - Math.random() * 70;
    if (a.segIndex >= 0) {
      // Heavy cat leaping off makes the bent bough spring upward dramatically!
      this.tree.applySegmentImpulse(a.segIndex, a.segT, -vx * a.mass * 0.75, -vy * a.mass * 0.85, 0.7);
    }
    a.state = 'leaping';
    a.segIndex = -1;
    a.targetSegIndex = -1;
    a.vx = vx;
    a.vy = vy;
    a.facing = dir;
    a.startleCooldown = 0.6;
  }

  _triggerStartle(a, g) {
    a.startleCooldown = 1.2;
    if (a.canFly) {
      this._takeOff(a, false);
    } else if (a.species === 'squirrel') {
      this._leapToNearbyBranch(a, g);
    } else {
      this._leapToGround(a, g);
    }
  }

  _stepLeaping(a, dt, g) {
    a.vy += g * dt;
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.bodyAngle = clamp(Math.atan2(a.vy, Math.abs(a.vx) + 40) * a.facing, -0.75, 0.75);

    // Check landing on target branch (or any nearby sturdy branch while descending!)
    if (a.vy > -20 && a.targetSegIndex >= 0) {
      const pt = this.tree.getSegmentPoint(a.targetSegIndex, a.targetT);
      const dist = Math.hypot(a.x - pt.x, a.y - (pt.y - pt.r - a.radius * 0.6));
      if (dist < 24) {
        a.state = 'perched';
        a.segIndex = a.targetSegIndex;
        a.segT = a.targetT;
        a.decisionTimer = 1.2 + Math.random() * 2.2;

        // Real landing impact impulse transferred into the arrival branch!
        this.tree.applySegmentImpulse(
          a.segIndex,
          a.segT,
          a.vx * a.mass * 0.75,
          Math.max(120, a.vy) * a.mass * 1.15,
          clamp(a.mass * 0.25, 0.2, 0.95)
        );
        if (this.audio) {
          this.audio.playWoodImpact(clamp(a.mass * 0.16, 0.1, 0.6), pt.r, false);
        }
        this.entities.spawnShockwave(pt.x, pt.y, 20 + a.mass * 4, '#d6a45c');
        return;
      }
    }

    // Check landing on meadow grass
    const gy = getGroundY(a.x) - a.radius * 0.62;
    if (a.y >= gy) {
      a.y = gy;
      a.vx = 0;
      a.vy = 0;
      a.state = 'walking_ground';
      a.targetSegIndex = -1;
      this.entities.spawnParticles(a.x, gy + 4, 6, '#5e8537', 75, 0.45);
    }
  }

  /**
   * Curious animals nudging/pecking a nearby hanging apple can bump it loose!
   */
  _nudgeNearbyApple(a, nudgeImpulse) {
    for (let i = 0; i < this.entities.apples.length; i++) {
      const ap = this.entities.apples[i];
      if (!ap.attached) continue;
      const dx = ap.x - a.x;
      const dy = ap.y - a.y;
      if (dx * dx + dy * dy < 38 * 38) {
        ap.vx += a.facing * nudgeImpulse;
        ap.vy += 65;
        ap.fatigue += 0.42;
        if (ap.fatigue >= 0.95 || a.mass > 4.0) {
          this.entities.detachApple(ap);
        }
        break;
      }
    }
  }
}
