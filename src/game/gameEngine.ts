import * as THREE from 'three';
import { SoundEngine } from './audio';
import { BIRD_PALETTES } from './birdBuilder';
import { buildPlayerCar, type PlayerCarRig } from './carBuilder';
import {
  isPlayerCarReady,
  preloadPlayerCar,
  preloadTrafficSequentially,
  startGarageBackgroundPreload,
} from './glbCarLoader';
import { drawLocationPinTag, TAG_CANVAS_H, TAG_CANVAS_W } from './carTag';
import { HOST_CLOSED_DEFAULT_MSG, MultiplayerClient, type MpMessage } from './multiplayer';
import { OnlineRoom } from './onlineRoom';
import { RivalSmoother } from './rivalSmoother';
import { loadSave, persistSave } from './storage';
import { createTextureBundle, type TextureBundle } from './textures';
import { TrafficSystem } from './trafficSystem';
import { VoiceChat, type VoiceSignalPayload } from './voiceChat';
import {
  CARS,
  CUSTOM_PAINT_PRICE,
  getCarById,
  getCarTierMultiplier,
  getChanceOrdinal,
  getDerivedStats,
  getReviveLifeCost,
  getUpgradeCost,
  HEART_DISTANCE_STEP_M,
  HEART_PRICE,
  LANE_CENTERS,
  MP_BASE_SPEED_MPS,
  MP_MAX_PLAYERS,
  NITRO_BONUS_MPS,
  ONLINE_TARGET_DISTANCE_M,
  PAINTS,
  ROAD_WIDTH,
  type CameraMode,
  type CarUpgradeLevels,
  type EnvironmentTheme,
  type FloatingCallout,
  type GameMode,
  type GamePhase,
  type HudSnapshot,
  type MpConnStatus,
  type MpHudState,
  type MpMatchConfig,
  type MpPlayerState,
  type OnlineHudState,
  type SaveData,
  type TrafficMode,
} from './types';
import { WorldSystem } from './worldSystem';

interface RivalCarSlot {
  rig: PlayerCarRig;
  carId: string;
  tagSprite: THREE.Sprite;
  tagCanvas: HTMLCanvasElement;
  tagTex: THREE.CanvasTexture;
  lastKey: string;
}

interface Particle {
  sprite: THREE.Sprite;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale0: number;
  scale1: number;
}

export interface EngineCallbacks {
  onHud: (snapshot: HudSnapshot) => void;
  onCallout: (callout: FloatingCallout) => void;
  onSaveChanged: (save: SaveData) => void;
  onHostClosed?: (message: string) => void;
}

export class GameEngine {
  public save: SaveData;
  public readonly audio = new SoundEngine();

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly mirrorCamera: THREE.PerspectiveCamera;
  private readonly mirrorTarget: THREE.WebGLRenderTarget;
  private readonly sideMirrorCamera: THREE.PerspectiveCamera;
  private readonly sideMirrorTarget: THREE.WebGLRenderTarget;
  private readonly textures: TextureBundle;
  private readonly world: WorldSystem;
  private readonly traffic: TrafficSystem;
  private playerCar!: PlayerCarRig;

  private phase: GamePhase = 'menu';
  private garagePreviewCarId: string | null = null;
  private garageSwapToken = 0;
  private garageLoadingName: string | null = null;
  private rafId = 0;
  private lastTime = 0;
  private hudEmitAccum = 0;
  private calloutId = 1;
  private showcaseAngle = 0.55;

  // Vehicle physics state
  private playerX = LANE_CENTERS[2];
  private playerVx = 0;
  private speedMps = 0;
  private steerAngle = 0;
  private yawVisual = 0;
  private rollVisual = 0;
  private pitchVisual = 0;
  private driftFactor = 0;
  private isDrifting = false;
  private driftScoreLive = 0;
  private nitro = 1;
  private focus = 1;
  private isFocusActive = false;
  private isNitroActive = false;
  private highBeamOn = false;
  private highBeamFlashTimer = 0;
  private hornCooldown = 0;
  private bumpCooldown = 0;
  private mpBumpCooldown = 0;
  private mpTrafficHitCooldown = 0;
  private mpHitCalloutCooldown = 0;
  private mpSecretHoldSec = 0;
  private mpSecretBoostTimer = 0;
  private wiperPhase = 0;
  private cameraShake = 0;
  private nearMissPunch = 0;
  private gaugeAccum = 1;
  private mirrorFrameTick = 0;

  // Cockpit windshield-wiper bird easter egg (arrives every 2 min, stays 10s, flies away clear of road view)
  private hoodBirdPhase: 'waiting' | 'arriving' | 'perched' | 'departing' = 'waiting';
  private hoodBirdTimer = 120;
  private hoodBirdAnimTime = 0;
  private hoodBirdSide: -1 | 1 = -1;
  private hoodBirdPaletteIdx = -1;
  private hoodBirdFlutterTimer = 3.1;
  private hoodBirdHopTimer = 2.6;
  private readonly hoodBirdPerchVec = new THREE.Vector3();
  private readonly hoodBirdPosVec = new THREE.Vector3();
  private readonly hoodBirdNextVec = new THREE.Vector3();

  // Scoring & Run stats
  private score = 0;
  private cashEarned = 0;
  private totalRunCash = 0;
  private lastCreditedCash = 0;
  private lastCreditedNearMisses = 0;
  private heartsEarnedRun = 0;
  private distanceM = 0;
  private nearMisses = 0;
  private combo = 0;
  private nearMissStreak = 0;
  private comboTimer = 0;
  private bestComboRun = 0;
  private wrongWayTimer = 0;
  private isWrongWay = false;
  private timeRemaining = 90;
  private checkpointZ = -340;
  private checkpointsHit = 0;
  private countdownTimer = 0;
  private lastCountdownInt = 0;
  private crashReason = '';
  private revivesUsed = 0;
  private isNewBest = false;
  private elapsedRun = 0;
  private lastBiome: 'valley' | 'jungle' = 'valley';

  // Particle pool
  private readonly particles: Particle[] = [];
  private smokeTimer = 0;

  // Multiplayer (Play with Friends) state
  private readonly mpClient: MultiplayerClient;
  private mpActive = false;
  private mpMatchStarted = false;
  private mpStatus: MpConnStatus = 'idle';
  private mpStatusMessage = 'Create a 6-digit code or enter a friend\'s code to join.';
  private mpTransport: 'webrtc' | 'local' | 'none' = 'none';
  private mpConfig: MpMatchConfig = {
    mode: 'distance',
    durationSec: 300,
    targetDistanceM: 5000,
    theme: 'day',
    trafficMode: 'twoway',
    seed: 12345,
  };
  private readonly mpPlayers = new Map<string, MpPlayerState>();
  private readonly mpSmoother = new RivalSmoother();
  private readonly mpLatestPose = new Map<string, { x: number; dist: number }>();
  private mpStateSeq = 0;
  private mpTrafficSeq = 0;
  private mpTrafficSendAccum = 0;
  private mpOpponentConnected = false;
  private mpOppName = 'FRIEND';
  private mpOppCarId = 'corolla_2005';
  private mpOppPaintHex = '#263c5e';
  private mpOppXSmooth = LANE_CENTERS[3];
  private mpOppDist = 0;
  private mpOppDistSmooth = 0;
  private mpOppSpeedKmh = 0;
  private mpOppScore = 0;
  private mpOppCrashed = false;
  private mpOppFinished = false;
  private mpMyCrashed = false;
  private mpMyFinished = false;
  private mpMyFinishTimeSec = 0;
  private mpResult: 'none' | 'win' | 'lose' | 'draw' = 'none';
  private mpResultReason = '';
  private mpRematchRequested = false;
  private mpOppRematchRequested = false;
  private mpSendAccum = 0;
  private readonly voice: VoiceChat;
  private mpCarPool: RivalCarSlot[] = [];
  private selfTagSprite: THREE.Sprite | null = null;
  private selfTagCanvas: HTMLCanvasElement | null = null;
  private selfTagTex: THREE.CanvasTexture | null = null;
  private selfTagLastKey = '';

  // 10-player Online Friend mode state
  private readonly onlineRoom: OnlineRoom;
  private onlineActive = false;
  private onlineMyCrashed = false;
  private onlineCrashPending = false;
  private onlineCrashStartMs = 0;
  private onlineLossTimeSec = 0;
  private onlineMyFinished = false;
  private onlineMyFinishTimeSec = 0;
  private readonly onlineSmoother = new RivalSmoother();
  private onlineCarPool: RivalCarSlot[] = [];

  // Input flags
  private keys = new Set<string>();
  private touch = {
    left: false,
    right: false,
    gas: false,
    brake: false,
    nitro: false,
    drift: false,
    focus: false,
    horn: false,
  };

  constructor(private readonly container: HTMLElement, private readonly callbacks: EngineCallbacks) {
    this.save = loadSave();
    this.audio.setMuted(this.save.muted);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(68, aspect, 0.12, 520);
    this.camera.rotation.order = 'YXZ';

    // Live rearview mirror render target (horizontally flipped like a real mirror, sized for crisp 60fps)
    // Far plane MUST exceed the sky dome radius (420) so the sky never clips to black!
    this.mirrorTarget = new THREE.WebGLRenderTarget(256, 96, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.mirrorTarget.texture.wrapS = THREE.RepeatWrapping;
    this.mirrorTarget.texture.repeat.x = -1;
    this.mirrorTarget.texture.offset.x = 1;
    this.mirrorCamera = new THREE.PerspectiveCamera(42, 256 / 96, 0.6, 520);

    // Live left side-view mirror render target
    this.sideMirrorTarget = new THREE.WebGLRenderTarget(192, 92, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.sideMirrorTarget.texture.wrapS = THREE.RepeatWrapping;
    this.sideMirrorTarget.texture.repeat.x = -1;
    this.sideMirrorTarget.texture.offset.x = 1;
    this.sideMirrorCamera = new THREE.PerspectiveCamera(38, 192 / 92, 0.6, 520);

    this.textures = createTextureBundle();
    this.world = new WorldSystem(this.scene, this.textures);
    this.traffic = new TrafficSystem(this.scene, this.textures.glowSprite);

    this.voice = new VoiceChat({
      sendTo: (targetId, msg) => this.mpClient.sendTo(targetId, msg),
      broadcast: (msg) => this.mpClient.send(msg),
      onChange: () => this.emitHud(),
    });

    this.mpClient = new MultiplayerClient({
      onStatus: (status, message, transport) => {
        this.mpStatus = status;
        this.mpStatusMessage = message;
        this.mpTransport = transport;
        this.syncPrimaryOpponentSummary();
        this.emitHud();
      },
      onMessage: (msg) => this.handleMpMessage(msg),
      onHostClosed: (message) => this.handleGuestHostClosed(message),
      onPlayerDisconnected: (playerId) => {
        this.mpPlayers.delete(playerId);
        this.mpSmoother.delete(playerId);
        this.mpLatestPose.delete(playerId);
        this.voice.removePeer(playerId);
        this.syncPrimaryOpponentSummary();
        if (this.mpActive && (this.phase === 'playing' || this.phase === 'countdown')) {
          const remainingOthers = Array.from(this.mpPlayers.values()).filter((p) => !p.isSelf);
          if (remainingOthers.length === 0) {
            this.finishMpMatch('win', 'ALL FRIENDS LEFT ROOM');
            return;
          }
        }
        this.emitHud();
      },
      onCodeUpdated: () => {
        this.emitHud();
      },
      getRosterSnapshot: () => {
        this.syncSelfIntoMpPlayers(0);
        return {
          players: Array.from(this.mpPlayers.values()),
          config: { ...this.mpConfig },
          started: this.mpMatchStarted,
        };
      },
    });

    this.onlineRoom = new OnlineRoom({
      onChange: () => this.emitHud(),
      onStartRace: (seed) => this.beginOnlineRace(seed),
      onRacerState: (racer, meta) => {
        this.onlineSmoother.pushSnapshot(racer.id, {
          x: racer.x,
          distanceM: racer.distanceM,
          speedKmh: racer.speedKmh,
          seq: meta.seq,
          tMs: meta.tMs,
          crashed: racer.crashed,
        });
      },
      onRacerLeft: (id) => {
        this.onlineSmoother.delete(id);
      },
    });

    this.rebuildPlayerCar();
    this.applyEnvironmentAndTraffic();
    this.resetRunState();
    // Prioritize the player's home-screen car FIRST; only preload traffic GLBs
    // sequentially afterwards so slow connections show the car immediately!
    void preloadPlayerCar(this.getCurrentCarSpec()).finally(() => {
      preloadTrafficSequentially([
        '/traffic_car/celsior.glb',
        '/traffic_car/tata_signa_truck.glb',
        '/traffic_car/vanhool_bus.glb',
        '/traffic_car/porsche_taycan.glb',
        '/traffic_car/bmw_m3_e36.glb',
        '/traffic_car/bmw_m3_gtr.glb',
        '/traffic_car/corolla_2020.glb',
      ]);
    });

    // Seed ambient traffic behind menu for lively entrance
    for (let i = 0; i < 6; i++) {
      this.traffic.update(0.8, 22, this.save.trafficMode, 0.25);
    }

    this.bindEvents();
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private getCurrentCarSpec() {
    return getCarById(this.save.selectedCarId);
  }

  public getGaragePreviewCarId(): string {
    return this.garagePreviewCarId ?? this.save.selectedCarId;
  }

  public getGarageLoadingName(): string | null {
    return this.garageLoadingName;
  }

  public previewCar(carId: string): void {
    const car = CARS.find((c) => c.id === carId);
    if (!car) return;
    this.audio.unlock();
    this.audio.playUiClick(740);
    this.garagePreviewCarId = carId;
    this.swapGarageCarSmooth(carId);
    this.emitHud();
  }

  private swapGarageCarSmooth(carId: string): void {
    const car = getCarById(carId);
    const token = ++this.garageSwapToken;
    if (isPlayerCarReady(car)) {
      this.garageLoadingName = null;
      this.rebuildPlayerCar(carId);
      return;
    }
    // Keep the currently displayed car visible while the new GLB downloads & pre-merges!
    this.garageLoadingName = car.name;
    preloadPlayerCar(car).finally(() => {
      if (token !== this.garageSwapToken) return;
      this.garageLoadingName = null;
      if (this.phase === 'garage') {
        this.rebuildPlayerCar(carId);
      }
      this.emitHud();
    });
  }

  public clearCarPreview(): void {
    this.garageSwapToken += 1;
    this.garageLoadingName = null;
    if (!this.garagePreviewCarId) return;
    this.garagePreviewCarId = null;
    this.rebuildPlayerCar();
  }

  private getCurrentUpgrades(): CarUpgradeLevels {
    return this.save.upgrades[this.save.selectedCarId] ?? { engine: 0, handling: 0, brakes: 0, nitro: 0 };
  }

  private getCurrentPaint(carId?: string): string {
    const spec = carId ? getCarById(carId) : this.getCurrentCarSpec();
    return this.save.selectedPaint[spec.id] ?? spec.defaultColor;
  }

  private rebuildPlayerCar(carIdOverride?: string): void {
    if (this.playerCar) {
      this.playerCar.dispose?.();
      this.scene.remove(this.playerCar.root);
    }
    if (this.selfTagTex) {
      this.selfTagTex.dispose();
      this.selfTagTex = null;
    }
    this.selfTagSprite = null;
    this.selfTagCanvas = null;
    this.selfTagLastKey = '';

    const spec = carIdOverride ? getCarById(carIdOverride) : this.getCurrentCarSpec();
    this.playerCar = buildPlayerCar(spec, this.getCurrentPaint(spec.id), this.textures.glowSprite);
    this.playerCar.setRearMirrorTexture(this.mirrorTarget.texture);
    this.playerCar.setSideMirrorTexture(this.sideMirrorTarget.texture);

    // Location-pin name tag above own car (multiplayer chase camera ONLY)
    const tagCanvas = document.createElement('canvas');
    tagCanvas.width = TAG_CANVAS_W;
    tagCanvas.height = TAG_CANVAS_H;
    const tagTex = new THREE.CanvasTexture(tagCanvas);
    tagTex.colorSpace = THREE.SRGBColorSpace;
    const tagSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: false })
    );
    tagSprite.center.set(0.5, 0.08);
    tagSprite.scale.set(1.6, 0.64, 1);
    tagSprite.position.set(0, spec.height + 0.22, 0);
    tagSprite.visible = false;
    this.playerCar.root.add(tagSprite);
    this.selfTagCanvas = tagCanvas;
    this.selfTagTex = tagTex;
    this.selfTagSprite = tagSprite;

    this.scene.add(this.playerCar.root);
    this.updateHeadlightIntensity();
    this.updateCameraVisibility();
  }

