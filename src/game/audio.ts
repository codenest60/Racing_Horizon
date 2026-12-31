import type { CarModelId } from './types';

// Procedural Web Audio sound engine — zero audio asset downloads, instant startup.

interface EngineSoundProfile {
  oscA: OscillatorType;
  oscB: OscillatorType;
  oscC: OscillatorType;
  baseHz: number;
  spanHz: number;
  nitroHz: number;
  ratioB: number;
  ratioC: number;
  gainA: number;
  gainB: number;
  gainC: number;
  filterBase: number;
  filterSpan: number;
  filterNitro: number;
  filterQ: number;
  volBase: number;
  volThrottle: number;
  turboBase: number;
  turboSpan: number;
  turboIdleGain: number;
  turboPeakGain: number;
  turboThreshold: number;
  lfoFreq: number;
  lfoDepth: number;
  shiftPopGain: number;
  isEv?: boolean;
}

const DEFAULT_ENGINE_PROFILE: EngineSoundProfile = {
  oscA: 'sawtooth',
  oscB: 'triangle',
  oscC: 'sine',
  baseHz: 48,
  spanHz: 120,
  nitroHz: 18,
  ratioB: 1.98,
  ratioC: 0.5,
  gainA: 0.55,
  gainB: 0.35,
  gainC: 0.15,
  filterBase: 240,
  filterSpan: 780,
  filterNitro: 320,
  filterQ: 2.2,
  volBase: 0.085,
  volThrottle: 0.085,
  turboBase: 320,
  turboSpan: 480,
  turboIdleGain: 0.008,
  turboPeakGain: 0.018,
  turboThreshold: 0.72,
  lfoFreq: 0,
  lfoDepth: 0,
  shiftPopGain: 0.14,
};

/**
 * Distinct zero-download procedural engine synthesis profile for every garage car!
 * Tuned to stay rich and punchy without any shrill high-frequency whistles at top speed / NOS.
 */
