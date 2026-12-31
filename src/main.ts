import './style.css';
import { inject } from '@vercel/analytics';
import { GameEngine } from './game/gameEngine';

// Initialize Vercel Web Analytics (tracks visitors & page views on production)
inject();
import { drawMultiplayerMinimap, drawOnlineMinimap } from './game/minimap';
import {
  CARS,
  CUSTOM_PAINT_PRICE,
  getCarTierMultiplier,
  getUpgradeCost,
  HEART_DISTANCE_STEP_M,
  HEART_PRICE,
  MP_MAX_PLAYERS,
  PAINTS,
  type CarUpgradeLevels,
  type EnvironmentTheme,
  type FloatingCallout,
  type GameMode,
  type HudSnapshot,
  type MpMatchMode,
  type TrafficMode,
} from './game/types';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const canvasRoot = $('canvas-root');
const menuOverlay = $('menu-overlay');
const garageOverlay = $('garage-overlay');
const mpOverlay = $('mp-overlay');
const onlineOverlay = $('online-overlay');
const hudOverlay = $('hud-overlay');
const pauseOverlay = $('pause-overlay');
const gameoverOverlay = $('gameover-overlay');
const hostClosedModal = $('host-closed-modal');
const manualOverlay = $('manual-overlay');
const adOverlay = $('ad-overlay');
const carBuyModal = $('car-buy-modal');
const mpMinimapWrap = $('mp-minimap-wrap');
const mpPosBoard = $('mp-pos-board');

let adTimerId: number | null = null;
let adPendingReward: (() => void) | null = null;
let pendingBuyCarId: string | null = null;

function closeCarBuyModal(): void {
  pendingBuyCarId = null;
  carBuyModal.classList.add('hidden');
}

function openCarBuyModal(carId: string): void {
  const car = CARS.find((c) => c.id === carId);
  if (!car || engine.save.ownedCars.includes(car.id)) return;
  pendingBuyCarId = car.id;
  const cash = engine.save.cash;
  const after = cash - car.price;
  const canAfford = after >= 0;

  $('car-buy-name').textContent = car.name;
  $('car-buy-desc').textContent = `${car.tagline} • ${car.baseSpeedKmh} km/h`;
  $('car-buy-price').textContent = `$${car.price.toLocaleString()}`;
  $('car-buy-cash').textContent = `$${cash.toLocaleString()}`;
  const afterEl = $('car-buy-after');
  afterEl.textContent = canAfford ? `$${after.toLocaleString()}` : `NEED $${Math.abs(after).toLocaleString()} MORE`;
  afterEl.classList.toggle('insufficient', !canAfford);

  const confirmBtn = $('btn-car-buy-confirm') as HTMLButtonElement;
  confirmBtn.disabled = !canAfford;
  confirmBtn.textContent = canAfford ? 'CONFIRM BUY' : 'NOT ENOUGH CASH';

  carBuyModal.classList.remove('hidden');
}

function closeAdOverlay(): void {
  if (adTimerId !== null) {
    window.clearInterval(adTimerId);
    adTimerId = null;
  }
  adPendingReward = null;
  adOverlay.classList.add('hidden');
}

/**
 * Rewarded ad preview hook.
 * Replace the simulated 5s timer below with a real Ad SDK callback (e.g. CrazyGames SDK v3)
 * when publishing live.
 */
function showRewardedAd(title: string, rewardLabel: string, onReward: () => void): void {
  closeAdOverlay();
  const totalSec = 5;
  let remaining = totalSec;

  $('ad-title').textContent = title;
  $('ad-reward-label').textContent = rewardLabel;
  $('ad-countdown').textContent = `${remaining}s`;
  $('ad-progress-fill').style.width = '0%';
  const claimBtn = $('btn-ad-claim') as HTMLButtonElement;
  claimBtn.disabled = true;
  claimBtn.textContent = `WAIT ${remaining}s...`;
  adPendingReward = onReward;
  adOverlay.classList.remove('hidden');

  adTimerId = window.setInterval(() => {
    remaining -= 1;
    const pct = Math.min(100, ((totalSec - Math.max(0, remaining)) / totalSec) * 100);
    $('ad-progress-fill').style.width = `${pct}%`;
    if (remaining <= 0) {
      if (adTimerId !== null) {
        window.clearInterval(adTimerId);
        adTimerId = null;
      }
      $('ad-countdown').textContent = 'READY!';
      claimBtn.disabled = false;
      claimBtn.textContent = 'CLAIM REWARD ✓';
    } else {
      $('ad-countdown').textContent = `${remaining}s`;
      claimBtn.textContent = `WAIT ${remaining}s...`;
    }
  }, 1000);
}

function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
const mpMinimapCanvas = $('mp-minimap') as HTMLCanvasElement;
const onlineChatWidget = $('online-chat-widget');
const onlineChatList = $('online-chat-list');
const onlineChatInput = $('online-chat-input') as HTMLInputElement;
let lastChatRenderKey = '';
const calloutLayer = $('callout-layer');
const speedLines = $('speed-lines');
const focusVignette = $('focus-vignette');
const rainOverlay = $('rain-overlay');

const THEME_EMOJI: Record<EnvironmentTheme, string> = {
  day: '☀',
  sunset: '🌇',
  night: '🌧',
};

const UPGRADE_LABELS: { key: keyof CarUpgradeLevels; name: string }[] = [
  { key: 'engine', name: 'ENGINE / ACCEL' },
  { key: 'handling', name: 'HANDLING / GRIP' },
  { key: 'brakes', name: 'BRAKES' },
  { key: 'nitro', name: 'NITRO SYSTEM' },
];

function spawnCallout(c: FloatingCallout): void {
  const el = document.createElement('div');
  el.className = `callout ${c.kind}`;
  el.innerHTML = `${c.text}${c.subtext ? `<span class="sub">${c.subtext}</span>` : ''}`;
  calloutLayer.appendChild(el);
  window.setTimeout(() => el.remove(), 1100);
}

function updateSegmentActive(containerId: string, attr: string, activeValue: string): void {
  const btns = document.querySelectorAll<HTMLButtonElement>(`#${containerId} button`);
  btns.forEach((b) => b.classList.toggle('active', b.dataset[attr] === activeValue));
}

