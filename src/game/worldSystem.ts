import * as THREE from 'three';
import { buildRoadTexture, type TextureBundle } from './textures';
import { ROAD_WIDTH, type EnvironmentTheme, type TrafficMode } from './types';

interface WorldSegment {
  group: THREE.Group;
  turbineRotors: { rotor: THREE.Group; speed: number }[];
  lampBulbs: THREE.MeshBasicMaterial[];
  lampGlows: THREE.Sprite[];
  grassMats: THREE.MeshStandardMaterial[];
  zStart: number;
}

const SEGMENT_LENGTH = 70;
const SEGMENT_COUNT = 8;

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
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 160;
    const d = 34;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.scene.add(this.dirLight);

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
  }

  private createPineTree(scale: number): THREE.Group {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, 2.2 * scale, 7),
      new THREE.MeshStandardMaterial({ color: '#4e3524', roughness: 0.92 })
    );
    trunk.position.y = 1.1 * scale;
    g.add(trunk);

    const greens = ['#1f4d26', '#285e2b', '#2f6e30', '#387b35'];
    for (let tier = 0; tier < 4; tier++) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry((2.3 - tier * 0.44) * scale, (2.6 - tier * 0.2) * scale, 9),
        new THREE.MeshStandardMaterial({ color: greens[tier], roughness: 0.88 })
      );
      cone.position.y = (2.7 + tier * 1.45) * scale;
      g.add(cone);
    }
    return g;
  }

  private createWindTurbine(height: number): { group: THREE.Group; rotor: THREE.Group } {
    const g = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.45, metalness: 0.15 });
    const hubMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4, metalness: 0.25 });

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

  private createSegment(index: number): WorldSegment {
    const segGroup = new THREE.Group();
    const turbineRotors: WorldSegment['turbineRotors'] = [];
    const lampBulbs: THREE.MeshBasicMaterial[] = [];
    const lampGlows: THREE.Sprite[] = [];
    const grassMats: THREE.MeshStandardMaterial[] = [];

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

      // Lush multi-tier Pine Trees scattered naturally
      const treeCount = 3 + Math.floor(Math.random() * 3);
      for (let t = 0; t < treeCount; t++) {
        const pine = this.createPineTree(0.95 + Math.random() * 0.75);
        pine.position.set(
          side * (ROAD_WIDTH * 0.5 + 6.5 + Math.random() * 24),
          0,
          (Math.random() - 0.5) * (SEGMENT_LENGTH - 8)
        );
        segGroup.add(pine);
      }

      // Occasional boulders near verge
      if (Math.random() > 0.35) {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + Math.random() * 1.1, 0), rockMat);
        rock.scale.set(1.4, 0.72, 1.1);
        rock.position.set(side * (ROAD_WIDTH * 0.5 + 5 + Math.random() * 10), 0.35, (Math.random() - 0.5) * 44);
        segGroup.add(rock);
      }

      // Giant spinning Wind Turbines on the hills (iconic sense of scale!)
      const turbineZ = (index % 2 === 0 ? -16 : 16) + (Math.random() - 0.5) * 14;
      const tHeight = 32 + Math.random() * 12;
      const turbine = this.createWindTurbine(tHeight);
      turbine.group.position.set(side * (24 + Math.random() * 34), 0, turbineZ);
      segGroup.add(turbine.group);
      turbineRotors.push({ rotor: turbine.rotor, speed: 0.55 + Math.random() * 0.45 });

      // Cozy countryside houses & wooden barns on alternating segments
      if ((index + (side > 0 ? 1 : 0)) % 2 === 0) {
        const house = this.createFarmHouse(Math.random() > 0.48);
        house.position.set(
          side * (ROAD_WIDTH * 0.5 + 12 + Math.random() * 8),
          0,
          (Math.random() - 0.5) * 28
        );
        house.rotation.y = side * -Math.PI * 0.5 + (Math.random() - 0.5) * 0.35;
        segGroup.add(house);
      }
    }

    // Overhead highway sign gantry every 4 segments
    if (index % 4 === 0) {
      const gL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.6, 0.42), postMat);
      gL.position.set(-(ROAD_WIDTH * 0.5 + 1.8), 4.3, 0);
      segGroup.add(gL);

      const gR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.6, 0.42), postMat);
      gR.position.set(ROAD_WIDTH * 0.5 + 1.8, 4.3, 0);
      segGroup.add(gR);

      const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH + 4.0, 0.45, 0.42), postMat);
      beam.position.set(0, 8.3, 0);
      segGroup.add(beam);

      const signBoard = new THREE.Mesh(
        new THREE.BoxGeometry(9.6, 2.35, 0.2),
        new THREE.MeshStandardMaterial({ map: this.textures.highwaySign, roughness: 0.35 })
      );
      signBoard.position.set(0, 8.3, 0.28);
      segGroup.add(signBoard);
    }

    return { group: segGroup, turbineRotors, lampBulbs, lampGlows, grassMats, zStart: 0 };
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
      for (const gm of seg.grassMats) {
        gm.map = this.grassTextures[theme];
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

  public setTrafficMode(mode: TrafficMode): void {
    if (mode !== this.currentTrafficMode) {
      this.applyTheme(this.currentTheme, mode);
    }
  }

  public update(dt: number, speedMps: number, checkpointActive: boolean, checkpointZ: number): void {
    const moveZ = speedMps * dt;
    const totalLen = SEGMENT_LENGTH * SEGMENT_COUNT;

    for (const seg of this.segments) {
      seg.zStart += moveZ;
      if (seg.zStart > SEGMENT_LENGTH + 45) {
        seg.zStart -= totalLen;
      }
      seg.group.position.z = seg.zStart;

      // Smoothly spin all giant wind turbines!
      for (const t of seg.turbineRotors) {
        t.rotor.rotation.z -= t.speed * dt;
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
  }
}
