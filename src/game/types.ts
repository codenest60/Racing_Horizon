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
export const HEART_DISTANCE_STEP_M = 5000; // 5 km per heart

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
}

export type CarModelId =
  | 'camry'
  | 'rav4'
  | 'volvo_s60'
  | 'volvo_xc60'
  | 'volvo_s90'
  | 'audi_a6'
  | 'bmw_5'
  | 'bmw_7'
  | 'supra';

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
    id: 'camry',
    name: 'TOYOTA CAMRY',
    tagline: 'XV80 Sleek Fastback Sedan',
    price: 0,
    baseSpeedKmh: 150,
    baseAccel: 11.5,
    baseHandling: 0.98,
    baseBraking: 34,
    baseNitroPower: 14,
    bodyStyle: 'sedan',
    interiorAccent: '#d97706',
    enginePitch: 0.92,
    length: 4.88,
    width: 1.88,
    height: 1.44,
    wheelRadius: 0.34,
    defaultColor: '#b87b4b',
  },
  {
    id: 'rav4',
    name: 'TOYOTA RAV4',
    tagline: 'XA50 Adventure SUV',
    price: 1800,
    baseSpeedKmh: 170,
    baseAccel: 12.6,
    baseHandling: 0.96,
    baseBraking: 36,
    baseNitroPower: 15.5,
    bodyStyle: 'suv',
    interiorAccent: '#38bdf8',
    enginePitch: 0.85,
    length: 4.62,
    width: 1.92,
    height: 1.68,
    wheelRadius: 0.38,
    defaultColor: '#8c9b92',
  },
  {
    id: 'volvo_s60',
    name: 'VOLVO S60',
    tagline: 'Nordic Sport Sedan',
    price: 3400,
    baseSpeedKmh: 190,
    baseAccel: 13.8,
    baseHandling: 1.04,
    baseBraking: 39,
    baseNitroPower: 17,
    bodyStyle: 'sedan',
    interiorAccent: '#38bdf8',
    enginePitch: 0.96,
    length: 4.76,
    width: 1.90,
    height: 1.43,
    wheelRadius: 0.34,
    defaultColor: '#3f6387',
  },
  {
    id: 'volvo_xc60',
    name: 'VOLVO XC60',
    tagline: 'Scandinavian Luxury SUV',
    price: 5200,
    baseSpeedKmh: 210,
    baseAccel: 14.8,
    baseHandling: 1.02,
    baseBraking: 41,
    baseNitroPower: 18.5,
    bodyStyle: 'suv',
    interiorAccent: '#60a5fa',
    enginePitch: 0.84,
    length: 4.71,
    width: 1.96,
    height: 1.66,
    wheelRadius: 0.39,
    defaultColor: '#46586e',
  },
  {
    id: 'volvo_s90',
    name: 'VOLVO S90',
    tagline: 'Executive Flagship Sedan',
    price: 7400,
    baseSpeedKmh: 230,
    baseAccel: 15.8,
    baseHandling: 1.06,
    baseBraking: 43,
    baseNitroPower: 20,
    bodyStyle: 'sedan',
    interiorAccent: '#cbd5e1',
    enginePitch: 0.9,
    length: 4.96,
    width: 1.92,
    height: 1.44,
    wheelRadius: 0.35,
    defaultColor: '#94a0ad',
  },
  {
    id: 'audi_a6',
    name: 'AUDI A6',
    tagline: 'C8 Quattro Executive',
    price: 10000,
    baseSpeedKmh: 250,
    baseAccel: 17.2,
    baseHandling: 1.12,
    baseBraking: 46,
    baseNitroPower: 21.5,
    bodyStyle: 'sedan',
    interiorAccent: '#ef4444',
    enginePitch: 0.98,
    length: 4.94,
    width: 1.94,
    height: 1.45,
    wheelRadius: 0.35,
    defaultColor: '#4f545c',
  },
  {
    id: 'bmw_5',
    name: 'BMW 5 SERIES',
    tagline: 'G30 M-Sport Sedan',
    price: 13200,
    baseSpeedKmh: 270,
    baseAccel: 18.8,
    baseHandling: 1.18,
    baseBraking: 48,
    baseNitroPower: 23,
    bodyStyle: 'sedan',
    interiorAccent: '#3b82f6',
    enginePitch: 0.88,
    length: 4.96,
    width: 1.95,
    height: 1.46,
    wheelRadius: 0.35,
    defaultColor: '#142138',
  },
  {
    id: 'bmw_7',
    name: 'BMW 7 SERIES',
    tagline: 'G12 Flagship Limousine',
    price: 17000,
    baseSpeedKmh: 290,
    baseAccel: 20.4,
    baseHandling: 1.16,
    baseBraking: 51,
    baseNitroPower: 24.5,
    bodyStyle: 'sedan',
    interiorAccent: '#60a5fa',
    enginePitch: 0.78,
    length: 5.12,
    width: 1.98,
    height: 1.47,
    wheelRadius: 0.36,
    defaultColor: '#7d8084',
  },
  {
    id: 'supra',
    name: 'TOYOTA GR SUPRA',
    tagline: 'A90 Turbo Sports Coupe',
    price: 22500,
    baseSpeedKmh: 315,
    baseAccel: 23.0,
    baseHandling: 1.3,
    baseBraking: 55,
    baseNitroPower: 26,
    bodyStyle: 'coupe',
    interiorAccent: '#ef4444',
    enginePitch: 1.12,
    length: 4.42,
    width: 1.96,
    height: 1.29,
    wheelRadius: 0.34,
    defaultColor: '#f1f5f9',
  },
];

export const PAINTS: PaintOption[] = [
  { id: 'crimson', name: 'Crimson', hex: '#e11d48', price: 0 },
  { id: 'cobalt', name: 'Cobalt', hex: '#2563eb', price: 0 },
  { id: 'pearl', name: 'Pearl', hex: '#e2e8f0', price: 0 },
  { id: 'solar', name: 'Solar', hex: '#f97316', price: 450 },
  { id: 'emerald', name: 'Emerald', hex: '#10b981', price: 550 },
  { id: 'violet', name: 'Violet', hex: '#8b5cf6', price: 750 },
  { id: 'gold', name: 'Apex Gold', hex: '#eab308', price: 1100 },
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