function renderGarage(): void {
  const save = engine.save;
  $('garage-cash').textContent = save.cash.toLocaleString();
  $('garage-lives').textContent = save.lives.toLocaleString();
  $('garage-lives-count').textContent = save.lives.toLocaleString();
  const lifePct = Math.min(100, (save.lifeProgressM / HEART_DISTANCE_STEP_M) * 100);
  $('garage-life-progress-fill').style.width = `${lifePct.toFixed(1)}%`;
  $('garage-life-progress-text').textContent = `${(save.lifeProgressM / 1000).toFixed(2)} / ${(HEART_DISTANCE_STEP_M / 1000).toFixed(2)} km`;
  const buyHeartBtn = $('btn-buy-heart') as HTMLButtonElement;
  buyHeartBtn.disabled = save.cash < HEART_PRICE;
  buyHeartBtn.textContent = `BUY +1 ♥ ($${HEART_PRICE.toLocaleString()})`;

  // Cars list
  const carList = $('car-list');
  const previewId = engine.getGaragePreviewCarId();
  carList.innerHTML = '';
  for (const car of CARS) {
    const owned = save.ownedCars.includes(car.id);
    const selected = save.selectedCarId === car.id;
    const isPreviewing = previewId === car.id && !owned;
    const row = document.createElement('div');
    row.className = owned ? 'car-item-row owned-row' : 'car-item-row';

    const item = document.createElement('button');
    item.className = `car-item${selected && previewId === car.id ? ' selected' : ''}${isPreviewing ? ' previewing' : ''}`;
    item.innerHTML = owned
      ? `
        <div class="car-item-meta">
          <strong>${car.name}</strong>
          <small>${car.tagline} • ${car.baseSpeedKmh} km/h</small>
        </div>
        <span class="car-price owned">${selected ? 'EQUIPPED' : 'OWNED'}</span>
      `
      : `
        <div class="car-item-meta">
          <strong>${car.name}</strong>
          <small>${car.tagline} • ${car.baseSpeedKmh} km/h</small>
        </div>
        ${isPreviewing ? '<span class="car-price preview-tag">PREVIEW</span>' : ''}
      `;
    item.addEventListener('click', () => {
      if (owned) {
        engine.selectOrBuyCar(car.id);
        renderGarage();
      } else {
        engine.previewCar(car.id);
        renderGarage();
      }
    });
    row.appendChild(item);

    if (!owned) {
      const actions = document.createElement('div');
      actions.className = 'car-item-actions';

      const buyBtn = document.createElement('button');
      buyBtn.className = `car-buy-btn${save.cash < car.price ? ' unaffordable' : ''}`;
      buyBtn.title = `Buy ${car.name} for $${car.price.toLocaleString()}`;
      buyBtn.innerHTML = `<b>BUY</b><small>$${car.price.toLocaleString()}</small>`;
      buyBtn.addEventListener('click', () => openCarBuyModal(car.id));
      actions.appendChild(buyBtn);

      const adBtn = document.createElement('button');
      adBtn.className = 'ad-mini-btn';
      adBtn.title = `Watch ad to unlock ${car.name}`;
      adBtn.textContent = '▶ AD';
      adBtn.addEventListener('click', () => {
        showRewardedAd('UNLOCK CAR', `Watch ad to unlock ${car.name}`, () => {
          engine.unlockCarByAd(car.id);
          renderGarage();
        });
      });
      actions.appendChild(adBtn);

      row.appendChild(actions);
    }

    carList.appendChild(row);
  }

  // Update Garage loading pill while an uncached GLB car downloads & merges
  const loadingName = engine.getGarageLoadingName();
  const loadingPill = $('garage-loading-pill');
  loadingPill.classList.toggle('hidden', !loadingName);
  if (loadingName) {
    $('garage-loading-text').textContent = `LOADING ${loadingName}...`;
  }

  // Update Garage race CTA if previewing an unowned car
  const previewCar = CARS.find((c) => c.id === previewId);
  const garageRaceBtn = $('btn-garage-race');
  if (previewCar && !save.ownedCars.includes(previewCar.id)) {
    garageRaceBtn.textContent = `BUY ${previewCar.name} ($${previewCar.price.toLocaleString()})`;
  } else {
    garageRaceBtn.textContent = 'RACE WITH THIS CAR';
  }

  // Paint swatches
  const paintList = $('paint-list');
  paintList.innerHTML = '';
  const activeHex = save.selectedPaint[previewId] ?? CARS.find((c) => c.id === previewId)?.defaultColor;
  for (const p of PAINTS) {
    const unlocked = save.unlockedPaints.includes(p.id);
    const btn = document.createElement('button');
    btn.className = `paint-swatch${activeHex === p.hex ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
    btn.style.background = p.hex;
    btn.title = unlocked ? p.name : `${p.name} ($${p.price})`;
    btn.addEventListener('click', () => {
      engine.selectOrBuyPaint(p.id);
      renderGarage();
    });
    paintList.appendChild(btn);
  }

  // Custom Color Picker Plate ($500 unlock)
  const customUnlocked = save.unlockedPaints.includes('custom');
  const isCustomSelected = Boolean(activeHex && !PAINTS.some((p) => p.hex.toLowerCase() === activeHex.toLowerCase()));
  const customWrap = document.createElement('label');
  customWrap.className = `paint-swatch paint-custom${isCustomSelected ? ' selected' : ''}${customUnlocked ? '' : ' locked'}`;
  customWrap.title = customUnlocked ? 'Custom Color Picker' : `Custom Color Picker ($${CUSTOM_PAINT_PRICE})`;

  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.className = 'paint-custom-input';
  colorInput.value = activeHex && /^#[0-9a-fA-F]{6}$/.test(activeHex) ? activeHex : '#38bdf8';

  if (customUnlocked) {
    colorInput.addEventListener('input', () => {
      engine.applyCustomPaint(colorInput.value);
    });
    colorInput.addEventListener('change', () => {
      engine.applyCustomPaint(colorInput.value);
      renderGarage();
    });
  } else {
    colorInput.addEventListener('click', (e) => {
      e.preventDefault();
      if (engine.unlockCustomPaint()) {
        renderGarage();
      }
    });
  }
  customWrap.appendChild(colorInput);
  paintList.appendChild(customWrap);

  // Upgrades
  const upgList = $('upgrade-list');
  upgList.innerHTML = '';
  const levels = save.upgrades[save.selectedCarId] ?? { engine: 0, handling: 0, brakes: 0, nitro: 0 };
  const mult = getCarTierMultiplier(save.selectedCarId);

  for (const u of UPGRADE_LABELS) {
    const lvl = levels[u.key];
    const cost = getUpgradeCost(lvl, mult);
    const row = document.createElement('div');
    row.className = 'upgrade-row';

    const pips = Array.from({ length: 5 }, (_, i) => `<div class="pip${i < lvl ? ' filled' : ''}"></div>`).join('');
    row.innerHTML = `
      <div class="upgrade-meta">
        <span><b>${u.name}</b><small>LV ${lvl}/5</small></span>
        <div class="pip-track">${pips}</div>
      </div>
      <div class="upg-actions">
        <button class="upg-btn" ${lvl >= 5 || save.cash < cost ? 'disabled' : ''}>${lvl >= 5 ? 'MAX' : `$${cost.toLocaleString()}`}</button>
        ${lvl < 5 ? `<button class="ad-mini-btn upg-ad-btn" title="Watch ad to upgrade ${u.name}">▶ AD</button>` : ''}
      </div>
    `;
    const btn = row.querySelector<HTMLButtonElement>('.upg-btn')!;
    btn.addEventListener('click', () => {
      if (engine.buyUpgrade(u.key)) {
        renderGarage();
      }
    });
    const adBtn = row.querySelector<HTMLButtonElement>('.upg-ad-btn');
    if (adBtn) {
      adBtn.addEventListener('click', () => {
        showRewardedAd('UPGRADE EQUIPMENT', `Watch ad to upgrade ${u.name} (LV ${lvl + 1}/5)`, () => {
          engine.upgradeStatByAd(u.key);
          renderGarage();
        });
      });
    }
    upgList.appendChild(row);
  }
}

function updateHud(h: HudSnapshot): void {
  // Phase visibility
  menuOverlay.classList.toggle('hidden', h.phase !== 'menu');
  garageOverlay.classList.toggle('hidden', h.phase !== 'garage');
  mpOverlay.classList.toggle('hidden', h.phase !== 'multiplayer');
  onlineOverlay.classList.toggle('hidden', h.phase !== 'online');
  hudOverlay.classList.toggle('hidden', h.phase !== 'playing' && h.phase !== 'countdown' && h.phase !== 'paused');
  hudOverlay.classList.toggle('in-cockpit', h.camera === 'cockpit');
  pauseOverlay.classList.toggle('hidden', h.phase !== 'paused');
  gameoverOverlay.classList.toggle('hidden', h.phase !== 'gameover');
  if (h.phase !== 'playing' && h.phase !== 'countdown' && activeTouchPointers.size > 0) {
    activeTouchPointers.clear();
  }
  $('btn-pause-restart').classList.toggle('hidden', h.mp.active || h.online.active);
  const isMpHost = h.mp.active && h.mp.role === 'host';
  $('btn-hud-host-close').classList.toggle('hidden', !isMpHost);
  $('btn-pause-host-close').classList.toggle('hidden', !isMpHost);
  $('btn-pause-menu').classList.toggle('hidden', isMpHost);
  $('btn-pause-menu').textContent = h.mp.active || h.online.active ? 'LEAVE MATCH' : 'MAIN MENU';

  // Keep home page player name synced when not actively focused
  const menuNameInput = $('menu-player-name') as HTMLInputElement;
  if (document.activeElement !== menuNameInput && menuNameInput.value !== h.playerName) {
    menuNameInput.value = h.playerName;
  }
  $('online-name-display').textContent = h.playerName;

  // Menu info
  $('menu-cash').textContent = h.totalCash.toLocaleString();
  $('menu-lives').textContent = h.lives.toLocaleString();
  $('menu-best').textContent = h.bestScore.toLocaleString();
  $('menu-car-name').textContent = h.selectedCarName;
  if (h.phase === 'garage') {
    const loadingName = engine.getGarageLoadingName();
    $('garage-loading-pill').classList.toggle('hidden', !loadingName);
    if (loadingName) {
      $('garage-loading-text').textContent = `LOADING ${loadingName}...`;
    }
  }
  updateSegmentActive('menu-theme-group', 'theme', h.theme);
  updateSegmentActive('menu-mode-group', 'mode', h.gameMode);
  updateSegmentActive('menu-traffic-group', 'traffic', h.trafficMode);

  // Atmospheric screen effects
  const showSpeed = (h.phase === 'playing' && (h.speedRatio > 0.72 || h.isNitroActive)) ? Math.min(0.85, (h.speedRatio - 0.65) * 1.4 + (h.isNitroActive ? 0.45 : 0)) : 0;
  speedLines.style.opacity = String(Math.max(0, showSpeed));
  focusVignette.style.opacity = h.isFocusActive && h.phase === 'playing' ? '1' : '0';
  rainOverlay.style.opacity = h.theme === 'night' && h.camera === 'cockpit' && (h.phase === 'playing' || h.phase === 'countdown') ? '0.9' : '0';

  // In-game HUD numbers
  $('hud-score').textContent = h.score.toLocaleString();
  $('hud-dist').textContent = h.distanceM >= 1000 ? `${(h.distanceM / 1000).toFixed(2)}km` : `${h.distanceM}m`;
  const showLifeHud = !h.mp.active && !h.online.active && h.gameMode === 'endless';
  $('hud-life-card').classList.toggle('hidden', !showLifeHud);
  if (showLifeHud) {
    $('hud-lives').textContent = h.lives.toLocaleString();
    $('hud-life-fill').style.width = `${Math.min(100, (h.lifeProgressM / HEART_DISTANCE_STEP_M) * 100).toFixed(1)}%`;
  }
  $('hud-cash-earned').textContent = h.cashEarned.toLocaleString();
  $('hud-speed').textContent = String(Math.round(h.speedKmh)).padStart(3, '0');
  $('hud-gear').textContent = String(h.gear);
  $('hud-rpm-fill').style.width = `${Math.round(h.rpmRatio * 100)}%`;
  $('hud-nos-fill').style.width = `${Math.round(h.nitro * 100)}%`;
  $('hud-focus-fill').style.width = `${Math.round(h.focus * 100)}%`;
  $('hud-cam-label').textContent = h.camera.toUpperCase();
  $('btn-hud-theme').classList.toggle('hidden', h.mp.active);
  $('btn-hud-theme').textContent = THEME_EMOJI[h.theme];
  $('btn-hud-mute').textContent = h.muted ? '🔇' : '🔊';
  const hudMicBtn = $('btn-hud-mic');
  hudMicBtn.classList.toggle('hidden', !h.mp.active);
  if (h.mp.active) {
    const mySpeaking = h.mp.speakingIds.includes(h.mp.players.find((p) => p.isSelf)?.id ?? '');
    hudMicBtn.textContent = h.mp.voiceMicOn ? (mySpeaking ? '🎙️' : '🎤') : '🔇';
    hudMicBtn.classList.toggle('active', h.mp.voiceMicOn);
    hudMicBtn.classList.toggle('speaking', mySpeaking);
    hudMicBtn.title = h.mp.voiceError || (h.mp.voiceMicOn ? 'Mic ON — click or press V to mute' : 'Mic OFF — click or press V to talk');
  }

  // Time Attack / Multiplayer / Online 10P HUD card
  const timerCard = $('hud-timer-card');
  if (h.online.active) {
    timerCard.style.display = '';
    const rem = Math.max(0, h.online.targetDistanceM - h.distanceM);
    $('hud-timer').textContent = rem >= 1000 ? `${(rem / 1000).toFixed(2)}km` : `${rem}m`;
    $('hud-timer').style.color = rem < 400 ? '#22c55e' : '#38bdf8';
  } else if (h.mp.active && h.mp.config.mode === 'timer') {
    timerCard.style.display = '';
    const secs = Math.ceil(h.timeRemaining);
    $('hud-timer').textContent = secs >= 60 ? formatMmSs(secs) : `${secs}s`;
    $('hud-timer').style.color = secs <= 10 ? '#ef4444' : '#fde047';
  } else if (h.mp.active && h.mp.config.mode === 'distance') {
    timerCard.style.display = '';
    const rem = Math.max(0, h.mp.targetDistanceM - h.distanceM);
    $('hud-timer').textContent = rem >= 1000 ? `${(rem / 1000).toFixed(2)}km` : `${rem}m`;
    $('hud-timer').style.color = rem < 250 ? '#22c55e' : '#38bdf8';
  } else if (h.mp.active && h.mp.config.mode === 'infinity') {
    timerCard.style.display = '';
    $('hud-timer').textContent = '∞';
    $('hud-timer').style.color = '#c084fc';
  } else if (h.gameMode === 'timeattack') {
    timerCard.style.display = '';
    const secs = Math.ceil(h.timeRemaining);
    $('hud-timer').textContent = secs >= 60 ? formatMmSs(secs) : `${secs}s`;
    $('hud-timer').style.color = secs <= 10 ? '#ef4444' : '#fde047';
  } else {
    timerCard.style.display = 'none';
  }

  // Play with Friends lobby sync
  if (h.phase === 'multiplayer') {
    const mp = h.mp;
    const isHost = mp.role === 'host';
    $('mp-host-code').textContent = isHost && mp.roomCode ? mp.roomCode : '------';
    ($('btn-mp-copy') as HTMLButtonElement).disabled = !isHost || !mp.roomCode;
    $('mp-status-text').textContent = mp.statusMessage;
    const dot = $('mp-status-dot');
    dot.className = `mp-status-dot ${mp.status === 'connected' ? 'connected' : mp.status === 'waiting' || mp.status === 'creating' || mp.status === 'joining' ? 'waiting' : mp.status === 'error' ? 'error' : ''}`;
    $('mp-transport-badge').textContent = mp.transport === 'webrtc' ? 'ONLINE CLOUD' : mp.transport === 'local' ? 'LOCAL TABS' : mp.status === 'waiting' ? 'WAITING' : 'READY';

    // 5-minute join code validity countdown badge (only shown inside Host's Create Room box)
    const timerEl = $('mp-code-timer');
    if (isHost && mp.roomCode && mp.codeExpiresAt > 0) {
      timerEl.classList.remove('hidden', 'warning', 'expired');
      if (mp.codeExpired || mp.codeRemainingSec <= 0) {
        timerEl.textContent = 'EXPIRED';
        timerEl.classList.add('expired');
      } else {
        timerEl.textContent = `VALID ${formatMmSs(mp.codeRemainingSec)}`;
        if (mp.codeRemainingSec <= 60) timerEl.classList.add('warning');
      }
    } else {
      timerEl.classList.add('hidden');
    }

    const hostBtn = $('btn-mp-host');
    hostBtn.textContent = isHost ? 'NEW CODE' : 'CREATE ROOM';

    const closeBtn = $('btn-mp-close-game');
    closeBtn.classList.toggle('hidden', !isHost);

    const lobbyMicBtn = $('btn-mp-mic');
    lobbyMicBtn.textContent = mp.voiceError
      ? `⚠ ${mp.voiceError}`
      : mp.voiceMicOn
        ? '🎙️ MIC ON'
        : '🎤 MIC OFF';
    lobbyMicBtn.classList.toggle('active', mp.voiceMicOn);

    // Roster of Host + Friends
    const totalCount = mp.players.length;
    $('mp-player-count').textContent = `${totalCount} / ${MP_MAX_PLAYERS}`;
    const rosterEl = $('mp-roster-list');
    rosterEl.innerHTML = '';
    for (const p of mp.players) {
      const slot = document.createElement('div');
      slot.className = `roster-slot${p.role === 'host' ? ' host' : p.isSelf ? ' self' : ' real'}`;

      const left = document.createElement('span');
      left.className = 'roster-left';
      const pDot = document.createElement('span');
      pDot.className = 'roster-dot';
      pDot.style.background = p.role === 'host' ? '#facc15' : p.isSelf ? '#38bdf8' : p.paintHex;
      const pName = document.createElement('span');
      const carName = CARS.find((c) => c.id === p.carId)?.name ?? p.carId.toUpperCase();
      const isSpeaking = mp.speakingIds.includes(p.id);
      pName.textContent = `${isSpeaking ? '🔊 ' : ''}${p.name}${p.isSelf ? ' (YOU)' : ''} • ${carName}`;
      left.append(pDot, pName);

      const tag = document.createElement('span');
      tag.className = `roster-tag${p.role === 'host' ? ' host' : ''}`;
      tag.textContent = p.role === 'host' ? 'HOST' : 'FRIEND';
      slot.append(left, tag);
      rosterEl.appendChild(slot);
    }
    if (totalCount < 2) {
      const waitSlot = document.createElement('div');
      waitSlot.className = 'roster-slot empty';
      waitSlot.innerHTML = '<span>Waiting for friends...</span><span>6-digit code</span>';
      rosterEl.appendChild(waitSlot);
    }

    updateSegmentActive('mp-mode-group', 'mpmode', mp.config.mode);
    updateSegmentActive('mp-dist-group', 'dist', String(mp.config.targetDistanceM));
    updateSegmentActive('mp-time-group', 'time', String(mp.config.durationSec));
    updateSegmentActive('mp-theme-group', 'mptheme', mp.config.theme);
    updateSegmentActive('mp-traffic-group', 'mptraffic', mp.config.trafficMode);
    $('mp-distance-row').classList.toggle('hidden', mp.config.mode !== 'distance');
    $('mp-timer-row').classList.toggle('hidden', mp.config.mode !== 'timer');

    const settingsEl = document.querySelector('.mp-settings') as HTMLElement;
    const isGuest = mp.role === 'guest';
    settingsEl.classList.toggle('readonly', isGuest);

    const startBtn = $('btn-mp-start') as HTMLButtonElement;
    if (mp.role === 'host') {
      startBtn.disabled = !mp.opponentConnected;
      startBtn.textContent = mp.opponentConnected
        ? `START RACE (${totalCount} PLAYERS)!`
        : 'WAITING FOR FRIENDS...';
      $('mp-guest-hint').textContent = 'Share your 6-digit numeric code (valid 5 min) so friends can join from their own PCs. You can CLOSE GAME anytime.';
    } else if (isGuest) {
      startBtn.disabled = true;
      startBtn.textContent = mp.opponentConnected ? 'CONNECTED • WAITING FOR HOST...' : 'JOINING ROOM...';
      $('mp-guest-hint').textContent = 'Host controls mode, distance/timer, starts the race, and can close the game.';
    } else {
      startBtn.disabled = true;
      startBtn.textContent = 'CREATE OR JOIN A ROOM';
      $('mp-guest-hint').textContent = 'Play with friends on separate PCs using a unique 6-digit numeric code (valid 5 minutes).';
    }
  }

  // 10-player Online lobby sync (strictly 10 real players — zero bots!)
  if (h.phase === 'online') {
    const o = h.online;
    $('online-status-text').textContent = o.statusMessage;
    $('online-lobby-timer').textContent = o.status === 'countdown' ? `${o.lobbyCountdownSec}s` : `${o.totalRacers}/10`;
    $('online-status-dot').className = `mp-status-dot ${o.totalRacers >= 10 ? 'connected' : 'waiting'}`;
    const roomTag = o.roomId ? `ROOM #${o.roomId.toUpperCase()} • ` : '';
    $('online-transport-badge').textContent = `${roomTag}${o.transport === 'webrtc' ? 'CLOUD' : o.transport === 'local' ? 'LOCAL' : 'LIVE'}`;

    const rosterEl = $('online-roster');
    rosterEl.innerHTML = '';
    for (let i = 0; i < 10; i++) {
      const r = o.racers[i];
      const slot = document.createElement('div');
      if (r) {
        slot.className = `roster-slot${r.isSelf ? ' self' : ' real'}`;
        slot.innerHTML = `
          <span class="roster-left">
            <span class="roster-dot" style="background:${r.isSelf ? '#38bdf8' : r.paintHex}"></span>
            <span>${r.name}</span>
          </span>
          <span class="roster-tag">${r.isSelf ? 'YOU' : 'LIVE'}</span>
        `;
      } else {
        slot.className = 'roster-slot empty';
        slot.innerHTML = `<span>Slot #${i + 1}</span><span>Waiting...</span>`;
      }
      rosterEl.appendChild(slot);
    }

    const waitBanner = $('online-wait-banner');
    const onlineStartBtn = $('btn-online-start') as HTMLButtonElement;
    if (o.status === 'countdown') {
      waitBanner.innerHTML = `<strong>10/10 PLAYERS READY! STARTING IN ${o.lobbyCountdownSec}s...</strong><small>Get ready for the 20 KM race!</small>`;
      onlineStartBtn.disabled = false;
      onlineStartBtn.textContent = 'START RACE NOW!';
    } else if (o.totalRacers >= 2) {
      waitBanner.innerHTML = `<strong>${o.totalRacers}/10 PLAYERS READY!</strong><small>At least 1 friend joined — start now or wait for more players.</small>`;
      onlineStartBtn.disabled = false;
      onlineStartBtn.textContent = `START RACE (${o.totalRacers} PLAYERS)!`;
    } else {
      waitBanner.innerHTML = `<strong>WAITING FOR AT LEAST 1 FRIEND (${o.totalRacers}/10)</strong><small>Start anytime once 2+ players join, or auto-start at 10/10.</small>`;
      onlineStartBtn.disabled = true;
      onlineStartBtn.textContent = 'WAITING FOR AT LEAST 1 FRIEND...';
    }
  }

  // Online 10P Accident Resume / Leave overlay (race keeps running live underneath!)
  const crashModal = $('online-crash-modal');
  const showCrashModal = h.online.active && h.phase === 'playing' && h.online.crashPending;
  crashModal.classList.toggle('hidden', !showCrashModal);
  if (showCrashModal) {
    $('online-crash-loss').textContent = `+${h.online.crashCurrentLossSec.toFixed(1)}s`;
    const totalEl = $('online-crash-total');
    totalEl.textContent = h.online.totalLossTimeSec > 0
      ? `Total lost: ${(h.online.totalLossTimeSec + h.online.crashCurrentLossSec).toFixed(1)}s`
      : '';
  }

  // Live Glass Chat widget during Online 10P race
  const showChat = h.online.active && (h.phase === 'playing' || h.phase === 'countdown' || h.phase === 'paused' || h.phase === 'gameover');
  onlineChatWidget.classList.toggle('hidden', !showChat);
  if (showChat) {
    const msgs = h.online.chatMessages;
    const renderKey = msgs.map((m) => m.id).join('|');
    if (renderKey !== lastChatRenderKey) {
      lastChatRenderKey = renderKey;
      onlineChatList.innerHTML = '';
      for (const m of msgs.slice(-18)) {
        const div = document.createElement('div');
        div.className = `chat-msg${m.system ? ' system' : ''}`;
        if (m.system) {
          div.textContent = m.text;
        } else {
          const sender = document.createElement('span');
          sender.className = 'chat-sender';
          sender.style.color = m.color;
          sender.textContent = `${m.senderName}:`;
          div.appendChild(sender);
          div.appendChild(document.createTextNode(m.text));
        }
        onlineChatList.appendChild(div);
      }
      onlineChatList.scrollTop = onlineChatList.scrollHeight;
    }
  }

  // Corner Minimap during live multiplayer or 10-player online match
  const showOnlineMap = h.online.active && (h.phase === 'playing' || h.phase === 'countdown' || h.phase === 'paused');
  const showMpMap = h.mp.active && (h.phase === 'playing' || h.phase === 'countdown' || h.phase === 'paused');
  mpMinimapWrap.classList.toggle('hidden', !showOnlineMap && !showMpMap);
  if (showOnlineMap) {
    drawOnlineMinimap(mpMinimapCanvas, {
      myX: engine.getPlayerX(),
      myDistanceM: h.distanceM,
      trafficMode: h.trafficMode,
      online: h.online,
    });
    const remKm = Math.max(0, (h.online.targetDistanceM - h.distanceM) / 1000).toFixed(2);
    $('mp-mini-meta').textContent = `${remKm} KM LEFT`;
    mpPosBoard.classList.add('hidden');
  } else if (showMpMap) {
    drawMultiplayerMinimap(mpMinimapCanvas, {
      myX: engine.getPlayerX(),
      myDistanceM: h.distanceM,
      trafficMode: h.trafficMode,
      mp: h.mp,
    });
    const modeLabel = h.mp.config.mode === 'distance'
      ? `TARGET ${(h.mp.targetDistanceM / 1000).toFixed(1)} KM`
      : h.mp.config.mode === 'timer'
      ? `TIME ${Math.ceil(h.timeRemaining)}s`
      : 'INFINITY';
    $('mp-mini-meta').textContent = modeLabel;

    // Compact transparent live Position Board (sorted by distance covered)
    const sorted = [...h.mp.players].sort((a, b) => {
      const da = a.isSelf ? h.distanceM : a.distanceM;
      const db = b.isSelf ? h.distanceM : b.distanceM;
      return db - da;
    });
    mpPosBoard.innerHTML = '';
    sorted.forEach((p, idx) => {
      const distM = p.isSelf ? h.distanceM : p.distanceM;
      const row = document.createElement('div');
      row.className = `mp-pos-row${p.isSelf ? ' is-self' : ''}${p.crashed ? ' is-crashed' : ''}`;
      const rank = document.createElement('span');
      rank.className = 'mp-pos-rank';
      rank.textContent = `#${idx + 1}`;
      const dot = document.createElement('span');
      dot.className = 'mp-pos-dot';
      dot.style.background = p.crashed ? '#ef4444' : p.isSelf ? '#38bdf8' : p.role === 'host' ? '#facc15' : p.paintHex || '#f97316';
      const name = document.createElement('span');
      name.className = 'mp-pos-name';
      const speaking = h.mp.speakingIds.includes(p.id);
      name.textContent = `${speaking ? '🔊 ' : ''}${p.isSelf ? 'YOU' : (p.name || 'PLAYER').toUpperCase().slice(0, 8)}`;
      const km = document.createElement('span');
      km.className = 'mp-pos-km';
      km.textContent = `${(Math.max(0, distM) / 1000).toFixed(1)}km`;
      row.append(rank, dot, name, km);
      mpPosBoard.appendChild(row);
    });
    mpPosBoard.classList.remove('hidden');
  } else {
    mpPosBoard.classList.add('hidden');
  }

  // Combo card
  const comboCard = $('hud-combo-card');
  if (h.combo > 1) {
    comboCard.classList.remove('hidden');
    $('hud-combo').textContent = `x${h.combo}`;
    $('hud-combo-fill').style.width = `${Math.round(h.comboTimer * 100)}%`;
  } else {
    comboCard.classList.add('hidden');
  }

  // Banners
  $('wrong-way-banner').classList.toggle('hidden', !h.isWrongWay);
  $('drift-banner').classList.toggle('hidden', !h.isDrifting);
  $('drift-live').textContent = String(h.driftScoreLive);

  // Countdown
  const cd = $('countdown-banner');
  if (h.phase === 'countdown') {
    cd.classList.remove('hidden');
    cd.textContent = h.countdownValue > 0 ? String(h.countdownValue) : 'GO!';
  } else {
    cd.classList.add('hidden');
  }

  // Game Over details / Online Scoreboard
  if (h.phase === 'gameover') {
    const badge = $('go-badge');
    badge.classList.remove('win', 'lose', 'draw');
    const modalCard = gameoverOverlay.querySelector('.modal-card') as HTMLElement;
    const sbEl = $('online-scoreboard');
    const statsGrid = $('go-stats-grid');
    const onlineAgainBtn = $('btn-online-again') as HTMLButtonElement;
    const rematchBtn = $('btn-mp-rematch') as HTMLButtonElement;
    const retryBtn = $('btn-retry') as HTMLButtonElement;
    const reviveBtn = $('btn-revive') as HTMLButtonElement;
    const endlessReviveRow = $('go-endless-revive-row');
    const goLifeBar = $('go-life-bar');

    modalCard.classList.toggle('wide-sb', h.online.active);
    sbEl.classList.toggle('hidden', !h.online.active);
    statsGrid.classList.toggle('hidden', h.online.active);
    onlineAgainBtn.classList.toggle('hidden', !h.online.active);
    endlessReviveRow.classList.add('hidden');
    goLifeBar.classList.add('hidden');

    if (h.online.active) {
      const rank = h.online.myRank;
      if (rank === 1) {
        badge.classList.add('win');
        badge.textContent = 'CHAMPION • #1';
      } else if (rank <= 3) {
        badge.classList.add('draw');
        badge.textContent = `PODIUM • #${rank}`;
      } else {
        badge.classList.add('lose');
        badge.textContent = `FINISHED • #${rank}/${h.online.totalRacers}`;
      }
      $('go-title').textContent = 'SCOREBOARD';
      $('go-newbest').classList.remove('hidden');
      $('go-newbest').textContent = h.crashReason || '20 KM RACE';

      const rowsEl = $('online-sb-rows');
      rowsEl.innerHTML = '';
      h.online.racers.forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = `sb-row${r.isSelf ? ' self' : ''}${r.crashed ? ' crashed' : ''}`;
        const metaText = r.finished
          ? `${r.finishTimeSec.toFixed(1)}s`
          : r.crashed
          ? `OUT • ${(r.distanceM / 1000).toFixed(2)}km`
          : `${(r.distanceM / 1000).toFixed(2)}km`;

        const rankSpan = document.createElement('span');
        rankSpan.className = 'sb-rank';
        rankSpan.textContent = `#${idx + 1}`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'sb-name';
        const dot = document.createElement('span');
        dot.className = 'roster-dot';
        dot.style.background = r.isSelf ? '#38bdf8' : r.paintHex;
        nameSpan.appendChild(dot);
        nameSpan.appendChild(document.createTextNode(r.isSelf ? `${r.name} (YOU)` : r.name));

        const metaSpan = document.createElement('span');
        metaSpan.className = 'sb-meta';
        metaSpan.textContent = metaText;

        const lossSpan = document.createElement('span');
        lossSpan.className = 'sb-loss';
        lossSpan.textContent = r.lossTimeSec > 0.05 ? `-${r.lossTimeSec.toFixed(1)}s` : '—';

        const scoreSpan = document.createElement('span');
        scoreSpan.className = 'sb-score';
        scoreSpan.textContent = r.score.toLocaleString();

        row.append(rankSpan, nameSpan, metaSpan, lossSpan, scoreSpan);
        rowsEl.appendChild(row);
      });

      reviveBtn.classList.add('hidden');
      rematchBtn.classList.add('hidden');
      retryBtn.classList.add('hidden');
    } else if (h.mp.active) {
      const showMpBoard = h.mp.players.length > 2;
      modalCard.classList.toggle('wide-sb', showMpBoard);
      sbEl.classList.toggle('hidden', !showMpBoard);
      statsGrid.classList.toggle('hidden', showMpBoard);

      if (showMpBoard) {
        const rowsEl = $('online-sb-rows');
        rowsEl.innerHTML = '';
        h.mp.players.forEach((p, idx) => {
          const row = document.createElement('div');
          row.className = `sb-row${p.isSelf ? ' self' : ''}${p.crashed ? ' crashed' : ''}`;
          const metaText = p.finished
            ? `${p.finishTimeSec.toFixed(1)}s`
            : p.crashed
              ? `OUT • ${(p.distanceM / 1000).toFixed(2)}km`
              : `${(p.distanceM / 1000).toFixed(2)}km`;

          const rankSpan = document.createElement('span');
          rankSpan.className = 'sb-rank';
          rankSpan.textContent = `#${idx + 1}`;

          const nameSpan = document.createElement('span');
          nameSpan.className = 'sb-name';
          const dot = document.createElement('span');
          dot.className = 'roster-dot';
          dot.style.background = p.role === 'host' ? '#facc15' : p.isSelf ? '#38bdf8' : p.paintHex;
          nameSpan.appendChild(dot);
          nameSpan.appendChild(document.createTextNode(`${p.name}${p.role === 'host' ? ' ★' : ''}${p.isSelf ? ' (YOU)' : ''}`));

          const metaSpan = document.createElement('span');
          metaSpan.className = 'sb-meta';
          metaSpan.textContent = metaText;

          const lossSpan = document.createElement('span');
          lossSpan.className = 'sb-loss';
          lossSpan.textContent = p.role === 'host' ? 'HOST' : '—';

          const scoreSpan = document.createElement('span');
          scoreSpan.className = 'sb-score';
          scoreSpan.textContent = p.score.toLocaleString();

          row.append(rankSpan, nameSpan, metaSpan, lossSpan, scoreSpan);
          rowsEl.appendChild(row);
        });
      }

      if (h.mp.result === 'win') {
        badge.classList.add('win');
        badge.textContent = 'VICTORY';
        $('go-title').textContent = 'YOU WIN!';
      } else if (h.mp.result === 'lose') {
        badge.classList.add('lose');
        badge.textContent = 'DEFEAT';
        $('go-title').textContent = showMpBoard ? `RANK #${h.mp.myRank}` : 'YOU LOSE';
      } else {
        badge.classList.add('draw');
        badge.textContent = 'DRAW';
        $('go-title').textContent = 'TIE RACE';
      }
      $('go-newbest').classList.remove('hidden');
      $('go-newbest').textContent = h.mp.resultReason || `BEST DIST: ${Math.round(h.mp.opponentDistanceM)}m`;
      $('go-score').textContent = h.score.toLocaleString();
      $('go-best').textContent = h.bestScore.toLocaleString();
      $('go-dist').textContent = h.distanceM >= 1000 ? `${(h.distanceM / 1000).toFixed(2)}km` : `${h.distanceM}m`;
      $('go-near').textContent = String(h.nearMisses);
      $('go-combo').textContent = `x${h.bestComboRun}`;
      $('go-cash').textContent = `+$${h.cashEarned.toLocaleString()}`;
      reviveBtn.classList.add('hidden');
      rematchBtn.classList.toggle('hidden', !h.mp.opponentConnected);
      retryBtn.classList.add('hidden');
      rematchBtn.textContent = h.mp.rematchRequested
        ? 'WAITING FOR FRIENDS...'
        : h.mp.opponentRematchRequested
        ? '↻ ACCEPT REMATCH!'
        : '↻ REMATCH';
    } else {
      badge.textContent = h.crashReason || 'RUN COMPLETE';
      $('go-title').textContent = 'RUN OVER';
      $('go-newbest').textContent = '★ NEW PERSONAL BEST! ★';
      $('go-newbest').classList.toggle('hidden', !h.isNewBest);
      $('go-score').textContent = h.score.toLocaleString();
      $('go-best').textContent = h.bestScore.toLocaleString();
      $('go-dist').textContent = h.distanceM >= 1000 ? `${(h.distanceM / 1000).toFixed(2)}km` : `${h.distanceM}m`;
      $('go-near').textContent = String(h.nearMisses);
      $('go-combo').textContent = `x${h.bestComboRun}`;
      $('go-cash').textContent = `+$${h.cashEarned.toLocaleString()}`;
      if (h.gameMode === 'endless') {
        reviveBtn.classList.add('hidden');
        endlessReviveRow.classList.remove('hidden');
        goLifeBar.classList.remove('hidden');
        $('go-lives-count').textContent = h.lives.toLocaleString();
        const progKm = (h.lifeProgressM / 1000).toFixed(2);
        const stepKm = (HEART_DISTANCE_STEP_M / 1000).toFixed(2);
        $('go-life-progress').textContent = h.heartsEarnedRun > 0
          ? `+${h.heartsEarnedRun} ♥ earned • ${progKm}/${stepKm} km`
          : `${progKm} / ${stepKm} km to next ♥`;

        const reviveLifeBtn = $('btn-revive-life') as HTMLButtonElement;
        const canAfford = h.lives >= h.nextReviveCost;
        const lifeWord = h.nextReviveCost === 1 ? 'LIFE' : 'LIVES';
        reviveLifeBtn.disabled = !canAfford;
        $('revive-life-title').textContent = `♥ ${h.nextChanceOrdinal} CHANCE`;
        $('revive-life-sub').textContent = canAfford
          ? `USE ${h.nextReviveCost} ${lifeWord}`
          : `NEED ${h.nextReviveCost} ♥ (HAVE ${h.lives})`;
        $('revive-ad-title').textContent = '▶ WATCH AD';
        $('revive-ad-sub').textContent = `FREE ${h.nextChanceOrdinal} CHANCE`;
      } else {
        reviveBtn.classList.toggle('hidden', h.reviveUsed);
      }
      rematchBtn.classList.add('hidden');
      retryBtn.classList.remove('hidden');
    }
  }
}

