import * as THREE from 'three';
import { BIRD_PALETTES, createColorfulBird, type BirdRig } from './birdBuilder';
import {
  buildClusterVisorGeometry,
  buildLoftedCarGeometry,
  buildNacaAirfoilWing,
  gaussian,
  sampleBodyAttachment,
} from './carMath';
import type { CarSpec } from './types';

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

function createWheel(radius: number, width: number, accentHex: string): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.86, metalness: 0.08 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.2, metalness: 0.9 });
  const darkAlloyMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.32, metalness: 0.8 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.32, metalness: 0.35 });

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 28), tireMat);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  g.add(tire);

  const rimBarrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, width + 0.01, 22), darkAlloyMat);
  rimBarrel.rotation.z = Math.PI / 2;
  g.add(rimBarrel);

  // Split 5-spoke Toyota GR-style alloy wheel
  for (let i = 0; i < 5; i++) {
    const baseA = (i * Math.PI * 2) / 5;
    for (const offset of [-0.14, 0.14]) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(width + 0.026, radius * 0.62, 0.026), rimMat);
      spoke.rotation.x = baseA + offset;
      g.add(spoke);
    }
  }

  const brakeDisc = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.48, radius * 0.48, width * 0.4, 18), rimMat);
  brakeDisc.rotation.z = Math.PI / 2;
  g.add(brakeDisc);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, width + 0.036, 14), caliperMat);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  return g;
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

  const w = spec.width;
  const l = spec.length;
  const wheelR = 0.34;
  const wheelW = 0.25;

  // ========== CALCULUS-SCULPTED AERODYNAMIC EXTERIOR ==========
  // Closed C¹/C² parametric loft with Gaussian fender flares, coke-bottle waist,
  // superellipse cross-sections, tumblehome greenhouse, and exact (∂S/∂v × ∂S/∂u) normals!
  const { geometry: bodyGeo, profile: bodyProfile } = buildLoftedCarGeometry({
    length: l,
    width: w,
    height: spec.height,
    bodyStyle: spec.bodyStyle,
    uSegments: 64,
    vSegments: 48,
    multiMaterial: true,
    wheelRadius: wheelR,
  });
  const sculptedBody = new THREE.Mesh(bodyGeo, [paintMat, glassMat]);
  sculptedBody.castShadow = true;
  sculptedBody.receiveShadow = true;
  bodyGroup.add(sculptedBody);

  // Sample exact body surface stations for flush attachment of aero parts & lights
  const noseAtt = sampleBodyAttachment(bodyProfile, -l * 0.49);
  const headAtt = sampleBodyAttachment(bodyProfile, -l * 0.465);
  const mirrorAtt = sampleBodyAttachment(bodyProfile, -0.58);
  const wingAtt = sampleBodyAttachment(bodyProfile, l * 0.43);
  const tailAtt = sampleBodyAttachment(bodyProfile, l * 0.488);
  const sideMidAtt = sampleBodyAttachment(bodyProfile, 0);

  // Sculpted side skirts, aerodynamic mirrors & dark wheel-arch liners
  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.075, l * 0.46), carbonMat);
    skirt.position.set(side * (sideMidAtt.halfW * 0.97), sideMidAtt.bottomY + 0.035, 0);
    bodyGroup.add(skirt);

    // Exterior aero door mirrors (smooth rounded capsule cap)
    const mArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.042, 0.08), trimMat);
    mArm.position.set(side * (mirrorAtt.halfW * 0.92), mirrorAtt.beltY + 0.04, -0.58);
    bodyGroup.add(mArm);

    const mCap = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), paintMat);
    mCap.scale.set(1.12, 0.58, 0.72);
    mCap.position.set(side * (mirrorAtt.halfW + 0.06), mirrorAtt.beltY + 0.06, -0.56);
    bodyGroup.add(mCap);

    // Wheel arch dark inner wells tucked inside sculpted arches
    for (const wz of [-l * 0.31, l * 0.31]) {
      const well = new THREE.Mesh(new THREE.CylinderGeometry(wheelR + 0.04, wheelR + 0.04, 0.32, 20), trimMat);
      well.rotation.z = Math.PI / 2;
      well.position.set(side * (w * 0.39), wheelR + 0.02, wz);
      bodyGroup.add(well);
    }
  }

  // Aggressive front trapezoidal grille + splitter + chrome badge (flush with nose!)
  const frontGrille = new THREE.Mesh(
    new THREE.BoxGeometry(noseAtt.halfW * 1.48, 0.2, 0.1),
    new THREE.MeshStandardMaterial({ color: '#0b0e14', roughness: 0.9 })
  );
  frontGrille.position.set(0, noseAtt.bottomY + 0.13, -l * 0.495);
  bodyGroup.add(frontGrille);

  const frontBadge = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.011, 8, 20), chromeMat);
  frontBadge.scale.set(1.4, 0.9, 1);
  frontBadge.position.set(0, noseAtt.beltY + 0.02, -l * 0.492);
  frontBadge.rotation.x = -0.35;
  bodyGroup.add(frontBadge);

  const splitter = new THREE.Mesh(new THREE.BoxGeometry(noseAtt.halfW * 2.02, 0.045, 0.26), carbonMat);
  splitter.position.set(0, noseAtt.bottomY - 0.02, -l * 0.475);
  bodyGroup.add(splitter);

  // Rear diffuser & NACA 4-digit inverted airfoil GT spoiler!
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(tailAtt.halfW * 1.62, 0.17, 0.18), carbonMat);
  diffuser.position.set(0, tailAtt.bottomY + 0.04, l * 0.482);
  bodyGroup.add(diffuser);

  const wingH = spec.bodyStyle === 'hyper' ? 0.25 : spec.bodyStyle === 'muscle' ? 0.18 : 0.11;
  const wingW = spec.bodyStyle === 'hyper' ? w * 1.02 : w * 0.9;
  const wingChord = spec.bodyStyle === 'hyper' ? 0.27 : 0.21;
  const wingBladeGeo = buildNacaAirfoilWing(wingW, wingChord, 0.14, 0.055);
  const wingBlade = new THREE.Mesh(wingBladeGeo, carbonMat);
  wingBlade.position.set(0, wingAtt.beltY + wingH + 0.03, l * 0.435);
  wingBlade.rotation.x = 0.06; // subtle angle of attack
  wingBlade.castShadow = true;
  bodyGroup.add(wingBlade);

  // Swept aerodynamic wing endplates
  for (const side of [-1, 1]) {
    const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.12, wingChord * 1.18), carbonMat);
    endplate.position.set(side * (wingW * 0.5), wingAtt.beltY + wingH + 0.02, l * 0.435);
    endplate.rotation.x = 0.06;
    bodyGroup.add(endplate);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.038, wingH + 0.05, 0.11), carbonMat);
    strut.position.set(side * (w * 0.25), wingAtt.beltY + wingH * 0.5 + 0.01, l * 0.425);
    strut.rotation.x = -0.18;
    bodyGroup.add(strut);
  }

  // Sharp swept LED Headlights nestled flush on the tapered nose corners
  const headMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#e0f2fe',
    emissiveIntensity: 2.0,
    roughness: 0.1,
  });
  const headlightSpots: THREE.SpotLight[] = [];
  const headlightCones: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.14), headMat);
    hl.position.set(side * (headAtt.halfW * 0.68), headAtt.beltY - 0.05, -l * 0.468);
    hl.rotation.y = side * -0.28;
    hl.rotation.z = side * 0.08;
    bodyGroup.add(hl);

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
    cone.position.set(side * (headAtt.halfW * 0.68), headAtt.beltY - 0.08, -l * 0.5 - 12);
    root.add(cone);
    headlightCones.push(cone);

    const spot = new THREE.SpotLight('#eef6ff', 0, 60, Math.PI * 0.24, 0.55, 1.3);
    spot.position.set(side * 0.6, 0.68, -l * 0.45);
    spot.target.position.set(side * 1.1, 0.1, -28);
    root.add(spot);
    root.add(spot.target);
    headlightSpots.push(spot);
  }

  // Sleek wrap-around LED Taillights + Brake light strip flush on tail deck
  const brakeLights: THREE.MeshStandardMaterial[] = [];
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#ff1e3a',
    emissive: '#ef4444',
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });
  brakeLights.push(tailMat);

  for (const side of [-1, 1]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.09), tailMat);
    tl.position.set(side * (tailAtt.halfW * 0.68), tailAtt.beltY - 0.08, l * 0.486);
    tl.rotation.y = side * 0.16;
    bodyGroup.add(tl);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowSprite,
        color: '#ff2b4a',
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    glow.scale.set(0.95, 0.42, 1);
    glow.position.set(side * (tailAtt.halfW * 0.68), tailAtt.beltY - 0.08, l * 0.53);
    bodyGroup.add(glow);
  }
  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(tailAtt.halfW * 1.05, 0.028, 0.065), tailMat);
  lightBar.position.set(0, tailAtt.beltY - 0.08, l * 0.492);
  bodyGroup.add(lightBar);

  // Twin chrome exhausts + Nitro flame cones
  const nitroFlames: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.18, 12), chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(side * 0.34, tailAtt.bottomY + 0.01, l * 0.506);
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
    flame.position.set(side * 0.34, tailAtt.bottomY + 0.01, l * 0.5 + 0.62);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  }

  // Wheels
  const wheels: THREE.Group[] = [];
  const frontWheelPivots: THREE.Group[] = [];
  const wheelCoords: [number, number, boolean][] = [
    [-w * 0.48, -l * 0.31, true],
    [w * 0.48, -l * 0.31, true],
    [-w * 0.48, l * 0.31, false],
    [w * 0.48, l * 0.31, false],
  ];
  for (const [wx, wz, isFront] of wheelCoords) {
    const wheel = createWheel(wheelR, wheelW, spec.interiorAccent);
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
  const trimPiano = new THREE.MeshStandardMaterial({ color: '#0f131a', roughness: 0.18, metalness: 0.55 });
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

  // Exact driver eye camera anchor (left-hand-drive, wide unobstructed road sightline!)
  const cockpitCameraLocal = new THREE.Vector3(DX, 1.15, 0.12);
  const hoodCameraLocal = new THREE.Vector3(0, 1.02, -0.92);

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
