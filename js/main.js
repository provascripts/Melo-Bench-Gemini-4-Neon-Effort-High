/**
 * Main simulation controller:
 * - Fixed-timestep physics accumulator with 12 XPBD substeps per frame
 * - Seamless 2-way coupling between AppleTree, EntityWorld, and AnimalSystem
 * - Pointer (mouse/touch) & keyboard interactions: Grab/Shake, Slingshot Throw,
 *   Wind Brush/Gust, Animal Placement, Physics X-Ray, Slow Motion & Single-Step
 */

import { WORLD, clamp } from './math.js';
import { SoundEngine } from './audio.js';
import { AppleTree } from './tree.js';
import { EntityWorld, PROJECTILE_TYPES } from './entities.js';
import { AnimalSystem, ANIMAL_SPECS } from './animals.js';
import { OrchardRenderer } from './renderer.js';

const DEFAULT_PARAMS = {
  gravity: 981,       // 9.81 m/s² (100 world units = 1 meter)
  stiffness: 1.0,     // Wood elastic modulus multiplier
  damping: 1.0,       // Internal structural damping multiplier
  stemStrength: 1.0,  // Apple stem breaking threshold multiplier
  wind: 0.18,         // Ambient orchard breeze (0..1)
  timeScale: 1.0,     // 0.25, 0.5, 1.0
};

