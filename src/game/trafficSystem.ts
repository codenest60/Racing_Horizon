import * as THREE from 'three';
import { buildLoftedCarGeometry, sampleBodyAttachment, type CompiledProfile } from './carMath';
import { LANE_CENTERS, type EnvironmentTheme, type TrafficMode } from './types';

export type TrafficKind = 'sedan' | 'suv' | 'coupe' | 'hatch' | 'truck' | 'bus';

export interface TrafficCar {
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
}

const VEHICLE_PALETTE = [
  '#f8fafc', '#cbd5e1', '#64748b', '#1e293b', '#dc2626',
  '#2563eb', '#0284c7', '#16a34a', '#ca8a04', '#ea580c',
  '#7c3aed', '#be123c', '#0f766e',
];

const VEHICLE_SPECS: Record<TrafficKind, { w: number; l: number; h: number; minSpd: number; maxSpd: number }> = {
  sedan: { w: 1.86, l: 4.35, h: 1.42, minSpd: 18, maxSpd: 29 },
  hatch: { w: 1.78, l: 3.85, h: 1.45, minSpd: 17, maxSpd: 27 },
  coupe: { w: 1.9, l: 4.3, h: 1.28, minSpd: 23, maxSpd: 35 },
  suv: { w: 2.02, l: 4.75, h: 1.82, minSpd: 18, maxSpd: 28 },
  truck: { w: 2.38, l: 7.4, h: 3.15, minSpd: 14, maxSpd: 21 },
  bus: { w: 2.46, l: 9.8, h: 3.05, minSpd: 13, maxSpd: 19 },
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
  private isNight = false;
  private blinkerPhase = 0;
  private rng: (() => number) | null = null;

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
    this.spawnTimer = 0.3;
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

    if (kind === 'truck') {
      // Cab
      const cab = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.94, 1.85, 2.0), bodyMat);
      cab.position.set(0, wheelR + 1.05, -spec.l * 0.5 + 1.1);
      cab.castShadow = true;
      g.add(cab);

      const wind = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.86, 0.72, 0.1), glassMat);
      wind.position.set(0, wheelR + 1.48, -spec.l * 0.5 + 0.08);
      g.add(wind);

      // Cargo box
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(spec.w, spec.h - wheelR - 0.15, spec.l - 2.3),
        new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.65 })
      );
      box.position.set(0, wheelR + (spec.h - wheelR) * 0.52, 1.15);
      box.castShadow = true;
      g.add(box);
    } else if (kind === 'bus') {
      const busBody = new THREE.Mesh(new THREE.BoxGeometry(spec.w, spec.h - wheelR, spec.l), bodyMat);
      busBody.position.set(0, wheelR + (spec.h - wheelR) * 0.5, 0);
      busBody.castShadow = true;
      g.add(busBody);

      // Side window strip
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(spec.w + 0.02, 0.95, spec.l * 0.88), glassMat);
      winBand.position.set(0, wheelR + 1.75, 0);
      g.add(winBand);

      const frontWin = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.88, 1.1, 0.08), glassMat);
      frontWin.position.set(0, wheelR + 1.65, -spec.l * 0.5 - 0.01);
      g.add(frontWin);
    } else {
      const cached = this.loftCache.get(kind)!;
      const bodyMesh = new THREE.Mesh(cached.geometry, [bodyMat, glassMat]);
      bodyMesh.castShadow = true;
      g.add(bodyMesh);

      const noseAtt = sampleBodyAttachment(cached.profile, -spec.l * 0.47);
      const tailAtt = sampleBodyAttachment(cached.profile, spec.l * 0.48);
      noseHalfW = noseAtt.halfW;
      tailHalfW = tailAtt.halfW;
      headLightY = noseAtt.beltY - 0.06;
      tailLightY = tailAtt.beltY - 0.09;

      // Subtle dark front grille & rear valance tucked flush into nose/tail
      const grille = new THREE.Mesh(new THREE.BoxGeometry(noseHalfW * 1.15, 0.16, 0.09), trimMat);
      grille.position.set(0, noseAtt.bottomY + 0.14, -spec.l * 0.49);
      g.add(grille);
    }

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.24, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const wzOffsets = kind === 'truck' || kind === 'bus' ? [-spec.l * 0.34, spec.l * 0.3] : [-spec.l * 0.31, spec.l * 0.31];
    for (const wz of wzOffsets) {
      for (const side of [-1, 1]) {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.position.set(side * (spec.w * 0.46), wheelR, wz);
        g.add(w);
        wheels.push(w);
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
      hl.position.set(side * headX, headLightY, -spec.l * 0.482);
      hl.rotation.y = side * -0.18;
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
      hGlow.position.set(side * headX, headLightY, -spec.l * 0.5 - 0.12);
      g.add(hGlow);
      headGlows.push(hGlow);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.08), tailMat);
      tl.position.set(side * tailX, tailLightY, spec.l * 0.488);
      tl.rotation.y = side * 0.12;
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
      tGlow.position.set(side * tailX, tailLightY, spec.l * 0.5 + 0.14);
      g.add(tGlow);
      tailGlows.push(tGlow);

      // Amber blinkers on both front & rear corners
      const bMat = side < 0 ? blinkerLeft : blinkerRight;
      const bRear = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), bMat);
      bRear.position.set(side * (tailHalfW * 0.88), tailLightY + 0.01, spec.l * 0.482);
      g.add(bRear);

      const bFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), bMat);
      bFront.position.set(side * (noseHalfW * 0.88), headLightY + 0.01, -spec.l * 0.476);
      g.add(bFront);
    }

    return { group: g, wheels, blinkerLeft, blinkerRight, headGlows, tailGlows };
  }

  private pickRandomKind(oncoming: boolean): TrafficKind {
    const r = this.rand();
    if (r < 0.28) return 'sedan';
    if (r < 0.48) return 'hatch';
    if (r < 0.68) return 'suv';
    if (r < 0.82) return 'coupe';
    if (r < 0.93 || oncoming) return 'truck';
    return 'bus';
  }

  private canSpawnAt(lane: number, z: number, minGap: number): boolean {
    for (const c of this.cars) {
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
    const spawnZ = -195 - this.rand() * 45;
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
      if (other === car) continue;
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

  public update(dt: number, playerSpeedMps: number, trafficMode: TrafficMode, difficultyIntensity: number): void {
    this.blinkerPhase += dt * 7.2;
    const blinkOn = Math.sin(this.blinkerPhase) > 0;

    // Adaptive spawning based on difficulty & player speed
    this.spawnTimer -= dt;
    const maxCars = Math.min(18, Math.round(10 + difficultyIntensity * 6));
    if (this.spawnTimer <= 0 && this.cars.length < maxCars) {
      this.trySpawn(trafficMode, difficultyIntensity);
      const speedFactor = Math.max(0.45, 38 / Math.max(20, playerSpeedMps));
      this.spawnTimer = (0.58 + this.rand() * 0.55) * speedFactor * Math.max(0.65, 1 - difficultyIntensity * 0.3);
    }

    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];

      // Relative longitudinal motion
      const worldForwardVel = c.oncoming ? -c.speedMps : c.speedMps;
      c.z += (playerSpeedMps - worldForwardVel) * dt;

      // Prevent rear-ending slower cars in same lane
      let desiredSpeed = c.baseSpeedMps;
      for (const other of this.cars) {
        if (other === c || other.oncoming !== c.oncoming) continue;
        if (other.lane === c.lane || other.targetLane === c.lane) {
          const dz = c.oncoming ? other.z - c.z : c.z - other.z;
          const safeGap = (c.length + other.length) * 0.5 + 8;
          if (dz > 0 && dz < safeGap) {
            desiredSpeed = Math.min(desiredSpeed, other.speedMps * 0.94);
          }
        }
      }
      c.speedMps += (desiredSpeed - c.speedMps) * Math.min(1, dt * 4);

      // Occasional fair telegraphed lane changes (never oncoming trucks/buses)
      if (!c.oncoming && c.kind !== 'bus' && c.kind !== 'truck' && c.z < -38 && c.z > -150) {
        c.laneChangeCooldown -= dt;
        if (c.laneChangeCooldown <= 0 && c.blinkerDir === 0) {
          const dir = this.rand() > 0.5 ? 1 : -1;
          const cand = c.lane + dir;
          const minLane = trafficMode === 'twoway' ? 2 : 0;
          if (cand >= minLane && cand <= 3 && this.isLaneClearForSwitch(c, cand)) {
            c.targetLane = cand;
            c.blinkerDir = dir as -1 | 1;
            c.blinkerTimer = 1.25; // Telegraph clearly for 1.25s before shifting!
          }
          c.laneChangeCooldown = 6 + this.rand() * 8;
        }
      }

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

      // Rotate wheels
      const wheelSpin = c.speedMps * dt * 2.7;
      for (const w of c.wheels) {
        w.rotation.x -= wheelSpin;
      }

      c.group.position.set(c.x, 0, c.z);

      // Despawn far behind or way ahead
      if (c.z > 32 || c.z < -265) {
        this.group.remove(c.group);
        this.cars.splice(i, 1);
      }
    }
  }
}
