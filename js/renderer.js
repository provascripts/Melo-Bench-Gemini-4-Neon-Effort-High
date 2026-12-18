/**
 * High-craft 2D Canvas renderer for the golden-hour orchard apple tree simulation:
 * - Atmospheric sunlit sky, drifting clouds, distant rolling hills, dappled canopy shadow
 * - Contoured meadow with wind-reactive grass blades & wildflowers
 * - Smooth tapered botanical wood with directional sunlight, bark grain, and root flare
 * - Two-layer individual leaf canopy (back/front depth) with central veins
 * - Hand-crafted apples with curved stems, highlights, and ripeness coloration
 * - Expressive articulated animals (robin, crow, squirrel, tabby cat)
 * - Slingshot ballistic trajectory preview, grab tether, wind ribbons, and Physics X-Ray HUD
 */

import {
  WORLD,
  createRNG,
  clamp,
  getGroundY,
  sampleAmbientWind,
} from './math.js';

export class OrchardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    // Viewport transform (world coords <-> CSS pixel coords)
    this.view = {
      width: 1200,
      height: 760,
      dpr: 1,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      worldLeft: 0,
      worldRight: WORLD.WIDTH,
      worldTop: 0,
      worldBottom: WORLD.HEIGHT,
    };

    // Pre-generate static decorative grass tufts, wildflowers, and drifting clouds
    this._initScenery();
  }

  _initScenery() {
    const rng = createRNG(90210);
    this.clouds = [
      { x: 140, y: 112, scale: 1.15, speed: 6.5, alpha: 0.62 },
      { x: 540, y: 82, scale: 0.85, speed: 4.8, alpha: 0.52 },
      { x: 960, y: 128, scale: 1.32, speed: 7.4, alpha: 0.58 },
      { x: 1320, y: 94, scale: 0.95, speed: 5.5, alpha: 0.45 },
    ];

    this.grassTufts = [];
    for (let x = -420; x <= WORLD.WIDTH + 420; x += 11) {
      const jitterX = x + (rng() - 0.5) * 9;
      this.grassTufts.push({
        x: jitterX,
        height: 11 + rng() * 16,
        lean: (rng() - 0.5) * 0.25,
        hue: 84 + rng() * 24,
        light: 26 + rng() * 14,
        phase: rng() * Math.PI * 2,
        hasFlower: rng() < 0.085,
        flowerColor: rng() < 0.55 ? '#fff6d6' : rng() < 0.8 ? '#f7d154' : '#f2a2b0',
      });
    }
  }

  resize(cssWidth, cssHeight, dpr) {
    this.view.width = cssWidth;
    this.view.height = cssHeight;
    this.view.dpr = dpr;

    // Fit the logical 1200 x 760 world cleanly with breathing room for UI dock at bottom
    const scaleX = cssWidth / WORLD.WIDTH;
    const scaleY = cssHeight / WORLD.HEIGHT;
    const scale = Math.min(scaleX, scaleY) * 1.02;

    this.view.scale = scale;
    this.view.offsetX = (cssWidth - WORLD.WIDTH * scale) * 0.5;
    // Anchor slightly upward so bottom tool dock sits peacefully over lower meadow soil
    this.view.offsetY = cssHeight - WORLD.HEIGHT * scale + Math.max(0, (cssHeight - WORLD.HEIGHT * scale) * 0.12);

    this.view.worldLeft = -this.view.offsetX / scale;
    this.view.worldRight = (cssWidth - this.view.offsetX) / scale;
    this.view.worldTop = -this.view.offsetY / scale;
    this.view.worldBottom = (cssHeight - this.view.offsetY) / scale;
  }

  screenToWorld(clientX, clientY, rect) {
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.view.offsetX) / this.view.scale,
      y: (sy - this.view.offsetY) / this.view.scale,
    };
  }

  render(sim, time, uiState) {
    const ctx = this.ctx;
    const { width, height, dpr, scale, offsetX, offsetY } = this.view;

    ctx.save();
    ctx.scale(dpr, dpr);

    // --- 1. SKY & ATMOSPHERE (screen space for seamless edge-to-edge coverage) ---
    this._drawSky(ctx, width, height);

    // Enter World Coordinate Space
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    this._drawSunAndClouds(ctx, time, sim.params.wind);
    this._drawDistantHills(ctx);
    this._drawMeadowGround(ctx, sim.tree, time, sim.params.wind);

    // --- 2. BACK-LAYER CANOPY LEAVES (behind wood for lush 3D volume) ---
    this._drawLeaves(ctx, sim.entities.leaves, 0, false);

    // --- 3. APPLE TREE TRUNK, BOUGHS, BRANCHES & TWIGS ---
    this._drawTreeWood(ctx, sim.tree, uiState.showPhysics);

    // --- 4. HANGING & FALLING APPLES ---
    this._drawApples(ctx, sim.tree, sim.entities.apples, uiState.showPhysics);

    // --- 5. FRONT-LAYER CANOPY LEAVES + AIRBORNE/GROUND LEAVES ---
    this._drawLeaves(ctx, sim.entities.leaves, 1, false);
    this._drawLeaves(ctx, sim.entities.leaves, -1, true);

    // --- 6. LIVING ANIMALS ---
    this._drawAnimals(ctx, sim.animals.animals, uiState.showPhysics, sim.params.gravity);

    // --- 7. PROJECTILES & TRAILS ---
    this._drawProjectiles(ctx, sim.entities.projectiles);

    // --- 8. WIND RIBBONS & PARTICLES ---
    this._drawWindRibbons(ctx, sim.entities.windRibbons);
    this._drawParticles(ctx, sim.entities.particles);

    // --- 9. FOREGROUND GRASS BLADES (tucks fallen apples & trunk roots naturally into the meadow!) ---
    this._drawForegroundGrass(ctx, time, sim.params.wind);

    // --- 10. INTERACTIVE OVERLAYS (Grab tether, Slingshot aim arc, Physics X-Ray vectors) ---
    if (uiState.showPhysics) {
      this._drawPhysicsOverlay(ctx, sim);
    }
    this._drawInteractionGizmos(ctx, sim, uiState);

    ctx.restore();
  }

  _drawSky(ctx, width, height) {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#78aad4');
    grad.addColorStop(0.36, '#b8d7ea');
    grad.addColorStop(0.72, '#efe8d5');
    grad.addColorStop(1, '#f5dec0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  _drawSunAndClouds(ctx, time, windStrength) {
    // Warm afternoon sun halo (upper right)
    const sunX = 985;
    const sunY = 128;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 260);
    sunGrad.addColorStop(0, 'rgba(255, 250, 224, 0.92)');
    sunGrad.addColorStop(0.18, 'rgba(255, 238, 188, 0.52)');
    sunGrad.addColorStop(0.55, 'rgba(255, 224, 165, 0.16)');
    sunGrad.addColorStop(1, 'rgba(255, 224, 165, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 260, 0, Math.PI * 2);
    ctx.fill();

    // Soft drifting orchard clouds
    const span = this.view.worldRight - this.view.worldLeft + 480;
    for (const c of this.clouds) {
      const drift = time * (c.speed + windStrength * 26);
      const cx = ((c.x + drift - (this.view.worldLeft - 240)) % span + span) % span + (this.view.worldLeft - 240);
      ctx.save();
      ctx.translate(cx, c.y);
      ctx.scale(c.scale, c.scale);
      ctx.fillStyle = `rgba(255, 252, 244, ${c.alpha})`;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.arc(28, -8, 26, 0, Math.PI * 2);
      ctx.arc(58, 2, 24, 0, Math.PI * 2);
      ctx.arc(-26, 6, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawDistantHills(ctx) {
    const left = this.view.worldLeft - 40;
    const right = this.view.worldRight + 40;
    const bottom = this.view.worldBottom + 40;

    // Far misty Tuscan ridge
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    for (let x = left; x <= right; x += 40) {
      const y = 558 + Math.sin(x * 0.0024 + 0.8) * 42 + Math.cos(x * 0.0052) * 18;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(right, bottom);
    ctx.closePath();
    const farGrad = ctx.createLinearGradient(0, 510, 0, 690);
    farGrad.addColorStop(0, '#a8be9b');
    farGrad.addColorStop(1, '#8ea884');
    ctx.fillStyle = farGrad;
    ctx.fill();

    // Midground sunlit orchard slope
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    for (let x = left; x <= right; x += 32) {
      const y = 605 + Math.sin(x * 0.0036 - 0.6) * 28 + Math.sin(x * 0.0085) * 9;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(right, bottom);
    ctx.closePath();
    const midGrad = ctx.createLinearGradient(0, 575, 0, 720);
    midGrad.addColorStop(0, '#89a868');
    midGrad.addColorStop(1, '#688a4a');
    ctx.fillStyle = midGrad;
    ctx.fill();
  }

  _drawMeadowGround(ctx, tree, time, windStrength) {
    const left = this.view.worldLeft - 40;
    const right = this.view.worldRight + 40;
    const bottom = this.view.worldBottom + 60;

    // Main meadow terrain shape matching exact physics heightmap getGroundY(x)
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    for (let x = left; x <= right; x += 14) {
      ctx.lineTo(x, getGroundY(x));
    }
    ctx.lineTo(right, getGroundY(right));
    ctx.lineTo(right, bottom);
    ctx.closePath();

    const meadowGrad = ctx.createLinearGradient(0, 635, 0, bottom);
    meadowGrad.addColorStop(0, '#6c9342');
    meadowGrad.addColorStop(0.22, '#557b33');
    meadowGrad.addColorStop(0.65, '#3e5e25');
    meadowGrad.addColorStop(1, '#2f451c');
    ctx.fillStyle = meadowGrad;
    ctx.fill();

    // Subtle sunlit top grass rim highlight
    ctx.beginPath();
    for (let x = left; x <= right; x += 14) {
      const y = getGroundY(x);
      if (x === left) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(182, 214, 114, 0.42)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Dynamic dappled shadow underneath the swaying canopy
    let sumX = 0;
    let count = 0;
    for (let i = 4; i < tree.nodes.length; i++) {
      if (tree.nodes[i].depth >= 1) {
        sumX += tree.nodes[i].x;
        count++;
      }
    }
    const canopyCenterX = count > 0 ? sumX / count : WORLD.ROOT_X;
    // Shadow cast slightly to the left from the upper-right afternoon sun
    const shadowX = canopyCenterX - 58;
    const shadowY = getGroundY(shadowX) + 9;
    const shadowGrad = ctx.createRadialGradient(shadowX, shadowY, 35, shadowX, shadowY, 275);
    shadowGrad.addColorStop(0, 'rgba(26, 44, 16, 0.38)');
    shadowGrad.addColorStop(0.65, 'rgba(34, 54, 20, 0.18)');
    shadowGrad.addColorStop(1, 'rgba(34, 54, 20, 0)');
    ctx.save();
    ctx.translate(shadowX, shadowY);
    ctx.scale(1, 0.16);
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 275, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawForegroundGrass(ctx, time, windStrength) {
    const left = this.view.worldLeft - 20;
    const right = this.view.worldRight + 20;

    ctx.lineCap = 'round';
    for (let i = 0; i < this.grassTufts.length; i++) {
      const g = this.grassTufts[i];
      if (g.x < left || g.x > right) continue;
      const gy = getGroundY(g.x);
      const w = sampleAmbientWind(g.x, gy, time, windStrength);
      const sway =
        Math.sin(time * 2.1 + g.phase) * (2.2 + windStrength * 6) +
        clamp(w.vx * 0.045, -14, 14);

      const tipX = g.x + g.lean * g.height + sway;
      const tipY = gy - g.height;

      ctx.strokeStyle = `hsl(${g.hue}, 44%, ${g.light}%)`;
      ctx.lineWidth = 1.65;
      ctx.beginPath();
      ctx.moveTo(g.x, gy + 3);
      ctx.quadraticCurveTo(g.x + sway * 0.35, gy - g.height * 0.55, tipX, tipY);
      ctx.stroke();

      if (g.hasFlower) {
        ctx.fillStyle = g.flowerColor;
        ctx.beginPath();
        ctx.arc(tipX, tipY, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Draw tapered organic bark with root buttresses, sunlight highlights, bark striations,
   * and optional strain heatmap coloring in Physics X-Ray mode.
   */
  _drawTreeWood(ctx, tree, showPhysics) {
    const nodes = tree.nodes;
    const segs = tree.segments;

    // 1. Root buttresses anchoring trunk seamlessly into the meadow mound
    const root = nodes[0];
    const n1 = nodes[1];
    ctx.save();
    ctx.fillStyle = '#4e3524';
    ctx.beginPath();
    ctx.moveTo(root.x - 48, root.y + 8);
    ctx.quadraticCurveTo(root.x - 28, root.y - 12, n1.x - n1.radius * 0.85, n1.y);
    ctx.lineTo(n1.x + n1.radius * 0.85, n1.y);
    ctx.quadraticCurveTo(root.x + 28, root.y - 10, root.x + 48, root.y + 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Draw segments back-to-front by depth (trunk -> primary -> secondary -> twigs)
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const p = nodes[seg.parentId];
      const c = nodes[seg.nodeId];
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;

      const nx = -dy / len;
      const ny = dx / len;
      const r0 = seg.r0;
      const r1 = seg.r1;

      if (showPhysics) {
        // Live structural bending strain heatmap (emerald -> amber -> crimson)
        const strain = clamp(c.strainRatio, 0, 1.3);
        const hue = clamp(128 - strain * 125, 0, 128);
        const light = 32 + Math.min(24, c.impactFlash * 30 + strain * 14);
        ctx.fillStyle = `hsl(${hue}, 68%, ${light}%)`;
      } else {
        // Warm realistic apple-tree bark palette with subtle impact shockwave tint
        const flash = c.impactFlash * 0.25;
        const baseL = seg.depth === 0 ? 22 : seg.depth === 1 ? 24 : seg.depth === 2 ? 26 : 28;
        ctx.fillStyle = `hsl(25, 36%, ${baseL + flash * 18}%)`;
      }

      // Seamless tapered bark body (trapezoid + rounded joint caps, zero self-intersection!)
      ctx.beginPath();
      ctx.moveTo(p.x + nx * r0, p.y + ny * r0);
      ctx.lineTo(c.x + nx * r1, c.y + ny * r1);
      ctx.lineTo(c.x - nx * r1, c.y - ny * r1);
      ctx.lineTo(p.x - nx * r0, p.y - ny * r0);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r0 * 0.99, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c.x, c.y, r1 * 0.99, 0, Math.PI * 2);
      ctx.fill();

      if (!showPhysics) {
        // Directional sunlight highlight along sun-facing side (upper-right sun)
        const sunDot = nx * 0.72 + ny * -0.69;
        const sideSign = sunDot >= 0 ? 1 : -1;
        const hlAlpha = 0.16 + Math.abs(sunDot) * 0.18;
        ctx.strokeStyle = `rgba(196, 152, 108, ${hlAlpha.toFixed(2)})`;
        ctx.lineWidth = Math.max(1.0, (r0 + r1) * 0.22);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x + nx * sideSign * r0 * 0.62, p.y + ny * sideSign * r0 * 0.62);
        ctx.lineTo(c.x + nx * sideSign * r1 * 0.62, c.y + ny * sideSign * r1 * 0.62);
        ctx.stroke();

        // Deep underside shadow rim
        ctx.strokeStyle = 'rgba(38, 22, 12, 0.28)';
        ctx.lineWidth = Math.max(1.0, (r0 + r1) * 0.18);
        ctx.beginPath();
        ctx.moveTo(p.x - nx * sideSign * r0 * 0.68, p.y - ny * sideSign * r0 * 0.68);
        ctx.lineTo(c.x - nx * sideSign * r1 * 0.68, c.y - ny * sideSign * r1 * 0.68);
        ctx.stroke();

        // Organic bark grain grooves on trunk & primary limbs
        if (seg.depth <= 1 && r0 > 7) {
          ctx.strokeStyle = 'rgba(34, 20, 12, 0.26)';
          ctx.lineWidth = 1.15;
          const grooves = seg.depth === 0 ? 3 : 2;
          for (let g = 0; g < grooves; g++) {
            const frac = ((g + 0.5) / grooves - 0.5) * 1.1;
            ctx.beginPath();
            ctx.moveTo(p.x + nx * r0 * frac, p.y + ny * r0 * frac);
            ctx.lineTo(c.x + nx * r1 * frac, c.y + ny * r1 * frac);
            ctx.stroke();
          }
        }
      }
    }
  }

  /**
   * Draw individual ovate botanical apple leaves with subtle central midrib.
   */
  _drawLeaves(ctx, leaves, targetLayer, detachedOnly) {
    for (let i = 0; i < leaves.length; i++) {
      const l = leaves[i];
      if (detachedOnly) {
        if (l.attached) continue;
      } else {
        if (!l.attached || l.layer !== targetLayer) continue;
      }
      if (l.alpha <= 0.02) continue;

      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.angle);
      if (l.alpha < 1) ctx.globalAlpha = l.alpha;

      const s = l.size;
      const w = s * l.aspect;

      // Almond/ovate apple leaf blade
      ctx.fillStyle = `hsl(${l.hue}, ${l.sat}%, ${l.light}%)`;
      ctx.beginPath();
      ctx.moveTo(-s * 0.45, 0);
      ctx.quadraticCurveTo(0, -w, s * 0.62, 0);
      ctx.quadraticCurveTo(0, w, -s * 0.45, 0);
      ctx.closePath();
      ctx.fill();

      // Delicate sunlit midrib vein
      ctx.strokeStyle = `hsla(${l.hue + 8}, ${l.sat}%, ${Math.min(72, l.light + 16)}%, 0.45)`;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(-s * 0.4, 0);
      ctx.lineTo(s * 0.45, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  /**
   * Draw hanging and fallen apples with curved stems, lush shading, and optional tension ring.
   */
  _drawApples(ctx, tree, apples, showPhysics) {
    for (let i = 0; i < apples.length; i++) {
      const a = apples[i];

      // Draw taut woody stem connecting hanging apple directly to its branch anchor
      if (a.attached) {
        const pt = tree.getSegmentPoint(a.segIndex, a.segT);
        const topX = a.x + Math.sin(a.angle) * (a.radius * 0.75);
        const topY = a.y - Math.cos(a.angle) * (a.radius * 0.75);
        ctx.strokeStyle = a.tensionRatio > 0.65 && showPhysics ? '#e63946' : '#533924';
        ctx.lineWidth = 2.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.quadraticCurveTo((pt.x + topX) * 0.5 + 2, (pt.y + topY) * 0.5, topX, topY);
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.angle);

      const r = a.radius;

      // Subtle grounded contact shadow when apple sits near meadow
      if (!a.attached) {
        const gy = getGroundY(a.x);
        const heightAbove = gy - (a.y + r);
        if (heightAbove < 32) {
          ctx.save();
          ctx.rotate(-a.angle);
          const shAlpha = clamp((1 - heightAbove / 32) * 0.28, 0, 0.28);
          ctx.fillStyle = `rgba(24, 38, 14, ${shAlpha})`;
          ctx.beginPath();
          ctx.ellipse(0, r + heightAbove, r * 0.95, r * 0.28, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Organic two-lobed apple silhouette
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.74);
      ctx.bezierCurveTo(r * 0.68, -r * 1.15, r * 1.16, -r * 0.25, r * 0.88, r * 0.58);
      ctx.bezierCurveTo(r * 0.66, r * 1.08, r * 0.14, r * 1.04, 0, r * 0.86);
      ctx.bezierCurveTo(-r * 0.14, r * 1.04, -r * 0.66, r * 1.08, -r * 0.88, r * 0.58);
      ctx.bezierCurveTo(-r * 1.16, -r * 0.25, -r * 0.68, -r * 1.15, 0, -r * 0.74);
      ctx.closePath();

      // Rich orchard radial shading based on ripeness & variety
      const grad = ctx.createRadialGradient(r * 0.28, -r * 0.32, r * 0.1, 0, 0, r * 1.15);
      if (a.isGoldenBlush) {
        grad.addColorStop(0, '#ffe88c');
        grad.addColorStop(0.55, '#e89b3c');
        grad.addColorStop(1, '#a84723');
      } else {
        const redHue = 3 + (1 - a.ripeness) * 16;
        grad.addColorStop(0, `hsl(${redHue + 18}, 86%, 64%)`);
        grad.addColorStop(0.5, `hsl(${redHue}, 76%, 45%)`);
        grad.addColorStop(1, `hsl(${redHue - 4}, 72%, 27%)`);
      }
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle glossy skin highlight
      ctx.fillStyle = 'rgba(255, 252, 240, 0.36)';
      ctx.beginPath();
      ctx.ellipse(r * 0.32, -r * 0.3, r * 0.28, r * 0.16, -0.55, 0, Math.PI * 2);
      ctx.fill();

      // Short detached stub stem + optional small crown leaf
      if (!a.attached) {
        ctx.strokeStyle = '#533924';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.72);
        ctx.quadraticCurveTo(2, -r * 1.08, 4, -r * 1.18);
        ctx.stroke();
      }
      if (a.hasLeaf) {
        ctx.save();
        ctx.translate(a.leafSide * 2, -r * 0.88);
        ctx.rotate(a.leafSide * 0.55);
        ctx.fillStyle = '#5a8f34';
        ctx.beginPath();
        ctx.ellipse(a.leafSide * 4.2, 0, 4.6, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Physics X-Ray: stem tension indicator arc
      if (showPhysics && a.attached && (a.tensionRatio > 0.25 || a.fatigue > 0.05)) {
        const stress = clamp(Math.max(a.tensionRatio, a.fatigue), 0, 1);
        ctx.rotate(-a.angle);
        ctx.strokeStyle = stress > 0.72 ? '#ff3b30' : '#ffaa00';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, r + 4.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * stress);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  /**
   * Draw articulated, expressive living animals (Robin, Crow, Squirrel, Ginger Cat).
   */
  _drawAnimals(ctx, animals, showPhysics, gravity) {
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      ctx.save();
      ctx.translate(a.x, a.y);

      // Physics X-Ray: downward gravitational weight vector F = m*g!
      if (showPhysics && (a.state === 'perched' || a.state === 'climbing')) {
        const forceN = a.mass * (gravity / WORLD.PIXELS_PER_METER);
        const arrowLen = clamp(18 + forceN * 1.15, 22, 85);
        ctx.save();
        ctx.strokeStyle = '#ff5722';
        ctx.fillStyle = '#ff5722';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, a.radius * 0.4);
        ctx.lineTo(0, a.radius * 0.4 + arrowLen);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-5, a.radius * 0.4 + arrowLen - 7);
        ctx.lineTo(5, a.radius * 0.4 + arrowLen - 7);
        ctx.lineTo(0, a.radius * 0.4 + arrowLen + 2);
        ctx.closePath();
        ctx.fill();

        const labelText = `${a.mass.toFixed(1)} kg · ${forceN.toFixed(1)} N`;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        const tw = ctx.measureText(labelText).width;
        const ly = a.radius * 0.4 + arrowLen + 14;
        ctx.fillStyle = 'rgba(252, 249, 241, 0.9)';
        ctx.beginPath();
        ctx.roundRect(-tw * 0.5 - 6, ly - 10, tw + 12, 16, 6);
        ctx.fill();
        ctx.fillStyle = '#c83e14';
        ctx.textAlign = 'center';
        ctx.fillText(labelText, 0, ly + 2);
        ctx.restore();
      }

      ctx.rotate(a.bodyAngle);
      ctx.scale(a.facing, 1);

      if (a.species === 'robin') {
        this._drawRobin(ctx, a);
      } else if (a.species === 'crow') {
        this._drawCrow(ctx, a);
      } else if (a.species === 'squirrel') {
        this._drawSquirrel(ctx, a);
      } else if (a.species === 'cat') {
        this._drawCat(ctx, a);
      }

      ctx.restore();
    }
  }

  _drawRobin(ctx, a) {
    const flying = a.state === 'flying' || a.state === 'leaving';
    const peck = Math.sin(a.peckPhase * Math.PI) * 0.45;

    // Tail feathers
    ctx.save();
    ctx.translate(-8, 1);
    ctx.rotate(-0.35 + a.tailAngle * 0.4);
    ctx.fillStyle = '#5e4331';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-11, -3);
    ctx.lineTo(-10, 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Plump body
    ctx.fillStyle = '#7e5d43';
    ctx.beginPath();
    ctx.ellipse(0, 0, 10.5, 7.6, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // Iconic bright orange-red robin breast
    ctx.fillStyle = '#e6652c';
    ctx.beginPath();
    ctx.ellipse(4.5, 1.5, 6.2, 5.4, 0.2, 0, Math.PI * 2);
    ctx.fill();

    // Articulated wing
    ctx.save();
    ctx.translate(-1, -1);
    const wingRot = flying ? Math.sin(a.wingPhase) * 1.05 - 0.25 : 0.12;
    ctx.rotate(wingRot);
    ctx.fillStyle = '#624632';
    ctx.beginPath();
    ctx.ellipse(-2, -1, flying ? 11 : 7, flying ? 4.2 : 4, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Head & beak (tilts down gently when pecking)
    ctx.save();
    ctx.translate(7.5, -4.5);
    ctx.rotate(peck);
    ctx.fillStyle = '#7e5d43';
    ctx.beginPath();
    ctx.arc(0, 0, 5.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e6652c';
    ctx.beginPath();
    ctx.arc(1.8, 1.6, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Beak
    ctx.fillStyle = '#2c2623';
    ctx.beginPath();
    ctx.moveTo(4.5, -1);
    ctx.lineTo(10, 0.6);
    ctx.lineTo(4.5, 1.8);
    ctx.closePath();
    ctx.fill();

    // Bright eye
    ctx.fillStyle = '#151312';
    ctx.beginPath();
    ctx.arc(2, -1.2, 1.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(2.4, -1.6, 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Perched tiny legs
    if (!flying) {
      ctx.strokeStyle = '#3d2c20';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 6.5);
      ctx.lineTo(1, 10.5);
      ctx.moveTo(3, 6.5);
      ctx.lineTo(4, 10.5);
      ctx.stroke();
    }
  }

  _drawCrow(ctx, a) {
    const flying = a.state === 'flying' || a.state === 'leaving';

    // Tail
    ctx.save();
    ctx.translate(-12, 2);
    ctx.rotate(-0.2 + a.tailAngle * 0.35);
    ctx.fillStyle = '#1c2028';
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(-15, -4);
    ctx.lineTo(-14, 4);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Sleek dark iridescent body
    ctx.fillStyle = '#232833';
    ctx.beginPath();
    ctx.ellipse(0, 0, 15.5, 10, -0.18, 0, Math.PI * 2);
    ctx.fill();

    // Wing
    ctx.save();
    ctx.translate(-2, -2);
    const wingRot = flying ? Math.sin(a.wingPhase) * 1.1 - 0.2 : 0.12;
    ctx.rotate(wingRot);
    ctx.fillStyle = '#161a22';
    ctx.beginPath();
    ctx.ellipse(-3, -2, flying ? 18 : 11, flying ? 6.2 : 5.5, -0.25, 0, Math.PI * 2);
    ctx.fill();
    // Subtle slate sheen
    ctx.fillStyle = 'rgba(110, 134, 178, 0.25)';
    ctx.beginPath();
    ctx.ellipse(-2, -3, flying ? 12 : 7, 2.2, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Head & stout crow beak
    ctx.save();
    ctx.translate(11.5, -6.5);
    ctx.fillStyle = '#232833';
    ctx.beginPath();
    ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#343b46';
    ctx.beginPath();
    ctx.moveTo(5, -2.5);
    ctx.lineTo(15.5, 0.5);
    ctx.lineTo(5, 2.8);
    ctx.closePath();
    ctx.fill();

    // Eye
    ctx.fillStyle = '#e8ecf2';
    ctx.beginPath();
    ctx.arc(2.2, -1.4, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0d1015';
    ctx.beginPath();
    ctx.arc(2.5, -1.4, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!flying) {
      ctx.strokeStyle = '#181a1f';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(-1, 8);
      ctx.lineTo(0, 14);
      ctx.moveTo(4, 8);
      ctx.lineTo(5, 14);
      ctx.stroke();
    }
  }

  _drawSquirrel(ctx, a) {
    const moving = a.state === 'climbing' || a.state === 'walking_ground' || a.state === 'leaping';
    const stride = moving ? Math.sin(a.stridePhase) * 4.5 : 0;

    // Iconic fluffy S-curved russet tail driven by secondary tail spring physics!
    ctx.save();
    ctx.translate(-9, 1);
    ctx.rotate(a.tailAngle * 0.75);
    ctx.strokeStyle = '#b94f1f';
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-14, -4, -18, -22, -4, -22);
    ctx.stroke();
    ctx.strokeStyle = '#dd783e';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(-2, -2);
    ctx.bezierCurveTo(-12, -6, -15, -20, -4, -20);
    ctx.stroke();
    ctx.restore();

    // Back & front stepping paws
    ctx.fillStyle = '#9c4018';
    ctx.beginPath();
    ctx.ellipse(-6 - stride * 0.5, 7, 4.5, 3, 0, 0, Math.PI * 2);
    ctx.ellipse(6 + stride * 0.5, 6.5, 3.8, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Russet body + cream belly
    ctx.fillStyle = '#c85a26';
    ctx.beginPath();
    ctx.ellipse(0, 0, 11.5, 7.2, -0.12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f3d8b8';
    ctx.beginPath();
    ctx.ellipse(2, 2.8, 7.5, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head, pointed ears, dark nose & bright eye
    ctx.save();
    ctx.translate(10, -4.5);
    ctx.fillStyle = '#c85a26';
    ctx.beginPath();
    ctx.ellipse(0, 0, 6.2, 5.2, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Tufted ears
    ctx.beginPath();
    ctx.moveTo(-2.5, -4);
    ctx.lineTo(-4.5, -10.5);
    ctx.lineTo(1, -5);
    ctx.closePath();
    ctx.fill();

    // Eye & nose
    ctx.fillStyle = '#191310';
    ctx.beginPath();
    ctx.arc(2.2, -1.2, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(2.6, -1.6, 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2d1c16';
    ctx.beginPath();
    ctx.arc(6.0, 0.5, 1.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawCat(ctx, a) {
    const moving = a.state === 'climbing' || a.state === 'walking_ground' || a.state === 'leaping';
    const stride = moving ? Math.sin(a.stridePhase) * 6 : 0;

    // Long expressive balancing tail
    ctx.save();
    ctx.translate(-15, -2);
    ctx.rotate(a.tailAngle * 0.9);
    ctx.strokeStyle = '#cf7d2f';
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-14, -8, -20, -24, -10, -28);
    ctx.stroke();
    ctx.restore();

    // Articulated stepping legs
    ctx.strokeStyle = '#bd6f26';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, 4);
    ctx.lineTo(-11 - stride * 0.6, 15);
    ctx.moveTo(9, 4);
    ctx.lineTo(10 + stride * 0.6, 15);
    ctx.stroke();

    // Ginger tabby body
    ctx.fillStyle = '#de8d3c';
    ctx.beginPath();
    ctx.ellipse(0, 0, 17.5, 9.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cream chest & belly
    ctx.fillStyle = '#faebd4';
    ctx.beginPath();
    ctx.ellipse(6, 3.5, 9, 4.8, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Subtle tabby stripes along back
    ctx.strokeStyle = 'rgba(155, 76, 18, 0.55)';
    ctx.lineWidth = 2.2;
    for (let sx = -8; sx <= 5; sx += 5.5) {
      ctx.beginPath();
      ctx.moveTo(sx, -8.5);
      ctx.lineTo(sx - 1.5, -2);
      ctx.stroke();
    }

    // Front paws
    ctx.strokeStyle = '#de8d3c';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(-7, 5);
    ctx.lineTo(-6 + stride * 0.5, 15.5);
    ctx.moveTo(12, 4);
    ctx.lineTo(13 - stride * 0.5, 15.5);
    ctx.stroke();

    // Head, pointed ears, emerald eyes, whiskers
    ctx.save();
    ctx.translate(15.5, -7);
    ctx.fillStyle = '#de8d3c';
    ctx.beginPath();
    ctx.arc(0, 0, 8.2, 0, Math.PI * 2);
    ctx.fill();

    // Pointed cat ears
    ctx.beginPath();
    ctx.moveTo(-5.5, -5);
    ctx.lineTo(-7.5, -14.5);
    ctx.lineTo(-0.5, -7.5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0.5, -7.5);
    ctx.lineTo(4.5, -14.5);
    ctx.lineTo(6.2, -5.5);
    ctx.closePath();
    ctx.fill();

    // Inner pink ear
    ctx.fillStyle = '#f2b8a2';
    ctx.beginPath();
    ctx.moveTo(-4.8, -6.5);
    ctx.lineTo(-6.2, -11.5);
    ctx.lineTo(-2, -7.8);
    ctx.closePath();
    ctx.fill();

    // Alert green-gold eye & pink nose
    ctx.fillStyle = '#6da34d';
    ctx.beginPath();
    ctx.ellipse(3.5, -1.2, 2.0, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#151515';
    ctx.beginPath();
    ctx.ellipse(3.8, -1.2, 0.85, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#d97e7e';
    ctx.beginPath();
    ctx.arc(7.6, 1.2, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawProjectiles(ctx, projectiles) {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];

      // Subtle motion trail
      if (p.trail.length > 1) {
        ctx.beginPath();
        for (let k = 0; k < p.trail.length; k++) {
          const pt = p.trail[k];
          if (k === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.strokeStyle = p.type === 'ball' ? 'rgba(217, 83, 79, 0.28)' : 'rgba(92, 82, 70, 0.2)';
        ctx.lineWidth = p.radius * 0.48;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      const r = p.radius;

      if (p.type === 'stone') {
        // Faceted river stone
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(r, 0);
        ctx.lineTo(r * 0.65, r * 0.82);
        ctx.lineTo(-r * 0.35, r * 0.94);
        ctx.lineTo(-r * 0.98, r * 0.25);
        ctx.lineTo(-r * 0.72, -r * 0.78);
        ctx.lineTo(r * 0.38, -r * 0.9);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.ellipse(-r * 0.18, -r * 0.32, r * 0.42, r * 0.22, -0.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.type === 'ball') {
        // Glossy elastic rubber ball with stripe to visualize spin!
        const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.15, 0, 0, r);
        g.addColorStop(0, p.highlight);
        g.addColorStop(0.55, p.color);
        g.addColorStop(1, '#8c2320');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 245, 232, 0.65)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.7, -0.6, 0.9);
        ctx.stroke();
      } else if (p.type === 'log') {
        // Heavy cut wood log showing growth rings!
        ctx.fillStyle = '#5c3b22';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c89b6b';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(112, 72, 38, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Textured pinecone
        ctx.fillStyle = '#734a2b';
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.15, r * 0.88, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#a87449';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-r * 0.6, -r * 0.4);
        ctx.lineTo(r * 0.6, r * 0.4);
        ctx.moveTo(-r * 0.6, r * 0.4);
        ctx.lineTo(r * 0.6, -r * 0.4);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  _drawWindRibbons(ctx, ribbons) {
    ctx.lineCap = 'round';
    for (let i = 0; i < ribbons.length; i++) {
      const r = ribbons[i];
      if (r.points.length < 2) continue;
      const env = Math.sin((r.life / r.maxLife) * Math.PI);
      ctx.strokeStyle = `rgba(255, 253, 245, ${(env * 0.34).toFixed(3)})`;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let k = 0; k < r.points.length; k++) {
        const pt = r.points[k];
        if (k === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }
  }

  _drawParticles(ctx, particles) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.kind === 'dot') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.4 * alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * Physics X-Ray overlay: node joints, velocity vectors, strain legend.
   */
  _drawPhysicsOverlay(ctx, sim) {
    const nodes = sim.tree.nodes;
    ctx.save();
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      // Node joint marker sized gently by effective mass
      ctx.fillStyle = n.fixed ? '#1d3557' : n.animalLoad > 0 ? '#ff5722' : 'rgba(255, 255, 255, 0.85)';
      ctx.strokeStyle = 'rgba(20, 26, 22, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, clamp(2.5 + Math.sqrt(n.effMass) * 0.8, 2.8, 7.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Velocity vector on noticeably moving nodes
      const spd = Math.hypot(n.vx, n.vy);
      if (spd > 28) {
        const scale = 0.14;
        ctx.strokeStyle = 'rgba(30, 136, 229, 0.82)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(n.x, n.y);
        ctx.lineTo(n.x + n.vx * scale, n.y + n.vy * scale);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Draw active user interaction visuals (grab force tether, slingshot aim arc, animal drop preview).
   */
  _drawInteractionGizmos(ctx, sim, uiState) {
    // 1. Active Grab & Shake spring tether
    if (sim.tree.grab.active && sim.tree.grab.nodeId >= 0) {
      const n = sim.tree.nodes[sim.tree.grab.nodeId];
      const tx = sim.tree.grab.targetX;
      const ty = sim.tree.grab.targetY;

      ctx.save();
      ctx.strokeStyle = 'rgba(189, 82, 42, 0.82)';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(n.x, n.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      // Node anchor ring
      ctx.fillStyle = 'rgba(230, 101, 44, 0.25)';
      ctx.strokeStyle = '#c85024';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(n.x, n.y, Math.max(9, n.radius + 5), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Cursor handle
      ctx.fillStyle = '#c85024';
      ctx.beginPath();
      ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
      ctx.fill();

      if (uiState.showPhysics) {
        const forceN = Math.hypot(sim.tree.grab.pullForceX, sim.tree.grab.pullForceY) / WORLD.PIXELS_PER_METER;
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#9c3214';
        ctx.fillText(`F = ${forceN.toFixed(0)} N`, (n.x + tx) * 0.5 + 10, (n.y + ty) * 0.5 - 8);
      }
      ctx.restore();
    }

    // 2. Slingshot Aiming & Real Ballistic Trajectory Preview
    if (uiState.slingshot.active) {
      const { startX, startY, curX, curY, launchVx, launchVy } = uiState.slingshot;
      ctx.save();

      // Pull-back rubber band
      ctx.strokeStyle = 'rgba(194, 65, 36, 0.78)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(curX, curY);
      ctx.stroke();

      ctx.fillStyle = 'rgba(194, 65, 36, 0.16)';
      ctx.strokeStyle = '#b93d22';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(startX, startY, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Dotted ballistic preview arc integrated with exact sim gravity!
      const g = sim.params.gravity;
      for (let step = 1; step <= 18; step++) {
        const t = step * 0.055;
        const px = startX + launchVx * t;
        const py = startY + launchVy * t + 0.5 * g * t * t;
        if (py > getGroundY(px)) break;
        const alpha = (1 - step / 20) * 0.85;
        ctx.fillStyle = `rgba(38, 49, 36, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, 3.4 - step * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Hover ring when Grab tool is active near a tree node
    if (uiState.tool === 'grab' && !sim.tree.grab.active && uiState.hoverNodeId > 0) {
      const n = sim.tree.nodes[uiState.hoverNodeId];
      ctx.save();
      ctx.strokeStyle = 'rgba(196, 86, 41, 0.58)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, Math.max(10, n.radius + 5), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
}
