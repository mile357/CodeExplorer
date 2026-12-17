/**
 * Clean Cyberpunk 2.5D Canvas Engine.
 * Supports unified Hover + Selection X-Ray transparency (clearing Plane 1's slab
 * so downstream modules shine crisply through) and uniform Exposé side-by-side layout.
 */

import { getPlanesSortedBackToFront, isFrontFlatMode, projectPoint } from "./camera.js";
import { PLANE_HEIGHT, PLANE_WIDTH, getShortFileName } from "./layout.js";
import { PLANE_DEFINITIONS } from "./schema.js";
import { drawPlane1Wireframe } from "./wireframe.js";
import { drawConnectionWires } from "./wires.js";

const PLANE_BY_ID = new Map(PLANE_DEFINITIONS.map((p) => [p.id, p]));
const lerp = (a, b, t) => a + (b - a) * t;

export function readThemePalette() {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const styles = getComputedStyle(document.documentElement);
  const token = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;

  return {
    isLight,
    bgVoid: token("--bg-void", isLight ? "#f3f6fc" : "#060911"),
    textPrimary: token("--text-primary", isLight ? "#0b1324" : "#ecf3ff"),
    textSecondary: token("--text-secondary", isLight ? "#334463" : "#a8b8d8"),
    textMuted: token("--text-muted", isLight ? "#4e6080" : "#8296b8"),
    warnAmber: token("--warn-amber", isLight ? "#9a4d00" : "#fbbf24"),
    planeColors: {
      1: token("--plane-1", isLight ? "#0e7490" : "#22d3ee"),
      2: token("--plane-2", isLight ? "#4338ca" : "#93a3ff"),
      3: token("--plane-3", isLight ? "#047857" : "#34d399"),
      4: token("--plane-4", isLight ? "#7e22ce" : "#d19bff"),
    },
  };
}

function drawQuad(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].sx, pts[0].sy);
  for (let i = 1; i < 4; i += 1) ctx.lineTo(pts[i].sx, pts[i].sy);
  ctx.closePath();
}

function projectRect(x, y, w, h, ox, oy, z, camera, vw, vh) {
  return [
    projectPoint(x + ox, y + oy, z, camera, vw, vh),
    projectPoint(x + w + ox, y + oy, z, camera, vw, vh),
    projectPoint(x + w + ox, y + h + oy, z, camera, vw, vh),
    projectPoint(x + ox, y + h + oy, z, camera, vw, vh),
  ];
}

function drawBackdrop(ctx, vw, vh, palette) {
  ctx.fillStyle = palette.bgVoid;
  ctx.fillRect(0, 0, vw, vh);

  const grad = ctx.createRadialGradient(
    vw * 0.5,
    vh * 0.48,
    Math.min(vw, vh) * 0.08,
    vw * 0.5,
    vh * 0.5,
    Math.max(vw, vh) * 0.72
  );
  if (palette.isLight) {
    grad.addColorStop(0, "rgba(14, 116, 144, 0.07)");
    grad.addColorStop(1, "rgba(243, 246, 252, 0)");
  } else {
    grad.addColorStop(0, "rgba(34, 211, 238, 0.08)");
    grad.addColorStop(0.55, "rgba(129, 140, 248, 0.03)");
    grad.addColorStop(1, "rgba(6, 9, 17, 0)");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, vw, vh);

  ctx.fillStyle = palette.isLight ? "rgba(15, 23, 42, 0.07)" : "rgba(148, 163, 184, 0.11)";
  const step = 36;
  for (let gx = (vw % step) * 0.5; gx < vw; gx += step) {
    for (let gy = (vh % step) * 0.5; gy < vh; gy += step) {
      ctx.fillRect(gx, gy, 1.2, 1.2);
    }
  }
}

