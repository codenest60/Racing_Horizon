export interface LocationPinTagOptions {
  name: string;
  subtext?: string;
  accentHex?: string;
  isHost?: boolean;
  isSelf?: boolean;
  crashed?: boolean;
}

export const TAG_CANVAS_W = 320;
export const TAG_CANVAS_H = 128;

/**
 * Draws a crisp GPS location-pin (map marker) icon containing the player's name
 * for use as a 3D billboard sprite above cars in multiplayer modes only.
 */
export function drawLocationPinTag(
  ctx: CanvasRenderingContext2D,
  opts: LocationPinTagOptions
): void {
  const w = TAG_CANVAS_W;
  const h = TAG_CANVAS_H;
  ctx.clearRect(0, 0, w, h);

  const strokeColor = opts.crashed
    ? '#ef4444'
    : opts.isSelf
      ? '#38bdf8'
      : opts.isHost
        ? '#facc15'
        : opts.accentHex || '#22c55e';

  const bgFill = opts.crashed ? 'rgba(127, 29, 29, 0.28)' : 'rgba(10, 16, 28, 0.18)';

  // Outer pill + seamless downward location-pin pointer shape (compact & translucent so cars behind stay visible)
  const px = 30;
  const py = 12;
  const pw = w - 60; // 260
  const ph = 70;
  const r = 30;
  const tipX = w * 0.5;
  const tipY = 104;
  const neckHalf = 14;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(px + r, py);
  ctx.lineTo(px + pw - r, py);
  ctx.quadraticCurveTo(px + pw, py, px + pw, py + r);
  ctx.lineTo(px + pw, py + ph - r);
  ctx.quadraticCurveTo(px + pw, py + ph, px + pw - r, py + ph);
  ctx.lineTo(tipX + neckHalf, py + ph);
  ctx.quadraticCurveTo(tipX + 6, py + ph + 8, tipX, tipY);
  ctx.quadraticCurveTo(tipX - 6, py + ph + 8, tipX - neckHalf, py + ph);
  ctx.lineTo(px + r, py + ph);
  ctx.quadraticCurveTo(px, py + ph, px, py + ph - r);
  ctx.lineTo(px, py + r);
  ctx.quadraticCurveTo(px, py, px + r, py);
  ctx.closePath();

  ctx.fillStyle = bgFill;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // Left inner teardrop location-pin icon emblem
  const iconCx = px + 30;
  const iconCy = py + 31;
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = strokeColor;
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 3, 12, Math.PI * 0.82, Math.PI * 2.18, false);
  ctx.quadraticCurveTo(iconCx + 8, iconCy + 9, iconCx, iconCy + 17);
  ctx.quadraticCurveTo(iconCx - 8, iconCy + 9, iconCx - 10.2, iconCy + 3);
  ctx.closePath();
  ctx.fill();

  // Pin inner dot hole
  ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 3, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 3, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle map-pin anchor dot right beneath the pointer tip
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = strokeColor;
  ctx.beginPath();
  ctx.ellipse(tipX, tipY + 4, 8, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Player name + optional compact subtext with crisp shadow for readability over transparent fill
  const textCenterX = px + 50 + (pw - 60) * 0.5;
  const maxTextW = pw - 68;
  const cleanName = (opts.name || 'PLAYER').trim().toUpperCase().slice(0, 14);
  const hasSub = Boolean(opts.subtext && opts.subtext.trim());

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 1;

  ctx.font = '900 25px Inter, system-ui, -apple-system, sans-serif';
  let displayName = cleanName;
  while (displayName.length > 3 && ctx.measureText(displayName).width > maxTextW) {
    displayName = displayName.slice(0, -1);
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillText(displayName, textCenterX, hasSub ? py + 27 : py + ph * 0.5);

  if (hasSub && opts.subtext) {
    ctx.font = '800 16px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = opts.crashed ? '#fecaca' : opts.isHost ? '#fef08a' : '#bae6fd';
    ctx.fillText(opts.subtext, textCenterX, py + 51);
  }
  ctx.restore();
}