  private getActiveTheme(): EnvironmentTheme {
    return this.mpActive ? this.mpConfig.theme : this.save.theme;
  }

  private applyEnvironmentAndTraffic(): void {
    const theme = this.getActiveTheme();
    this.world.applyTheme(theme, this.save.trafficMode);
    this.traffic.setTheme(theme);
    this.updateHeadlightIntensity();
  }

  private updateHeadlightIntensity(): void {
    const theme = this.getActiveTheme();
    const isNight = theme === 'night';
    const isSunset = theme === 'sunset';
    const boost = this.highBeamOn || this.highBeamFlashTimer > 0 ? 1.85 : 1.0;
    for (const spot of this.playerCar.headlightSpots) {
      spot.intensity = (isNight ? 9.5 : isSunset ? 2.8 : 0) * boost;
    }
    for (const cone of this.playerCar.headlightCones) {
      cone.visible = isNight || this.highBeamOn || this.highBeamFlashTimer > 0;
      (cone.material as THREE.MeshBasicMaterial).opacity = (isNight ? 0.085 : 0.045) * boost;
    }
  }

  private updateCameraVisibility(): void {
    const inCockpitView =
      this.save.camera === 'cockpit' &&
      (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused' || this.phase === 'gameover');
    const useGlbInterior = inCockpitView && this.playerCar.hasGlbInterior;
    this.playerCar.cockpitGroup.visible = inCockpitView && !useGlbInterior;
    this.playerCar.bodyGroup.visible = !inCockpitView || useGlbInterior;
    this.playerCar.setCockpitMode(useGlbInterior);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.selfTagTex) {
      this.selfTagTex.dispose();
      this.selfTagTex = null;
    }
    this.mpClient.disconnect(true);
    this.voice.stopSession();
    this.onlineRoom.leave();
    this.removeOpponentCar();
    this.clearOnlineCarPool();
    this.mirrorTarget.dispose();
    this.sideMirrorTarget.dispose();
    this.renderer.dispose();
  }

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public clearInputs(): void {
    this.keys.clear();
    this.touch.left = false;
    this.touch.right = false;
    this.touch.gas = false;
    this.touch.brake = false;
    this.touch.nitro = false;
    this.touch.drift = false;
    this.touch.focus = false;
    this.touch.horn = false;
    this.isFocusActive = false;
    this.isNitroActive = false;
  }

