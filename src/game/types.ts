export type EnvironmentTheme = 'day' | 'sunset' | 'night';
export type CameraMode = 'cockpit' | 'hood' | 'chase';
export type TrafficMode = 'oneway' | 'twoway';
export type GameMode = 'endless' | 'timeattack';
export type GamePhase = 'menu' | 'garage' | 'multiplayer' | 'online' | 'countdown' | 'playing' | 'paused' | 'gameover';
export type MpMatchMode = 'timer' | 'distance' | 'infinity';
export type MpRole = 'host' | 'guest';
export type MpConnStatus = 'idle' | 'creating' | 'waiting' | 'joining' | 'connected' | 'error';

export const ONLINE_TARGET_DISTANCE_M = 20000;
export const ONLINE_MAX_PLAYERS = 10;
export const MP_MAX_PLAYERS = 10;
export const MP_BASE_SPEED_MPS = 20; // 72 km/h starting/reset speed in Play with Friends
export const NITRO_BONUS_KMH = 20; // Max extra speed from nitro
export const NITRO_BONUS_MPS = NITRO_BONUS_KMH / 3.6;
export const MP_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const HEART_PRICE = 500;
export const HEART_DISTANCE_STEP_M = 5000; // 5 km per heart (personal solo Endless only)

/**
 * Escalating life cost per revive within a single Endless run:
 * 2nd chance (revivesUsed = 0) -> 1 life
 * 3rd chance (revivesUsed = 1) -> 3 lives
 * 4th chance (revivesUsed = 2) -> 6 lives
 * 5th chance (revivesUsed = 3) -> 9 lives
 * Continues in multiples of 3 (revivesUsed * 3).
 */
export function getReviveLifeCost(revivesUsed: number): number {
  if (revivesUsed <= 0) return 1;
  return revivesUsed * 3;
}

