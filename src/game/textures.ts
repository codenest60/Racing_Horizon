import * as THREE from 'three';
import type { EnvironmentTheme } from './types';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export interface TextureBundle {
  sidewalk: THREE.CanvasTexture;
  grassDay: THREE.CanvasTexture;
  grassSunset: THREE.CanvasTexture;
  grassNight: THREE.CanvasTexture;
  guardrail: THREE.CanvasTexture;
  woodWall: THREE.CanvasTexture;
  plasterWall: THREE.CanvasTexture;
  roofTile: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  sunFlare: THREE.CanvasTexture;
  smokeSprite: THREE.CanvasTexture;
  sparkSprite: THREE.CanvasTexture;
  highwaySign: THREE.CanvasTexture;
  skyDay: THREE.CanvasTexture;
  skySunset: THREE.CanvasTexture;
  skyNight: THREE.CanvasTexture;
}

export function buildRoadTexture(theme: EnvironmentTheme, twoWay: boolean): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 1024);

  // Smooth, rich, realistic asphalt base (no harsh pixel grain that shimmers!)
  const baseColor = theme === 'night' ? '#19202b' : theme === 'sunset' ? '#424249' : '#555961';
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle longitudinal brushing
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * 1024;
    const w = 4 + Math.random() * 18;
    const light = Math.random() > 0.48;
    ctx.fillStyle = light
      ? theme === 'night' ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.045)'
      : 'rgba(0,0,0,0.045)';
    ctx.fillRect(x, 0, w, 1024);
  }

  // Smooth tire wear shading inside every lane
  const laneW = 1024 / 4;
  for (let lane = 0; lane < 4; lane++) {
    const cx = lane * laneW;
    const g = ctx.createLinearGradient(cx, 0, cx + laneW, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.04)');
    g.addColorStop(0.28, 'rgba(0,0,0,0.13)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.06)');
    g.addColorStop(0.72, 'rgba(0,0,0,0.13)');
    g.addColorStop(1, 'rgba(0,0,0,0.04)');
    ctx.fillStyle = g;
    ctx.fillRect(cx, 0, laneW, 1024);
  }

  // Wet reflection streaks on night rain asphalt
  if (theme === 'night') {
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * 1024;
      const y = Math.random() * 1024;
      const h = 150 + Math.random() * 340;
      const w = 8 + Math.random() * 26;
      const grad = ctx.createLinearGradient(x, y, x, y + h);
      const tint = Math.random() > 0.4 ? '56,189,248' : Math.random() > 0.5 ? '251,191,36' : '244,63,94';
      grad.addColorStop(0, `rgba(${tint},0)`);
      grad.addColorStop(0.5, `rgba(${tint},0.13)`);
      grad.addColorStop(1, `rgba(${tint},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    }
  }

  // Outer gravel shoulder strips
  const shoulderColor = theme === 'night' ? '#131820' : '#6c7076';
  ctx.fillStyle = shoulderColor;
  ctx.fillRect(0, 0, 28, 1024);
  ctx.fillRect(996, 0, 28, 1024);

  // Crisp continuous white edge lines
  ctx.fillStyle = theme === 'sunset' ? '#fff4d9' : '#f1f5f9';
  ctx.fillRect(28, 0, 14, 1024);
  ctx.fillRect(982, 0, 14, 1024);

  // Inner lane dividers
  for (let div = 1; div < 4; div++) {
    const x = div * laneW;
    if (div === 2 && twoWay) {
      // Iconic double solid yellow highway center lines
      ctx.fillStyle = '#eab308';
      ctx.fillRect(x - 14, 0, 10, 1024);
      ctx.fillRect(x + 4, 0, 10, 1024);
    } else {
      ctx.fillStyle = theme === 'night' ? '#e2e8f0' : twoWay ? '#facc15' : '#f8fafc';
      for (let y = 0; y < 1024; y += 170) {
        ctx.fillRect(x - 6, y + 20, 12, 86);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  return tex;
}

function createGrassTexture(theme: EnvironmentTheme): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = theme === 'day' ? '#5a9433' : theme === 'sunset' ? '#6d702c' : '#15281e';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 55; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 34 + Math.random() * 82;
    const g = ctx.createRadialGradient(x, y, 4, x, y, r);
    const bright = Math.random() > 0.45;
    const c =
      theme === 'day'
        ? bright ? 'rgba(148,204,64,0.3)' : 'rgba(46,96,28,0.28)'
        : theme === 'sunset'
        ? bright ? 'rgba(195,156,56,0.26)' : 'rgba(56,62,22,0.28)'
        : bright ? 'rgba(34,68,52,0.28)' : 'rgba(8,18,14,0.32)';
    g.addColorStop(0, c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle sunny meadow streaks
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = theme === 'day' ? 'rgba(162,158,64,0.12)' : 'rgba(210,160,72,0.08)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 70 + Math.random() * 140, 10 + Math.random() * 20);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createGuardrailTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 128);
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, '#64748b');
  grad.addColorStop(0.16, '#f8fafc');
  grad.addColorStop(0.32, '#94a3b8');
  grad.addColorStop(0.5, '#334155');
  grad.addColorStop(0.68, '#cbd5e1');
  grad.addColorStop(0.84, '#f1f5f9');
  grad.addColorStop(1.0, '#475569');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  for (let x = 0; x < 512; x += 128) {
    ctx.fillStyle = 'rgba(15,23,42,0.45)';
    ctx.fillRect(x, 0, 4, 128);
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(x + 14, 64, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodWallTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#735038';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 22) {
    ctx.fillStyle = y % 44 === 0 ? 'rgba(42,22,12,0.28)' : 'rgba(255,228,196,0.08)';
    ctx.fillRect(0, y, 256, 20);
    ctx.fillStyle = 'rgba(25,14,8,0.5)';
    ctx.fillRect(0, y + 20, 256, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPlasterWallTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#f2e8cc';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(140,120,90,${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 36, 18);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoofTileTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#8d2a1f';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 24) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, y, 256, 4);
    for (let x = y % 48 === 0 ? 0 : 12; x < 256; x += 24) {
      ctx.fillStyle = 'rgba(255,190,170,0.12)';
      ctx.fillRect(x, y + 4, 20, 18);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSidewalkTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#848b94';
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGlowSprite(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function createSunFlareTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  const grad = ctx.createRadialGradient(128, 128, 4, 128, 128, 128);
  grad.addColorStop(0.0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.14, 'rgba(255,252,230,0.95)');
  grad.addColorStop(0.32, 'rgba(195,230,255,0.45)');
  grad.addColorStop(0.65, 'rgba(165,215,255,0.12)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 8; i++) {
    ctx.rotate(Math.PI / 4);
    const rg = ctx.createLinearGradient(0, -124, 0, 124);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(-3, -124, 6, 248);
  }
  ctx.restore();
  return new THREE.CanvasTexture(canvas);
}

function createSmokeSprite(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(240,244,248,0.82)');
  grad.addColorStop(0.45, 'rgba(203,213,225,0.4)');
  grad.addColorStop(1, 'rgba(148,163,184,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function createSparkSprite(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 64);
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,230,1)');
  grad.addColorStop(0.35, 'rgba(251,191,36,0.9)');
  grad.addColorStop(1, 'rgba(249,115,22,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function createHighwaySignTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  ctx.fillStyle = '#047857';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 12;
  ctx.strokeRect(14, 14, 996, 228);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('BREEZEWAY RIDGE', 62, 105);
  ctx.font = 'bold 42px sans-serif';
  ctx.fillStyle = '#d1fae5';
  ctx.fillText('HIGHWAY  ↗', 62, 178);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 46px sans-serif';
  ctx.fillText('NO LIMIT', 954, 108);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText('EXIT 14  →', 954, 178);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawFluffyCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  tint: string,
  shadowTint: string
): void {
  const puffs = [
    [-54, 10, 28], [-26, -6, 38], [8, -16, 46], [44, -2, 36], [70, 10, 25], [-8, 14, 32],
  ];
  ctx.fillStyle = shadowTint;
  for (const [px, py, r] of puffs) {
    ctx.beginPath();
    ctx.arc(cx + px * scale, cy + (py + 10) * scale, r * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = tint;
  for (const [px, py, r] of puffs) {
    ctx.beginPath();
    ctx.arc(cx + px * scale, cy + py * scale, r * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}

function createSkyTexture(theme: EnvironmentTheme): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 1024);
  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  if (theme === 'day') {
    grad.addColorStop(0.0, '#0a4da2');
    grad.addColorStop(0.24, '#1b7de0');
    grad.addColorStop(0.45, '#62b8f7');
    grad.addColorStop(0.58, '#cbeaff');
    grad.addColorStop(0.68, '#f0f8ff');
    grad.addColorStop(1.0, '#dceeff');
  } else if (theme === 'sunset') {
    grad.addColorStop(0.0, '#1e2257');
    grad.addColorStop(0.24, '#6b326c');
    grad.addColorStop(0.44, '#d95d54');
    grad.addColorStop(0.58, '#f5a142');
    grad.addColorStop(0.7, '#fde49b');
    grad.addColorStop(1.0, '#fbbf24');
  } else {
    grad.addColorStop(0.0, '#020617');
    grad.addColorStop(0.32, '#07112b');
    grad.addColorStop(0.56, '#12224d');
    grad.addColorStop(0.75, '#1d2f63');
    grad.addColorStop(1.0, '#0f172a');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1024);

  if (theme === 'night') {
    for (let i = 0; i < 360; i++) {
      const x = Math.random() * 2048;
      const y = Math.random() * 540;
      const r = Math.random() * 1.8 + 0.5;
      ctx.fillStyle = `rgba(255,255,255,${0.35 + Math.random() * 0.65})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    const cloudTint = theme === 'day' ? 'rgba(255,255,255,0.92)' : 'rgba(255,214,170,0.72)';
    const cloudShade = theme === 'day' ? 'rgba(165,205,244,0.48)' : 'rgba(140,70,95,0.38)';
    for (let i = 0; i < 34; i++) {
      drawFluffyCloud(
        ctx,
        Math.random() * 2048,
        220 + Math.random() * 280,
        0.55 + Math.random() * 1.15,
        cloudTint,
        cloudShade
      );
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTextureBundle(): TextureBundle {
  return {
    sidewalk: createSidewalkTexture(),
    grassDay: createGrassTexture('day'),
    grassSunset: createGrassTexture('sunset'),
    grassNight: createGrassTexture('night'),
    guardrail: createGuardrailTexture(),
    woodWall: createWoodWallTexture(),
    plasterWall: createPlasterWallTexture(),
    roofTile: createRoofTileTexture(),
    glowSprite: createGlowSprite(),
    sunFlare: createSunFlareTexture(),
    smokeSprite: createSmokeSprite(),
    sparkSprite: createSparkSprite(),
    highwaySign: createHighwaySignTexture(),
    skyDay: createSkyTexture('day'),
    skySunset: createSkyTexture('sunset'),
    skyNight: createSkyTexture('night'),
  };
}