const ENGINE_PROFILES: Record<CarModelId, EngineSoundProfile> = {
  // Light, crisp buzzing Inline-4 daily sedan
  corolla_2005: {
    oscA: 'sawtooth',
    oscB: 'triangle',
    oscC: 'sine',
    baseHz: 54,
    spanHz: 124,
    nitroHz: 18,
    ratioB: 2.0,
    ratioC: 0.5,
    gainA: 0.46,
    gainB: 0.38,
    gainC: 0.16,
    filterBase: 260,
    filterSpan: 720,
    filterNitro: 260,
    filterQ: 1.8,
    volBase: 0.074,
    volThrottle: 0.072,
    turboBase: 280,
    turboSpan: 420,
    turboIdleGain: 0.004,
    turboPeakGain: 0.012,
    turboThreshold: 0.82,
    lfoFreq: 18,
    lfoDepth: 0.04,
    shiftPopGain: 0.07,
  },
  // Smooth high-performance dual-motor EV hum (warm, zero shrill whistle, no exhaust pops)
  tesla_model_s: {
    oscA: 'sine',
    oscB: 'triangle',
    oscC: 'sine',
    baseHz: 110,
    spanHz: 260,
    nitroHz: 55,
    ratioB: 1.5,
    ratioC: 2.0,
    gainA: 0.42,
    gainB: 0.22,
    gainC: 0.14,
    filterBase: 360,
    filterSpan: 920,
    filterNitro: 340,
    filterQ: 1.2,
    volBase: 0.042,
    volThrottle: 0.068,
    turboBase: 320,
    turboSpan: 560,
    turboIdleGain: 0.012,
    turboPeakGain: 0.022,
    turboThreshold: 0.12,
    lfoFreq: 0,
    lfoDepth: 0,
    shiftPopGain: 0,
    isEv: true,
  },
  // Deep rugged hybrid SUV off-road thrum + gentle warm assist hum
  jeep_wrangler: {
    oscA: 'sawtooth',
    oscB: 'square',
    oscC: 'triangle',
    baseHz: 40,
    spanHz: 92,
    nitroHz: 16,
    ratioB: 1.5,
    ratioC: 0.5,
    gainA: 0.52,
    gainB: 0.22,
    gainC: 0.44,
    filterBase: 190,
    filterSpan: 580,
    filterNitro: 260,
    filterQ: 2.6,
    volBase: 0.092,
    volThrottle: 0.088,
    turboBase: 260,
    turboSpan: 390,
    turboIdleGain: 0.008,
    turboPeakGain: 0.016,
    turboThreshold: 0.45,
    lfoFreq: 14,
    lfoDepth: 0.11,
    shiftPopGain: 0.12,
  },
  // Sleek silky electric AWD sedan hum (slightly warmer/lower than Tesla)
  byd_seal: {
    oscA: 'sine',
    oscB: 'sine',
    oscC: 'triangle',
    baseHz: 96,
    spanHz: 230,
    nitroHz: 48,
    ratioB: 1.5,
    ratioC: 2.0,
    gainA: 0.44,
    gainB: 0.22,
    gainC: 0.14,
    filterBase: 320,
    filterSpan: 820,
    filterNitro: 300,
    filterQ: 1.1,
    volBase: 0.04,
    volThrottle: 0.064,
    turboBase: 280,
    turboSpan: 480,
    turboIdleGain: 0.011,
    turboPeakGain: 0.02,
    turboThreshold: 0.14,
    lfoFreq: 0,
    lfoDepth: 0,
    shiftPopGain: 0,
    isEv: true,
  },
  // Quiet, plush hybrid luxury sedan purr with gentle electric assist hum
  lexus_es300h: {
    oscA: 'triangle',
    oscB: 'sawtooth',
    oscC: 'sine',
    baseHz: 46,
    spanHz: 108,
    nitroHz: 18,
    ratioB: 1.5,
    ratioC: 0.5,
    gainA: 0.5,
    gainB: 0.24,
    gainC: 0.36,
    filterBase: 205,
    filterSpan: 580,
    filterNitro: 270,
    filterQ: 1.6,
    volBase: 0.066,
    volThrottle: 0.072,
    turboBase: 290,
    turboSpan: 440,
    turboIdleGain: 0.009,
    turboPeakGain: 0.017,
    turboThreshold: 0.28,
    lfoFreq: 12,
    lfoDepth: 0.035,
    shiftPopGain: 0.05,
  },
  // Aggressive deep twin-turbo V8 super SUV growl (zero shrill whistle!)
  urus: {
    oscA: 'sawtooth',
    oscB: 'square',
    oscC: 'sawtooth',
    baseHz: 38,
    spanHz: 106,
    nitroHz: 20,
    ratioB: 1.495,
    ratioC: 0.5,
    gainA: 0.58,
    gainB: 0.28,
    gainC: 0.38,
    filterBase: 210,
    filterSpan: 860,
    filterNitro: 380,
    filterQ: 2.5,
    volBase: 0.098,
    volThrottle: 0.104,
    turboBase: 320,
    turboSpan: 520,
    turboIdleGain: 0.009,
    turboPeakGain: 0.02,
    turboThreshold: 0.55,
    lfoFreq: 16,
    lfoDepth: 0.12,
    shiftPopGain: 0.22,
  },
  // Throaty naturally-aspirated V8 grand tourer roar (strong sub-octave bark)
  lexus_lc500: {
    oscA: 'sawtooth',
    oscB: 'sawtooth',
    oscC: 'triangle',
    baseHz: 46,
    spanHz: 122,
    nitroHz: 22,
    ratioB: 1.504,
    ratioC: 0.5,
    gainA: 0.54,
    gainB: 0.34,
    gainC: 0.34,
    filterBase: 250,
    filterSpan: 940,
    filterNitro: 400,
    filterQ: 2.3,
    volBase: 0.092,
    volThrottle: 0.098,
    turboBase: 300,
    turboSpan: 460,
    turboIdleGain: 0.004,
    turboPeakGain: 0.012,
    turboThreshold: 0.78,
    lfoFreq: 20,
    lfoDepth: 0.09,
    shiftPopGain: 0.2,
  },
  // Crisp, punchy high-revving Flat-6 boxer rasp (smooth upper end)
  porsche_gt4: {
    oscA: 'sawtooth',
    oscB: 'sawtooth',
    oscC: 'triangle',
    baseHz: 58,
    spanHz: 152,
    nitroHz: 24,
    ratioB: 1.335,
    ratioC: 0.5,
    gainA: 0.48,
    gainB: 0.34,
    gainC: 0.24,
    filterBase: 320,
    filterSpan: 1120,
    filterNitro: 440,
    filterQ: 2.6,
    volBase: 0.09,
    volThrottle: 0.098,
    turboBase: 360,
    turboSpan: 540,
    turboIdleGain: 0.006,
    turboPeakGain: 0.016,
    turboThreshold: 0.68,
    lfoFreq: 24,
    lfoDepth: 0.07,
    shiftPopGain: 0.22,
  },
  // Exotic V12 supercar roar + fierce upshift crackles (rich, never piercing)
  aventador_sv: {
    oscA: 'sawtooth',
    oscB: 'sawtooth',
    oscC: 'triangle',
    baseHz: 68,
    spanHz: 184,
    nitroHz: 30,
    ratioB: 1.252,
    ratioC: 2.0,
    gainA: 0.48,
    gainB: 0.35,
    gainC: 0.18,
    filterBase: 360,
    filterSpan: 1320,
    filterNitro: 480,
    filterQ: 2.6,
    volBase: 0.096,
    volThrottle: 0.106,
    turboBase: 380,
    turboSpan: 580,
    turboIdleGain: 0.008,
    turboPeakGain: 0.018,
    turboThreshold: 0.62,
    lfoFreq: 30,
    lfoDepth: 0.06,
    shiftPopGain: 0.28,
  },
  // Ferocious next-gen V12 hybrid hypercar howl + smooth electric assist
  revuelto: {
    oscA: 'sawtooth',
    oscB: 'sawtooth',
    oscC: 'sine',
    baseHz: 72,
    spanHz: 192,
    nitroHz: 32,
    ratioB: 1.334,
    ratioC: 2.004,
    gainA: 0.5,
    gainB: 0.34,
    gainC: 0.2,
    filterBase: 380,
    filterSpan: 1380,
    filterNitro: 500,
    filterQ: 2.5,
    volBase: 0.098,
    volThrottle: 0.108,
    turboBase: 360,
    turboSpan: 600,
    turboIdleGain: 0.011,
    turboPeakGain: 0.022,
    turboThreshold: 0.3,
    lfoFreq: 32,
    lfoDepth: 0.055,
    shiftPopGain: 0.3,
  },
  // Sharp twin-turbo V6 hybrid bark + silky electric spool (zero whistle!)
  mclaren_artura: {
    oscA: 'sawtooth',
    oscB: 'triangle',
    oscC: 'sine',
    baseHz: 58,
    spanHz: 158,
    nitroHz: 26,
    ratioB: 1.5,
    ratioC: 0.5,
    gainA: 0.5,
    gainB: 0.34,
    gainC: 0.26,
    filterBase: 310,
    filterSpan: 1180,
    filterNitro: 460,
    filterQ: 2.4,
    volBase: 0.09,
    volThrottle: 0.1,
    turboBase: 340,
    turboSpan: 540,
    turboIdleGain: 0.012,
    turboPeakGain: 0.022,
    turboThreshold: 0.26,
    lfoFreq: 22,
    lfoDepth: 0.075,
    shiftPopGain: 0.24,
  },
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineOscC: OscillatorNode | null = null;
  private engineGainA: GainNode | null = null;
  private engineGainB: GainNode | null = null;
  private engineGainC: GainNode | null = null;
  private engineLfo: OscillatorNode | null = null;
  private engineLfoGain: GainNode | null = null;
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
  private activeCarId: CarModelId | null = null;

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

      // Engine layers (3 harmonics + subtle crank/rumble LFO for distinct per-car timbres!)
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

      this.engineOscC = this.ctx.createOscillator();
      this.engineOscC.type = 'sine';
      this.engineOscC.frequency.value = 27.5;

      this.engineGainA = this.ctx.createGain();
      this.engineGainA.gain.value = 0.5;
      this.engineGainB = this.ctx.createGain();
      this.engineGainB.gain.value = 0.35;
      this.engineGainC = this.ctx.createGain();
      this.engineGainC.gain.value = 0.15;

      this.engineLfo = this.ctx.createOscillator();
      this.engineLfo.type = 'sine';
      this.engineLfo.frequency.value = 16;
      this.engineLfoGain = this.ctx.createGain();
      this.engineLfoGain.gain.value = 0;
      this.engineLfo.connect(this.engineLfoGain);
      this.engineLfoGain.connect(this.engineGain.gain);
      this.engineLfo.start();

      this.engineOscA.connect(this.engineGainA);
      this.engineOscB.connect(this.engineGainB);
      this.engineOscC.connect(this.engineGainC);
      this.engineGainA.connect(this.engineFilter);
      this.engineGainB.connect(this.engineFilter);
      this.engineGainC.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineOscA.start();
      this.engineOscB.start();
      this.engineOscC.start();

      // Soft low-passed turbo/inverter air tone (no sharp whistle!)
      this.turboOsc = this.ctx.createOscillator();
      this.turboOsc.type = 'triangle';
      this.turboOsc.frequency.value = 340;
      const turboFilter = this.ctx.createBiquadFilter();
      turboFilter.type = 'lowpass';
      turboFilter.frequency.value = 920;
      turboFilter.Q.value = 0.8;
      this.turboGain = this.ctx.createGain();
      this.turboGain.gain.value = 0;
      this.turboOsc.connect(turboFilter);
      turboFilter.connect(this.turboGain);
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
    carId?: CarModelId;
  }): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.engineGain ||
      !this.engineOscA ||
      !this.engineOscB ||
      !this.engineOscC ||
      !this.engineGainA ||
      !this.engineGainB ||
      !this.engineGainC ||
      !this.engineLfo ||
      !this.engineLfoGain ||
      !this.engineFilter ||
      !this.turboOsc ||
      !this.turboGain ||
      !this.rainGain ||
      !this.tireGain ||
      !this.hornGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const timeScale = params.slowMo ? 0.62 : 1.0;

    if (!params.active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.12);
      this.engineLfoGain.gain.setTargetAtTime(0, now, 0.08);
      this.turboGain.gain.setTargetAtTime(0, now, 0.08);
      this.tireGain.gain.setTargetAtTime(0, now, 0.06);
      this.hornGain.gain.setTargetAtTime(0, now, 0.03);
      this.rainGain.gain.setTargetAtTime(params.rain ? 0.08 : 0, now, 0.3);
      return;
    }

    const profile = (params.carId && ENGINE_PROFILES[params.carId]) || DEFAULT_ENGINE_PROFILE;

    // Hot-swap oscillator waveforms & mix whenever the player switches cars!
    if (params.carId && params.carId !== this.activeCarId) {
      this.activeCarId = params.carId;
      this.engineOscA.type = profile.oscA;
      this.engineOscB.type = profile.oscB;
      this.engineOscC.type = profile.oscC;
      this.engineGainA.gain.setTargetAtTime(profile.gainA, now, 0.03);
      this.engineGainB.gain.setTargetAtTime(profile.gainB, now, 0.03);
      this.engineGainC.gain.setTargetAtTime(profile.gainC, now, 0.03);
      this.engineFilter.Q.setTargetAtTime(profile.filterQ, now, 0.04);
      this.engineLfo.frequency.setTargetAtTime(Math.max(1, profile.lfoFreq), now, 0.04);
    }

    // Trigger car-specific exhaust pop on upshift (silent for EVs!)
    if (!profile.isEv && profile.shiftPopGain > 0 && params.gear > this.lastGear && params.throttle > 0.3) {
      this.playShiftPop(profile.shiftPopGain);
    }
    this.lastGear = params.gear;

    const pitchScale = params.carId ? 1.0 : params.pitchFactor;
    const baseFreq = (profile.baseHz + params.rpmRatio * profile.spanHz + (params.nitro ? profile.nitroHz : 0)) * pitchScale * timeScale;
    this.engineOscA.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOscB.frequency.setTargetAtTime(baseFreq * profile.ratioB, now, 0.04);
    this.engineOscC.frequency.setTargetAtTime(baseFreq * profile.ratioC, now, 0.04);

    const filterTarget = (profile.filterBase + params.rpmRatio * profile.filterSpan + (params.nitro ? profile.filterNitro : 0)) * timeScale;
    this.engineFilter.frequency.setTargetAtTime(Math.max(80, filterTarget), now, 0.05);

    const vol = profile.volBase + params.throttle * profile.volThrottle + (params.nitro ? 0.045 : 0);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.05);
    this.engineLfoGain.gain.setTargetAtTime(profile.lfoDepth * vol, now, 0.05);

    const turboFreq = (profile.turboBase + params.rpmRatio * profile.turboSpan + (params.nitro ? 160 : 0)) * timeScale;
    const turboVol = params.nitro
      ? profile.turboPeakGain
      : params.rpmRatio > profile.turboThreshold
        ? profile.turboIdleGain * (profile.isEv ? 0.55 + params.rpmRatio * 0.7 : 1)
        : 0;
    this.turboOsc.frequency.setTargetAtTime(turboFreq, now, 0.05);
    this.turboGain.gain.setTargetAtTime(turboVol, now, 0.06);

    this.tireGain.gain.setTargetAtTime(params.drifting ? 0.09 : 0, now, 0.05);
    this.rainGain.gain.setTargetAtTime(params.rain ? 0.14 : 0, now, 0.25);
    this.hornGain.gain.setTargetAtTime(params.horn ? 0.12 : 0, now, 0.02);
  }

  public playShiftPop(strength = 0.14): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = strength > 0.2 ? 950 : 600;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(strength, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.095);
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

    // 1. Tight saturated chassis / bumper punch (hits hard like real steel & plastic, not a muddy boom)
    const shaper = this.ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 128) - 1;
      curve[i] = Math.tanh(x * 3.2);
    }
    shaper.curve = curve;
    shaper.connect(this.masterGain);

    const punch = this.ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(118, now);
    punch.frequency.exponentialRampToValueAtTime(42, now + 0.16);
    const punchGain = this.ctx.createGain();
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(0.52, now + 0.008);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
    punch.connect(punchGain);
    punchGain.connect(shaper);
    punch.start(now);
    punch.stop(now + 0.23);

    // 2. Focused mid-range crumpled metal crunch (short & gritty instead of long static swoosh)
    const crunch = this.ctx.createBufferSource();
    crunch.buffer = this.noiseBuffer;
    const crunchFilter = this.ctx.createBiquadFilter();
    crunchFilter.type = 'bandpass';
    crunchFilter.frequency.setValueAtTime(920, now);
    crunchFilter.frequency.exponentialRampToValueAtTime(340, now + 0.22);
    crunchFilter.Q.value = 1.6;
    const crunchGain = this.ctx.createGain();
    crunchGain.gain.setValueAtTime(0.46, now);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    crunch.connect(crunchFilter);
    crunchFilter.connect(crunchGain);
    crunchGain.connect(shaper);
    crunch.start(now);
    crunch.stop(now + 0.26);

    // 3. Subtle inharmonic metallic fender clang (gives unmistakable car-body character)
    for (const [freq, startOff, dur, amp] of [
      [540, 0.0, 0.11, 0.11],
      [815, 0.004, 0.09, 0.08],
      [310, 0.055, 0.13, 0.14],
    ] as const) {
      const mOsc = this.ctx.createOscillator();
      mOsc.type = 'square';
      mOsc.frequency.setValueAtTime(freq, now + startOff);
      mOsc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + startOff + dur);
      const mFilt = this.ctx.createBiquadFilter();
      mFilt.type = 'bandpass';
      mFilt.frequency.value = freq;
      mFilt.Q.value = 3.5;
      const mGain = this.ctx.createGain();
      mGain.gain.setValueAtTime(amp, now + startOff);
      mGain.gain.exponentialRampToValueAtTime(0.001, now + startOff + dur);
      mOsc.connect(mFilt);
      mFilt.connect(mGain);
      mGain.connect(this.masterGain);
      mOsc.start(now + startOff);
      mOsc.stop(now + startOff + dur + 0.02);
    }

    // 4. Tiny staggered scrape + debris ticks for crisp physical follow-through
    const scrape = this.ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const sFilt = this.ctx.createBiquadFilter();
    sFilt.type = 'highpass';
    sFilt.frequency.value = 2400;
    const sGain = this.ctx.createGain();
    sGain.gain.setValueAtTime(0.001, now + 0.04);
    sGain.gain.linearRampToValueAtTime(0.16, now + 0.06);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    scrape.connect(sFilt);
    sFilt.connect(sGain);
    sGain.connect(this.masterGain);
    scrape.start(now + 0.04);
    scrape.stop(now + 0.2);

    for (let i = 0; i < 3; i++) {
      const t = now + 0.06 + i * 0.045 + Math.random() * 0.02;
      const ping = this.ctx.createBufferSource();
      ping.buffer = this.noiseBuffer;
      const pFilt = this.ctx.createBiquadFilter();
      pFilt.type = 'bandpass';
      pFilt.frequency.value = 3200 + Math.random() * 2000;
      pFilt.Q.value = 6.0;
      const pGain = this.ctx.createGain();
      pGain.gain.setValueAtTime(0.08, t);
      pGain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      ping.connect(pFilt);
      pFilt.connect(pGain);
      pGain.connect(this.masterGain);
      ping.start(t);
      ping.stop(t + 0.055);
    }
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
