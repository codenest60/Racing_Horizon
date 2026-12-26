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
    ownedCars: ['camry'],
    selectedCarId: 'camry',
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
    const validIds = new Set<string>(CARS.map((c) => c.id));
    const legacyMap: Record<string, string> = {
      gt86: 'camry',
      apex_rs4: 'audi_a6',
      valkyrie_v8: 'bmw_7',
      phantom_gtx: 'supra',
    };
    const migratedOwned = Array.isArray(parsed.ownedCars)
      ? Array.from(
          new Set(
            parsed.ownedCars
              .map((id) => (validIds.has(id) ? id : legacyMap[id]))
              .filter((id): id is string => Boolean(id && validIds.has(id)))
          )
        )
      : [];
    if (!migratedOwned.includes('camry')) migratedOwned.unshift('camry');
    const rawSelected = typeof parsed.selectedCarId === 'string' ? parsed.selectedCarId : '';
    const mappedSelected = validIds.has(rawSelected) ? rawSelected : legacyMap[rawSelected] ?? 'camry';
    const selectedCarId = migratedOwned.includes(mappedSelected) ? mappedSelected : migratedOwned[0];

    return {
      ...fallback,
      ...parsed,
      gameMode: parsed.gameMode === 'timeattack' ? 'timeattack' : 'endless',
      lives: typeof parsed.lives === 'number' && Number.isFinite(parsed.lives) ? Math.max(0, Math.floor(parsed.lives)) : fallback.lives,
      lifeProgressM: typeof parsed.lifeProgressM === 'number' && Number.isFinite(parsed.lifeProgressM) ? Math.max(0, parsed.lifeProgressM) : fallback.lifeProgressM,
      ownedCars: migratedOwned,
      selectedCarId,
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
