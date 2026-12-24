import * as THREE from 'three';

export interface BirdPalette {
  name: string;
  body: string;
  belly: string;
  head: string;
  wing: string;
  wingTip: string;
  tail: string;
  beak: string;
  crest?: string;
}

// Vibrant real-world colorful bird species palettes
export const BIRD_PALETTES: BirdPalette[] = [
  {
    name: 'kingfisher',
    body: '#0ea5e9',
    belly: '#f97316',
    head: '#0284c7',
    wing: '#0369a1',
    wingTip: '#0f172a',
    tail: '#0284c7',
    beak: '#1e293b',
    crest: '#38bdf8',
  },
  {
    name: 'parrot',
    body: '#16a34a',
    belly: '#fde047',
    head: '#22c55e',
    wing: '#15803d',
    wingTip: '#ef4444',
    tail: '#dc2626',
    beak: '#fbbf24',
    crest: '#ef4444',
  },
  {
    name: 'sunbird',
    body: '#eab308',
    belly: '#fef08a',
    head: '#dc2626',
    wing: '#1e3a8a',
    wingTip: '#0f172a',
    tail: '#b91c1c',
    beak: '#111827',
    crest: '#facc15',
  },
  {
    name: 'bluebird',
    body: '#2563eb',
    belly: '#fb923c',
    head: '#1d4ed8',
    wing: '#1e40af',
    wingTip: '#0f172a',
    tail: '#1d4ed8',
    beak: '#1f2937',
    crest: '#60a5fa',
  },
  {
    name: 'roller',
    body: '#06b6d4',
    belly: '#e879f9',
    head: '#22d3ee',
    wing: '#7c3aed',
    wingTip: '#1e1b4b',
    tail: '#0284c7',
    beak: '#1e293b',
    crest: '#67e8f9',
  },
  {
    name: 'oriole',
    body: '#f59e0b',
    belly: '#fde68a',
    head: '#18181b',
    wing: '#18181b',
    wingTip: '#f97316',
    tail: '#18181b',
    beak: '#f97316',
    crest: '#fbbf24',
  },
];

export interface BirdRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  headPivot: THREE.Group;
  tailPivot: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  legsGroup: THREE.Group;
  setPalette: (palette: BirdPalette) => void;
  setWingState: (mode: 'flying' | 'perched', phase: number, amp?: number) => void;
}

// Shared cached geometries so hundreds of birds on trees run at silky 60fps
let sharedGeos: {
  torso: THREE.BufferGeometry;
  belly: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  cheek: THREE.BufferGeometry;
  beak: THREE.BufferGeometry;
  eye: THREE.BufferGeometry;
  eyeGlint: THREE.BufferGeometry;
  crest: THREE.BufferGeometry;
  wingL: THREE.BufferGeometry;
  wingTipL: THREE.BufferGeometry;
  tailCenter: THREE.BufferGeometry;
  tailSide: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  toe: THREE.BufferGeometry;
} | null = null;

