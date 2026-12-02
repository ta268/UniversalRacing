/**
 * Web Audio API engine sound synthesizer & sample player.
 * Uses sounds/engine.wav if present; otherwise generates a seamless looping
 * multi-harmonic base engine buffer and pitches it dynamically with RPM.
 */
export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.source = null;
    this.filter = null;
    this.gainNode = null;
    this.masterGain = null;

    this.started = false;
    this.initializing = false;
    this.muted = false;
    this.usingCustomSample = false;

    this.baseRpm = 2400;
    this.pitchScale = 1.0;
    this.sampleUrl = 'sounds/engine.wav';
  }

  /**
   * Adjusts pitch character based on car specs (e.g. high-revving V8 vs 4-cyl).
   */
  setCarCharacter(specs) {
    if (!specs) return;
    if (specs.redlineRpm >= 8500 && specs.maxTorque >= 500) {
      // V8 / Supercar pitch character
      this.pitchScale = 1.22;
    } else if (specs.drivetrain === 'FF' || specs.maxTorque <= 320) {
      // Sporty 4-cyl character
      this.pitchScale = 1.08;
    } else {
      // Balanced 6-cyl / Turbo character
      this.pitchScale = 0.96;
    }
  }

  /**
   * Generates a click-free 1.0s looping base engine AudioBuffer (80 Hz fundamental).
   */
  createProceduralBaseBuffer(ctx) {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate; // Exactly 1.0 second = integer cycles for 40, 80, 120, 160... Hz
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    const f0 = 80; // Base firing frequency (Hz) corresponding to baseRpm
    const twoPi = Math.PI * 2;

    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      let sample =
        0.55 * Math.sin(twoPi * (f0 * 0.5) * t) +
        1.0 * Math.sin(twoPi * f0 * t) +
        0.35 * Math.sin(twoPi * (f0 * 1.5) * t + 0.4) +
        0.65 * Math.sin(twoPi * (f0 * 2.0) * t + 0.9) +
        0.38 * Math.sin(twoPi * (f0 * 3.0) * t + 1.5) +
        0.22 * Math.sin(twoPi * (f0 * 4.0) * t + 2.1) +
        0.13 * Math.sin(twoPi * (f0 * 5.0) * t + 0.7) +
        0.08 * Math.sin(twoPi * (f0 * 6.0) * t + 1.2);

      // Soft overdrive saturation for warm internal-combustion grit
      data[i] = Math.tanh(sample * 0.9) * 0.65;
    }

    return buffer;
  }

  async loadBaseBuffer(ctx) {
    try {
      const res = await fetch(this.sampleUrl);
      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        this.usingCustomSample = true;
        return decoded;
      }
    } catch {
      // Fall back to procedural base sound
    }
    this.usingCustomSample = false;
    return this.createProceduralBaseBuffer(ctx);
  }

  /**
   * Must be called from a user gesture (keydown / pointerdown) to satisfy browser autoplay rules.
   */
  async unlock() {
    if (this.started || this.initializing) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    this.initializing = true;

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      const buffer = await this.loadBaseBuffer(this.ctx);

      this.source = this.ctx.createBufferSource();
      this.source.buffer = buffer;
      this.source.loop = true;
      this.source.playbackRate.value = 0.4;

      // Dynamic lowpass filter opens up with RPM & throttle
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 260;
      this.filter.Q.value = 2.2;

      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = 0.0;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0.0 : 0.28;

      this.source.connect(this.filter);
      this.filter.connect(this.gainNode);
      this.gainNode.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.source.start();
      this.started = true;
    } catch (err) {
      console.warn('[EngineAudio] 初期化をスキップしました:', err);
    } finally {
      this.initializing = false;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0.0 : 0.28, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  /**
   * Updates engine pitch, filter cutoff, volume, and rev-limiter stutter each frame.
   */
  update({ rpm, redlineRpm, throttle, paused }) {
    if (!this.started || !this.ctx || !this.source) return;

    const now = this.ctx.currentTime;
    const clampedRpm = Math.max(600, rpm || 900);
    const rpmNorm = Math.max(0, Math.min(1.1, clampedRpm / Math.max(4000, redlineRpm || 7800)));

    // Pitch scales linearly with RPM from the base sound
    const targetRate = Math.max(0.32, Math.min(4.2, (clampedRpm / this.baseRpm) * this.pitchScale));
    this.source.playbackRate.setTargetAtTime(targetRate, now, 0.025);

    // Filter cutoff opens dramatically under throttle & high RPM
    const load = Math.max(0, Math.min(1, throttle || 0));
    const targetCutoff = 220 + rpmNorm * 1650 + load * (450 + rpmNorm * 950);
    this.filter.frequency.setTargetAtTime(targetCutoff, now, 0.03);

    // Volume & subtle rev-limiter bounce
    let targetGain = paused ? 0.08 : 0.36 + rpmNorm * 0.38 + load * 0.26;
    if (!paused && clampedRpm >= redlineRpm) {
      const stutter = Math.floor(now * 22) % 2 === 0 ? 1.0 : 0.28;
      targetGain *= stutter;
    }
    this.gainNode.gain.setTargetAtTime(targetGain, now, 0.025);
  }
}