const engine = new GameEngine(canvasRoot, {
  onHud: updateHud,
  onCallout: spawnCallout,
  onSaveChanged: () => {
    // Sync garage if open
    if (!garageOverlay.classList.contains('hidden')) {
      renderGarage();
    }
  },
  onHostClosed: (message: string) => {
    $('host-closed-text').textContent = message;
    hostClosedModal.classList.remove('hidden');
  },
});

$('btn-host-closed-ok').addEventListener('click', () => {
  hostClosedModal.classList.add('hidden');
});

// Glass-effect Gameplay Manual modal
$('btn-manual').addEventListener('click', () => {
  manualOverlay.classList.remove('hidden');
});
$('btn-manual-close').addEventListener('click', () => {
  manualOverlay.classList.add('hidden');
});
$('btn-manual-ok').addEventListener('click', () => {
  manualOverlay.classList.add('hidden');
});
manualOverlay.addEventListener('click', (e) => {
  if (e.target === manualOverlay) {
    manualOverlay.classList.add('hidden');
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !carBuyModal.classList.contains('hidden')) {
    closeCarBuyModal();
  } else if (e.key === 'Escape' && !manualOverlay.classList.contains('hidden')) {
    manualOverlay.classList.add('hidden');
  }
});

// Car purchase confirmation modal buttons
$('btn-car-buy-cancel').addEventListener('click', () => closeCarBuyModal());
carBuyModal.addEventListener('click', (e) => {
  if (e.target === carBuyModal) {
    closeCarBuyModal();
  }
});
$('btn-car-buy-confirm').addEventListener('click', () => {
  if (!pendingBuyCarId) return;
  const bought = engine.selectOrBuyCar(pendingBuyCarId);
  closeCarBuyModal();
  if (bought) {
    renderGarage();
  }
});

