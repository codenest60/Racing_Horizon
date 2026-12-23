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

  const bgFill = opts.crashed ? 'rgba(127, 29, 29, 0.92)' : 'rgba(10, 16, 28, 0.9)';

  // Outer pill + seamless downward location-pin pointer shape
  const px = 22;
  const py = 8;
  const pw = w - 44; // 276
  const ph = 78;
  const r = 34;
  const tipX = w * 0.5;
  const tipY = 114;
  const neckHalf = 18;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;

  ctx.beginPath();
  ctx.moveTo(px + r, py);
  ctx.lineTo(px + pw - r, py);
  ctx.quadraticCurveTo(px + pw, py, px + pw, py + r);
  ctx.lineTo(px + pw, py + ph - r);
  ctx.quadraticCurveTo(px + pw, py + ph, px + pw - r, py + ph);
  ctx.lineTo(tipX + neckHalf, py + ph);
  ctx.quadraticCurveTo(tipX + 8, py + ph + 10, tipX, tipY);
  ctx.quadraticCurveTo(tipX - 8, py + ph + 10, tipX - neckHalf, py + ph);
  ctx.lineTo(px + r, py + ph);
  ctx.quadraticCurveTo(px, py + ph, px, py + ph - r);
  ctx.lineTo(px, py + r);
  ctx.quadraticCurveTo(px, py, px + r, py);
  ctx.closePath();

  ctx.fillStyle = bgFill;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.restore();

  // Left inner teardrop location-pin icon emblem
  const iconCx = px + 36;
  const iconCy = py + 34;
  ctx.save();
  ctx.fillStyle = strokeColor;
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 4, 15, Math.PI * 0.82, Math.PI * 2.18, false);
  ctx.quadraticCurveTo(iconCx + 10, iconCy + 11, iconCx, iconCy + 21);
  ctx.quadraticCurveTo(iconCx - 10, iconCy + 11, iconCx - 12.6, iconCy + 4);
  ctx.closePath();
  ctx.fill();

  // Pin inner white dot hole
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 4, 6.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(iconCx, iconCy - 4, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Subtle glowing map-pin anchor dot right beneath the pointer tip
  ctx.save();
  ctx.fillStyle = strokeColor;
  ctx.beginPath();
  ctx.ellipse(tipX, tipY + 5, 11, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Player name (prominent) + optional compact subtext
  const textCenterX = px + 58 + (pw - 70) * 0.5;
  const maxTextW = pw - 78;
  const cleanName = (opts.name || 'PLAYER').trim().toUpperCase().slice(0, 14);
  const hasSub = Boolean(opts.subtext && opts.subtext.trim());

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = '900 28px Inter, system-ui, -apple-system, sans-serif';
  let displayName = cleanName;
  while (displayName.length > 3 && ctx.measureText(displayName).width > maxTextW) {
    displayName = displayName.slice(0, -1);
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillText(displayName, textCenterX, hasSub ? py + 31 : py + ph * 0.5);

  if (hasSub && opts.subtext) {
    ctx.font = '800 17px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = opts.crashed ? '#fecaca' : opts.isHost ? '#fef08a' : '#bae6fd';
    ctx.fillText(opts.subtext, textCenterX, py + 58);
  }

  // Tiny corner crown/star label for host? Already shown clearly via gold border + HOST subtext.
}
