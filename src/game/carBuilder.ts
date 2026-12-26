import * as THREE from 'three';
import { BIRD_PALETTES, createColorfulBird, type BirdRig } from './birdBuilder';
import {
  buildClusterVisorGeometry,
  buildLoftedCarGeometry,
  gaussian,
  sampleBodyAttachment,
} from './carMath';
import type { CarModelId, CarSpec } from './types';

export interface PlayerCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  cockpitGroup: THREE.Group;
  steeringWheel: THREE.Group;
  hoodBird: BirdRig;
  rearMirrorMat: THREE.MeshBasicMaterial;
  sideMirrorMat: THREE.MeshBasicMaterial;
  wipers: THREE.Group[];
  wheels: THREE.Group[];
  frontWheelPivots: THREE.Group[];
  brakeLights: THREE.MeshStandardMaterial[];
  headlightSpots: THREE.SpotLight[];
  headlightCones: THREE.Mesh[];
  nitroFlames: THREE.Mesh[];
  paintMaterials: THREE.MeshPhysicalMaterial[];
  cockpitCameraLocal: THREE.Vector3;
  hoodCameraLocal: THREE.Vector3;
  updateGauges: (params: {
    speedKmh: number;
    rpmRatio: number;
    gear: number;
    nitro: number;
    focus: number;
    highBeam: boolean;
    isWrongWay: boolean;
    combo: number;
    accent: string;
    night: boolean;
  }) => void;
  setPaint: (hex: string) => void;
  setRearMirrorTexture: (tex: THREE.Texture) => void;
  setSideMirrorTexture: (tex: THREE.Texture) => void;
}

// Helper: connects two exact 3D points with a clean oriented structural bar (zero rotation guesswork!)
function createBarBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  width: number,
  depth: number,
  material: THREE.Material
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.BoxGeometry(width, len, depth);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

// Helper: creates a subtly domed painted hood panel visible from the cockpit view
function buildCockpitHoodMesh(width: number, length: number, domeHeight: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, length, 24, 14);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const xn = x / (width * 0.5);
    const zn = (z + length * 0.5) / length; // 0 = front tip, 1 = cowl
    // Taper nose width smoothly & sculpt Gaussian power dome + gentle slope
    const taper = 0.84 + 0.16 * Math.sin(Math.min(1, zn) * Math.PI * 0.5);
    pos.setX(i, x * taper);
    const dome = domeHeight * gaussian(zn, 0.48, 0.32) * Math.max(0, 1 - xn * xn * 2.1);
    const slope = (zn - 0.5) * 0.085;
    const crown = 0.028 * (1 - xn * xn);
    pos.setY(i, slope + crown + dome);
  }
  geo.computeVertexNormals();
  return geo;
}

// Procedural diamond / honeycomb mesh texture for realistic intakes & grilles
function buildMeshGrilleTexture(style: 'diamond' | 'slats' | 'honeycomb'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, 256, 128);

  if (style === 'slats') {
    ctx.fillStyle = '#d1d5db';
    for (let y = 16; y < 120; y += 20) {
      ctx.fillRect(0, y, 256, 5);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (let x = 24; x < 256; x += 48) {
      ctx.fillRect(x, 0, 2, 128);
    }
  } else if (style === 'honeycomb') {
    ctx.strokeStyle = '#2c3340';
    ctx.lineWidth = 2.5;
    const r = 10;
    const dx = r * 1.5;
    const dy = r * Math.sqrt(3);
    for (let row = -1; row < 10; row++) {
      for (let col = -1; col < 20; col++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          const px = cx + Math.cos(a) * r;
          const py = cy + Math.sin(a) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  } else {
    ctx.strokeStyle = '#374151';
    ctx.lineWidth = 3;
    for (let i = -128; i < 384; i += 22) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 128, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + 128, 0);
      ctx.lineTo(i, 128);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function buildPlateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 42;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 160, 42);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, 18, 42);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, 157, 39);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('RH • 2026', 88, 22);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createModelWheel(radius: number, width: number, modelId: CarModelId): THREE.Group {
  const g = new THREE.Group();
  const isSuv = modelId === 'rav4' || modelId === 'volvo_xc60';
  const tireMat = new THREE.MeshStandardMaterial({ color: '#111419', roughness: 0.88, metalness: 0.06 });
  const rimBright = new THREE.MeshStandardMaterial({ color: '#e5e9f0', roughness: 0.18, metalness: 0.92 });
  const rimGunmetal = new THREE.MeshStandardMaterial({ color: '#3b4250', roughness: 0.28, metalness: 0.85 });
  const rimBlack = new THREE.MeshStandardMaterial({ color: '#171b24', roughness: 0.35, metalness: 0.72 });

  const caliperColor =
    modelId === 'supra' ? '#dc2626' : modelId === 'bmw_5' ? '#2563eb' : '#475569';
  const caliperMat = new THREE.MeshStandardMaterial({ color: caliperColor, roughness: 0.32, metalness: 0.45 });

  // Outer rubber tire
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 32), tireMat);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  g.add(tire);

  const rimScale = isSuv ? 0.66 : 0.74;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * rimScale, radius * rimScale, width + 0.008, 28), rimBlack);
  barrel.rotation.z = Math.PI / 2;
  g.add(barrel);

  // Outer machined rim lip ring on both faces
  for (const side of [-1, 1]) {
    const lip = new THREE.Mesh(
      new THREE.TorusGeometry(radius * rimScale, 0.012, 8, 28),
      modelId === 'rav4' || modelId === 'supra' ? rimGunmetal : rimBright
    );
    lip.rotation.y = Math.PI / 2;
    lip.position.x = side * (width * 0.5 + 0.006);
    g.add(lip);
  }

  // Model-specific spoke signature!
  const addSpokes = (count: number, offsets: number[], spokeThick: number, mat: THREE.Material) => {
    for (let i = 0; i < count; i++) {
      const baseA = (i * Math.PI * 2) / count;
      for (const off of offsets) {
        const spoke = new THREE.Mesh(
          new THREE.BoxGeometry(width + 0.022, radius * rimScale * 0.92, spokeThick),
          mat
        );
        spoke.rotation.x = baseA + off;
        g.add(spoke);
      }
    }
  };

  if (modelId === 'rav4') {
    addSpokes(5, [-0.18, 0.18], 0.036, rimGunmetal);
  } else if (modelId === 'bmw_7' || modelId === 'volvo_s90') {
    addSpokes(10, [0], 0.016, rimBright);
  } else if (modelId === 'supra') {
    addSpokes(5, [-0.13, 0.13], 0.02, rimGunmetal);
  } else if (modelId === 'volvo_xc60' || modelId === 'camry') {
    addSpokes(5, [-0.16, 0.16], 0.024, rimBright);
  } else if (modelId === 'bmw_5' || modelId === 'audi_a6') {
    addSpokes(5, [-0.11, 0.11], 0.024, rimBright);
  } else {
    // Volvo S60 crisp Y-spoke
    addSpokes(5, [-0.14, 0.14], 0.026, rimBright);
  }

  // Ventilated brake rotor & visible caliper peeking behind spokes!
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.48, radius * 0.48, width * 0.46, 22),
    new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.42, metalness: 0.78 })
  );
  disc.rotation.z = Math.PI / 2;
  g.add(disc);

  const caliper = new THREE.Mesh(new THREE.BoxGeometry(width * 0.62, radius * 0.24, radius * 0.18), caliperMat);
  caliper.position.set(0, radius * 0.2, radius * 0.34);
  g.add(caliper);

  // Center cap badge
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.15, radius * 0.15, width + 0.034, 16), rimBlack);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  const capRing = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.11, radius * 0.11, width + 0.038, 16), rimBright);
  capRing.rotation.z = Math.PI / 2;
  g.add(capRing);

  return g;
}

function createDoorHandle(paintMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.14, 4, 8), paintMat);
  bar.rotation.x = Math.PI / 2;
  g.add(bar);
  return g;
}

function createHexShape(topW: number, botW: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  const ht = topW * 0.5;
  const hb = botW * 0.5;
  const hh = h * 0.5;
  s.moveTo(-ht, hh);
  s.lineTo(ht, hh);
  s.lineTo(Math.max(ht, hb) * 1.05, 0);
  s.lineTo(hb, -hh);
  s.lineTo(-hb, -hh);
  s.lineTo(-Math.max(ht, hb) * 1.05, 0);
  s.closePath();
  return s;
}

function createSculptedHand(side: -1 | 1): THREE.Group {
  const g = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: '#d7a078', roughness: 0.64, metalness: 0.04 });

  // Smooth rounded palm wrapping the leather steering rim (NO sharp box edges!)
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10), skinMat);
  palm.scale.set(0.9, 1.15, 0.78);
  palm.position.set(side * 0.008, 0, 0.008);
  g.add(palm);

  // Curved thumb resting naturally along inner-top rim
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.038, 6, 8), skinMat);
  thumb.position.set(-side * 0.022, 0.026, 0.02);
  thumb.rotation.z = side * 0.85;
  thumb.rotation.x = 0.25;
  g.add(thumb);

  // 4 curled fingers wrapping front edge of rim
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0095, 0.034, 4, 8), skinMat);
    f.position.set(side * 0.01, -0.024 + i * 0.016, -0.024);
    f.rotation.x = 0.25;
    g.add(f);
  }

  // Smooth wrist & forearm angling naturally down toward driver shoulder
  const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.29, 8, 12), skinMat);
  arm.position.set(side * 0.088, -0.115, 0.135);
  arm.rotation.x = 1.04;
  arm.rotation.z = side * 0.44;
  g.add(arm);

  return g;
}