// Rewarded Ad preview modal buttons
$('btn-ad-cancel').addEventListener('click', () => closeAdOverlay());
$('btn-ad-claim').addEventListener('click', () => {
  const fn = adPendingReward;
  closeAdOverlay();
  fn?.();
});

// Wire Menu selectors
document.querySelectorAll<HTMLButtonElement>('#menu-theme-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.setTheme(btn.dataset.theme as EnvironmentTheme));
});
document.querySelectorAll<HTMLButtonElement>('#menu-mode-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.setGameMode(btn.dataset.mode as GameMode));
});
document.querySelectorAll<HTMLButtonElement>('#menu-traffic-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.setTrafficMode(btn.dataset.traffic as TrafficMode));
});

$('btn-play').addEventListener('click', () => engine.startRace());
$('btn-multiplayer').addEventListener('click', () => engine.openMultiplayer());
$('btn-online-friend').addEventListener('click', () => engine.openOnlineFriend());
$('btn-online-start').addEventListener('click', () => engine.startOnlineMatchNow());
$('btn-online-back').addEventListener('click', () => engine.leaveOnlineFriend());
$('btn-online-again').addEventListener('click', () => engine.openOnlineFriend());
$('btn-online-crash-resume').addEventListener('click', () => engine.resumeFromOnlineCrash());
$('btn-online-crash-leave').addEventListener('click', () => engine.leaveOnlineFriend());

