import * as THREE from 'three';
import { BIRD_PALETTES, createColorfulBird, type BirdRig } from './birdBuilder';
import { loadGlbCached } from './glbCarLoader';
import { buildRoadTexture, type TextureBundle } from './textures';
import { ROAD_WIDTH, type EnvironmentTheme, type TrafficMode } from './types';

export type WorldBiome = 'valley' | 'jungle' | 'desert';

interface AnimatedAnimal {
  group: THREE.Group;
  kind: 'giraffe' | 'hippo' | 'elephant';
  part: THREE.Object3D;
  phase: number;
  baseY: number;
}

interface AnimatedTreeBird {
  rig: BirdRig;
  mode: 'perched' | 'circling';
  phase: number;
  flapSpeed: number;
  basePos: THREE.Vector3;
  treeCenter: THREE.Vector3;
  radialX: number;
  radialZ: number;
  baseRadius: number;
  topRadius: number;
  minY: number;
  maxY: number;
  climbSpeed: number;
  peekSpeed: number;
  peekDepth: number;
  orbitRadius: number;
  orbitSpeed: number;
  orbitHeight: number;
  hopTimer: number;
  flutterTimer: number;
  baseYaw: number;
}

interface WorldSegment {
  group: THREE.Group;
  valleyGroup: THREE.Group;
  jungleGroup: THREE.Group;
  desertGroup: THREE.Group;
  valleyBirdsGroup: THREE.Group;
  jungleBirdsGroup: THREE.Group;
  valleySign?: THREE.Mesh;
  jungleSign?: THREE.Mesh;
  desertSign?: THREE.Mesh;
  turbineRotors: { rotor: THREE.Group; speed: number }[];
  animals: AnimatedAnimal[];
  valleyBirds: AnimatedTreeBird[];
  jungleBirds: AnimatedTreeBird[];
  lampBulbs: THREE.MeshBasicMaterial[];
  lampGlows: THREE.Sprite[];
  grassMats: THREE.MeshStandardMaterial[];
  biome: WorldBiome;
  zStart: number;
}

const SEGMENT_LENGTH = 70;
const SEGMENT_COUNT = 8;
const BIOME_CYCLE_M = 20000;
const JUNGLE_START_M = 8000;
const JUNGLE_END_M = 14000;
const DESERT_START_M = 14000;
const DESERT_END_M = 20000;