  private blurActiveButton(): void {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement) {
      active.blur();
    }
  }

  private onWindowBlur = (): void => {
    this.clearInputs();
    if (this.phase === 'playing' && !this.mpActive && !this.onlineActive) {
      this.pause();
    }
  };

  private onVisibility = (): void => {
    if (document.hidden) {
      this.clearInputs();
      if (this.phase === 'playing' && !this.mpActive && !this.onlineActive) {
        this.pause();
      }
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.audio.unlock();
    const code = e.code;

    // Immediately release held keys on Cmd/Ctrl shortcuts (e.g. Shift+Cmd+4 screenshot) so keys never stick
    if (e.metaKey || e.ctrlKey || code === 'MetaLeft' || code === 'MetaRight' || code === 'ControlLeft' || code === 'ControlRight') {
      this.clearInputs();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    // Only track driving keys while actively racing/counting down
    if (this.phase === 'playing' || this.phase === 'countdown') {
      this.keys.add(code);
    }

    if (e.repeat) return;

    if (code === 'KeyC') {
      this.cycleCamera();
    } else if (code === 'KeyT') {
      this.cycleTheme();
    } else if (code === 'KeyM') {
      this.toggleMute();
    } else if (code === 'KeyV' && this.mpActive) {
      void this.toggleVoiceMic();
    } else if (code === 'KeyH') {
      this.triggerHorn();
    } else if (code === 'KeyF') {
      this.triggerHighBeamFlash();
    } else if (code === 'KeyP' || code === 'Escape') {
      if (this.phase === 'playing') this.pause();
      else if (this.phase === 'paused') this.resume();
    } else if (code === 'KeyR' && this.phase === 'gameover') {
      if (this.mpActive) this.requestMpRematch();
      else this.startRace();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    // macOS drops keyup events for keys held while Cmd/Ctrl is released — clear all to prevent stuck inputs
    if (e.code === 'MetaLeft' || e.code === 'MetaRight' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
      this.clearInputs();
      return;
    }
    this.keys.delete(e.code);
  };

  public setTouchControl(control: keyof typeof this.touch, active: boolean): void {
    this.audio.unlock();
    if (active && this.phase !== 'playing' && this.phase !== 'countdown') {
      this.touch[control] = false;
      return;
    }
    this.touch[control] = active;
    if (control === 'horn' && active) this.triggerHorn();
  }

  public triggerHorn(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.hornCooldown > 0) return;
    this.hornCooldown = 0.55;
    if (this.mpActive) {
      this.triggerMpYieldAlert('YIELD!');
      return;
    }
    this.traffic.triggerYieldAlert(this.playerX, this.save.trafficMode, () => {
      this.addScore(50);
      this.emitCallout('YIELD!', '+50 RESPECT', 'yield');
    });
  }

  public triggerHighBeamFlash(): void {
    this.audio.unlock();
    this.audio.playFlashClick();
    this.highBeamFlashTimer = 0.35;
    this.highBeamOn = !this.highBeamOn;
    this.updateHeadlightIntensity();
    if (this.phase === 'playing') {
      if (this.mpActive) {
        this.triggerMpYieldAlert('FLASHED!');
        return;
      }
      this.traffic.triggerYieldAlert(this.playerX, this.save.trafficMode, () => {
        this.addScore(50);
        this.emitCallout('FLASHED!', '+50 RESPECT', 'yield');
      });
    }
  }

  private triggerMpYieldAlert(label: string): void {
    const cand = this.traffic.findYieldCandidate(this.playerX, this.mpConfig.trafficMode);
    if (!cand) return;
    if (this.mpClient.role === 'host') {
      if (this.traffic.yieldCarById(cand.id, cand.targetLane, this.mpConfig.trafficMode)) {
        this.sendMpTrafficSnapshot();
        this.addScore(50);
        this.emitCallout(label, '+50 RESPECT', 'yield');
      }
    } else {
      this.mpClient.send({ type: 'traffic-yield', carId: cand.id, targetLane: cand.targetLane });
      this.addScore(50);
      this.emitCallout(label, '+50 RESPECT', 'yield');
    }
  }

  public setTheme(theme: EnvironmentTheme): void {
    if (this.mpActive) return; // Play with Friends uses 1 shared environment for all players
    this.audio.unlock();
    this.audio.playUiClick(700);
    this.save.theme = theme;
    this.applyEnvironmentAndTraffic();
    this.persist();
    this.emitHud();
  }

  public cycleTheme(): void {
    if (this.mpActive) return; // Play with Friends uses 1 shared environment for all players
    const order: EnvironmentTheme[] = ['day', 'sunset', 'night'];
    const idx = order.indexOf(this.save.theme);
    this.setTheme(order[(idx + 1) % order.length]);
  }

  public setCamera(cam: CameraMode): void {
    this.audio.unlock();
    this.audio.playUiClick(760);
    this.save.camera = cam;
    this.gaugeAccum = 1;
    this.updateCameraVisibility();
    this.persist();
    this.emitHud();
  }

  public cycleCamera(): void {
    const order: CameraMode[] = ['cockpit', 'hood', 'chase'];
    const idx = order.indexOf(this.save.camera);
    this.setCamera(order[(idx + 1) % order.length]);
  }

  public setTrafficMode(mode: TrafficMode): void {
    this.audio.unlock();
    this.audio.playUiClick(640);
    this.save.trafficMode = mode;
    this.world.setTrafficMode(mode);
    if (this.phase !== 'playing') {
      this.traffic.clear();
      this.playerX = mode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    }
    this.persist();
    this.emitHud();
  }

  public setGameMode(mode: GameMode): void {
    this.audio.unlock();
    this.audio.playUiClick(660);
    this.save.gameMode = mode;
    this.persist();
    this.emitHud();
  }

  public toggleMute(): void {
    this.save.muted = !this.save.muted;
    this.audio.setMuted(this.save.muted);
    this.persist();
    this.emitHud();
  }

  public openGarage(): void {
    this.audio.unlock();
    this.audio.playUiClick(580);
    this.garagePreviewCarId = null;
    this.phase = 'garage';
    this.traffic.clear();
    this.speedMps = 0;
    this.playerX = 0;
    this.swapGarageCarSmooth(this.save.selectedCarId);
    this.playerCar.root.position.set(0, 0, 0);
    this.playerCar.root.rotation.set(0, 0, 0);
    this.updateCameraVisibility();
    // Quietly preload & pre-merge all garage cars in background so future clicks swap instantaneously!
    startGarageBackgroundPreload(CARS, this.save.selectedCarId);
    this.emitHud();
  }

  public openMultiplayer(): void {
    this.audio.unlock();
    this.audio.playUiClick(620);
    if (this.onlineActive) {
      this.onlineRoom.leave();
      this.onlineActive = false;
      this.clearOnlineCarPool();
    }
    this.phase = 'multiplayer';
    this.mpActive = true;
    this.mpMatchStarted = false;
    this.mpConfig = {
      ...this.mpConfig,
      theme: this.save.theme,
      trafficMode: this.save.trafficMode,
    };
    this.applyEnvironmentAndTraffic();
    if (!this.mpClient.role) {
      this.mpPlayers.clear();
      this.mpSmoother.clear();
      this.mpLatestPose.clear();
      this.syncSelfIntoMpPlayers(0);
      this.mpStatus = 'idle';
      this.mpStatusMessage = 'Host a room to get a 6-digit numeric code (valid 5 min) or join with a code.';
      this.mpTransport = 'none';
      this.mpOpponentConnected = false;
    }
    this.traffic.clear();
    this.speedMps = 0;
    this.playerX = 0;
    this.updateCameraVisibility();
    this.emitHud();
  }

  public closeMpGameByHost(): void {
    if (!this.mpActive || this.mpClient.role !== 'host') {
      this.leaveMultiplayer();
      return;
    }
    this.audio.unlock();
    this.audio.playUiClick(420);
    this.mpStatusMessage = 'Closing game for all players...';
    this.emitHud();
    this.mpClient.closeRoomByHost(HOST_CLOSED_DEFAULT_MSG, () => {
      this.finishLeavingMpToMenu();
    });
  }

  private handleGuestHostClosed(message: string): void {
    if (!this.mpActive) return;
    this.audio.playCrash();
    this.finishLeavingMpToMenu();
    this.callbacks.onHostClosed?.(message || HOST_CLOSED_DEFAULT_MSG);
  }

  public toggleVoiceMic(): Promise<boolean> {
    if (!this.mpActive) return Promise.resolve(false);
    this.audio.unlock();
    this.voice.startSession(this.mpClient.playerId);
    this.syncVoicePeers();
    return this.voice.toggleMic();
  }

  private syncVoicePeers(): void {
    if (!this.mpActive) return;
    this.voice.startSession(this.mpClient.playerId);
    this.voice.syncPeers(Array.from(this.mpPlayers.keys()));
  }

  private finishLeavingMpToMenu(): void {
    this.voice.stopSession();
    this.mpSecretHoldSec = 0;
    this.mpSecretBoostTimer = 0;
    this.mpActive = false;
    this.mpMatchStarted = false;
    this.mpPlayers.clear();
    this.mpSmoother.clear();
    this.mpLatestPose.clear();
    this.mpOpponentConnected = false;
    this.mpStatus = 'idle';
    this.mpStatusMessage = '';
    this.mpTransport = 'none';
    this.mpResult = 'none';
    this.mpResultReason = '';
    this.mpRematchRequested = false;
    this.mpOppRematchRequested = false;
    this.traffic.setSeed(null);
    this.traffic.clear();
    this.removeOpponentCar();
    this.phase = 'menu';
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.speedMps = 22;
    this.applyEnvironmentAndTraffic();
    this.updateCameraVisibility();
    this.emitHud();
  }

  public leaveMultiplayer(): void {
    const wasMp = this.mpActive;
    if (!wasMp) return;
    this.audio.unlock();
    this.audio.playUiClick(520);
    if (this.mpClient.role === 'host') {
      this.closeMpGameByHost();
      return;
    }
    this.mpClient.disconnect(true);
    this.finishLeavingMpToMenu();
  }

  public setPlayerName(name: string): void {
    const clean = name.trim().slice(0, 16).toUpperCase() || 'RACER';
    this.save.playerName = clean;
    this.persist();
    this.onlineRoom.updateLocalIdentity(clean, this.save.selectedCarId, this.getCurrentPaint());
    if (this.mpActive) {
      this.syncSelfIntoMpPlayers(0);
      this.sendMpState(0);
    }
    this.emitHud();
  }

  public getPlayerName(): string {
    return this.save.playerName || 'RACER';
  }

  public openOnlineFriend(): void {
    this.audio.unlock();
    this.audio.playUiClick(640);
    if (this.mpActive) {
      this.mpClient.disconnect(true);
      this.mpActive = false;
      this.removeOpponentCar();
    }
    this.onlineActive = true;
    this.phase = 'online';
    this.traffic.clear();
    this.speedMps = 0;
    this.playerX = 0;
    this.onlineRoom.joinLobby(this.getPlayerName(), this.save.selectedCarId, this.getCurrentPaint());
    this.updateCameraVisibility();
    this.emitHud();
  }

  public resumeFromOnlineCrash(): void {
    if (!this.onlineActive || !this.onlineCrashPending) return;
    this.audio.unlock();
    this.blurActiveButton();
    this.clearInputs();
    const waitSec = Math.max(0, (performance.now() - this.onlineCrashStartMs) / 1000);
    this.onlineLossTimeSec += waitSec;
    this.onlineCrashPending = false;
    this.onlineMyCrashed = false;
    this.onlineCrashStartMs = 0;
    this.traffic.clearAroundPlayer(44);
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.playerVx = 0;
    this.speedMps = 20;
    this.steerAngle = 0;
    this.yawVisual = 0;
    this.rollVisual = 0;
    this.pitchVisual = 0;
    this.audio.playCountdown(true);
    this.emitCallout('RESUMED!', `+${waitSec.toFixed(1)}s LOST`, 'yield');
    this.emitHud();
  }

  public sendOnlineChat(text: string): void {
    if (!this.onlineActive) return;
    this.onlineRoom.sendChat(text);
  }

  public startOnlineMatchNow(): boolean {
    if (!this.onlineActive) return false;
    this.audio.unlock();
    this.audio.playUiClick(740);
    return this.onlineRoom.startNow();
  }

  public leaveOnlineFriend(): void {
    if (!this.onlineActive) return;
    this.audio.unlock();
    this.audio.playUiClick(520);
    this.onlineRoom.leave();
    this.onlineActive = false;
    this.onlineMyCrashed = false;
    this.onlineCrashPending = false;
    this.onlineCrashStartMs = 0;
    this.onlineLossTimeSec = 0;
    this.onlineMyFinished = false;
    this.onlineMyFinishTimeSec = 0;
    this.onlineSmoother.clear();
    this.clearOnlineCarPool();
    this.traffic.setSeed(null);
    this.phase = 'menu';
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.speedMps = 22;
    this.applyEnvironmentAndTraffic();
    this.updateCameraVisibility();
    this.emitHud();
  }

  private beginOnlineRace(seed: number): void {
    this.onlineActive = true;
    this.onlineMyCrashed = false;
    this.onlineCrashPending = false;
    this.onlineCrashStartMs = 0;
    this.onlineLossTimeSec = 0;
    this.onlineMyFinished = false;
    this.onlineMyFinishTimeSec = 0;
    this.onlineSmoother.clear();
    this.resetRunState();
    this.traffic.setSeed(seed);
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.phase = 'countdown';
    this.countdownTimer = 2.4;
    this.lastCountdownInt = 4;
    this.updateCameraVisibility();
    this.emitHud();
  }

  private clearOnlineCarPool(): void {
    for (const slot of this.onlineCarPool) {
      slot.rig.dispose?.();
      this.scene.remove(slot.rig.root);
      slot.tagTex.dispose();
    }
    this.onlineCarPool = [];
  }

  private createRivalCarSlot(carId: string, paintHex: string): RivalCarSlot {
    const spec = getCarById(carId);
    const rig = buildPlayerCar(spec, paintHex, this.textures.glowSprite);
    rig.cockpitGroup.visible = false;
    rig.bodyGroup.visible = true;
    for (const spot of rig.headlightSpots) spot.intensity = 0;
    for (const cone of rig.headlightCones) cone.visible = false;

    const tagCanvas = document.createElement('canvas');
    tagCanvas.width = TAG_CANVAS_W;
    tagCanvas.height = TAG_CANVAS_H;
    const tagTex = new THREE.CanvasTexture(tagCanvas);
    tagTex.colorSpace = THREE.SRGBColorSpace;
    const tagSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: false })
    );
    tagSprite.center.set(0.5, 0.08);
    tagSprite.scale.set(1.65, 0.66, 1);
    tagSprite.position.set(0, spec.height + 0.22, 0);
    rig.root.add(tagSprite);
    this.scene.add(rig.root);

    return { rig, carId: spec.id, tagSprite, tagCanvas, tagTex, lastKey: '' };
  }

  private ensureOnlinePoolSlot(index: number, carId: string, paintHex: string): RivalCarSlot {
    let slot = this.onlineCarPool[index];
    if (!slot || slot.carId !== carId) {
      if (slot) {
        slot.rig.dispose?.();
        this.scene.remove(slot.rig.root);
        slot.tagTex.dispose();
      }
      slot = this.createRivalCarSlot(carId, paintHex);
      this.onlineCarPool[index] = slot;
    } else {
      slot.rig.setPaint(paintHex);
    }
    return slot;
  }

  private updateOnlineRivalCarsVisual(rawDt: number): void {
    if (!this.onlineActive) {
      for (const slot of this.onlineCarPool) slot.rig.root.visible = false;
      return;
    }
    const candidates = Array.from(this.onlineRoom.racers.values())
      .filter((r) => !r.isSelf && !r.crashed)
      .map((r) => {
        const pose = this.onlineSmoother.sample(
          r.id,
          rawDt,
          { x: r.x, distanceM: r.distanceM, speedKmh: r.speedKmh, crashed: r.crashed },
          this.phase === 'playing'
        );
        return { r, pose, relZ: this.distanceM - pose.distanceM };
      })
      .filter((item) => item.relZ > -220 && item.relZ < 120)
      .sort((a, b) => Math.abs(a.relZ) - Math.abs(b.relZ))
      .slice(0, 9);

    for (let i = 0; i < Math.max(candidates.length, this.onlineCarPool.length); i++) {
      const item = candidates[i];
      if (!item) {
        if (this.onlineCarPool[i]) this.onlineCarPool[i].rig.root.visible = false;
        continue;
      }
      const { r, pose, relZ } = item;
      const slot = this.ensureOnlinePoolSlot(i, r.carId, r.paintHex);
      slot.rig.root.visible = true;
      slot.rig.root.position.set(pose.x, 0, relZ);
      slot.rig.root.rotation.set(0, pose.yaw, pose.roll);

      for (const w of slot.rig.wheels) w.rotation.x -= pose.speedMps * rawDt * 2.9;
      for (const bm of slot.rig.brakeLights) bm.emissiveIntensity = r.braking ? 4.2 : 1.7;
      for (const flame of slot.rig.nitroFlames) {
        flame.visible = r.nitro;
        if (r.nitro) flame.scale.set(1, 1, 0.8 + Math.random() * 0.5);
      }

      const delta = Math.round(pose.distanceM - this.distanceM);
      const subtext = `${delta >= 0 ? '+' : ''}${delta}m`;
      const key = `${r.name}|${subtext}|${r.paintHex}|${r.crashed}`;
      if (key !== slot.lastKey) {
        slot.lastKey = key;
        const ctx = slot.tagCanvas.getContext('2d')!;
        drawLocationPinTag(ctx, {
          name: r.name,
          subtext,
          accentHex: r.paintHex || '#22c55e',
          crashed: r.crashed,
        });
        slot.tagTex.needsUpdate = true;
      }
      const distScale = THREE.MathUtils.clamp(1 + Math.abs(relZ) * 0.015, 1, 2.2);
      slot.tagSprite.scale.set(1.65 * distScale, 0.66 * distScale, 1);
    }
  }

  private syncSelfIntoMpPlayers(brakeInput: number): void {
    const existing = this.mpPlayers.get(this.mpClient.playerId);
    const selfState: MpPlayerState = {
      id: this.mpClient.playerId,
      name: this.getPlayerName(),
      role: this.mpClient.role ?? 'host',
      carId: this.save.selectedCarId,
      paintHex: this.getCurrentPaint(),
      isSelf: true,
      x: this.playerX,
      distanceM: this.distanceM,
      speedKmh: this.speedMps * 3.6,
      score: Math.floor(this.score),
      braking: brakeInput > 0,
      nitro: this.isNitroActive,
      crashed: this.mpMyCrashed,
      finished: this.mpMyFinished,
      finishTimeSec: this.mpMyFinishTimeSec,
      rematchRequested: this.mpRematchRequested,
    };
    if (existing) {
      Object.assign(existing, selfState);
    } else {
      this.mpPlayers.set(this.mpClient.playerId, selfState);
    }
  }

  private getSortedMpPlayers(): MpPlayerState[] {
    this.syncSelfIntoMpPlayers(0);
    return Array.from(this.mpPlayers.values()).sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishTimeSec - b.finishTimeSec;
      if (a.crashed !== b.crashed) return a.crashed ? 1 : -1;
      if (Math.abs(b.distanceM - a.distanceM) > 0.5) return b.distanceM - a.distanceM;
      return b.score - a.score;
    });
  }

  private getMpMyRank(): number {
    const sorted = this.getSortedMpPlayers();
    const idx = sorted.findIndex((p) => p.isSelf);
    return idx >= 0 ? idx + 1 : sorted.length;
  }

  private syncPrimaryOpponentSummary(): void {
    const others = Array.from(this.mpPlayers.values()).filter((p) => !p.isSelf);
    this.mpOpponentConnected = others.length > 0;
    const primary = others[0];
    if (primary) {
      this.mpOppName = primary.name;
      this.mpOppCarId = primary.carId;
      this.mpOppPaintHex = primary.paintHex;
      this.mpOppDist = primary.distanceM;
      this.mpOppSpeedKmh = primary.speedKmh;
      this.mpOppScore = primary.score;
      this.mpOppCrashed = primary.crashed;
      this.mpOppFinished = primary.finished;
      this.mpOppRematchRequested = primary.rematchRequested;
      const sm = this.mpLatestPose.get(primary.id);
      if (sm) {
        this.mpOppXSmooth = sm.x;
        this.mpOppDistSmooth = sm.dist;
      }
    }
  }

  public hostMpRoom(): string {
    this.audio.unlock();
    this.audio.playUiClick(740);
    this.mpActive = true;
    this.mpMatchStarted = false;
    this.mpPlayers.clear();
    this.mpSmoother.clear();
    this.mpLatestPose.clear();
    this.mpOpponentConnected = false;
    this.mpRematchRequested = false;
    this.mpOppRematchRequested = false;
    const code = this.mpClient.hostRoom({
      name: this.getPlayerName(),
      carId: this.save.selectedCarId,
      paintHex: this.getCurrentPaint(),
    });
    this.syncSelfIntoMpPlayers(0);
    this.syncVoicePeers();
    this.emitHud();
    return code;
  }

  public getHostedRoomCode(): string {
    return this.mpClient.role === 'host' ? this.mpClient.roomCode : '';
  }

  public joinMpRoom(code: string): void {
    const clean = code.replace(/\D/g, '').slice(0, 6);
    if (this.mpClient.role === 'host' && this.mpClient.roomCode && clean === this.mpClient.roomCode) {
      this.audio.unlock();
      this.audio.playUiClick(240);
      this.mpStatusMessage = `You cannot join your own hosted code (${this.mpClient.roomCode}). Share it with friends!`;
      this.emitHud();
      return;
    }
    this.audio.unlock();
    this.audio.playUiClick(700);
    this.mpActive = true;
    this.mpMatchStarted = false;
    this.mpPlayers.clear();
    this.mpSmoother.clear();
    this.mpLatestPose.clear();
    this.mpOpponentConnected = false;
    this.mpRematchRequested = false;
    this.mpOppRematchRequested = false;
    this.mpClient.joinRoom(clean, {
      name: this.getPlayerName(),
      carId: this.save.selectedCarId,
      paintHex: this.getCurrentPaint(),
    });
    this.syncSelfIntoMpPlayers(0);
    this.syncVoicePeers();
    this.emitHud();
  }

  public updateMpConfig(partial: Partial<MpMatchConfig>): void {
    if (this.mpClient.role === 'guest') return;
    this.audio.unlock();
    this.audio.playUiClick(680);
    this.mpConfig = { ...this.mpConfig, ...partial };
    if (partial.theme) this.save.theme = partial.theme;
    this.save.trafficMode = this.mpConfig.trafficMode;
    this.applyEnvironmentAndTraffic();
    if (this.mpClient.isConnected()) {
      this.mpClient.send({ type: 'config', config: this.mpConfig });
    }
    this.emitHud();
  }

  public startMpMatch(): void {
    if (this.mpClient.role !== 'host' || !this.mpOpponentConnected) return;
    this.audio.unlock();
    const seed = Math.floor(Math.random() * 999999) + 1;
    this.mpConfig = { ...this.mpConfig, seed };
    this.mpMatchStarted = true;
    this.syncSelfIntoMpPlayers(0);
    for (const p of this.mpPlayers.values()) {
      p.distanceM = 0;
      p.score = 0;
      p.crashed = false;
      p.finished = false;
      p.finishTimeSec = 0;
      p.rematchRequested = false;
    }
    const rosterSnapshot = Array.from(this.mpPlayers.values()).map((p) => ({ ...p, isSelf: false }));
    this.mpClient.send({ type: 'start', config: this.mpConfig, players: rosterSnapshot });
    this.beginMpRace(this.mpConfig, rosterSnapshot);
  }

  public requestMpRematch(): void {
    if (!this.mpActive || !this.mpOpponentConnected) return;
    this.audio.unlock();
    this.audio.playUiClick(720);
    this.mpRematchRequested = true;
    this.syncSelfIntoMpPlayers(0);
    this.mpClient.send({ type: 'rematch', playerId: this.mpClient.playerId });
    const allOthersReady = Array.from(this.mpPlayers.values())
      .filter((p) => !p.isSelf)
      .every((p) => p.rematchRequested);
    if (allOthersReady && this.mpClient.role === 'host') {
      this.startMpMatch();
    } else {
      this.emitHud();
    }
  }

  private beginMpRace(config: MpMatchConfig, roster?: MpPlayerState[]): void {
    this.mpActive = true;
    this.mpMatchStarted = true;
    this.mpConfig = { ...config };
    this.save.trafficMode = config.trafficMode;
    this.applyEnvironmentAndTraffic();

    this.resetRunState();
    this.traffic.resetWorldTraffic(config.seed);
    this.mpTrafficSeq = 0;
    this.mpTrafficSendAccum = 0;

    if (roster && roster.length > 0) {
      for (const p of roster) {
        if (p.id === this.mpClient.playerId) continue;
        this.mpPlayers.set(p.id, {
          ...p,
          isSelf: false,
          distanceM: 0,
          speedKmh: 72,
          score: 0,
          braking: false,
          nitro: false,
          crashed: false,
          finished: false,
          finishTimeSec: 0,
          rematchRequested: false,
        });
      }
    }

    const orderedIds = Array.from(this.mpPlayers.keys()).sort();
    const myIdx = Math.max(0, orderedIds.indexOf(this.mpClient.playerId));
    const lanePool = config.trafficMode === 'twoway'
      ? [LANE_CENTERS[2], LANE_CENTERS[3]]
      : [LANE_CENTERS[0], LANE_CENTERS[1], LANE_CENTERS[2], LANE_CENTERS[3]];
    this.playerX = lanePool[myIdx % lanePool.length];

    this.mpSmoother.clear();
    this.mpLatestPose.clear();
    this.mpStateSeq = 0;
    orderedIds.forEach((id, idx) => {
      const p = this.mpPlayers.get(id);
      if (p) {
        p.x = lanePool[idx % lanePool.length];
        p.distanceM = 0;
        p.speedKmh = 72;
        p.score = 0;
        p.crashed = false;
        p.finished = false;
        p.finishTimeSec = 0;
        p.rematchRequested = false;
        this.mpSmoother.reset(id, p.x, 0, 20);
        this.mpLatestPose.set(id, { x: p.x, dist: 0 });
      }
    });

    this.mpMyCrashed = false;
    this.mpMyFinished = false;
    this.mpMyFinishTimeSec = 0;
    this.mpResult = 'none';
    this.mpResultReason = '';
    this.mpRematchRequested = false;
    this.mpOppRematchRequested = false;
    this.mpSendAccum = 0;
    this.syncSelfIntoMpPlayers(0);
    this.syncPrimaryOpponentSummary();

    if (this.mpClient.role === 'host') {
      this.traffic.seedInitialWorldTraffic(this.getMpPlayerDistances(), config.trafficMode);
      this.sendMpTrafficSnapshot();
    }

    if (config.mode === 'timer') {
      this.timeRemaining = config.durationSec;
    }

    this.phase = 'countdown';
    this.countdownTimer = 2.6;
    this.lastCountdownInt = 4;
    this.updateCameraVisibility();
    this.emitHud();
  }

  private handleMpMessage(msg: MpMessage): void {
    if (
      msg.type === 'rtc-offer' ||
      msg.type === 'rtc-answer' ||
      msg.type === 'rtc-ice' ||
      msg.type === 'voice-state'
    ) {
      if (!this.mpActive) return;
      this.voice.startSession(this.mpClient.playerId);
      void this.voice.handleSignal(msg as VoiceSignalPayload);
      return;
    }

    if (msg.type === 'roster') {
      this.mpConfig = { ...msg.config };
      this.mpMatchStarted = msg.started;
      this.save.trafficMode = this.mpConfig.trafficMode;
      this.applyEnvironmentAndTraffic();
      for (const p of msg.players) {
        if (p.id === this.mpClient.playerId) continue;
        this.mpPlayers.set(p.id, { ...p, isSelf: false });
        if (!this.mpLatestPose.has(p.id)) {
          this.mpSmoother.reset(p.id, p.x, p.distanceM, p.speedKmh / 3.6);
          this.mpLatestPose.set(p.id, { x: p.x, dist: p.distanceM });
        }
      }
      this.syncPrimaryOpponentSummary();
      this.syncVoicePeers();
      this.emitHud();
      return;
    }

    if (msg.type === 'hello') {
      if (msg.playerId === this.mpClient.playerId) return;
      if (this.mpPlayers.size >= MP_MAX_PLAYERS && !this.mpPlayers.has(msg.playerId)) return;
      this.mpPlayers.set(msg.playerId, {
        id: msg.playerId,
        name: msg.name || (msg.role === 'host' ? 'HOST' : 'FRIEND'),
        role: msg.role,
        carId: msg.carId,
        paintHex: msg.paintHex,
        isSelf: false,
        x: LANE_CENTERS[3],
        distanceM: 0,
        speedKmh: 72,
        score: 0,
        braking: false,
        nitro: false,
        crashed: false,
        finished: false,
        finishTimeSec: 0,
        rematchRequested: false,
      });
      if (!this.mpLatestPose.has(msg.playerId)) {
        this.mpSmoother.reset(msg.playerId, LANE_CENTERS[3], 0, 20);
        this.mpLatestPose.set(msg.playerId, { x: LANE_CENTERS[3], dist: 0 });
      }
      this.syncPrimaryOpponentSummary();
      this.syncVoicePeers();
      if (this.mpClient.role === 'host') {
        this.mpClient.send({ type: 'config', config: this.mpConfig });
        this.mpClient.send({
          type: 'roster',
          players: Array.from(this.mpPlayers.values()).map((p) => ({ ...p, isSelf: false })),
          config: this.mpConfig,
          codeExpiresAt: this.mpClient.codeExpiresAt,
          started: this.mpMatchStarted,
        });
      }
      this.emitHud();
      return;
    }

    if (msg.type === 'config') {
      this.mpConfig = { ...msg.config };
      this.save.trafficMode = this.mpConfig.trafficMode;
      this.applyEnvironmentAndTraffic();
      this.emitHud();
      return;
    }

    if (msg.type === 'traffic') {
      if (!this.mpActive || this.mpClient.role === 'host') return;
      this.traffic.applyWorldSnapshot(msg.cars, msg.seq, this.distanceM);
      return;
    }

    if (msg.type === 'traffic-yield') {
      if (!this.mpActive || this.mpClient.role !== 'host') return;
      if (this.traffic.yieldCarById(msg.carId, msg.targetLane, this.mpConfig.trafficMode)) {
        this.sendMpTrafficSnapshot();
      }
      return;
    }

    if (msg.type === 'traffic-launch') {
      if (!this.mpActive) return;
      this.traffic.launchCarById(msg.carId, msg.playerSpeedMps);
      return;
    }

    if (msg.type === 'bump') {
      if (!this.mpActive || this.phase !== 'playing') return;
      if (msg.targetId !== this.mpClient.playerId) return;
      const carSpec = this.getCurrentCarSpec();
      const clampedVx = THREE.MathUtils.clamp(msg.pushVx, -9.5, 9.5);
      const clampedDist = THREE.MathUtils.clamp(msg.pushDist, -1.6, 1.6);
      this.playerVx += clampedVx * 0.72;
      this.distanceM = Math.max(0, this.distanceM + clampedDist * 0.55);
      this.cameraShake = Math.max(this.cameraShake, 0.34);
      if (this.mpBumpCooldown <= 0) {
        this.mpBumpCooldown = 0.2;
        this.audio.playCrash();
        for (let i = 0; i < 8; i++) {
          this.spawnParticle(
            'spark',
            this.playerX + Math.sign(clampedVx || 1) * carSpec.width * 0.45,
            0.7,
            0,
            (Math.random() - 0.5) * 10,
            1.8 + Math.random() * 4,
            (Math.random() - 0.5) * 8
          );
        }
      }
      return;
    }

    if (msg.type === 'start') {
      this.beginMpRace(msg.config, msg.players);
      return;
    }

    if (msg.type === 'rematch') {
      const p = this.mpPlayers.get(msg.playerId);
      if (p) p.rematchRequested = true;
      this.syncPrimaryOpponentSummary();
      const others = Array.from(this.mpPlayers.values()).filter((x) => !x.isSelf);
      if (this.mpRematchRequested && others.length > 0 && others.every((x) => x.rematchRequested) && this.mpClient.role === 'host') {
        this.startMpMatch();
      } else {
        this.emitHud();
      }
      return;
    }

    if (msg.type === 'state') {
      if (msg.playerId === this.mpClient.playerId) return;
      const prev = this.mpPlayers.get(msg.playerId);
      const justFinished = msg.finished && !(prev?.finished ?? false);

      const updated: MpPlayerState = {
        id: msg.playerId,
        name: msg.name || prev?.name || 'FRIEND',
        role: prev?.role ?? 'guest',
        carId: msg.carId,
        paintHex: msg.paintHex,
        isSelf: false,
        x: msg.x,
        distanceM: msg.distanceM,
        speedKmh: msg.speedKmh,
        score: msg.score,
        braking: msg.braking,
        nitro: msg.nitro,
        crashed: msg.crashed,
        finished: msg.finished,
        finishTimeSec: msg.finishTimeSec,
        rematchRequested: prev?.rematchRequested ?? false,
      };
      this.mpPlayers.set(msg.playerId, updated);
      this.mpSmoother.pushSnapshot(msg.playerId, {
        x: msg.x,
        distanceM: msg.distanceM,
        speedKmh: msg.speedKmh,
        seq: msg.seq,
        tMs: msg.tMs,
        crashed: msg.crashed,
      });
      if (!this.mpLatestPose.has(msg.playerId)) {
        this.mpLatestPose.set(msg.playerId, { x: msg.x, dist: msg.distanceM });
      }
      this.syncPrimaryOpponentSummary();

      if (this.phase === 'playing' && this.mpActive) {
        if (justFinished && this.mpConfig.mode === 'distance') {
          this.finishMpMatch('lose', `${updated.name} FINISHED (${msg.finishTimeSec.toFixed(1)}s)`);
        }
      }
    }
  }

  private ensureMpPoolSlot(index: number, carId: string, paintHex: string): RivalCarSlot {
    let slot = this.mpCarPool[index];
    if (!slot || slot.carId !== carId) {
      if (slot) {
        slot.rig.dispose?.();
        this.scene.remove(slot.rig.root);
        slot.tagTex.dispose();
      }
      slot = this.createRivalCarSlot(carId, paintHex);
      this.mpCarPool[index] = slot;
    } else {
      slot.rig.setPaint(paintHex);
    }
    return slot;
  }

  private removeOpponentCar(): void {
    for (const slot of this.mpCarPool) {
      slot.rig.dispose?.();
      this.scene.remove(slot.rig.root);
      slot.tagTex.dispose();
    }
    this.mpCarPool = [];
  }

  private updateOpponentCarVisual(rawDt: number): void {
    if (!this.mpActive) {
      for (const slot of this.mpCarPool) slot.rig.root.visible = false;
      return;
    }

    const others = Array.from(this.mpPlayers.values()).filter((p) => !p.isSelf);
    const visibleItems: {
      p: MpPlayerState;
      relZ: number;
      sx: number;
      sd: number;
      speedMps: number;
      yaw: number;
      roll: number;
    }[] = [];

    for (const p of others) {
      const pose = this.mpSmoother.sample(
        p.id,
        rawDt,
        { x: p.x, distanceM: p.distanceM, speedKmh: p.speedKmh, crashed: p.crashed },
        this.phase === 'playing'
      );
      this.mpLatestPose.set(p.id, { x: pose.x, dist: pose.distanceM });

      const relZ = this.distanceM - pose.distanceM;
      if (relZ > -220 && relZ < 140) {
        visibleItems.push({
          p,
          relZ,
          sx: pose.x,
          sd: pose.distanceM,
          speedMps: pose.speedMps,
          yaw: pose.yaw,
          roll: pose.roll,
        });
      }
    }

    visibleItems.sort((a, b) => Math.abs(a.relZ) - Math.abs(b.relZ));
    this.syncPrimaryOpponentSummary();

    for (let i = 0; i < Math.max(visibleItems.length, this.mpCarPool.length); i++) {
      const item = visibleItems[i];
      if (!item) {
        if (this.mpCarPool[i]) this.mpCarPool[i].rig.root.visible = false;
        continue;
      }
      const { p, relZ, sx, sd, speedMps, yaw, roll } = item;
      const slot = this.ensureMpPoolSlot(i, p.carId, p.paintHex);
      slot.rig.root.visible = true;
      slot.rig.root.position.set(sx, 0, relZ);
      slot.rig.root.rotation.set(0, yaw, roll);

      for (const w of slot.rig.wheels) w.rotation.x -= speedMps * rawDt * 2.9;
      for (const bm of slot.rig.brakeLights) bm.emissiveIntensity = p.braking ? 4.2 : 1.7;
      for (const flame of slot.rig.nitroFlames) {
        flame.visible = p.nitro;
        if (p.nitro) flame.scale.set(1, 1, 0.8 + Math.random() * 0.5);
      }

      const delta = Math.round(sd - this.distanceM);
      const subtext = p.crashed
        ? 'CRASHED'
        : p.role === 'host'
          ? `HOST • ${delta >= 0 ? '+' : ''}${delta}m`
          : `${delta >= 0 ? '+' : ''}${delta}m`;
      const key = `${p.name}|${subtext}|${p.paintHex}|${p.role}|${p.crashed}`;
      if (key !== slot.lastKey) {
        slot.lastKey = key;
        const ctx = slot.tagCanvas.getContext('2d')!;
        drawLocationPinTag(ctx, {
          name: p.name,
          subtext,
          accentHex: p.paintHex || '#f97316',
          isHost: p.role === 'host',
          crashed: p.crashed,
        });
        slot.tagTex.needsUpdate = true;
      }
      const distScale = THREE.MathUtils.clamp(1 + Math.abs(relZ) * 0.015, 1, 2.2);
      slot.tagSprite.scale.set(1.68 * distScale, 0.67 * distScale, 1);
    }
  }

  private getMpPlayerDistances(): number[] {
    const out: number[] = [this.distanceM];
    for (const p of this.mpPlayers.values()) {
      if (!p.isSelf) {
        out.push(this.mpLatestPose.get(p.id)?.dist ?? p.distanceM);
      }
    }
    return out;
  }

  private sendMpTrafficSnapshot(): void {
    if (!this.mpActive || this.mpClient.role !== 'host') return;
    if (!this.mpClient.isConnected()) return;
    this.mpTrafficSeq += 1;
    this.mpClient.send({
      type: 'traffic',
      seq: this.mpTrafficSeq,
      cars: this.traffic.getWorldSnapshot(),
    });
  }

  private sendMpState(brakeInput: number): void {
    if (!this.mpActive) return;
    this.syncSelfIntoMpPlayers(brakeInput);
    if (!this.mpClient.isConnected() && this.mpClient.role !== 'host') return;
    this.mpStateSeq += 1;
    this.mpClient.send({
      type: 'state',
      playerId: this.mpClient.playerId,
      seq: this.mpStateSeq,
      tMs: performance.now(),
      x: this.playerX,
      distanceM: this.distanceM,
      speedKmh: this.speedMps * 3.6,
      score: Math.floor(this.score),
      braking: brakeInput > 0,
      nitro: this.isNitroActive,
      crashed: this.mpMyCrashed,
      finished: this.mpMyFinished,
      finishTimeSec: this.mpMyFinishTimeSec,
      carId: this.save.selectedCarId,
      paintHex: this.getCurrentPaint(),
      name: this.getPlayerName(),
    });
  }

  private finishMpMatch(result: 'win' | 'lose' | 'draw', reason: string): void {
    if (this.phase === 'gameover') return;
    this.mpResult = result;
    this.mpResultReason = reason;
    this.mpMatchStarted = false;
    this.sendMpState(0);
    this.endRun(reason);
  }

  public getPlayerX(): number {
    return this.playerX;
  }

  public returnToMenu(): void {
    if (this.onlineActive) {
      this.leaveOnlineFriend();
      return;
    }
    if (this.mpActive) {
      this.leaveMultiplayer();
      return;
    }
    this.backToMenu();
  }

  public backToMenu(): void {
    this.audio.unlock();
    this.audio.playUiClick(520);
    this.clearInputs();
    this.clearCarPreview();
    this.phase = 'menu';
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.playerVx = 0;
    this.speedMps = 22;
    this.steerAngle = 0;
    this.yawVisual = 0;
    this.rollVisual = 0;
    this.pitchVisual = 0;
    this.isFocusActive = false;
    this.isNitroActive = false;
    this.isDrifting = false;
    this.isWrongWay = false;
    this.cameraShake = 0;
    this.lastTime = performance.now();
    this.persist();
    this.updateCameraVisibility();
    this.emitHud();
  }

  public buyHeart(): boolean {
    this.audio.unlock();
    if (this.save.cash < HEART_PRICE) {
      this.audio.playUiClick(240);
      return false;
    }
    this.save.cash -= HEART_PRICE;
    this.save.lives += 1;
    this.audio.playUpgrade();
    this.persist();
    this.emitHud();
    this.emitCallout('♥ +1 LIFE!', `-$${HEART_PRICE}`, 'checkpoint');
    return true;
  }

  public selectOrBuyCar(carId: string): boolean {
    this.audio.unlock();
    const car = CARS.find((c) => c.id === carId);
    if (!car) return false;
    if (this.save.ownedCars.includes(carId)) {
      this.save.selectedCarId = carId;
      this.audio.playUiClick(780);
    } else if (this.save.cash >= car.price) {
      this.save.cash -= car.price;
      this.save.ownedCars.push(carId);
      this.save.selectedCarId = carId;
      this.audio.playUpgrade();
    } else {
      this.audio.playUiClick(240);
      return false;
    }
    this.garagePreviewCarId = null;
    this.swapGarageCarSmooth(carId);
    this.persist();
    this.emitHud();
    return true;
  }

  public buyUpgrade(stat: keyof CarUpgradeLevels): boolean {
    this.audio.unlock();
    const upg = this.getCurrentUpgrades();
    const current = upg[stat];
    if (current >= 5) return false;
    const cost = getUpgradeCost(current, getCarTierMultiplier(this.save.selectedCarId));
    if (this.save.cash < cost) {
      this.audio.playUiClick(240);
      return false;
    }
    this.save.cash -= cost;
    upg[stat] = current + 1;
    this.save.upgrades[this.save.selectedCarId] = upg;
    this.audio.playUpgrade();
    this.persist();
    this.emitHud();
    return true;
  }

  public unlockCarByAd(carId: string): boolean {
    this.audio.unlock();
    const car = CARS.find((c) => c.id === carId);
    if (!car) return false;
    if (!this.save.ownedCars.includes(carId)) {
      this.save.ownedCars.push(carId);
    }
    this.save.selectedCarId = carId;
    this.garagePreviewCarId = null;
    this.audio.playUpgrade();
    this.swapGarageCarSmooth(carId);
    this.persist();
    this.emitHud();
    this.emitCallout('CAR UNLOCKED!', car.name, 'checkpoint');
    return true;
  }

  public upgradeStatByAd(stat: keyof CarUpgradeLevels): boolean {
    this.audio.unlock();
    const upg = this.getCurrentUpgrades();
    const current = upg[stat];
    if (current >= 5) return false;
    upg[stat] = current + 1;
    this.save.upgrades[this.save.selectedCarId] = upg;
    this.audio.playUpgrade();
    this.persist();
    this.emitHud();
    this.emitCallout('UPGRADED!', `${stat.toUpperCase()} LV ${upg[stat]}/5`, 'checkpoint');
    return true;
  }

  public selectOrBuyPaint(paintId: string): boolean {
    this.audio.unlock();
    const paint = PAINTS.find((p) => p.id === paintId);
    if (!paint) return false;
    if (!this.save.unlockedPaints.includes(paintId)) {
      if (this.save.cash < paint.price) {
        this.audio.playUiClick(240);
        return false;
      }
      this.save.cash -= paint.price;
      this.save.unlockedPaints.push(paintId);
      this.audio.playUpgrade();
    } else {
      this.audio.playUiClick(740);
    }
    this.save.selectedPaint[this.getGaragePreviewCarId()] = paint.hex;
    this.playerCar.setPaint(paint.hex);
    this.persist();
    this.emitHud();
    return true;
  }

  public unlockCustomPaint(): boolean {
    this.audio.unlock();
    if (this.save.unlockedPaints.includes('custom')) return true;
    if (this.save.cash < CUSTOM_PAINT_PRICE) {
      this.audio.playUiClick(240);
      return false;
    }
    this.save.cash -= CUSTOM_PAINT_PRICE;
    this.save.unlockedPaints.push('custom');
    this.audio.playUpgrade();
    this.persist();
    this.emitHud();
    return true;
  }

  public applyCustomPaint(hex: string): boolean {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return false;
    if (!this.save.unlockedPaints.includes('custom')) {
      if (!this.unlockCustomPaint()) return false;
    }
    const clean = hex.toLowerCase();
    this.save.selectedPaint[this.getGaragePreviewCarId()] = clean;
    this.playerCar.setPaint(clean);
    this.persist();
    this.emitHud();
    return true;
  }

  private resetRunState(): void {
    this.clearInputs();
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.playerVx = 0;
    this.speedMps = 20; // Launch straight into moving highway flow!
    this.steerAngle = 0;
    this.yawVisual = 0;
    this.rollVisual = 0;
    this.pitchVisual = 0;
    this.driftFactor = 0;
    this.isDrifting = false;
    this.driftScoreLive = 0;
    this.nitro = 1;
    this.focus = 1;
    this.isFocusActive = false;
    this.isNitroActive = false;
    this.highBeamFlashTimer = 0;
    this.hornCooldown = 0;
    this.score = 0;
    this.cashEarned = 0;
    this.totalRunCash = 0;
    this.lastCreditedCash = 0;
    this.lastCreditedNearMisses = 0;
    this.heartsEarnedRun = 0;
    this.distanceM = 0;
    this.nearMisses = 0;
    this.combo = 0;
    this.nearMissStreak = 0;
    this.comboTimer = 0;
    this.bestComboRun = 0;
    this.wrongWayTimer = 0;
    this.isWrongWay = false;
    this.timeRemaining = 90;
    this.checkpointZ = -420;
    this.checkpointsHit = 0;
    this.crashReason = '';
    this.revivesUsed = 0;
    this.isNewBest = false;
    this.elapsedRun = 0;
    this.bumpCooldown = 0;
    this.mpBumpCooldown = 0;
    this.mpTrafficHitCooldown = 0;
    this.mpHitCalloutCooldown = 0;
    this.mpSecretHoldSec = 0;
    this.mpSecretBoostTimer = 0;
    this.cameraShake = 0;
    this.nearMissPunch = 0;
    this.resetHoodBird();
    this.lastTime = performance.now();
    this.lastBiome = 'valley';
    this.world.resetBiome();
    this.clearParticles();
    this.traffic.clear();
  }

  public startRace(): void {
    this.audio.unlock();
    this.blurActiveButton();
    this.clearCarPreview();
    if (this.mpActive) {
      this.mpActive = false;
      this.traffic.setSeed(null);
      this.removeOpponentCar();
    }
    if (this.onlineActive) {
      this.onlineRoom.leave();
      this.onlineActive = false;
      this.clearOnlineCarPool();
      this.traffic.setSeed(null);
    }
    this.resetRunState();
    this.phase = 'countdown';
    this.countdownTimer = 2.15;
    this.lastCountdownInt = 4;
    this.updateCameraVisibility();
    this.emitHud();
  }

  public reviveWithLife(): boolean {
    if (this.phase !== 'gameover' || this.mpActive || this.onlineActive || this.save.gameMode !== 'endless') {
      return false;
    }
    this.audio.unlock();
    const cost = getReviveLifeCost(this.revivesUsed);
    if (this.save.lives < cost) {
      this.audio.playUiClick(240);
      return false;
    }
    this.save.lives -= cost;
    this.persist();
    this.performRevive(`-${cost} ${cost === 1 ? 'LIFE' : 'LIVES'}`);
    return true;
  }

  public reviveByAd(): void {
    if (this.phase !== 'gameover' || this.mpActive || this.onlineActive) return;
    if (this.save.gameMode !== 'endless' && this.revivesUsed > 0) return;
    this.audio.unlock();
    this.performRevive('AD REVIVE');
  }

  // Legacy alias kept for compatibility
  public reviveAfterCrash(): void {
    this.reviveByAd();
  }

  private performRevive(label: string): void {
    this.blurActiveButton();
    this.clearInputs();
    const chanceText = `${getChanceOrdinal(this.revivesUsed)} CHANCE`;
    this.revivesUsed += 1;
    this.traffic.clearAroundPlayer(42);
    this.speedMps = 28;
    this.playerVx = 0;
    this.steerAngle = 0;
    this.yawVisual = 0;
    this.rollVisual = 0;
    this.pitchVisual = 0;
    this.playerX = this.save.trafficMode === 'twoway' ? LANE_CENTERS[2] : LANE_CENTERS[1];
    this.timeRemaining = Math.max(this.timeRemaining, 25);
    this.phase = 'playing';
    this.lastTime = performance.now();
    this.cameraShake = 0.25;
    this.audio.playCountdown(true);
    this.emitCallout(chanceText, label, 'yield');
    this.updateCameraVisibility();
    this.emitHud();
  }

  public pause(): void {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    this.clearInputs();
    this.phase = 'paused';
    this.persist();
    this.emitHud();
  }

  public resume(): void {
    if (this.phase !== 'paused') return;
    this.blurActiveButton();
    this.clearInputs();
    this.steerAngle = 0;
    this.playerVx = 0;
    this.phase = 'playing';
    this.lastTime = performance.now();
    this.emitHud();
  }

  private endRun(reason: string): void {
    this.clearInputs();
    this.crashReason = reason;
    this.phase = 'gameover';
    this.cameraShake = 1.1;

    // Bonus conversion of score into cash (delta-tracked so reviving never duplicates payouts)
    const scoreCash = Math.floor(this.score * 0.08);
    const totalRunCash = this.cashEarned + scoreCash;
    const cashDelta = Math.max(0, totalRunCash - this.lastCreditedCash);
    this.totalRunCash = totalRunCash;
    this.lastCreditedCash += cashDelta;
    this.save.cash += cashDelta;

    if (this.score > this.save.bestScore) {
      this.save.bestScore = Math.floor(this.score);
      this.isNewBest = true;
    }
    if (this.distanceM > this.save.bestDistanceM) {
      this.save.bestDistanceM = Math.floor(this.distanceM);
    }
    if (this.bestComboRun > this.save.bestCombo) {
      this.save.bestCombo = this.bestComboRun;
    }
    const nearDelta = Math.max(0, this.nearMisses - this.lastCreditedNearMisses);
    this.save.totalNearMisses += nearDelta;
    this.lastCreditedNearMisses += nearDelta;
    this.persist();
    this.emitHud();
  }

  private persist(): void {
    persistSave(this.save);
    this.callbacks.onSaveChanged({ ...this.save });
  }

  private addScore(points: number): void {
    const mult = Math.max(1, this.combo);
    this.score += Math.round(points * (this.combo > 1 ? 1 + (mult - 1) * 0.35 : 1));
  }

  private emitCallout(text: string, subtext: string | undefined, kind: FloatingCallout['kind']): void {
    this.callbacks.onCallout({
      id: this.calloutId++,
      text,
      subtext,
      kind,
    });
  }

  private spawnParticle(kind: 'smoke' | 'spark', x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    if (this.particles.length > 90) return;
    const mat = new THREE.SpriteMaterial({
      map: kind === 'smoke' ? this.textures.smokeSprite : this.textures.sparkSprite,
      color: kind === 'smoke' ? '#cbd5e1' : '#fbbf24',
      transparent: true,
      opacity: kind === 'smoke' ? 0.42 : 0.95,
      depthWrite: false,
      blending: kind === 'spark' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    this.scene.add(sprite);
    this.particles.push({
      sprite,
      vx,
      vy,
      vz,
      life: 0,
      maxLife: kind === 'smoke' ? 0.55 + Math.random() * 0.25 : 0.35 + Math.random() * 0.2,
      scale0: kind === 'smoke' ? 0.45 : 0.28,
      scale1: kind === 'smoke' ? 2.1 : 0.06,
    });
  }

  private clearParticles(): void {
    for (const p of this.particles) {
      this.scene.remove(p.sprite);
    }
    this.particles.length = 0;
  }

  private updateParticles(dt: number, worldMoveMps: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      const t = p.life / p.maxLife;
      if (t >= 1) {
        this.scene.remove(p.sprite);
        this.particles.splice(i, 1);
        continue;
      }
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += (p.vz + worldMoveMps) * dt;
      const s = p.scale0 + (p.scale1 - p.scale0) * t;
      p.sprite.scale.set(s, s, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = (1 - t) * 0.65;
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.phase === 'paused') {
      this.audio.updateContinuous({
        active: false,
        rpmRatio: 0,
        gear: 1,
        pitchFactor: 1,
        throttle: 0,
        nitro: false,
        drifting: false,
        rain: false,
        horn: false,
        slowMo: false,
      });
      this.renderFrame();
      return;
    }

    const carSpec = this.getCurrentCarSpec();
    const stats = getDerivedStats(carSpec, this.getCurrentUpgrades());

    if (this.phase === 'garage' || this.phase === 'multiplayer' || this.phase === 'online') {
      if (this.phase === 'online') {
        this.onlineRoom.tickLobby(rawDt);
      }
      this.showcaseAngle += rawDt * 0.55;
      this.world.update(rawDt, 0, false, 0);
      this.playerCar.root.position.set(0, 0, 0);
      this.playerCar.root.rotation.set(0, 0, 0);
      this.camera.fov = 48;
      this.camera.updateProjectionMatrix();
      const dist = 6.2;
      this.camera.position.set(Math.sin(this.showcaseAngle) * dist, 2.25, Math.cos(this.showcaseAngle) * dist);
      this.camera.lookAt(0, 0.72, 0);
      this.audio.updateContinuous({
        active: false,
        rpmRatio: 0,
        gear: 1,
        pitchFactor: carSpec.enginePitch,
        throttle: 0,
        nitro: false,
        drifting: false,
        rain: this.getActiveTheme() === 'night',
        horn: false,
        slowMo: false,
      });
      this.renderFrame();
      return;
    }

    if (this.phase === 'menu') {
      // Lively cinematic highway cruise behind title screen (stays safely in same-direction lanes)
      this.speedMps = 28;
      const cruiseCenter = this.save.trafficMode === 'twoway' ? 3.7 : 0;
      const cruiseAmp = this.save.trafficMode === 'twoway' ? 1.55 : 4.2;
      this.playerX = THREE.MathUtils.lerp(this.playerX, cruiseCenter + Math.sin(now * 0.00055) * cruiseAmp, rawDt * 1.8);
      this.world.update(rawDt, this.speedMps, false, 0);
      this.traffic.update(rawDt, this.speedMps, this.save.trafficMode, 0.25);
      this.playerCar.root.position.set(this.playerX, 0, 0);
      this.playerCar.root.rotation.set(0, 0, 0);
      for (const w of this.playerCar.wheels) w.rotation.x -= this.speedMps * rawDt * 2.6;
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(this.playerX * 0.55 + Math.sin(now * 0.00035) * 2.4, 2.65, 7.6);
      this.camera.lookAt(this.playerX, 0.9, -12);
      this.audio.updateContinuous({
        active: false,
        rpmRatio: 0,
        gear: 1,
        pitchFactor: carSpec.enginePitch,
        throttle: 0,
        nitro: false,
        drifting: false,
        rain: false,
        horn: false,
        slowMo: false,
      });
      this.renderFrame();
      return;
    }

    if (this.phase === 'countdown') {
      this.countdownTimer -= rawDt;
      const cInt = Math.ceil(this.countdownTimer);
      if (cInt !== this.lastCountdownInt && cInt > 0) {
        this.lastCountdownInt = cInt;
        this.audio.playCountdown(false);
      }
      if (this.countdownTimer <= 0) {
        this.phase = 'playing';
        this.audio.playCountdown(true);
      }
      const showGate = this.onlineActive
        ? true
        : this.mpActive
        ? this.mpConfig.mode === 'distance'
        : this.save.gameMode === 'timeattack';
      const gateZ = this.onlineActive
        ? -(ONLINE_TARGET_DISTANCE_M - this.distanceM)
        : this.mpActive && this.mpConfig.mode === 'distance'
        ? -(this.mpConfig.targetDistanceM - this.distanceM)
        : this.checkpointZ;
      this.world.update(rawDt, this.speedMps, showGate, gateZ);
      if (this.mpActive) {
        if (this.mpClient.role === 'host') {
          this.mpTrafficSendAccum += rawDt;
          if (this.mpTrafficSendAccum >= 0.1) {
            this.mpTrafficSendAccum = 0;
            this.sendMpTrafficSnapshot();
          }
        } else {
          this.traffic.stepWorldClient(0, this.distanceM);
        }
      }
      this.updateOpponentCarVisual(rawDt);
      this.updateOnlineRivalCarsVisual(rawDt);
      this.updateCarVisuals(rawDt, 0, false, carSpec.interiorAccent);
      this.updateCamera(rawDt, stats.topSpeedKmh);
      this.emitHudThrottled(rawDt);
      this.renderFrame();
      return;
    }

    if (this.phase === 'gameover') {
      this.speedMps = Math.max(0, this.speedMps - rawDt * 24);
      this.world.update(rawDt, this.speedMps, false, 0);
      this.traffic.update(rawDt, this.speedMps, this.save.trafficMode, 0.2);
      if (this.onlineActive) {
        this.onlineRoom.tickRace(rawDt, {
          x: this.playerX,
          distanceM: this.distanceM,
          speedKmh: 0,
          score: Math.floor(this.score),
          braking: false,
          nitro: false,
          crashed: this.onlineMyCrashed,
          finished: this.onlineMyFinished,
          finishTimeSec: this.onlineMyFinishTimeSec,
          lossTimeSec: this.onlineLossTimeSec,
        });
        this.emitHudThrottled(rawDt * 0.25);
      }
      this.updateParticles(rawDt, this.speedMps);
      this.cameraShake = Math.max(0, this.cameraShake - rawDt * 2.2);
      this.updateCamera(rawDt, stats.topSpeedKmh);
      this.audio.updateContinuous({
        active: false,
        rpmRatio: 0,
        gear: 1,
        pitchFactor: carSpec.enginePitch,
        throttle: 0,
        nitro: false,
        drifting: false,
        rain: this.getActiveTheme() === 'night',
        horn: false,
        slowMo: false,
      });
      this.renderFrame();
      return;
    }

    // ================ PLAYING STATE ================
    const focusHeld = !this.mpActive && !this.onlineActive && (this.keys.has('KeyQ') || this.touch.focus);
    this.isFocusActive = focusHeld && this.focus > 0.04;
    if (this.isFocusActive) {
      this.focus = Math.max(0, this.focus - rawDt * 0.38);
    } else {
      this.focus = Math.min(1, this.focus + rawDt * 0.055);
    }

    const timeScale = this.mpActive || this.onlineActive ? 1.0 : (this.isFocusActive ? 0.44 : 1.0);
    const dt = rawDt * timeScale;
    this.elapsedRun += dt;

    // While waiting on the 10P online accident Resume/Leave prompt, keep the ENTIRE race running live!
    if (this.onlineActive && this.onlineCrashPending) {
      this.speedMps = 0;
      this.playerVx = 0;
      this.world.update(rawDt, 0, ONLINE_TARGET_DISTANCE_M - this.distanceM < 300, -(ONLINE_TARGET_DISTANCE_M - this.distanceM));
      this.traffic.update(rawDt, 0, this.save.trafficMode, Math.min(1, this.elapsedRun / 140));
      this.updateOnlineRivalCarsVisual(rawDt);
      this.updateParticles(rawDt, 0);
      const currentLoss = Math.max(0, (performance.now() - this.onlineCrashStartMs) / 1000);
      this.onlineRoom.tickRace(rawDt, {
        x: this.playerX,
        distanceM: this.distanceM,
        speedKmh: 0,
        score: Math.floor(this.score),
        braking: true,
        nitro: false,
        crashed: true,
        finished: false,
        finishTimeSec: 0,
        lossTimeSec: this.onlineLossTimeSec + currentLoss,
      });
      this.updateCarVisuals(rawDt, 1, false, carSpec.interiorAccent, 0.16, 1);
      this.updateCamera(rawDt, stats.topSpeedKmh);
      this.audio.updateContinuous({
        active: false,
        rpmRatio: 0,
        gear: 1,
        pitchFactor: carSpec.enginePitch,
        throttle: 0,
        nitro: false,
        drifting: false,
        rain: this.getActiveTheme() === 'night',
        horn: false,
        slowMo: false,
      });
      this.emitHudThrottled(rawDt);
      this.renderFrame();
      return;
    }

    // Gather inputs
    const steerInput =
      (this.keys.has('ArrowLeft') || this.keys.has('KeyA') || this.touch.left ? -1 : 0) +
      (this.keys.has('ArrowRight') || this.keys.has('KeyD') || this.touch.right ? 1 : 0);
    const gasInput = this.keys.has('ArrowUp') || this.keys.has('KeyW') || this.touch.gas ? 1 : 0;
    const brakeInput = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.keys.has('Space') || this.touch.brake ? 1 : 0;
    const nitroInput = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyN') || this.keys.has('KeyE') || this.touch.nitro;
    const driftInput = this.touch.drift;
    const hornInput = this.keys.has('KeyH') || this.touch.horn;

    if (this.hornCooldown > 0) this.hornCooldown -= rawDt;
    if (this.bumpCooldown > 0) this.bumpCooldown -= rawDt;
    if (this.mpBumpCooldown > 0) this.mpBumpCooldown -= rawDt;
    if (this.mpTrafficHitCooldown > 0) this.mpTrafficHitCooldown -= rawDt;
    if (this.mpHitCalloutCooldown > 0) this.mpHitCalloutCooldown -= rawDt;
    if (this.highBeamFlashTimer > 0) {
      this.highBeamFlashTimer -= rawDt;
      if (this.highBeamFlashTimer <= 0) this.updateHeadlightIntensity();
    }

    // Secret Play with Friends boost: hold Shift + Enter + Delete (or Backspace on Mac) for 5s -> +50 km/h for 2 min
    if (this.mpActive) {
      const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const enterHeld = this.keys.has('Enter') || this.keys.has('NumpadEnter');
      const deleteHeld = this.keys.has('Delete') || this.keys.has('Backspace');
      if (shiftHeld && enterHeld && deleteHeld) {
        this.mpSecretHoldSec += rawDt;
        if (this.mpSecretHoldSec >= 5) {
          this.mpSecretHoldSec = 0;
          this.mpSecretBoostTimer = 120;
        }
      } else {
        this.mpSecretHoldSec = 0;
      }
      if (this.mpSecretBoostTimer > 0) {
        this.mpSecretBoostTimer = Math.max(0, this.mpSecretBoostTimer - rawDt);
      }
    } else {
      this.mpSecretHoldSec = 0;
      this.mpSecretBoostTimer = 0;
    }

    // Speed & Nitro physics
    this.isNitroActive = nitroInput && this.nitro > 0.05 && this.speedMps > 10;
    const secretBonusMps = this.mpActive && this.mpSecretBoostTimer > 0 ? 50 / 3.6 : 0;
    const maxSpeedMps = stats.topSpeedKmh / 3.6 + secretBonusMps;
    const activeMaxSpeed = this.isNitroActive ? maxSpeedMps + NITRO_BONUS_MPS : maxSpeedMps;

    if (this.isNitroActive) {
      this.nitro = Math.max(0, this.nitro - rawDt * (0.28 / stats.nitroCapacity));
    } else {
      this.nitro = Math.min(1, this.nitro + rawDt * 0.04);
    }

    // Natural smooth coast / acceleration (always feels responsive like an arcade sim!)
    if (brakeInput > 0) {
      this.speedMps -= stats.braking * dt;
    } else if (gasInput > 0) {
      const speedRatio = this.speedMps / Math.max(1, maxSpeedMps);
      const accelCurve = Math.max(0.28, 1 - speedRatio * 0.72);
      this.speedMps += stats.accel * accelCurve * dt * (this.isNitroActive ? 1.38 : 1);
    } else if (this.isNitroActive) {
      this.speedMps += stats.nitroPower * 0.65 * dt;
    } else {
      // Gentle engine braking drag
      this.speedMps -= Math.max(3.5, this.speedMps * 0.11) * dt;
    }

    // Keep slight forward flow when in highway cruise unless actively braking hard
    const minCruise = brakeInput > 0 ? 4 : 12;
    this.speedMps = THREE.MathUtils.clamp(this.speedMps, minCruise, activeMaxSpeed);

    // Speed-sensitive SILKY steering (zero twitchiness, zero vibration!)
    const speedKmh = this.speedMps * 3.6;
    const speedDamp = 1 - Math.min(0.42, speedKmh / 540);
    const driftBoost = driftInput && speedKmh > 75 && Math.abs(steerInput) > 0 ? 1.38 : 1.0;

    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, steerInput, Math.min(1, rawDt * (driftInput ? 8.5 : 7.8)));
    const targetVx = this.steerAngle * 10.6 * stats.handling * speedDamp * driftBoost;
    this.playerVx = THREE.MathUtils.lerp(this.playerVx, targetVx, Math.min(1, rawDt * (driftInput ? 5.2 : 7.6)));
    this.playerX += this.playerVx * dt;

    // Guardrail soft bounce (keeps player on highway with spark juice!)
    const halfCar = carSpec.width * 0.5;
    const roadLimit = ROAD_WIDTH * 0.5 - halfCar - 0.16;
    if (Math.abs(this.playerX) > roadLimit) {
      const side = Math.sign(this.playerX);
      this.playerX = side * roadLimit;
      this.playerVx = -side * Math.abs(this.playerVx) * 0.25;
      this.speedMps = Math.max(12, this.speedMps * 0.94);
      this.cameraShake = Math.max(this.cameraShake, 0.22);
      for (let i = 0; i < 4; i++) {
        this.spawnParticle('spark', side * (ROAD_WIDTH * 0.5 - 0.1), 0.55, 0.6, -side * (2 + Math.random() * 4), 1.5 + Math.random() * 3, -4);
      }
    }

    // Drift detection & tire smoke
    this.isDrifting = driftInput && speedKmh > 80 && Math.abs(this.playerVx) > 2.6;
    this.driftFactor = THREE.MathUtils.lerp(this.driftFactor, this.isDrifting ? 1 : 0, Math.min(1, rawDt * 8));
    if (this.isDrifting) {
      this.driftScoreLive += Math.round(dt * speedKmh * 1.4);
      this.nitro = Math.min(1, this.nitro + dt * 0.08);
      this.smokeTimer -= rawDt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.045;
        this.spawnParticle('smoke', this.playerX - halfCar * 0.85, 0.22, 1.4, (Math.random() - 0.5) * 1.2, 0.45, 2);
        this.spawnParticle('smoke', this.playerX + halfCar * 0.85, 0.22, 1.4, (Math.random() - 0.5) * 1.2, 0.45, 2);
      }
    } else if (this.driftScoreLive > 40) {
      this.addScore(this.driftScoreLive);
      this.cashEarned += Math.round(this.driftScoreLive * 0.15);
      this.emitCallout(`DRIFT +${this.driftScoreLive}`, 'CLEAN SLIDE', 'drift');
      this.driftScoreLive = 0;
    } else {
      this.driftScoreLive = 0;
    }

    // Visual yaw/roll/pitch (silky damped suspension, zero jitter!)
    this.yawVisual = THREE.MathUtils.lerp(this.yawVisual, -this.playerVx * 0.011 - this.steerAngle * this.driftFactor * 0.14, Math.min(1, rawDt * 7.5));
    this.rollVisual = THREE.MathUtils.lerp(this.rollVisual, -this.playerVx * 0.0042, Math.min(1, rawDt * 6.5));
    const targetPitch = this.isNitroActive ? -0.018 : brakeInput > 0 ? 0.022 : gasInput > 0 ? -0.01 : 0;
    this.pitchVisual = THREE.MathUtils.lerp(this.pitchVisual, targetPitch, Math.min(1, rawDt * 5.2));

    // Distance & Score tick
    const distStep = this.speedMps * dt;
    this.distanceM += distStep;
    this.score += distStep * (speedKmh > 120 ? 1.5 : 0.75);

    // Endless Heart / Life system: +1 heart for every 5 km driven (personal solo Endless only)
    if (!this.mpActive && !this.onlineActive && this.save.gameMode === 'endless') {
      this.save.lifeProgressM += distStep;
      if (this.save.lifeProgressM >= HEART_DISTANCE_STEP_M) {
        const gained = Math.floor(this.save.lifeProgressM / HEART_DISTANCE_STEP_M);
        this.save.lifeProgressM -= gained * HEART_DISTANCE_STEP_M;
        this.save.lives += gained;
        this.heartsEarnedRun += gained;
        this.persist();
        this.audio.playCheckpoint();
        this.emitCallout(
          gained === 1 ? '♥ +1 LIFE!' : `♥ +${gained} LIVES!`,
          '5 KM DRIVING BONUS',
          'checkpoint'
        );
      }
    }

    // Wrong-way bonus (Two-way mode, left 2 lanes)
    this.isWrongWay = this.save.trafficMode === 'twoway' && this.playerX < -0.15 && speedKmh > 75;
    if (this.isWrongWay) {
      this.wrongWayTimer += dt;
      this.score += distStep * 2.2;
      this.nitro = Math.min(1, this.nitro + dt * 0.06);
    } else {
      this.wrongWayTimer = 0;
    }

    // Combo decay
    if (this.combo > 0) {
      this.comboTimer -= dt * 0.24;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.nearMissStreak = 0;
        this.comboTimer = 0;
      }
    }

    // Time Attack / Multiplayer match modes
    const difficulty = Math.min(1, this.elapsedRun / 140);
    let showFinishOrCheckpoint = false;
    let gateZ = this.checkpointZ;

    if (this.onlineActive) {
      const remaining = ONLINE_TARGET_DISTANCE_M - this.distanceM;
      showFinishOrCheckpoint = remaining < 300;
      gateZ = -remaining;
      if (remaining <= 0 && !this.onlineMyFinished) {
        this.onlineMyFinished = true;
        this.onlineMyFinishTimeSec = this.elapsedRun;
        this.distanceM = ONLINE_TARGET_DISTANCE_M;
        this.onlineRoom.status = 'finished';
        this.audio.playCheckpoint();
        this.onlineRoom.tickRace(rawDt, {
          x: this.playerX,
          distanceM: this.distanceM,
          speedKmh: 0,
          score: Math.floor(this.score),
          braking: false,
          nitro: false,
          crashed: false,
          finished: true,
          finishTimeSec: this.onlineMyFinishTimeSec,
          lossTimeSec: this.onlineLossTimeSec,
        });
        this.endRun(`FINISHED 20 KM IN ${this.onlineMyFinishTimeSec.toFixed(1)}s`);
        return;
      }
    } else if (this.mpActive) {
      if (this.mpConfig.mode === 'timer') {
        this.timeRemaining -= rawDt;
        if (this.timeRemaining <= 0) {
          this.timeRemaining = 0;
          const diff = this.distanceM - this.mpOppDist;
          if (Math.abs(diff) > 1.5) {
            this.finishMpMatch(diff > 0 ? 'win' : 'lose', diff > 0 ? 'TIME UP • YOU LEAD!' : 'TIME UP • RIVAL LED');
          } else if (Math.floor(this.score) !== this.mpOppScore) {
            this.finishMpMatch(this.score > this.mpOppScore ? 'win' : 'lose', 'TIME UP • SCORE TIEBREAK');
          } else {
            this.finishMpMatch('draw', 'TIME UP • DRAW!');
          }
          return;
        }
      } else if (this.mpConfig.mode === 'distance') {
        const remaining = this.mpConfig.targetDistanceM - this.distanceM;
        showFinishOrCheckpoint = remaining < 260;
        gateZ = -remaining;
        if (remaining <= 0 && !this.mpMyFinished) {
          this.mpMyFinished = true;
          this.mpMyFinishTimeSec = this.elapsedRun;
          this.audio.playCheckpoint();
          this.finishMpMatch('win', `FINISHED IN ${this.mpMyFinishTimeSec.toFixed(1)}s!`);
          return;
        }
      }
    } else if (this.save.gameMode === 'timeattack') {
      this.timeRemaining -= rawDt;
      this.checkpointZ += distStep;
      showFinishOrCheckpoint = true;
      gateZ = this.checkpointZ;
      if (this.checkpointZ >= 0) {
        this.checkpointsHit += 1;
        this.timeRemaining += 22;
        this.checkpointZ = -480 - this.checkpointsHit * 35;
        this.cashEarned += 180;
        this.addScore(400);
        this.audio.playCheckpoint();
        this.emitCallout('CHECKPOINT!', '+22s  +$180', 'checkpoint');
      }
      if (this.timeRemaining <= 0) {
        this.endRun('TIME UP');
      }
    }

    // Update World, Traffic, Opponent & Particles
    const activeBiome = this.world.update(dt, this.speedMps, showFinishOrCheckpoint, gateZ, this.distanceM);
    if (activeBiome !== this.lastBiome) {
      this.lastBiome = activeBiome;
      if (activeBiome === 'jungle') {
        this.emitCallout('EMERALD SAFARI!', 'GIRAFFES • HIPPOS • ELEPHANTS', 'yield');
      } else {
        this.emitCallout('BREEZEWAY RIDGE', 'BACK TO THE WINDMILLS', 'checkpoint');
      }
    }
    if (this.mpActive) {
      if (this.mpClient.role === 'host') {
        this.traffic.stepWorldHost(dt, this.getMpPlayerDistances(), this.mpConfig.trafficMode, difficulty, this.distanceM);
        this.mpTrafficSendAccum += rawDt;
        if (this.mpTrafficSendAccum >= 0.1) {
          this.mpTrafficSendAccum = 0;
          this.sendMpTrafficSnapshot();
        }
      } else {
        this.traffic.stepWorldClient(dt, this.distanceM);
      }
    } else {
      this.traffic.update(dt, this.speedMps, this.save.trafficMode, difficulty, this.distanceM);
    }
    this.updateOpponentCarVisual(rawDt);
    this.updateOnlineRivalCarsVisual(rawDt);
    this.updateParticles(dt, this.speedMps);

    // Adaptive broadcast rate: ~20 Hz for 2–4 players, ~12 Hz for 5–10 players
    if (this.mpActive) {
      const mpInterval = this.mpPlayers.size <= 4 ? 0.05 : 0.083;
      this.mpSendAccum += rawDt;
      if (this.mpSendAccum >= mpInterval) {
        this.mpSendAccum = 0;
        this.sendMpState(brakeInput);
      }
    } else if (this.onlineActive) {
      this.onlineRoom.tickRace(rawDt, {
        x: this.playerX,
        distanceM: this.distanceM,
        speedKmh: this.speedMps * 3.6,
        score: Math.floor(this.score),
        braking: brakeInput > 0,
        nitro: this.isNitroActive,
        crashed: this.onlineMyCrashed,
        finished: this.onlineMyFinished,
        finishTimeSec: this.onlineMyFinishTimeSec,
        lossTimeSec: this.onlineLossTimeSec,
      });
    }

    // Collision & Near-Miss Detection
    this.checkTrafficInteractions(carSpec, speedKmh);
    if (this.mpActive && this.phase === 'playing') {
      this.checkPlayerCarCollisions(carSpec, brakeInput);
    }

    // Visuals, Gauges, Camera & Audio
    const rpmData = this.computeRpmAndGear(speedKmh);
    this.updateCarVisuals(rawDt, brakeInput, this.isNitroActive, carSpec.interiorAccent, rpmData.rpmRatio, rpmData.gear);
    this.updateCamera(rawDt, stats.topSpeedKmh);

    this.audio.updateContinuous({
      active: true,
      rpmRatio: rpmData.rpmRatio,
      gear: rpmData.gear,
      pitchFactor: carSpec.enginePitch,
      throttle: gasInput,
      nitro: this.isNitroActive,
      drifting: this.isDrifting,
      rain: this.getActiveTheme() === 'night',
      horn: hornInput,
      slowMo: this.isFocusActive,
      carId: carSpec.id,
    });

    this.emitHudThrottled(rawDt);
    this.renderFrame();
  };

  private checkTrafficInteractions(carSpec: { width: number; length: number }, speedKmh: number): void {
    const pHalfW = carSpec.width * 0.44;
    const pHalfL = carSpec.length * 0.45;

    for (const t of this.traffic.cars) {
      if (t.flying) continue;
      const tHalfW = t.width * 0.46;
      const tHalfL = t.length * 0.46;

      const dx = Math.abs(this.playerX - t.x);
      const dz = Math.abs(t.z);

      // Actual collision
      if (dx < pHalfW + tHalfW && dz < pHalfL + tHalfL) {
        // Funny Easter Egg: hitting a Rickshaw above 100 km/h launches it spinning into the sky until it vanishes!
        if (t.kind === 'rickshaw' && speedKmh > 100) {
          const pushDir = Math.sign(t.x - this.playerX) || (Math.random() > 0.5 ? 1 : -1);
          this.traffic.launchRickshaw(t, pushDir, this.speedMps);
          if (this.mpActive) {
            if (t.id !== undefined) {
              this.mpClient.send({ type: 'traffic-launch', carId: t.id, playerSpeedMps: this.speedMps });
            }
            this.sendMpState(0);
          } else {
            this.speedMps = Math.max(18, this.speedMps * 0.88);
          }
          this.cameraShake = Math.max(this.cameraShake, 0.45);
          this.addScore(300);
          this.cashEarned += 50;
          this.audio.playCrash();
          for (let i = 0; i < 20; i++) {
            this.spawnParticle(
              'spark',
              t.x,
              0.9,
              t.z,
              (Math.random() - 0.5) * 16,
              3 + Math.random() * 8,
              (Math.random() - 0.5) * 12
            );
          }
          this.emitCallout('FLYING RICKSHAW! 🚀', '+300  +$50', 'insane');
          continue;
        }

        // Play with Friends: hitting any non-player vehicle NEVER eliminates/closes/restarts —
        // cleanly separate the cars. Rickshaw hits have NO speed penalty; other traffic resets to base speed.
        if (this.mpActive) {
          const isRickshaw = t.kind === 'rickshaw';
          const roadLimit = ROAD_WIDTH * 0.5 - carSpec.width * 0.5 - 0.16;
          const push = Math.sign(this.playerX - t.x) || (this.playerX > 0 ? -1 : 1);
          const overlapX = pHalfW + tHalfW - dx;
          this.playerX = THREE.MathUtils.clamp(
            this.playerX + push * Math.min(0.85, overlapX + 0.12),
            -roadLimit,
            roadLimit
          );
          this.playerVx = push * 4.8;
          // Separate player longitudinally instead of mutating shared world traffic position
          if (Math.abs(this.playerX - t.x) < (pHalfW + tHalfW) * 0.92) {
            const overlapZ = pHalfL + tHalfL - dz;
            if (t.z <= 0) {
              this.distanceM = Math.max(0, this.distanceM - (overlapZ + 0.08));
            } else {
              this.distanceM += overlapZ + 0.08;
            }
          }
          if (!isRickshaw) {
            this.speedMps = Math.min(this.speedMps, MP_BASE_SPEED_MPS);
            this.combo = 0;
            this.nearMissStreak = 0;
            this.comboTimer = 0;
            this.isNitroActive = false;
          }
          this.cameraShake = Math.max(this.cameraShake, isRickshaw ? 0.25 : speedKmh > 150 ? 0.65 : 0.38);
          if (this.mpTrafficHitCooldown <= 0) {
            this.mpTrafficHitCooldown = 0.45;
            this.audio.playCrash();
            for (let i = 0; i < (isRickshaw ? 10 : 16); i++) {
              this.spawnParticle(
                'spark',
                (this.playerX + t.x) * 0.5,
                0.7,
                t.z * 0.5,
                (Math.random() - 0.5) * 14,
                2 + Math.random() * 6,
                (Math.random() - 0.5) * 10
              );
            }
            if (!isRickshaw && this.mpHitCalloutCooldown <= 0) {
              this.mpHitCalloutCooldown = 1.1;
              this.emitCallout('CRASH!', `BASE SPEED • ${Math.round(MP_BASE_SPEED_MPS * 3.6)} KM/H`, 'insane');
            }
            this.sendMpState(0);
          }
          return;
        }

        if (speedKmh <= 150) {
          // Safe forgiving bump at/below 150 km/h — never game over!
          const push = Math.sign(this.playerX - t.x) || (this.playerX > 0 ? -1 : 1);
          const overlapX = pHalfW + tHalfW - dx;
          this.playerX += push * Math.min(0.65, overlapX + 0.08);
          this.playerVx = push * 7.5;
          this.speedMps = Math.max(12, this.speedMps * 0.68);
          this.cameraShake = Math.max(this.cameraShake, 0.35);
          if (this.bumpCooldown <= 0) {
            this.bumpCooldown = 0.45;
            this.audio.playCrash();
            for (let i = 0; i < 12; i++) {
              this.spawnParticle(
                'spark',
                (this.playerX + t.x) * 0.5,
                0.7,
                t.z * 0.5,
                (Math.random() - 0.5) * 12,
                2 + Math.random() * 5,
                (Math.random() - 0.5) * 10
              );
            }
          }
          // If still dead-center behind/in front, separate slightly along Z so cars don't stay locked together
          if (Math.abs(this.playerX - t.x) < (pHalfW + tHalfW) * 0.85) {
            t.z += t.z <= 0 ? -0.9 : 0.9;
          }
          return;
        }

        for (let i = 0; i < 18; i++) {
          this.spawnParticle(
            'spark',
            (this.playerX + t.x) * 0.5,
            0.7,
            t.z * 0.5,
            (Math.random() - 0.5) * 14,
            2 + Math.random() * 6,
            (Math.random() - 0.5) * 12
          );
        }
        this.audio.playCrash();
        if (this.onlineActive) {
          // Do NOT end the game — stay running while player chooses Leave or Resume!
          if (!this.onlineCrashPending) {
            this.clearInputs();
            this.onlineCrashPending = true;
            this.onlineMyCrashed = true;
            this.onlineCrashStartMs = performance.now();
            this.speedMps = 0;
            this.playerVx = 0;
            this.cameraShake = 0.95;
            this.onlineRoom.tickRace(0.016, {
              x: this.playerX,
              distanceM: this.distanceM,
              speedKmh: 0,
              score: Math.floor(this.score),
              braking: true,
              nitro: false,
              crashed: true,
              finished: false,
              finishTimeSec: 0,
              lossTimeSec: this.onlineLossTimeSec,
            });
            this.emitHud();
          }
        } else {
          this.endRun(t.oncoming ? 'HEAD-ON COLLISION' : 'HIGHWAY CRASH');
        }
        return;
      }

      // Near-miss reward check!
      if (!t.nearMissed && t.z > -1.2 && t.z < 5.5 && speedKmh >= 80) {
        const clearanceX = dx - (pHalfW + tHalfW);
        if (clearanceX > 0 && clearanceX < 1.55) {
          t.nearMissed = true;
          this.nearMisses += 1;
          this.nearMissStreak += 1;
          this.combo = Math.min(20, this.combo + 1);
          this.comboTimer = 1.0;
          if (this.combo > this.bestComboRun) this.bestComboRun = this.combo;

          const insane = clearanceX < 0.68 || t.oncoming || speedKmh > 210;
          const basePts = insane ? 280 : 150;
          const cash = 50;
          const streakBonus = this.nearMissStreak % 5 === 0 ? 100 : 0;
          this.addScore(basePts);
          this.cashEarned += cash + streakBonus;
          this.nitro = Math.min(1, this.nitro + (insane ? 0.24 : 0.14));
          this.focus = Math.min(1, this.focus + (insane ? 0.18 : 0.1));
          this.nearMissPunch = insane ? 0.55 : 0.3;
          this.cameraShake = Math.max(this.cameraShake, insane ? 0.08 : 0.03);

          this.audio.playNearMiss(this.combo, insane || streakBonus > 0);
          if (streakBonus > 0) {
            this.emitCallout(`STREAK x${this.nearMissStreak}!`, `+$${cash}  +$${streakBonus} BONUS`, 'combo');
          } else {
            const tag = this.combo > 1 ? `x${this.combo} COMBO • +$${cash}` : `+$${cash}`;
            this.emitCallout(insane ? 'INSANE CUT!' : 'NEAR MISS!', tag, insane ? 'insane' : 'near');
          }
        }
      }
    }
  }

  /**
   * Solid car-to-car physics between players in Play with Friends.
   * Uses MTV (Minimum Translation Vector) so cars physically touch, rub, bump-draft,
   * and push each other without ever passing through.
   */
  private checkPlayerCarCollisions(
    carSpec: { width: number; length: number },
    brakeInput: number
  ): void {
    const myHalfW = carSpec.width * 0.48;
    const myHalfL = carSpec.length * 0.48;
    const roadLimit = ROAD_WIDTH * 0.5 - carSpec.width * 0.5 - 0.16;

    for (const p of this.mpPlayers.values()) {
      if (p.isSelf) continue;
      const rivalSpec = getCarById(p.carId);
      const rHalfW = rivalSpec.width * 0.48;
      const rHalfL = rivalSpec.length * 0.48;
      const rivalPose = this.mpLatestPose.get(p.id) ?? { x: p.x, dist: p.distanceM };

      const dx = this.playerX - rivalPose.x;
      const dDist = this.distanceM - rivalPose.dist;
      const minX = myHalfW + rHalfW;
      const minZ = myHalfL + rHalfL;
      const overlapX = minX - Math.abs(dx);
      const overlapZ = minZ - Math.abs(dDist);

      if (overlapX <= 0 || overlapZ <= 0) continue;

      let bumpVx = 0;
      let bumpDist = 0;
      const bumpSpeedDelta = 0;
      let sparkX = (this.playerX + rivalPose.x) * 0.5;
      let sparkZ = (this.distanceM - rivalPose.dist) * 0.5;

      if (overlapX < overlapZ) {
        // Side-to-side rubbing / shunting (no speed penalty between players)
        const pushDir = dx > 0 ? 1 : dx < 0 ? -1 : this.playerX > 0 ? -1 : 1;
        const nextX = this.playerX + pushDir * (overlapX + 0.03);
        const clampedX = THREE.MathUtils.clamp(nextX, -roadLimit, roadLimit);
        const pinned = Math.abs(clampedX - nextX) > 0.02;

        this.playerX = clampedX;
        this.playerVx = pushDir * Math.max(Math.abs(this.playerVx) * 0.45, 5.2);
        this.rollVisual += -pushDir * 0.035;

        // If pinned tightly against a guardrail, add slight longitudinal separation so cars never fuse
        if (pinned) {
          const zDir = dDist >= 0 ? 1 : -1;
          this.distanceM = Math.max(0, this.distanceM + zDir * 0.18);
          bumpDist = -zDir * 0.18;
        }

        bumpVx = -pushDir * 5.6;
        sparkX = rivalPose.x + pushDir * rHalfW;
      } else {
        // Front / Rear bumper collision (no speed penalty between players)
        if (dDist <= 0) {
          this.distanceM = Math.max(0, this.distanceM - (overlapZ + 0.04));
          bumpDist = Math.min(0.6, overlapZ * 0.5 + 0.12);
          sparkZ = -myHalfL;
        } else {
          this.distanceM = Math.max(0, this.distanceM + (overlapZ + 0.04));
          bumpDist = -Math.min(0.6, overlapZ * 0.5 + 0.12);
          sparkZ = myHalfL;
        }
      }

      // Immediately reflect any longitudinal adjustment on rival slot to prevent 1-frame clipping
      const newRelZ = this.distanceM - rivalPose.dist;
      for (const slot of this.mpCarPool) {
        if (slot.rig.root.visible && Math.abs(slot.rig.root.position.x - rivalPose.x) < 0.05) {
          slot.rig.root.position.z = newRelZ;
          break;
        }
      }

      this.cameraShake = Math.max(this.cameraShake, 0.28);

      if (this.mpBumpCooldown <= 0) {
        this.mpBumpCooldown = 0.22;
        this.audio.playCrash();
        for (let i = 0; i < 10; i++) {
          this.spawnParticle(
            'spark',
            sparkX,
            0.7,
            sparkZ,
            (Math.random() - 0.5) * 11,
            1.8 + Math.random() * 4.5,
            (Math.random() - 0.5) * 9
          );
        }
        this.mpClient.sendTo(p.id, {
          type: 'bump',
          fromId: this.mpClient.playerId,
          targetId: p.id,
          pushVx: bumpVx,
          pushDist: bumpDist,
          speedDelta: bumpSpeedDelta,
        });
        this.sendMpState(brakeInput);
      }
    }
  }

  private computeRpmAndGear(speedKmh: number): { rpmRatio: number; gear: number } {
    const thresholds = [0, 52, 98, 148, 200, 258, 390];
    let gear = 1;
    for (let i = 1; i < thresholds.length - 1; i++) {
      if (speedKmh >= thresholds[i]) gear = i + 1;
    }
    const low = thresholds[gear - 1];
    const high = thresholds[gear];
    const rpmRatio = THREE.MathUtils.clamp((speedKmh - low) / Math.max(1, high - low), 0.16, 1);
    return { rpmRatio, gear };
  }

  private resetHoodBird(): void {
    this.hoodBirdPhase = 'waiting';
    this.hoodBirdTimer = 120; // 2 minutes between visits
    this.hoodBirdAnimTime = 0;
    this.hoodBirdFlutterTimer = 3.1;
    this.hoodBirdHopTimer = 2.6;
    if (this.playerCar?.hoodBird) {
      this.playerCar.hoodBird.group.visible = false;
    }
  }

  private getHoodBirdPerch(target: THREE.Vector3): THREE.Vector3 {
    // Sit neatly right on top of the left windshield wiper blade over the red hood edge
    const wiper = this.playerCar.wipers[0];
    if (!wiper) {
      return target.set(-0.22, 0.905, -0.94);
    }
    target.set(0.28, 0.011, 0);
    target.applyEuler(wiper.rotation);
    target.add(wiper.position);
    return target;
  }

  private evalQuadBezier(
    out: THREE.Vector3,
    t: number,
    p0x: number,
    p0y: number,
    p0z: number,
    p1x: number,
    p1y: number,
    p1z: number,
    p2x: number,
    p2y: number,
    p2z: number
  ): THREE.Vector3 {
    const it = 1 - t;
    out.set(
      it * it * p0x + 2 * it * t * p1x + t * t * p2x,
      it * it * p0y + 2 * it * t * p1y + t * t * p2y,
      it * it * p0z + 2 * it * t * p1z + t * t * p2z
    );
    return out;
  }

  private updateHoodBird(rawDt: number): void {
    const bird = this.playerCar.hoodBird;
    if (!bird) return;

    // Only advance the 2-minute visit timer during active cockpit driving
    if (this.phase === 'playing' && this.save.camera === 'cockpit') {
      this.hoodBirdAnimTime += rawDt;
      this.hoodBirdTimer -= rawDt;
    } else if (this.hoodBirdPhase === 'waiting') {
      bird.group.visible = false;
      return;
    }

    const perch = this.getHoodBirdPerch(this.hoodBirdPerchVec);
    const side = this.hoodBirdSide;

    if (this.hoodBirdPhase === 'waiting') {
      bird.group.visible = false;
      if (this.hoodBirdTimer <= 0) {
        // Pick a fresh random colorful bird species (avoid repeating same color back-to-back)
        let nextIdx = Math.floor(Math.random() * BIRD_PALETTES.length);
        if (nextIdx === this.hoodBirdPaletteIdx) {
          nextIdx = (nextIdx + 1) % BIRD_PALETTES.length;
        }
        this.hoodBirdPaletteIdx = nextIdx;
        bird.setPalette(BIRD_PALETTES[nextIdx]);
        this.hoodBirdSide = Math.random() > 0.5 ? 1 : -1;
        this.hoodBirdPhase = 'arriving';
        this.hoodBirdTimer = 1.35;
        this.hoodBirdFlutterTimer = 2.8 + Math.random() * 2.4;
        this.hoodBirdHopTimer = 2.2 + Math.random() * 2.5;
        bird.group.visible = true;
      }
      return;
    }

    // If Night Rain wipers sweep actively while bird visits, keep it gracefully departing instead of getting hit
    if (this.hoodBirdPhase === 'perched' && this.getActiveTheme() === 'night' && this.save.wipersAuto) {
      this.hoodBirdPhase = 'departing';
      this.hoodBirdTimer = 1.2;
    }

    bird.group.visible = true;
    const tAnim = this.hoodBirdAnimTime;

    if (this.hoodBirdPhase === 'arriving') {
      const dur = 1.35;
      const p = THREE.MathUtils.clamp(1 - this.hoodBirdTimer / dur, 0, 1);
      const eased = 1 - Math.pow(1 - p, 2); // Smooth gentle landing deceleration

      const startX = perch.x + side * 0.56;
      const startY = perch.y + 0.16;
      const startZ = perch.z - 0.14;
      const ctrlX = perch.x + side * 0.24;
      const ctrlY = perch.y + 0.11;
      const ctrlZ = perch.z - 0.04;

      this.evalQuadBezier(this.hoodBirdPosVec, eased, startX, startY, startZ, ctrlX, ctrlY, ctrlZ, perch.x, perch.y, perch.z);
      this.evalQuadBezier(
        this.hoodBirdNextVec,
        Math.min(1, eased + 0.04),
        startX,
        startY,
        startZ,
        ctrlX,
        ctrlY,
        ctrlZ,
        perch.x,
        perch.y,
        perch.z
      );

      bird.group.position.copy(this.hoodBirdPosVec);
      const dx = this.hoodBirdNextVec.x - this.hoodBirdPosVec.x;
      const dz = this.hoodBirdNextVec.z - this.hoodBirdPosVec.z;
      const targetYaw = Math.atan2(dx, dz);
      bird.group.rotation.set(0, p > 0.85 ? THREE.MathUtils.lerp(targetYaw, side * -0.58, (p - 0.85) / 0.15) : targetYaw, side * 0.16 * (1 - p));
      bird.setWingState('flying', tAnim * 26, 0.84 * (1 - p * 0.28));
      bird.headPivot.rotation.set(0, 0, 0);
      bird.tailPivot.rotation.x = 0.08;

      if (this.hoodBirdTimer <= 0) {
        this.hoodBirdPhase = 'perched';
        this.hoodBirdTimer = 10.0; // Stay perched for exactly 10 seconds!
      }
      return;
    }

    if (this.hoodBirdPhase === 'perched') {
      // Cute alive idle animation: gentle head tilts, look around, tiny hop, occasional wing flutter
      let hopY = 0;
      let hopX = 0;
      this.hoodBirdHopTimer -= rawDt;
      if (this.hoodBirdHopTimer < 0) {
        if (this.hoodBirdHopTimer > -0.24) {
          const hp = -this.hoodBirdHopTimer / 0.24;
          hopY = Math.sin(hp * Math.PI) * 0.018;
          hopX = Math.sin(hp * Math.PI) * side * 0.008;
        } else {
          this.hoodBirdHopTimer = 2.8 + Math.random() * 2.6;
        }
      }

      this.hoodBirdFlutterTimer -= rawDt;
      if (this.hoodBirdFlutterTimer < 0) {
        if (this.hoodBirdFlutterTimer > -0.42) {
          bird.setWingState('flying', tAnim * 24, 0.56);
        } else {
          this.hoodBirdFlutterTimer = 3.0 + Math.random() * 2.8;
          bird.setWingState('perched', 0);
        }
      } else {
        bird.setWingState('perched', 0);
      }

      // Face slightly sideways toward the driver so colorful breast, wing, eye & beak read adorably
      bird.group.position.set(perch.x + hopX, perch.y + hopY, perch.z);
      bird.group.rotation.set(0, side * -0.58 + Math.sin(tAnim * 0.85) * 0.14, 0);
      bird.headPivot.rotation.set(
        Math.sin(tAnim * 2.1) * 0.11,
        Math.sin(tAnim * 1.4) * 0.42,
        Math.sin(tAnim * 1.7) * 0.18
      );
      bird.tailPivot.rotation.x = 0.22 + Math.sin(tAnim * 3.8) * 0.11;

      if (this.hoodBirdTimer <= 0) {
        this.hoodBirdPhase = 'departing';
        this.hoodBirdTimer = 1.45;
      }
      return;
    }

    // Departing: brisk joyful upward flap curving off to the side clear of the road!
    const dur = 1.45;
    const p = THREE.MathUtils.clamp(1 - this.hoodBirdTimer / dur, 0, 1);
    const eased = p * p;

    const ctrlX = perch.x + side * 0.26;
    const ctrlY = perch.y + 0.14;
    const ctrlZ = perch.z - 0.08;
    const endX = perch.x + side * 0.64;
    const endY = perch.y + 0.24;
    const endZ = perch.z - 0.24;

    this.evalQuadBezier(this.hoodBirdPosVec, eased, perch.x, perch.y, perch.z, ctrlX, ctrlY, ctrlZ, endX, endY, endZ);
    this.evalQuadBezier(
      this.hoodBirdNextVec,
      Math.min(1, eased + 0.05),
      perch.x,
      perch.y,
      perch.z,
      ctrlX,
      ctrlY,
      ctrlZ,
      endX,
      endY,
      endZ
    );

    bird.group.position.copy(this.hoodBirdPosVec);
    const dx = this.hoodBirdNextVec.x - this.hoodBirdPosVec.x;
    const dz = this.hoodBirdNextVec.z - this.hoodBirdPosVec.z;
    bird.group.rotation.set(-0.18 * p, Math.atan2(dx, dz), side * -0.2 * p);
    bird.setWingState('flying', tAnim * 27, 0.88);
    bird.headPivot.rotation.set(0, 0, 0);
    bird.tailPivot.rotation.x = 0.06;

    if (this.hoodBirdTimer <= 0) {
      this.resetHoodBird();
    }
  }

  private updateCarVisuals(
    rawDt: number,
    brakeInput: number,
    nitroActive: boolean,
    accent: string,
    rpmRatio = 0.25,
    gear = 1
  ): void {
    this.playerCar.root.position.set(this.playerX, 0, 0);
    this.playerCar.root.rotation.set(this.pitchVisual, this.yawVisual, this.rollVisual);

    // Steering wheel rotation (feels super tactile!)
    this.playerCar.steeringWheel.rotation.z = -this.steerAngle * 0.95;

    // Front wheel steer & spin
    for (const pivot of this.playerCar.frontWheelPivots) {
      pivot.rotation.y = -this.steerAngle * 0.34;
    }
    const spin = this.speedMps * rawDt * 2.9;
    for (const w of this.playerCar.wheels) {
      w.rotation.x -= spin;
    }

    // Brake lights
    for (const bm of this.playerCar.brakeLights) {
      bm.emissiveIntensity = brakeInput > 0 ? 4.2 : 1.7;
    }

    // Nitro exhaust flames
    for (const flame of this.playerCar.nitroFlames) {
      flame.visible = nitroActive;
      if (nitroActive) {
        const flicker = 0.8 + Math.random() * 0.55;
        flame.scale.set(1, 1, flicker);
        (flame.material as THREE.MeshBasicMaterial).color.set(Math.random() > 0.35 ? '#38bdf8' : '#fef08a');
      }
    }

    // Windshield wipers sweep in Night Rain!
    const wipersOn = this.getActiveTheme() === 'night' && this.save.wipersAuto;
    if (wipersOn) {
      this.wiperPhase += rawDt * 3.8;
      const sweep = (Math.sin(this.wiperPhase) * 0.5 + 0.5) * 1.45;
      for (const wiper of this.playerCar.wipers) {
        wiper.rotation.z = 0.06 + sweep;
      }
    } else {
      for (const wiper of this.playerCar.wipers) {
        wiper.rotation.z = THREE.MathUtils.lerp(wiper.rotation.z, 0.06, Math.min(1, rawDt * 6));
      }
    }

    // Show location-pin name tag above own car ONLY in multiplayer chase camera
    if (this.selfTagSprite && this.selfTagCanvas && this.selfTagTex) {
      const isMultiplayerRace =
        (this.mpActive || this.onlineActive) &&
        (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused' || this.phase === 'gameover');
      const showSelfPin = isMultiplayerRace && this.save.camera === 'chase';
      this.selfTagSprite.visible = showSelfPin;
      if (showSelfPin) {
        const isHost = this.mpActive && this.mpClient.role === 'host';
        const myName = this.getPlayerName();
        const mySub = isHost ? 'HOST • YOU' : 'YOU';
        const myPaint = this.getCurrentPaint();
        const crashed = this.mpMyCrashed || this.onlineMyCrashed;
        const key = `${myName}|${mySub}|${myPaint}|${crashed}`;
        if (key !== this.selfTagLastKey) {
          this.selfTagLastKey = key;
          const ctx = this.selfTagCanvas.getContext('2d')!;
          drawLocationPinTag(ctx, {
            name: myName,
            subtext: crashed ? 'CRASHED' : mySub,
            accentHex: myPaint,
            isHost,
            isSelf: true,
            crashed,
          });
          this.selfTagTex.needsUpdate = true;
        }
      }
    }

    // Update live dashboard CanvasTexture (~15 Hz) & cute hood-wiper bird visitor when in cockpit view
    if (this.playerCar.cockpitGroup.visible) {
      this.updateHoodBird(rawDt);
      this.gaugeAccum += rawDt;
      if (this.gaugeAccum >= 0.066) {
        this.gaugeAccum = 0;
        this.playerCar.updateGauges({
          speedKmh: this.speedMps * 3.6,
          rpmRatio,
          gear,
          nitro: this.nitro,
          focus: this.focus,
          highBeam: this.highBeamOn || this.highBeamFlashTimer > 0,
          isWrongWay: this.isWrongWay,
          combo: this.combo,
          accent,
          night: this.getActiveTheme() === 'night',
        });
      }
    }
  }

  private updateCamera(rawDt: number, topSpeedKmh: number): void {
    this.cameraShake = Math.max(0, this.cameraShake - rawDt * 2.4);
    this.nearMissPunch = Math.max(0, this.nearMissPunch - rawDt * 3.8);

    const speedRatio = THREE.MathUtils.clamp((this.speedMps * 3.6) / Math.max(100, topSpeedKmh), 0, 1.25);
    const inGlbCockpit = this.save.camera === 'cockpit' && this.playerCar.hasGlbInterior;
    const baseFov = inGlbCockpit ? 75 : this.save.camera === 'cockpit' ? 66 : this.save.camera === 'hood' ? 70 : 62;
    const targetFov = baseFov + speedRatio * 10 + (this.isNitroActive ? 7 : 0) + (this.isFocusActive ? -5 : 0) + this.nearMissPunch * 2.5;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, rawDt * 5.5));
    this.camera.updateProjectionMatrix();

    // Only apply micro-shake on real impacts/near-misses — ZERO continuous road buzz!
    const shakeX = this.cameraShake > 0.02 ? (Math.random() - 0.5) * this.cameraShake * 0.18 : 0;
    const shakeY = this.cameraShake > 0.02 ? (Math.random() - 0.5) * this.cameraShake * 0.14 : 0;
    // Ultra-gentle low-frequency suspension breathing (smooth 1.4 Hz feel)
    const susp = Math.sin(this.elapsedRun * 2.4) * 0.0022 * Math.min(1, speedRatio);

    if (this.save.camera === 'cockpit') {
      const local = this.playerCar.cockpitCameraLocal;
      this.camera.position.set(this.playerX + local.x + shakeX, local.y + susp + shakeY, local.z);
      this.camera.rotation.set(this.pitchVisual * 0.35, this.yawVisual * 0.22, this.rollVisual * 0.45);
    } else if (this.save.camera === 'hood') {
      const local = this.playerCar.hoodCameraLocal;
      this.camera.position.set(this.playerX + local.x + shakeX, local.y + susp + shakeY, local.z);
      this.camera.rotation.set(this.pitchVisual * 0.28 - 0.025, this.yawVisual * 0.18, this.rollVisual * 0.4);
    } else {
      const targetCamX = this.playerX * 0.88;
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, rawDt * 9)) + shakeX;
      this.camera.position.y = 2.6 + susp + shakeY;
      this.camera.position.z = 6.9 + (this.isNitroActive ? 0.5 : 0);
      this.camera.lookAt(this.playerX * 0.96, 1.05, -18);
    }
  }

  private renderFrame(): void {
    // Render DUAL LIVE MIRRORS (Top-Center Rearview + Left Side-View) for BOTH custom LHD cockpit
    // AND real GLB cockpit interiors (at 1/4 cadence so main camera keeps locked 60fps)!
    const isCockpitMode =
      this.save.camera === 'cockpit' &&
      (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused' || this.phase === 'gameover');
    if (isCockpitMode) {
      this.mirrorFrameTick = (this.mirrorFrameTick + 1) & 3;
      if (this.mirrorFrameTick === 0 || this.mirrorFrameTick === 2) {
        const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
        const prevCockpitVis = this.playerCar.cockpitGroup.visible;
        const prevBodyVis = this.playerCar.bodyGroup.visible;
        this.renderer.shadowMap.autoUpdate = false;
        this.playerCar.cockpitGroup.visible = false;
        this.playerCar.bodyGroup.visible = false;
        this.world.setBirdsVisible(false);

        if (this.mirrorFrameTick === 0) {
          this.mirrorCamera.position.set(this.playerX, 1.36, 0.25);
          this.mirrorCamera.lookAt(this.playerX, 1.38, 60);
          this.renderer.setRenderTarget(this.mirrorTarget);
          this.renderer.render(this.scene, this.mirrorCamera);
        } else {
          const driverSide = this.playerCar.cockpitCameraLocal.x > 0 ? 1 : -1;
          this.sideMirrorCamera.position.set(this.playerX + driverSide * 0.98, 1.0, -0.45);
          this.sideMirrorCamera.lookAt(this.playerX + driverSide * 1.35, 1.12, 62);
          this.renderer.setRenderTarget(this.sideMirrorTarget);
          this.renderer.render(this.scene, this.sideMirrorCamera);
        }

        this.renderer.setRenderTarget(null);
        this.world.setBirdsVisible(true);
        this.playerCar.cockpitGroup.visible = prevCockpitVis;
        this.playerCar.bodyGroup.visible = prevBodyVis;
        this.renderer.shadowMap.autoUpdate = prevShadowAuto;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  private emitHudThrottled(rawDt: number): void {
    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  public emitHud(): void {
    const carSpec = this.getCurrentCarSpec();
    const stats = getDerivedStats(carSpec, this.getCurrentUpgrades());
    const speedKmh = this.speedMps * 3.6;
    const { rpmRatio, gear } = this.computeRpmAndGear(speedKmh);

    this.callbacks.onHud({
      phase: this.phase,
      speedKmh,
      rpmRatio,
      gear,
      score: Math.floor(this.score),
      bestScore: this.save.bestScore,
      cashEarned: this.phase === 'gameover' ? this.totalRunCash : this.cashEarned,
      totalCash: this.save.cash,
      distanceM: Math.floor(this.distanceM),
      nearMisses: this.nearMisses,
      combo: this.combo,
      comboTimer: this.comboTimer,
      bestComboRun: this.bestComboRun,
      nitro: this.nitro,
      focus: this.focus,
      isFocusActive: this.isFocusActive,
      isNitroActive: this.isNitroActive,
      isWrongWay: this.isWrongWay,
      wrongWayTimer: this.wrongWayTimer,
      isDrifting: this.isDrifting,
      driftScoreLive: this.driftScoreLive,
      timeRemaining: Math.max(0, this.timeRemaining),
      checkpointsHit: this.checkpointsHit,
      theme: this.getActiveTheme(),
      camera: this.save.camera,
      trafficMode: this.save.trafficMode,
      gameMode: this.save.gameMode,
      muted: this.save.muted,
      countdownValue: Math.ceil(this.countdownTimer),
      highBeamOn: this.highBeamOn || this.highBeamFlashTimer > 0,
      hornActive: this.keys.has('KeyH') || this.touch.horn,
      wipersOn: this.getActiveTheme() === 'night' && this.save.wipersAuto,
      speedRatio: THREE.MathUtils.clamp(speedKmh / Math.max(100, stats.topSpeedKmh), 0, 1.25),
      crashReason: this.crashReason,
      reviveUsed: this.revivesUsed > 0,
      revivesUsed: this.revivesUsed,
      lives: this.save.lives,
      lifeProgressM: Math.floor(this.save.lifeProgressM),
      heartsEarnedRun: this.heartsEarnedRun,
      nextReviveCost: getReviveLifeCost(this.revivesUsed),
      nextChanceOrdinal: getChanceOrdinal(this.revivesUsed),
      isNewBest: this.isNewBest,
      selectedCarName: carSpec.name,
      playerName: this.getPlayerName(),
      mp: {
        active: this.mpActive,
        role: this.mpClient.role,
        roomCode: this.mpClient.roomCode,
        codeExpiresAt: this.mpClient.codeExpiresAt,
        codeRemainingSec: this.mpClient.getCodeRemainingSec(),
        codeExpired: this.mpClient.isCodeExpired(),
        status: this.mpStatus,
        statusMessage: this.mpStatusMessage,
        transport: this.mpTransport,
        config: { ...this.mpConfig },
        players: this.mpActive ? this.getSortedMpPlayers() : [],
        opponentConnected: this.mpOpponentConnected,
        opponentName: this.mpOppName,
        opponentCarId: this.mpOppCarId,
        opponentPaintHex: this.mpOppPaintHex,
        opponentX: this.mpOppXSmooth,
        opponentDistanceM: this.mpOppDistSmooth,
        opponentSpeedKmh: this.mpOppSpeedKmh,
        opponentScore: this.mpOppScore,
        opponentCrashed: this.mpOppCrashed,
        opponentFinished: this.mpOppFinished,
        myCrashed: this.mpMyCrashed,
        myFinished: this.mpMyFinished,
        targetDistanceM: this.mpConfig.targetDistanceM,
        result: this.mpResult,
        resultReason: this.mpResultReason,
        myRank: this.mpActive ? this.getMpMyRank() : 1,
        rematchRequested: this.mpRematchRequested,
        opponentRematchRequested: this.mpOppRematchRequested,
        voiceMicOn: this.mpActive && this.voice.isMicEnabled(),
        voiceError: this.mpActive ? this.voice.getError() : '',
        speakingIds: this.mpActive ? this.voice.getSpeakingIds() : [],
      } satisfies MpHudState,
      online: {
        active: this.onlineActive,
        roomId: this.onlineActive ? this.onlineRoom.roomId : '',
        status: this.onlineRoom.status,
        statusMessage: this.onlineRoom.statusMessage,
        lobbyCountdownSec: this.onlineRoom.lobbyCountdownSec,
        transport: this.onlineRoom.transport,
        targetDistanceM: ONLINE_TARGET_DISTANCE_M,
        racers: this.onlineActive ? this.onlineRoom.getSortedRacers() : [],
        myRank: this.onlineActive ? this.onlineRoom.getMyRank() : 1,
        totalRacers: this.onlineActive ? this.onlineRoom.racers.size : 0,
        chatMessages: this.onlineActive ? this.onlineRoom.chatMessages : [],
        scoreboardVisible: this.onlineActive && this.phase === 'gameover',
        crashPending: this.onlineActive && this.onlineCrashPending,
        crashCurrentLossSec: this.onlineActive && this.onlineCrashPending ? Math.max(0, (performance.now() - this.onlineCrashStartMs) / 1000) : 0,
        totalLossTimeSec: this.onlineLossTimeSec,
      } satisfies OnlineHudState,
    });
  }
}
