/**
 * 2D Orthographic Cubic Bézier Wire Renderer.
 * Draws left-to-right flow ribbons, graceful return arcs for backward or
 * same-column links, stroke grammar, hop-1 step pills, Thread data labels,
 * and animated photon pulses.
 */

import { worldToScreen } from "./camera.js";
import { isNodeVisibleInView } from "./layout.js";

function evalBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    sx: uuu * p0.sx + 3 * uu * t * p1.sx + 3 * u * tt * p2.sx + ttt * p3.sx,
    sy: uuu * p0.sy + 3 * uu * t * p1.sy + 3 * u * tt * p2.sy + ttt * p3.sy,
  };
}

function splitBezier(p0, p1, p2, p3, t) {
  const mix = (a, b) => ({ sx: a.sx + (b.sx - a.sx) * t, sy: a.sy + (b.sy - a.sy) * t });
  const a = mix(p0, p1), b = mix(p1, p2), c = mix(p2, p3);
  const d = mix(a, b), e = mix(b, c);
  return { p0, p1: a, p2: d, p3: mix(d, e) };
}

function getDashPattern(edge) {
  if (edge.kind === "fetches" || edge.async) return [7, 5];
  if (edge.kind === "reads" || edge.kind === "styles") return [2.5, 4.5];
  return [];
}

function getNodeAnchors(placed, layout) {
  const { node, rect } = placed;
  if (node.plane === 1 && !isNodeVisibleInView(node, layout.activeView)) {
    const tab = (layout.viewTabRects || []).find((t) => t.viewId === node.view);
    if (tab) {
      return {
        left: { x: tab.rect.x, y: tab.rect.cy },
        right: { x: tab.rect.x + tab.rect.w, y: tab.rect.cy },
        rect: tab.rect,
      };
    }
  }
  return {
    left: placed.anchorLeft || { x: rect.x, y: rect.cy },
    right: placed.anchorRight || { x: rect.x + rect.w, y: rect.cy },
    rect,
  };
}

function computeControlPoints(srcA, dstA, srcFile, dstFile) {
  const dxForward = dstA.left.x - srcA.right.x;
  if (dxForward > 22) {
    const bend = Math.max(44, Math.min(220, dxForward * 0.46));
    return {
      p0: srcA.right,
      p1: { x: srcA.right.x + bend, y: srcA.right.y },
      p2: { x: dstA.left.x - bend, y: dstA.left.y },
      p3: dstA.left,
    };
  }

  // Same-file or same-column vertical link: bow cleanly out the right side
  const sameColumn = Math.abs(srcA.rect.x - dstA.rect.x) <= 64;
  if (sameColumn || (srcFile && srcFile === dstFile)) {
    const dy = dstA.right.y - srcA.right.y;
    const bow = Math.max(42, Math.min(110, 44 + Math.abs(dy) * 0.16));
    return {
      p0: srcA.right,
      p1: { x: srcA.right.x + bow, y: srcA.right.y },
      p2: { x: dstA.right.x + bow, y: dstA.right.y },
      p3: dstA.right,
    };
  }

  // Backward cross-column link (e.g. SyncToolbar -> ui:sync-status): graceful upper/lower return arc
  const p0 = srcA.left;
  const p3 = dstA.right;
  const dist = Math.abs(p0.x - p3.x);
  const arcSign = (p0.y + p3.y) * 0.5 > 260 ? 1 : -1;
  const lift = Math.min(130, 52 + dist * 0.14) * arcSign;
  const ctrlY = (arcSign < 0 ? Math.min(p0.y, p3.y) : Math.max(p0.y, p3.y)) + lift;
  return {
    p0,
    p1: { x: p0.x - Math.max(44, dist * 0.25), y: ctrlY },
    p2: { x: p3.x + Math.max(44, dist * 0.25), y: ctrlY },
    p3,
  };
}