export class WorldSystem {
  public readonly group = new THREE.Group();
  private readonly segments: WorldSegment[] = [];
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly roadTextures: Record<EnvironmentTheme, Record<TrafficMode, THREE.CanvasTexture>>;
  private readonly grassTextures: Record<EnvironmentTheme, THREE.CanvasTexture>;
  private readonly skyMesh: THREE.Mesh;
  private readonly sunFlareSprite: THREE.Sprite;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly rainSystem: THREE.Points;
  private readonly rainPositions: Float32Array;
  private readonly checkpointGate: THREE.Group;
  private currentTheme: EnvironmentTheme = 'day';
  private currentTrafficMode: TrafficMode = 'twoway';
  private currentBiome: WorldBiome = 'valley';
  private animTime = 0;
  private jungleSignTex: THREE.CanvasTexture;
  private valleySignTex: THREE.CanvasTexture;
  private desertSignTex: THREE.CanvasTexture;
  private sandTex: THREE.CanvasTexture;
  private giraffeCoatTex: THREE.CanvasTexture;
  private readonly baseFogColor = new THREE.Color('#c8e4fa');
  private readonly jungleFogColor = new THREE.Color('#b6dec1');
  private readonly desertFogColor = new THREE.Color('#edd2a4');
  private readonly baseGrassTint = new THREE.Color('#ffffff');
  private readonly jungleGrassTint = new THREE.Color('#c4e8a4');
  private readonly desertSandTint = new THREE.Color('#f4d6a0');
  private readonly desertRockMat = new THREE.MeshStandardMaterial({ color: '#b46941', roughness: 0.94 });
  private readonly desertDuneMat = new THREE.MeshStandardMaterial({ color: '#e6be7e', roughness: 0.96, metalness: 0.02 });
  private readonly _tmpFogColor = new THREE.Color();
  private readonly _tmpGroundTint = new THREE.Color();
  private readonly pineTrunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 2.4, 8);
  private readonly pineTrunkMat = new THREE.MeshStandardMaterial({ color: '#4e3524', roughness: 0.92 });
  private readonly pineTierGeos: THREE.BufferGeometry[] = [];
  private readonly pineTierMats: THREE.MeshStandardMaterial[] = [];
  private readonly acaciaBarkMat = new THREE.MeshStandardMaterial({ color: '#5c3d26', roughness: 0.94 });
  private readonly acaciaLeafMats = [
    new THREE.MeshStandardMaterial({ color: '#1e5b27', roughness: 0.88 }),
    new THREE.MeshStandardMaterial({ color: '#2f7a2d', roughness: 0.86 }),
    new THREE.MeshStandardMaterial({ color: '#458e34', roughness: 0.84 }),
  ];
  private readonly palmTrunkMat = new THREE.MeshStandardMaterial({ color: '#7c5636', roughness: 0.92 });
  private readonly palmFrondMat = new THREE.MeshStandardMaterial({ color: '#2d8a34', roughness: 0.78, side: THREE.DoubleSide });
  private readonly palmCoconutMat = new THREE.MeshStandardMaterial({ color: '#5c3818', roughness: 0.85 });
  private readonly bushMats = [
    new THREE.MeshStandardMaterial({ color: '#1c5425', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ color: '#2a722c', roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ color: '#3d8b35', roughness: 0.9 }),
  ];
  private readonly bushFernMat = new THREE.MeshStandardMaterial({ color: '#3b8c32', roughness: 0.82, side: THREE.DoubleSide });
  private readonly turbineWhiteMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.45, metalness: 0.15 });
  private readonly turbineHubMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4, metalness: 0.25 });
  private birdsVisibleInMirror = true;

  constructor(private readonly scene: THREE.Scene, private readonly textures: TextureBundle) {
    this.scene.add(this.group);

    this.roadTextures = {
      day: {
        oneway: buildRoadTexture('day', false),
        twoway: buildRoadTexture('day', true),
      },
      sunset: {
        oneway: buildRoadTexture('sunset', false),
        twoway: buildRoadTexture('sunset', true),
      },
      night: {
        oneway: buildRoadTexture('night', false),
        twoway: buildRoadTexture('night', true),
      },
    };
    for (const theme of ['day', 'sunset', 'night'] as EnvironmentTheme[]) {
      for (const mode of ['oneway', 'twoway'] as TrafficMode[]) {
        this.roadTextures[theme][mode].repeat.set(1, 2.2);
      }
    }

    this.grassTextures = {
      day: this.textures.grassDay,
      sunset: this.textures.grassSunset,
      night: this.textures.grassNight,
    };

    this.roadMat = new THREE.MeshStandardMaterial({
      map: this.roadTextures.day.twoway,
      roughness: 0.72,
      metalness: 0.08,
    });

    // Sky dome with fluffy clouds
    const skyGeo = new THREE.SphereGeometry(420, 28, 18);
    const skyMat = new THREE.MeshBasicMaterial({ map: this.textures.skyDay, side: THREE.BackSide, fog: false });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(this.skyMesh);

    // Bright glowing Sun / Moon lens flare sprite
    this.sunFlareSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.textures.sunFlare,
        color: '#ffffff',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    this.sunFlareSprite.scale.set(92, 92, 1);
    this.sunFlareSprite.position.set(-48, 76, -260);
    this.group.add(this.sunFlareSprite);

    // Lights
    this.hemiLight = new THREE.HemisphereLight('#d4eeff', '#4d7c2f', 1.2);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.42);
    this.scene.add(this.ambientLight);

    this.dirLight = new THREE.DirectionalLight('#fffbe8', 2.05);
    this.dirLight.position.set(-36, 62, -45);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(512, 512);
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 160;
    const d = 34;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.scene.add(this.dirLight);

    this.jungleSignTex = this.buildJungleSignTexture();
    this.valleySignTex = this.buildValleySignTexture();
    this.desertSignTex = this.buildDesertSignTexture();
    this.sandTex = this.buildDesertSandTexture();
    this.desertDuneMat.map = this.sandTex;
    this.giraffeCoatTex = this.buildGiraffeCoatTexture();

    // Precompute shared unit-scale scalloped pine tree tiers once (cuts ~250 redundant geometries/materials!)
    const pineGreens = ['#1f4d26', '#285e2b', '#2f6e30', '#387b35'];
    for (let tier = 0; tier < 4; tier++) {
      const rTier = 2.35 - tier * 0.44;
      const coneGeo = new THREE.ConeGeometry(rTier, 2.65 - tier * 0.2, 12, 3);
      const pos = coneGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const r = Math.hypot(x, z);
        if (r > 0.05) {
          const ang = Math.atan2(z, x);
          const wave = 1 + 0.14 * Math.sin(ang * 7 + tier * 1.4);
          const droop = -0.22 * (r / rTier);
          pos.setXYZ(i, x * wave, y + droop, z * wave);
        }
      }
      coneGeo.computeVertexNormals();
      this.pineTierGeos.push(coneGeo);
      this.pineTierMats.push(new THREE.MeshStandardMaterial({ color: pineGreens[tier], roughness: 0.88 }));
    }

    // Endless scenic highway segments
    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const seg = this.createSegment(i);
      seg.zStart = -i * SEGMENT_LENGTH + 45;
      seg.group.position.z = seg.zStart;
      this.group.add(seg.group);
      this.segments.push(seg);
    }

    // Time Attack Checkpoint Arch
    this.checkpointGate = this.createCheckpointGate();
    this.checkpointGate.visible = false;
    this.group.add(this.checkpointGate);

    // Rain particle streaks (Night Rain mode)
    const rainCount = 900;
    this.rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 44;
      this.rainPositions[i * 3 + 1] = Math.random() * 20;
      this.rainPositions[i * 3 + 2] = -Math.random() * 68 + 8;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: '#bae6fd',
      size: 0.22,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.rainSystem = new THREE.Points(rainGeo, rainMat);
    this.rainSystem.visible = false;
    this.group.add(this.rainSystem);

    this.applyTheme('day', 'twoway');
    this.loadEnvironmentGlbs();
  }

  // ===== MATHEMATICAL / PARAMETRIC SCULPTING HELPERS =====

  // Sweeps a circular cross-section along any 3D curve with a smooth custom radius(t) profile (t in [0, 1])
  private createTaperedTubeGeometry(
    curve: THREE.Curve<THREE.Vector3>,
    tubularSegments: number,
    radialSegments: number,
    radiusFn: (t: number) => number,
    capEnds = true
  ): THREE.BufferGeometry {
    const frames = curve.computeFrenetFrames(tubularSegments, false);
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const p = new THREE.Vector3();
    const v = new THREE.Vector3();

    for (let i = 0; i <= tubularSegments; i++) {
      const t = i / tubularSegments;
      curve.getPointAt(t, p);
      const r = Math.max(0.004, radiusFn(t));
      const N = frames.normals[i];
      const B = frames.binormals[i];
      for (let j = 0; j <= radialSegments; j++) {
        const u = j / radialSegments;
        const theta = u * Math.PI * 2;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        v.set(
          p.x + r * (cos * N.x + sin * B.x),
          p.y + r * (cos * N.y + sin * B.y),
          p.z + r * (cos * N.z + sin * B.z)
        );
        positions.push(v.x, v.y, v.z);
        uvs.push(u, t);
      }
    }

    const row = radialSegments + 1;
    for (let i = 0; i < tubularSegments; i++) {
      for (let j = 0; j < radialSegments; j++) {
        const a = i * row + j;
        const b = (i + 1) * row + j;
        const c = (i + 1) * row + (j + 1);
        const d = i * row + (j + 1);
        indices.push(a, b, d, b, c, d);
      }
    }

    if (capEnds) {
      const addCap = (atEnd: boolean) => {
        const t = atEnd ? 1 : 0;
        curve.getPointAt(t, p);
        const centerIdx = positions.length / 3;
        positions.push(p.x, p.y, p.z);
        uvs.push(0.5, t);
        const ringOffset = (atEnd ? tubularSegments : 0) * row;
        for (let j = 0; j < radialSegments; j++) {
          if (atEnd) {
            indices.push(ringOffset + j, ringOffset + j + 1, centerIdx);
          } else {
            indices.push(ringOffset + j + 1, ringOffset + j, centerIdx);
          }
        }
      };
      addCap(false);
      addCap(true);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // Harmonic 3D organic displacement so canopies, bushes, and boulders never look like flat cylinders/boxes
  private displaceOrganicGeometry(geo: THREE.BufferGeometry, amp: number, freq: number, seed: number): THREE.BufferGeometry {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n =
        Math.sin(x * freq + seed) * Math.cos(y * freq * 1.15 - seed * 0.7) * Math.sin(z * freq * 0.9 + seed * 1.3) +
        0.45 * Math.cos(x * freq * 2.1 - z * freq * 1.7 + seed);
      const s = 1 + n * amp;
      pos.setXYZ(i, x * s, y * (1 + n * amp * 0.65), z * s);
    }
    geo.computeVertexNormals();
    return geo;
  }

  // Parabolic gravity-drooping curved palm frond ribbon with V-creased midrib & tapered tip
  private createArchingPalmFrondGeometry(len: number, maxWidth: number, droop: number): THREE.BufferGeometry {
    const segs = 12;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = t * len;
      // Realistic catenary/parabolic gravity bend: rises slightly then arcs gracefully down
      const yMid = Math.sin(t * Math.PI * 0.62) * (len * 0.16) - t * t * droop;
      const width = maxWidth * Math.sin(Math.pow(t, 0.72) * Math.PI) * (1 - t * 0.18);
      const crease = width * 0.24;
      positions.push(
        -width, yMid - crease, z,
        0, yMid + crease * 0.35, z,
        width, yMid - crease, z
      );
    }
    for (let i = 0; i < segs; i++) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
      indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // Procedural Voronoi-cell reticulated giraffe coat texture (authentic organic patches, zero boxes!)
  private buildGiraffeCoatTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 42; i++) {
      pts.push({ x: Math.random() * size, y: Math.random() * size });
    }
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let d1 = 1e9;
        let d2 = 1e9;
        for (let k = 0; k < pts.length; k++) {
          let dx = Math.abs(x - pts[k].x);
          let dy = Math.abs(y - pts[k].y);
          if (dx > size * 0.5) dx = size - dx;
          if (dy > size * 0.5) dy = size - dy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
        const edge = d2 - d1;
        const idx = (y * size + x) * 4;
        if (edge < 3.4) {
          // Cream-gold reticulated fur lines
          data[idx] = 242;
          data[idx + 1] = 213;
          data[idx + 2] = 148;
        } else {
          // Warm chestnut-brown patch
          const shade = 0.85 + Math.sin(x * 0.08 + y * 0.05) * 0.12;
          data[idx] = Math.min(255, Math.round(138 * shade));
          data[idx + 1] = Math.min(255, Math.round(78 * shade));
          data[idx + 2] = Math.min(255, Math.round(36 * shade));
        }
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.5, 1.5);
    return tex;
  }

  private buildValleySignTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0d5e3a';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#e2f5ea';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BREEZEWAY RIDGE', 256, 62);
    ctx.fillStyle = '#bbf7d0';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('WINDMILL EXPRESSWAY', 256, 98);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildJungleSignTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#4a2e16';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#d9a441';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('EMERALD SAFARI', 256, 62);
    ctx.fillStyle = '#86efac';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('WILDLIFE HIGHWAY', 256, 98);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildDesertSignTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 512, 128);
    grad.addColorStop(0, '#78350f');
    grad.addColorStop(1, '#b45309');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = '#fef3c7';
    ctx.font = 'bold 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SUNBURST DUNES', 256, 62);
    ctx.fillStyle = '#fdba74';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('DESERT HIGHWAY', 256, 98);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildDesertSandTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#dfba7c';
    ctx.fillRect(0, 0, 256, 256);
    // Soft wind-blown sand ripples
    for (let y = 0; y < 256; y += 8) {
      const alpha = 0.08 + Math.sin(y * 0.25) * 0.04;
      ctx.fillStyle = y % 16 === 0 ? `rgba(255, 244, 214, ${alpha.toFixed(3)})` : `rgba(161, 108, 48, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 256; x += 32) {
        ctx.lineTo(x, y + Math.sin((x / 256) * Math.PI * 2 + y * 0.1) * 3);
      }
      ctx.lineTo(256, y + 5);
      ctx.lineTo(0, y + 5);
      ctx.closePath();
      ctx.fill();
    }
    // Fine grain speckles
    for (let i = 0; i < 650; i++) {
      const sx = Math.random() * 256;
      const sy = Math.random() * 256;
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,250,235,0.22)' : 'rgba(130,85,35,0.2)';
      ctx.fillRect(sx, sy, 2, 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 4);
    return tex;
  }

  private normalizeEnvProp(source: THREE.Object3D, targetHeight: number): THREE.Group {
    const clone = source.clone(true);
    clone.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = false;
      obj.receiveShadow = false;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const next = mats.map((m) => {
        if (m instanceof THREE.MeshPhysicalMaterial) {
          return new THREE.MeshStandardMaterial({
            name: m.name,
            color: m.color.clone(),
            map: m.map ?? null,
            normalMap: m.normalMap ?? null,
            roughnessMap: m.roughnessMap ?? null,
            metalnessMap: m.metalnessMap ?? null,
            roughness: Math.max(0.55, m.roughness),
            metalness: Math.min(0.25, m.metalness),
            alphaTest: m.alphaTest,
            transparent: m.transparent,
            opacity: m.opacity,
            side: m.side,
          });
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? next : next[0];
    });
    const wrap = new THREE.Group();
    wrap.add(clone);
    wrap.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(wrap);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const scale = targetHeight / Math.max(0.001, size.y);
    clone.scale.setScalar(scale);
    clone.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    return wrap;
  }

  private loadEnvironmentGlbs(): void {
    const scatter = (
      url: string,
      biome: WorldBiome,
      targetHeight: [number, number],
      perSide: number,
      distRange: [number, number],
      segStep = 1,
      segOffset = 0,
      rotOffsetY = 0
    ) => {
      loadGlbCached(url)
        .then((gltf) => {
          const proto = gltf.scene;
          this.segments.forEach((seg, idx) => {
            if ((idx + segOffset) % segStep !== 0) return;
            const targetGroup =
              biome === 'valley' ? seg.valleyGroup : biome === 'jungle' ? seg.jungleGroup : seg.desertGroup;
            for (const side of [-1, 1]) {
              for (let i = 0; i < perSide; i++) {
                const h = targetHeight[0] + Math.random() * (targetHeight[1] - targetHeight[0]);
                const prop = this.normalizeEnvProp(proto, h);
                const xOff = distRange[0] + Math.random() * (distRange[1] - distRange[0]);
                const zOff = (Math.random() - 0.5) * (SEGMENT_LENGTH - 12);
                prop.position.set(side * (ROAD_WIDTH * 0.5 + xOff), -0.02, zOff);
                prop.rotation.y = rotOffsetY + Math.random() * Math.PI * 2;
                targetGroup.add(prop);
              }
            }
          });
        })
        .catch(() => {
          // Non-fatal: procedural props keep highway rich if an asset fails to load
        });
    };

    // Valley biome: majestic realistic old trees
    scatter('/environment/old_tree.glb', 'valley', [8.5, 11.5], 1, [14, 34], 2, 0);

    // Jungle biome: mossy elder trees & wooden stilt houses
    scatter('/environment/mossbound_tree.glb', 'jungle', [8.0, 11.0], 1, [13, 30], 2, 0);
    scatter('/environment/stilt_house.glb', 'jungle', [5.6, 7.2], 1, [18, 32], 3, 1);

    // Desert biome: saguaro cacti, barbary figs, tree skeletons, adobe mud houses & wooden wagons
    scatter('/environment/saguaro_cactus.glb', 'desert', [4.5, 6.8], 2, [5.5, 22], 1, 0);
    scatter('/environment/barbary_fig.glb', 'desert', [1.5, 2.5], 2, [4.5, 15], 1, 0);
    scatter('/environment/desert_tree_skeleton.glb', 'desert', [4.8, 7.4], 1, [11, 28], 2, 1);
    scatter('/environment/mud_house.glb', 'desert', [4.2, 5.8], 1, [17, 32], 2, 0);
    scatter('/environment/desert_wagon.glb', 'desert', [2.5, 3.2], 1, [10, 20], 3, 2);
  }

  public getBiomeAtDistance(distanceM: number): WorldBiome {
    const d = ((distanceM % BIOME_CYCLE_M) + BIOME_CYCLE_M) % BIOME_CYCLE_M;
    if (d >= DESERT_START_M && d < DESERT_END_M) return 'desert';
    if (d >= JUNGLE_START_M && d < JUNGLE_END_M) return 'jungle';
    return 'valley';
  }

  private getBiomeBlendAtDistance(distanceM: number, startM: number, endM: number): number {
    const d = ((distanceM % BIOME_CYCLE_M) + BIOME_CYCLE_M) % BIOME_CYCLE_M;
    const ramp = 500;
    const distFromStart = ((d - startM + BIOME_CYCLE_M) % BIOME_CYCLE_M);
    const span = endM - startM;
    if (distFromStart < span) {
      if (distFromStart < ramp) return THREE.MathUtils.clamp((distFromStart + ramp) / (ramp * 2), 0, 1);
      if (distFromStart > span - ramp) return THREE.MathUtils.clamp((span - distFromStart + ramp) / (ramp * 2), 0, 1);
      return 1;
    }
    const distToStart = ((startM - d + BIOME_CYCLE_M) % BIOME_CYCLE_M);
    if (distToStart < ramp) return THREE.MathUtils.clamp((ramp - distToStart) / (ramp * 2), 0, 1);
    const distPastEnd = ((d - endM + BIOME_CYCLE_M) % BIOME_CYCLE_M);
    if (distPastEnd < ramp) return THREE.MathUtils.clamp((ramp - distPastEnd) / (ramp * 2), 0, 1);
    return 0;
  }

  private applySegmentBiome(seg: WorldSegment, biome: WorldBiome): void {
    if (seg.biome === biome) return;
    seg.biome = biome;
    const isValley = biome === 'valley';
    const isJungle = biome === 'jungle';
    const isDesert = biome === 'desert';
    seg.valleyGroup.visible = isValley;
    seg.jungleGroup.visible = isJungle;
    seg.desertGroup.visible = isDesert;
    if (seg.valleySign) seg.valleySign.visible = isValley;
    if (seg.jungleSign) seg.jungleSign.visible = isJungle;
    if (seg.desertSign) seg.desertSign.visible = isDesert;
    const targetMap = isDesert ? this.sandTex : this.grassTextures[this.currentTheme];
    for (const gm of seg.grassMats) {
      if (gm.map !== targetMap) {
        gm.map = targetMap;
        gm.needsUpdate = true;
      }
    }
  }

  public resetBiome(): void {
    this.currentBiome = 'valley';
    for (const seg of this.segments) {
      this.applySegmentBiome(seg, 'valley');
    }
    this.applyTheme(this.currentTheme, this.currentTrafficMode);
  }

  private createAcaciaTree(scale: number): THREE.Group {
    const g = new THREE.Group();
    const barkMat = this.acaciaBarkMat;
    const leafDark = this.acaciaLeafMats[0];
    const leafMid = this.acaciaLeafMats[1];
    const leafLight = this.acaciaLeafMats[2];

    // Root-flared tapered organic trunk (pure swept curve math)
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(0.28 * scale, 1.8 * scale, 0.1 * scale),
      new THREE.Vector3(0.45 * scale, 3.8 * scale, 0.18 * scale),
      new THREE.Vector3(0.18 * scale, 5.2 * scale, 0),
    ]);
    g.add(new THREE.Mesh(
      this.createTaperedTubeGeometry(trunkCurve, 14, 9, (t) => scale * (0.58 * Math.pow(1 - t, 1.6) + 0.24)),
      barkMat
    ));

    // Forking curved limbs + organic vertex-modulated layered cloud canopies
    const limbs: [THREE.Vector3, THREE.Vector3, THREE.Vector3, number, number][] = [
      [new THREE.Vector3(0.22, 4.1, 0.1), new THREE.Vector3(-0.9, 5.1, 0.4), new THREE.Vector3(-1.95, 5.75, 0.72), 2.7, 0],
      [new THREE.Vector3(0.28, 4.3, 0.1), new THREE.Vector3(1.25, 5.2, -0.35), new THREE.Vector3(2.25, 5.65, -0.65), 2.6, 1],
      [new THREE.Vector3(0.2, 4.8, 0.05), new THREE.Vector3(0.1, 5.7, -0.25), new THREE.Vector3(0.15, 6.25, -0.15), 3.45, 2],
      [new THREE.Vector3(0.25, 4.4, 0.12), new THREE.Vector3(-0.2, 5.3, -1.2), new THREE.Vector3(-0.45, 5.7, -1.9), 2.35, 0],
    ];
    limbs.forEach(([p0, p1, p2, r, matIdx], idx) => {
      const bc = new THREE.QuadraticBezierCurve3(
        p0.clone().multiplyScalar(scale),
        p1.clone().multiplyScalar(scale),
        p2.clone().multiplyScalar(scale)
      );
      g.add(new THREE.Mesh(
        this.createTaperedTubeGeometry(bc, 8, 7, (t) => scale * (0.20 * (1 - t) + 0.08)),
        barkMat
      ));
      const puffGeo = this.displaceOrganicGeometry(
        new THREE.IcosahedronGeometry(r * scale, 2),
        0.18,
        1.1,
        idx * 2.17 + 0.4
      );
      const puff = new THREE.Mesh(puffGeo, matIdx === 0 ? leafDark : matIdx === 1 ? leafMid : leafLight);
      puff.scale.set(1.22, 0.34, 1.08);
      puff.position.copy(p2).multiplyScalar(scale).add(new THREE.Vector3(0, 0.25 * scale, 0));
      g.add(puff);
    });
    return g;
  }

  private createPalmTree(scale: number): THREE.Group {
    const g = new THREE.Group();
    const trunkMat = this.palmTrunkMat;
    const frondMat = this.palmFrondMat;
    const coconutMat = this.palmCoconutMat;

    // Natural graceful leaning catenary palm trunk with subtle bark rings via radius modulation
    const lean = (Math.random() > 0.5 ? 1 : -1) * (1.2 + Math.random() * 0.9) * scale;
    const curve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(lean * 0.22, 3.0 * scale, 0.1 * scale),
      new THREE.Vector3(lean * 0.68, 6.2 * scale, 0.25 * scale),
      new THREE.Vector3(lean, 8.9 * scale, 0.42 * scale)
    );
    g.add(new THREE.Mesh(
      this.createTaperedTubeGeometry(curve, 18, 9, (t) => {
        const ring = 1 + 0.08 * Math.sin(t * Math.PI * 26);
        return scale * (0.42 * Math.pow(1 - t, 1.1) + 0.16) * ring;
      }),
      trunkMat
    ));

    const crown = new THREE.Group();
    crown.position.set(lean, 8.9 * scale, 0.42 * scale);
    g.add(crown);

    // Cluster of smooth coconuts beneath crown
    for (let c = 0; c < 4; c++) {
      const ang = (c * Math.PI * 2) / 4 + 0.3;
      const nut = new THREE.Mesh(new THREE.SphereGeometry(0.22 * scale, 10, 8), coconutMat);
      nut.position.set(Math.cos(ang) * 0.28 * scale, -0.18 * scale, Math.sin(ang) * 0.28 * scale);
      crown.add(nut);
    }

    // 9 gracefully arching curved parabolic palm fronds
    const frondGeo = this.createArchingPalmFrondGeometry(4.2 * scale, 0.68 * scale, 2.25 * scale);
    for (let i = 0; i < 9; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i * Math.PI * 2) / 9 + (i % 2) * 0.12;
      pivot.rotation.x = i % 3 === 0 ? -0.22 : i % 3 === 1 ? 0.08 : 0.28;
      pivot.add(new THREE.Mesh(frondGeo, frondMat));
      crown.add(pivot);
    }
    return g;
  }

  private createJungleBush(scale: number): THREE.Group {
    const g = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const geo = this.displaceOrganicGeometry(
        new THREE.IcosahedronGeometry((0.88 + (i % 2) * 0.24) * scale, 1),
        0.22,
        1.8,
        i * 1.7 + 0.3
      );
      const puff = new THREE.Mesh(geo, this.bushMats[i % this.bushMats.length]);
      puff.scale.set(1.22, 0.72, 1.12);
      puff.position.set((i - 1.5) * 0.7 * scale, 0.48 * scale, ((i % 2) - 0.5) * 0.55 * scale);
      g.add(puff);
    }
    // Arching fern blades around shrub base
    const fernGeo = this.createArchingPalmFrondGeometry(1.75 * scale, 0.24 * scale, 0.78 * scale);
    const fernMat = this.bushFernMat;
    for (let f = 0; f < 5; f++) {
      const fp = new THREE.Group();
      fp.rotation.y = (f * Math.PI * 2) / 5;
      fp.position.y = 0.22 * scale;
      fp.add(new THREE.Mesh(fernGeo, fernMat));
      g.add(fp);
    }
    return g;
  }

  private createGiraffe(scale = 1): AnimatedAnimal {
    const g = new THREE.Group();
    const coatMat = new THREE.MeshStandardMaterial({ map: this.giraffeCoatTex, roughness: 0.82 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#4a2c16', roughness: 0.9 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: '#efd69d', roughness: 0.86 });

    // Anatomical sculpted torso: sloped shoulders (withers), deep chest, smooth tapered haunches
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.76, 16, 14), coatMat);
    chest.scale.set(0.84, 1.05, 1.18);
    chest.position.set(0, 2.88, 0.56);
    g.add(chest);

    const midBody = new THREE.Mesh(new THREE.SphereGeometry(0.66, 16, 14), coatMat);
    midBody.scale.set(0.88, 0.92, 1.35);
    midBody.position.set(0, 2.66, -0.18);
    g.add(midBody);

    const rump = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 14), coatMat);
    rump.scale.set(0.85, 0.9, 1.05);
    rump.position.set(0, 2.5, -0.88);
    g.add(rump);

    // 4 anatomically curved tapered legs (upper thigh + lower shin + fetlock + dark hoof)
    const legSpecs: [number, number, boolean][] = [
      [-0.36, 0.72, true], [0.36, 0.72, true],
      [-0.36, -0.82, false], [0.36, -0.82, false],
    ];
    for (const [lx, lz, isFront] of legSpecs) {
      const legCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(lx, 0.08, lz),
        new THREE.Vector3(lx, 1.15, lz + (isFront ? 0.04 : -0.14)),
        new THREE.Vector3(lx, 2.55, lz + (isFront ? 0.0 : -0.06)),
      ]);
      g.add(new THREE.Mesh(
        this.createTaperedTubeGeometry(legCurve, 12, 10, (t) => 0.095 + Math.pow(t, 1.8) * (isFront ? 0.14 : 0.18)),
        coatMat
      ));
      const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.135, 0.16, 10), darkMat);
      hoof.position.set(lx, 0.08, lz);
      g.add(hoof);
    }

    // Swishing slender tail with dark tuft
    const tailCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 2.42, -1.42),
      new THREE.Vector3(0, 1.72, -1.58),
      new THREE.Vector3(0, 1.12, -1.48)
    );
    g.add(new THREE.Mesh(this.createTaperedTubeGeometry(tailCurve, 10, 6, (t) => 0.055 * (1 - t) + 0.02), coatMat));
    const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), darkMat);
    tuft.scale.set(0.75, 1.45, 0.75);
    tuft.position.set(0, 1.05, -1.46);
    g.add(tuft);

    // Animated graceful tapered S-neck + sculpted deer-like head
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 3.05, 0.88);
    g.add(neckPivot);

    const neckCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, 0, -0.05),
      new THREE.Vector3(0, 1.1, 0.18),
      new THREE.Vector3(0, 2.35, 0.55),
      new THREE.Vector3(0, 3.35, 0.82)
    );
    neckPivot.add(new THREE.Mesh(
      this.createTaperedTubeGeometry(neckCurve, 18, 12, (t) => 0.44 * Math.pow(1 - t, 1.15) + 0.18),
      coatMat
    ));

    // Short dark mane crest along back of neck
    const maneCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, 0.25, -0.35),
      new THREE.Vector3(0, 1.25, -0.05),
      new THREE.Vector3(0, 2.4, 0.34),
      new THREE.Vector3(0, 3.25, 0.65)
    );
    neckPivot.add(new THREE.Mesh(this.createTaperedTubeGeometry(maneCurve, 14, 6, () => 0.055), darkMat));

    // Sculpted tapered head using LatheGeometry rotated horizontally
    const headProfile = [
      new THREE.Vector2(0.01, -0.45),
      new THREE.Vector2(0.24, -0.30),
      new THREE.Vector2(0.28, -0.05),
      new THREE.Vector2(0.22, 0.28),
      new THREE.Vector2(0.14, 0.62),
      new THREE.Vector2(0.12, 0.72),
      new THREE.Vector2(0.01, 0.76),
    ];
    const headGeo = new THREE.LatheGeometry(headProfile, 16);
    headGeo.rotateX(Math.PI / 2 + 0.24);
    const head = new THREE.Mesh(headGeo, coatMat);
    head.scale.set(0.88, 0.92, 1.0);
    head.position.set(0, 3.32, 1.02);
    neckPivot.add(head);

    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), bellyMat);
    muzzle.scale.set(0.9, 0.72, 1.1);
    muzzle.position.set(0, 3.16, 1.62);
    neckPivot.add(muzzle);

    for (const side of [-1, 1]) {
      // Rounded ossicones (horns) with dark tufts
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.048, 0.36, 8), coatMat);
      horn.position.set(side * 0.12, 3.66, 0.85);
      horn.rotation.z = side * -0.1;
      neckPivot.add(horn);
      const hornTip = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), darkMat);
      hornTip.position.set(side * 0.14, 3.84, 0.85);
      neckPivot.add(hornTip);

      // Almond ears
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), coatMat);
      ear.scale.set(1.4, 0.42, 0.65);
      ear.position.set(side * 0.31, 3.45, 0.72);
      ear.rotation.z = side * -0.25;
      neckPivot.add(ear);

      // Glossy eyes
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), new THREE.MeshBasicMaterial({ color: '#111827' }));
      eye.position.set(side * 0.21, 3.38, 1.12);
      neckPivot.add(eye);
    }

    g.scale.setScalar(scale);
    return { group: g, kind: 'giraffe', part: neckPivot, phase: Math.random() * Math.PI * 2, baseY: 0 };
  }

  private createHippoPond(scale = 1): AnimatedAnimal {
    const g = new THREE.Group();
    const mudMat = new THREE.MeshStandardMaterial({ color: '#5b4432', roughness: 0.96 });
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#1b869a',
      roughness: 0.14,
      metalness: 0.36,
      transparent: true,
      opacity: 0.88,
    });
    const hippoMat = new THREE.MeshStandardMaterial({ color: '#5d5362', roughness: 0.42, metalness: 0.12 });
    const snoutMat = new THREE.MeshStandardMaterial({ color: '#786673', roughness: 0.46 });
    const reedMat = new THREE.MeshStandardMaterial({ color: '#3f7d2f', roughness: 0.84 });
    const rockMat = new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.9 });

    // Organic kidney/oval pond shoreline using displaced radial geometry
    const bankGeo = this.displaceOrganicGeometry(new THREE.CylinderGeometry(6.8, 7.6, 0.24, 28), 0.08, 0.42, 1.2);
    const bank = new THREE.Mesh(bankGeo, mudMat);
    bank.scale.set(1.22, 1, 0.92);
    bank.position.y = 0.04;
    g.add(bank);

    const waterGeo = this.displaceOrganicGeometry(new THREE.CylinderGeometry(5.6, 5.6, 0.28, 28), 0.06, 0.45, 1.2);
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.scale.set(1.22, 1, 0.9);
    water.position.y = 0.06;
    g.add(water);

    // Smooth river pebbles & reeds around shoreline
    for (let r = 0; r < 6; r++) {
      const ang = (r / 6) * Math.PI * 2 + 0.4;
      const pebGeo = this.displaceOrganicGeometry(new THREE.IcosahedronGeometry(0.5 + (r % 2) * 0.25, 1), 0.18, 2.0, r);
      const peb = new THREE.Mesh(pebGeo, rockMat);
      peb.scale.set(1.3, 0.55, 1.0);
      peb.position.set(Math.cos(ang) * 7.2, 0.22, Math.sin(ang) * 5.2);
      g.add(peb);
    }
    for (let i = 0; i < 8; i++) {
      const ang = i * 0.78;
      const reed = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.6 + (i % 3) * 0.3, 6), reedMat);
      reed.position.set(Math.cos(ang) * 6.4, 0.85, Math.sin(ang) * 4.8);
      reed.rotation.z = (Math.random() - 0.5) * 0.22;
      g.add(reed);
    }

    // Sculpted Organic Submerged Hippo (zero boxes!)
    const buildHippoBody = (s: number): THREE.Group => {
      const h = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.SphereGeometry(1.5, 20, 16), hippoMat);
      torso.scale.set(1.06, 0.72, 1.48);
      torso.position.set(0, 0.34, -0.55);
      h.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.96, 18, 14), hippoMat);
      head.scale.set(1.02, 0.78, 1.12);
      head.position.set(0, 0.58, 1.48);
      h.add(head);

      // Broad bulbous rounded hippo snout (2 blended spheres + lower jaw)
      const snoutMain = new THREE.Mesh(new THREE.SphereGeometry(0.76, 16, 12), snoutMat);
      snoutMain.scale.set(1.12, 0.58, 0.92);
      snoutMain.position.set(0, 0.42, 2.28);
      h.add(snoutMain);

      for (const side of [-1, 1]) {
        const jowl = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), snoutMat);
        jowl.scale.set(0.92, 0.75, 1.05);
        jowl.position.set(side * 0.44, 0.48, 2.55);
        h.add(jowl);

        // Raised eye ridge + glossy eye
        const ridge = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), hippoMat);
        ridge.position.set(side * 0.46, 0.96, 1.56);
        h.add(ridge);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), new THREE.MeshBasicMaterial({ color: '#111827' }));
        eye.position.set(side * 0.49, 0.98, 1.72);
        h.add(eye);

        // Curved teacup ears
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), hippoMat);
        ear.scale.set(0.7, 1.15, 0.48);
        ear.position.set(side * 0.56, 1.18, 1.12);
        ear.rotation.z = side * -0.28;
        h.add(ear);

        // Raised nostrils on snout top
        const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshBasicMaterial({ color: '#27202b' }));
        nostril.scale.set(1.1, 0.65, 1.0);
        nostril.position.set(side * 0.28, 0.78, 2.68);
        h.add(nostril);
      }
      h.scale.setScalar(s);
      return h;
    };

    const hippo = buildHippoBody(1.0);
    hippo.position.set(-0.8, 0.16, 0.3);
    g.add(hippo);

    const calf = buildHippoBody(0.56);
    calf.position.set(2.9, 0.16, -1.2);
    calf.rotation.y = -0.65;
    g.add(calf);

    g.scale.setScalar(scale);
    return { group: g, kind: 'hippo', part: hippo, phase: Math.random() * Math.PI * 2, baseY: 0.16 };
  }

  private createElephant(scale = 1): AnimatedAnimal {
    const g = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.88 });
    const tuskMat = new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.38 });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#374151', roughness: 0.9 });

    // Sculpted domed elephant anatomy (distinct rounded shoulders, arched spine, broad rump)
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(1.55, 20, 16), skinMat);
    shoulders.scale.set(0.95, 1.02, 1.08);
    shoulders.position.set(0, 2.68, 0.72);
    g.add(shoulders);

    const belly = new THREE.Mesh(new THREE.SphereGeometry(1.62, 20, 16), skinMat);
    belly.scale.set(0.98, 0.92, 1.25);
    belly.position.set(0, 2.48, -0.15);
    g.add(belly);

    const rump = new THREE.Mesh(new THREE.SphereGeometry(1.38, 18, 14), skinMat);
    rump.scale.set(0.92, 0.95, 0.98);
    rump.position.set(0, 2.45, -1.15);
    g.add(rump);

    // Tapered columnar elephant legs with rounded padded feet
    for (const [lx, lz] of [[-0.86, 1.08], [0.86, 1.08], [-0.84, -1.15], [0.84, -1.15]]) {
      const legCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(lx, 0.05, lz),
        new THREE.Vector3(lx, 1.15, lz + (lz > 0 ? 0.04 : -0.05)),
        new THREE.Vector3(lx, 2.35, lz),
      ]);
      g.add(new THREE.Mesh(
        this.createTaperedTubeGeometry(legCurve, 10, 12, (t) => 0.44 + t * 0.14 - Math.sin(t * Math.PI) * 0.06),
        skinMat
      ));
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.18, 12), darkMat);
      pad.position.set(lx, 0.09, lz);
      g.add(pad);
    }

    // Domed head
    const head = new THREE.Mesh(new THREE.SphereGeometry(1.14, 20, 16), skinMat);
    head.scale.set(0.96, 1.08, 1.02);
    head.position.set(0, 3.08, 2.02);
    g.add(head);

    // Organic sculpted African elephant ears (curved Shape + ExtrudeGeometry!)
    const earShape = new THREE.Shape();
    earShape.moveTo(0, -0.85);
    earShape.quadraticCurveTo(0.85, -0.72, 1.25, 0.05);
    earShape.quadraticCurveTo(1.38, 0.88, 0.65, 1.08);
    earShape.quadraticCurveTo(0.1, 1.12, -0.1, 0.55);
    earShape.quadraticCurveTo(-0.18, -0.25, 0, -0.85);
    const earGeo = new THREE.ExtrudeGeometry(earShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelSize: 0.04,
      bevelThickness: 0.04,
      bevelSegments: 3,
    });

    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.scale.set(side, 1, 1);
      ear.rotation.y = side * -0.42;
      ear.position.set(side * 0.78, 3.05, 1.88);
      g.add(ear);

      // Gracefully curved tapered ivory tusks
      const tuskCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(side * 0.45, 2.48, 2.75),
        new THREE.Vector3(side * 0.62, 1.98, 3.55),
        new THREE.Vector3(side * 0.56, 2.38, 4.25)
      );
      g.add(new THREE.Mesh(
        this.createTaperedTubeGeometry(tuskCurve, 14, 10, (t) => 0.135 * (1 - t * 0.88)),
        tuskMat
      ));

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), new THREE.MeshBasicMaterial({ color: '#111827' }));
      eye.position.set(side * 0.78, 3.15, 2.68);
      g.add(eye);
    }

    // Smooth curved S-trunk tapering down to curled tip (gently sways!)
    const trunkPivot = new THREE.Group();
    trunkPivot.position.set(0, 2.72, 2.86);
    g.add(trunkPivot);

    const trunkCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.72, 0.58),
      new THREE.Vector3(0, -1.55, 0.18),
      new THREE.Vector3(0, -1.85, 0.68)
    );
    trunkPivot.add(new THREE.Mesh(
      this.createTaperedTubeGeometry(trunkCurve, 18, 12, (t) => 0.36 * Math.pow(1 - t, 0.85) + 0.12),
      skinMat
    ));

    // Slender tail
    const tailCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 2.25, -2.35),
      new THREE.Vector3(0, 1.5, -2.55),
      new THREE.Vector3(0, 0.95, -2.42)
    );
    g.add(new THREE.Mesh(this.createTaperedTubeGeometry(tailCurve, 10, 6, (t) => 0.09 * (1 - t) + 0.03), skinMat));

    g.scale.setScalar(scale);
    return { group: g, kind: 'elephant', part: trunkPivot, phase: Math.random() * Math.PI * 2, baseY: 0 };
  }

  private createPineTree(scale: number): THREE.Group {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(this.pineTrunkGeo, this.pineTrunkMat);
    trunk.position.y = 1.2;
    g.add(trunk);

    for (let tier = 0; tier < 4; tier++) {
      const cone = new THREE.Mesh(this.pineTierGeos[tier], this.pineTierMats[tier]);
      cone.position.y = 2.65 + tier * 1.42;
      g.add(cone);
    }
    g.scale.setScalar(scale);
    return g;
  }

  private createWindTurbine(height: number): { group: THREE.Group; rotor: THREE.Group } {
    const g = new THREE.Group();
    const whiteMat = this.turbineWhiteMat;
    const hubMat = this.turbineHubMat;

    // Tall tapered tower
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.92, height, 10), whiteMat);
    tower.position.y = height * 0.5;
    g.add(tower);

    // Nacelle housing facing highway/camera slightly
    const nacelle = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.35, 3.6), whiteMat);
    nacelle.position.set(0, height + 0.2, 0.4);
    g.add(nacelle);

    const rotor = new THREE.Group();
    rotor.position.set(0, height + 0.2, 2.3);
    g.add(rotor);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.4, 10), hubMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 0.35;
    rotor.add(nose);

    const bladeLen = height * 0.44;
    for (let i = 0; i < 3; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.z = (i * Math.PI * 2) / 3;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.62, bladeLen, 0.16), whiteMat);
      blade.position.y = bladeLen * 0.5 + 0.2;
      pivot.add(blade);
      rotor.add(pivot);
    }

    rotor.rotation.z = Math.random() * Math.PI * 2;
    g.rotation.y = (Math.random() - 0.5) * 0.35;
    return { group: g, rotor };
  }

  private createFarmHouse(isBarn: boolean): THREE.Group {
    const g = new THREE.Group();
    if (isBarn) {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(7.2, 4.2, 9.2),
        new THREE.MeshStandardMaterial({ map: this.textures.woodWall, roughness: 0.9 })
      );
      wall.position.y = 2.1;
      g.add(wall);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(6.8, 3.0, 4),
        new THREE.MeshStandardMaterial({ color: '#4c4641', roughness: 0.92 })
      );
      roof.position.y = 5.4;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.0, 0.85, 1.15);
      g.add(roof);
    } else {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(6.8, 4.0, 7.6),
        new THREE.MeshStandardMaterial({ map: this.textures.plasterWall, roughness: 0.86 })
      );
      wall.position.y = 2.0;
      g.add(wall);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(6.0, 2.8, 4),
        new THREE.MeshStandardMaterial({ map: this.textures.roofTile, roughness: 0.8 })
      );
      roof.position.y = 5.2;
      roof.rotation.y = Math.PI / 4;
      g.add(roof);

      // Cozy window quads
      const winMat = new THREE.MeshStandardMaterial({ color: '#2b3b4e', roughness: 0.25, metalness: 0.45 });
      for (const wx of [-1.8, 1.8]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.25, 0.14), winMat);
        w.position.set(wx, 2.2, 3.82);
        g.add(w);
      }
    }
    return g;
  }

  private addBirdsToTree(
    parentGroup: THREE.Group,
    list: AnimatedTreeBird[],
    treePos: THREE.Vector3,
    kind: 'pine' | 'acacia' | 'palm',
    scale: number
  ): void {
    // Most trees (~78%) get colorful birds, balanced 1-2 per tree for silky 60fps
    if (Math.random() > 0.78) return;

    const birdCount = Math.random() < 0.55 ? 1 : 2;
    for (let i = 0; i < birdCount; i++) {
      const palette = BIRD_PALETTES[Math.floor(Math.random() * BIRD_PALETTES.length)];
      // Maximum birds stay perched on trees (~85%); only a few (~15%) fly/circle around!
      const isCircling = Math.random() < 0.15;
      const bScale = (isCircling ? 0.66 : 0.58) + Math.random() * 0.22;
      const rig = createColorfulBird(bScale, palette, 'tree');

      const ang = Math.random() * Math.PI * 2;
      const radialX = Math.cos(ang);
      const radialZ = Math.sin(ang);

      let baseRadius = 1.2 * scale;
      let topRadius = 0.6 * scale;
      let minY = 4.0 * scale;
      let maxY = 6.0 * scale;
      let peekDepth = 0.75 * scale;

      if (kind === 'pine') {
        baseRadius = (1.85 + Math.random() * 0.25) * scale;
        topRadius = (0.48 + Math.random() * 0.18) * scale;
        minY = (2.55 + Math.random() * 0.45) * scale;
        maxY = (6.35 + Math.random() * 0.55) * scale;
        peekDepth = 0.72 * scale;
      } else if (kind === 'acacia') {
        baseRadius = (2.35 + Math.random() * 0.85) * scale;
        topRadius = (1.35 + Math.random() * 0.6) * scale;
        minY = (5.25 + Math.random() * 0.35) * scale;
        maxY = (6.65 + Math.random() * 0.45) * scale;
        peekDepth = 1.05 * scale;
      } else {
        baseRadius = (1.8 + Math.random() * 0.85) * scale;
        topRadius = (0.85 + Math.random() * 0.4) * scale;
        minY = (7.95 + Math.random() * 0.35) * scale;
        maxY = (9.55 + Math.random() * 0.45) * scale;
        peekDepth = 0.9 * scale;
      }

      const startT = Math.random();
      const startR = THREE.MathUtils.lerp(baseRadius, topRadius, startT);
      const startY = THREE.MathUtils.lerp(minY, maxY, startT) + (isCircling ? 1.1 * scale : 0);
      const basePos = new THREE.Vector3(
        treePos.x + radialX * startR,
        treePos.y + startY,
        treePos.z + radialZ * startR
      );
      const baseYaw = Math.atan2(radialX, radialZ);
      rig.group.position.copy(basePos);
      rig.group.rotation.y = baseYaw;
      parentGroup.add(rig.group);

      list.push({
        rig,
        mode: isCircling ? 'circling' : 'perched',
        phase: Math.random() * Math.PI * 2,
        flapSpeed: 9.5 + Math.random() * 4.5,
        basePos,
        treeCenter: treePos.clone(),
        radialX,
        radialZ,
        baseRadius,
        topRadius,
        minY,
        maxY,
        climbSpeed: 0.22 + Math.random() * 0.16,
        peekSpeed: 0.52 + Math.random() * 0.38,
        peekDepth,
        orbitRadius: (1.9 + Math.random() * 2.0) * scale,
        orbitSpeed: (Math.random() > 0.5 ? 1 : -1) * (0.9 + Math.random() * 0.65),
        orbitHeight: (0.4 + Math.random() * 1.0) * scale,
        hopTimer: 0.6 + Math.random() * 2.6,
        flutterTimer: 0.9 + Math.random() * 2.8,
        baseYaw,
      });
    }
  }

  private createSegment(index: number): WorldSegment {
    const segGroup = new THREE.Group();
    const valleyGroup = new THREE.Group();
    const jungleGroup = new THREE.Group();
    const desertGroup = new THREE.Group();
    const valleyBirdsGroup = new THREE.Group();
    const jungleBirdsGroup = new THREE.Group();
    valleyGroup.add(valleyBirdsGroup);
    jungleGroup.add(jungleBirdsGroup);
    jungleGroup.visible = false;
    desertGroup.visible = false;
    segGroup.add(valleyGroup);
    segGroup.add(jungleGroup);
    segGroup.add(desertGroup);

    const turbineRotors: WorldSegment['turbineRotors'] = [];
    const animals: AnimatedAnimal[] = [];
    const valleyBirds: AnimatedTreeBird[] = [];
    const jungleBirds: AnimatedTreeBird[] = [];
    const lampBulbs: THREE.MeshBasicMaterial[] = [];
    const lampGlows: THREE.Sprite[] = [];
    const grassMats: THREE.MeshStandardMaterial[] = [];
    let valleySign: THREE.Mesh | undefined;
    let jungleSign: THREE.Mesh | undefined;
    let desertSign: THREE.Mesh | undefined;

    // Smooth highway asphalt slab
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, SEGMENT_LENGTH), this.roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.receiveShadow = true;
    segGroup.add(roadMesh);

    const grassMat = new THREE.MeshStandardMaterial({
      map: this.textures.grassDay,
      roughness: 0.94,
      metalness: 0.02,
    });
    grassMats.push(grassMat);

    const railMat = new THREE.MeshStandardMaterial({
      map: this.textures.guardrail,
      roughness: 0.3,
      metalness: 0.72,
    });
    const postMat = new THREE.MeshStandardMaterial({ color: '#525e6c', roughness: 0.5, metalness: 0.65 });
    const rockMat = new THREE.MeshStandardMaterial({ color: '#6b6f75', roughness: 0.95 });

    for (const side of [-1, 1]) {
      // Wide lush meadow / countryside plain
      const plain = new THREE.Mesh(new THREE.PlaneGeometry(180, SEGMENT_LENGTH), grassMat);
      plain.rotation.x = -Math.PI / 2;
      plain.position.set(side * (ROAD_WIDTH * 0.5 + 90), -0.04, 0);
      plain.receiveShadow = true;
      segGroup.add(plain);

      // Gentle rolling green hills strictly OUTSIDE highway corridor (never overlap asphalt!)
      for (let h = 0; h < 2; h++) {
        const hillR = 24 + Math.random() * 14;
        const scaleX = 1.6;
        const halfExtentX = hillR * scaleX;
        const safeEdgeX = ROAD_WIDTH * 0.5 + 14 + h * 34; // min 21.4m from center
        const hill = new THREE.Mesh(new THREE.SphereGeometry(hillR, 16, 12), grassMat);
        hill.scale.set(scaleX, 0.22 + Math.random() * 0.14, 1.4);
        hill.position.set(side * (safeEdgeX + halfExtentX), -hillR * 0.15, (h - 0.5) * 32);
        segGroup.add(hill);
      }

      // Shiny metallic double-beam W-beam steel guardrail
      const railBeam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.44, SEGMENT_LENGTH), railMat);
      railBeam.position.set(side * (ROAD_WIDTH * 0.5 + 0.52), 0.72, 0);
      segGroup.add(railBeam);

      for (let z = -SEGMENT_LENGTH / 2 + 4; z < SEGMENT_LENGTH / 2; z += 7.5) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 0.22), postMat);
        post.position.set(side * (ROAD_WIDTH * 0.5 + 0.62), 0.45, z);
        segGroup.add(post);
      }

      // Subtle sleek highway lamp posts (lit only at Sunset/Night!)
      for (const lz of [-18, 18]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 7.6, 8), postMat);
        pole.position.set(side * (ROAD_WIDTH * 0.5 + 1.4), 3.8, lz);
        segGroup.add(pole);

        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.1), postMat);
        arm.position.set(side * (ROAD_WIDTH * 0.5 + 0.5), 7.55, lz);
        segGroup.add(arm);

        const bulbMat = new THREE.MeshBasicMaterial({ color: '#e2e8f0' });
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.22), bulbMat);
        bulb.position.set(side * (ROAD_WIDTH * 0.5 - 0.3), 7.46, lz);
        segGroup.add(bulb);
        lampBulbs.push(bulbMat);

        const glow = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.textures.glowSprite,
            color: '#38bdf8',
            transparent: true,
            opacity: 0.72,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        glow.scale.set(5.4, 5.4, 1);
        glow.position.set(side * (ROAD_WIDTH * 0.5 - 0.3), 7.3, lz);
        segGroup.add(glow);
        lampGlows.push(glow);
      }

      // Lush multi-tier Pine Trees scattered naturally (Valley biome)
      const treeCount = 3 + Math.floor(Math.random() * 3);
      for (let t = 0; t < treeCount; t++) {
        const pScale = 0.95 + Math.random() * 0.75;
        const pine = this.createPineTree(pScale);
        pine.position.set(
          side * (ROAD_WIDTH * 0.5 + 6.5 + Math.random() * 24),
          0,
          (Math.random() - 0.5) * (SEGMENT_LENGTH - 8)
        );
        valleyGroup.add(pine);
        this.addBirdsToTree(valleyBirdsGroup, valleyBirds, pine.position, 'pine', pScale);
      }

      // Occasional boulders near verge (Valley)
      if (Math.random() > 0.35) {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + Math.random() * 1.1, 0), rockMat);
        rock.scale.set(1.4, 0.72, 1.1);
        rock.position.set(side * (ROAD_WIDTH * 0.5 + 5 + Math.random() * 10), 0.35, (Math.random() - 0.5) * 44);
        valleyGroup.add(rock);
      }

      // Giant spinning Wind Turbines on the hills (Valley)
      const turbineZ = (index % 2 === 0 ? -16 : 16) + (Math.random() - 0.5) * 14;
      const tHeight = 32 + Math.random() * 12;
      const turbine = this.createWindTurbine(tHeight);
      turbine.group.position.set(side * (24 + Math.random() * 34), 0, turbineZ);
      valleyGroup.add(turbine.group);
      turbineRotors.push({ rotor: turbine.rotor, speed: 0.55 + Math.random() * 0.45 });

      // Cozy countryside houses & wooden barns on alternating segments (Valley)
      if ((index + (side > 0 ? 1 : 0)) % 2 === 0) {
        const house = this.createFarmHouse(Math.random() > 0.48);
        house.position.set(
          side * (ROAD_WIDTH * 0.5 + 12 + Math.random() * 8),
          0,
          (Math.random() - 0.5) * 28
        );
        house.rotation.y = side * -Math.PI * 0.5 + (Math.random() - 0.5) * 0.35;
        valleyGroup.add(house);
      }

      // ==================== JUNGLE / SAFARI BIOME PROPS ====================
      // Wide-canopy Acacia trees + leaning Palm trees
      const acaciaCount = 3 + (index % 2);
      for (let a = 0; a < acaciaCount; a++) {
        const aScale = 0.95 + Math.random() * 0.55;
        const acacia = this.createAcaciaTree(aScale);
        acacia.position.set(
          side * (ROAD_WIDTH * 0.5 + 9 + Math.random() * 26),
          0,
          (Math.random() - 0.5) * (SEGMENT_LENGTH - 10)
        );
        acacia.rotation.y = Math.random() * Math.PI * 2;
        jungleGroup.add(acacia);
        this.addBirdsToTree(jungleBirdsGroup, jungleBirds, acacia.position, 'acacia', aScale);
      }
      for (let p = 0; p < 3; p++) {
        const pmScale = 0.85 + Math.random() * 0.4;
        const palm = this.createPalmTree(pmScale);
        palm.position.set(
          side * (ROAD_WIDTH * 0.5 + 4.8 + Math.random() * 14),
          0,
          (Math.random() - 0.5) * (SEGMENT_LENGTH - 10)
        );
        jungleGroup.add(palm);
        this.addBirdsToTree(jungleBirdsGroup, jungleBirds, palm.position, 'palm', pmScale);
      }
      for (let b = 0; b < 4; b++) {
        const bush = this.createJungleBush(0.85 + Math.random() * 0.6);
        bush.position.set(
          side * (ROAD_WIDTH * 0.5 + 3.2 + Math.random() * 5.5),
          0,
          (b - 1.5) * 16 + (Math.random() - 0.5) * 6
        );
        jungleGroup.add(bush);
      }

      // Wildlife placement: Giraffes, Hippos in water ponds, and Elephants!
      if ((index + (side > 0 ? 1 : 0)) % 2 === 0) {
        const giraffe = this.createGiraffe(1.0 + Math.random() * 0.25);
        giraffe.group.position.set(side * (ROAD_WIDTH * 0.5 + 8.5 + Math.random() * 7), 0, (Math.random() - 0.5) * 24);
        giraffe.group.rotation.y = side > 0 ? -Math.PI * 0.65 : Math.PI * 0.65;
        jungleGroup.add(giraffe.group);
        animals.push(giraffe);
      }
      if ((index + (side > 0 ? 0 : 1)) % 3 === 0) {
        const pond = this.createHippoPond(0.95 + Math.random() * 0.2);
        pond.group.position.set(side * (ROAD_WIDTH * 0.5 + 11.5), 0, (Math.random() - 0.5) * 18);
        pond.group.rotation.y = side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
        jungleGroup.add(pond.group);
        animals.push(pond);
      }
      if (index % 3 === 1 && side === -1) {
        const elephant = this.createElephant(1.05);
        elephant.group.position.set(side * (ROAD_WIDTH * 0.5 + 11), 0, 10);
        elephant.group.rotation.y = Math.PI * 0.42;
        jungleGroup.add(elephant.group);
        animals.push(elephant);
      } else if (index % 4 === 2 && side === 1) {
        const elephant = this.createElephant(0.92);
        elephant.group.position.set(side * (ROAD_WIDTH * 0.5 + 13), 0, -12);
        elephant.group.rotation.y = -Math.PI * 0.45;
        jungleGroup.add(elephant.group);
        animals.push(elephant);
      }
      // ==================== DESERT BIOME PROCEDURAL DUNES & ROCKS ====================
      // Low golden dunes & terracotta boulders appear instantly while desert GLB props load
      for (let dn = 0; dn < 2; dn++) {
        const dune = new THREE.Mesh(
          new THREE.SphereGeometry(11 + Math.random() * 7, 14, 10),
          this.desertDuneMat
        );
        dune.scale.set(1.85, 0.24 + Math.random() * 0.14, 1.35);
        dune.position.set(
          side * (ROAD_WIDTH * 0.5 + 19 + dn * 22 + Math.random() * 8),
          -1.6,
          (dn - 0.5) * 32 + (Math.random() - 0.5) * 10
        );
        desertGroup.add(dune);
      }
      for (let dr = 0; dr < 3; dr++) {
        const rSize = 0.85 + Math.random() * 1.35;
        const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(rSize, 0), this.desertRockMat);
        boulder.scale.set(1.3 + Math.random() * 0.4, 0.65 + Math.random() * 0.35, 1.0 + Math.random() * 0.4);
        boulder.position.set(
          side * (ROAD_WIDTH * 0.5 + 4.8 + Math.random() * 18),
          rSize * 0.25,
          (dr - 1) * 20 + (Math.random() - 0.5) * 8
        );
        boulder.rotation.set(Math.random() * 0.5, Math.random() * Math.PI, Math.random() * 0.3);
        desertGroup.add(boulder);
      }
    }

    // Overhead area signboard reduced to 1 per full 560m horizon cycle (cleaner uncluttered view!)
    if (index === 0) {
      const gL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.6, 0.42), postMat);
      gL.position.set(-(ROAD_WIDTH * 0.5 + 1.8), 4.3, 0);
      segGroup.add(gL);

      const gR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.6, 0.42), postMat);
      gR.position.set(ROAD_WIDTH * 0.5 + 1.8, 4.3, 0);
      segGroup.add(gR);

      const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 4.0, 0.45, 0.42), postMat);
      beam.position.set(0, 8.3, 0);
      segGroup.add(beam);

      valleySign = new THREE.Mesh(
        new THREE.BoxGeometry(9.6, 2.35, 0.2),
        new THREE.MeshStandardMaterial({ map: this.valleySignTex, roughness: 0.35 })
      );
      valleySign.position.set(0, 8.3, 0.28);
      segGroup.add(valleySign);

      jungleSign = new THREE.Mesh(
        new THREE.BoxGeometry(9.8, 2.4, 0.2),
        new THREE.MeshStandardMaterial({ map: this.jungleSignTex, roughness: 0.55 })
      );
      jungleSign.position.set(0, 8.3, 0.28);
      jungleSign.visible = false;
      segGroup.add(jungleSign);

      desertSign = new THREE.Mesh(
        new THREE.BoxGeometry(9.8, 2.4, 0.2),
        new THREE.MeshStandardMaterial({ map: this.desertSignTex, roughness: 0.55 })
      );
      desertSign.position.set(0, 8.3, 0.28);
      desertSign.visible = false;
      segGroup.add(desertSign);
    }

    return {
      group: segGroup,
      valleyGroup,
      jungleGroup,
      desertGroup,
      valleyBirdsGroup,
      jungleBirdsGroup,
      valleySign,
      jungleSign,
      desertSign,
      turbineRotors,
      animals,
      valleyBirds,
      jungleBirds,
      lampBulbs,
      lampGlows,
      grassMats,
      biome: 'valley',
      zStart: 0,
    };
  }

  private createCheckpointGate(): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.85 });
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7.2, 0.45), mat);
      pillar.position.set(side * (ROAD_WIDTH * 0.5 + 0.15), 3.6, 0);
      g.add(pillar);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 0.6, 0.65, 0.45), mat);
    bar.position.set(0, 7.1, 0);
    g.add(bar);
    const curtain = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_WIDTH, 7),
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    curtain.position.set(0, 3.5, 0);
    g.add(curtain);
    return g;
  }

  public applyTheme(theme: EnvironmentTheme, trafficMode: TrafficMode): void {
    this.currentTheme = theme;
    this.currentTrafficMode = trafficMode;
    this.roadMat.map = this.roadTextures[theme][trafficMode];
    this.roadMat.roughness = theme === 'night' ? 0.24 : theme === 'sunset' ? 0.62 : 0.72;
    this.roadMat.metalness = theme === 'night' ? 0.45 : 0.08;
    this.roadMat.needsUpdate = true;

    const skyMat = this.skyMesh.material as THREE.MeshBasicMaterial;
    const flareMat = this.sunFlareSprite.material as THREE.SpriteMaterial;

    if (theme === 'day') {
      skyMat.map = this.textures.skyDay;
      this.baseFogColor.set('#c8e4fa');
      this.jungleFogColor.set('#b8dfc0');
      this.desertFogColor.set('#edd2a4');
      this.jungleGrassTint.set('#c4e8a4');
      this.desertSandTint.set('#f6ddb0');
      this.scene.background = new THREE.Color('#c8e4fa');
      this.scene.fog = new THREE.Fog('#c8e4fa', 105, 360);
      this.hemiLight.color.set('#e0f2fe');
      this.hemiLight.groundColor.set('#558732');
      this.hemiLight.intensity = 1.25;
      this.ambientLight.intensity = 0.46;
      this.dirLight.color.set('#fffbe8');
      this.dirLight.intensity = 2.05;
      this.dirLight.position.set(-40, 68, -45);
      this.sunFlareSprite.position.set(-54, 78, -260);
      this.sunFlareSprite.scale.set(96, 96, 1);
      flareMat.color.set('#ffffff');
      flareMat.opacity = 0.94;
      this.rainSystem.visible = false;
    } else if (theme === 'sunset') {
      skyMat.map = this.textures.skySunset;
      this.baseFogColor.set('#d9785f');
      this.jungleFogColor.set('#c58754');
      this.desertFogColor.set('#d98752');
      this.jungleGrassTint.set('#d8c892');
      this.desertSandTint.set('#e5b07c');
      this.scene.background = new THREE.Color('#d9785f');
      this.scene.fog = new THREE.Fog('#d9785f', 82, 310);
      this.hemiLight.color.set('#fde68a');
      this.hemiLight.groundColor.set('#3b3a2e');
      this.hemiLight.intensity = 0.98;
      this.ambientLight.intensity = 0.34;
      this.dirLight.color.set('#fb923c');
      this.dirLight.intensity = 1.9;
      this.dirLight.position.set(-28, 32, -85);
      this.sunFlareSprite.position.set(-24, 34, -260);
      this.sunFlareSprite.scale.set(112, 112, 1);
      flareMat.color.set('#fde68a');
      flareMat.opacity = 0.92;
      this.rainSystem.visible = false;
    } else {
      skyMat.map = this.textures.skyNight;
      this.baseFogColor.set('#081124');
      this.jungleFogColor.set('#071d18');
      this.desertFogColor.set('#1a141f');
      this.jungleGrassTint.set('#8dc8a0');
      this.desertSandTint.set('#8b7862');
      this.scene.background = new THREE.Color('#081124');
      this.scene.fog = new THREE.Fog('#081124', 58, 250);
      this.hemiLight.color.set('#38bdf8');
      this.hemiLight.groundColor.set('#0f172a');
      this.hemiLight.intensity = 0.52;
      this.ambientLight.intensity = 0.18;
      this.dirLight.color.set('#93c5fd');
      this.dirLight.intensity = 0.65;
      this.dirLight.position.set(-28, 56, -40);
      this.sunFlareSprite.position.set(-58, 84, -260);
      this.sunFlareSprite.scale.set(52, 52, 1);
      flareMat.color.set('#dbeafe');
      flareMat.opacity = 0.65;
      this.rainSystem.visible = true;
    }
    skyMat.needsUpdate = true;

    const isNight = theme === 'night';
    for (const seg of this.segments) {
      const targetMap = seg.biome === 'desert' ? this.sandTex : this.grassTextures[theme];
      for (const gm of seg.grassMats) {
        gm.map = targetMap;
        gm.needsUpdate = true;
      }
      for (const bulb of seg.lampBulbs) {
        bulb.color.set(isNight ? '#38bdf8' : theme === 'sunset' ? '#fef08a' : '#cbd5e1');
      }
      for (const glow of seg.lampGlows) {
        glow.visible = theme !== 'day';
        (glow.material as THREE.SpriteMaterial).color.set(isNight ? '#38bdf8' : '#fde68a');
        (glow.material as THREE.SpriteMaterial).opacity = isNight ? 0.72 : 0.36;
      }
    }
  }

  public setBirdsVisible(visible: boolean): void {
    if (this.birdsVisibleInMirror === visible) return;
    this.birdsVisibleInMirror = visible;
    for (const seg of this.segments) {
      seg.valleyBirdsGroup.visible = visible;
      seg.jungleBirdsGroup.visible = visible;
    }
  }

  public setTrafficMode(mode: TrafficMode): void {
    if (mode !== this.currentTrafficMode) {
      this.applyTheme(this.currentTheme, mode);
    }
  }

  private updateBirds(birds: AnimatedTreeBird[], dt: number): void {
    const t = this.animTime;
    for (const b of birds) {
      if (b.mode === 'circling') {
        const ang = t * b.orbitSpeed + b.phase;
        const x = b.basePos.x + Math.cos(ang) * b.orbitRadius;
        const z = b.basePos.z + Math.sin(ang) * b.orbitRadius;
        const y = b.basePos.y + Math.sin(ang * 2.1 + b.phase) * b.orbitHeight;
        b.rig.group.position.set(x, y, z);

        // Face direction of orbital travel (tangent vector) and bank slightly into turn
        const dir = b.orbitSpeed >= 0 ? 1 : -1;
        const tx = -Math.sin(ang) * dir;
        const tz = Math.cos(ang) * dir;
        b.rig.group.rotation.y = Math.atan2(tx, tz);
        b.rig.group.rotation.z = -dir * 0.24;

        b.rig.setWingState('flying', t * b.flapSpeed + b.phase, 0.85);
        b.rig.headPivot.rotation.set(0, Math.sin(t * 2.5 + b.phase) * 0.14, 0);
        b.rig.tailPivot.rotation.x = 0.08 + Math.sin(t * 5 + b.phase) * 0.08;
      } else {
        // 1. Climb steadily from bottom of tree to top (and back down) along canopy slope
        const rawClimb = (Math.sin(t * b.climbSpeed + b.phase) * 0.5 + 0.5);
        const climbVel = Math.cos(t * b.climbSpeed + b.phase);
        const climbY = THREE.MathUtils.lerp(b.minY, b.maxY, rawClimb);
        const outerR = THREE.MathUtils.lerp(b.baseRadius, b.topRadius, rawClimb);

        // 2. Slip smoothly inside the tree foliage and peek back out onto the branch edge
        const peekWave = Math.sin(t * b.peekSpeed + b.phase * 1.37);
        const peekVel = Math.cos(t * b.peekSpeed + b.phase * 1.37);
        // Smooth clamp: positive stays visible on outer rim, negative tucks gently inside leaves!
        const inOutOffset = peekWave > 0 ? peekWave * 0.16 * b.peekDepth : peekWave * b.peekDepth;
        const currentR = Math.max(0.18, outerR + inOutOffset);

        // Slight lateral hop around branch edge while climbing up/down
        const swayAng = Math.sin(t * 0.35 + b.phase) * 0.22;
        const cosS = Math.cos(swayAng);
        const sinS = Math.sin(swayAng);
        const dirX = b.radialX * cosS - b.radialZ * sinS;
        const dirZ = b.radialX * sinS + b.radialZ * cosS;

        // Occasional cute mini hop
        b.hopTimer -= dt;
        let hopY = 0;
        let isHopping = false;
        if (b.hopTimer < 0) {
          if (b.hopTimer > -0.24) {
            const p = -b.hopTimer / 0.24;
            hopY = Math.sin(p * Math.PI) * 0.18;
            isHopping = true;
          } else {
            b.hopTimer = 1.6 + Math.random() * 3.0;
          }
        }

        // 3. Gentle small wing-flapping ("dana jhaptabe olpo") — soft bursts, never wild continuous flapping!
        b.flutterTimer -= dt;
        let wingMode: 'flying' | 'perched' = 'perched';
        let wingAmp = 0.28;
        if (b.flutterTimer < 0) {
          if (b.flutterTimer > -0.45) {
            wingMode = 'flying';
            wingAmp = 0.34; // gentle subtle wing flap while perched
          } else {
            b.flutterTimer = 1.4 + Math.random() * 3.2;
          }
        } else if (isHopping || Math.abs(climbVel) > 0.86) {
          // Tiny quick wing balance twitch when hopping up a branch
          wingMode = 'flying';
          wingAmp = 0.26;
        }
        b.rig.setWingState(wingMode, t * 16 + b.phase, wingAmp);
        // Keep legs grounded naturally on branches even during gentle wing-flaps
        b.rig.legsGroup.rotation.x = 0;
        b.rig.legsGroup.position.set(0, 0, 0);
        b.rig.bodyGroup.rotation.x = climbVel > 0.25 ? -0.1 : climbVel < -0.25 ? 0.12 : 0;

        b.rig.group.position.set(
          b.treeCenter.x + dirX * currentR,
          b.treeCenter.y + climbY + hopY,
          b.treeCenter.z + dirZ * currentR
        );

        // Turn naturally inward when going into foliage, outward when peeking back out!
        const faceYaw = Math.atan2(dirX, dirZ) + (peekVel < -0.25 ? Math.PI * 0.65 : Math.sin(t * 0.7 + b.phase) * 0.32);
        b.rig.group.rotation.y = faceYaw;
        b.rig.group.rotation.z = 0;

        // 4. Expressive curious head-bobbing & looking around ("matha narabe")
        b.rig.headPivot.rotation.set(
          Math.sin(t * 2.35 + b.phase) * 0.22,
          Math.sin(t * 1.45 + b.phase * 1.7) * 0.56,
          Math.cos(t * 1.7 + b.phase) * 0.22
        );
        b.rig.tailPivot.rotation.x = 0.24 + Math.sin(t * 3.8 + b.phase) * 0.13;
      }
    }
  }

  public update(dt: number, speedMps: number, checkpointActive: boolean, checkpointZ: number, distanceM = 0): WorldBiome {
    this.animTime += dt;
    const moveZ = speedMps * dt;
    const totalLen = SEGMENT_LENGTH * SEGMENT_COUNT;

    // Smooth atmospheric fog & ground tint transition across Valley -> Jungle -> Desert
    const jungleBlend = this.getBiomeBlendAtDistance(distanceM, JUNGLE_START_M, JUNGLE_END_M);
    const desertBlend = this.getBiomeBlendAtDistance(distanceM, DESERT_START_M, DESERT_END_M);
    this._tmpFogColor.copy(this.baseFogColor);
    if (jungleBlend > 0) this._tmpFogColor.lerp(this.jungleFogColor, jungleBlend);
    if (desertBlend > 0) this._tmpFogColor.lerp(this.desertFogColor, desertBlend);
    this._tmpGroundTint.copy(this.baseGrassTint);
    if (jungleBlend > 0) this._tmpGroundTint.lerp(this.jungleGrassTint, jungleBlend);
    if (desertBlend > 0) this._tmpGroundTint.lerp(this.desertSandTint, desertBlend);

    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this._tmpFogColor);
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.copy(this.scene.fog.color);
      }
    }

    for (const seg of this.segments) {
      seg.zStart += moveZ;
      if (seg.zStart > SEGMENT_LENGTH + 45) {
        seg.zStart -= totalLen;
        // Dynamically switch biome right on the far horizon for a seamless valley <-> jungle <-> desert transition!
        const horizonDistM = distanceM + Math.max(0, -seg.zStart);
        this.applySegmentBiome(seg, this.getBiomeAtDistance(horizonDistM));
      }
      seg.group.position.z = seg.zStart;

      // Smoothly tint segment ground (desert segments use dedicated sand dune texture!)
      for (const gm of seg.grassMats) {
        if (seg.biome === 'desert') {
          gm.color.copy(this.desertSandTint);
        } else {
          gm.color.copy(this._tmpGroundTint);
        }
      }

      // Smoothly spin valley wind turbines & animate visible nearby valley tree birds
      const nearCamera = seg.zStart > -230 && seg.zStart < 28;
      if (seg.valleyGroup.visible) {
        for (const t of seg.turbineRotors) {
          t.rotor.rotation.z -= t.speed * dt;
        }
        if (nearCamera) {
          this.updateBirds(seg.valleyBirds, dt);
        }
      }

      // Animate jungle wildlife & visible nearby colorful jungle tree birds
      if (seg.jungleGroup.visible) {
        for (const a of seg.animals) {
          const w = this.animTime * (a.kind === 'hippo' ? 1.5 : 1.15) + a.phase;
          if (a.kind === 'giraffe') {
            a.part.rotation.x = Math.sin(w) * 0.14;
          } else if (a.kind === 'hippo') {
            a.part.position.y = a.baseY + Math.sin(w) * 0.12;
            a.part.rotation.x = Math.cos(w * 0.8) * 0.05;
          } else {
            a.part.rotation.x = Math.sin(w * 1.2) * 0.22;
          }
        }
        if (nearCamera) {
          this.updateBirds(seg.jungleBirds, dt);
        }
      }
    }

    if (this.rainSystem.visible) {
      const arr = this.rainPositions;
      const count = arr.length / 3;
      const fallZ = Math.max(18, speedMps * 1.1) * dt;
      const fallY = 24 * dt;
      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        arr[idx + 1] -= fallY;
        arr[idx + 2] += fallZ;
        if (arr[idx + 1] < 0 || arr[idx + 2] > 10) {
          arr[idx] = (Math.random() - 0.5) * 44;
          arr[idx + 1] = 14 + Math.random() * 8;
          arr[idx + 2] = -Math.random() * 68;
        }
      }
      this.rainSystem.geometry.attributes.position.needsUpdate = true;
    }

    this.checkpointGate.visible = checkpointActive;
    if (checkpointActive) {
      this.checkpointGate.position.z = checkpointZ;
    }

    this.currentBiome = this.getBiomeAtDistance(distanceM);
    return this.currentBiome;
  }
}