// Home Page Player Name input (persisted across sessions immediately)
const menuNameEl = $('menu-player-name') as HTMLInputElement;
menuNameEl.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    engine.setPlayerName(menuNameEl.value);
    menuNameEl.blur();
  }
});
menuNameEl.addEventListener('input', () => {
  if (menuNameEl.value.trim()) {
    engine.setPlayerName(menuNameEl.value);
  }
});
menuNameEl.addEventListener('change', () => engine.setPlayerName(menuNameEl.value));
menuNameEl.addEventListener('blur', () => engine.setPlayerName(menuNameEl.value));

// Ensure latest home page name is saved before entering any multiplayer mode
const flushPlayerName = () => engine.setPlayerName(menuNameEl.value);
$('btn-multiplayer').addEventListener('click', flushPlayerName, { capture: true });
$('btn-online-friend').addEventListener('click', flushPlayerName, { capture: true });

// Compact Glass In-Game Chat wiring
$('btn-chat-toggle').addEventListener('click', () => {
  onlineChatWidget.classList.toggle('collapsed');
});
onlineChatInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    onlineChatInput.blur();
  }
});
$('online-chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const txt = onlineChatInput.value.trim();
  if (txt) {
    engine.sendOnlineChat(txt);
    onlineChatInput.value = '';
  }
  onlineChatInput.blur();
});
window.addEventListener('keydown', (e) => {
  if (
    e.key === 'Enter' &&
    !onlineChatWidget.classList.contains('hidden') &&
    document.activeElement !== onlineChatInput &&
    !(e.target instanceof HTMLInputElement)
  ) {
    e.preventDefault();
    onlineChatWidget.classList.remove('collapsed');
    onlineChatInput.focus();
  }
});
$('btn-garage').addEventListener('click', () => {
  engine.openGarage();
  renderGarage();
});
$('btn-garage-back').addEventListener('click', () => engine.backToMenu());
$('btn-garage-race').addEventListener('click', () => {
  const previewId = engine.getGaragePreviewCarId();
  if (!engine.save.ownedCars.includes(previewId)) {
    openCarBuyModal(previewId);
    return;
  }
  engine.startRace();
});
$('btn-buy-heart').addEventListener('click', () => {
  if (engine.buyHeart()) {
    renderGarage();
  }
});

