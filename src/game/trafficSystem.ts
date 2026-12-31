import * as THREE from 'three';
import { buildLoftedCarGeometry, sampleBodyAttachment, type CompiledProfile } from './carMath';
import { instantiateTrafficGlb } from './glbCarLoader';
import { LANE_CENTERS, type EnvironmentTheme, type TrafficMode } from './types';

export type TrafficKind = 'sedan' | 'suv' | 'coupe' | 'hatch' | 'truck' | 'bus' | 'rickshaw';

export const TRAFFIC_KINDS: readonly TrafficKind[] = ['sedan', 'suv', 'coupe', 'hatch', 'truck', 'bus', 'rickshaw'];

/**
 * Compact wire tuple for Play with Friends host-authoritative world-space traffic:
 * [id, kindIdx, colorIdx, lane, targetLane, x, distM, speedMps, baseSpeedMps, flags, blinkerTimer]
 * flags: bit 0 = oncoming, bit 1 = yieldingToPlayer, bits 2-3 = blinkerDir + 1
 */
export type TrafficSnapshotTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface TrafficCar {
  id?: number;
  color?: string;
  distM?: number;           // Absolute world distance along highway (shared world mode)
  netTargetDistM?: number;  // Smoothed network target distM (guest interpolation)
  netTargetX?: number;      // Smoothed network target X (guest interpolation)
  group: THREE.Group;
  kind: TrafficKind;
  lane: number;
  targetLane: number;
  x: number;
  z: number;
  speedMps: number;         // Magnitude of speed in its travel direction
  baseSpeedMps: number;
  oncoming: boolean;        // True = drives toward player (+Z) in left lanes
  width: number;
  length: number;
  height: number;
  wheels: THREE.Mesh[];
  blinkerLeft: THREE.MeshBasicMaterial;
  blinkerRight: THREE.MeshBasicMaterial;
  blinkerDir: -1 | 0 | 1;
  blinkerTimer: number;
  laneChangeCooldown: number;
  yieldingToPlayer: boolean;
  yieldRewarded: boolean;
  nearMissed: boolean;
  headGlows: THREE.Sprite[];
  tailGlows: THREE.Sprite[];
  flying?: boolean;
  flyTime?: number;
  flyDuration?: number;
  flyVx?: number;
  flyVy?: number;
  flyVz?: number;
  flyRotX?: number;
  flyRotY?: number;
  flyRotZ?: number;
  flyY?: number;
}

const VEHICLE_PALETTE = [
  '#f8fafc', '#cbd5e1', '#64748b', '#dc2626',
  '#2563eb', '#0284c7', '#16a34a', '#ca8a04', '#ea580c',
  '#7c3aed', '#be123c', '#0f766e',
];

// Strictly enforce traffic speed range: 60 km/h (lowest) to 80 km/h (highest)
const TRAFFIC_MIN_MPS = 60 / 3.6;
const TRAFFIC_MAX_MPS = 80 / 3.6;

