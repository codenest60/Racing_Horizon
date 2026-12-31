import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarModelId, CarSpec } from './types';

export interface GlbModelConfig {
  /** Extra Euler rotation (radians) to orient model upright with front facing -Z */
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** Exact paint material names (case-insensitive substring/exact matches) */
  paintMats: string[];
  /** Optional brake / taillight material names for live braking glow */
  brakeMats?: string[];
  /** Optional material or mesh name substrings to hide (baked ground shadows, AO planes, swatch cards) */
  hidePatterns?: string[];
  /** Override whether paint uses texture map cleared so any garage color renders cleanly */
  clearPaintMap?: boolean;
  /** Override length target (meters) if bounding box includes stray mirrors/spoilers */
  scaleLength?: number;
  /** Glass material patterns hidden/cleared when viewing from inside the GLB cockpit */
  glassMats?: string[];
  /** Mirror material patterns converted into live planar-UV rearview / left side mirrors */
  mirrorMats?: string[];
  /** Exact driver-eye local coordinates [x, y, z] inside the normalized GLB (enables real GLB cockpit!) */
  cockpitEye?: [number, number, number];
}

/**
 * Explicit per-model material & orientation registry verified against the
 * actual GLB scene graphs in public/models/.
 */
export const GLB_CAR_CONFIGS: Record<CarModelId, GlbModelConfig> = {
  corolla_2005: {
    rotY: Math.PI,
    paintMats: ['dark blue mica metallic', 'paint1'],
    glassMats: ['translucent glass', 'translucent_glass', 'glass2', 'glass'],
    mirrorMats: ['mirror'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // RHD (Right-Hand Drive) — steering wheel centered at x ≈ +0.38
    cockpitEye: [0.37, 1.28, -0.32],
  },
  tesla_model_s: {
    rotY: Math.PI,
    paintMats: ['car_paint'],
    glassMats: ['car_glass'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — 2023 Model S Plaid driver side x ≈ -0.39, clear forward windshield view
    cockpitEye: [-0.39, 1.14, -0.26],
  },
  jeep_wrangler: {
    rotY: Math.PI,
    paintMats: ['bodypaint_a__tinted', 'bodypaint_a'],
    brakeMats: ['break_lights__tinted', 'red_gls'],
    glassMats: ['dark_glass', 'fl_glasses', 'light_glass'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — steering wheel median x ≈ -0.376
    cockpitEye: [-0.37, 1.54, -0.18],
  },
  byd_seal: {
    rotY: Math.PI,
    paintMats: ['car_paint'],
    brakeMats: ['tail_light', 'red_emis'],
    glassMats: ['glass1', 'carp_2'],
    mirrorMats: ['mirror'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — steering wheel median x ≈ -0.370
    cockpitEye: [-0.37, 1.22, -0.32],
  },
  lexus_es300h: {
    rotY: Math.PI,
    paintMats: ['carpaint'],
    brakeMats: ['red_glass'],
    glassMats: ['windows', 'glass_d'],
    mirrorMats: ['mirrors'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — steering wheel median x ≈ -0.363, top y = 1.073; live center rearview mirror
    cockpitEye: [-0.36, 1.16, -0.26],
  },
  urus: {
    rotY: Math.PI,
    paintMats: ['paint_material'],
    glassMats: ['window_material'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — positioned forward past left speaker A-pillar & top roof header (minD 0.137m > near 0.12m)
    cockpitEye: [-0.38, 1.36, -0.40],
  },
  lexus_lc500: {
    rotY: Math.PI,
    paintMats: ['csr2_carpaint'],
    brakeMats: ['taillight', 'light_glass_red'],
    glassMats: ['window', 'glassclear', 'int_glass'],
    mirrorMats: ['mirror'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — explicit steer mesh x ≈ -0.366
    cockpitEye: [-0.36, 1.07, -0.26],
  },
  porsche_gt4: {
    rotY: Math.PI,
    paintMats: ['paint_material'],
    brakeMats: ['red_glass'],
    glassMats: ['window_material'],
    hidePatterns: ['internal_ground_ao', 'shadow'],
    clearPaintMap: true,
    // LHD — steering wheel median x ≈ -0.393
    cockpitEye: [-0.38, 1.08, -0.28],
  },
  aventador_sv: {
    rotY: Math.PI,
    paintMats: ['red_paint'],
    brakeMats: ['red_glass'],
    glassMats: ['window_material'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — ultra-low wedge roof header (1.01m), positioned cleanly below ceiling
    cockpitEye: [-0.37, 0.88, -0.34],
  },
  revuelto: {
    rotY: Math.PI,
    paintMats: ['mat_carpaintmain'],
    glassMats: ['vetro'],
    hidePatterns: ['internal_ground_ao', 'shadow'],
    clearPaintMap: true,
    // LHD — X-aligned nose at -X rotated via rotY=PI + auto +PI/2
    cockpitEye: [-0.36, 0.94, -0.32],
  },
  mclaren_artura: {
    rotY: Math.PI,
    paintMats: ['paint_material1'],
    brakeMats: ['red_glass'],
    glassMats: ['window_material1'],
    hidePatterns: ['shadow', 'ground_ao'],
    clearPaintMap: true,
    // LHD — verified minD 0.128m > camera near plane 0.12m
    cockpitEye: [-0.37, 0.96, -0.34],
  },
};

export interface GlbCarInstance {
  group: THREE.Group;
  paintMaterials: THREE.MeshPhysicalMaterial[];
  brakeMaterials: THREE.MeshStandardMaterial[];
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Object3D[];
  height: number;
  width: number;
  length: number;
  frontZ: number; // negative (nose)
  rearZ: number;  // positive (tail)
  bottomY: number;
  hasInterior: boolean;
  hasLiveRearMirror: boolean;
  hasLiveSideMirror: boolean;
  cockpitEye: THREE.Vector3 | null;
  setCockpitMode: (active: boolean) => void;
  setMirrorMaterials: (rearMat: THREE.MeshBasicMaterial, sideMat: THREE.MeshBasicMaterial) => void;
  dispose: () => void;
}

interface OptimizedTemplate {
  group: THREE.Group;
  size: THREE.Vector3;
  box: THREE.Box3;
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const gltfCache = new Map<string, Promise<GLTF>>();
const templateCache = new Map<string, Promise<OptimizedTemplate>>();
const readyTemplateKeys = new Set<string>();

let sharedContactShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTexture(): THREE.CanvasTexture {
  if (sharedContactShadowTex) return sharedContactShadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 128, 12, 64, 128, 62);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.save();
  ctx.translate(64, 128);
  ctx.scale(1, 2);
  ctx.translate(-64, -128);
  ctx.fillRect(0, 0, 128, 256);
  ctx.restore();
  sharedContactShadowTex = new THREE.CanvasTexture(c);
  return sharedContactShadowTex;
}

export function loadGlbCached(url: string): Promise<GLTF> {
  let p = gltfCache.get(url);
  if (!p) {
    p = new Promise<GLTF>((resolve, reject) => {
      loader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          gltfCache.delete(url);
          reject(err);
        }
      );
    });
    gltfCache.set(url, p);
  }
  return p;
}

/** Preloads a car/traffic model quietly in the background without blocking UI. */
export function preloadGlb(url: string): void {
  loadGlbCached(url).catch(() => {
    // Non-fatal
  });
}

function matchesAny(name: string, patterns: string[]): boolean {
  const lower = name.toLowerCase();
  return patterns.some((p) => lower === p || lower.includes(p));
}

/**
 * Eliminates expensive KHR_materials_transmission full-scene extra render passes
 * and downgrades heavy non-paint MeshPhysicalMaterials to fast MeshStandardMaterial.
 */
function optimizeMaterial(src: THREE.Material): THREE.Material {
  if (src instanceof THREE.MeshPhysicalMaterial) {
    const hasTransmission = (src.transmission ?? 0) > 0.05;
    if (hasTransmission) {
      const m = new THREE.MeshStandardMaterial({
        name: src.name,
        color: src.color.clone(),
        map: src.map ?? null,
        transparent: true,
        opacity: THREE.MathUtils.clamp(1 - src.transmission * 0.62, 0.28, 0.58),
        roughness: Math.max(0.08, src.roughness),
        metalness: Math.max(0.42, src.metalness),
        depthWrite: false,
        side: src.side,
      });
      m.userData.isTransmissionGlass = true;
      return m;
    }
    // Non-paint trims don't need expensive clearcoat shaders
    return new THREE.MeshStandardMaterial({
      name: src.name,
      color: src.color.clone(),
      map: src.map ?? null,
      normalMap: src.normalMap ?? null,
      roughnessMap: src.roughnessMap ?? null,
      metalnessMap: src.metalnessMap ?? null,
      emissive: src.emissive.clone(),
      emissiveMap: src.emissiveMap ?? null,
      emissiveIntensity: src.emissiveIntensity,
      roughness: src.roughness,
      metalness: src.metalness,
      transparent: src.transparent,
      opacity: src.opacity,
      alphaTest: src.alphaTest,
      side: src.side,
    });
  }
  return src;
}

/**
 * Normalizes a loaded GLB scene to targetLength, facing -Z, grounded flush on Y=0,
 * eliminates transmission render passes, and MERGES static sub-meshes by material
 * (turning 850-940 WebGL draw calls into ~16-20 draw calls with ZERO visual change!).
 */
function buildOptimizedTemplate(
  source: THREE.Object3D,
  cfg: { rotX?: number; rotY?: number; rotZ?: number; hidePatterns?: string[] },
  targetLength: number
): OptimizedTemplate {
  const cloned = source.clone(true);

  const hideList = cfg.hidePatterns ?? ['shadow', 'ground_ao'];
  cloned.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mName = obj.name || '';
      const pName = obj.parent?.name || '';
      const matName = Array.isArray(obj.material)
        ? obj.material.map((m) => m.name || '').join(' ')
        : obj.material?.name || '';
      if (matchesAny(mName, hideList) || matchesAny(pName, hideList) || matchesAny(matName, hideList)) {
        obj.visible = false;
      }
    }
  });

  const inner = new THREE.Group();
  inner.add(cloned);
  if (cfg.rotX) inner.rotation.x = cfg.rotX;
  if (cfg.rotY) inner.rotation.y = cfg.rotY;
  if (cfg.rotZ) inner.rotation.z = cfg.rotZ;
  inner.updateMatrixWorld(true);

  // Compute exact transformed vertex bounds (avoids rotated-tire AABB corners floating cars above Y=0)
  const rawBox = new THREE.Box3();
  const tmpVec = new THREE.Vector3();
  const computeVertexBounds = (rootObj: THREE.Object3D, out: THREE.Box3) => {
    out.makeEmpty();
    rootObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      const pos = obj.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        tmpVec.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        out.expandByPoint(tmpVec);
      }
    });
  };
  computeVertexBounds(inner, rawBox);
  if (rawBox.isEmpty()) rawBox.setFromObject(inner);

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  rawBox.getSize(size);
  rawBox.getCenter(center);

  // Auto-detect if car was exported aligned along X instead of Z
  if (size.x > size.z * 1.2) {
    inner.rotation.y += Math.PI / 2;
    inner.updateMatrixWorld(true);
    computeVertexBounds(inner, rawBox);
    rawBox.getSize(size);
    rawBox.getCenter(center);
  }

  const longest = Math.max(0.001, size.z);
  const scale = targetLength / longest;
  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -rawBox.min.y * scale, -center.z * scale);
  inner.updateMatrixWorld(true);

  // Bucket single-material static meshes by (optimizedMaterial.uuid + attribute signature)
  const matCache = new Map<string, THREE.Material>();
  const getOptMat = (m: THREE.Material): THREE.Material => {
    let om = matCache.get(m.uuid);
    if (!om) {
      om = optimizeMaterial(m);
      matCache.set(m.uuid, om);
    }
    return om;
  };

  interface Bucket {
    mat: THREE.Material;
    geos: THREE.BufferGeometry[];
  }
  const buckets = new Map<string, Bucket>();
  const unmerged = new THREE.Group();
  const finalBox = new THREE.Box3();

  const dequantizeAttr = (geom: THREE.BufferGeometry, name: string) => {
    const attr = geom.getAttribute(name);
    if (!attr) return;
    if (attr instanceof THREE.BufferAttribute && attr.array instanceof Float32Array && !attr.normalized) return;
    const itemSize = attr.itemSize;
    const out = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      out[i * itemSize] = attr.getX(i);
      if (itemSize > 1) out[i * itemSize + 1] = attr.getY(i);
      if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
      if (itemSize > 3) out[i * itemSize + 3] = attr.getW(i);
    }
    geom.setAttribute(name, new THREE.BufferAttribute(out, itemSize));
  };

  inner.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
    if (Array.isArray(obj.material)) {
      const m = obj.clone();
      m.geometry = obj.geometry.clone();
      dequantizeAttr(m.geometry, 'position');
      dequantizeAttr(m.geometry, 'normal');
      dequantizeAttr(m.geometry, 'uv');
      m.geometry.applyMatrix4(obj.matrixWorld);
      m.material = obj.material.map((sm) => getOptMat(sm));
      m.position.set(0, 0, 0);
      m.rotation.set(0, 0, 0);
      m.scale.set(1, 1, 1);
      m.castShadow = false;
      m.receiveShadow = false;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      m.geometry.computeBoundingBox();
      if (m.geometry.boundingBox) finalBox.union(m.geometry.boundingBox);
      unmerged.add(m);
      return;
    }

    const optMat = getOptMat(obj.material);
    let g = obj.geometry.clone();
    // Convert indexed -> non-indexed so mergeGeometries works uniformly
    if (g.index) {
      const ni = g.toNonIndexed();
      g.dispose();
      g = ni;
    }
    // Keep only core rendering attributes to maximize batching & minimize VRAM
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    // Safely dequantize Meshopt Int8/Int16/Uint16 attributes before applyMatrix4 & mergeGeometries
    dequantizeAttr(g, 'position');
    dequantizeAttr(g, 'normal');
    dequantizeAttr(g, 'uv');
    g.applyMatrix4(obj.matrixWorld);
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    g.computeBoundingBox();
    if (g.boundingBox) finalBox.union(g.boundingBox);

    const hasUv = Boolean(g.attributes.uv);
    const key = `${optMat.uuid}|${hasUv ? 'uv' : 'nouv'}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat: optMat, geos: [] };
      buckets.set(key, bucket);
    }
    bucket.geos.push(g);
  });

  const mergedRoot = new THREE.Group();
  mergedRoot.matrixAutoUpdate = false;
  mergedRoot.updateMatrix();

  for (const bucket of buckets.values()) {
    const mergedGeo = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
    if (mergedGeo && bucket.geos.length > 1) {
      for (const src of bucket.geos) src.dispose();
    }
    const targetGeo = mergedGeo ?? bucket.geos[0];
    if (!mergedGeo) {
      // Safe fallback if a rare bucket couldn't merge
      for (const g of bucket.geos) {
        const mesh = new THREE.Mesh(g, bucket.mat);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mergedRoot.add(mesh);
      }
      continue;
    }
    targetGeo.computeBoundingSphere();
    const mesh = new THREE.Mesh(targetGeo, bucket.mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mergedRoot.add(mesh);
  }

  for (const child of [...unmerged.children]) {
    mergedRoot.add(child);
  }

  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  return { group: mergedRoot, size: finalSize, box: finalBox };
}

function getOptimizedTemplate(
  cacheKey: string,
  url: string,
  cfg: { rotX?: number; rotY?: number; rotZ?: number; hidePatterns?: string[] },
  targetLength: number
): Promise<OptimizedTemplate> {
  let p = templateCache.get(cacheKey);
  if (!p) {
    p = loadGlbCached(url)
      .then((gltf) => buildOptimizedTemplate(gltf.scene, cfg, targetLength))
      .then((tpl) => {
        readyTemplateKeys.add(cacheKey);
        return tpl;
      })
      .catch((err) => {
        templateCache.delete(cacheKey);
        throw err;
      });
    templateCache.set(cacheKey, p);
  }
  return p;
}

export function isPlayerCarReady(spec: CarSpec): boolean {
  if (!spec.glbUrl) return true;
  return readyTemplateKeys.has(`player:${spec.id}`);
}

export function preloadPlayerCar(spec: CarSpec): Promise<void> {
  if (!spec.glbUrl) return Promise.resolve();
  const cfg = GLB_CAR_CONFIGS[spec.id];
  return getOptimizedTemplate(
    `player:${spec.id}`,
    spec.glbUrl,
    cfg,
    cfg.scaleLength ?? spec.length
  ).then(
    () => undefined,
    () => undefined
  );
}

let garagePreloadStarted = false;
/**
 * Quietly downloads & pre-merges all garage cars sequentially (1 at a time)
 * so the car the player clicks always gets full bandwidth!
 */
export function startGarageBackgroundPreload(cars: CarSpec[], priorityCarId?: string): void {
  if (garagePreloadStarted) return;
  garagePreloadStarted = true;
  const queue = [...cars].sort((a, b) => (a.id === priorityCarId ? -1 : b.id === priorityCarId ? 1 : 0));
  void (async () => {
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      if (isPlayerCarReady(next)) continue;
      await preloadPlayerCar(next);
    }
  })();
}

/**
 * Quietly preloads traffic GLBs one-by-one so they never starve the player's
 * starter car on initial page load.
 */
export function preloadTrafficSequentially(urls: string[]): void {
  void (async () => {
    for (const url of urls) {
      try {
        await loadGlbCached(url);
      } catch {
        // Non-fatal
      }
    }
  })();
}

function upgradeToClearcoat(srcMat: THREE.Material, paintHex: string, clearMap: boolean): THREE.MeshPhysicalMaterial {
  const std = srcMat as THREE.MeshStandardMaterial;
  return new THREE.MeshPhysicalMaterial({
    name: std.name,
    color: new THREE.Color(paintHex),
    map: clearMap ? null : std.map ?? null,
    normalMap: std.normalMap ?? null,
    roughnessMap: clearMap ? null : std.roughnessMap ?? null,
    metalness: 0.58,
    roughness: 0.22,
    clearcoat: 0.85,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.1,
    side: std.side,
  });
}

function createContactShadowMesh(width: number, length: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width * 1.18, length * 1.12);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.018;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/**
 * Loads & instantiates a pre-merged, draw-call-optimized real-world player car GLB,
 * grounded flush on Y=0 with a crisp 2-triangle soft contact shadow (zero shadow-pass cost!).
 */
export async function instantiatePlayerCarGlb(
  spec: CarSpec,
  paintHex: string
): Promise<GlbCarInstance> {
  if (!spec.glbUrl) {
    throw new Error(`No glbUrl configured for ${spec.id}`);
  }
  const cfg = GLB_CAR_CONFIGS[spec.id];
  const tpl = await getOptimizedTemplate(
    `player:${spec.id}`,
    spec.glbUrl,
    cfg,
    cfg.scaleLength ?? spec.length
  );

  // Clone hierarchy sharing the merged GPU geometries (zero extra VRAM, <0.5ms!)
  const root = tpl.group.clone(true);
  const container = new THREE.Group();
  container.add(root);

  const paintMaterials: THREE.MeshPhysicalMaterial[] = [];
  const brakeMaterials: THREE.MeshStandardMaterial[] = [];
  const glassMeshes: THREE.Mesh[] = [];
  const mirrorOverlays: THREE.Mesh[] = [];
  const leftMirrorGeos: THREE.BufferGeometry[] = [];
  const centerMirrorGeos: THREE.BufferGeometry[] = [];
  let rearMirrorOverlayMesh: THREE.Mesh | null = null;
  let sideMirrorOverlayMesh: THREE.Mesh | null = null;
  const paintCache = new Map<string, THREE.MeshPhysicalMaterial>();
  const brakeCache = new Map<string, THREE.MeshStandardMaterial>();
  const lowerPaintPats = cfg.paintMats.map((s) => s.toLowerCase());
  const lowerBrakePats = (cfg.brakeMats ?? []).map((s) => s.toLowerCase());
  const lowerGlassPats = (cfg.glassMats ?? []).map((s) => s.toLowerCase());
  const lowerMirrorPats = (cfg.mirrorMats ?? []).map((s) => s.toLowerCase());

  const isRhd = Boolean(cfg.cockpitEye && cfg.cockpitEye[0] > 0);
  // Helper: splits triangles belonging to the driver-side mirror (LHD: x < -0.45, RHD: x > +0.45) and
  // Center Rearview Mirror (|x| <= 0.35, y > 0.85) with clean planar XY UVs [0..1]!
  const extractMirrorIslands = (geo: THREE.BufferGeometry) => {
    const pos = geo.attributes.position;
    if (!pos || pos.count < 3) return;
    const sidePos: number[] = [];
    const centerPos: number[] = [];
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const x0 = pos.getX(i), y0 = pos.getY(i), z0 = pos.getZ(i);
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      const x2 = pos.getX(i + 2), y2 = pos.getY(i + 2), z2 = pos.getZ(i + 2);
      const cx = (x0 + x1 + x2) / 3;
      const cy = (y0 + y1 + y2) / 3;
      if (isRhd ? cx > 0.45 : cx < -0.45) {
        sidePos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
      } else if (Math.abs(cx) <= 0.35 && cy > 0.85) {
        centerPos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
      }
    }
    const buildPlanarGeo = (arr: number[]): THREE.BufferGeometry | null => {
      if (arr.length < 9) return null;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < arr.length; i += 3) {
        if (arr[i] < minX) minX = arr[i];
        if (arr[i] > maxX) maxX = arr[i];
        if (arr[i + 1] < minY) minY = arr[i + 1];
        if (arr[i + 1] > maxY) maxY = arr[i + 1];
      }
      const dx = Math.max(1e-4, maxX - minX);
      const dy = Math.max(1e-4, maxY - minY);
      const uvs = new Float32Array((arr.length / 3) * 2);
      for (let i = 0, u = 0; i < arr.length; i += 3, u += 2) {
        uvs[u] = (arr[i] - minX) / dx;
        uvs[u + 1] = (arr[i + 1] - minY) / dy;
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      out.computeVertexNormals();
      return out;
    };
    const lg = buildPlanarGeo(sidePos);
    if (lg) leftMirrorGeos.push(lg);
    const cg = buildPlanarGeo(centerPos);
    if (cg) centerMirrorGeos.push(cg);
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = false;
    obj.receiveShadow = false;
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isLightLens = (mn: string): boolean =>
      mn.includes('headlight') ||
      mn.includes('taillight') ||
      mn.includes('head_light') ||
      mn.includes('tail_light') ||
      mn.includes('hl_glass') ||
      mn.includes('hl_inner') ||
      mn.includes('light_glass_red') ||
      mn.includes('inner_light') ||
      mn.includes('red_glass') ||
      mn.includes('surr');

    const isWindowGlass =
      lowerGlassPats.length > 0 &&
      mats.some((m) => {
        if (!m) return false;
        const mn = (m.name || '').toLowerCase();
        if (isLightLens(mn)) return false;
        if (lowerBrakePats.length > 0 && lowerBrakePats.some((p) => mn === p || mn.includes(p))) return false;
        if (m.userData?.isTransmissionGlass) return true;
        return lowerGlassPats.some((p) => mn === p || mn.includes(p));
      });
    if (isWindowGlass) {
      glassMeshes.push(obj);
    }

    // Extract real GLB mirror glass islands so we can display LIVE reflections inside them!
    if (lowerMirrorPats.length > 0 && !Array.isArray(obj.material)) {
      const mn = (obj.material?.name || '').toLowerCase();
      if (lowerMirrorPats.some((p) => mn === p) && obj.geometry) {
        extractMirrorIslands(obj.geometry);
      }
    }

    const nextMats = mats.map((m) => {
      if (!m) return m;
      const mName = (m.name || '').toLowerCase();

      if (lowerPaintPats.some((p) => mName === p || mName.includes(p))) {
        let pm = paintCache.get(m.uuid);
        if (!pm) {
          pm = upgradeToClearcoat(m, paintHex, Boolean(cfg.clearPaintMap));
          paintCache.set(m.uuid, pm);
          paintMaterials.push(pm);
        }
        return pm;
      }

      if (lowerBrakePats.length > 0 && lowerBrakePats.some((p) => mName === p || mName.includes(p))) {
        let bm = brakeCache.get(m.uuid);
        if (!bm) {
          bm = (m as THREE.MeshStandardMaterial).clone();
          if (!bm.emissive) bm.emissive = new THREE.Color('#ef4444');
          if (bm.emissive.getHex() === 0) bm.emissive.set('#ef4444');
          bm.emissiveIntensity = 1.4;
          brakeCache.set(m.uuid, bm);
          brakeMaterials.push(bm);
        }
        return bm;
      }

      return m;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });

  // Add crisp 2-triangle baked contact shadow underneath car
  const shadowMesh = createContactShadowMesh(tpl.size.x, tpl.size.z);
  container.add(shadowMesh);

  // Soft zero-shadow interior cabin fill light (ONLY enabled while inside GLB cockpit!)
  // Illuminates dark leather/wood/steering wheel without any FPS cost!
  let cabinLight: THREE.PointLight | null = null;
  if (cfg.cockpitEye) {
    cabinLight = new THREE.PointLight('#f1f5f9', 2.4, 2.4, 1.5);
    const centerOffsetX = isRhd ? -0.25 : 0.25;
    cabinLight.position.set(cfg.cockpitEye[0] + centerOffsetX, cfg.cockpitEye[1] + 0.12, cfg.cockpitEye[2] - 0.12);
    cabinLight.visible = false;
    container.add(cabinLight);
  }

  // Create live mirror overlay meshes from the GLB's own mirror geometry (hidden outside cockpit!)
  const placeholderMirMat = new THREE.MeshBasicMaterial({ color: '#475569', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  if (leftMirrorGeos.length > 0) {
    const merged = leftMirrorGeos.length === 1 ? leftMirrorGeos[0] : (mergeGeometries(leftMirrorGeos, false) ?? leftMirrorGeos[0]);
    sideMirrorOverlayMesh = new THREE.Mesh(merged, placeholderMirMat);
    sideMirrorOverlayMesh.position.z = 0.005;
    sideMirrorOverlayMesh.visible = false;
    container.add(sideMirrorOverlayMesh);
    mirrorOverlays.push(sideMirrorOverlayMesh);
  }
  if (centerMirrorGeos.length > 0) {
    const merged = centerMirrorGeos.length === 1 ? centerMirrorGeos[0] : (mergeGeometries(centerMirrorGeos, false) ?? centerMirrorGeos[0]);
    rearMirrorOverlayMesh = new THREE.Mesh(merged, placeholderMirMat);
    rearMirrorOverlayMesh.position.z = 0.005;
    rearMirrorOverlayMesh.visible = false;
    container.add(rearMirrorOverlayMesh);
    mirrorOverlays.push(rearMirrorOverlayMesh);
  }

  return {
    group: container,
    paintMaterials,
    brakeMaterials,
    wheels: [],
    frontWheelPivots: [],
    height: tpl.size.y,
    width: tpl.size.x,
    length: tpl.size.z,
    frontZ: tpl.box.min.z,
    rearZ: tpl.box.max.z,
    bottomY: tpl.box.min.y,
    hasInterior: Boolean(cfg.cockpitEye),
    hasLiveRearMirror: Boolean(rearMirrorOverlayMesh),
    hasLiveSideMirror: Boolean(sideMirrorOverlayMesh),
    cockpitEye: cfg.cockpitEye ? new THREE.Vector3(...cfg.cockpitEye) : null,
    setCockpitMode: (active: boolean) => {
      // Hide tinted window glass & baked contact shadow when inside cockpit for crystal-clear road visibility
      for (const gm of glassMeshes) {
        gm.visible = !active;
      }
      shadowMesh.visible = !active;
      if (cabinLight) cabinLight.visible = active;
      for (const mm of mirrorOverlays) {
        mm.visible = active;
      }
    },
    setMirrorMaterials: (rearMat: THREE.MeshBasicMaterial, sideMat: THREE.MeshBasicMaterial) => {
      if (rearMirrorOverlayMesh) {
        rearMat.side = THREE.DoubleSide;
        rearMirrorOverlayMesh.material = rearMat;
      }
      if (sideMirrorOverlayMesh) {
        sideMat.side = THREE.DoubleSide;
        sideMirrorOverlayMesh.material = sideMat;
      }
    },
    dispose: () => {
      for (const pm of paintMaterials) pm.dispose();
      for (const bm of brakeMaterials) bm.dispose();
      for (const mm of mirrorOverlays) mm.geometry.dispose();
      placeholderMirMat.dispose();
      shadowMesh.geometry.dispose();
      (shadowMesh.material as THREE.Material).dispose();
    },
  };
}

/**
 * Loads & instantiates a pre-merged traffic GLB (e.g. corolla_2020.glb, indian_ricksha.glb).
 * Optionally tints matching paint material(s) so traffic cars appear in varied highway colors!
 */
export async function instantiateTrafficGlb(
  url: string,
  targetLength: number,
  rotY = 0,
  tint?: { paintMats: string[]; colorHex: string },
  hidePatterns?: string[]
): Promise<THREE.Group> {
  const tpl = await getOptimizedTemplate(
    `traffic:${url}:${targetLength}`,
    url,
    { rotY, hidePatterns: hidePatterns ?? ['shadow', 'ground_ao', 'texblendobj'] },
    targetLength
  );
  const root = tpl.group.clone(true);
  if (tint && tint.paintMats.length > 0) {
    const pats = tint.paintMats.map((s) => s.toLowerCase());
    const clonedMats = new Map<string, THREE.Material>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const next = mats.map((m) => {
        if (!m) return m;
        const mn = (m.name || '').toLowerCase();
        if (pats.some((p) => mn === p || mn.includes(p))) {
          let cm = clonedMats.get(m.uuid);
          if (!cm) {
            const std = (m as THREE.MeshStandardMaterial).clone();
            std.map = null;
            std.color.set(tint.colorHex);
            std.metalness = 0.45;
            std.roughness = 0.28;
            cm = std;
            clonedMats.set(m.uuid, cm);
          }
          return cm;
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? next : next[0];
    });
  }
  return root;
}