function drawCornerBrackets(ctx, x, y, w, h, ox, oy, z, camera, vw, vh, color, alpha) {
  const tick = 0.24;
  const corners = [
    [[x, y + tick], [x, y], [x + tick, y]],
    [[x + w - tick, y], [x + w, y], [x + w, y + tick]],
    [[x + w, y + h - tick], [x + w, y + h], [x + w - tick, y + h]],
    [[x + tick, y + h], [x, y + h], [x, y + h - tick]],
  ];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1.8;
  for (const pts of corners) {
    const p0 = projectPoint(pts[0][0] + ox, pts[0][1] + oy, z, camera, vw, vh);
    const p1 = projectPoint(pts[1][0] + ox, pts[1][1] + oy, z, camera, vw, vh);
    const p2 = projectPoint(pts[2][0] + ox, pts[2][1] + oy, z, camera, vw, vh);
    ctx.beginPath();
    ctx.moveTo(p0.sx, p0.sy);
    ctx.lineTo(p1.sx, p1.sy);
    ctx.lineTo(p2.sx, p2.sy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPlaneSurface(ctx, layout, planeId, ox, oy, z, nodeCount, camera, vw, vh, palette, xray, planeAlpha) {
  const halfW = PLANE_WIDTH / 2;
  const halfH = PLANE_HEIGHT / 2;
  const color = palette.planeColors[planeId];
  const planeDef = PLANE_BY_ID.get(planeId);
  const stackedXray = xray * (1 - (camera.expose || 0));

  // Clear Plane 1 glass dramatically during stacked X-Ray so downstream nodes shine cleanly through
  const targetSlab = planeId === 1 ? 0.16 : 0.44;
  const slabAlpha = lerp(0.94, targetSlab, stackedXray) * planeAlpha;

  const corners = projectRect(-halfW, -halfH, PLANE_WIDTH, PLANE_HEIGHT, ox, oy, z, camera, vw, vh);

  ctx.save();
  drawQuad(ctx, corners);
  ctx.fillStyle = palette.isLight ? "rgba(255, 255, 255, 0.8)" : "rgba(12, 18, 32, 0.76)";
  ctx.globalAlpha = slabAlpha;
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.globalAlpha = lerp(0.48, planeId === 1 ? 0.28 : 0.36, stackedXray) * planeAlpha;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.globalAlpha = lerp(palette.isLight ? 0.06 : 0.065, 0.025, stackedXray) * planeAlpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.75;
  for (let i = 1; i < 8; i += 1) {
    const gx = -halfW + (PLANE_WIDTH * i) / 8 + ox;
    const a = projectPoint(gx, -halfH + oy, z, camera, vw, vh);
    const b = projectPoint(gx, halfH + oy, z, camera, vw, vh);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  for (let j = 1; j < 5; j += 1) {
    const gy = -halfH + (PLANE_HEIGHT * j) / 5 + oy;
    const a = projectPoint(-halfW + ox, gy, z, camera, vw, vh);
    const b = projectPoint(halfW + ox, gy, z, camera, vw, vh);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }

  if (planeId === 4 && layout.hasPlane4BoundarySplit) {
    const sx = layout.plane4SplitX + ox;
    const top = projectPoint(sx, -halfH + 0.44 + oy, z, camera, vw, vh);
    const bot = projectPoint(sx, halfH - 0.16 + oy, z, camera, vw, vh);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.48 * planeAlpha;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(top.sx, top.sy);
    ctx.lineTo(bot.sx, bot.sy);
    ctx.stroke();
    ctx.setLineDash([]);

    const leftLbl = projectPoint(-halfW + 0.24 + ox, -halfH + 0.5 + oy, z, camera, vw, vh);
    const rightLbl = projectPoint(sx + 0.18, -halfH + 0.5 + oy, z, camera, vw, vh);
    const subFs = Math.max(7.5, Math.min(10, leftLbl.scale * 0.095));
    ctx.font = `700 ${subFs.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = palette.textMuted;
    ctx.globalAlpha = 0.8 * planeAlpha;
    ctx.textBaseline = "middle";
    ctx.fillText("IN-BROWSER", leftLbl.sx, leftLbl.sy);
    ctx.fillText("API BOUNDARY", rightLbl.sx, rightLbl.sy);
  }
  ctx.restore();

  drawCornerBrackets(ctx, -halfW, -halfH, PLANE_WIDTH, PLANE_HEIGHT, ox, oy, z, camera, vw, vh, color, lerp(0.85, 0.48, stackedXray) * planeAlpha);

  const labelPt = projectPoint(-halfW + 0.18 + ox, -halfH + 0.2 + oy, z, camera, vw, vh);
  const fontSize = Math.max(9, Math.min(13, labelPt.scale * 0.135));
  ctx.save();
  ctx.font = `700 ${fontSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillStyle = color;
  ctx.globalAlpha = lerp(0.96, 0.72, stackedXray) * planeAlpha;
  ctx.textBaseline = "middle";
  ctx.fillText(`${planeDef.code} // ${planeDef.label.toUpperCase()} (${nodeCount})`, labelPt.sx, labelPt.sy);
  ctx.restore();
}

function truncateLabel(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

function drawCodeNodePlate(ctx, placed, ox, oy, z, camera, vw, vh, palette, focusState, animPhase, planeAlpha) {
  const { node, rect, fanOut } = placed;
  const planeColor = palette.planeColors[node.plane];
  const isHighFanOut = fanOut.severity === "high";
  const isOrphan = fanOut.isOrphan;
  const isStore = node.kind === "store";
  const accentColor = isHighFanOut ? palette.warnAmber : isOrphan ? palette.textMuted : planeColor;

  const isSelected = focusState.selectedId === node.id;
  const isHovered = focusState.hoveredId === node.id;
  const xray = focusState.xrayAmount || 0;
  const hasActiveXray = xray > 0.02 && Boolean(focusState.activeFocusId);
  const isConnected = !hasActiveXray || focusState.connectedNodeIds.has(node.id);
  const isSpotlightTarget = hasActiveXray && isConnected;

  const baseAlpha = isOrphan && !isSelected && !isHovered ? 0.62 : 1.0;
  const alpha = (isConnected ? 1.0 : lerp(baseAlpha, 0.13, xray)) * planeAlpha;

  const quad = projectRect(rect.x, rect.y, rect.w, rect.h, ox, oy, z, camera, vw, vh);
  const center = projectPoint(rect.cx + ox, rect.cy + oy, z, camera, vw, vh);

  ctx.save();
  ctx.globalAlpha = alpha;
  drawQuad(ctx, quad);

  if (palette.isLight) {
    ctx.fillStyle = isHighFanOut
      ? "rgba(255, 247, 230, 0.96)"
      : isSpotlightTarget
        ? "rgba(234, 244, 255, 0.98)"
        : "rgba(248, 250, 254, 0.92)";
  } else {
    ctx.fillStyle = isHighFanOut
      ? "rgba(45, 30, 8, 0.92)"
      : isStore
        ? "rgba(12, 34, 38, 0.94)"
        : isSelected || isSpotlightTarget
          ? "rgba(22, 36, 62, 0.98)"
          : "rgba(17, 26, 45, 0.88)";
  }
  ctx.fill();

  if ((isSelected || isHovered || isSpotlightTarget || (isHighFanOut && !hasActiveXray)) && !palette.isLight && planeAlpha > 0.5) {
    ctx.shadowColor = accentColor;
    ctx.shadowBlur = isSelected ? 18 : isHovered || isSpotlightTarget ? 14 : 8 + Math.sin(animPhase * 2.5) * 3;
  }

  if (isOrphan) ctx.setLineDash([5, 4]);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = isSelected ? 2.4 : isHovered || isSpotlightTarget ? 2.0 : isHighFanOut || isStore ? 1.65 : 1.1;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;

  if (!isOrphan) {
    const barQuad = projectRect(rect.x, rect.y, Math.min(0.065, rect.w * 0.12), rect.h, ox, oy, z, camera, vw, vh);
    drawQuad(ctx, barQuad);
    ctx.fillStyle = accentColor;
    ctx.fill();
  }

  const approxPixelW = Math.hypot(quad[1].sx - quad[0].sx, quad[1].sy - quad[0].sy);
  const approxPixelH = Math.hypot(quad[3].sx - quad[0].sx, quad[3].sy - quad[0].sy);

  if (approxPixelW > 36 && approxPixelH > 16) {
    const labelSize = Math.max(8.5, Math.min(12.5, center.scale * 0.12));
    ctx.font = `600 ${labelSize.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(truncateLabel(ctx, node.label, approxPixelW - 14), center.sx, center.sy - (approxPixelH > 28 ? 5 : 0));

    if (approxPixelH > 28) {
      const subSize = Math.max(7.5, Math.min(10, labelSize * 0.8));
      ctx.font = `600 ${subSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = isHighFanOut ? palette.warnAmber : isStore ? planeColor : palette.textMuted;
      const fname = getShortFileName(node.filePath);
      const meta = isOrphan ? `UNUSED · ${fname}` : isHighFanOut ? `▲ ${fanOut.touchedFiles}f · ${fname}` : isStore ? `STORE · ${fname}` : fname;
      ctx.fillText(truncateLabel(ctx, meta, approxPixelW - 12), center.sx, center.sy + 8);
    }
  }
  ctx.restore();
}

export function renderScene(ctx, vw, vh, layout, visiblePlanes, zSpacing, camera, focusState, palette, animPhase, reducedMotion) {
  drawBackdrop(ctx, vw, vh, palette);
  if (!layout) return;

  const hasSelected = Boolean(focusState.selectedId);
  const frontFlat = isFrontFlatMode(camera) && !hasSelected;
  const effectiveFocus = frontFlat ? { ...focusState, xrayAmount: 0, activeFocusId: null } : focusState;
  const visibleSet = new Set(visiblePlanes);
  const sorted = getPlanesSortedBackToFront(visiblePlanes, zSpacing, camera);

  for (const { planeId, offsetX, offsetY, z } of sorted) {
    const planeNodes = layout.nodesByPlane.get(planeId) || [];
    const planeAlpha = frontFlat && planeId > 1 ? 0.08 : 1.0;

    drawPlaneSurface(ctx, layout, planeId, offsetX, offsetY, z, planeNodes.length, camera, vw, vh, palette, effectiveFocus.xrayAmount || 0, planeAlpha);

    if (planeId === 1) {
      drawPlane1Wireframe(ctx, layout, offsetX, offsetY, z, camera, vw, vh, palette, effectiveFocus, animPhase);
    } else {
      for (const node of planeNodes) {
        const placed = layout.placedNodes.get(node.id);
        if (placed) {
          drawCodeNodePlate(ctx, placed, offsetX, offsetY, z, camera, vw, vh, palette, effectiveFocus, animPhase, planeAlpha);
        }
      }
    }
  }

  if (!frontFlat) {
    drawConnectionWires(ctx, layout, visibleSet, zSpacing, camera, vw, vh, palette, effectiveFocus, animPhase, reducedMotion);
  }
}