function createCurvedWingGeometry(span: number, rootChord: number, mirrorSign: 1 | -1): THREE.BufferGeometry {
  // Aerodynamic swept songbird wing profile (drawn in XZ plane so Z is forward/back, X is span)
  const s = new THREE.Shape();
  s.moveTo(0, -rootChord * 0.48); // Trailing root
  s.quadraticCurveTo(span * 0.38, -rootChord * 0.62, span * 0.78, -rootChord * 0.28); // Scalloped secondary edge
  s.quadraticCurveTo(span * 0.98, -rootChord * 0.08, span, rootChord * 0.14); // Tapered primary wingtip
  s.quadraticCurveTo(span * 0.72, rootChord * 0.46, span * 0.26, rootChord * 0.48); // Swept leading edge
  s.quadraticCurveTo(span * 0.08, rootChord * 0.45, 0, rootChord * 0.35);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  // Lay wing flat in XZ with slight natural cambered droop along span
  geo.rotateX(-Math.PI / 2);
  if (mirrorSign === -1) {
    geo.scale(-1, 1, 1);
    // Flip winding after negative scale by inverting index or setting DoubleSide on material
    const pos = geo.attributes.position;
    if (geo.index) {
      const idx = geo.index.array;
      for (let i = 0; i < idx.length; i += 3) {
        const tmp = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = tmp;
      }
      geo.index.needsUpdate = true;
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
        pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
        pos.setXYZ(i + 2, x1, y1, z1);
      }
    }
  }
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.min(1, Math.abs(x) / span);
    const camber = Math.sin(t * Math.PI * 0.85) * 0.045 - t * t * 0.025;
    // Flip Z so the curved leading edge faces +Z (beak forward) and tip sweeps backward!
    pos.setXYZ(i, x, y + camber, -z);
  }
  if (geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function createWingTipGeometry(span: number, rootChord: number, mirrorSign: 1 | -1): THREE.BufferGeometry {
  // Sleek outer primary feather tip cap wrapping the distal wing edge cleanly
  const s = new THREE.Shape();
  s.moveTo(span * 0.66, -rootChord * 0.38);
  s.quadraticCurveTo(span * 0.84, -rootChord * 0.26, span * 1.01, rootChord * 0.14);
  s.quadraticCurveTo(span * 0.86, rootChord * 0.36, span * 0.64, rootChord * 0.42);
  s.quadraticCurveTo(span * 0.72, 0.0, span * 0.66, -rootChord * 0.38);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  if (mirrorSign === -1) {
    geo.scale(-1, 1, 1);
  }
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = Math.min(1, Math.abs(x) / span);
    const camber = Math.sin(t * Math.PI * 0.85) * 0.045 - t * t * 0.025;
    pos.setXYZ(i, x, y + camber + 0.001, -z);
  }
  if (geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function createTailFeatherGeometry(len: number, width: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-width * 0.38, 0);
  s.quadraticCurveTo(-width * 0.55, -len * 0.65, -width * 0.32, -len);
  s.quadraticCurveTo(0, -len * 1.08, width * 0.32, -len);
  s.quadraticCurveTo(width * 0.55, -len * 0.65, width * 0.38, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.018, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function getSharedBirdGeos() {
  if (sharedGeos) return sharedGeos;

  // Sculpted teardrop avian torso via LatheGeometry (facing +Z after rotation)
  const torsoPts = [
    new THREE.Vector2(0.005, -0.34), // rump tip
    new THREE.Vector2(0.075, -0.26),
    new THREE.Vector2(0.145, -0.11),
    new THREE.Vector2(0.185, 0.06),  // broad chest
    new THREE.Vector2(0.165, 0.2),   // shoulder
    new THREE.Vector2(0.105, 0.29),  // neck base
    new THREE.Vector2(0.005, 0.33),
  ];
  const torso = new THREE.LatheGeometry(torsoPts, 16);
  torso.rotateX(Math.PI / 2);
  torso.scale(0.88, 0.94, 1.0);
  torso.computeVertexNormals();

  // Slightly puffy warm-colored lower breast patch
  const belly = new THREE.SphereGeometry(0.155, 14, 12);
  belly.scale(0.86, 0.78, 1.42);

  // Smooth rounded songbird head
  const head = new THREE.SphereGeometry(0.125, 16, 12);
  head.scale(0.92, 0.94, 1.06);

  // Soft cheek contour
  const cheek = new THREE.SphereGeometry(0.088, 12, 10);
  cheek.scale(1.05, 0.85, 1.0);

  // Sharp tapered conical beak pointing forward (+Z)
  const beak = new THREE.ConeGeometry(0.042, 0.16, 10);
  beak.rotateX(Math.PI / 2 + 0.12);
  beak.scale(0.85, 0.78, 1.0);

  const eye = new THREE.SphereGeometry(0.025, 10, 8);
  const eyeGlint = new THREE.SphereGeometry(0.009, 6, 6);

  // Feathered crest tuft sweeping gently back from crown
  const crest = new THREE.ConeGeometry(0.036, 0.15, 8);
  crest.rotateX(-Math.PI * 0.36);

  const wingL = createCurvedWingGeometry(0.56, 0.32, 1);
  const wingTipL = createWingTipGeometry(0.56, 0.32, 1);

  const tailCenter = createTailFeatherGeometry(0.38, 0.11);
  const tailSide = createTailFeatherGeometry(0.32, 0.095);

  const leg = new THREE.CylinderGeometry(0.011, 0.009, 0.15, 6);
  const toe = new THREE.CylinderGeometry(0.007, 0.005, 0.075, 5);
  toe.rotateX(Math.PI / 2);

  sharedGeos = {
    torso,
    belly,
    head,
    cheek,
    beak,
    eye,
    eyeGlint,
    crest,
    wingL,
    wingTipL,
    tailCenter,
    tailSide,
    leg,
    toe,
  };
  return sharedGeos;
}

export function createColorfulBird(scale = 1, palette: BirdPalette = BIRD_PALETTES[0]): BirdRig {
  const g = getSharedBirdGeos();
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const bodyMat = new THREE.MeshStandardMaterial({ color: palette.body, roughness: 0.62, metalness: 0.06 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: palette.belly, roughness: 0.68, metalness: 0.02 });
  const headMat = new THREE.MeshStandardMaterial({ color: palette.head, roughness: 0.58, metalness: 0.08 });
  const wingMat = new THREE.MeshStandardMaterial({ color: palette.wing, roughness: 0.6, side: THREE.DoubleSide });
  const wingTipMat = new THREE.MeshStandardMaterial({ color: palette.wingTip, roughness: 0.66, side: THREE.DoubleSide });
  const tailMat = new THREE.MeshStandardMaterial({ color: palette.tail, roughness: 0.62, side: THREE.DoubleSide });
  const beakMat = new THREE.MeshStandardMaterial({ color: palette.beak, roughness: 0.35, metalness: 0.15 });
  const crestMat = new THREE.MeshStandardMaterial({ color: palette.crest ?? palette.head, roughness: 0.58 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#090d14', roughness: 0.08, metalness: 0.4 });
  const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const legMat = new THREE.MeshStandardMaterial({ color: '#423027', roughness: 0.85 });

  // Torso (slightly upright natural songbird posture)
  const torsoMesh = new THREE.Mesh(g.torso, bodyMat);
  torsoMesh.position.set(0, 0.24, 0);
  torsoMesh.rotation.x = -0.22;
  bodyGroup.add(torsoMesh);

  // Two-toned soft breast/belly
  const bellyMesh = new THREE.Mesh(g.belly, bellyMat);
  bellyMesh.position.set(0, 0.2, 0.045);
  bellyMesh.rotation.x = -0.25;
  bodyGroup.add(bellyMesh);

  // Articulated Head Pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.37, 0.21);
  bodyGroup.add(headPivot);

  const headMesh = new THREE.Mesh(g.head, headMat);
  headPivot.add(headMesh);

  const cheekMesh = new THREE.Mesh(g.cheek, bellyMat);
  cheekMesh.position.set(0, -0.025, 0.032);
  headPivot.add(cheekMesh);

  const beakMesh = new THREE.Mesh(g.beak, beakMat);
  beakMesh.position.set(0, -0.008, 0.175);
  headPivot.add(beakMesh);

  const crestMesh = new THREE.Mesh(g.crest, crestMat);
  crestMesh.position.set(0, 0.115, -0.035);
  headPivot.add(crestMesh);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(g.eye, eyeMat);
    eye.position.set(side * 0.082, 0.028, 0.078);
    headPivot.add(eye);
    const glint = new THREE.Mesh(g.eyeGlint, glintMat);
    glint.position.set(side * 0.094, 0.038, 0.092);
    headPivot.add(glint);
  }

  // Sculpted 3-feather angled fan tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.175, -0.275);
  tailPivot.rotation.x = 0.24;
  bodyGroup.add(tailPivot);

  const tCenter = new THREE.Mesh(g.tailCenter, tailMat);
  tailPivot.add(tCenter);
  for (const side of [-1, 1]) {
    const tSide = new THREE.Mesh(g.tailSide, wingTipMat);
    tSide.rotation.y = side * 0.22;
    tSide.position.set(side * 0.025, -0.006, 0.02);
    tailPivot.add(tSide);
  }

  // Articulated curved left & right wings (shoulder pivots using YZX order so folded wings hug flanks cleanly!)
  const wingL = new THREE.Group();
  wingL.rotation.order = 'YXZ';
  wingL.position.set(0.115, 0.275, 0.055);
  bodyGroup.add(wingL);
  wingL.add(new THREE.Mesh(g.wingL, wingMat));
  wingL.add(new THREE.Mesh(g.wingTipL, wingTipMat));

  const wingR = new THREE.Group();
  wingR.rotation.order = 'YXZ';
  wingR.position.set(-0.115, 0.275, 0.055);
  bodyGroup.add(wingR);
  const wRMesh = new THREE.Mesh(g.wingL, wingMat);
  wRMesh.scale.x = -1;
  wingR.add(wRMesh);
  const wRTip = new THREE.Mesh(g.wingTipL, wingTipMat);
  wRTip.scale.x = -1;
  wingR.add(wRTip);

  // Delicate perching legs & claws (sit right on y = 0!)
  const legsGroup = new THREE.Group();
  group.add(legsGroup);
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(g.leg, legMat);
    leg.position.set(side * 0.062, 0.078, 0.01);
    leg.rotation.x = 0.14;
    legsGroup.add(leg);

    for (const spread of [-0.42, 0, 0.42]) {
      const toe = new THREE.Mesh(g.toe, legMat);
      toe.position.set(side * 0.062 + Math.sin(spread) * 0.024, 0.008, 0.042);
      toe.rotation.y = spread;
      legsGroup.add(toe);
    }
    const backToe = new THREE.Mesh(g.toe, legMat);
    backToe.scale.set(0.85, 0.85, 0.72);
    backToe.position.set(side * 0.062, 0.008, -0.012);
    legsGroup.add(backToe);
  }

  const setPalette = (p: BirdPalette) => {
    bodyMat.color.set(p.body);
    bellyMat.color.set(p.belly);
    headMat.color.set(p.head);
    wingMat.color.set(p.wing);
    wingTipMat.color.set(p.wingTip);
    tailMat.color.set(p.tail);
    beakMat.color.set(p.beak);
    crestMat.color.set(p.crest ?? p.head);
  };

  // Exact precomputed orthonormal basis for sleek folded songbird wings hugging the flanks backward toward tail
  // (after leading edge +Z forward flip: xAxis = wingtip back-down, yAxis = top outward-up, zAxis = leading up-forward!)
  const makeFoldedQuat = (side: 1 | -1) => {
    const x = new THREE.Vector3(side * 0.06, -0.14, -0.99).normalize();
    const yTmp = new THREE.Vector3(side * 0.94, 0.34, 0.0).normalize();
    const z = new THREE.Vector3().crossVectors(x, yTmp).normalize();
    const y = new THREE.Vector3().crossVectors(z, x).normalize();
    // Flip sign on wingR so unmirrored pivot basis still yields leading edge UP & top OUTWARD
    const mat = side === 1
      ? new THREE.Matrix4().makeBasis(x, y, z)
      : new THREE.Matrix4().makeBasis(x.clone().negate(), y, z.clone().negate());
    return new THREE.Quaternion().setFromRotationMatrix(mat);
  };
  const foldedQuatL = makeFoldedQuat(1);
  const foldedQuatR = makeFoldedQuat(-1);

  const setWingState: BirdRig['setWingState'] = (mode, phase, amp = 0.78) => {
    if (mode === 'flying') {
      const flap = Math.sin(phase) * amp + 0.14;
      wingL.position.set(0.115, 0.275, 0.055);
      wingR.position.set(-0.115, 0.275, 0.055);
      wingL.scale.set(1, 1, 1);
      wingR.scale.set(1, 1, 1);
      wingL.rotation.set(0.08, -0.1, flap);
      wingR.rotation.set(0.08, 0.1, -flap);
      bodyGroup.rotation.x = 0.28 + Math.sin(phase) * 0.05;
      legsGroup.rotation.x = -0.85;
      legsGroup.position.set(0, 0.09, -0.08);
    } else {
      // Folded sleekly BACKWARD hugging the torso flanks toward the tail (zero droop below perch!)
      wingL.position.set(0.142, 0.268, 0.045);
      wingR.position.set(-0.142, 0.268, 0.045);
      wingL.scale.set(0.72, 0.9, 0.84);
      wingR.scale.set(0.72, 0.9, 0.84);
      wingL.quaternion.copy(foldedQuatL);
      wingR.quaternion.copy(foldedQuatR);
      bodyGroup.rotation.x = 0;
      legsGroup.rotation.x = 0;
      legsGroup.position.set(0, 0, 0);
    }
  };

  setWingState('perched', 0);
  group.scale.setScalar(scale);

  return { group, bodyGroup, headPivot, tailPivot, wingL, wingR, legsGroup, setPalette, setWingState };
}