export function getChanceOrdinal(revivesUsed: number): string {
  const chanceNum = Math.max(0, revivesUsed) + 2;
  const mod100 = chanceNum % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${chanceNum}TH`;
  const mod10 = chanceNum % 10;
  if (mod10 === 1) return `${chanceNum}ST`;
  if (mod10 === 2) return `${chanceNum}ND`;
  if (mod10 === 3) return `${chanceNum}RD`;
  return `${chanceNum}TH`;
}

export interface MpPlayerState {
  id: string;
  name: string;
  role: MpRole;
  carId: string;
  paintHex: string;
  isSelf: boolean;
  x: number;
  distanceM: number;
  speedKmh: number;
  score: number;
  braking: boolean;
  nitro: boolean;
  crashed: boolean;
  finished: boolean;
  finishTimeSec: number;
  rematchRequested: boolean;
}

export interface OnlineRacerState {
  id: string;
  name: string;
  carId: string;
  paintHex: string;
  isSelf: boolean;
  x: number;
  distanceM: number;
  speedKmh: number;
  score: number;
  braking: boolean;
  nitro: boolean;
  crashed: boolean;
  finished: boolean;
  finishTimeSec: number;
  lossTimeSec: number;
}

export interface OnlineChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  color: string;
  system?: boolean;
  timestamp: number;
}

export interface OnlineHudState {
  active: boolean;
  roomId: string;
  status: 'idle' | 'searching' | 'countdown' | 'racing' | 'finished';
  statusMessage: string;
  lobbyCountdownSec: number;
  transport: 'webrtc' | 'local' | 'solo';
  targetDistanceM: number;
  racers: OnlineRacerState[];
  myRank: number;
  totalRacers: number;
  chatMessages: OnlineChatMessage[];
  scoreboardVisible: boolean;
  crashPending: boolean;
  crashCurrentLossSec: number;
  totalLossTimeSec: number;
}

export interface MpMatchConfig {
  mode: MpMatchMode;
  durationSec: number;
  targetDistanceM: number;
  theme: EnvironmentTheme;
  trafficMode: TrafficMode;
  seed: number;
}

export interface MpHudState {
  active: boolean;
  role: MpRole | null;
  roomCode: string;
  codeExpiresAt: number;
  codeRemainingSec: number;
  codeExpired: boolean;
  status: MpConnStatus;
  statusMessage: string;
  transport: 'webrtc' | 'local' | 'none';
  config: MpMatchConfig;
  players: MpPlayerState[];
  opponentConnected: boolean;
  opponentName: string;
  opponentCarId: string;
  opponentPaintHex: string;
  opponentX: number;
  opponentDistanceM: number;
  opponentSpeedKmh: number;
  opponentScore: number;
  opponentCrashed: boolean;
  opponentFinished: boolean;
  myCrashed: boolean;
  myFinished: boolean;
  targetDistanceM: number;
  result: 'none' | 'win' | 'lose' | 'draw';
  resultReason: string;
  myRank: number;
  rematchRequested: boolean;
  opponentRematchRequested: boolean;
  voiceMicOn: boolean;
  voiceError: string;
  speakingIds: string[];
}

export type CarModelId =
  | 'corolla_2005'
  | 'tesla_model_s'
  | 'jeep_wrangler'
  | 'byd_seal'
  | 'lexus_es300h'
  | 'urus'
  | 'lexus_lc500'
  | 'porsche_gt4'
  | 'aventador_sv'
  | 'revuelto'
  | 'mclaren_artura';

export interface CarSpec {
  id: CarModelId;
  name: string;
  tagline: string;
  price: number;
  baseSpeedKmh: number;     // Exact max speed (km/h) without Nitro
  baseAccel: number;        // Acceleration multiplier (m/s^2 base)
  baseHandling: number;     // Steering responsiveness
  baseBraking: number;      // Brake deceleration
  baseNitroPower: number;   // Nitro bonus thrust
  bodyStyle: 'coupe' | 'sedan' | 'suv' | 'muscle' | 'hyper';
  interiorAccent: string;
  enginePitch: number;      // Base oscillator pitch factor
  length: number;
  width: number;
  height: number;
  wheelRadius: number;
  defaultColor: string;
  glbUrl?: string;
}

export interface CarUpgradeLevels {
  engine: number;   // 0..5
  handling: number; // 0..5
  brakes: number;   // 0..5
  nitro: number;    // 0..5
}

export interface PaintOption {
  id: string;
  name: string;
  hex: string;
  price: number;
}

export interface SaveData {
  cash: number;
  lives: number;
  lifeProgressM: number;
  bestScore: number;
  bestDistanceM: number;
  bestCombo: number;
  totalNearMisses: number;
  ownedCars: string[];
  selectedCarId: string;
  upgrades: Record<string, CarUpgradeLevels>;
  selectedPaint: Record<string, string>;
  unlockedPaints: string[];
  theme: EnvironmentTheme;
  camera: CameraMode;
  trafficMode: TrafficMode;
  gameMode: GameMode;
  muted: boolean;
  wipersAuto: boolean;
  playerName: string;
}

export interface DerivedStats {
  topSpeedKmh: number;
  accel: number;
  handling: number;
  braking: number;
  nitroPower: number;
  nitroCapacity: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  speedKmh: number;
  rpmRatio: number;         // 0..1
  gear: number;             // 1..6
  score: number;
  bestScore: number;
  cashEarned: number;
  totalCash: number;
  distanceM: number;
  nearMisses: number;
  combo: number;
  comboTimer: number;       // 0..1
  bestComboRun: number;
  nitro: number;            // 0..1
  focus: number;            // 0..1
  isFocusActive: boolean;
  isNitroActive: boolean;
  isWrongWay: boolean;
  wrongWayTimer: number;
  isDrifting: boolean;
  driftScoreLive: number;
  timeRemaining: number;    // For timeattack
  checkpointsHit: number;
  theme: EnvironmentTheme;
  camera: CameraMode;
  trafficMode: TrafficMode;
  gameMode: GameMode;
  muted: boolean;
  countdownValue: number;
  highBeamOn: boolean;
  hornActive: boolean;
  wipersOn: boolean;
  speedRatio: number;       // 0..1
  crashReason: string;
  reviveUsed: boolean;
  revivesUsed: number;
  lives: number;
  lifeProgressM: number;
  heartsEarnedRun: number;
  nextReviveCost: number;
  nextChanceOrdinal: string;
  isNewBest: boolean;
  selectedCarName: string;
  playerName: string;
  mp: MpHudState;
  online: OnlineHudState;
}

export interface FloatingCallout {
  id: number;
  text: string;
  subtext?: string;
  kind: 'near' | 'insane' | 'combo' | 'wrongway' | 'drift' | 'checkpoint' | 'yield';
}

export const LANE_WIDTH = 3.7;
export const NUM_LANES = 4;
export const ROAD_WIDTH = LANE_WIDTH * NUM_LANES; // 14.8m
export const LANE_CENTERS: readonly number[] = [
  -1.5 * LANE_WIDTH, // -5.55 (leftmost)
  -0.5 * LANE_WIDTH, // -1.85
  0.5 * LANE_WIDTH,  // +1.85
  1.5 * LANE_WIDTH,  // +5.55 (rightmost)
];

export const CARS: CarSpec[] = [
  {
    id: 'corolla_2005',
    name: 'TOYOTA COROLLA LUXEL',
    tagline: '2005 Classic Highway Sedan',
    price: 0,
    baseSpeedKmh: 150,
    baseAccel: 11.5,
    baseHandling: 0.98,
    baseBraking: 34,
    baseNitroPower: 14,
    bodyStyle: 'sedan',
    interiorAccent: '#38bdf8',
    enginePitch: 0.94,
    length: 4.55,
    width: 1.82,
    height: 1.46,
    wheelRadius: 0.33,
    defaultColor: '#263c5e',
    glbUrl: '/models/corolla_2005.glb',
  },
  {
    id: 'tesla_model_s',
    name: 'TESLA MODEL S PLAID',
    tagline: '2023 Tri-Motor Electric Sedan',
    price: 1800,
    baseSpeedKmh: 170,
    baseAccel: 12.8,
    baseHandling: 1.04,
    baseBraking: 37,
    baseNitroPower: 15.5,
    bodyStyle: 'sedan',
    interiorAccent: '#38bdf8',
    enginePitch: 1.16,
    length: 4.97,
    width: 1.96,
    height: 1.44,
    wheelRadius: 0.35,
    defaultColor: '#e2e8f0',
    glbUrl: '/models/tesla_model_s.glb',
  },
  {
    id: 'jeep_wrangler',
    name: 'JEEP WRANGLER 4XE',
    tagline: '2024 Rubicon Hybrid SUV',
    price: 3400,
    baseSpeedKmh: 190,
    baseAccel: 13.8,
    baseHandling: 1.0,
    baseBraking: 39,
    baseNitroPower: 17,
    bodyStyle: 'suv',
    interiorAccent: '#ef4444',
    enginePitch: 0.8,
    length: 4.78,
    width: 1.96,
    height: 1.86,
    wheelRadius: 0.41,
    defaultColor: '#64748b',
    glbUrl: '/models/jeep_wrangler.glb',
  },
  {
    id: 'byd_seal',
    name: 'BYD SEAL 2024',
    tagline: 'AWD Electric Sport Sedan',
    price: 5200,
    baseSpeedKmh: 210,
    baseAccel: 15.6,
    baseHandling: 1.1,
    baseBraking: 42,
    baseNitroPower: 18.5,
    bodyStyle: 'sedan',
    interiorAccent: '#38bdf8',
    enginePitch: 1.18,
    length: 4.8,
    width: 1.92,
    height: 1.44,
    wheelRadius: 0.35,
    defaultColor: '#2563eb',
    glbUrl: '/models/byd_seal.glb',
  },
  {
    id: 'lexus_es300h',
    name: 'LEXUS ES 300H',
    tagline: '2025 Luxury Hybrid Sedan',
    price: 7400,
    baseSpeedKmh: 230,
    baseAccel: 16.8,
    baseHandling: 1.12,
    baseBraking: 45,
    baseNitroPower: 20,
    bodyStyle: 'sedan',
    interiorAccent: '#f59e0b',
    enginePitch: 0.86,
    length: 4.97,
    width: 1.87,
    height: 1.44,
    wheelRadius: 0.35,
    defaultColor: '#334155',
    glbUrl: '/models/lexus_es300h.glb',
  },
  {
    id: 'urus',
    name: 'LAMBORGHINI URUS',
    tagline: '2023 Performante Super SUV',
    price: 10000,
    baseSpeedKmh: 250,
    baseAccel: 18.6,
    baseHandling: 1.15,
    baseBraking: 48,
    baseNitroPower: 21.5,
    bodyStyle: 'suv',
    interiorAccent: '#f97316',
    enginePitch: 0.84,
    length: 5.02,
    width: 2.02,
    height: 1.62,
    wheelRadius: 0.39,
    defaultColor: '#eab308',
    glbUrl: '/models/urus.glb',
  },
  {
    id: 'lexus_lc500',
    name: 'LEXUS LC 500 WALD',
    tagline: 'V8 Sports Line Grand Tourer',
    price: 13200,
    baseSpeedKmh: 270,
    baseAccel: 20.0,
    baseHandling: 1.22,
    baseBraking: 51,
    baseNitroPower: 23,
    bodyStyle: 'coupe',
    interiorAccent: '#e11d48',
    enginePitch: 0.92,
    length: 4.88,
    width: 2.02,
    height: 1.32,
    wheelRadius: 0.34,
    defaultColor: '#e2e8f0',
    glbUrl: '/models/lexus_lc500.glb',
  },
  {
    id: 'porsche_gt4',
    name: 'PORSCHE 718 GT4',
    tagline: 'Track-Bred Cayman Coupe',
    price: 17000,
    baseSpeedKmh: 290,
    baseAccel: 21.4,
    baseHandling: 1.28,
    baseBraking: 54,
    baseNitroPower: 24.5,
    bodyStyle: 'coupe',
    interiorAccent: '#eab308',
    enginePitch: 1.08,
    length: 4.46,
    width: 1.92,
    height: 1.27,
    wheelRadius: 0.34,
    defaultColor: '#eab308',
    glbUrl: '/models/porsche_gt4.glb',
  },
  {
    id: 'aventador_sv',
    name: 'LAMBORGHINI AVENTADOR SV',
    tagline: 'LP750-4 V12 Supercar',
    price: 22500,
    baseSpeedKmh: 315,
    baseAccel: 23.2,
    baseHandling: 1.32,
    baseBraking: 56,
    baseNitroPower: 26,
    bodyStyle: 'hyper',
    interiorAccent: '#ef4444',
    enginePitch: 1.24,
    length: 4.78,
    width: 2.03,
    height: 1.14,
    wheelRadius: 0.34,
    defaultColor: '#ef4444',
    glbUrl: '/models/aventador_sv.glb',
  },
  {
    id: 'revuelto',
    name: 'LAMBORGHINI REVUELTO',
    tagline: 'V12 Hybrid Hypercar',
    price: 28500,
    baseSpeedKmh: 335,
    baseAccel: 25.0,
    baseHandling: 1.36,
    baseBraking: 59,
    baseNitroPower: 28,
    bodyStyle: 'hyper',
    interiorAccent: '#f97316',
    enginePitch: 1.28,
    length: 4.95,
    width: 2.03,
    height: 1.16,
    wheelRadius: 0.35,
    defaultColor: '#f97316',
    glbUrl: '/models/revuelto.glb',
  },
  {
    id: 'mclaren_artura',
    name: 'MCLAREN ARTURA SPIDER',
    tagline: '2025 V6 Hybrid Convertible',
    price: 34000,
    baseSpeedKmh: 350,
    baseAccel: 26.8,
    baseHandling: 1.4,
    baseBraking: 62,
    baseNitroPower: 30,
    bodyStyle: 'hyper',
    interiorAccent: '#38bdf8',
    enginePitch: 1.14,
    length: 4.54,
    width: 1.98,
    height: 1.19,
    wheelRadius: 0.34,
    defaultColor: '#38bdf8',
    glbUrl: '/models/mclaren_artura.glb',
  },
];

export const CUSTOM_PAINT_PRICE = 500;

export const PAINTS: PaintOption[] = [
  { id: 'crimson', name: 'Crimson', hex: '#e11d48', price: 0 },
  { id: 'cobalt', name: 'Cobalt', hex: '#2563eb', price: 0 },
  { id: 'pearl', name: 'Pearl', hex: '#e2e8f0', price: 0 },
  { id: 'solar', name: 'Solar', hex: '#f97316', price: 450 },
  { id: 'emerald', name: 'Emerald', hex: '#10b981', price: 550 },
  { id: 'violet', name: 'Violet', hex: '#8b5cf6', price: 750 },
  { id: 'stealth', name: 'Stealth', hex: '#1e293b', price: 900 },
];

export const UPGRADE_BASE_COSTS = [350, 700, 1250, 2100, 3400] as const;

export function getUpgradeCost(currentLevel: number, carTierMultiplier = 1): number {
  if (currentLevel >= 5) return 0;
  return Math.round(UPGRADE_BASE_COSTS[currentLevel] * carTierMultiplier);
}

export function getCarTierMultiplier(carId: string): number {
  const idx = CARS.findIndex((c) => c.id === carId);
  return 1 + Math.max(0, idx) * 0.22;
}

export function getDerivedStats(car: CarSpec, levels: CarUpgradeLevels): DerivedStats {
  return {
    topSpeedKmh: car.baseSpeedKmh, // Strict per-car max speed (Nitro adds max +20 km/h)
    accel: car.baseAccel + levels.engine * 1.9,
    handling: car.baseHandling + levels.handling * 0.08,
    braking: car.baseBraking + levels.brakes * 4.5,
    nitroPower: car.baseNitroPower + levels.nitro * 2.4,
    nitroCapacity: 1 + levels.nitro * 0.16,
  };
}

export function getCarById(id: string): CarSpec {
  return CARS.find((c) => c.id === id) ?? CARS[0];
}