const VEHICLE_SPECS: Record<TrafficKind, { w: number; l: number; h: number; minSpd: number; maxSpd: number }> = {
  sedan: { w: 1.86, l: 4.35, h: 1.42, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  hatch: { w: 1.78, l: 3.85, h: 1.45, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  coupe: { w: 1.9, l: 4.3, h: 1.28, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  suv: { w: 2.02, l: 4.75, h: 1.82, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  truck: { w: 2.38, l: 7.4, h: 3.15, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  bus: { w: 2.46, l: 9.8, h: 3.05, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
  rickshaw: { w: 1.28, l: 2.65, h: 1.88, minSpd: TRAFFIC_MIN_MPS, maxSpd: TRAFFIC_MAX_MPS },
};

export class TrafficSystem {
  public readonly cars: TrafficCar[] = [];
  private readonly group = new THREE.Group();
  private readonly loftCache = new Map<TrafficKind, { geometry: THREE.BufferGeometry; profile: CompiledProfile }>();
  private readonly sharedGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#0b1426',
    roughness: 0.06,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });
  private spawnTimer = 0.6;
  private globalLaneChangeTimer = 15.0; // Strictly 1 AI lane change per 15s (0-10km), then 1 per 10s!
  private isNight = false;
  private blinkerPhase = 0;
  private rng: (() => number) | null = null;
  private nextWorldCarId = 1;
  private lastNetSeq = -1;
  private truckCabGeo!: THREE.BufferGeometry;
  private truckFairingGeo!: THREE.BufferGeometry;
  private truckCargoGeo!: THREE.BufferGeometry;
  private busBodyGeo!: THREE.BufferGeometry;
  private busAcPodGeo!: THREE.BufferGeometry;
  private rickshawHoodTex!: THREE.CanvasTexture;
  private rickshawArtTex!: THREE.CanvasTexture;
  private lungiTex!: THREE.CanvasTexture;
  private gamchaTex!: THREE.CanvasTexture;
  private plateTex!: THREE.CanvasTexture;
  private twinkleTex!: THREE.CanvasTexture;
  private readonly twinkles: { sprite: THREE.Sprite; age: number; duration: number; baseScale: number }[] = [];

  private rand(): number {
    return this.rng ? this.rng() : Math.random();
  }

  public setSeed(seed: number | null): void {
    if (seed === null) {
      this.rng = null;
      return;
    }
    let a = seed >>> 0;
    this.rng = () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  constructor(private readonly scene: THREE.Scene, private readonly glowSprite: THREE.Texture) {
    this.scene.add(this.group);
    // Precompute cached calculus-lofted geometries for passenger traffic classes
    for (const kind of ['sedan', 'hatch', 'coupe', 'suv'] as const) {
      const spec = VEHICLE_SPECS[kind];
      const wheelR = kind === 'suv' ? 0.39 : 0.33;
      this.loftCache.set(
        kind,
        buildLoftedCarGeometry({
          length: spec.l,
          width: spec.w,
          height: spec.h,
          bodyStyle: kind,
          uSegments: 26,
          vSegments: 24,
          multiMaterial: true,
          wheelRadius: wheelR,
        })
      );
    }
    this.buildCommercialGeometries();
    this.buildRickshawTextures();
  }

  private buildRickshawTextures(): void {
    // 1. Vibrant crimson canopy with golden 8-petal floral pattern & scalloped border
    const hCanvas = document.createElement('canvas');
    hCanvas.width = 512;
    hCanvas.height = 512;
    const hCtx = hCanvas.getContext('2d')!;
    hCtx.fillStyle = '#991b22';
    hCtx.fillRect(0, 0, 512, 512);

    const drawFlower = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, petalColor: string, centerColor: string) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = petalColor;
      for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 8);
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.58, r * 0.3, r * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = centerColor;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const cx = 64 + gx * 128 + (gy % 2 === 1 ? 32 : 0);
        const cy = 64 + gy * 128;
        drawFlower(hCtx, cx % 512, cy, 42, '#fde047', '#f59e0b');
        drawFlower(hCtx, (cx + 64) % 512, (cy + 64) % 512, 16, '#fbbf24', '#ef4444');
      }
    }
    // Decorative yellow border trim & polka dots
    hCtx.fillStyle = '#facc15';
    hCtx.fillRect(0, 0, 512, 16);
    hCtx.fillRect(0, 496, 512, 16);
    hCtx.fillStyle = '#fef9c3';
    for (let dx = 18; dx < 512; dx += 28) {
      hCtx.beginPath();
      hCtx.arc(dx, 32, 6, 0, Math.PI * 2);
      hCtx.arc(dx, 480, 6, 0, Math.PI * 2);
      hCtx.fill();
    }
    this.rickshawHoodTex = new THREE.CanvasTexture(hCanvas);
    this.rickshawHoodTex.colorSpace = THREE.SRGBColorSpace;

    // 2. Classic Dhaka tin-plate flower art panel (red, gold, pink lotus)
    const aCanvas = document.createElement('canvas');
    aCanvas.width = 256;
    aCanvas.height = 256;
    const aCtx = aCanvas.getContext('2d')!;
    aCtx.fillStyle = '#be123c';
    aCtx.fillRect(0, 0, 256, 256);
    aCtx.strokeStyle = '#facc15';
    aCtx.lineWidth = 18;
    aCtx.strokeRect(10, 10, 236, 236);
    aCtx.strokeStyle = '#22c55e';
    aCtx.lineWidth = 4;
    aCtx.strokeRect(24, 24, 208, 208);
    drawFlower(aCtx, 128, 128, 72, '#fef08a', '#e11d48');
    drawFlower(aCtx, 128, 128, 34, '#ffffff', '#facc15');
    this.rickshawArtTex = new THREE.CanvasTexture(aCanvas);
    this.rickshawArtTex.colorSpace = THREE.SRGBColorSpace;

    // 3. Green checkered Bangladeshi Lungi texture
    const lCanvas = document.createElement('canvas');
    lCanvas.width = 128;
    lCanvas.height = 128;
    const lCtx = lCanvas.getContext('2d')!;
    lCtx.fillStyle = '#0f5c2e';
    lCtx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 128; i += 16) {
      lCtx.fillStyle = i % 32 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.28)';
      lCtx.fillRect(i, 0, 4, 128);
      lCtx.fillRect(0, i, 128, 4);
    }
    this.lungiTex = new THREE.CanvasTexture(lCanvas);
    this.lungiTex.colorSpace = THREE.SRGBColorSpace;
    this.lungiTex.wrapS = THREE.RepeatWrapping;
    this.lungiTex.wrapT = THREE.RepeatWrapping;
    this.lungiTex.repeat.set(2, 2);

    // 4. Red & white checkered Gamcha towel texture
    const gCanvas = document.createElement('canvas');
    gCanvas.width = 128;
    gCanvas.height = 128;
    const gCtx = gCanvas.getContext('2d')!;
    gCtx.fillStyle = '#fef2f2';
    gCtx.fillRect(0, 0, 128, 128);
    gCtx.fillStyle = 'rgba(220, 38, 38, 0.65)';
    for (let i = 0; i < 128; i += 12) {
      gCtx.fillRect(i, 0, 4, 128);
      gCtx.fillRect(0, i, 128, 4);
    }
    this.gamchaTex = new THREE.CanvasTexture(gCanvas);
    this.gamchaTex.colorSpace = THREE.SRGBColorSpace;
    this.gamchaTex.wrapS = THREE.RepeatWrapping;
    this.gamchaTex.wrapT = THREE.RepeatWrapping;
    this.gamchaTex.repeat.set(2, 3);

    // 5. Crisp highway license plate texture shared across passenger/commercial vehicles
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 128;
    pCanvas.height = 40;
    const pCtx = pCanvas.getContext('2d')!;
    pCtx.fillStyle = '#f8fafc';
    pCtx.fillRect(0, 0, 128, 40);
    pCtx.strokeStyle = '#0f172a';
    pCtx.lineWidth = 4;
    pCtx.strokeRect(2, 2, 124, 36);
    pCtx.fillStyle = '#1d4ed8';
    pCtx.fillRect(4, 4, 16, 32);
    pCtx.fillStyle = '#0f172a';
    pCtx.font = 'bold 20px monospace';
    pCtx.textAlign = 'center';
    pCtx.fillText('DH-251', 72, 27);
    this.plateTex = new THREE.CanvasTexture(pCanvas);
    this.plateTex.colorSpace = THREE.SRGBColorSpace;

    // 6. Classic cartoon 4-pointed golden-white sky twinkle star ("blasting off again!" sparkle!)
    const tCanvas = document.createElement('canvas');
    tCanvas.width = 256;
    tCanvas.height = 256;
    const tCtx = tCanvas.getContext('2d')!;
    const cx = 128;
    const cy = 128;

    const halo = tCtx.createRadialGradient(cx, cy, 4, cx, cy, 118);
    halo.addColorStop(0, 'rgba(255, 255, 255, 1)');
    halo.addColorStop(0.18, 'rgba(254, 249, 195, 0.92)');
    halo.addColorStop(0.42, 'rgba(250, 204, 21, 0.35)');
    halo.addColorStop(1, 'rgba(250, 204, 21, 0)');
    tCtx.fillStyle = halo;
    tCtx.fillRect(0, 0, 256, 256);

    // Sharp gleaming 4-point cartoon starburst cross
    const drawPoint = (angle: number, len: number, width: number, color: string) => {
      tCtx.save();
      tCtx.translate(cx, cy);
      tCtx.rotate(angle);
      tCtx.fillStyle = color;
      tCtx.beginPath();
      tCtx.moveTo(0, -len);
      tCtx.quadraticCurveTo(width, -width, len, 0);
      tCtx.quadraticCurveTo(width, width, 0, len);
      tCtx.quadraticCurveTo(-width, width, -len, 0);
      tCtx.quadraticCurveTo(-width, -width, 0, -len);
      tCtx.closePath();
      tCtx.fill();
      tCtx.restore();
    };
    drawPoint(0, 122, 11, '#fef08a');
    drawPoint(0, 108, 6, '#ffffff');
    drawPoint(Math.PI / 4, 58, 5, 'rgba(255, 255, 255, 0.85)');

    this.twinkleTex = new THREE.CanvasTexture(tCanvas);
    this.twinkleTex.colorSpace = THREE.SRGBColorSpace;
  }

  private spawnSkyTwinkle(x: number, y: number, z: number): void {
    const main = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.twinkleTex,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    main.position.set(x, y, z);
    main.scale.set(0.5, 0.5, 1);
    this.group.add(main);
    this.twinkles.push({ sprite: main, age: 0, duration: 0.9, baseScale: 24 });

    // 3 tiny companion sparkles popping around the main star!
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + this.rand() * 0.6;
      const mini = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.twinkleTex,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      mini.position.set(
        x + Math.cos(ang) * (5 + this.rand() * 4),
        y + Math.sin(ang) * (5 + this.rand() * 4),
        z + (this.rand() - 0.5) * 4
      );
      mini.scale.set(0.2, 0.2, 1);
      this.group.add(mini);
      this.twinkles.push({ sprite: mini, age: -0.06 * (i + 1), duration: 0.65, baseScale: 9 + this.rand() * 4 });
    }
  }

  // Detailed multi-spoke alloy wheel (passenger) or heavy-duty bolted steel rim (bus/truck) with unmistakable spin!
  private buildAlloyWheel(radius: number, isHeavy: boolean, tireMat: THREE.Material, side: -1 | 1): THREE.Group {
    const wg = new THREE.Group();
    const width = isHeavy ? 0.30 : 0.25;
    const rimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.22, metalness: 0.86 });
    const darkMetalMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.48, metalness: 0.72 });
    const capMat = new THREE.MeshStandardMaterial({ color: isHeavy ? '#f59e0b' : '#ef4444', roughness: 0.35, metalness: 0.6 });

    // Outer rubber tire
    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
    tireGeo.rotateZ(Math.PI / 2);
    wg.add(new THREE.Mesh(tireGeo, tireMat));

    const faceX = side * (width * 0.5 + 0.006);

    // Beveled tire sidewall lip + machined outer rim barrel
    const rimRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.64, radius * 0.065, 10, 24), rimMat);
    rimRing.rotation.y = Math.PI / 2;
    rimRing.position.x = faceX;
    wg.add(rimRing);

    // Dark recessed wheel well / brake rotor behind spokes
    const rotorGeo = new THREE.CylinderGeometry(radius * 0.58, radius * 0.58, 0.02, 20);
    rotorGeo.rotateZ(Math.PI / 2);
    const rotor = new THREE.Mesh(rotorGeo, darkMetalMat);
    rotor.position.x = side * (width * 0.44);
    wg.add(rotor);

    if (isHeavy) {
      // Heavy-duty commercial bus/truck steel dish + 6 high-contrast radial vents/bolts so spin pops clearly!
      const dishGeo = new THREE.CylinderGeometry(radius * 0.59, radius * 0.59, 0.026, 20);
      dishGeo.rotateZ(Math.PI / 2);
      const dish = new THREE.Mesh(dishGeo, rimMat);
      dish.position.x = faceX - side * 0.004;
      wg.add(dish);

      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI * 2) / 6;
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.095, radius * 0.095, 0.028, 10), darkMetalMat);
        hole.rotation.z = Math.PI / 2;
        hole.position.set(faceX + side * 0.004, Math.sin(ang) * radius * 0.39, Math.cos(ang) * radius * 0.39);
        wg.add(hole);
        const lug = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.036, radius * 0.036, 0.032, 8), rimMat);
        lug.rotation.z = Math.PI / 2;
        lug.position.set(faceX + side * 0.008, Math.sin(ang + 0.52) * radius * 0.25, Math.cos(ang + 0.52) * radius * 0.25);
        wg.add(lug);
      }
    } else {
      // Sporty 5-spoke split alloy rim — super crisp live rotation!
      for (let i = 0; i < 5; i++) {
        const ang = (i * Math.PI * 2) / 5;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.026, radius * 0.62, radius * 0.13), rimMat);
        spoke.position.set(faceX, Math.sin(ang) * radius * 0.32, Math.cos(ang) * radius * 0.32);
        spoke.rotation.x = -ang + Math.PI / 2;
        wg.add(spoke);
      }
    }

    // Center hub cap with crisp accent dot (off-center valve stem highlight helps eye perceive rotation!)
    const capGeo = new THREE.CylinderGeometry(radius * 0.17, radius * 0.19, 0.038, 14);
    capGeo.rotateZ(Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.x = faceX + side * 0.006;
    wg.add(cap);

    return wg;
  }

  private buildSpokedWheel(radius: number, tireMat: THREE.Material): THREE.Group {
    const wg = new THREE.Group();
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.25, metalness: 0.85 });

    // Outer rubber tire
    const tire = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.032, 0.036, 12, 28), tireMat);
    tire.rotation.y = Math.PI / 2;
    wg.add(tire);

    // Inner steel rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.062, 0.015, 10, 28), chromeMat);
    rim.rotation.y = Math.PI / 2;
    wg.add(rim);

    // Center axle hub
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.09, 10), chromeMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(hub);

    // 14 crisp radial steel spokes
    const spokeLen = (radius - 0.068) * 2;
    for (let i = 0; i < 7; i++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, spokeLen, 5), chromeMat);
      spoke.rotation.x = (i * Math.PI) / 7;
      wg.add(spoke);
    }
    return wg;
  }

  private buildRickshawVehicle(): {
    group: THREE.Group;
    wheels: THREE.Mesh[];
    blinkerLeft: THREE.MeshBasicMaterial;
    blinkerRight: THREE.MeshBasicMaterial;
    headGlows: THREE.Sprite[];
    tailGlows: THREE.Sprite[];
  } {
    const g = new THREE.Group();
    const wheels: THREE.Mesh[] = [];
    const headGlows: THREE.Sprite[] = [];
    const tailGlows: THREE.Sprite[] = [];

    const tireMat = new THREE.MeshStandardMaterial({ color: '#111418', roughness: 0.9 });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#0f131a', roughness: 0.45, metalness: 0.65 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#dbe4ef', roughness: 0.22, metalness: 0.88 });
    const hoodMat = new THREE.MeshStandardMaterial({ map: this.rickshawHoodTex, roughness: 0.72, side: THREE.DoubleSide });
    const artMat = new THREE.MeshStandardMaterial({ map: this.rickshawArtTex, roughness: 0.45 });
    const redSeatMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.62 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#b57b4c', roughness: 0.76 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#111014', roughness: 0.88 });
    const vestMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.84 });
    const lungiMat = new THREE.MeshStandardMaterial({ map: this.lungiTex, roughness: 0.88 });
    const gamchaMat = new THREE.MeshStandardMaterial({ map: this.gamchaTex, roughness: 0.82, side: THREE.DoubleSide });

    const wheelR = 0.37;

    // ===== 3 SPOKED BICYCLE WHEELS + CURVED BLACK FENDERS =====
    const frontWheel = this.buildSpokedWheel(wheelR, tireMat);
    frontWheel.position.set(0, wheelR, -1.04);
    g.add(frontWheel);
    wheels.push(frontWheel as unknown as THREE.Mesh);

    const frontFender = new THREE.Mesh(
      new THREE.TorusGeometry(wheelR + 0.025, 0.036, 8, 18, Math.PI * 0.78),
      frameMat
    );
    frontFender.rotation.y = Math.PI / 2;
    frontFender.rotation.z = Math.PI * 0.12;
    frontFender.scale.set(1, 1, 1.35);
    frontFender.position.set(0, wheelR, -1.04);
    g.add(frontFender);

    for (const side of [-1, 1]) {
      const rw = this.buildSpokedWheel(wheelR, tireMat);
      rw.position.set(side * 0.56, wheelR, 0.68);
      g.add(rw);
      wheels.push(rw as unknown as THREE.Mesh);

      const rf = new THREE.Mesh(
        new THREE.TorusGeometry(wheelR + 0.03, 0.044, 8, 18, Math.PI * 0.88),
        frameMat
      );
      rf.rotation.y = Math.PI / 2;
      rf.rotation.z = Math.PI * 0.06;
      rf.scale.set(1, 1, 1.45);
      rf.position.set(side * 0.56, wheelR, 0.68);
      g.add(rf);
    }

    // ===== CHROME FORK, HANDLEBARS, ROUND HEADLIGHT & FRONT FLOWER PLATE =====
    for (const side of [-1, 1]) {
      const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.014, 0.68, 8), chromeMat);
      fork.position.set(side * 0.075, wheelR + 0.30, -0.96);
      fork.rotation.x = 0.24;
      g.add(fork);
    }
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.42, 8), chromeMat);
    stem.position.set(0, wheelR + 0.74, -0.84);
    stem.rotation.x = 0.22;
    g.add(stem);

    // Curved bicycle handlebar
    const barCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.34, wheelR + 0.88, -0.70),
      new THREE.Vector3(0, wheelR + 0.94, -0.82),
      new THREE.Vector3(0.34, wheelR + 0.88, -0.70)
    );
    g.add(new THREE.Mesh(new THREE.TubeGeometry(barCurve, 14, 0.016, 8, false), chromeMat));
    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 8), frameMat);
      grip.rotation.z = Math.PI / 2;
      grip.rotation.y = side * -0.3;
      grip.position.set(side * 0.35, wheelR + 0.88, -0.69);
      g.add(grip);
    }

    // Front decorative flower art plate & vintage round headlight
    const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.03), artMat);
    frontPlate.position.set(0, wheelR + 0.56, -0.98);
    g.add(frontPlate);

    const lampHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.068, 0.12, 16), frameMat);
    lampHousing.rotation.x = Math.PI / 2;
    lampHousing.position.set(0, wheelR + 0.76, -0.95);
    g.add(lampHousing);
    const lampGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.068, 16),
      new THREE.MeshBasicMaterial({ color: '#fef9c3' })
    );
    lampGlass.rotation.y = Math.PI;
    lampGlass.position.set(0, wheelR + 0.76, -1.015);
    g.add(lampGlass);
    const hGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowSprite,
        color: '#fef08a',
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    hGlow.scale.set(0.95, 0.95, 1);
    hGlow.position.set(0, wheelR + 0.76, -1.08);
    g.add(hGlow);
    headGlows.push(hGlow);

    // ===== FOOTREST DECK, PASSENGER SEAT, ART PANELS & CHROME GRAB RAILS =====
    const chassisBar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.35, 8), frameMat);
    chassisBar.rotation.x = Math.PI / 2;
    chassisBar.position.set(0, wheelR + 0.12, -0.18);
    g.add(chassisBar);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.18, 0.92), frameMat);
    deck.position.set(0, wheelR + 0.18, 0.34);
    g.add(deck);

    // Decorative yellow-red footboard side trim
    const trimBand = new THREE.Mesh(new THREE.BoxGeometry(0.99, 0.065, 0.44), new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.5 }));
    trimBand.position.set(0, wheelR + 0.13, 0.12);
    g.add(trimBand);

    // Passenger lower art box
    const seatBox = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.50, 0.72), artMat);
    seatBox.position.set(0, wheelR + 0.48, 0.68);
    g.add(seatBox);

    // Plush crimson upholstered cushion & tall backrest
    const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.15, 0.62), redSeatMat);
    seatCushion.position.set(0, wheelR + 0.79, 0.66);
    g.add(seatCushion);

    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.58, 0.14), redSeatMat);
    backrest.position.set(0, wheelR + 1.12, 0.95);
    backrest.rotation.x = -0.14;
    g.add(backrest);

    // Rear famous Dhaka rickshaw art plate
    const rearArt = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.46, 0.04), artMat);
    rearArt.position.set(0, wheelR + 0.52, 1.07);
    g.add(rearArt);

    // Chrome curved side grab-rails
    for (const side of [-1, 1]) {
      const railCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(side * 0.46, wheelR + 0.86, 0.42),
        new THREE.Vector3(side * 0.49, wheelR + 0.98, 0.68),
        new THREE.Vector3(side * 0.47, wheelR + 1.08, 0.92)
      );
      g.add(new THREE.Mesh(new THREE.TubeGeometry(railCurve, 10, 0.016, 8, false), chromeMat));
    }

    // ===== ARCHED FLORAL FOLDING HOOD CANOPY (PERFECT TOP ARCH OVER SEAT!) + BUNTING =====
    const canopyRadius = 0.57;
    const canopyWidth = 1.04;
    const canopyCenterY = wheelR + 1.18;
    const canopyCenterZ = 0.56;
    const canopyGeo = new THREE.CylinderGeometry(canopyRadius, canopyRadius, canopyWidth, 26, 1, true, 0, Math.PI);
    canopyGeo.rotateZ(Math.PI / 2); // Maps +X (arch crest) -> +Y (straight UP over seat!), Y -> width X, Z -> depth Z
    const canopy = new THREE.Mesh(canopyGeo, hoodMat);
    canopy.scale.set(1.0, 0.96, 1.08);
    canopy.position.set(0, canopyCenterY, canopyCenterZ);
    g.add(canopy);

    // Back canopy wall sealing rear neatly
    const canopyBack = new THREE.Mesh(
      new THREE.CircleGeometry(canopyRadius, 22, 0, Math.PI),
      hoodMat
    );
    canopyBack.scale.set(0.93, 0.96, 1);
    canopyBack.position.set(0, canopyCenterY, canopyCenterZ + canopyRadius * 1.04);
    g.add(canopyBack);

    // Vibrant hanging triangular bunting hugging the EXACT front rim of the hood arch!
    const buntingColors = ['#facc15', '#ec4899', '#22d3ee', '#4ade80', '#f97316', '#a855f7'];
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const fx = (t - 0.5) * (canopyWidth - 0.08);
      const flag = new THREE.Mesh(
        new THREE.ConeGeometry(0.052, 0.115, 3),
        new THREE.MeshBasicMaterial({ color: buntingColors[i % buntingColors.length] })
      );
      flag.rotation.z = Math.PI;
      flag.position.set(fx, canopyCenterY + canopyRadius * 0.94 - 0.05, canopyCenterZ - canopyRadius * 1.07);
      g.add(flag);
    }
    // Colorful vertical ribbon tassels cascading cleanly along the rear hood edge
    for (let i = 0; i < 6; i++) {
      for (const side of [-1, 1]) {
        const tassel = new THREE.Mesh(
          new THREE.BoxGeometry(0.048, 0.072, 0.025),
          new THREE.MeshBasicMaterial({ color: buntingColors[(i + (side > 0 ? 2 : 0)) % buntingColors.length] })
        );
        tassel.position.set(side * (canopyWidth * 0.515), wheelR + 0.58 + i * 0.11, canopyCenterZ + canopyRadius * 1.03);
        tassel.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.12;
        g.add(tassel);
      }
    }

    // Small rear red reflector taillight & glow
    const tailMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.07, 0.04), tailMat);
    tail.position.set(0, wheelR + 0.24, 1.09);
    g.add(tail);
    const tGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowSprite,
        color: '#ff2b4a',
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    tGlow.scale.set(0.85, 0.6, 1);
    tGlow.position.set(0, wheelR + 0.24, 1.2);
    g.add(tGlow);
    tailGlows.push(tGlow);

    // ===== RICKSHAW-PULLER (রিকশাওয়ালা: Genji, Lungi, Gamcha, Moustache & Sandals!) =====
    const puller = new THREE.Group();
    puller.position.set(0, wheelR + 0.66, -0.26);
    g.add(puller);

    // Saddle seat
    const saddle = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), frameMat);
    saddle.scale.set(1.0, 0.45, 1.35);
    saddle.position.set(0, -0.02, 0.02);
    puller.add(saddle);

    // Torso in white sleeveless genji
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.145, 0.48, 12), vestMat);
    torso.scale.set(1.12, 1.0, 0.78);
    torso.position.set(0, 0.28, -0.02);
    torso.rotation.x = 0.24;
    puller.add(torso);

    // Classic red-white checkered gamcha draped neatly over the puller's left shoulder
    const gamchaCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.11, 0.25, -0.18),
      new THREE.Vector3(-0.14, 0.49, -0.10),
      new THREE.Vector3(-0.15, 0.53, 0.03),
      new THREE.Vector3(-0.13, 0.36, 0.16),
      new THREE.Vector3(-0.12, 0.20, 0.22),
    ]);
    const gamcha = new THREE.Mesh(new THREE.TubeGeometry(gamchaCurve, 14, 0.048, 8, false), gamchaMat);
    gamcha.scale.set(1.15, 0.92, 1.0);
    puller.add(gamcha);

    // Neck & expressive head
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.072, 0.12, 10), skinMat);
    neck.position.set(0, 0.54, -0.08);
    puller.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 16, 14), skinMat);
    head.scale.set(0.95, 1.08, 1.02);
    head.position.set(0, 0.69, -0.11);
    puller.add(head);

    // Thick dark hair cap
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.152, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
    hair.position.set(0, 0.72, -0.09);
    hair.rotation.x = -0.25;
    puller.add(hair);

    // Classic curved handlebar moustache
    for (const side of [-1, 1]) {
      const mCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0.635, -0.245),
        new THREE.Vector3(side * 0.055, 0.642, -0.242),
        new THREE.Vector3(side * 0.085, 0.618, -0.222)
      );
      puller.add(new THREE.Mesh(new THREE.TubeGeometry(mCurve, 8, 0.017, 6, false), hairMat));

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), hairMat);
      eye.position.set(side * 0.048, 0.70, -0.246);
      puller.add(eye);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.013, 0.015), hairMat);
      brow.position.set(side * 0.048, 0.735, -0.245);
      puller.add(brow);
    }

    // Arms reaching cleanly forward to grip handlebars
    for (const side of [-1, 1]) {
      const armCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(side * 0.19, 0.45, -0.06),
        new THREE.Vector3(side * 0.25, 0.34, -0.28),
        new THREE.Vector3(side * 0.31, 0.24, -0.44)
      );
      puller.add(new THREE.Mesh(new THREE.TubeGeometry(armCurve, 10, 0.044, 8, false), skinMat));
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), skinMat);
      hand.position.set(side * 0.31, 0.23, -0.45);
      puller.add(hand);

      // Little wristwatch on left arm, traditional tabiz band on right bicep
      if (side === -1) {
        const watch = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.01, 6, 12), frameMat);
        watch.position.set(side * 0.29, 0.26, -0.39);
        puller.add(watch);
      } else {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.008, 6, 12), frameMat);
        band.position.set(side * 0.22, 0.39, -0.17);
        puller.add(band);
      }
    }

    // Legs wrapped in green checkered lungi + white/blue sandals on pedals
    const hipLungi = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.21, 0.24, 12), lungiMat);
    hipLungi.scale.set(1.15, 1.0, 0.92);
    hipLungi.position.set(0, 0.02, -0.02);
    puller.add(hipLungi);

    for (const side of [-1, 1]) {
      const kneeZ = side < 0 ? -0.32 : -0.24;
      const footY = side < 0 ? -0.36 : -0.46;
      const thighCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(side * 0.10, 0.0, -0.04),
        new THREE.Vector3(side * 0.14, -0.05, kneeZ + 0.06),
        new THREE.Vector3(side * 0.13, -0.18, kneeZ)
      );
      puller.add(new THREE.Mesh(new THREE.TubeGeometry(thighCurve, 8, 0.072, 8, false), lungiMat));

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.28, 8), skinMat);
      shin.position.set(side * 0.13, footY + 0.14, kneeZ + 0.04);
      shin.rotation.x = 0.22;
      puller.add(shin);

      // Classic white & blue rubber sandal (স্যান্ডেল)
      const sandalSole = new THREE.Mesh(
        new THREE.BoxGeometry(0.088, 0.025, 0.19),
        new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.7 })
      );
      sandalSole.position.set(side * 0.13, footY, kneeZ);
      puller.add(sandalSole);
      const strap = new THREE.Mesh(
        new THREE.TorusGeometry(0.042, 0.008, 6, 10, Math.PI),
        new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.6 })
      );
      strap.position.set(side * 0.13, footY + 0.015, kneeZ - 0.01);
      puller.add(strap);
    }

    const blinkerLeft = new THREE.MeshBasicMaterial({ color: '#451a03' });
    const blinkerRight = new THREE.MeshBasicMaterial({ color: '#451a03' });
    return { group: g, wheels, blinkerLeft, blinkerRight, headGlows, tailGlows };
  }

  // Sculpted mathematical geometries for highway Bus & Truck (smooth beveled Bezier silhouettes, zero brick boxes!)
  private buildCommercialGeometries(): void {
    const tSpec = VEHICLE_SPECS.truck;
    const tWheelR = 0.46;
    const cabH = 1.98;
    const cabL = 2.05;

    // Curved Euro-style Cab-Over Truck Cab profile (X = +Z rear -> -Z front, rotated Y = +PI/2)
    const cabShape = new THREE.Shape();
    cabShape.moveTo(-cabL * 0.46, 0);
    cabShape.lineTo(cabL * 0.46, 0);
    cabShape.quadraticCurveTo(cabL * 0.52, 0.08, cabL * 0.50, 0.85);
    cabShape.quadraticCurveTo(cabL * 0.46, cabH * 0.72, cabL * 0.30, cabH * 0.94); // Sloped aero windshield
    cabShape.quadraticCurveTo(cabL * 0.14, cabH * 1.03, -cabL * 0.38, cabH * 1.02); // Smooth rounded roof
    cabShape.quadraticCurveTo(-cabL * 0.50, cabH * 0.98, -cabL * 0.48, cabH * 0.45);
    cabShape.lineTo(-cabL * 0.46, 0);
    const cabGeo = new THREE.ExtrudeGeometry(cabShape, {
      depth: tSpec.w * 0.84,
      bevelEnabled: true,
      bevelSize: 0.12,
      bevelThickness: 0.11,
      bevelSegments: 4,
    });
    cabGeo.translate(0, 0, -tSpec.w * 0.42);
    cabGeo.rotateY(Math.PI / 2); // Local +X (profile front) -> -Z (vehicle front)
    this.truckCabGeo = cabGeo;

    // Curved Roof Wind Deflector Fairing bridging cab top cleanly to taller cargo box
    const fairingShape = new THREE.Shape();
    fairingShape.moveTo(-0.55, 0);
    fairingShape.lineTo(0.45, 0);
    fairingShape.quadraticCurveTo(0.05, 0.56, -0.55, 0.72);
    fairingShape.closePath();
    const fairingGeo = new THREE.ExtrudeGeometry(fairingShape, {
      depth: tSpec.w * 0.8,
      bevelEnabled: true,
      bevelSize: 0.05,
      bevelThickness: 0.06,
      bevelSegments: 3,
    });
    fairingGeo.translate(0, 0, -tSpec.w * 0.4);
    fairingGeo.rotateY(Math.PI / 2);
    this.truckFairingGeo = fairingGeo;

    // Beveled aerodynamic Cargo Trailer Box (rounded edges, sleek highway profile)
    const cargoH = tSpec.h - tWheelR - 0.12;
    const cargoL = tSpec.l - 2.38;
    const cargoShape = new THREE.Shape();
    const chL = cargoL * 0.48;
    const rC = 0.18;
    cargoShape.moveTo(-chL + rC, 0);
    cargoShape.lineTo(chL - rC, 0);
    cargoShape.quadraticCurveTo(chL, 0, chL, rC);
    cargoShape.lineTo(chL, cargoH - rC);
    cargoShape.quadraticCurveTo(chL, cargoH, chL - rC, cargoH);
    cargoShape.lineTo(-chL + rC, cargoH);
    cargoShape.quadraticCurveTo(-chL, cargoH, -chL, cargoH - rC);
    cargoShape.lineTo(-chL, rC);
    cargoShape.quadraticCurveTo(-chL, 0, -chL + rC, 0);
    const cargoGeo = new THREE.ExtrudeGeometry(cargoShape, {
      depth: tSpec.w * 0.9,
      bevelEnabled: true,
      bevelSize: 0.08,
      bevelThickness: 0.10,
      bevelSegments: 3,
    });
    cargoGeo.translate(0, 0, -tSpec.w * 0.45);
    cargoGeo.rotateY(Math.PI / 2);
    this.truckCargoGeo = cargoGeo;

    // Sculpted Highway Coach Bus profile (rounded nose, raked windshield, arched roof, rounded tail!)
    const bSpec = VEHICLE_SPECS.bus;
    const bH = bSpec.h - 0.46;
    const bhL = bSpec.l * 0.475;
    const busShape = new THREE.Shape();
    busShape.moveTo(-bhL + 0.25, 0);
    busShape.lineTo(bhL - 0.32, 0);
    busShape.quadraticCurveTo(bhL + 0.08, 0.06, bhL + 0.06, 0.65); // Rounded front bumper chin
    busShape.quadraticCurveTo(bhL + 0.02, bH * 0.56, bhL - 0.28, bH * 0.90); // Raked panoramic windshield
    busShape.quadraticCurveTo(bhL - 0.52, bH * 1.03, bhL - 1.3, bH * 1.02); // Smooth curved front roof brow
    busShape.lineTo(-bhL + 0.72, bH * 1.01);
    busShape.quadraticCurveTo(-bhL - 0.04, bH * 0.99, -bhL - 0.05, bH * 0.62); // Rounded tail corner
    busShape.lineTo(-bhL - 0.02, 0.22);
    busShape.quadraticCurveTo(-bhL + 0.04, 0, -bhL + 0.25, 0);
    const busGeo = new THREE.ExtrudeGeometry(busShape, {
      depth: bSpec.w * 0.88,
      bevelEnabled: true,
      bevelSize: 0.13,
      bevelThickness: 0.14,
      bevelSegments: 4,
    });
    busGeo.translate(0, 0, -bSpec.w * 0.44);
    busGeo.rotateY(Math.PI / 2);
    this.busBodyGeo = busGeo;

    // Smooth rounded roof AC unit pod for intercity coach
    const acShape = new THREE.Shape();
    acShape.moveTo(-1.05, 0);
    acShape.lineTo(1.05, 0);
    acShape.quadraticCurveTo(1.18, 0.18, 0.9, 0.28);
    acShape.lineTo(-0.9, 0.28);
    acShape.quadraticCurveTo(-1.18, 0.18, -1.05, 0);
    const acGeo = new THREE.ExtrudeGeometry(acShape, {
      depth: 1.15,
      bevelEnabled: true,
      bevelSize: 0.06,
      bevelThickness: 0.07,
      bevelSegments: 3,
    });
    acGeo.translate(0, 0, -0.575);
    acGeo.rotateY(Math.PI / 2);
    this.busAcPodGeo = acGeo;
  }

  public setTheme(theme: EnvironmentTheme): void {
    this.isNight = theme === 'night';
    for (const c of this.cars) {
      this.updateGlowVisibility(c);
    }
  }

  private updateGlowVisibility(car: TrafficCar): void {
    for (const s of car.headGlows) {
      s.visible = this.isNight || car.oncoming;
      (s.material as THREE.SpriteMaterial).opacity = this.isNight ? 0.72 : 0.25;
    }
    for (const s of car.tailGlows) {
      (s.material as THREE.SpriteMaterial).opacity = this.isNight ? 0.8 : 0.36;
    }
  }

  public clear(): void {
    for (const c of this.cars) {
      this.group.remove(c.group);
    }
    this.cars.length = 0;
    for (const tw of this.twinkles) {
      this.group.remove(tw.sprite);
      (tw.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.twinkles.length = 0;
    this.spawnTimer = 0.3;
    this.globalLaneChangeTimer = 15.0;
    this.nextWorldCarId = 1;
    this.lastNetSeq = -1;
  }

  public resetWorldTraffic(seed: number | null = null): void {
    this.setSeed(seed);
    this.clear();
  }

  public seedInitialWorldTraffic(playerDists: number[], trafficMode: TrafficMode): void {
    const baseDist = playerDists.length > 0 ? Math.max(...playerDists) : 0;
    // Populate 6 well-spaced starter cars ahead so every player sees the same opening highway immediately
    const offsets = [42, 74, 108, 142, 178, 212];
    for (const off of offsets) {
      this.trySpawnWorld(baseDist + off, playerDists, trafficMode, 0);
    }
    this.spawnTimer = 0.45;
  }

  private canSpawnWorldAt(lane: number, distM: number, minGap: number, playerDists: number[]): boolean {
    // Never spawn inside any player's visible windshield zone (or right behind their bumper)
    for (const pd of playerDists) {
      if (distM >= pd - 45 && distM <= pd + 285) return false;
    }
    for (const c of this.cars) {
      if (c.flying) continue;
      const cd = c.distM ?? 0;
      if ((c.lane === lane || c.targetLane === lane) && Math.abs(cd - distM) < minGap + c.length * 0.6) {
        return false;
      }
    }
    // Fair-play wall prevention: never block all 4 lanes within 16m window
    const blockedLanes = new Set<number>([lane]);
    for (const c of this.cars) {
      if (c.flying) continue;
      if (Math.abs((c.distM ?? 0) - distM) < 16) {
        blockedLanes.add(c.lane);
      }
    }
    return blockedLanes.size < 4;
  }

  private createWorldCarMesh(
    id: number,
    kind: TrafficKind,
    color: string,
    lane: number,
    targetLane: number,
    x: number,
    distM: number,
    speedMps: number,
    baseSpeedMps: number,
    oncoming: boolean,
    blinkerDir: -1 | 0 | 1,
    blinkerTimer: number,
    yieldingToPlayer: boolean,
    myDistM: number
  ): TrafficCar {
    const spec = VEHICLE_SPECS[kind];
    const meshData = this.buildVehicleMesh(kind, color);
    const z = myDistM - distM;
    meshData.group.position.set(x, 0, z);
    meshData.group.rotation.y = oncoming ? Math.PI : 0;

    const car: TrafficCar = {
      id,
      color,
      distM,
      netTargetDistM: distM,
      netTargetX: x,
      group: meshData.group,
      kind,
      lane,
      targetLane,
      x,
      z,
      speedMps,
      baseSpeedMps,
      oncoming,
      width: spec.w,
      length: spec.l,
      height: spec.h,
      wheels: meshData.wheels,
      blinkerLeft: meshData.blinkerLeft,
      blinkerRight: meshData.blinkerRight,
      blinkerDir,
      blinkerTimer,
      laneChangeCooldown: 3.5 + this.rand() * 5,
      yieldingToPlayer,
      yieldRewarded: yieldingToPlayer,
      nearMissed: false,
      headGlows: meshData.headGlows,
      tailGlows: meshData.tailGlows,
    };

    this.updateGlowVisibility(car);
    this.group.add(car.group);
    this.cars.push(car);
    return car;
  }

  private trySpawnWorld(
    spawnDistM: number,
    playerDists: number[],
    trafficMode: TrafficMode,
    intensity: number,
    myDistM = 0
  ): boolean {
    const lane = Math.floor(this.rand() * 4);
    const oncoming = trafficMode === 'twoway' && lane < 2;
    const kind = this.pickRandomKind(oncoming);
    const spec = VEHICLE_SPECS[kind];
    const minGap = spec.l + 11 - Math.min(3, intensity * 2);

    if (!this.canSpawnWorldAt(lane, spawnDistM, minGap, playerDists)) return false;

    const color = VEHICLE_PALETTE[Math.floor(this.rand() * VEHICLE_PALETTE.length)];
    const baseSpeed = spec.minSpd + this.rand() * (spec.maxSpd - spec.minSpd);
    const id = this.nextWorldCarId++;
    this.createWorldCarMesh(
      id,
      kind,
      color,
      lane,
      lane,
      LANE_CENTERS[lane],
      spawnDistM,
      baseSpeed,
      baseSpeed,
      oncoming,
      0,
      0,
      false,
      myDistM
    );
    return true;
  }

  private isWorldLaneClearForSwitch(car: TrafficCar, targetLane: number, trafficMode: TrafficMode): boolean {
    if (targetLane < 0 || targetLane > 3) return false;
    if (trafficMode === 'twoway') {
      if (car.oncoming && targetLane >= 2) return false;
      if (!car.oncoming && targetLane < 2) return false;
    }
    const cd = car.distM ?? 0;
    for (const other of this.cars) {
      if (other === car || other.flying) continue;
      if (other.lane === targetLane || other.targetLane === targetLane) {
        if (Math.abs((other.distM ?? 0) - cd) < (car.length + other.length) * 0.5 + 9) {
          return false;
        }
      }
    }
    return true;
  }

  public findYieldCandidate(playerX: number, trafficMode: TrafficMode): { id: number; targetLane: number } | null {
    let closest: TrafficCar | null = null;
    let bestDist = 52;
    for (const c of this.cars) {
      if (c.flying || c.oncoming || c.id === undefined) continue;
      if (c.z > -4 || c.z < -56) continue;
      if (Math.abs(c.x - playerX) > 2.1) continue;
      if (c.blinkerDir !== 0) continue;
      const dist = -c.z;
      if (dist < bestDist) {
        bestDist = dist;
        closest = c;
      }
    }
    if (!closest || closest.id === undefined) return null;

    const candidates = trafficMode === 'twoway'
      ? [2, 3].filter((l) => l !== closest!.lane)
      : [closest.lane - 1, closest.lane + 1];
    for (const cand of candidates) {
      if (this.isWorldLaneClearForSwitch(closest, cand, trafficMode)) {
        return { id: closest.id, targetLane: cand };
      }
    }
    return null;
  }

  public yieldCarById(carId: number, targetLane: number, trafficMode: TrafficMode): boolean {
    const car = this.cars.find((c) => c.id === carId && !c.flying);
    if (!car || car.blinkerDir !== 0) return false;
    if (!this.isWorldLaneClearForSwitch(car, targetLane, trafficMode)) return false;
    car.targetLane = targetLane;
    car.blinkerDir = targetLane < car.lane ? -1 : 1;
    car.blinkerTimer = 0.25;
    car.yieldingToPlayer = true;
    return true;
  }

  public launchCarById(carId: number, playerSpeedMps: number): boolean {
    const car = this.cars.find((c) => c.id === carId && !c.flying);
    if (!car) return false;
    this.launchRickshaw(car, 1, playerSpeedMps);
    return true;
  }

  public getWorldSnapshot(): TrafficSnapshotTuple[] {
    const out: TrafficSnapshotTuple[] = [];
    const r2 = (n: number) => Math.round(n * 100) / 100;
    for (const c of this.cars) {
      if (c.flying || c.id === undefined) continue;
      const kindIdx = Math.max(0, TRAFFIC_KINDS.indexOf(c.kind));
      const colorIdx = Math.max(0, VEHICLE_PALETTE.indexOf(c.color ?? VEHICLE_PALETTE[0]));
      const flags =
        (c.oncoming ? 1 : 0) |
        (c.yieldingToPlayer ? 2 : 0) |
        (((c.blinkerDir + 1) & 3) << 2);
      out.push([
        c.id,
        kindIdx,
        colorIdx,
        c.lane,
        c.targetLane,
        r2(c.x),
        r2(c.distM ?? 0),
        r2(c.speedMps),
        r2(c.baseSpeedMps),
        flags,
        r2(Math.max(0, c.blinkerTimer)),
      ]);
    }
    return out;
  }

  public applyWorldSnapshot(snapshot: TrafficSnapshotTuple[], seq: number, myDistM: number): void {
    if (seq <= this.lastNetSeq) return;
    this.lastNetSeq = seq;

    const seenIds = new Set<number>();
    for (const tuple of snapshot) {
      const [id, kindIdx, colorIdx, lane, targetLane, x, distM, speedMps, baseSpeedMps, flags, blinkerTimer] = tuple;
      seenIds.add(id);

      const oncoming = (flags & 1) !== 0;
      const yieldingToPlayer = (flags & 2) !== 0;
      const blinkerDir = (((flags >> 2) & 3) - 1) as -1 | 0 | 1;

      const existing = this.cars.find((c) => c.id === id);
      if (!existing) {
        const kind = TRAFFIC_KINDS[kindIdx] ?? 'sedan';
        const color = VEHICLE_PALETTE[colorIdx] ?? VEHICLE_PALETTE[0];
        this.createWorldCarMesh(
          id,
          kind,
          color,
          lane,
          targetLane,
          x,
          distM,
          speedMps,
          baseSpeedMps,
          oncoming,
          blinkerDir,
          blinkerTimer,
          yieldingToPlayer,
          myDistM
        );
      } else if (!existing.flying) {
        existing.lane = lane;
        existing.targetLane = targetLane;
        existing.speedMps = speedMps;
        existing.baseSpeedMps = baseSpeedMps;
        existing.blinkerDir = blinkerDir;
        existing.blinkerTimer = blinkerTimer;
        existing.yieldingToPlayer = yieldingToPlayer;
        existing.netTargetX = x;
        existing.netTargetDistM = distM;
        // Snap immediately only if wildly desynced (e.g. first join); otherwise lerp smoothly
        if (Math.abs((existing.distM ?? distM) - distM) > 60) {
          existing.distM = distM;
          existing.x = x;
          existing.z = myDistM - distM;
          existing.group.position.set(x, 0, existing.z);
        }
      }
    }

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.flying || c.id === undefined) continue;
      if (!seenIds.has(c.id)) {
        this.group.remove(c.group);
        this.cars.splice(i, 1);
      }
    }
  }

  public stepWorldHost(
    dt: number,
    playerDists: number[],
    trafficMode: TrafficMode,
    difficultyIntensity: number,
    myDistM: number
  ): void {
    this.blinkerPhase += dt * 7.2;
    const blinkOn = Math.sin(this.blinkerPhase) > 0;

    const minDist = playerDists.length > 0 ? Math.min(...playerDists) : myDistM;
    const maxDist = playerDists.length > 0 ? Math.max(...playerDists) : myDistM;
    const span = Math.max(0, maxDist - minDist);

    // Strictly paced global autonomous lane changes across the shared highway
    const laneChangeInterval = maxDist < 10000 ? 15.0 : 10.0;
    this.globalLaneChangeTimer -= dt;
    if (this.globalLaneChangeTimer <= 0) {
      const minLane = trafficMode === 'twoway' ? 2 : 0;
      const eligible = this.cars.filter(
        (c) =>
          !c.flying &&
          !c.oncoming &&
          c.kind !== 'bus' &&
          c.kind !== 'truck' &&
          c.kind !== 'rickshaw' &&
          c.blinkerDir === 0 &&
          playerDists.some((pd) => (c.distM ?? 0) > pd + 38 && (c.distM ?? 0) < pd + 155)
      );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(this.rand() * eligible.length)];
        const dir = this.rand() > 0.5 ? 1 : -1;
        const cand = chosen.lane + dir;
        const altCand = chosen.lane - dir;
        const target =
          cand >= minLane && cand <= 3 && this.isWorldLaneClearForSwitch(chosen, cand, trafficMode)
            ? cand
            : altCand >= minLane && altCand <= 3 && this.isWorldLaneClearForSwitch(chosen, altCand, trafficMode)
            ? altCand
            : -1;
        if (target >= 0) {
          chosen.targetLane = target;
          chosen.blinkerDir = target < chosen.lane ? -1 : 1;
          chosen.blinkerTimer = 1.25;
          this.globalLaneChangeTimer = laneChangeInterval;
        } else {
          this.globalLaneChangeTimer = 1.0;
        }
      } else {
        this.globalLaneChangeTimer = 1.0;
      }
    }

    // Pack-aware horizon spawning: always spawn far beyond fog & outside every player's windshield view!
    const activeCount = this.cars.filter((c) => !c.flying).length;
    const maxCars = Math.min(40, Math.round(18 + difficultyIntensity * 6 + Math.min(14, span / 85)));
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && activeCount < maxCars) {
      let targetPd = maxDist;
      if (playerDists.length > 1) {
        let fewest = Infinity;
        for (const pd of playerDists) {
          let count = 0;
          for (const c of this.cars) {
            if (c.flying) continue;
            const cd = c.distM ?? 0;
            if (cd > pd - 15 && cd < pd + 320) count++;
          }
          if (count < fewest) {
            fewest = count;
            targetPd = pd;
          }
        }
      }
      const jitter = this.rand() * 55;
      const candDist = targetPd + 320 + jitter;
      const blockedForOther = playerDists.some((pd) => candDist >= pd - 45 && candDist <= pd + 285);
      const spawnDist = blockedForOther ? maxDist + 320 + jitter : candDist;
      this.trySpawnWorld(spawnDist, playerDists, trafficMode, difficultyIntensity, myDistM);
      this.spawnTimer = Math.max(0.28, (0.56 + this.rand() * 0.4) * (1 - difficultyIntensity * 0.25));
    }

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.flying) {
        if (this.stepFlyingCar(c, dt)) {
          this.group.remove(c.group);
          this.cars.splice(i, 1);
        }
        continue;
      }

      const d = c.distM ?? 0;
      // Car-following in world distance
      let desiredSpeed = c.baseSpeedMps;
      for (const other of this.cars) {
        if (other === c || other.flying || other.oncoming !== c.oncoming) continue;
        if (other.lane === c.lane || other.targetLane === c.lane) {
          const od = other.distM ?? 0;
          const dz = c.oncoming ? d - od : od - d;
          const safeGap = (c.length + other.length) * 0.5 + 8;
          if (dz > 0 && dz < safeGap) {
            desiredSpeed = Math.max(TRAFFIC_MIN_MPS, Math.min(desiredSpeed, other.speedMps));
          }
        }
      }
      c.speedMps = THREE.MathUtils.clamp(
        c.speedMps + (desiredSpeed - c.speedMps) * Math.min(1, dt * 4),
        TRAFFIC_MIN_MPS,
        TRAFFIC_MAX_MPS
      );
      c.distM = d + (c.oncoming ? -c.speedMps : c.speedMps) * dt;

      // Execute lane switch after blinker telegraph
      if (c.blinkerDir !== 0) {
        if (c.blinkerTimer > 0) {
          c.blinkerTimer -= dt;
        } else {
          const targetX = LANE_CENTERS[c.targetLane];
          const diff = targetX - c.x;
          const latSpeed = c.yieldingToPlayer ? 5.2 : 2.9;
          const step = Math.sign(diff) * Math.min(Math.abs(diff), latSpeed * dt);
          c.x += step;
          c.group.rotation.y = (c.oncoming ? Math.PI : 0) - Math.sign(diff) * 0.08;
          if (Math.abs(diff) < 0.05) {
            c.x = targetX;
            c.lane = c.targetLane;
            c.blinkerDir = 0;
            c.yieldingToPlayer = false;
            c.group.rotation.y = c.oncoming ? Math.PI : 0;
          }
        }
      }

      this.updateCarMeshVisual(c, dt, myDistM, blinkOn);

      // Despawn far behind trailing player or far ahead of lead player (past spawn horizon)
      if ((c.distM ?? 0) < minDist - 70 || (c.distM ?? 0) > maxDist + 450) {
        this.group.remove(c.group);
        this.cars.splice(i, 1);
      }
    }

    this.stepTwinkles(dt);
  }

  public stepWorldClient(dt: number, myDistM: number): void {
    this.blinkerPhase += dt * 7.2;
    const blinkOn = Math.sin(this.blinkerPhase) > 0;
    const kDist = 1 - Math.exp(-12 * dt);
    const kX = 1 - Math.exp(-14 * dt);

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.flying) {
        if (this.stepFlyingCar(c, dt)) {
          this.group.remove(c.group);
          this.cars.splice(i, 1);
        }
        continue;
      }

      const vel = c.oncoming ? -c.speedMps : c.speedMps;
      const curD = (c.distM ?? 0) + vel * dt;
      const tgtD = (c.netTargetDistM ?? curD) + vel * dt;
      c.netTargetDistM = tgtD;
      c.distM = curD + (tgtD - curD) * kDist;

      const prevX = c.x;
      const tgtX = c.netTargetX ?? c.x;
      c.x = c.x + (tgtX - c.x) * kX;
      const vx = (c.x - prevX) / Math.max(0.001, dt);
      c.group.rotation.y = (c.oncoming ? Math.PI : 0) - THREE.MathUtils.clamp(vx * 0.025, -0.1, 0.1);

      this.updateCarMeshVisual(c, dt, myDistM, blinkOn);
    }

    this.stepTwinkles(dt);
  }

  private updateCarMeshVisual(c: TrafficCar, dt: number, myDistM: number, blinkOn: boolean): void {
    const amberOn = 0xf59e0b;
    const amberOff = 0x451a03;
    c.blinkerLeft.color.setHex(c.blinkerDir === -1 && blinkOn ? amberOn : amberOff);
    c.blinkerRight.color.setHex(c.blinkerDir === 1 && blinkOn ? amberOn : amberOff);

    const wheelR =
      c.kind === 'truck' || c.kind === 'bus'
        ? 0.46
        : c.kind === 'suv'
        ? 0.39
        : c.kind === 'rickshaw'
        ? 0.37
        : 0.33;
    const wheelSpin = (c.speedMps / wheelR) * dt;
    for (const w of c.wheels) {
      w.rotation.x -= wheelSpin;
    }

    c.z = myDistM - (c.distM ?? 0);
    c.group.position.set(c.x, 0, c.z);
  }

  private stepFlyingCar(c: TrafficCar, dt: number): boolean {
    c.flyTime = (c.flyTime ?? 0) + dt;
    const dur = c.flyDuration ?? 2.35;
    const t = c.flyTime / dur;
    if (t >= 1) {
      this.spawnSkyTwinkle(c.x, c.flyY ?? 20, c.z);
      return true;
    }
    c.x += (c.flyVx ?? 0) * dt;
    c.flyY = (c.flyY ?? 0) + (c.flyVy ?? 24) * dt;
    c.flyVy = (c.flyVy ?? 24) - 6.5 * dt;
    c.z += (c.flyVz ?? -50) * dt;
    c.group.position.set(c.x, c.flyY, c.z);
    c.group.rotation.x += (c.flyRotX ?? 10) * dt;
    c.group.rotation.y += (c.flyRotY ?? 8) * dt;
    c.group.rotation.z += (c.flyRotZ ?? 10) * dt;
    const s = Math.max(0.01, 1 - Math.pow(t, 1.3));
    c.group.scale.setScalar(s);
    for (const w of c.wheels) {
      w.rotation.x -= 28 * dt;
    }
    return false;
  }

  private stepTwinkles(dt: number): void {
    for (let i = this.twinkles.length - 1; i >= 0; i--) {
      const tw = this.twinkles[i];
      tw.age += dt;
      if (tw.age < 0) {
        tw.sprite.visible = false;
        continue;
      }
      tw.sprite.visible = true;
      const p = tw.age / tw.duration;
      if (p >= 1) {
        this.group.remove(tw.sprite);
        (tw.sprite.material as THREE.SpriteMaterial).dispose();
        this.twinkles.splice(i, 1);
        continue;
      }
      const pop = p < 0.22 ? Math.sin((p / 0.22) * (Math.PI / 2)) : Math.pow(1 - (p - 0.22) / 0.78, 1.45);
      const s = Math.max(0.01, tw.baseScale * pop);
      tw.sprite.scale.set(s, s, 1);
      const mat = tw.sprite.material as THREE.SpriteMaterial;
      mat.opacity = Math.max(0, Math.min(1, pop * 1.15));
      mat.rotation = p * 1.35;
    }
  }

  public clearAroundPlayer(radius = 24): void {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (Math.abs(c.z) < radius) {
        this.group.remove(c.group);
        this.cars.splice(i, 1);
      }
    }
  }

  private buildVehicleMesh(kind: TrafficKind, colorHex: string): {
    group: THREE.Group;
    wheels: THREE.Mesh[];
    blinkerLeft: THREE.MeshBasicMaterial;
    blinkerRight: THREE.MeshBasicMaterial;
    headGlows: THREE.Sprite[];
    tailGlows: THREE.Sprite[];
  } {
    const spec = VEHICLE_SPECS[kind];
    if (kind === 'rickshaw') {
      return this.buildRickshawVehicle();
    }
    const g = new THREE.Group();
    const wheels: THREE.Mesh[] = [];
    const headGlows: THREE.Sprite[] = [];
    const tailGlows: THREE.Sprite[] = [];

    const bodyMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: kind === 'truck' || kind === 'bus' ? 0.55 : 0.24,
      metalness: kind === 'truck' || kind === 'bus' ? 0.15 : 0.5,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.75 });
    const glassMat = this.sharedGlassMat;
    const tireMat = new THREE.MeshStandardMaterial({ color: '#111418', roughness: 0.9 });

    const wheelR = kind === 'truck' || kind === 'bus' ? 0.46 : kind === 'suv' ? 0.39 : 0.33;
    let noseHalfW = spec.w * 0.5;
    let tailHalfW = spec.w * 0.5;
    let lightY = wheelR + (kind === 'truck' || kind === 'bus' ? 0.56 : 0.38);
    let headLightY = lightY;
    let tailLightY = lightY;
    let frontZ = -spec.l * 0.482;
    let rearZ = spec.l * 0.488;

    if (kind === 'truck') {
      const cargoMat = new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.56, metalness: 0.12 });
      const metalMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.38, metalness: 0.72 });

      // Sculpted aerodynamic cab-over truck cab
      const cab = new THREE.Mesh(this.truckCabGeo, bodyMat);
      cab.position.set(0, wheelR - 0.02, -spec.l * 0.5 + 1.12);
      cab.castShadow = true;
      g.add(cab);

      // Curved wind deflector fairing atop cab
      const fairing = new THREE.Mesh(this.truckFairingGeo, bodyMat);
      fairing.position.set(0, wheelR + 1.98, -spec.l * 0.5 + 1.52);
      g.add(fairing);

      // Sloped wrap-around dark glass windshield
      const wind = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.84, 0.72, 0.08), glassMat);
      wind.position.set(0, wheelR + 1.48, -spec.l * 0.5 + 0.14);
      wind.rotation.x = 0.18;
      g.add(wind);

      // Side cab windows
      for (const side of [-1, 1]) {
        const sWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.92), glassMat);
        sWin.position.set(side * (spec.w * 0.50 + 0.01), wheelR + 1.44, -spec.l * 0.5 + 0.92);
        g.add(sWin);
        // Sculpted tall truck side mirrors
        const mStalk = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.04), trimMat);
        mStalk.position.set(side * (spec.w * 0.55), wheelR + 1.48, -spec.l * 0.5 + 0.42);
        g.add(mStalk);
        const mBody = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.36, 10), trimMat);
        mBody.scale.set(0.65, 1, 1.0);
        mBody.position.set(side * (spec.w * 0.62), wheelR + 1.38, -spec.l * 0.5 + 0.42);
        g.add(mBody);
      }

      // Sculpted dark front grille slats + bumper (aligned flush outside curved cab nose!)
      const cabFrontZ = -spec.l * 0.5 + 1.12 - (2.05 * 0.50 + 0.12);
      const grille = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.66, 0.56, 0.08), trimMat);
      grille.position.set(0, wheelR + 0.62, cabFrontZ + 0.01);
      g.add(grille);
      for (let s = 0; s < 3; s++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.58, 0.048, 0.09), metalMat);
        slat.position.set(0, wheelR + 0.46 + s * 0.15, cabFrontZ - 0.005);
        g.add(slat);
      }
      const bumper = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, spec.w * 0.92, 12), trimMat);
      bumper.rotation.z = Math.PI / 2;
      bumper.scale.set(1.0, 1.0, 0.85);
      bumper.position.set(0, wheelR + 0.04, cabFrontZ + 0.03);
      g.add(bumper);

      // Chassis rail & fuel tank between axles
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.52, 0.28, spec.l * 0.82), trimMat);
      chassis.position.set(0, wheelR + 0.08, 0.35);
      g.add(chassis);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.25, 12), metalMat);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(spec.w * 0.36, wheelR + 0.02, -0.55);
      g.add(tank);

      // Beveled rounded Cargo Trailer Box with subtle structural ribs
      const cargo = new THREE.Mesh(this.truckCargoGeo, cargoMat);
      cargo.position.set(0, wheelR + 0.14, 1.15);
      cargo.castShadow = true;
      g.add(cargo);

      // Vertical reinforcement ribs on cargo flanks
      for (let rz = -1.6; rz <= 1.8; rz += 0.85) {
        for (const side of [-1, 1]) {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, spec.h - wheelR - 0.42, 0.07), metalMat);
          rib.position.set(side * (spec.w * 0.50 + 0.015), wheelR + (spec.h - wheelR) * 0.52, 1.15 + rz);
          g.add(rib);
        }
      }
      // Realistic twin hinged rear cargo doors (vertical seam, slim perimeter frame, dual steel lock rods!)
      const cargoBackZ = 1.15 + (spec.l - 2.38) * 0.48 + 0.08;
      const doorPanel = new THREE.Mesh(
        new THREE.BoxGeometry(spec.w * 0.86, spec.h - wheelR - 0.52, 0.05),
        new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.48, metalness: 0.25 })
      );
      doorPanel.position.set(0, wheelR + (spec.h - wheelR) * 0.54, cargoBackZ);
      g.add(doorPanel);
      const centerSeam = new THREE.Mesh(new THREE.BoxGeometry(0.05, spec.h - wheelR - 0.50, 0.06), trimMat);
      centerSeam.position.set(0, wheelR + (spec.h - wheelR) * 0.54, cargoBackZ + 0.01);
      g.add(centerSeam);
      for (const lx of [-0.28, 0.28]) {
        const lockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, spec.h - wheelR - 0.62, 8), metalMat);
        lockRod.position.set(lx, wheelR + (spec.h - wheelR) * 0.54, cargoBackZ + 0.04);
        g.add(lockRod);
      }
      const underride = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, spec.w * 0.84, 10), trimMat);
      underride.rotation.z = Math.PI / 2;
      underride.position.set(0, wheelR * 0.68, cargoBackZ - 0.02);
      g.add(underride);

      // Amber side marker lamps along cargo bottom
      const markerMat = new THREE.MeshBasicMaterial({ color: '#f59e0b' });
      for (const mz of [-0.6, 1.15, 2.9]) {
        for (const side of [-1, 1]) {
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), markerMat);
          lamp.position.set(side * (spec.w * 0.52), wheelR + 0.24, mz);
          g.add(lamp);
        }
      }
      headLightY = wheelR + 0.34;
      tailLightY = wheelR + 0.26;
      noseHalfW = spec.w * 0.46;
      tailHalfW = spec.w * 0.46;
      frontZ = cabFrontZ + 0.01;
      rearZ = cargoBackZ + 0.02;
    } else if (kind === 'bus') {
      const stripeMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35, metalness: 0.25 });
      const acMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.45, metalness: 0.15 });

      // Sculpted rounded intercity coach body
      const busBody = new THREE.Mesh(this.busBodyGeo, bodyMat);
      busBody.position.set(0, wheelR - 0.04, 0);
      busBody.castShadow = true;
      g.add(busBody);

      // Sleek white coach livery stripe along both flanks
      for (const side of [-1, 1]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, spec.l * 0.86), stripeMat);
        stripe.position.set(side * (spec.w * 0.52), wheelR + 0.88, -0.05);
        g.add(stripe);
      }

      // Smooth tinted panoramic side window band with slender painted vertical mullions
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 1.03, 0.88, spec.l * 0.82), glassMat);
      winBand.position.set(0, wheelR + 1.62, 0.08);
      g.add(winBand);
      for (let pz = -spec.l * 0.32; pz <= spec.l * 0.34; pz += 1.45) {
        for (const side of [-1, 1]) {
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.12), trimMat);
          mullion.position.set(side * (spec.w * 0.515), wheelR + 1.62, pz);
          g.add(mullion);
        }
      }

      // Raked panoramic front windshield + destination board
      const frontWin = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.88, 1.05, 0.1), glassMat);
      frontWin.position.set(0, wheelR + 1.56, -spec.l * 0.5 + 0.22);
      frontWin.rotation.x = 0.18;
      g.add(frontWin);

      // Rounded coach side mirrors sweeping forward from windshield brow
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.32, 8), trimMat);
        arm.rotation.z = Math.PI / 2;
        arm.position.set(side * (spec.w * 0.52), wheelR + 1.72, -spec.l * 0.5 + 0.22);
        g.add(arm);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), bodyMat);
        cap.scale.set(0.62, 1.35, 0.82);
        cap.position.set(side * (spec.w * 0.65), wheelR + 1.58, -spec.l * 0.5 + 0.18);
        g.add(cap);
      }

      // Twin rounded roof-mounted AC pods
      for (const az of [-1.8, 1.8]) {
        const acPod = new THREE.Mesh(this.busAcPodGeo, acMat);
        acPod.position.set(0, spec.h - 0.08, az);
        g.add(acPod);
      }

      // Crisp flush rear engine louver vent, panoramic rear window & sculpted bumper
      const busBackZ = spec.l * 0.475 + 0.14;
      const rearWin = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.78, 0.78, 0.08), glassMat);
      rearWin.position.set(0, wheelR + 1.66, busBackZ + 0.025);
      g.add(rearWin);
      const rearVent = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.68, 0.42, 0.08), trimMat);
      rearVent.position.set(0, wheelR + 0.62, busBackZ + 0.02);
      g.add(rearVent);
      for (let s = 0; s < 3; s++) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.60, 0.035, 0.09), stripeMat);
        louver.position.set(0, wheelR + 0.50 + s * 0.12, busBackZ + 0.03);
        g.add(louver);
      }
      const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.92, 0.22, 0.12), trimMat);
      rearBumper.position.set(0, wheelR + 0.08, busBackZ + 0.02);
      g.add(rearBumper);

      headLightY = wheelR + 0.44;
      tailLightY = wheelR + 0.56;
      noseHalfW = spec.w * 0.46;
      tailHalfW = spec.w * 0.46;
      frontZ = -spec.l * 0.475 - 0.18;
      rearZ = busBackZ + 0.04;
    } else {
      const cached = this.loftCache.get(kind)!;
      const bodyMesh = new THREE.Mesh(cached.geometry, [bodyMat, glassMat]);
      bodyMesh.castShadow = true;
      g.add(bodyMesh);

      const chromeMat = new THREE.MeshStandardMaterial({ color: '#dbe4ef', roughness: 0.22, metalness: 0.85 });
      const plateMat = new THREE.MeshStandardMaterial({ map: this.plateTex, roughness: 0.4 });
      const noseAtt = sampleBodyAttachment(cached.profile, -spec.l * 0.47);
      const tailAtt = sampleBodyAttachment(cached.profile, spec.l * 0.48);
      noseHalfW = noseAtt.halfW;
      tailHalfW = tailAtt.halfW;
      headLightY = noseAtt.beltY - 0.06;
      tailLightY = tailAtt.beltY - 0.09;

      // Sculpted front grille surround + horizontal chrome slats + lower intake
      const grille = new THREE.Mesh(new THREE.BoxGeometry(noseHalfW * 1.16, 0.18, 0.09), trimMat);
      grille.position.set(0, noseAtt.bottomY + 0.15, -spec.l * 0.49);
      g.add(grille);
      const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(noseHalfW * 1.04, 0.025, 0.10), chromeMat);
      grilleBar.position.set(0, noseAtt.bottomY + 0.18, -spec.l * 0.494);
      g.add(grilleBar);

      // Rear sporty diffuser + chrome exhaust tip(s)
      const diff = new THREE.Mesh(new THREE.BoxGeometry(tailHalfW * 1.38, 0.14, 0.08), trimMat);
      diff.position.set(0, tailAtt.bottomY + 0.08, spec.l * 0.492);
      g.add(diff);
      const exhaustXs = kind === 'hatch' ? [0.42] : [-0.46, 0.46];
      for (const ex of exhaustXs) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.14, 12), chromeMat);
        pipe.rotation.x = Math.PI / 2;
        pipe.position.set(ex, tailAtt.bottomY + 0.06, spec.l * 0.502);
        g.add(pipe);
      }

      // Crisp Front & Rear License Plates ("DH-251")
      const fPlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.03), plateMat);
      fPlate.position.set(0, noseAtt.bottomY + 0.05, -spec.l * 0.505);
      g.add(fPlate);
      const rPlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.03), plateMat);
      rPlate.position.set(0, tailAtt.bottomY + 0.34, spec.l * 0.504);
      g.add(rPlate);

      // Painted Side-View Mirrors & Chrome Door Handles along both flanks
      const mirrorZ = -spec.l * 0.16;
      const mirrorY = noseAtt.beltY + 0.22;
      for (const side of [-1, 1]) {
        const mStalk = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.05), trimMat);
        mStalk.position.set(side * (spec.w * 0.48), mirrorY, mirrorZ);
        g.add(mStalk);
        const mCap = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), bodyMat);
        mCap.scale.set(0.95, 0.62, 1.3);
        mCap.position.set(side * (spec.w * 0.57), mirrorY + 0.015, mirrorZ);
        g.add(mCap);

        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.028, 0.17), chromeMat);
        handle.position.set(side * (spec.w * 0.49), noseAtt.beltY - 0.05, -0.05);
        g.add(handle);
        if (kind === 'sedan' || kind === 'suv') {
          const rearHandle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.028, 0.17), chromeMat);
          rearHandle.position.set(side * (spec.w * 0.49), noseAtt.beltY - 0.05, 0.85);
          g.add(rearHandle);
        }
      }

      // Signature Anchored Roof Rails on SUVs & Rear Lip Spoiler on Coupes
      if (kind === 'suv') {
        const railLen = spec.l * 0.42;
        const railZ = 0.72;
        const railY = spec.h - 0.11;
        for (const side of [-1, 1]) {
          const rx = side * (spec.w * 0.30);
          const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, railLen, 8), chromeMat);
          rail.rotation.x = Math.PI / 2;
          rail.position.set(rx, railY, railZ);
          g.add(rail);
          for (const fz of [-railLen * 0.44, railLen * 0.44]) {
            const foot = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.08), trimMat);
            foot.position.set(rx, railY - 0.05, railZ + fz);
            g.add(foot);
          }
        }
      } else if (kind === 'coupe') {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.78, 0.045, 0.22), trimMat);
        wing.position.set(0, tailAtt.beltY + 0.12, spec.l * 0.44);
        g.add(wing);
        for (const side of [-1, 1]) {
          const st = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.12, 0.12), trimMat);
          st.position.set(side * (spec.w * 0.26), tailAtt.beltY + 0.05, spec.l * 0.44);
          g.add(st);
        }
      }
    }

    // Detailed Multi-Spoke Alloy Wheels (passenger) / Heavy-Duty Bolted Steel Rims (bus/truck)
    const isHeavy = kind === 'bus' || kind === 'truck';
    const wzOffsets =
      kind === 'bus'
        ? [-spec.l * 0.32, spec.l * 0.24, spec.l * 0.35]
        : kind === 'truck'
        ? [-spec.l * 0.35, spec.l * 0.20, spec.l * 0.33]
        : [-spec.l * 0.31, spec.l * 0.31];
    for (const wz of wzOffsets) {
      for (const side of [-1, 1] as const) {
        const w = this.buildAlloyWheel(wheelR, isHeavy, tireMat, side);
        w.position.set(side * (spec.w * 0.46), wheelR, wz);
        g.add(w);
        wheels.push(w as unknown as THREE.Mesh);
      }
    }

    // Headlights (-Z front) & Taillights (+Z rear) mounted flush on sculpted surface
    const headMat = new THREE.MeshBasicMaterial({ color: '#fef9c3' });
    const tailMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
    const blinkerLeft = new THREE.MeshBasicMaterial({ color: '#451a03' });
    const blinkerRight = new THREE.MeshBasicMaterial({ color: '#451a03' });

    const headX = noseHalfW * 0.68;
    const tailX = tailHalfW * 0.66;
    for (const side of [-1, 1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.09), headMat);
      hl.position.set(side * headX, headLightY, frontZ);
      hl.rotation.y = side * -0.14;
      g.add(hl);

      const hGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowSprite,
          color: '#fef08a',
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      hGlow.scale.set(1.5, 0.9, 1);
      hGlow.position.set(side * headX, headLightY, frontZ - 0.14);
      g.add(hGlow);
      headGlows.push(hGlow);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.08), tailMat);
      tl.position.set(side * tailX, tailLightY, rearZ);
      tl.rotation.y = side * 0.08;
      g.add(tl);

      const tGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowSprite,
          color: '#ff2b4a',
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      tGlow.scale.set(1.4, 0.72, 1);
      tGlow.position.set(side * tailX, tailLightY, rearZ + 0.14);
      g.add(tGlow);
      tailGlows.push(tGlow);

      // Amber blinkers on both front & rear corners
      const bMat = side < 0 ? blinkerLeft : blinkerRight;
      const bRear = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), bMat);
      bRear.position.set(side * (tailHalfW * 0.88), tailLightY + 0.01, rearZ - 0.01);
      g.add(bRear);

      const bFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), bMat);
      bFront.position.set(side * (noseHalfW * 0.88), headLightY + 0.01, frontZ + 0.01);
      g.add(bFront);
    }

    // Swap real-world GLB models onto traffic vehicles (shared pre-merged GPU geometry + random paint tints!)
    const glbChoice =
      kind === 'sedan'
        ? this.rand() < 0.55
          ? { url: '/traffic_car/corolla_2020.glb', len: spec.l, rotY: Math.PI, paintMats: ['paint_color'] }
          : { url: '/traffic_car/celsior.glb', len: spec.l, rotY: Math.PI, paintMats: ['racingaero03color00_body', 'racingaero02color04_bonnet'] }
        : kind === 'coupe'
        ? (() => {
            const cr = this.rand();
            if (cr < 0.38) return { url: '/traffic_car/porsche_taycan.glb', len: spec.l, rotY: Math.PI, paintMats: ['carpaint'] };
            if (cr < 0.72) return { url: '/traffic_car/bmw_m3_e36.glb', len: 4.43, rotY: Math.PI, paintMats: ['paint_shader_opaque', 'paint_shader_nodecal_opaque'] };
            return { url: '/traffic_car/bmw_m3_gtr.glb', len: 4.61, rotY: Math.PI, paintMats: ['body'] };
          })()
        : kind === 'suv'
        ? { url: '/traffic_car/jeep_trackhawk.glb', len: spec.l, rotY: Math.PI, paintMats: ['paint_material'] }
        : kind === 'truck'
        ? { url: '/traffic_car/tata_signa_truck.glb', len: spec.l, rotY: Math.PI, paintMats: [] }
        : kind === 'bus'
        ? { url: '/traffic_car/vanhool_bus.glb', len: spec.l, rotY: Math.PI, paintMats: [] }
        : null;

    if (glbChoice) {
      instantiateTrafficGlb(
        glbChoice.url,
        glbChoice.len,
        glbChoice.rotY,
        glbChoice.paintMats.length > 0 ? { paintMats: glbChoice.paintMats, colorHex } : undefined
      )
        .then((glbRoot) => {
          for (const child of [...g.children]) {
            if (child instanceof THREE.Sprite) continue;
            child.visible = false;
          }
          g.add(glbRoot);
        })
        .catch(() => {
          // Keep procedural fallback if GLB fails to load
        });
    }

    return { group: g, wheels, blinkerLeft, blinkerRight, headGlows, tailGlows };
  }

  private pickRandomKind(oncoming: boolean): TrafficKind {
    const r = this.rand();
    if (!oncoming && r < 0.11) return 'rickshaw'; // Iconic Bangladeshi rickshaw on same-direction lanes!
    if (r < 0.36) return 'sedan';
    if (r < 0.59) return 'suv';
    if (r < 0.82) return 'coupe';
    if (r < 0.93 || oncoming) return 'truck';
    return 'bus';
  }

  public launchRickshaw(car: TrafficCar, _sideDir: number, playerSpeedMps: number): void {
    if (car.flying) return;
    car.flying = true;
    car.flyTime = 0;
    car.flyDuration = 2.35;
    car.flyY = 0.25;
    // Always arc cleanly into the RIGHT open blue sky (away from the Sun/Moon flare on the left!)
    car.flyVx = 13 + this.rand() * 7;
    car.flyVy = 21 + this.rand() * 5;
    car.flyVz = -(40 + playerSpeedMps * 0.55);
    car.flyRotX = 9.5 + this.rand() * 4.5;
    car.flyRotY = 8 + this.rand() * 4;
    car.flyRotZ = -(10 + this.rand() * 5);
    car.nearMissed = true;
    car.blinkerDir = 0;
  }

  private canSpawnAt(lane: number, z: number, minGap: number): boolean {
    for (const c of this.cars) {
      if (c.flying) continue;
      if ((c.lane === lane || c.targetLane === lane) && Math.abs(c.z - z) < minGap + c.length * 0.6) {
        return false;
      }
    }
    // Fair-play wall prevention: never block all 4 lanes within 14m window
    const blockedLanes = new Set<number>([lane]);
    for (const c of this.cars) {
      if (Math.abs(c.z - z) < 16) {
        blockedLanes.add(c.lane);
      }
    }
    return blockedLanes.size < 4;
  }

  private trySpawn(trafficMode: TrafficMode, intensity: number): void {
    // Spawn beyond horizon fog (Day 360m / Sunset 310m / Night 250m) so cars fade in naturally with zero pop-in
    const spawnZ = -325 - this.rand() * 55;
    const lane = Math.floor(this.rand() * 4);
    const oncoming = trafficMode === 'twoway' && lane < 2;
    const kind = this.pickRandomKind(oncoming);
    const spec = VEHICLE_SPECS[kind];

    if (!this.canSpawnAt(lane, spawnZ, spec.l + 11 - Math.min(3, intensity * 2))) return;

    const color = VEHICLE_PALETTE[Math.floor(this.rand() * VEHICLE_PALETTE.length)];
    const meshData = this.buildVehicleMesh(kind, color);
    const baseSpeed = spec.minSpd + this.rand() * (spec.maxSpd - spec.minSpd);

    meshData.group.position.set(LANE_CENTERS[lane], 0, spawnZ);
    // Rotate oncoming cars 180° around Y so headlights face the player
    meshData.group.rotation.y = oncoming ? Math.PI : 0;

    const car: TrafficCar = {
      group: meshData.group,
      kind,
      lane,
      targetLane: lane,
      x: LANE_CENTERS[lane],
      z: spawnZ,
      speedMps: baseSpeed,
      baseSpeedMps: baseSpeed,
      oncoming,
      width: spec.w,
      length: spec.l,
      height: spec.h,
      wheels: meshData.wheels,
      blinkerLeft: meshData.blinkerLeft,
      blinkerRight: meshData.blinkerRight,
      blinkerDir: 0,
      blinkerTimer: 0,
      laneChangeCooldown: 3.5 + this.rand() * 5,
      yieldingToPlayer: false,
      yieldRewarded: false,
      nearMissed: false,
      headGlows: meshData.headGlows,
      tailGlows: meshData.tailGlows,
    };

    this.updateGlowVisibility(car);
    this.group.add(car.group);
    this.cars.push(car);
  }

  private isLaneClearForSwitch(car: TrafficCar, targetLane: number): boolean {
    if (targetLane < 0 || targetLane > 3) return false;
    // Keep same-direction cars on their side in two-way mode
    if (car.oncoming && targetLane >= 2) return false;
    if (!car.oncoming && targetLane < 2) {
      // Only check if two-way not enforced on this car: check by existing neighbors
      const hasOncoming = this.cars.some((c) => c.oncoming);
      if (hasOncoming) return false;
    }

    for (const other of this.cars) {
      if (other === car || other.flying) continue;
      if (other.lane === targetLane || other.targetLane === targetLane) {
        if (Math.abs(other.z - car.z) < (car.length + other.length) * 0.5 + 9) {
          return false;
        }
      }
    }
    return true;
  }

  public triggerYieldAlert(playerX: number, trafficMode: TrafficMode, onYield: () => void): void {
    // Player honked or flashed headlights — make the closest car ahead in player's lane politely move aside!
    let closest: TrafficCar | null = null;
    let bestDist = 52;
    for (const c of this.cars) {
      if (c.oncoming) continue;
      if (c.z > -4 || c.z < -56) continue;
      if (Math.abs(c.x - playerX) > 2.1) continue;
      if (c.blinkerDir !== 0) continue;
      const dist = -c.z;
      if (dist < bestDist) {
        bestDist = dist;
        closest = c;
      }
    }
    if (!closest) return;

    const candidates = trafficMode === 'twoway' ? [2, 3].filter((l) => l !== closest!.lane) : [closest.lane - 1, closest.lane + 1];
    for (const cand of candidates) {
      if (this.isLaneClearForSwitch(closest, cand)) {
        closest.targetLane = cand;
        closest.blinkerDir = cand < closest.lane ? -1 : 1;
        closest.blinkerTimer = 0.25; // React quickly to horn/flash!
        closest.yieldingToPlayer = true;
        if (!closest.yieldRewarded) {
          closest.yieldRewarded = true;
          onYield();
        }
        break;
      }
    }
  }

  public update(
    dt: number,
    playerSpeedMps: number,
    trafficMode: TrafficMode,
    difficultyIntensity: number,
    playerDistanceM = 0
  ): void {
    this.blinkerPhase += dt * 7.2;
    const blinkOn = Math.sin(this.blinkerPhase) > 0;

    // Strictly paced global autonomous lane changes:
    // First 10 km -> 1 lane change every 15s; after 10 km -> 1 every 10s
    const laneChangeInterval = playerDistanceM < 10000 ? 15.0 : 10.0;
    this.globalLaneChangeTimer -= dt;
    if (this.globalLaneChangeTimer <= 0) {
      const minLane = trafficMode === 'twoway' ? 2 : 0;
      const eligible = this.cars.filter(
        (c) => !c.oncoming && c.kind !== 'bus' && c.kind !== 'truck' && c.kind !== 'rickshaw' && c.blinkerDir === 0 && c.z < -38 && c.z > -150
      );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(this.rand() * eligible.length)];
        const dir = this.rand() > 0.5 ? 1 : -1;
        const cand = chosen.lane + dir;
        const altCand = chosen.lane - dir;
        const target =
          cand >= minLane && cand <= 3 && this.isLaneClearForSwitch(chosen, cand)
            ? cand
            : altCand >= minLane && altCand <= 3 && this.isLaneClearForSwitch(chosen, altCand)
            ? altCand
            : -1;
        if (target >= 0) {
          chosen.targetLane = target;
          chosen.blinkerDir = target < chosen.lane ? -1 : 1;
          chosen.blinkerTimer = 1.25; // Telegraph clearly for 1.25s before shifting!
          this.globalLaneChangeTimer = laneChangeInterval;
        } else {
          this.globalLaneChangeTimer = 1.0; // Retry briefly if no safe lane existed
        }
      } else {
        this.globalLaneChangeTimer = 1.0;
      }
    }

    // Adaptive spawning based on difficulty & player speed (scaled for the wider 380m horizon)
    this.spawnTimer -= dt;
    const maxCars = Math.min(24, Math.round(14 + difficultyIntensity * 8));
    if (this.spawnTimer <= 0 && this.cars.length < maxCars) {
      this.trySpawn(trafficMode, difficultyIntensity);
      const speedFactor = Math.max(0.45, 38 / Math.max(20, playerSpeedMps));
      this.spawnTimer = (0.58 + this.rand() * 0.55) * speedFactor * Math.max(0.65, 1 - difficultyIntensity * 0.3);
    }

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];

      // Comedic sky-launch physics for hit rickshaws: fly up, spin wildly, shrink & vanish!
      if (c.flying) {
        c.flyTime = (c.flyTime ?? 0) + dt;
        const dur = c.flyDuration ?? 2.35;
        const t = c.flyTime / dur;
        if (t >= 1) {
          // Classic cartoon "blasting off again!" sky star twinkle right where the rickshaw vanishes!
          this.spawnSkyTwinkle(c.x, c.flyY ?? 20, c.z);
          this.group.remove(c.group);
          this.cars.splice(i, 1);
          continue;
        }
        c.x += (c.flyVx ?? 0) * dt;
        c.flyY = (c.flyY ?? 0) + (c.flyVy ?? 24) * dt;
        c.flyVy = (c.flyVy ?? 24) - 6.5 * dt; // Gentle cartoon arc toward the sky
        c.z += (c.flyVz ?? -50) * dt;
        c.group.position.set(c.x, c.flyY, c.z);
        c.group.rotation.x += (c.flyRotX ?? 10) * dt;
        c.group.rotation.y += (c.flyRotY ?? 8) * dt;
        c.group.rotation.z += (c.flyRotZ ?? 10) * dt;
        const s = Math.max(0.01, 1 - Math.pow(t, 1.3));
        c.group.scale.setScalar(s);
        for (const w of c.wheels) {
          w.rotation.x -= 28 * dt;
        }
        continue;
      }

      // Relative longitudinal motion
      const worldForwardVel = c.oncoming ? -c.speedMps : c.speedMps;
      c.z += (playerSpeedMps - worldForwardVel) * dt;

      // Prevent rear-ending slower cars in same lane
      let desiredSpeed = c.baseSpeedMps;
      for (const other of this.cars) {
        if (other === c || other.flying || other.oncoming !== c.oncoming) continue;
        if (other.lane === c.lane || other.targetLane === c.lane) {
          const dz = c.oncoming ? other.z - c.z : c.z - other.z;
          const safeGap = (c.length + other.length) * 0.5 + 8;
          if (dz > 0 && dz < safeGap) {
            desiredSpeed = Math.max(TRAFFIC_MIN_MPS, Math.min(desiredSpeed, other.speedMps));
          }
        }
      }
      c.speedMps = THREE.MathUtils.clamp(
        c.speedMps + (desiredSpeed - c.speedMps) * Math.min(1, dt * 4),
        TRAFFIC_MIN_MPS,
        TRAFFIC_MAX_MPS
      );

      // Execute lane switch smoothly after blinker telegraph
      if (c.blinkerDir !== 0) {
        if (c.blinkerTimer > 0) {
          c.blinkerTimer -= dt;
        } else {
          const targetX = LANE_CENTERS[c.targetLane];
          const diff = targetX - c.x;
          const latSpeed = c.yieldingToPlayer ? 5.2 : 2.9;
          const step = Math.sign(diff) * Math.min(Math.abs(diff), latSpeed * dt);
          c.x += step;
          c.group.rotation.y = (c.oncoming ? Math.PI : 0) - Math.sign(diff) * 0.08;
          if (Math.abs(diff) < 0.05) {
            c.x = targetX;
            c.lane = c.targetLane;
            c.blinkerDir = 0;
            c.yieldingToPlayer = false;
            c.group.rotation.y = c.oncoming ? Math.PI : 0;
          }
        }
      }

      // Update blinker light colors
      const amberOn = 0xf59e0b;
      const amberOff = 0x451a03;
      c.blinkerLeft.color.setHex(c.blinkerDir === -1 && blinkOn ? amberOn : amberOff);
      c.blinkerRight.color.setHex(c.blinkerDir === 1 && blinkOn ? amberOn : amberOff);

      // Real rolling physics: omega = v / r so every wheel rotates accurately without slipping!
      const wheelR =
        c.kind === 'truck' || c.kind === 'bus'
          ? 0.46
          : c.kind === 'suv'
          ? 0.39
          : c.kind === 'rickshaw'
          ? 0.37
          : 0.33;
      const wheelSpin = (c.speedMps / wheelR) * dt;
      for (const w of c.wheels) {
        w.rotation.x -= wheelSpin;
      }

      c.group.position.set(c.x, 0, c.z);

      // Despawn far behind or past the extended spawn horizon
      if (c.z > 32 || c.z < -420) {
        this.group.remove(c.group);
        this.cars.splice(i, 1);
      }
    }

    // Animate cartoon sky twinkle starbursts!
    for (let i = this.twinkles.length - 1; i >= 0; i--) {
      const tw = this.twinkles[i];
      tw.age += dt;
      if (tw.age < 0) {
        tw.sprite.visible = false;
        continue;
      }
      tw.sprite.visible = true;
      const p = tw.age / tw.duration;
      if (p >= 1) {
        this.group.remove(tw.sprite);
        (tw.sprite.material as THREE.SpriteMaterial).dispose();
        this.twinkles.splice(i, 1);
        continue;
      }
      // Crisp pop-in flash then smooth shrink-out!
      const pop = p < 0.22 ? Math.sin((p / 0.22) * (Math.PI / 2)) : Math.pow(1 - (p - 0.22) / 0.78, 1.45);
      const s = Math.max(0.01, tw.baseScale * pop);
      tw.sprite.scale.set(s, s, 1);
      const mat = tw.sprite.material as THREE.SpriteMaterial;
      mat.opacity = Math.max(0, Math.min(1, pop * 1.15));
      mat.rotation = p * 1.35;
    }
  }
}