// Wire Play with Friends Lobby
$('btn-mp-back').addEventListener('click', () => engine.leaveMultiplayer());
$('btn-mp-close-game').addEventListener('click', () => engine.closeMpGameByHost());
$('btn-hud-host-close').addEventListener('click', () => engine.closeMpGameByHost());
$('btn-pause-host-close').addEventListener('click', () => engine.closeMpGameByHost());
$('btn-mp-host').addEventListener('click', () => {
  const code = engine.hostMpRoom();
  $('mp-host-code').textContent = code;
  if (mpJoinInput.value.replace(/\D/g, '').slice(0, 6) === code) {
    mpJoinInput.value = '';
  }
});
async function copyTextReliable(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. iframe permissions or browser restrictions)
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

$('btn-mp-copy').addEventListener('click', async () => {
  const code = $('mp-host-code').textContent?.trim() ?? '';
  if (!code || code === '------') return;
  const copyBtn = $('btn-mp-copy');
  const ok = await copyTextReliable(code);
  copyBtn.textContent = ok ? 'COPIED!' : 'SELECT & COPY';
  window.setTimeout(() => {
    copyBtn.textContent = 'COPY';
  }, 1500);
});
const mpJoinInput = $('mp-join-input') as HTMLInputElement;
const notifySelfCodeBlocked = (hostCode: string) => {
  const statusEl = $('mp-status-text');
  const dot = $('mp-status-dot');
  statusEl.textContent = `You cannot paste or type your own hosted code (${hostCode}) in Join Room.`;
  dot.className = 'mp-status-dot error';
};