function drawPill(ctx, cx, cy, text, bgColor, borderColor, textColor, isCircle = false) {
  ctx.save();
  ctx.font = `700 9.5px "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (isCircle) {
    ctx.beginPath();
    ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = textColor;
    ctx.fillText(text, cx, cy + 0.5);
    ctx.restore();
    return;
  }
  const clipped = text.length > 22 ? `${text.slice(0, 21)}…` : text;
  const w = ctx.measureText(clipped).width + 12;
  const h = 17;
  const x = cx - w * 0.5;
  const y = cy - h * 0.5;
  const r = 5;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.fillText(clipped, cx, cy + 0.5);
  ctx.restore();
}

function isRootHighCoupling(layout, focusState) {
  if (focusState?.activeFocusId) {
    return layout.placedNodes?.get(focusState.activeFocusId)?.fanOut?.severity === "high";
  }
  if (focusState?.activeFilePath) {
    const file = layout.atlasModel?.filesByPath?.get(focusState.activeFilePath);
    if (file) return file.fanOutSeverity === "high";
    const card = (layout.fileCards || []).find((c) => c.file?.path === focusState.activeFilePath);
    return card?.file?.fanOutSeverity === "high";
  }
  return false;
}

export function drawConnectionWires(ctx, layout, camera, vw, vh, palette, focusState, animPhase, reducedMotion) {
  const activeEdgeIds = focusState?.connectedEdgeIds;
  const hasFocus = Boolean(focusState?.activeFocusId || focusState?.activeFilePath);
  if (!layout || !hasFocus || !activeEdgeIds || activeEdgeIds.size === 0) return;

  const isHoverOnly = Boolean(focusState.isHoverOnly);
  const edgeHops = focusState.edgeHops || new Map();
  const activeEdges = (layout.edges || [])
    .filter((e) => activeEdgeIds.has(e.id))
    .sort((a, b) => (edgeHops.get(b.id) || 1) - (edgeHops.get(a.id) || 1));

  const highlightAmber = isRootHighCoupling(layout, focusState);
  const pillBg = palette.surfaceHud || (palette.isLight ? "#ffffff" : "#0c1220");
  const wireProgress = focusState?.wireProgress;
  let stepSeq = 0;

  for (let idx = 0; idx < activeEdges.length; idx += 1) {
    const edge = activeEdges[idx];
    const reveal = wireProgress && wireProgress.has(edge.id) ? wireProgress.get(edge.id) : 1;
    if (reveal <= 0.01) continue;
    const hop = edgeHops.get(edge.id) || 1;
    const hopWeight = hop <= 1 ? 1.0 : hop === 2 ? 0.68 : 0.34;
    const src = layout.placedNodes?.get(edge.from);
    const dst = layout.placedNodes?.get(edge.to);
    if (!src || !dst) continue;

    const srcA = getNodeAnchors(src, layout);
    const dstA = getNodeAnchors(dst, layout);
    const bez = computeControlPoints(srcA, dstA, src.filePath, dst.filePath);
    const s0 = worldToScreen(bez.p0.x, bez.p0.y, camera, vw, vh);
    const s1 = worldToScreen(bez.p1.x, bez.p1.y, camera, vw, vh);
    const s2 = worldToScreen(bez.p2.x, bez.p2.y, camera, vw, vh);
    const s3 = worldToScreen(bez.p3.x, bez.p3.y, camera, vw, vh);
    const drawn = reveal < 0.999 ? splitBezier(s0, s1, s2, s3, reveal) : { p0: s0, p1: s1, p2: s2, p3: s3 };

    const wireColor = highlightAmber
      ? palette.warnAmber
      : palette.planeColors[dst.node.plane] || palette.planeColors[3];
    const dash = getDashPattern(edge);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(drawn.p0.sx, drawn.p0.sy);
    ctx.bezierCurveTo(drawn.p1.sx, drawn.p1.sy, drawn.p2.sx, drawn.p2.sy, drawn.p3.sx, drawn.p3.sy);
    ctx.strokeStyle = wireColor;
    ctx.lineCap = "round";
    ctx.setLineDash(dash);

    if (hop <= 2) {
      ctx.globalAlpha = (isHoverOnly ? 0.16 : palette.isLight ? 0.18 : 0.25) * hopWeight;
      ctx.lineWidth = (isHoverOnly ? 4.0 : 5.2) * (hop === 1 ? 1 : 0.8);
      ctx.stroke();
    }

    ctx.globalAlpha = (isHoverOnly ? 0.78 : 0.94) * hopWeight;
    ctx.lineWidth = (isHoverOnly ? 1.6 : 2.1) * (hop === 1 ? 1 : hop === 2 ? 0.84 : 0.65);
    ctx.stroke();
    ctx.setLineDash([]);

    if (reveal < 0.98) {
      ctx.beginPath();
      ctx.arc(drawn.p3.sx, drawn.p3.sy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = palette.isLight ? wireColor : "#ffffff";
      ctx.shadowColor = wireColor;
      ctx.shadowBlur = 10;
      ctx.globalAlpha = 0.95 * hopWeight;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    const pillAlpha = Math.max(0, Math.min(1, (reveal - 0.6) / 0.4));
    if (!isHoverOnly && pillAlpha > 0.05 && hop === 1 && focusState.activeFocusId && edge.from === focusState.activeFocusId) {
      stepSeq += 1;
      const stepPt = evalBezier(s0, s1, s2, s3, 0.24);
      const stepLabel = String(edge.order ?? stepSeq);
      ctx.globalAlpha = pillAlpha;
      drawPill(ctx, stepPt.sx, stepPt.sy, stepLabel, pillBg, wireColor, palette.textPrimary, true);
    }

    if (!isHoverOnly && pillAlpha > 0.05 && edge.dataLabel && (hop === 1 || (hop === 2 && activeEdges.length <= 8))) {
      const lblPt = evalBezier(s0, s1, s2, s3, hop === 1 ? 0.62 : 0.5);
      ctx.globalAlpha = pillAlpha;
      drawPill(ctx, lblPt.sx, lblPt.sy, edge.dataLabel, pillBg, wireColor, palette.textSecondary, false);
    }

    if (!isHoverOnly && !reducedMotion && reveal >= 0.98 && hop <= 2) {
      const pulseT = (animPhase * 0.45 + idx * 0.15) % 1;
      const pulse = evalBezier(s0, s1, s2, s3, pulseT);
      ctx.beginPath();
      ctx.arc(pulse.sx, pulse.sy, hop === 1 ? 3.3 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.isLight ? wireColor : "#ffffff";
      ctx.shadowColor = wireColor;
      ctx.shadowBlur = hop === 1 ? 10 : 6;
      ctx.globalAlpha = 0.92 * hopWeight;
      ctx.fill();
    }
    ctx.restore();
  }
}