class AppleTreeSimulation {
  constructor() {
    this.canvas = document.getElementById('orchard-canvas');
    this.renderer = new OrchardRenderer(this.canvas);
    this.audio = new SoundEngine();

    this.params = { ...DEFAULT_PARAMS };
    this.time = 0;
    this.paused = false;
    this.seed = 42197;

    this.tree = new AppleTree(this.seed);
    this.entities = new EntityWorld(this.tree, this.audio);
    this.animals = new AnimalSystem(this.tree, this.entities, this.audio);

    // UI interaction state
    this.ui = {
      tool: 'grab', // 'grab' | 'throw' | 'wind' | 'animal'
      projectileType: 'stone',
      animalSpecies: 'squirrel',
      showPhysics: false,
      hoverNodeId: -1,
      slingshot: {
        active: false,
        startX: 0,
        startY: 0,
        curX: 0,
        curY: 0,
        launchVx: 0,
        launchVy: 0,
      },
      windBrush: {
        active: false,
        lastX: 0,
        lastY: 0,
      },
    };

    // Pre-settle tree & hanging apples silently into natural gravitational equilibrium
    this._preSettle();

    this._setupResize();
    this._setupCanvasPointerEvents();
    this._setupUIControls();
    this._setupKeyboardShortcuts();

    // Expose safe debug/benchmark handle
    window.__SIM__ = this;

    this._lastFrameTime = performance.now();
    this._accumulator = 0;
    this._hudThrottle = 0;
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  /**
   * Silently settle tree + hanging apples for 0.6s of simulated time with high damping
   * so the simulation starts gracefully poised in gravitational equilibrium.
   */
  _preSettle() {
    const savedDamp = this.params.damping;
    const savedStem = this.params.stemStrength;
    const savedWind = this.params.wind;
    this.params.damping = 4.2;
    this.params.stemStrength = 12.0;
    this.params.wind = 0;

    const dtSub = 1 / (60 * 10);
    for (let i = 0; i < 240; i++) {
      this._physicsSubstep(dtSub, false);
    }
    // Zero residual micro-velocities after settle
    for (const n of this.tree.nodes) {
      n.vx = 0;
      n.vy = 0;
      n.ax = 0;
      n.ay = 0;
      n.jerkMag = 0;
      n.impactFlash = 0;
    }
    for (const a of this.entities.apples) {
      a.vx = 0;
      a.vy = 0;
      a.fatigue = 0;
      a.tensionRatio = 0;
    }

    this.params.damping = savedDamp;
    this.params.stemStrength = savedStem;
    this.params.wind = savedWind;
  }

  /**
   * Execute one tightly-coupled physics substep (tree + hanging apples + animals + projectiles).
   */
  _physicsSubstep(dt, withAudio = true) {
    this.time += dt;
    const audioRef = withAudio ? this.audio : null;

    // 1. Refresh foliage wind sail areas and animal weight loads on tree segments
    const sailCounts = this.entities.refreshLeafSailCounts();
    this.tree.beginStep(sailCounts);
    this.animals.applyLoadsToTree();

    // 2. Integrate hanging apples & step XPBD tree WITH apple stems solved jointly inside!
    this.entities.preSubstepApples(dt, this.time, this.params);
    this.tree.substep(
      dt,
      this.time,
      this.params,
      (subDt, iter) => this.entities.solveAttachedAppleStems(subDt, iter),
      audioRef
    );

    // 3. Post-process apple velocities, stem snapping, falling/bouncing apples & projectiles
    this.entities.postSubstepApples(dt, this.time, this.params);
    this.entities.stepProjectiles(dt, this.time, this.params);
  }

  /**
   * Advance one full simulation frame (1/60s scaled by timeScale) using 12 XPBD substeps.
   */
  stepSimulationFrame(frameDt) {
    const substeps = 12;
    const subDt = frameDt / substeps;

    for (let s = 0; s < substeps; s++) {
      this._physicsSubstep(subDt, true);
    }

    // Visual-rate entities (leaves, animals, gusts, particles) at 60Hz for crisp performance
    this.tree.updateGusts(frameDt);
    this.entities.stepLeaves(frameDt, this.time, this.params);
    this.animals.step(frameDt, this.time, this.params);
    this.entities.stepFX(frameDt, this.time, this.params);

    // Continuous canopy rustle audio proportional to branch motion + wind
    const rustleIntensity = clamp(
      this.tree.avgCanopySpeed / 190 + this.params.wind * 0.45 + this.tree.gusts.length * 0.25,
      0,
      1
    );
    this.audio.updateRustle(this.paused ? 0 : rustleIntensity);
  }

  _loop(now) {
    const rawDt = Math.min(0.05, Math.max(0, (now - this._lastFrameTime) / 1000));
    this._lastFrameTime = now;

    if (!this.paused) {
      const fixedDt = (1 / 60) * this.params.timeScale;
      this._accumulator += rawDt * this.params.timeScale;
      // Guard against spiral of death on tab switch
      if (this._accumulator > fixedDt * 3) {
        this._accumulator = fixedDt * 3;
      }
      while (this._accumulator >= fixedDt) {
        this.stepSimulationFrame(fixedDt);
        this._accumulator -= fixedDt;
      }
    } else {
      this.audio.updateRustle(0);
    }

    this.renderer.render(this, this.time, this.ui);

    // Update numeric telemetry HUD ~12 times/sec for smooth readability without DOM thrash
    this._hudThrottle += rawDt;
    if (this._hudThrottle >= 0.085) {
      this._hudThrottle = 0;
      this._updateHUD();
    }

    requestAnimationFrame(this._loop);
  }

  _setupResize() {
    const handleResize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = window.innerWidth;
      const height = window.innerHeight;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
      this.renderer.resize(width, height, dpr);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
  }

  _setupCanvasPointerEvents() {
    const canvas = this.canvas;
    const getWorld = (e) => this.renderer.screenToWorld(e.clientX, e.clientY, canvas.getBoundingClientRect());

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.audio.unlock();
      canvas.setPointerCapture(e.pointerId);
      const pt = getWorld(e);

      if (this.ui.tool === 'grab') {
        const nodeId = this.tree.findNearestNode(pt.x, pt.y, 85);
        if (nodeId > 0) {
          this.tree.grab.active = true;
          this.tree.grab.nodeId = nodeId;
          this.tree.grab.targetX = pt.x;
          this.tree.grab.targetY = pt.y;
          canvas.style.cursor = 'grabbing';
        } else {
          // Clicking open sky in grab mode triggers a gentle quick directional breeze toward click!
          this.tree.addWindGust(pt.x, pt.y, (WORLD.ROOT_X - pt.x) * 1.4, -40, 220, 0.9);
        }
      } else if (this.ui.tool === 'throw') {
        this.ui.slingshot.active = true;
        this.ui.slingshot.startX = pt.x;
        this.ui.slingshot.startY = pt.y;
        this.ui.slingshot.curX = pt.x;
        this.ui.slingshot.curY = pt.y;
        this.ui.slingshot.launchVx = 0;
        this.ui.slingshot.launchVy = 0;
      } else if (this.ui.tool === 'wind') {
        this.ui.windBrush.active = true;
        this.ui.windBrush.lastX = pt.x;
        this.ui.windBrush.lastY = pt.y;
      } else if (this.ui.tool === 'animal') {
        this.animals.spawnAnimal(this.ui.animalSpecies, pt);
        this.entities.spawnShockwave(pt.x, pt.y, 26, '#5c8f3b');
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const pt = getWorld(e);

      if (this.tree.grab.active) {
        this.tree.grab.targetX = pt.x;
        this.tree.grab.targetY = pt.y;
        return;
      }

      if (this.ui.slingshot.active) {
        this.ui.slingshot.curX = pt.x;
        this.ui.slingshot.curY = pt.y;
        // Slingshot pulls back opposite to launch direction
        const dx = this.ui.slingshot.startX - pt.x;
        const dy = this.ui.slingshot.startY - pt.y;
        const pullScale = 5.4;
        const maxSpeed = 1280;
        let vx = dx * pullScale;
        let vy = dy * pullScale;
        const spd = Math.hypot(vx, vy);
        if (spd > maxSpeed) {
          vx = (vx / spd) * maxSpeed;
          vy = (vy / spd) * maxSpeed;
        }
        this.ui.slingshot.launchVx = vx;
        this.ui.slingshot.launchVy = vy;
        return;
      }

      if (this.ui.windBrush.active) {
        const dx = pt.x - this.ui.windBrush.lastX;
        const dy = pt.y - this.ui.windBrush.lastY;
        const dist = Math.hypot(dx, dy);
        if (dist > 6) {
          const gustVx = clamp(dx * 32, -920, 920);
          const gustVy = clamp(dy * 24, -650, 650);
          this.tree.addWindGust(pt.x, pt.y, gustVx, gustVy, 195, 0.72);
          this.entities.spawnWindRibbon(pt.x, pt.y, gustVx * 0.7, gustVy * 0.7);
          this.ui.windBrush.lastX = pt.x;
          this.ui.windBrush.lastY = pt.y;
        }
        return;
      }

      // Hover node highlight for Grab tool
      if (this.ui.tool === 'grab') {
        this.ui.hoverNodeId = this.tree.findNearestNode(pt.x, pt.y, 70);
        canvas.style.cursor = this.ui.hoverNodeId > 0 ? 'grab' : 'default';
      } else {
        this.ui.hoverNodeId = -1;
      }
    });

    const endPointer = () => {
      if (this.tree.grab.active) {
        this.tree.grab.active = false;
        this.tree.grab.nodeId = -1;
        canvas.style.cursor = 'grab';
      }
      if (this.ui.slingshot.active) {
        const { startX, startY, launchVx, launchVy } = this.ui.slingshot;
        const spd = Math.hypot(launchVx, launchVy);
        if (spd > 55) {
          this.entities.spawnProjectile(this.ui.projectileType, startX, startY, launchVx, launchVy);
        } else {
          // Quick click without dragging: launch automatically toward the tree canopy!
          const aimX = WORLD.ROOT_X + (Math.random() - 0.5) * 160;
          const aimY = 330 + (Math.random() - 0.5) * 90;
          const dx = aimX - startX;
          const dy = aimY - startY;
          const t = clamp(Math.hypot(dx, dy) / 760, 0.25, 0.65);
          const vx = dx / t;
          const vy = (dy - 0.5 * this.params.gravity * t * t) / t;
          this.entities.spawnProjectile(this.ui.projectileType, startX, startY, vx, vy);
        }
        this.ui.slingshot.active = false;
      }
      if (this.ui.windBrush.active) {
        this.ui.windBrush.active = false;
      }
    };

    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
  }