mpJoinInput.addEventListener('paste', (e) => {
  const hostCode = engine.getHostedRoomCode();
  const pasted = (e.clipboardData?.getData('text') ?? '').replace(/\D/g, '').slice(0, 6);
  const current = mpJoinInput.value.replace(/\D/g, '');
  if (hostCode && (pasted === hostCode || (current + pasted).slice(0, 6) === hostCode)) {
    e.preventDefault();
    notifySelfCodeBlocked(hostCode);
  }
});

mpJoinInput.addEventListener('input', () => {
  const clean = mpJoinInput.value.replace(/\D/g, '').slice(0, 6);
  const hostCode = engine.getHostedRoomCode();
  if (hostCode && clean === hostCode) {
    mpJoinInput.value = '';
    notifySelfCodeBlocked(hostCode);
    return;
  }
  mpJoinInput.value = clean;
});

const tryJoinMpRoom = () => {
  const hostCode = engine.getHostedRoomCode();
  const clean = mpJoinInput.value.replace(/\D/g, '').slice(0, 6);
  if (hostCode && clean === hostCode) {
    mpJoinInput.value = '';
    notifySelfCodeBlocked(hostCode);
    return;
  }
  engine.joinMpRoom(clean);
};

$('btn-mp-join').addEventListener('click', tryJoinMpRoom);
mpJoinInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    tryJoinMpRoom();
  }
});
document.querySelectorAll<HTMLButtonElement>('#mp-mode-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.updateMpConfig({ mode: btn.dataset.mpmode as MpMatchMode }));
});
document.querySelectorAll<HTMLButtonElement>('#mp-dist-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.updateMpConfig({ targetDistanceM: Number(btn.dataset.dist) }));
});
document.querySelectorAll<HTMLButtonElement>('#mp-time-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.updateMpConfig({ durationSec: Number(btn.dataset.time) }));
});
document.querySelectorAll<HTMLButtonElement>('#mp-theme-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.updateMpConfig({ theme: btn.dataset.mptheme as EnvironmentTheme }));
});
document.querySelectorAll<HTMLButtonElement>('#mp-traffic-group button').forEach((btn) => {
  btn.addEventListener('click', () => engine.updateMpConfig({ trafficMode: btn.dataset.mptraffic as TrafficMode }));
});
$('btn-mp-start').addEventListener('click', () => engine.startMpMatch());
$('btn-mp-rematch').addEventListener('click', () => engine.requestMpRematch());