export function buildPlayerCar(spec: CarSpec, initialPaintHex: string, glowSprite: THREE.Texture): PlayerCarRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(initialPaintHex),
    metalness: 0.56,
    roughness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const paintMaterials = [paintMat];

  const trimMat = new THREE.MeshStandardMaterial({ color: '#14171f', roughness: 0.55, metalness: 0.3 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: '#1c222d', roughness: 0.36, metalness: 0.48 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#0b1426',
    roughness: 0.04,
    metalness: 0.42,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.16, metalness: 0.94 });

  const modelId: CarModelId = spec.id;
  const isSuv = spec.bodyStyle === 'suv';
  const w = spec.width;
  const l = spec.length;
  const wheelR = spec.wheelRadius;
  const wheelW = isSuv ? 0.27 : modelId === 'supra' ? 0.28 : 0.25;

  const matteCladMat = new THREE.MeshStandardMaterial({ color: '#181b21', roughness: 0.85, metalness: 0.08 });
  const trimPiano = new THREE.MeshStandardMaterial({ color: '#0f131a', roughness: 0.18, metalness: 0.55 });
  const silverSkidMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.34, metalness: 0.72 });
  const blackMeshMat = new THREE.MeshStandardMaterial({
    map: buildMeshGrilleTexture('diamond'),
    color: '#ffffff',
    roughness: 0.68,
    metalness: 0.25,
  });
  const honeycombMat = new THREE.MeshStandardMaterial({
    map: buildMeshGrilleTexture('honeycomb'),
    color: '#ffffff',
    roughness: 0.72,
    metalness: 0.25,
  });
  const slatsMat = new THREE.MeshStandardMaterial({
    map: buildMeshGrilleTexture('slats'),
    color: '#ffffff',
    roughness: 0.35,
    metalness: 0.75,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    map: buildPlateTexture(),
    roughness: 0.45,
    metalness: 0.1,
  });

  // ========== CALCULUS-SCULPTED MODEL-ACCURATE EXTERIOR ==========
  const { geometry: bodyGeo, profile: bodyProfile } = buildLoftedCarGeometry({
    length: l,
    width: w,
    height: spec.height,
    bodyStyle: spec.bodyStyle,
    modelId,
    uSegments: 68,
    vSegments: 50,
    multiMaterial: true,
    wheelRadius: wheelR,
  });
  const sculptedBody = new THREE.Mesh(bodyGeo, [paintMat, glassMat]);
  sculptedBody.castShadow = true;
  sculptedBody.receiveShadow = true;
  bodyGroup.add(sculptedBody);

  // Sample exact body surface stations for flush attachment of grilles, lights, trim & mirrors
  const frontZ = -l * 0.5 + bodyProfile.wheelZFront * l;
  const rearZ = -l * 0.5 + bodyProfile.wheelZRear * l;
  const noseAtt = sampleBodyAttachment(bodyProfile, -l * 0.492);
  const headAtt = sampleBodyAttachment(bodyProfile, -l * 0.468);
  const mirrorZ = modelId === 'supra' ? -0.18 : -0.58;
  const mirrorAtt = sampleBodyAttachment(bodyProfile, mirrorZ);
  const tailAtt = sampleBodyAttachment(bodyProfile, l * 0.49);
  const sideMidAtt = sampleBodyAttachment(bodyProfile, 0);
  const roofAtt = sampleBodyAttachment(bodyProfile, l * 0.12);

  // Side skirts / SUV matte cladding / chrome strips, wheel arches, mirrors & door handles
  for (const side of [-1, 1]) {
    if (modelId === 'rav4') {
      // Rugged RAV4 black lower door cladding + trapezoidal wheel-arch cladding + roof rails!
      const doorClad = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.17, l * 0.46), matteCladMat);
      doorClad.position.set(side * (sideMidAtt.halfW * 0.98), sideMidAtt.bottomY + 0.085, 0);
      bodyGroup.add(doorClad);

      for (const wz of [frontZ, rearZ]) {
        const archClad = new THREE.Mesh(
          new THREE.TorusGeometry(wheelR + 0.048, 0.046, 8, 18, Math.PI * 1.05),
          matteCladMat
        );
        archClad.rotation.y = Math.PI / 2;
        archClad.rotation.z = -0.025;
        archClad.position.set(side * (w * 0.495), wheelR + 0.02, wz);
        bodyGroup.add(archClad);
      }

      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.055, l * 0.42), matteCladMat);
      rail.position.set(side * (w * 0.34), spec.height + 0.03, l * 0.08);
      bodyGroup.add(rail);
    } else if (modelId === 'volvo_xc60') {
      // XC60 lower dark rocker + crisp chrome door strip + silver roof rails
      const rocker = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.11, l * 0.46), matteCladMat);
      rocker.position.set(side * (sideMidAtt.halfW * 0.975), sideMidAtt.bottomY + 0.055, 0);
      bodyGroup.add(rocker);

      const chromeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.032, l * 0.44), chromeMat);
      chromeStrip.position.set(side * (sideMidAtt.halfW * 1.005), sideMidAtt.bottomY + 0.145, 0);
      bodyGroup.add(chromeStrip);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.048, l * 0.42), silverSkidMat);
      rail.position.set(side * (w * 0.35), spec.height + 0.024, l * 0.07);
      bodyGroup.add(rail);
    } else if (modelId === 'bmw_7') {
      // Signature BMW 7 Series chrome L-shaped "hockey-stick" side trim!
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.028, l * 0.48), chromeMat);
      hBar.position.set(side * (sideMidAtt.halfW * 1.005), sideMidAtt.bottomY + 0.14, l * 0.03);
      bodyGroup.add(hBar);
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.24, 0.032), chromeMat);
      vBar.position.set(side * (sideMidAtt.halfW * 1.005), sideMidAtt.bottomY + 0.25, frontZ + wheelR + 0.18);
      bodyGroup.add(vBar);
    } else if (modelId === 'bmw_5') {
      // M550i side skirt + silver front fender air breather
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.068, l * 0.46), trimMat);
      skirt.position.set(side * (sideMidAtt.halfW * 0.975), sideMidAtt.bottomY + 0.035, 0);
      bodyGroup.add(skirt);

      const breather = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.15, 0.055), silverSkidMat);
      breather.position.set(side * (sideMidAtt.halfW * 1.0), sideMidAtt.bottomY + 0.22, frontZ + wheelR + 0.16);
      breather.rotation.x = 0.28;
      bodyGroup.add(breather);
    } else if (modelId === 'supra') {
      // GR Supra black aero side skirt, deep side door intake scoop & hood fender vent!
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, l * 0.42), carbonMat);
      skirt.position.set(side * (sideMidAtt.halfW * 0.985), sideMidAtt.bottomY + 0.038, 0.08);
      bodyGroup.add(skirt);

      const doorScoop = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.22, 0.26), matteCladMat);
      doorScoop.position.set(side * (sideMidAtt.halfW * 0.96), sideMidAtt.beltY - 0.18, 0.56);
      doorScoop.rotation.y = side * -0.18;
      doorScoop.rotation.z = side * 0.12;
      bodyGroup.add(doorScoop);

      const fenderVent = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.34), matteCladMat);
      fenderVent.position.set(side * (w * 0.37), 0.74, -l * 0.16);
      fenderVent.rotation.y = side * 0.25;
      bodyGroup.add(fenderVent);
    } else {
      // Clean sculpted side skirt (Camry / Volvo S60 / S90 / Audi A6)
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.062, l * 0.46), trimMat);
      skirt.position.set(side * (sideMidAtt.halfW * 0.97), sideMidAtt.bottomY + 0.032, 0);
      bodyGroup.add(skirt);
      if (modelId === 'volvo_s90' || modelId === 'audi_a6') {
        const chromeRocker = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.022, l * 0.44), chromeMat);
        chromeRocker.position.set(side * (sideMidAtt.halfW * 1.0), sideMidAtt.bottomY + 0.095, 0);
        bodyGroup.add(chromeRocker);
      }
    }

    // Flush aerodynamic door mirrors (painted cap; black cap on Supra just like Ref Image 3!)
    const mirrorCapMat = modelId === 'supra' ? carbonMat : paintMat;
    const mArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.042, 0.08), trimMat);
    mArm.position.set(side * (mirrorAtt.halfW * 0.91), mirrorAtt.beltY + 0.04, mirrorZ);
    bodyGroup.add(mArm);

    const mCap = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), mirrorCapMat);
    mCap.scale.set(1.12, 0.56, 0.72);
    mCap.position.set(side * (mirrorAtt.halfW + 0.065), mirrorAtt.beltY + 0.06, mirrorZ + 0.02);
    bodyGroup.add(mCap);

    // Sculpted painted door handles (2 on Supra coupe, 4 on sedans & SUVs)
    const handleStations = modelId === 'supra' ? [0.22] : [-0.22, 0.68];
    for (const hz of handleStations) {
      const hAtt = sampleBodyAttachment(bodyProfile, hz);
      const handle = createDoorHandle(paintMat);
      handle.position.set(side * (hAtt.halfW * 1.008), hAtt.beltY - 0.12, hz);
      bodyGroup.add(handle);
    }

    // Inner dark wheel-arch liners tucked cleanly behind the custom alloy wheels
    for (const wz of [frontZ, rearZ]) {
      const well = new THREE.Mesh(new THREE.CylinderGeometry(wheelR + 0.036, wheelR + 0.036, 0.34, 20), trimMat);
      well.rotation.z = Math.PI / 2;
      well.position.set(side * (w * 0.38), wheelR + 0.02, wz);
      bodyGroup.add(well);
    }
  }

  // Roof shark-fin antenna for realism!
  const sharkFin = new THREE.Mesh(
    new THREE.ConeGeometry(0.045, 0.13, 4),
    modelId === 'supra' ? carbonMat : paintMat
  );
  sharkFin.scale.set(0.55, 1, 1.85);
  sharkFin.position.set(0, roofAtt.roofY + 0.055, l * 0.24);
  sharkFin.rotation.x = -0.35;
  bodyGroup.add(sharkFin);

  // ========== MODEL-SPECIFIC FRONT FASCIA, GRILLES & BADGES ==========
  const frontFaceZ = -l * 0.498;
  const grilleY = (noseAtt.bottomY + noseAtt.beltY) * 0.56;

  if (modelId === 'camry') {
    // Camry XV80: wide diamond-mesh lower intake + slim black upper slot + boomerang ducts
    const lowerGrille = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createHexShape(noseAtt.halfW * 1.24, noseAtt.halfW * 1.56, 0.24), { depth: 0.07, bevelEnabled: false }),
      blackMeshMat
    );
    lowerGrille.position.set(0, noseAtt.bottomY + 0.15, frontFaceZ - 0.02);
    bodyGroup.add(lowerGrille);

    const upperSlot = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 1.32, 0.055, 0.08), matteCladMat);
    upperSlot.position.set(0, noseAtt.beltY - 0.03, frontFaceZ);
    bodyGroup.add(upperSlot);

    const emblem = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.01, 8, 20), chromeMat);
    emblem.scale.set(1.42, 0.92, 1);
    emblem.position.set(0, noseAtt.beltY + 0.02, frontFaceZ + 0.02);
    emblem.rotation.x = -0.45;
    bodyGroup.add(emblem);
  } else if (modelId === 'rav4') {
    // RAV4 XA50: bold hexagonal black grille + horizontal bars + silver skid plate + fog housings
    const ravGrille = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createHexShape(noseAtt.halfW * 0.94, noseAtt.halfW * 1.18, 0.30), { depth: 0.08, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01 }),
      matteCladMat
    );
    ravGrille.position.set(0, grilleY + 0.04, frontFaceZ - 0.02);
    bodyGroup.add(ravGrille);

    const lowerIntake = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 1.28, 0.12, 0.08), matteCladMat);
    lowerIntake.position.set(0, noseAtt.bottomY + 0.14, frontFaceZ - 0.01);
    bodyGroup.add(lowerIntake);

    const skidPlate = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 1.14, 0.085, 0.14), silverSkidMat);
    skidPlate.position.set(0, noseAtt.bottomY + 0.04, frontFaceZ + 0.01);
    skidPlate.rotation.x = 0.25;
    bodyGroup.add(skidPlate);

    for (const side of [-1, 1]) {
      const fogBezel = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.08), matteCladMat);
      fogBezel.position.set(side * (noseAtt.halfW * 0.72), noseAtt.bottomY + 0.24, frontFaceZ + 0.04);
      fogBezel.rotation.y = side * -0.26;
      bodyGroup.add(fogBezel);
    }
    const blueBadge = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 8, 20), new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.45 }));
    blueBadge.scale.set(1.42, 0.92, 1);
    blueBadge.position.set(0, grilleY + 0.07, frontFaceZ - 0.04);
    bodyGroup.add(blueBadge);
  } else if (modelId === 'supra') {
    // GR Supra A90: twin huge lower side mesh air intakes + central splitter + aero side winglets
    const centerScoop = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 0.56, 0.14, 0.10), honeycombMat);
    centerScoop.position.set(0, noseAtt.bottomY + 0.09, frontFaceZ - 0.01);
    bodyGroup.add(centerScoop);

    const splitter = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 2.04, 0.048, 0.26), carbonMat);
    splitter.position.set(0, noseAtt.bottomY - 0.015, frontFaceZ + 0.08);
    bodyGroup.add(splitter);

    for (const side of [-1, 1]) {
      const sideIntake = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.155, 0.1), honeycombMat);
      sideIntake.position.set(side * (noseAtt.halfW * 0.62), noseAtt.bottomY + 0.1, frontFaceZ + 0.03);
      sideIntake.rotation.y = side * -0.28;
      bodyGroup.add(sideIntake);

      const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.18), carbonMat);
      winglet.position.set(side * (noseAtt.halfW * 0.98), noseAtt.bottomY + 0.06, frontFaceZ + 0.08);
      bodyGroup.add(winglet);
    }

    const emblem = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.01, 8, 20), chromeMat);
    emblem.scale.set(1.42, 0.92, 1);
    emblem.position.set(0, noseAtt.beltY + 0.02, frontFaceZ + 0.05);
    emblem.rotation.x = -0.5;
    bodyGroup.add(emblem);
  } else if (modelId === 'audi_a6') {
    // Audi A6 C8: iconic HUGE hexagonal Singleframe chrome horizontal-slat grille + 4 interlocking chrome rings!
    const frameGeo = new THREE.ExtrudeGeometry(createHexShape(noseAtt.halfW * 1.18, noseAtt.halfW * 0.96, 0.34), { depth: 0.065, bevelEnabled: true, bevelSize: 0.016, bevelThickness: 0.012 });
    const frame = new THREE.Mesh(frameGeo, chromeMat);
    frame.position.set(0, grilleY - 0.02, frontFaceZ - 0.02);
    bodyGroup.add(frame);

    const innerGeo = new THREE.ExtrudeGeometry(createHexShape(noseAtt.halfW * 1.10, noseAtt.halfW * 0.89, 0.295), { depth: 0.072, bevelEnabled: false });
    const inner = new THREE.Mesh(innerGeo, slatsMat);
    inner.position.set(0, grilleY - 0.02, frontFaceZ - 0.026);
    bodyGroup.add(inner);

    // Iconic Four Interlocking Chrome Rings!
    for (let r = 0; r < 4; r++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.006, 8, 20), chromeMat);
      ring.position.set((r - 1.5) * 0.046, grilleY + 0.085, frontFaceZ - 0.055);
      bodyGroup.add(ring);
    }

    for (const side of [-1, 1]) {
      const intake = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.13, 0.09), honeycombMat);
      intake.position.set(side * (noseAtt.halfW * 0.78), noseAtt.bottomY + 0.12, frontFaceZ + 0.05);
      intake.rotation.y = side * -0.26;
      bodyGroup.add(intake);
    }
  } else if (modelId === 'bmw_5' || modelId === 'bmw_7') {
    // BMW 5 Series (sporty kidney) & BMW 7 Series (towering extra-tall chrome vertical kidney!)
    const is7 = modelId === 'bmw_7';
    const kW = is7 ? 0.34 : 0.28;
    const kH = is7 ? 0.31 : 0.20;
    const kY = is7 ? grilleY + 0.04 : grilleY + 0.03;

    for (const side of [-1, 1]) {
      const frame = new THREE.Mesh(
        new THREE.ExtrudeGeometry(createRoundedRectShape(kW, kH, 0.045), { depth: 0.055, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.012 }),
        chromeMat
      );
      frame.position.set(side * (kW * 0.54), kY, frontFaceZ - 0.025);
      bodyGroup.add(frame);

      const darkCore = new THREE.Mesh(
        new THREE.ExtrudeGeometry(createRoundedRectShape(kW * 0.84, kH * 0.84, 0.035), { depth: 0.062, bevelEnabled: false }),
        matteCladMat
      );
      darkCore.position.set(side * (kW * 0.54), kY, frontFaceZ - 0.032);
      bodyGroup.add(darkCore);

      // Crisp vertical BMW kidney slats (chrome on 7 Series, dark gloss on 5 Series M550i!)
      const slatCount = is7 ? 7 : 6;
      for (let s = 0; s < slatCount; s++) {
        const sx = (s / (slatCount - 1) - 0.5) * kW * 0.66;
        const slat = new THREE.Mesh(
          new THREE.BoxGeometry(0.011, kH * 0.78, 0.066),
          is7 ? chromeMat : trimMat
        );
        slat.position.set(side * (kW * 0.54) + sx, kY, frontFaceZ - 0.034);
        bodyGroup.add(slat);
      }

      // Lower bumper air intake
      const intake = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.09), is7 ? trimMat : honeycombMat);
      intake.position.set(side * (noseAtt.halfW * 0.68), noseAtt.bottomY + 0.11, frontFaceZ + 0.04);
      intake.rotation.y = side * -0.22;
      bodyGroup.add(intake);
      if (is7) {
        const chromeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.1), chromeMat);
        chromeTrim.position.set(side * (noseAtt.halfW * 0.68), noseAtt.bottomY + 0.055, frontFaceZ + 0.04);
        chromeTrim.rotation.y = side * -0.22;
        bodyGroup.add(chromeTrim);
      }
    }
    const bmwRoundel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.016, 20),
      new THREE.MeshStandardMaterial({ color: '#2563eb', roughness: 0.25, metalness: 0.5 })
    );
    bmwRoundel.rotation.x = Math.PI / 2 - 0.5;
    bmwRoundel.position.set(0, kY + kH * 0.5 + 0.055, frontFaceZ + 0.035);
    bodyGroup.add(bmwRoundel);
  } else {
    // Volvo family (XC60 / S60 / S90): iconic rectangular grille + diagonal chrome slash & Iron Mark!
    const isSporty = modelId === 'volvo_s60';
    const gW = isSuv ? 0.88 : 0.82;
    const gH = isSuv ? 0.28 : 0.22;
    const gY = isSuv ? grilleY + 0.04 : grilleY + 0.02;

    const frame = new THREE.Mesh(
      new THREE.ExtrudeGeometry(createRoundedRectShape(gW, gH, 0.035), { depth: 0.055, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01 }),
      isSporty ? trimPiano : chromeMat
    );
    frame.position.set(0, gY, frontFaceZ - 0.025);
    bodyGroup.add(frame);

    const core = new THREE.Mesh(
      new THREE.BoxGeometry(gW * 0.9, gH * 0.84, 0.064),
      isSporty ? honeycombMat : matteCladMat
    );
    core.position.set(0, gY, frontFaceZ - 0.03);
    bodyGroup.add(core);

    if (!isSporty) {
      for (let s = 0; s < 11; s++) {
        const sx = (s / 10 - 0.5) * gW * 0.8;
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.011, gH * 0.78, 0.068), chromeMat);
        slat.position.set(sx, gY, frontFaceZ - 0.032);
        bodyGroup.add(slat);
      }
    }

    // Iconic Volvo diagonal chrome slash + circular emblem!
    const slash = new THREE.Mesh(new THREE.BoxGeometry(gW * 0.62, 0.016, 0.072), chromeMat);
    slash.rotation.z = -0.32;
    slash.position.set(0, gY, frontFaceZ - 0.035);
    bodyGroup.add(slash);

    const ironMark = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.01, 8, 20), chromeMat);
    ironMark.position.set(0, gY, frontFaceZ - 0.065);
    bodyGroup.add(ironMark);

    const lowerIntake = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 1.48, 0.10, 0.08), matteCladMat);
    lowerIntake.position.set(0, noseAtt.bottomY + 0.11, frontFaceZ - 0.01);
    bodyGroup.add(lowerIntake);
  }

  // Front license plate mounted neatly below grille
  const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.025), plateMat);
  frontPlate.position.set(0, noseAtt.bottomY + 0.16, frontFaceZ - 0.055);
  bodyGroup.add(frontPlate);

  // ========== MODEL-SPECIFIC LED HEADLIGHT SIGNATURES ==========
  const headMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: modelId === 'bmw_7' ? '#bfdbfe' : '#e0f2fe',
    emissiveIntensity: 2.1,
    roughness: 0.08,
  });
  const drlMat = new THREE.MeshBasicMaterial({
    color: modelId === 'bmw_7' ? '#60a5fa' : '#f8fafc',
  });
  const isVolvo = modelId === 'volvo_s60' || modelId === 'volvo_xc60' || modelId === 'volvo_s90';
  const headlightSpots: THREE.SpotLight[] = [];
  const headlightCones: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const hx = side * (headAtt.halfW * 0.68);
    const hy = isSuv ? headAtt.beltY - 0.08 : headAtt.beltY - 0.045;
    const hz = -l * 0.47;

    const hl = new THREE.Mesh(new THREE.BoxGeometry(isVolvo ? 0.36 : 0.38, isSuv ? 0.095 : 0.072, 0.13), headMat);
    hl.position.set(hx, hy, hz);
    hl.rotation.y = side * -0.28;
    hl.rotation.z = side * (modelId === 'camry' || modelId === 'supra' ? 0.12 : 0.04);
    bodyGroup.add(hl);

    // Signature DRL accents!
    if (isVolvo) {
      // Iconic Thor's Hammer T-shaped DRL blade!
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.018, 0.145), drlMat);
      stem.position.set(hx, hy, hz - 0.008);
      stem.rotation.y = side * -0.28;
      bodyGroup.add(stem);
      const hammerHead = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.072, 0.145), drlMat);
      hammerHead.position.set(hx - side * 0.11, hy, hz - 0.012);
      hammerHead.rotation.y = side * -0.28;
      bodyGroup.add(hammerHead);
    } else if (modelId === 'bmw_5' || modelId === 'bmw_7') {
      // Twin-L BMW angel-eye DRL rings!
      for (const offset of [-0.085, 0.085]) {
        const ring = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.016, 0.145), drlMat);
        ring.position.set(hx + side * offset, hy - 0.022, hz - 0.008);
        ring.rotation.y = side * -0.28;
        bodyGroup.add(ring);
      }
    } else if (modelId === 'camry' || modelId === 'supra') {
      // Razor-slim hammerhead / Supra lower-arc DRL!
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.016, 0.145), drlMat);
      blade.position.set(hx, hy + (modelId === 'camry' ? 0.028 : -0.025), hz - 0.01);
      blade.rotation.y = side * -0.28;
      blade.rotation.z = side * 0.12;
      bodyGroup.add(blade);
    }

    const coneGeo = new THREE.ConeGeometry(3.2, 24, 18, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    const coneMat = new THREE.MeshBasicMaterial({
      color: '#dbeafe',
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(hx, hy - 0.04, -l * 0.5 - 12);
    root.add(cone);
    headlightCones.push(cone);

    const spot = new THREE.SpotLight('#eef6ff', 0, 60, Math.PI * 0.24, 0.55, 1.3);
    spot.position.set(side * 0.6, isSuv ? 0.85 : 0.68, -l * 0.45);
    spot.target.position.set(side * 1.1, 0.1, -28);
    root.add(spot);
    root.add(spot.target);
    headlightSpots.push(spot);
  }

  // ========== MODEL-SPECIFIC REAR FASCIA, TAILLIGHTS & EXHAUSTS ==========
  const diffuser = new THREE.Mesh(
    new THREE.BoxGeometry(tailAtt.halfW * 1.62, isSuv ? 0.22 : 0.16, 0.18),
    modelId === 'rav4' ? silverSkidMat : modelId === 'supra' ? carbonMat : matteCladMat
  );
  diffuser.position.set(0, tailAtt.bottomY + 0.04, l * 0.484);
  bodyGroup.add(diffuser);

  const rearPlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.025), plateMat);
  rearPlate.position.set(0, tailAtt.beltY - 0.26, l * 0.498);
  bodyGroup.add(rearPlate);

  // Sleek integrated ducktail lip on Supra ONLY (no bulky fake wing on luxury sedans/SUVs!)
  if (modelId === 'supra') {
    const f1Light = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.065, 0.04),
      new THREE.MeshBasicMaterial({ color: '#ef4444' })
    );
    f1Light.position.set(0, tailAtt.bottomY + 0.045, l * 0.502);
    bodyGroup.add(f1Light);
  }

  // Authentic LED Taillights matching each brand's rear signature!
  const brakeLights: THREE.MeshStandardMaterial[] = [];
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#ff1e3a',
    emissive: '#ef4444',
    emissiveIntensity: 1.85,
    roughness: 0.14,
  });
  brakeLights.push(tailMat);

  for (const side of [-1, 1]) {
    if (modelId === 'volvo_xc60') {
      // Iconic Volvo XC60 tall vertical boomerang L-tail lamps!
      const vertBar = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.42, 0.08), tailMat);
      vertBar.position.set(side * (tailAtt.halfW * 0.80), tailAtt.beltY + 0.14, l * 0.468);
      vertBar.rotation.x = 0.28;
      bodyGroup.add(vertBar);
      const horizFoot = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.08, 0.085), tailMat);
      horizFoot.position.set(side * (tailAtt.halfW * 0.70), tailAtt.beltY - 0.05, l * 0.486);
      bodyGroup.add(horizFoot);
    } else if (modelId === 'volvo_s60' || modelId === 'volvo_s90') {
      // Volvo iconic C-shaped sedan taillights!
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.045, 0.085), tailMat);
      topBar.position.set(side * (tailAtt.halfW * 0.70), tailAtt.beltY - 0.03, l * 0.486);
      bodyGroup.add(topBar);
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.045, 0.085), tailMat);
      botBar.position.set(side * (tailAtt.halfW * 0.70), tailAtt.beltY - 0.13, l * 0.486);
      bodyGroup.add(botBar);
      const outerStem = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.145, 0.085), tailMat);
      outerStem.position.set(side * (tailAtt.halfW * 0.86), tailAtt.beltY - 0.08, l * 0.478);
      bodyGroup.add(outerStem);
    } else {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, isSuv ? 0.095 : 0.078, 0.09), tailMat);
      tl.position.set(side * (tailAtt.halfW * 0.68), tailAtt.beltY - 0.08, l * 0.488);
      tl.rotation.y = side * 0.16;
      bodyGroup.add(tl);
    }

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowSprite,
        color: '#ff2b4a',
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    glow.scale.set(0.95, 0.42, 1);
    glow.position.set(side * (tailAtt.halfW * 0.68), tailAtt.beltY - 0.08, l * 0.53);
    bodyGroup.add(glow);
  }

  // Signature full-width rear chrome/LED strip for BMW 7 Series & Audi A6
  if (modelId === 'bmw_7' || modelId === 'audi_a6') {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(tailAtt.halfW * 1.08, 0.026, 0.065), modelId === 'bmw_7' ? tailMat : chromeMat);
    bar.position.set(0, tailAtt.beltY - 0.08, l * 0.494);
    bodyGroup.add(bar);
  }

  // Twin chrome exhausts + Nitro flame cones
  const nitroFlames: THREE.Mesh[] = [];
  const pipeRadius = modelId === 'supra' ? 0.072 : 0.056;
  for (const side of [-1, 1]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(pipeRadius, pipeRadius, 0.18, 16), chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(side * (modelId === 'supra' ? 0.42 : 0.46), tailAtt.bottomY + 0.015, l * 0.506);
    bodyGroup.add(pipe);

    const flameGeo = new THREE.ConeGeometry(0.082, 1.15, 12);
    flameGeo.rotateX(Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(side * (modelId === 'supra' ? 0.42 : 0.46), tailAtt.bottomY + 0.015, l * 0.5 + 0.62);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  }

  // Model-specific Wheels aligned to exact parametric wheel-arch stations!
  const wheels: THREE.Group[] = [];
  const frontWheelPivots: THREE.Group[] = [];
  const wheelCoords: [number, number, boolean][] = [
    [-w * 0.48, frontZ, true],
    [w * 0.48, frontZ, true],
    [-w * 0.48, rearZ, false],
    [w * 0.48, rearZ, false],
  ];
  for (const [wx, wz, isFront] of wheelCoords) {
    const wheel = createModelWheel(wheelR, wheelW, modelId);
    const pivot = new THREE.Group();
    pivot.position.set(wx, wheelR, wz);
    pivot.add(wheel);
    bodyGroup.add(pivot);
    wheels.push(wheel);
    if (isFront) frontWheelPivots.push(pivot);
  }

  // =========================================================================
  // AUTHENTIC TOYOTA-STYLE LHD COCKPIT (Exact Mathematical Alignment!)
  // =========================================================================
  const cockpitGroup = new THREE.Group();
  root.add(cockpitGroup);

  const DX = -0.34; // TRUE LEFT-HAND-DRIVE driver seat centerline!
  const dashMat = new THREE.MeshStandardMaterial({ color: '#1d2128', roughness: 0.76, metalness: 0.08 });
  const dashTopMat = new THREE.MeshStandardMaterial({ color: '#262b34', roughness: 0.7, metalness: 0.1 });
  const trimSilver = new THREE.MeshStandardMaterial({ color: '#cfd6e0', roughness: 0.26, metalness: 0.82 });
  const stitchMat = new THREE.MeshStandardMaterial({ color: spec.interiorAccent, roughness: 0.5 });

  // Curved low-profile main dashboard (unobstructed panoramic road sightline!)
  const dashProfile = new THREE.Shape();
  dashProfile.moveTo(-0.46, 0.54);
  dashProfile.lineTo(-0.46, 0.77);
  dashProfile.quadraticCurveTo(-0.62, 0.85, -0.84, 0.87); // Smooth low cowl slope forward
  dashProfile.lineTo(-0.98, 0.85);
  dashProfile.lineTo(-0.98, 0.54);
  dashProfile.closePath();
  const dashGeo = new THREE.ExtrudeGeometry(dashProfile, {
    depth: 1.66,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.016,
    bevelThickness: 0.016,
  });
  dashGeo.translate(0, 0, -0.83);
  dashGeo.rotateY(-Math.PI / 2);
  const dashMesh = new THREE.Mesh(dashGeo, dashMat);
  cockpitGroup.add(dashMesh);

  // Sculpted upper silver spear accent strip spanning across dash (clears round AC vents cleanly)
  const dashSpear = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.015, 0.024), trimSilver);
  dashSpear.position.set(0, 0.748, -0.45);
  cockpitGroup.add(dashSpear);

  const stitchLine = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.006, 0.012), stitchMat);
  stitchLine.position.set(0, 0.768, -0.456);
  cockpitGroup.add(stitchLine);

  // Calculus-sculpted domed hood surface subtly visible beyond windshield wipers
  const hoodVis = new THREE.Mesh(
    buildCockpitHoodMesh(1.62, 1.08, spec.bodyStyle === 'muscle' ? 0.055 : 0.036),
    paintMat
  );
  hoodVis.position.set(0, 0.78, -1.52);
  cockpitGroup.add(hoodVis);

  // Sleek open-ended calculus-lofted instrument cluster visor (ZERO road or gauge blockage!)
  // Top peaks around y ≈ 0.955 — 19.5cm below the driver's eye line (y = 1.15)!
  const clusterVisor = new THREE.Mesh(
    buildClusterVisorGeometry(0.215, 0.1, 0.15, 0.012),
    dashTopMat
  );
  clusterVisor.position.set(DX, 0.85, -0.575);
  cockpitGroup.add(clusterVisor);

  // Dark recessed backing plate inside visor so gauges pop crisply
  const gaugeBacking = new THREE.Mesh(
    new THREE.PlaneGeometry(0.39, 0.155),
    trimPiano
  );
  gaugeBacking.position.set(DX, 0.865, -0.585);
  gaugeBacking.rotation.x = -0.1;
  cockpitGroup.add(gaugeBacking);

  // Crisp Live Toyota Dual-Dial Instrument Cluster (completely unobstructed inside visor & steering wheel!)
  const gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = 640;
  gaugeCanvas.height = 256;
  const gaugeCtx = gaugeCanvas.getContext('2d')!;
  const gaugeTexture = new THREE.CanvasTexture(gaugeCanvas);
  gaugeTexture.colorSpace = THREE.SRGBColorSpace;

  const gaugeScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.365, 0.145),
    new THREE.MeshBasicMaterial({ map: gaugeTexture })
  );
  gaugeScreen.position.set(DX, 0.865, -0.562);
  gaugeScreen.rotation.x = -0.1;
  cockpitGroup.add(gaugeScreen);

  // Outer left & right round chrome AC vents (raised cleanly above the horizontal silver dash spear!)
  for (const vx of [-0.66, 0.66]) {
    const vOuter = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.008, 12, 28), trimSilver);
    vOuter.position.set(vx, 0.808, -0.452);
    cockpitGroup.add(vOuter);
    const vInner = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.039, 0.02, 24), trimPiano);
    vInner.rotation.x = Math.PI / 2;
    vInner.position.set(vx, 0.808, -0.46);
    cockpitGroup.add(vInner);
  }

  // ===== CENTER STACK (Toyota Floating Touchscreen + Horizontal AC Vents + Climate Knobs) =====
  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 512;
  screenCanvas.height = 300;
  const screenCtx = screenCanvas.getContext('2d')!;
  const screenTexture = new THREE.CanvasTexture(screenCanvas);
  screenTexture.colorSpace = THREE.SRGBColorSpace;
  screenTexture.minFilter = THREE.LinearFilter;
  screenTexture.magFilter = THREE.LinearFilter;

  // Floating Toyota touchscreen bezel centered at x = +0.16
  const tabBezel = new THREE.Mesh(
    new THREE.ExtrudeGeometry(createRoundedRectShape(0.28, 0.175, 0.016), { depth: 0.018, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.004 }),
    trimPiano
  );
  tabBezel.position.set(0.16, 0.905, -0.52);
  tabBezel.rotation.y = -0.14;
  cockpitGroup.add(tabBezel);

  const tabDisplay = new THREE.Mesh(
    new THREE.PlaneGeometry(0.255, 0.15),
    new THREE.MeshBasicMaterial({ map: screenTexture })
  );
  tabDisplay.position.set(0.164, 0.905, -0.495);
  tabDisplay.rotation.y = -0.14;
  cockpitGroup.add(tabDisplay);

  // Dual central horizontal AC vents below touchscreen
  const ventFrame = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.052, 0.03), trimSilver);
  ventFrame.position.set(0.16, 0.77, -0.452);
  cockpitGroup.add(ventFrame);
  const ventCore = new THREE.Mesh(new THREE.BoxGeometry(0.245, 0.034, 0.034), trimPiano);
  ventCore.position.set(0.16, 0.77, -0.451);
  cockpitGroup.add(ventCore);

  // Dual rotary climate control knobs
  for (const kx of [0.09, 0.23]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.026, 18), trimSilver);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, 0.705, -0.44);
    cockpitGroup.add(knob);
    const kFace = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.028, 16), trimPiano);
    kFace.rotation.x = Math.PI / 2;
    kFace.position.set(kx, 0.705, -0.438);
    cockpitGroup.add(kFace);
  }

  // Lower center console & Toyota-style passenger grab trim
  const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.72), dashMat);
  consoleBox.position.set(0.16, 0.56, -0.12);
  cockpitGroup.add(consoleBox);

  // Passenger silver door/dash handle
  const gloveSeam = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.006, 0.01), trimPiano);
  gloveSeam.position.set(0.54, 0.72, -0.445);
  cockpitGroup.add(gloveSeam);

  // ===== BLENDER-GRADE PROCEDURAL COCKPIT CORNER (DUAL-TONE A-PILLARS, SAIL PANEL, TWEETER, AERO MIRROR!) =====
  const pillarDarkMat = new THREE.MeshStandardMaterial({ color: '#11151c', roughness: 0.78, metalness: 0.06 });
  const pillarTrimMat = new THREE.MeshStandardMaterial({ color: '#b7bec8', roughness: 0.84, metalness: 0.04 });
  const rubberSealMat = new THREE.MeshStandardMaterial({ color: '#0d1016', roughness: 0.88, metalness: 0.04 });

  // Dual-tone curved A-pillars (outer dark seal + inner light-grey molded trim) + seamless rounded top windshield arch
  for (const side of [-1, 1] as const) {
    // 1. Dark outer structural seal / pillar body (shifted outward/back so zero black strip peeks past grey inner trim!)
    const outerCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(side * 0.822, 0.72, -0.77),
      new THREE.Vector3(side * 0.806, 1.13, -0.608),
      new THREE.Vector3(side * 0.715, 1.508, -0.305)
    );
    const outerGeo = new THREE.TubeGeometry(outerCurve, 28, 0.041, 18, false);
    outerGeo.scale(1.0, 1.0, 1.04);
    cockpitGroup.add(new THREE.Mesh(outerGeo, pillarDarkMat));

    // 2. Light-grey inner windshield trim strip covering the entire windshield-facing edge cleanly (zero black peeking line!)
    const innerCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(side * 0.772, 0.72, -0.798),
      new THREE.Vector3(side * 0.758, 1.12, -0.635),
      new THREE.Vector3(side * 0.718, 1.43, -0.395),
      new THREE.Vector3(side * 0.56, 1.478, -0.315)
    );
    const innerGeo = new THREE.TubeGeometry(innerCurve, 32, 0.032, 18, false);
    cockpitGroup.add(new THREE.Mesh(innerGeo, pillarTrimMat));

    // 3. Smooth rounded cowl fillet melting the pillar base right into the dashboard top
    const cowlFillet = new THREE.Mesh(new THREE.SphereGeometry(0.05, 24, 16), pillarDarkMat);
    cowlFillet.scale.set(0.95, 0.76, 1.45);
    cowlFillet.position.set(side * 0.815, 0.802, -0.765);
    cockpitGroup.add(cowlFillet);

    // 4. Seamless grey upper-corner backing bridge filling the exact top triangular sky gap cleanly
    const archBridgeCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(side * 0.724, 1.385, -0.415),
      new THREE.Vector3(side * 0.708, 1.488, -0.332),
      new THREE.Vector3(side * 0.58, 1.488, -0.315)
    );
    cockpitGroup.add(new THREE.Mesh(new THREE.TubeGeometry(archBridgeCurve, 18, 0.035, 14, false), pillarTrimMat));

    // Subtle dark exterior backup behind upper corner arch so zero sky leaks at any angle
    const archBack = new THREE.Mesh(new THREE.SphereGeometry(0.068, 20, 14), pillarDarkMat);
    archBack.scale.set(1.18, 0.88, 0.92);
    archBack.position.set(side * 0.708, 1.505, -0.345);
    cockpitGroup.add(archBack);
  }

  // Smooth rounded horizontal headliner connecting both curved A-pillar arches seamlessly
  const headlinerCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.72, 1.492, -0.315),
    new THREE.Vector3(0, 1.505, -0.318),
    new THREE.Vector3(0.72, 1.492, -0.315)
  );
  cockpitGroup.add(new THREE.Mesh(new THREE.TubeGeometry(headlinerCurve, 28, 0.056, 16, false), pillarTrimMat));

  // ===== FLUSH LEFT DOOR BELTLINE, MIRROR SAIL TRIANGLE & CHROME TWEETER SPEAKER =====
  // Smooth curved lower door card sinking seamlessly into dashboard (zero sharp protruding box!)
  const doorShape = createRoundedRectShape(1.22, 0.24, 0.065);
  const doorGeo = new THREE.ExtrudeGeometry(doorShape, {
    depth: 0.095,
    bevelEnabled: true,
    bevelSize: 0.018,
    bevelThickness: 0.018,
    bevelSegments: 5,
  });
  doorGeo.rotateY(Math.PI / 2);
  const leftDoor = new THREE.Mesh(doorGeo, dashMat);
  leftDoor.position.set(-0.885, 0.725, -0.36);
  cockpitGroup.add(leftDoor);

  // Dark rubber window beltline / weatherstrip running smoothly from sail panel along door top
  const beltlineCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.805, 0.848, -0.76),
    new THREE.Vector3(-0.815, 0.862, -0.36),
    new THREE.Vector3(-0.822, 0.868, 0.28)
  );
  cockpitGroup.add(new THREE.Mesh(new THREE.TubeGeometry(beltlineCurve, 20, 0.022, 12, false), rubberSealMat));

  // Sleek silver door accent spear sitting flush along upper card (stops cleanly before dash)
  const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.012, 0.56), trimSilver);
  doorTrim.position.set(-0.772, 0.785, -0.16);
  cockpitGroup.add(doorTrim);

  // Compact Sleek Triangular Mirror Sail Panel sealing the corner WITHOUT covering the side-view mirror!
  // Shape coordinates are in (u = -Z forward, v = Y up), rotated +90 deg around Y -> local +X maps to -Z!
  const sailShape = new THREE.Shape();
  sailShape.moveTo(0.02, -0.02);   // Rear-bottom meeting door beltline
  sailShape.lineTo(0.24, -0.03);   // Front-bottom meeting dashboard edge
  sailShape.quadraticCurveTo(0.255, -0.01, 0.22, 0.055); // Rounded front corner tucked into A-pillar
  sailShape.quadraticCurveTo(0.16, 0.12, 0.095, 0.145);  // Compact sleek curve (leaves 90%+ mirror clear!)
  sailShape.quadraticCurveTo(0.04, 0.125, 0.015, 0.035); // Smooth rear edge beside mirror
  sailShape.closePath();

  const sailGeo = new THREE.ExtrudeGeometry(sailShape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelSize: 0.009,
    bevelThickness: 0.009,
    bevelSegments: 4,
  });
  sailGeo.rotateY(Math.PI / 2);
  const sailPanel = new THREE.Mesh(sailGeo, pillarDarkMat);
  sailPanel.position.set(-0.818, 0.85, -0.525);
  cockpitGroup.add(sailPanel);

  // Signature Chrome-Ringed Door Tweeter Speaker mounted cleanly on the compact sail panel!
  const tweeterGroup = new THREE.Group();
  tweeterGroup.position.set(-0.768, 0.902, -0.595);
  tweeterGroup.lookAt(-0.34, 1.15, 0.12);
  cockpitGroup.add(tweeterGroup);

  const tweeterOuterBezel = new THREE.Mesh(
    new THREE.TorusGeometry(0.025, 0.0058, 16, 40),
    trimSilver
  );
  tweeterGroup.add(tweeterOuterBezel);

  const tweeterFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(0.029, 0.034, 0.034, 32),
    trimPiano
  );
  tweeterFlange.rotation.x = Math.PI / 2;
  tweeterFlange.position.z = -0.017;
  tweeterGroup.add(tweeterFlange);

  const tweeterGrille = new THREE.Mesh(
    new THREE.CircleGeometry(0.022, 32),
    new THREE.MeshStandardMaterial({ color: '#0c1016', roughness: 0.92, metalness: 0.1 })
  );
  tweeterGrille.position.z = 0.002;
  tweeterGroup.add(tweeterGrille);

  // Subtle recessed inner ring inside speaker grille for depth
  const tweeterInnerRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.017, 0.0014, 8, 28),
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.5 })
  );
  tweeterInnerRing.position.z = 0.0025;
  tweeterGroup.add(tweeterInnerRing);

  // ===== DUAL LIVE MIRRORS (AERODYNAMIC SCULPTED SHELL + ULTRA-SLIM BEZELS!) =====
  // Helper: mathematically sculpted asymmetric automotive wing-mirror silhouette (wider near door, sleek swept outer edge!)
  const createAeroMirrorShape = (halfW: number, halfH: number): THREE.Shape => {
    const s = new THREE.Shape();
    s.moveTo(halfW * 0.96, -halfH * 0.82); // Inner-bottom (door side)
    s.quadraticCurveTo(halfW * 1.04, 0, halfW * 0.92, halfH * 0.92); // Inner vertical curve
    s.quadraticCurveTo(halfW * 0.35, halfH * 1.08, -halfW * 0.72, halfH * 0.78); // Swept aerodynamic top arch
    s.quadraticCurveTo(-halfW * 1.06, halfH * 0.55, -halfW * 1.02, -halfH * 0.22); // Rounded outer-top nose
    s.quadraticCurveTo(-halfW * 0.98, -halfH * 0.92, -halfW * 0.52, -halfH * 0.96); // Outer-bottom cheek
    s.quadraticCurveTo(halfW * 0.22, -halfH * 1.04, halfW * 0.96, -halfH * 0.82); // Smooth lower belly
    return s;
  };

  const normalizePlanarUVs = (geo: THREE.BufferGeometry) => {
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const dx = Math.max(0.001, bb.max.x - bb.min.x);
    const dy = Math.max(0.001, bb.max.y - bb.min.y);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) - bb.min.x) / dx, (pos.getY(i) - bb.min.y) / dy);
    }
    uv.needsUpdate = true;
  };

  // 1. Sculpted Aerodynamic LEFT SIDE-VIEW MIRROR shifted outward so 95%+ of the mirror glass stays completely clear!
  const sideMirrorAnchor = new THREE.Vector3(-0.985, 0.962, -0.562);
  const sideMirrorYaw = 0.27;

  // Solid sculpted mirror foot/stalk seamlessly joining sail panel into mirror housing back
  const stalkCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.805, 0.905, -0.595),
    new THREE.Vector3(-0.855, 0.925, -0.588),
    new THREE.Vector3(-0.915, 0.946, -0.582)
  );
  const stalkGeo = new THREE.TubeGeometry(stalkCurve, 14, 0.026, 16, false);
  stalkGeo.scale(1.0, 0.72, 1.15);
  cockpitGroup.add(new THREE.Mesh(stalkGeo, pillarDarkMat));

  const sideMirrorGroup = new THREE.Group();
  sideMirrorGroup.position.copy(sideMirrorAnchor);
  sideMirrorGroup.rotation.y = sideMirrorYaw;
  cockpitGroup.add(sideMirrorGroup);

  const sideShell = new THREE.Mesh(
    new THREE.ExtrudeGeometry(createAeroMirrorShape(0.132, 0.072), {
      depth: 0.048,
      bevelEnabled: true,
      bevelSize: 0.015,
      bevelThickness: 0.014,
      bevelSegments: 5,
    }),
    paintMat
  );
  sideShell.position.z = -0.048;
  sideMirrorGroup.add(sideShell);

  const sideBezel = new THREE.Mesh(
    new THREE.ShapeGeometry(createAeroMirrorShape(0.125, 0.066), 36),
    trimPiano
  );
  sideBezel.position.z = 0.0145;
  sideMirrorGroup.add(sideBezel);

  const sideMirrorMat = new THREE.MeshBasicMaterial({ color: '#475569' });
  const sideMirrorGlass = new THREE.Mesh(
    new THREE.ShapeGeometry(createAeroMirrorShape(0.118, 0.060), 36),
    sideMirrorMat
  );
  normalizePlanarUVs(sideMirrorGlass.geometry);
  sideMirrorGlass.position.z = 0.017;
  sideMirrorGroup.add(sideMirrorGlass);

  // 2. Sleek TOP-CENTER OVAL REARVIEW MIRROR with razor-slim smooth black bezel
  // Stalk attaches cleanly to the BACK of the mirror housing (z = -0.378) so it never pokes through the glass!
  const rearAnchor = new THREE.Vector3(0.08, 1.385, -0.37);
  cockpitGroup.add(createBarBetween(new THREE.Vector3(0.08, 1.485, -0.378), new THREE.Vector3(0.08, 1.39, -0.378), 0.016, 0.016, trimPiano));

  const rearMirrorGroup = new THREE.Group();
  rearMirrorGroup.position.copy(rearAnchor);
  rearMirrorGroup.rotation.y = -0.08;
  cockpitGroup.add(rearMirrorGroup);

  const rearShell = new THREE.Mesh(new THREE.CylinderGeometry(0.1025, 0.1025, 0.012, 64), trimPiano);
  rearShell.rotation.x = Math.PI / 2;
  rearShell.scale.set(1.56, 1.0, 0.608);
  rearShell.position.z = 0.004;
  rearMirrorGroup.add(rearShell);

  const rearMirrorMat = new THREE.MeshBasicMaterial({ color: '#334155' });
  const rearMirrorGlass = new THREE.Mesh(new THREE.CircleGeometry(0.100, 64), rearMirrorMat);
  rearMirrorGlass.scale.set(1.555, 0.60, 1);
  rearMirrorGlass.position.z = 0.011;
  rearMirrorGroup.add(rearMirrorGlass);

  // ===== LEFT-HAND-DRIVE STEERING WHEEL & COLUMN (PROPERLY BEHIND HUB!) =====
  // Column extends cleanly forward & downward from behind wheel hub into the dash!
  const steeringColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.22, 14), dashMat);
  steeringColumn.rotation.x = Math.PI / 2 - 0.18;
  steeringColumn.position.set(DX, 0.805, -0.48);
  cockpitGroup.add(steeringColumn);

  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(DX, 0.825, -0.36);
  steeringWheel.rotation.x = -0.22;
  cockpitGroup.add(steeringWheel);

  const leatherMat = new THREE.MeshStandardMaterial({ color: '#22262e', roughness: 0.7, metalness: 0.08 });
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.02, 16, 40), leatherMat);
  steeringWheel.add(wheelRim);

  // Subtle Toyota top marker
  const topMark = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.04, 0.042), stitchMat);
  topMark.position.set(0, 0.172, 0);
  steeringWheel.add(topMark);

  // Sleek 3-spoke Toyota GR steering wheel center hub (sits cleanly behind spokes)
  const hubPad = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.036, 22), dashMat);
  hubPad.rotation.x = Math.PI / 2;
  hubPad.position.set(0, -0.015, -0.008);
  steeringWheel.add(hubPad);

  const toyotaEmblem = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.004, 8, 18), trimSilver);
  toyotaEmblem.scale.set(1.3, 0.9, 1);
  toyotaEmblem.position.set(0, -0.015, 0.013);
  steeringWheel.add(toyotaEmblem);

  // Left & Right metallic spokes with steering button controls
  const spokeL = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.044, 0.018), trimSilver);
  spokeL.position.set(-0.095, -0.038, -0.008);
  spokeL.rotation.z = 0.22;
  steeringWheel.add(spokeL);

  const spokeR = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.044, 0.018), trimSilver);
  spokeR.position.set(0.095, -0.038, -0.008);
  spokeR.rotation.z = -0.22;
  steeringWheel.add(spokeR);

  const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.112, 0.018), trimSilver);
  spokeB.position.set(0, -0.105, -0.008);
  steeringWheel.add(spokeB);

  for (const side of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.03, 0.024), trimPiano);
    pad.position.set(side * 0.095, -0.038, -0.002);
    steeringWheel.add(pad);
  }

  // Smooth sculpted hands gripping 9 and 3 o'clock
  const leftHand = createSculptedHand(-1);
  leftHand.position.set(-0.172, 0.008, 0.012);
  steeringWheel.add(leftHand);

  const rightHand = createSculptedHand(1);
  rightHand.position.set(0.172, 0.008, 0.012);
  steeringWheel.add(rightHand);

  // Windshield wipers resting cleanly on cowl edge
  const wipers: THREE.Group[] = [];
  for (const wx of [-0.52, 0.08]) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.88, -0.94);
    pivot.rotation.x = -0.35;
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.014, 0.018),
      new THREE.MeshStandardMaterial({ color: '#0f1218', roughness: 0.7 })
    );
    blade.position.set(0.24, 0.008, 0);
    pivot.add(blade);
    pivot.rotation.z = 0.04;
    cockpitGroup.add(pivot);
    wipers.push(pivot);
  }

  // Cute tiny colorful bird visitor for cockpit view (lands every 2 min on left wiper / hood edge for 10s!)
  const hoodBird = createColorfulBird(0.115, BIRD_PALETTES[0]);
  hoodBird.group.visible = false;
  cockpitGroup.add(hoodBird.group);

  // Exact driver eye camera anchor (left-hand-drive, taller view for SUVs!)
  const cockpitCameraLocal = new THREE.Vector3(DX, isSuv ? 1.21 : 1.15, 0.12);
  const hoodCameraLocal = new THREE.Vector3(0, isSuv ? 1.12 : 1.02, -0.92);

  const drawRoundDial = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    valueRatio: number,
    maxLabel: number,
    stepLabel: number,
    redStartRatio: number,
    unit: string,
    night: boolean
  ) => {
    ctx.fillStyle = night ? '#0f172a' : '#f8fafc';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 5;
    ctx.stroke();

    const a0 = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;

    // Redline arc
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 9, a0 + sweep * redStartRatio, a0 + sweep);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px sans-serif';
    for (let v = 0; v <= maxLabel; v += stepLabel) {
      const ratio = v / maxLabel;
      const a = a0 + ratio * sweep;
      ctx.strokeStyle = ratio >= redStartRatio ? '#dc2626' : night ? '#e2e8f0' : '#0f172a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 18), cy + Math.sin(a) * (r - 18));
      ctx.lineTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
      ctx.stroke();

      ctx.fillStyle = ratio >= redStartRatio ? '#dc2626' : night ? '#f8fafc' : '#0f172a';
      ctx.fillText(String(v), cx + Math.cos(a) * (r - 34), cy + Math.sin(a) * (r - 34));
    }

    ctx.fillStyle = night ? '#94a3b8' : '#475569';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(unit, cx, cy + 44);

    // Sharp red needle
    const nAng = a0 + Math.min(1, Math.max(0, valueRatio)) * sweep;
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(nAng) * (r - 14), cy + Math.sin(nAng) * (r - 14));
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fill();
  };

  const updateGauges: PlayerCarRig['updateGauges'] = (p) => {
    const ctx = gaugeCtx;
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, 640, 256);

    // Left: Analog Tachometer (0..8 x1000 RPM)
    drawRoundDial(ctx, 138, 132, 102, p.rpmRatio, 8, 1, 0.78, 'x1000 RPM', p.night);
    // Right: Analog Speedometer (0..320 KM/H)
    drawRoundDial(ctx, 502, 132, 102, p.speedKmh / 320, 320, 40, 0.78, 'KM/H', p.night);

    // Center Toyota TFT Multi-Information Display
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(256, 38, 128, 180);
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 3;
    ctx.strokeRect(256, 38, 128, 180);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('GEAR', 320, 66);

    ctx.fillStyle = p.isWrongWay ? '#ef4444' : '#38bdf8';
    ctx.font = '900 46px monospace';
    ctx.fillText(`S${p.gear}`, 320, 112);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 32px monospace';
    ctx.fillText(String(Math.round(p.speedKmh)).padStart(3, '0'), 320, 158);

    // Mini NOS bar
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(272, 188, 96, 12);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(272, 188, 96 * Math.max(0, Math.min(1, p.nitro)), 12);

    gaugeTexture.needsUpdate = true;

    // Toyota Center Touchscreen Display — full crisp racing telemetry (NOS, FOCUS, Gear, Speed, RPM)
    const sCtx = screenCtx;
    const sw = 512;
    const sh = 300;
    const bg = sCtx.createLinearGradient(0, 0, sw, sh);
    bg.addColorStop(0, '#060c18');
    bg.addColorStop(1, '#0f172a');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, 0, sw, sh);

    const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
      sCtx.beginPath();
      sCtx.moveTo(x + r, y);
      sCtx.lineTo(x + w - r, y);
      sCtx.quadraticCurveTo(x + w, y, x + w, y + r);
      sCtx.lineTo(x + w, y + h - r);
      sCtx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      sCtx.lineTo(x + r, y + h);
      sCtx.quadraticCurveTo(x, y + h, x, y + h - r);
      sCtx.lineTo(x, y + r);
      sCtx.quadraticCurveTo(x, y, x + r, y);
      sCtx.closePath();
    };

    // Subtle outer border glow
    sCtx.strokeStyle = p.isWrongWay ? 'rgba(239, 68, 68, 0.7)' : 'rgba(56, 189, 248, 0.28)';
    sCtx.lineWidth = 4;
    sCtx.strokeRect(2, 2, sw - 4, sh - 4);

    // Top status bar
    sCtx.fillStyle = p.isWrongWay ? '#b91c1c' : p.accent;
    sCtx.fillRect(0, 0, sw, 44);
    sCtx.fillStyle = '#ffffff';
    sCtx.font = '900 20px sans-serif';
    sCtx.textAlign = 'left';
    sCtx.fillText(p.isWrongWay ? 'WRONG WAY' : 'RACING HORIZON', 18, 29);
    sCtx.textAlign = 'right';
    sCtx.fillStyle = p.combo > 1 ? '#fef08a' : '#f8fafc';
    sCtx.fillText(p.combo > 1 ? `x${p.combo} COMBO` : p.highBeam ? 'HIGH BEAM' : 'AUTO', sw - 18, 29);

    // NOS & FOCUS bars (top row, matching external HUD)
    const barY = 78;
    const barW = 224;
    const barH = 16;
    const nitroRatio = Math.max(0, Math.min(1, p.nitro));
    const focusRatio = Math.max(0, Math.min(1, p.focus));

    // NOS
    sCtx.textAlign = 'left';
    sCtx.fillStyle = '#38bdf8';
    sCtx.font = '900 17px sans-serif';
    sCtx.fillText('NOS', 22, 68);
    sCtx.textAlign = 'right';
    sCtx.fillStyle = '#bae6fd';
    sCtx.font = '800 15px monospace';
    sCtx.fillText(`${Math.round(nitroRatio * 100)}%`, 22 + barW, 68);
    sCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    drawRoundRect(22, barY, barW, barH, 8);
    sCtx.fill();
    if (nitroRatio > 0.01) {
      const nGrad = sCtx.createLinearGradient(22, 0, 22 + barW, 0);
      nGrad.addColorStop(0, '#0284c7');
      nGrad.addColorStop(1, '#38bdf8');
      sCtx.fillStyle = nGrad;
      drawRoundRect(22, barY, Math.max(12, barW * nitroRatio), barH, 8);
      sCtx.fill();
    }

    // FOCUS
    const fX = 266;
    sCtx.textAlign = 'left';
    sCtx.fillStyle = '#c084fc';
    sCtx.font = '900 17px sans-serif';
    sCtx.fillText('FOCUS', fX, 68);
    sCtx.textAlign = 'right';
    sCtx.fillStyle = '#e9d5ff';
    sCtx.font = '800 15px monospace';
    sCtx.fillText(`${Math.round(focusRatio * 100)}%`, fX + barW, 68);
    sCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    drawRoundRect(fX, barY, barW, barH, 8);
    sCtx.fill();
    if (focusRatio > 0.01) {
      const fGrad = sCtx.createLinearGradient(fX, 0, fX + barW, 0);
      fGrad.addColorStop(0, '#7e22ce');
      fGrad.addColorStop(1, '#c084fc');
      sCtx.fillStyle = fGrad;
      drawRoundRect(fX, barY, Math.max(12, barW * focusRatio), barH, 8);
      sCtx.fill();
    }

    // Center Gear Badge
    drawRoundRect(28, 128, 86, 86, 18);
    sCtx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    sCtx.fill();
    sCtx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
    sCtx.lineWidth = 4;
    sCtx.stroke();
    sCtx.fillStyle = '#7dd3fc';
    sCtx.font = '900 52px sans-serif';
    sCtx.textAlign = 'center';
    sCtx.fillText(`${p.gear}`, 71, 189);

    // Big Crisp Digital Speed Readout
    sCtx.textAlign = 'right';
    sCtx.fillStyle = p.isWrongWay ? '#fecaca' : '#f8fafc';
    sCtx.font = '900 124px monospace';
    sCtx.fillText(String(Math.round(p.speedKmh)).padStart(3, '0'), 398, 210);

    // KM/H unit
    sCtx.textAlign = 'left';
    sCtx.fillStyle = '#94a3b8';
    sCtx.font = '900 26px sans-serif';
    sCtx.fillText('KM/H', 410, 206);

    // Bottom RPM Progress Bar (green -> yellow -> orange -> red)
    const rpmX = 22;
    const rpmY = 248;
    const rpmW = sw - 44;
    const rpmH = 22;
    const rpmClamped = Math.max(0, Math.min(1, p.rpmRatio));
    sCtx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    drawRoundRect(rpmX, rpmY, rpmW, rpmH, 11);
    sCtx.fill();
    if (rpmClamped > 0.01) {
      const rGrad = sCtx.createLinearGradient(rpmX, 0, rpmX + rpmW, 0);
      rGrad.addColorStop(0, '#22c55e');
      rGrad.addColorStop(0.55, '#eab308');
      rGrad.addColorStop(0.82, '#f97316');
      rGrad.addColorStop(1, '#ef4444');
      sCtx.fillStyle = rGrad;
      drawRoundRect(rpmX, rpmY, Math.max(16, rpmW * rpmClamped), rpmH, 11);
      sCtx.fill();
    }
    screenTexture.needsUpdate = true;
  };

  return {
    root,
    bodyGroup,
    cockpitGroup,
    steeringWheel,
    hoodBird,
    rearMirrorMat,
    sideMirrorMat,
    wipers,
    wheels,
    frontWheelPivots,
    brakeLights,
    headlightSpots,
    headlightCones,
    nitroFlames,
    paintMaterials,
    cockpitCameraLocal,
    hoodCameraLocal,
    updateGauges,
    setPaint: (hex: string) => {
      paintMat.color.set(hex);
    },
    setRearMirrorTexture: (tex: THREE.Texture) => {
      rearMirrorMat.map = tex;
      rearMirrorMat.color.set('#ffffff');
      rearMirrorMat.needsUpdate = true;
    },
    setSideMirrorTexture: (tex: THREE.Texture) => {
      sideMirrorMat.map = tex;
      sideMirrorMat.color.set('#ffffff');
      sideMirrorMat.needsUpdate = true;
    },
  };
}
