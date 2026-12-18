/**
 * Procedural Web Audio synthesizer for organic apple tree physics foley:
 * wood impact thuds, creaking strain, apple stem snaps, meadow grass bounces,
 * foliage rustling, and gentle bird chirps.
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.initialized = false;
    this.noiseBuffer = null;

    // Continuous subtle rustle loop node
    this.rustleGain = null;
    this.rustleFilter = null;

    // Rate-limiting timestamps to avoid audio clipping on huge impacts
    this.lastThudTime = 0;
    this.lastSnapTime = 0;
    this.lastBounceTime = 0;
    this.lastCreakTime = 0;
    this.lastChirpTime = 0;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this._createNoiseBuffer();
      this._setupRustleLoop();
      this.initialized = true;
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(flag) {
    this.enabled = !!flag;
    if (!this.enabled && this.rustleGain && this.ctx) {
      this.rustleGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    } else if (this.enabled) {
      this.unlock();
    }
  }

  _createNoiseBuffer() {
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2.0;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Pink-ish filtered noise for softer natural rustle/thuds
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.18) * 1.4;
    }
    this.noiseBuffer = buffer;
  }

  _setupRustleLoop() {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();

    this.rustleFilter = filter;
    this.rustleGain = gain;
  }

  /**
   * Modulate continuous leaf rustle based on canopy motion + wind speed.
   */
  updateRustle(intensity) {
    if (!this.enabled || !this.ctx || !this.rustleGain || this.ctx.state !== 'running') return;
    const clamped = Math.max(0, Math.min(1, intensity));
    const targetGain = clamped * 0.085;
    const targetFreq = 650 + clamped * 1600;
    const now = this.ctx.currentTime;
    this.rustleGain.gain.setTargetAtTime(targetGain, now, 0.12);
    this.rustleFilter.frequency.setTargetAtTime(targetFreq, now, 0.12);
  }

  /**
   * Wooden impact thud (branch or trunk hit by projectile or heavy landing).
   * @param {number} intensity 0..1
   * @param {number} branchRadius thicker wood produces deeper pitch
   * @param {boolean} elastic true for rubber ball bounce
   */
  playWoodImpact(intensity, branchRadius = 10, elastic = false) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastThudTime < 0.035) return;
    this.lastThudTime = now;

    const amp = Math.max(0.04, Math.min(0.45, intensity * 0.42));
    const baseFreq = elastic
      ? 180 + Math.max(0, 24 - branchRadius) * 8
      : Math.max(68, 220 - branchRadius * 5.2) * (0.92 + Math.random() * 0.16);

    // Body resonance oscillator
    const osc = this.ctx.createOscillator();
    osc.type = elastic ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(baseFreq * (elastic ? 1.4 : 1.25), now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * (elastic ? 0.85 : 0.48), now + (elastic ? 0.16 : 0.11));

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (elastic ? 0.18 : 0.13));

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);

    // Woody knock transient from filtered noise
    if (this.noiseBuffer && !elastic) {
      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = baseFreq * 3.2;
      filt.Q.value = 2.0;

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(amp * 0.6, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      nSrc.connect(filt);
      filt.connect(nGain);
      nGain.connect(this.ctx.destination);
      nSrc.start(now, Math.random() * 1.2, 0.07);
    }
  }

  /**
   * Crisp twig/stem snap when an apple detaches under tension.
   */
  playStemSnap() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastSnapTime < 0.04) return;
    this.lastSnapTime = now;

    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1800 + Math.random() * 900;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now, Math.random() * 1.5, 0.05);
  }

  /**
   * Soft organic thump when an apple hits grass or another apple.
   */
  playAppleBounce(intensity, isAppleToApple = false) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastBounceTime < 0.04) return;
    this.lastBounceTime = now;

    const amp = Math.max(0.025, Math.min(0.28, intensity * 0.25));
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const f = isAppleToApple ? 340 + Math.random() * 90 : 120 + Math.random() * 35;
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.45, now + 0.085);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /**
   * Subtle deep wood creak when a branch experiences high bending strain.
   */
  playWoodCreak(strain) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastCreakTime < 0.32) return;
    this.lastCreakTime = now;

    const amp = Math.min(0.12, (strain - 0.4) * 0.18);
    if (amp <= 0.01) return;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    const f0 = 135 + Math.random() * 60;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.linearRampToValueAtTime(f0 * 0.78, now + 0.14);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 5.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /**
   * Gentle musical chirp for songbirds / crow caw.
   */
  playAnimalSound(species) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this.lastChirpTime < 0.28) return;
    this.lastChirpTime = now;

    if (species === 'robin') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      const base = 2400 + Math.random() * 600;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.38, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, now + 0.13);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (species === 'crow') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(620 + Math.random() * 80, now);
      osc.frequency.exponentialRampToValueAtTime(410, now + 0.19);

      const filt = this.ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = 1050;
      filt.Q.value = 2.5;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

      osc.connect(filt);
      filt.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    }
  }
}