// Wire HUD buttons
$('btn-hud-cam').addEventListener('click', () => engine.cycleCamera());
$('btn-hud-theme').addEventListener('click', () => engine.cycleTheme());
$('btn-hud-mute').addEventListener('click', () => engine.toggleMute());
$('btn-hud-mic').addEventListener('click', () => { void engine.toggleVoiceMic(); });
$('btn-mp-mic').addEventListener('click', () => { void engine.toggleVoiceMic(); });
$('btn-hud-pause').addEventListener('click', () => engine.pause());

// Wire Pause modal
$('btn-resume').addEventListener('click', () => engine.resume());
$('btn-pause-restart').addEventListener('click', () => engine.startRace());
$('btn-pause-menu').addEventListener('click', () => engine.returnToMenu());

// Wire Game Over modal
$('btn-revive-life').addEventListener('click', () => engine.reviveWithLife());
$('btn-revive-ad').addEventListener('click', () => {
  const title = $('revive-ad-sub').textContent?.replace(/^FREE\s+/i, '') || 'SECOND CHANCE';
  showRewardedAd(`${title} REVIVE`, 'Watch short ad to continue your Endless run', () => {
    engine.reviveByAd();
  });
});
$('btn-revive').addEventListener('click', () => {
  showRewardedAd('SECOND CHANCE REVIVE', 'Watch short ad to continue your run', () => {
    engine.reviveByAd();
  });
});
$('btn-retry').addEventListener('click', () => engine.startRace());
$('btn-go-garage').addEventListener('click', () => {
  engine.leaveOnlineFriend();
  engine.leaveMultiplayer();
  engine.openGarage();
  renderGarage();
});
$('btn-go-menu').addEventListener('click', () => engine.returnToMenu());

// Wire mobile touch buttons with per-pointer tracking so inputs never get stuck on overlays/multi-touch
type TouchKey = 'left' | 'right' | 'gas' | 'brake' | 'nitro' | 'drift' | 'focus' | 'horn';
const touchBindings: { id: string; key: TouchKey }[] = [
  { id: 't-left', key: 'left' },
  { id: 't-right', key: 'right' },
  { id: 't-gas', key: 'gas' },
  { id: 't-brake', key: 'brake' },
  { id: 't-nitro', key: 'nitro' },
  { id: 't-drift', key: 'drift' },
  { id: 't-focus', key: 'focus' },
  { id: 't-horn', key: 'horn' },
];
const activeTouchPointers = new Map<number, TouchKey>();

function syncTouchKeyState(key: TouchKey): void {
  let stillHeld = false;
  for (const k of activeTouchPointers.values()) {
    if (k === key) {
      stillHeld = true;
      break;
    }
  }
  engine.setTouchControl(key, stillHeld);
}

function clearAllTouchPointers(): void {
  if (activeTouchPointers.size === 0) return;
  activeTouchPointers.clear();
  engine.clearInputs();
}

for (const tb of touchBindings) {
  const el = $(tb.id);
  const start = (e: PointerEvent) => {
    e.preventDefault();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore unsupported capture errors
    }
    activeTouchPointers.set(e.pointerId, tb.key);
    engine.setTouchControl(tb.key, true);
  };
  const end = (e: PointerEvent) => {
    e.preventDefault();
    const key = activeTouchPointers.get(e.pointerId);
    if (!key) return;
    activeTouchPointers.delete(e.pointerId);
    syncTouchKeyState(key);
  };
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
}
window.addEventListener('pointerup', (e) => {
  const key = activeTouchPointers.get(e.pointerId);
  if (!key) return;
  activeTouchPointers.delete(e.pointerId);
  syncTouchKeyState(key);
});
window.addEventListener('pointercancel', (e) => {
  const key = activeTouchPointers.get(e.pointerId);
  if (!key) return;
  activeTouchPointers.delete(e.pointerId);
  syncTouchKeyState(key);
});
window.addEventListener('blur', clearAllTouchPointers);

// Initial HUD sync
engine.emitHud();