  _setupUIControls() {
    // --- Tool Selection ---
    const toolButtons = document.querySelectorAll('[data-tool]');
    const subProjectile = document.getElementById('sub-projectile');
    const subAnimal = document.getElementById('sub-animal');
    const hintBanner = document.getElementById('interaction-hint');

    const toolHints = {
      grab: 'Trascina tronco o rami per scuotere il melo · Spazio per una scossa rapida',
      throw: 'Trascina all’indietro come una fionda (o clicca) per lanciare oggetti contro l’albero',
      wind: 'Trascina nell’aria per creare correnti e raffiche di vento tra le fronde',
      animal: 'Clicca su un ramo (o scegli la specie) per far atterrare o arrampicare un animale',
    };

    const setTool = (tool) => {
      this.ui.tool = tool;
      toolButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tool === tool);
        btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
      });
      subProjectile.classList.toggle('visible', tool === 'throw');
      subAnimal.classList.toggle('visible', tool === 'animal');
      hintBanner.textContent = toolHints[tool] || '';

      if (tool === 'grab') this.canvas.style.cursor = 'grab';
      else if (tool === 'throw') this.canvas.style.cursor = 'crosshair';
      else if (tool === 'wind') this.canvas.style.cursor = 'ew-resize';
      else this.canvas.style.cursor = 'pointer';
    };

    toolButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        setTool(btn.dataset.tool);
      });
    });
    setTool('grab');

    // --- Projectile Sub-selector ---
    document.querySelectorAll('[data-projectile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.ui.projectileType = btn.dataset.projectile;
        document.querySelectorAll('[data-projectile]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
      });
    });

    // --- Animal Sub-selector (clicking selects species AND immediately sends one if double-clicked / via Spawn btn) ---
    document.querySelectorAll('[data-species]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        const sp = btn.dataset.species;
        this.ui.animalSpecies = sp;
        document.querySelectorAll('[data-species]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        // Spawn right away so clicking a species gives immediate delightful feedback!
        this.animals.spawnAnimal(sp, null);
      });
    });

    // --- Instant Action Buttons ---
    document.getElementById('btn-shake').addEventListener('click', () => {
      this.audio.unlock();
      this.tree.triggerTrunkShake(1.18);
      this.audio.playWoodImpact(0.55, 22, false);
    });

    document.getElementById('btn-gust').addEventListener('click', () => {
      this.audio.unlock();
      const dir = Math.random() < 0.72 ? 1 : -1;
      const startX = dir > 0 ? 180 : WORLD.WIDTH - 180;
      this.tree.addWindGust(startX, 340, dir * 860, -70, 440, 1.85);
      for (let k = 0; k < 7; k++) {
        this.entities.spawnWindRibbon(
          startX + (Math.random() - 0.5) * 140,
          190 + Math.random() * 290,
          dir * 620,
          (Math.random() - 0.5) * 80
        );
      }
    });

    const btnXray = document.getElementById('btn-xray');
    btnXray.addEventListener('click', () => {
      this.ui.showPhysics = !this.ui.showPhysics;
      btnXray.classList.toggle('active', this.ui.showPhysics);
      btnXray.setAttribute('aria-pressed', String(this.ui.showPhysics));
      document.getElementById('xray-legend').classList.toggle('visible', this.ui.showPhysics);
    });

    const btnPause = document.getElementById('btn-pause');
    const btnStep = document.getElementById('btn-step');
    btnPause.addEventListener('click', () => {
      this.paused = !this.paused;
      btnPause.classList.toggle('active', this.paused);
      btnPause.querySelector('.btn-label').textContent = this.paused ? 'Riprendi' : 'Pausa';
      btnStep.disabled = !this.paused;
    });

    btnStep.addEventListener('click', () => {
      if (this.paused) {
        this.stepSimulationFrame((1 / 60) * this.params.timeScale);
      }
    });

    // Slow-motion speed cycle button (1x -> 0.5x -> 0.25x)
    const btnSpeed = document.getElementById('btn-speed');
    const speeds = [1.0, 0.5, 0.25];
    btnSpeed.addEventListener('click', () => {
      const idx = (speeds.indexOf(this.params.timeScale) + 1) % speeds.length;
      this.params.timeScale = speeds[idx];
      btnSpeed.textContent = `${this.params.timeScale === 1 ? '1×' : this.params.timeScale + '×'}`;
      btnSpeed.classList.toggle('active', this.params.timeScale < 1);
    });

    // Regrow apples & leaves
    document.getElementById('btn-regrow').addEventListener('click', () => {
      this.audio.unlock();
      this.entities.regrowAll();
    });

    // Full reset (fresh tree / clean ground)
    document.getElementById('btn-reset').addEventListener('click', () => {
      this.audio.unlock();
      this.resetSimulation(false);
    });

    // New procedural tree seed
    document.getElementById('btn-new-tree').addEventListener('click', () => {
      this.audio.unlock();
      this.resetSimulation(true);
    });

    // --- Physics Parameters Drawer ---
    const drawer = document.getElementById('physics-drawer');
    const btnParams = document.getElementById('btn-params');
    const btnCloseDrawer = document.getElementById('btn-close-drawer');

    const toggleDrawer = (force) => {
      const open = typeof force === 'boolean' ? force : !drawer.classList.contains('open');
      drawer.classList.toggle('open', open);
      btnParams.classList.toggle('active', open);
      btnParams.setAttribute('aria-expanded', String(open));
    };
    btnParams.addEventListener('click', () => toggleDrawer());
    btnCloseDrawer.addEventListener('click', () => toggleDrawer(false));

    // Sliders
    this._bindSlider('slider-gravity', 'val-gravity', (v) => {
      this.params.gravity = v * 100;
      return `${v.toFixed(2)} m/s²`;
    });
    this._bindSlider('slider-stiffness', 'val-stiffness', (v) => {
      this.params.stiffness = v;
      return `${Math.round(v * 100)}%`;
    });
    this._bindSlider('slider-damping', 'val-damping', (v) => {
      this.params.damping = v;
      return `${Math.round(v * 100)}%`;
    });
    this._bindSlider('slider-stems', 'val-stems', (v) => {
      this.params.stemStrength = v;
      return `${Math.round(v * 100)}%`;
    });
    this._bindSlider('slider-wind', 'val-wind', (v) => {
      this.params.wind = v;
      return `${Math.round(v * 100)}%`;
    });

    // Toggles inside drawer
    const chkAudio = document.getElementById('chk-audio');
    chkAudio.addEventListener('change', () => {
      this.audio.setEnabled(chkAudio.checked);
    });

    const chkAutoAnimals = document.getElementById('chk-auto-animals');
    chkAutoAnimals.addEventListener('change', () => {
      this.animals.autonomous = chkAutoAnimals.checked;
    });

    document.getElementById('btn-clear-animals').addEventListener('click', () => {
      this.animals.clearAll();
    });

    document.getElementById('btn-defaults').addEventListener('click', () => {
      this.params = { ...DEFAULT_PARAMS };
      this._syncSlidersToParams();
    });

    this._syncSlidersToParams();
  }

  _bindSlider(sliderId, valId, onChange) {
    const el = document.getElementById(sliderId);
    const out = document.getElementById(valId);
    const update = () => {
      out.textContent = onChange(parseFloat(el.value));
    };
    el.addEventListener('input', update);
    update();
  }

  _syncSlidersToParams() {
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      el.value = String(val);
      el.dispatchEvent(new Event('input'));
    };
    setVal('slider-gravity', this.params.gravity / 100);
    setVal('slider-stiffness', this.params.stiffness);
    setVal('slider-damping', this.params.damping);
    setVal('slider-stems', this.params.stemStrength);
    setVal('slider-wind', this.params.wind);
    const btnSpeed = document.getElementById('btn-speed');
    btnSpeed.textContent = '1×';
    btnSpeed.classList.remove('active');
  }

  _setupKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        this.tree.triggerTrunkShake(1.15);
        this.audio.playWoodImpact(0.5, 22, false);
      } else if (e.key === 'g' || e.key === 'G') {
        document.getElementById('btn-gust').click();
      } else if (e.key === 'x' || e.key === 'X') {
        document.getElementById('btn-xray').click();
      } else if (e.key === 'p' || e.key === 'P') {
        document.getElementById('btn-pause').click();
      } else if (e.key === 'r' || e.key === 'R') {
        this.entities.regrowAll();
      } else if (e.key === '1') {
        document.querySelector('[data-tool="grab"]').click();
      } else if (e.key === '2') {
        document.querySelector('[data-tool="throw"]').click();
      } else if (e.key === '3') {
        document.querySelector('[data-tool="wind"]').click();
      } else if (e.key === '4') {
        document.querySelector('[data-tool="animal"]').click();
      }
    });
  }

  resetSimulation(newSeed = false) {
    if (newSeed) {
      this.seed = Math.floor(10000 + Math.random() * 89999);
    }
    this.tree = new AppleTree(this.seed);
    this.entities = new EntityWorld(this.tree, this.audio);
    this.animals = new AnimalSystem(this.tree, this.entities, this.audio);
    this.animals.autonomous = document.getElementById('chk-auto-animals').checked;
    this._preSettle();
  }

  _updateHUD() {
    const s = this.entities.stats;
    document.getElementById('stat-apples').textContent = `${s.applesAttached}/${s.applesAttached + s.applesFallen}`;
    document.getElementById('stat-leaves').textContent = `${s.leavesAttached}`;
    document.getElementById('stat-animals').textContent = `${this.animals.animals.length}`;

    // Total active animal load in Newtons (m * g)
    const loadN = this.animals.totalAnimalLoadKg * (this.params.gravity / WORLD.PIXELS_PER_METER);
    document.getElementById('stat-load').textContent = `${loadN.toFixed(1)} N`;

    // Tree kinetic energy in Joules
    document.getElementById('stat-energy').textContent = `${this.tree.totalKineticEnergy.toFixed(1)} J`;
  }
}

// Boot once DOM is ready
window.addEventListener('DOMContentLoaded', () => {
  new AppleTreeSimulation();
});
