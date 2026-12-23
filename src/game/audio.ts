// Procedural Web Audio sound engine — zero audio asset downloads, instant startup.

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private tireGain: GainNode | null = null;
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private initialized = false;
  private lastGear = 1;

  public unlock(): void {
    if (!this.initialized) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.42;
      this.masterGain.connect(this.ctx.destination);

      // Shared white noise buffer
      const length = this.ctx.sampleRate * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Engine layers
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 320;
      this.engineFilter.Q.value = 3.2;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOscA = this.ctx.createOscillator();
      this.engineOscA.type = 'sawtooth';
      this.engineOscA.frequency.value = 55;

      this.engineOscB = this.ctx.createOscillator();
      this.engineOscB.type = 'triangle';
      this.engineOscB.frequency.value = 110;

      this.engineOscA.connect(this.engineFilter);
      this.engineOscB.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineOscA.start();
      this.engineOscB.start();

      // Turbo whine
      this.turboOsc = this.ctx.createOscillator();
      this.turboOsc.type = 'sine';
      this.turboOsc.frequency.value = 1400;
      this.turboGain = this.ctx.createGain();
      this.turboGain.gain.value = 0;
      this.turboOsc.connect(this.turboGain);
      this.turboGain.connect(this.masterGain);
      this.turboOsc.start();

      // Rain ambience loop
      const rainSource = this.ctx.createBufferSource();
      rainSource.buffer = this.noiseBuffer;
      rainSource.loop = true;
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1100;
      rainFilter.Q.value = 0.5;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSource.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.masterGain);
      rainSource.start();

      // Tire screech loop
      const tireSource = this.ctx.createBufferSource();
      tireSource.buffer = this.noiseBuffer;
      tireSource.loop = true;
      const tireFilter = this.ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1950;
      tireFilter.Q.value = 6.0;
      this.tireGain = this.ctx.createGain();
      this.tireGain.gain.value = 0;
      tireSource.connect(tireFilter);
      tireFilter.connect(this.tireGain);
      this.tireGain.connect(this.masterGain);
      tireSource.start();

      // Dual-tone realistic car horn
      this.hornOscA = this.ctx.createOscillator();
      this.hornOscB = this.ctx.createOscillator();
      this.hornOscA.type = 'sawtooth';
      this.hornOscB.type = 'sawtooth';
      this.hornOscA.frequency.value = 415;
      this.hornOscB.frequency.value = 510;
      const hornFilter = this.ctx.createBiquadFilter();
      hornFilter.type = 'lowpass';
      hornFilter.frequency.value = 1700;
      this.hornGain = this.ctx.createGain();
      this.hornGain.gain.value = 0;
      this.hornOscA.connect(hornFilter);
      this.hornOscB.connect(hornFilter);
      hornFilter.connect(this.hornGain);
      this.hornGain.connect(this.masterGain);
      this.hornOscA.start();
      this.hornOscB.start();

      this.initialized = true;
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public updateContinuous(params: {
    active: boolean;
    rpmRatio: number;
    gear: number;
    pitchFactor: number;
    throttle: number;
    nitro: boolean;
    drifting: boolean;
    rain: boolean;
    horn: boolean;
    slowMo: boolean;
  }): void {
    if (!this.initialized || !this.ctx || !this.engineGain || !this.engineOscA || !this.engineOscB || !this.engineFilter || !this.turboOsc || !this.turboGain || !this.rainGain || !this.tireGain || !this.hornGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const timeScale = params.slowMo ? 0.62 : 1.0;

    if (!params.active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.12);
      this.turboGain.gain.setTargetAtTime(0, now, 0.08);
      this.tireGain.gain.setTargetAtTime(0, now, 0.06);
      this.hornGain.gain.setTargetAtTime(0, now, 0.03);
      this.rainGain.gain.setTargetAtTime(params.rain ? 0.08 : 0, now, 0.3);
      return;
    }

    // Trigger subtle exhaust pop on upshift
    if (params.gear > this.lastGear && params.throttle > 0.3) {
      this.playShiftPop();
    }
    this.lastGear = params.gear;

    const baseFreq = (48 + params.rpmRatio * 128 + (params.nitro ? 24 : 0)) * params.pitchFactor * timeScale;
    this.engineOscA.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOscB.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(240 + params.rpmRatio * 980 + (params.nitro ? 600 : 0), now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.085 + params.throttle * 0.085 + (params.nitro ? 0.05 : 0), now, 0.05);

    this.turboOsc.frequency.setTargetAtTime((1200 + params.rpmRatio * 2400 + (params.nitro ? 1100 : 0)) * timeScale, now, 0.05);
    this.turboGain.gain.setTargetAtTime(params.nitro ? 0.055 : params.rpmRatio > 0.65 ? 0.018 : 0, now, 0.06);

    this.tireGain.gain.setTargetAtTime(params.drifting ? 0.09 : 0, now, 0.05);
    this.rainGain.gain.setTargetAtTime(params.rain ? 0.14 : 0, now, 0.25);
    this.hornGain.gain.setTargetAtTime(params.horn ? 0.12 : 0, now, 0.02);
  }

  public playShiftPop(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.09);
  }

  public playNearMiss(combo: number, insane: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Doppler whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(insane ? 1600 : 1000, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.22);
    filter.Q.value = 2.0;
    const wGain = this.ctx.createGain();
    wGain.gain.setValueAtTime(0.01, now);
    wGain.gain.linearRampToValueAtTime(insane ? 0.34 : 0.24, now + 0.04);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    src.connect(filter);
    filter.connect(wGain);
    wGain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.26);

    // Reward chime ascending with combo
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const note = 440 * Math.pow(1.06, Math.min(combo, 14));
    osc.frequency.setValueAtTime(note, now);
    osc.frequency.exponentialRampToValueAtTime(note * (insane ? 1.5 : 1.25), now + 0.14);
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.14, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(cGain);
    cGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playCrash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.55);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.6);

    // Deep thud
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.35);
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.55, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(sGain);
    sGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.4);
  }

  public playUiClick(pitch = 620): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.25, now + 0.055);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playUpgrade(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const gain = this.ctx.createGain();
      const t = now + idx * 0.055;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playCountdown(go: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = go ? 880 : 440;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (go ? 0.35 : 0.16));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (go ? 0.38 : 0.18));
  }

  public playCheckpoint(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [587.3, 880, 1174.6].forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      const t = now + i * 0.06;
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  public playFlashClick(): void {
    this.playUiClick(980);
  }
}
