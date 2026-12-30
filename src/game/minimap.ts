import { ROAD_WIDTH, type MpHudState, type OnlineHudState, type TrafficMode } from './types';

export interface MinimapDrawParams {
  myX: number;
  myDistanceM: number;
  trafficMode: TrafficMode;
  mp: MpHudState;
}

export interface OnlineMinimapDrawParams {
  myX: number;
  myDistanceM: number;
  trafficMode: TrafficMode;
  online: OnlineHudState;
}

const RADAR_HALF_RANGE_M = 160; // +/- 160m around player

export function drawMultiplayerMinimap(canvas: HTMLCanvasElement, params: MinimapDrawParams): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const { myX, myDistanceM, trafficMode, mp } = params;
  const oppDist = mp.opponentDistanceM;
  const deltaM = oppDist - myDistanceM; // >0 means opponent is ahead

  const isDistanceMode = mp.config.mode === 'distance' && mp.targetDistanceM > 0;
  const progressStripW = isDistanceMode ? 12 : 0;
  const roadMarginX = 14;
  const roadLeft = roadMarginX;
  const roadRight = w - roadMarginX - progressStripW - (isDistanceMode ? 6 : 0);
  const roadW = roadRight - roadLeft;
  const padTop = 26;
  const padBottom = 18;
  const roadTop = padTop;
  const roadBottom = h - padBottom;
  const roadH = roadBottom - roadTop;

  // Road background (translucent glass style)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
  ctx.beginPath();
  ctx.roundRect(roadLeft, roadTop, roadW, roadH, 8);
  ctx.fill();

  // Road outer edge lines
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(roadLeft + 1, roadTop + 1, roadW - 2, roadH - 2);

  // Subtle scrolling lane dashes synced to player distance
  const dashOffsetPx = ((myDistanceM % 24) / 24) * 28;
  ctx.save();
  ctx.beginPath();
  ctx.rect(roadLeft, roadTop, roadW, roadH);
  ctx.clip();

  for (let lane = 1; lane < 4; lane++) {
    const lx = roadLeft + (lane / 4) * roadW;
    if (trafficMode === 'twoway' && lane === 2) {
      // Solid double yellow center divider
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(lx - 1.5, roadTop);
      ctx.lineTo(lx - 1.5, roadBottom);
      ctx.moveTo(lx + 1.5, roadTop);
      ctx.lineTo(lx + 1.5, roadBottom);
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 12]);
      ctx.lineDashOffset = -dashOffsetPx;
      ctx.beginPath();
      ctx.moveTo(lx, roadTop - 20);
      ctx.lineTo(lx, roadBottom + 20);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // Checkered finish line on radar when approaching target distance
  if (isDistanceMode) {
    const finishDelta = mp.targetDistanceM - myDistanceM;
    if (finishDelta >= -RADAR_HALF_RANGE_M && finishDelta <= RADAR_HALF_RANGE_M) {
      const fy = roadTop + roadH * 0.5 - (finishDelta / RADAR_HALF_RANGE_M) * (roadH * 0.44);
      const cell = 6;
      const cols = Math.ceil(roadW / cell);
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = c % 2 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.95)';
        ctx.fillRect(roadLeft + c * cell, fy - 3, cell, 3);
        ctx.fillStyle = c % 2 === 1 ? 'rgba(255,255,255,0.92)' : 'rgba(15,23,42,0.95)';
        ctx.fillRect(roadLeft + c * cell, fy, cell, 3);
      }
    }
  }
  ctx.restore();

  // Optional full-race vertical progress track on the right (Distance mode)
  if (isDistanceMode) {
    const px = w - 12;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.roundRect(px - 3, roadTop, 6, roadH, 3);
    ctx.fill();

    // Checkered cap at top
    ctx.fillStyle = '#fde047';
    ctx.fillRect(px - 5, roadTop - 2, 10, 4);

    for (const p of mp.players) {
      if (p.isSelf) continue;
      const pRatio = Math.max(0, Math.min(1, p.distanceM / mp.targetDistanceM));
      ctx.fillStyle = p.crashed ? '#ef4444' : p.role === 'host' ? '#facc15' : p.paintHex || '#f97316';
      ctx.beginPath();
      ctx.arc(px, roadBottom - pRatio * roadH, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    const myRatio = Math.max(0, Math.min(1, myDistanceM / mp.targetDistanceM));
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(px, roadBottom - myRatio * roadH, 4.8, 0, Math.PI * 2);
    ctx.fill();
  }

  const worldXToMapX = (x: number) => {
    const norm = Math.max(0, Math.min(1, (x + ROAD_WIDTH * 0.5) / ROAD_WIDTH));
    return roadLeft + 7 + norm * (roadW - 14);
  };

  const centerY = roadTop + roadH * 0.5;
  const maxOffsetY = roadH * 0.43;

  const drawKmTag = (mx: number, my: number, distM: number, color: string) => {
    const label = `${(Math.max(0, distM) / 1000).toFixed(1)}km`;
    const placeLeft = mx > roadLeft + roadW * 0.58;
    ctx.save();
    ctx.font = '800 9.5px monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = placeLeft ? 'right' : 'left';
    const tx = placeLeft ? mx - 9 : mx + 9;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(6, 12, 24, 0.92)';
    ctx.strokeText(label, tx, my);
    ctx.fillStyle = color;
    ctx.fillText(label, tx, my);
    ctx.restore();
  };

  // Draw all friend markers + (0.0km) readout beside each car
  const friends = mp.players.filter((p) => !p.isSelf);
  for (const p of friends) {
    const pDelta = p.distanceM - myDistanceM;
    const pClamped = Math.max(-RADAR_HALF_RANGE_M, Math.min(RADAR_HALF_RANGE_M, pDelta));
    const pMapX = worldXToMapX(p.x);
    const pMapY = centerY - (pClamped / RADAR_HALF_RANGE_M) * maxOffsetY;
    const offTop = pDelta > RADAR_HALF_RANGE_M;
    const offBottom = pDelta < -RADAR_HALF_RANGE_M;
    const color = p.crashed ? '#ef4444' : p.role === 'host' ? '#facc15' : p.paintHex || '#f97316';

    ctx.save();
    ctx.translate(pMapX, pMapY);
    if (offTop || offBottom) {
      ctx.fillStyle = color;
      ctx.beginPath();
      const dir = offTop ? -1 : 1;
      ctx.moveTo(0, dir * 8);
      ctx.lineTo(-5.5, -dir * 4);
      ctx.lineTo(5.5, -dir * 4);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.shadowColor = color;
      ctx.shadowBlur = 7;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, -7.5);
      ctx.lineTo(-5.5, 5.5);
      ctx.lineTo(0, 2.5);
      ctx.lineTo(5.5, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    drawKmTag(pMapX, pMapY, p.distanceM, p.crashed ? '#fca5a5' : p.role === 'host' ? '#fef08a' : '#f8fafc');
  }

  // Draw YOU marker (always centered vertically) + (0.0km) readout
  const myMapX = worldXToMapX(myX);
  ctx.save();
  ctx.translate(myMapX, centerY);
  ctx.shadowColor = '#38bdf8';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(-6.5, 6.5);
  ctx.lineTo(0, 3.5);
  ctx.lineTo(6.5, 6.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
  drawKmTag(myMapX, centerY, myDistanceM, '#7dd3fc');

  // Top header: rank / gap readout
  ctx.font = 'bold 10px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (friends.length > 1) {
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(`POS #${mp.myRank}/${mp.players.length}`, w * 0.5, 12);
  } else if (mp.opponentCrashed) {
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(`${mp.opponentName.slice(0, 6)} OUT`, w * 0.5, 12);
  } else {
    const sign = deltaM >= 0 ? '+' : '';
    const gapText = `${sign}${Math.round(deltaM)}m`;
    ctx.fillStyle = deltaM > 0 ? '#fdba74' : '#7dd3fc';
    ctx.fillText(deltaM > 0 ? `RIVAL ${gapText}` : `LEAD ${gapText.replace('-', '+')}`, w * 0.5, 12);
  }

  // Bottom legend
  ctx.font = 'bold 9px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#38bdf8';
  ctx.textAlign = 'left';
  ctx.fillText('● YOU', roadLeft, h - 8);
  ctx.fillStyle = '#facc15';
  ctx.textAlign = 'right';
  ctx.fillText(friends.length > 1 ? `${mp.players.length}P ROOM` : '● FRIEND', roadRight, h - 8);
}

export function drawOnlineMinimap(canvas: HTMLCanvasElement, params: OnlineMinimapDrawParams): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const { myX, myDistanceM, trafficMode, online } = params;
  const targetDist = Math.max(1, online.targetDistanceM);
  const roadLeft = 10;
  const roadRight = w - 28;
  const roadW = roadRight - roadLeft;
  const roadTop = 24;
  const roadBottom = h - 18;
  const roadH = roadBottom - roadTop;

  // Road background
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.beginPath();
  ctx.roundRect(roadLeft, roadTop, roadW, roadH, 8);
  ctx.fill();

  ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(roadLeft + 1, roadTop + 1, roadW - 2, roadH - 2);

  // Scrolling lane dashes
  const dashOffsetPx = ((myDistanceM % 24) / 24) * 28;
  ctx.save();
  ctx.beginPath();
  ctx.rect(roadLeft, roadTop, roadW, roadH);
  ctx.clip();

  for (let lane = 1; lane < 4; lane++) {
    const lx = roadLeft + (lane / 4) * roadW;
    if (trafficMode === 'twoway' && lane === 2) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(lx - 1.2, roadTop);
      ctx.lineTo(lx - 1.2, roadBottom);
      ctx.moveTo(lx + 1.2, roadTop);
      ctx.lineTo(lx + 1.2, roadBottom);
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([7, 11]);
      ctx.lineDashOffset = -dashOffsetPx;
      ctx.beginPath();
      ctx.moveTo(lx, roadTop - 20);
      ctx.lineTo(lx, roadBottom + 20);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // Checkered finish line near 20km
  const finishDelta = targetDist - myDistanceM;
  if (finishDelta >= -RADAR_HALF_RANGE_M && finishDelta <= RADAR_HALF_RANGE_M) {
    const fy = roadTop + roadH * 0.5 - (finishDelta / RADAR_HALF_RANGE_M) * (roadH * 0.44);
    const cell = 6;
    const cols = Math.ceil(roadW / cell);
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = c % 2 === 0 ? '#ffffff' : '#0f172a';
      ctx.fillRect(roadLeft + c * cell, fy - 3, cell, 3);
      ctx.fillStyle = c % 2 === 1 ? '#ffffff' : '#0f172a';
      ctx.fillRect(roadLeft + c * cell, fy, cell, 3);
    }
  }
  ctx.restore();

  // Full 20km vertical progress bar on the right
  const px = w - 12;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.roundRect(px - 3, roadTop, 6, roadH, 3);
  ctx.fill();
  ctx.fillStyle = '#fde047';
  ctx.fillRect(px - 5, roadTop - 2, 10, 4);

  const worldXToMapX = (x: number) => {
    const norm = Math.max(0, Math.min(1, (x + ROAD_WIDTH * 0.5) / ROAD_WIDTH));
    return roadLeft + 6 + norm * (roadW - 12);
  };
  const centerY = roadTop + roadH * 0.5;
  const maxOffsetY = roadH * 0.43;

  // Draw all rival dots on radar + progress bar
  for (const r of online.racers) {
    if (r.isSelf) continue;

    const pRatio = Math.max(0, Math.min(1, r.distanceM / targetDist));
    ctx.fillStyle = r.crashed ? '#ef4444' : r.paintHex;
    ctx.beginPath();
    ctx.arc(px, roadBottom - pRatio * roadH, 4, 0, Math.PI * 2);
    ctx.fill();

    const deltaM = r.distanceM - myDistanceM;
    const clamped = Math.max(-RADAR_HALF_RANGE_M, Math.min(RADAR_HALF_RANGE_M, deltaM));
    const rx = worldXToMapX(r.x);
    const ry = centerY - (clamped / RADAR_HALF_RANGE_M) * maxOffsetY;
    const offRange = Math.abs(deltaM) > RADAR_HALF_RANGE_M;

    ctx.fillStyle = r.crashed ? '#ef4444' : r.paintHex;
    ctx.globalAlpha = offRange ? 0.55 : 0.95;
    ctx.beginPath();
    ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = r.crashed ? '#fca5a5' : '#22c55e';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Draw YOU progress dot + radar chevron
  const myRatio = Math.max(0, Math.min(1, myDistanceM / targetDist));
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(px, roadBottom - myRatio * roadH, 4.8, 0, Math.PI * 2);
  ctx.fill();

  const myMapX = worldXToMapX(myX);
  ctx.save();
  ctx.translate(myMapX, centerY);
  ctx.shadowColor = '#38bdf8';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(0, -8.5);
  ctx.lineTo(-6, 6);
  ctx.lineTo(0, 3);
  ctx.lineTo(6, 6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();

  // Top header: Rank
  ctx.font = 'bold 10px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText(`POS #${online.myRank}/${online.totalRacers}`, w * 0.5, 12);

  // Bottom legend
  ctx.font = 'bold 8.5px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#38bdf8';
  ctx.textAlign = 'left';
  ctx.fillText('● YOU', roadLeft, h - 8);
  ctx.fillStyle = '#fb923c';
  ctx.textAlign = 'right';
  ctx.fillText('20 KM', roadRight, h - 8);
}
