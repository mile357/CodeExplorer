/**
 * Focused & cached-hover 3D cubic Bézier wire renderer.
 * Uses uniform `getPlaneTransform` so wires connect cleanly in both 2.5D stacked
 * mode and side-by-side Exposé mode.
 */

import { getPlaneTransform, projectPoint } from "./camera.js";
import { isNodeVisibleInView } from "./layout.js";

function evalCubicBezier3D(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
    z: uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z,
  };
}

function getAnchorPoint(placed, layout, zSpacing, camera) {
  const { node, rect } = placed;
  const { offsetX, offsetY, z } = getPlaneTransform(node.plane, zSpacing, camera);
  if (node.plane === 1 && !isNodeVisibleInView(node, layout.activeView)) {
    const tab = (layout.viewTabRects || []).find((t) => t.viewId === node.view);
    if (tab) return { x: tab.rect.cx + offsetX, y: tab.rect.cy + offsetY, z };
  }
  return { x: rect.cx + offsetX, y: rect.cy + offsetY, z };
}

function getDashPattern(edge) {
  if (edge.kind === "fetches" || edge.async) return [7, 5];
  if (edge.kind === "reads" || edge.kind === "styles") return [2.5, 4.5];
  return [];
}

export function drawConnectionWires(
  ctx,
  layout,
  visibleSet,
  zSpacing,
  camera,
  vw,
  vh,
  palette,
  focusState,
  animPhase,
  reducedMotion
) {
  const xray = focusState.xrayAmount || 0;
  const activeEdgeIds = focusState.connectedEdgeIds;
  if (!focusState.activeFocusId || !activeEdgeIds || activeEdgeIds.size === 0 || xray <= 0.02) {
    return;
  }

  const isHoverPreviewOnly = Boolean(focusState.isHoverOnly);
  const edgeHops = focusState.edgeHops || new Map();
  // Draw deeper transitive hops first so primary 1-hop wires stay crisp on top
  const activeEdges = layout.edges
    .filter((e) => activeEdgeIds.has(e.id))
    .sort((a, b) => (edgeHops.get(b.id) || 1) - (edgeHops.get(a.id) || 1));
  const rootPlaced = layout.placedNodes.get(focusState.activeFocusId);
  const highlightAmber = Boolean(rootPlaced && rootPlaced.fanOut.severity === "high");

  for (let idx = 0; idx < activeEdges.length; idx += 1) {
    const edge = activeEdges[idx];
    const hop = edgeHops.get(edge.id) || 1;
    const hopWeight = hop <= 1 ? 1.0 : hop === 2 ? 0.68 : 0.3;
    const src = layout.placedNodes.get(edge.from);
    const dst = layout.placedNodes.get(edge.to);
    if (!src || !dst) continue;
    if (!visibleSet.has(src.node.plane) || !visibleSet.has(dst.node.plane)) continue;

    const p0 = getAnchorPoint(src, layout, zSpacing, camera);
    const p3 = getAnchorPoint(dst, layout, zSpacing, camera);

    const sameZ = Math.abs(p3.z - p0.z) < 0.05;
    let p1;
    let p2;
    if (sameZ) {
      // Graceful curved ribbon in Exposé (works for horizontal, vertical, and diagonal 2x2 links)
      const dx = p3.x - p0.x;
      const dy = p3.y - p0.y;
      const dist = Math.hypot(dx, dy) || 1;
      const curve = Math.min(0.9, 0.28 + dist * 0.08);
      // Normal pointing gently upward/outward
      let nx = -dy / dist;
      let ny = dx / dist;
      if (ny > 0) { nx = -nx; ny = -ny; }
      p1 = { x: p0.x + dx * 0.34 + nx * curve, y: p0.y + dy * 0.34 + ny * curve, z: p0.z };
      p2 = { x: p0.x + dx * 0.66 + nx * curve, y: p0.y + dy * 0.66 + ny * curve, z: p3.z };
    } else {
      const dz = (p3.z - p0.z) * 0.45;
      p1 = { x: p0.x, y: p0.y, z: p0.z + dz };
      p2 = { x: p3.x, y: p3.y, z: p3.z - dz };
    }

    const steps = 28;
    const pts = [];
    for (let s = 0; s <= steps; s += 1) {
      const pt = evalCubicBezier3D(p0, p1, p2, p3, s / steps);
      pts.push(projectPoint(pt.x, pt.y, pt.z, camera, vw, vh));
    }

    const wireColor = highlightAmber ? palette.warnAmber : palette.planeColors[dst.node.plane];
    const dash = getDashPattern(edge);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (let s = 1; s < pts.length; s += 1) {
      ctx.lineTo(pts[s].sx, pts[s].sy);
    }

    ctx.strokeStyle = wireColor;
    ctx.lineCap = "round";
    ctx.setLineDash(dash);

    if (hop <= 2) {
      ctx.globalAlpha = (isHoverPreviewOnly ? 0.18 : palette.isLight ? 0.2 : 0.26) * hopWeight * xray;
      ctx.lineWidth = (isHoverPreviewOnly ? 4.0 : 5.4) * (hop === 1 ? 1 : 0.8);
      ctx.stroke();
    }

    ctx.globalAlpha = (isHoverPreviewOnly ? 0.78 : 0.95) * hopWeight * xray;
    ctx.lineWidth = (isHoverPreviewOnly ? 1.6 : 2.1) * (hop === 1 ? 1 : hop === 2 ? 0.82 : 0.6);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!isHoverPreviewOnly && !reducedMotion && hop <= 2) {
      const pulseT = (animPhase * 0.45 + idx * 0.15) % 1;
      const pulsePt3D = evalCubicBezier3D(p0, p1, p2, p3, pulseT);
      const pulse = projectPoint(pulsePt3D.x, pulsePt3D.y, pulsePt3D.z, camera, vw, vh);
      ctx.beginPath();
      ctx.arc(pulse.sx, pulse.sy, hop === 1 ? 3.4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.isLight ? wireColor : "#ffffff";
      ctx.shadowColor = wireColor;
      ctx.shadowBlur = hop === 1 ? 11 : 6;
      ctx.globalAlpha = 0.92 * hopWeight * xray;
      ctx.fill();
    }
    ctx.restore();
  }
}
