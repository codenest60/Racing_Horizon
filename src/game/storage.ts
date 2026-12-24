import { CARS, type CarUpgradeLevels, type SaveData } from './types';

const STORAGE_KEY = 'apex_cut_3d_save_v1';

function createDefaultUpgrades(): Record<string, CarUpgradeLevels> {
  const map: Record<string, CarUpgradeLevels> = {};
  for (const car of CARS) {
    map[car.id] = { engine: 0, handling: 0, brakes: 0, nitro: 0 };
  }
  return map;
}

function createDefaultPaints(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const car of CARS) {
    map[car.id] = car.defaultColor;
  }
  return map;
}

export function createDefaultSave(): SaveData {
  return {
    cash: 600,
    lives: 0,
    lifeProgressM: 0,
    bestScore: 0,
    bestDistanceM: 0,
    bestCombo: 0,
    totalNearMisses: 0,
    ownedCars: ['gt86'],
    selectedCarId: 'gt86',
    upgrades: createDefaultUpgrades(),
    selectedPaint: createDefaultPaints(),
    unlockedPaints: ['crimson', 'cobalt', 'pearl'],
    theme: 'day',
    camera: 'cockpit',
    trafficMode: 'twoway',
    gameMode: 'endless',
    muted: false,
    wipersAuto: true,
    playerName: 'RACER',
  };
}

export function loadSave(): SaveData {
  const fallback = createDefaultSave();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      ...fallback,
      ...parsed,
      gameMode: parsed.gameMode === 'timeattack' ? 'timeattack' : 'endless',
      lives: typeof parsed.lives === 'number' && Number.isFinite(parsed.lives) ? Math.max(0, Math.floor(parsed.lives)) : fallback.lives,
      lifeProgressM: typeof parsed.lifeProgressM === 'number' && Number.isFinite(parsed.lifeProgressM) ? Math.max(0, parsed.lifeProgressM) : fallback.lifeProgressM,
      ownedCars: Array.isArray(parsed.ownedCars) && parsed.ownedCars.length > 0 ? parsed.ownedCars : fallback.ownedCars,
      unlockedPaints: Array.isArray(parsed.unlockedPaints) && parsed.unlockedPaints.length > 0 ? parsed.unlockedPaints : fallback.unlockedPaints,
      upgrades: { ...fallback.upgrades, ...(parsed.upgrades ?? {}) },
      selectedPaint: { ...fallback.selectedPaint, ...(parsed.selectedPaint ?? {}) },
      playerName: typeof parsed.playerName === 'string' && parsed.playerName.trim() ? parsed.playerName.trim().slice(0, 16) : fallback.playerName,
    };
  } catch {
    return fallback;
  }
}

export function persistSave(data: SaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
