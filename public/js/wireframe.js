/**
 * Practical, data-driven Plane 1 UI Wireframe renderer.
 * Supports uniform `(offsetX, z)` plane transforms (2.5D + Exposé) and smooth
 * Hover/Selection X-Ray dimming so downstream layers shine crisply through Plane 1.
 */

import { projectPoint } from "./camera.js";
import { PLANE_HEIGHT, PLANE_WIDTH, isNodeVisibleInView } from "./layout.js";

const lerp = (a, b, t) => a + (b - a) * t;

function drawQuad(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].sx, pts[0].sy);
  for (let i = 1; i < 4; i += 1) ctx.lineTo(pts[i].sx, pts[i].sy);
  ctx.closePath();
}

function projRect(x, y, w, h, ox, oy, z, camera, vw, vh) {
  return [
    projectPoint(x + ox, y + oy, z, camera, vw, vh),
    projectPoint(x + w + ox, y + oy, z, camera, vw, vh),
    projectPoint(x + w + ox, y + h + oy, z, camera, vw, vh),
    projectPoint(x + ox, y + h + oy, z, camera, vw, vh),
  ];
}

function clipText(ctx, text, maxW) {
  if (maxW <= 12) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out}…`;
}

function drawAppShellChrome(ctx, layout, ox, oy, z, camera, vw, vh, palette, xray) {
  const halfW = PLANE_WIDTH / 2;
  const halfH = PLANE_HEIGHT / 2;
  const cyan = palette.planeColors[1];
  const shell = layout.uiShell;
  const stackedXray = xray * (1 - (camera.expose || 0));

  const barY = -halfH + 0.36 + oy;
  const left = projectPoint(-halfW + 0.14 + ox, barY, z, camera, vw, vh);
  const right = projectPoint(halfW - 0.14 + ox, barY, z, camera, vw, vh);
  ctx.save();
  ctx.globalAlpha = lerp(0.35, 0.1, stackedXray);
  ctx.strokeStyle = cyan;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left.sx, left.sy);
  ctx.lineTo(right.sx, right.sy);
  ctx.stroke();

  if (shell?.url) {
    const headerW = Math.hypot(right.sx - left.sx, right.sy - left.sy);
    if (headerW > 260) {
      const urlPt = projectPoint(halfW - 0.18 + ox, -halfH + 0.2 + oy, z, camera, vw, vh);
      const fs = Math.max(8, Math.min(10.5, urlPt.scale * 0.1));
      ctx.font = `500 ${fs.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = palette.textMuted;
      ctx.globalAlpha = lerp(0.76, 0.16, stackedXray);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(clipText(ctx, shell.url, headerW * 0.42), urlPt.sx, urlPt.sy);
    }
  }

  if (shell) {
    const topbar = layout.viewportToPlaneRect({ x: 64, y: 58, w: 1072, h: 100 });
    drawQuad(ctx, projRect(topbar.x, topbar.y, topbar.w, topbar.h, ox, oy, z, camera, vw, vh));
    ctx.fillStyle = palette.isLight ? "rgba(234, 240, 250, 0.72)" : "rgba(17, 26, 45, 0.72)";
    ctx.globalAlpha = lerp(0.88, 0.1, stackedXray);
    ctx.fill();
    ctx.strokeStyle = cyan;
    ctx.globalAlpha = lerp(0.38, 0.12, stackedXray);
    ctx.lineWidth = 1;
    ctx.stroke();

    if (shell.brand) {
      const brandPt = projectPoint(topbar.x + 0.18 + ox, topbar.cy + oy, z, camera, vw, vh);
      const fs = Math.max(9.5, Math.min(14, brandPt.scale * 0.14));
      ctx.font = `700 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
      ctx.fillStyle = cyan;
      ctx.globalAlpha = lerp(0.96, 0.16, stackedXray);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(shell.brand, brandPt.sx, brandPt.sy);
    }

    const inlineBtns = (layout.nodesByPlane.get(1) || []).filter(
      (n) => isNodeVisibleInView(n, layout.activeView) && n.uiMeta?.widget === "inline-btn"
    );
    if (inlineBtns.length > 0 && shell.brand === "PulseDeck") {
      const rows = [
        { y: 304, title: "Wire up 2.5D layer planes", done: true, buttons: ["Undo", "Delete"] },
        { y: 404, title: "Trace high fan-out sync button", done: false, buttons: null },
      ];
      for (const row of rows) {
        const rr = layout.viewportToPlaneRect({ x: 94, y: row.y, w: 1012, h: 86 });
        drawQuad(ctx, projRect(rr.x, rr.y, rr.w, rr.h, ox, oy, z, camera, vw, vh));
        ctx.fillStyle = palette.isLight ? "rgba(248, 250, 254, 0.8)" : "rgba(16, 24, 42, 0.78)";
        ctx.globalAlpha = lerp(0.86, 0.08, stackedXray);
        ctx.fill();
        ctx.strokeStyle = palette.isLight ? "rgba(148, 163, 184, 0.55)" : "rgba(71, 95, 138, 0.55)";
        ctx.globalAlpha = lerp(0.8, 0.12, stackedXray);
        ctx.lineWidth = 1;
        ctx.stroke();

        const tPt = projectPoint(rr.x + 0.18 + ox, rr.cy + oy, z, camera, vw, vh);
        const fs = Math.max(8.5, Math.min(12.5, tPt.scale * 0.12));
        ctx.font = `500 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
        ctx.fillStyle = row.done ? palette.textMuted : palette.textPrimary;
        ctx.globalAlpha = lerp(row.done ? 0.65 : 0.92, 0.12, stackedXray);
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(row.done ? `✓ ${row.title}` : `○ ${row.title}`, tPt.sx, tPt.sy);

        if (row.buttons) {
          const bRects = [
            layout.viewportToPlaneRect({ x: 790, y: row.y + 16, w: 136, h: 54 }),
            layout.viewportToPlaneRect({ x: 944, y: row.y + 16, w: 144, h: 54 }),
          ];
          row.buttons.forEach((bText, idx) => {
            const br = bRects[idx];
            drawQuad(ctx, projRect(br.x, br.y, br.w, br.h, ox, oy, z, camera, vw, vh));
            ctx.strokeStyle = palette.textMuted;
            ctx.globalAlpha = lerp(0.34, 0.07, stackedXray);
            ctx.stroke();
            const c = projectPoint(br.cx + ox, br.cy + oy, z, camera, vw, vh);
            ctx.fillStyle = palette.textMuted;
            ctx.textAlign = "center";
            ctx.font = `600 ${Math.max(8, fs * 0.85).toFixed(1)}px "Inter", system-ui, sans-serif`;
            ctx.fillText(bText, c.sx, c.sy);
          });
        }
      }
    }

    const otherViews = (shell.views || []).filter((v) => v.id !== layout.activeView);
    if (otherViews.length > 0) {
      const cuePt = projectPoint(ox, halfH - 0.16 + oy, z, camera, vw, vh);
      ctx.font = `600 ${Math.max(8, Math.min(10.5, cuePt.scale * 0.1)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = palette.textMuted;
      ctx.globalAlpha = lerp(0.72, 0.16, stackedXray);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`VIEW: ${layout.activeView.toUpperCase()}  ·  CLICK TABS FOR ${otherViews.map((v) => v.label.toUpperCase()).join(" / ")}`, cuePt.sx, cuePt.sy);
    }
  }
  ctx.restore();
}

function drawWidgetNode(ctx, placed, layout, ox, oy, z, camera, vw, vh, palette, focusState, animPhase) {
  const { node, rect, fanOut } = placed;
  const meta = node.uiMeta || {};
  const widget = meta.widget || "button";
  const isHigh = fanOut.severity === "high";
  const accent = isHigh ? palette.warnAmber : palette.planeColors[1];

  const isSelected = focusState.selectedId === node.id;
  const isHovered = focusState.hoveredId === node.id;
  const xray = focusState.xrayAmount || 0;
  const hasActiveXray = xray > 0.02 && Boolean(focusState.activeFocusId);
  const isConnected = !hasActiveXray || focusState.connectedNodeIds.has(node.id);
  const alpha = isConnected ? 1.0 : lerp(1.0, 0.14, xray);

  ctx.save();
  ctx.globalAlpha = alpha;

  if (widget === "tab" || (widget === "nav" && layout.viewTabRects.length > 0)) {
    const items = widget === "tab"
      ? [{ rect, label: meta.buttonText || node.label, active: meta.tabId === layout.activeView }]
      : layout.viewTabRects.map((t) => ({ rect: t.rect, label: t.label, active: t.viewId === layout.activeView }));
    for (const item of items) {
      const tr = item.rect;
      const quad = projRect(tr.x, tr.y, tr.w, tr.h, ox, oy, z, camera, vw, vh);
      drawQuad(ctx, quad);
      ctx.fillStyle = item.active
        ? (palette.isLight ? "rgba(14, 116, 144, 0.2)" : "rgba(22, 78, 99, 0.9)")
        : (palette.isLight ? "rgba(255, 255, 255, 0.86)" : "rgba(15, 23, 42, 0.76)");
      ctx.fill();
      if ((isSelected || isHovered) && !palette.isLight && widget === "tab") {
        ctx.shadowColor = accent;
        ctx.shadowBlur = isSelected ? 16 : 12;
      }
      ctx.strokeStyle = item.active || isSelected || isHovered ? accent : palette.textMuted;
      ctx.lineWidth = isSelected ? 2.2 : isHovered ? 2.0 : item.active ? 1.6 : 1.0;
      ctx.stroke();
      ctx.shadowBlur = 0;

      const pxW = Math.hypot(quad[1].sx - quad[0].sx, quad[1].sy - quad[0].sy);
      const c = projectPoint(tr.cx + ox, tr.cy + oy, z, camera, vw, vh);
      ctx.font = `600 ${Math.max(8, Math.min(12.5, c.scale * 0.118)).toFixed(1)}px "Inter", system-ui, sans-serif`;
      ctx.fillStyle = item.active || isSelected ? palette.textPrimary : palette.textSecondary;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(clipText(ctx, item.label, pxW - 10), c.sx, c.sy);
    }
    ctx.restore();
    return;
  }

  if (widget === "input-action") {
    const gap = 0.12;
    const btnW = Math.min(1.25, rect.w * 0.26);
    const inputW = rect.w - btnW - gap;
    const inQuad = projRect(rect.x, rect.y, inputW, rect.h, ox, oy, z, camera, vw, vh);
    drawQuad(ctx, inQuad);
    ctx.fillStyle = palette.isLight ? "rgba(255, 255, 255, 0.94)" : "rgba(12, 18, 32, 0.92)";
    ctx.fill();
    ctx.strokeStyle = isSelected || isHovered ? accent : palette.textMuted;
    ctx.lineWidth = isSelected || isHovered ? 2.1 : 1.1;
    ctx.stroke();

    const inPxW = Math.hypot(inQuad[1].sx - inQuad[0].sx, inQuad[1].sy - inQuad[0].sy);
    const inPt = projectPoint(rect.x + 0.16 + ox, rect.cy + oy, z, camera, vw, vh);
    const fs = Math.max(8, Math.min(12.5, inPt.scale * 0.12));
    ctx.font = `400 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textMuted;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(clipText(ctx, meta.placeholder || "Type here...", inPxW - 16), inPt.sx, inPt.sy);

    const bx = rect.x + inputW + gap;
    drawQuad(ctx, projRect(bx, rect.y, btnW, rect.h, ox, oy, z, camera, vw, vh));
    ctx.fillStyle = palette.isLight ? "rgba(14, 116, 144, 0.18)" : "rgba(22, 78, 99, 0.92)";
    ctx.fill();
    if ((isSelected || isHovered) && !palette.isLight) {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 14;
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = isSelected ? 2.4 : isHovered ? 2.0 : 1.4;
    ctx.stroke();
    ctx.shadowBlur = 0;

    const bc = projectPoint(bx + btnW / 2 + ox, rect.cy + oy, z, camera, vw, vh);
    ctx.font = `600 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textPrimary;
    ctx.textAlign = "center";
    ctx.fillText(meta.buttonText || node.label, bc.sx, bc.sy);
    ctx.restore();
    return;
  }

  const quad = projRect(rect.x, rect.y, rect.w, rect.h, ox, oy, z, camera, vw, vh);
  drawQuad(ctx, quad);
  ctx.fillStyle = palette.isLight
    ? (isHigh ? "rgba(255, 247, 230, 0.95)" : "rgba(255, 255, 255, 0.94)")
    : (isHigh ? "rgba(45, 30, 8, 0.92)" : isSelected ? "rgba(23, 35, 59, 0.96)" : "rgba(17, 26, 45, 0.92)");
  ctx.fill();

  if ((isSelected || isHovered || (isHigh && !hasActiveXray)) && !palette.isLight) {
    ctx.shadowColor = accent;
    ctx.shadowBlur = isSelected ? 18 : isHovered ? 14 : 8 + Math.sin(animPhase * 2.5) * 3;
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = isSelected ? 2.4 : isHovered ? 2.0 : isHigh ? 1.7 : 1.2;
  ctx.stroke();
  ctx.shadowBlur = 0;

  const pxW = Math.hypot(quad[1].sx - quad[0].sx, quad[1].sy - quad[0].sy);
  const center = projectPoint(rect.cx + ox, rect.cy + oy, z, camera, vw, vh);
  const fs = Math.max(8.5, Math.min(13, center.scale * 0.12));

  if (widget === "card-action" || widget === "status-card") {
    const hPt = projectPoint(rect.x + 0.2 + ox, rect.y + rect.h * 0.28 + oy, z, camera, vw, vh);
    const bPt = projectPoint(rect.x + 0.2 + ox, rect.y + rect.h * 0.58 + oy, z, camera, vw, vh);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${(fs * 1.08).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(meta.heading || node.label, hPt.sx, hPt.sy);
    ctx.font = `400 ${(fs * 0.88).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(clipText(ctx, meta.body || "", pxW * 0.65), bPt.sx, bPt.sy);

    if (widget === "card-action" && meta.buttonText) {
      const bw = Math.min(1.2, rect.w * 0.26);
      const bh = rect.h * 0.42;
      const bx = rect.x + rect.w - bw - 0.16;
      const by = rect.y + (rect.h - bh) / 2;
      drawQuad(ctx, projRect(bx, by, bw, bh, ox, oy, z, camera, vw, vh));
      ctx.fillStyle = palette.isLight ? "rgba(14, 116, 144, 0.15)" : "rgba(22, 78, 99, 0.85)";
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      const bc = projectPoint(bx + bw / 2 + ox, by + bh / 2 + oy, z, camera, vw, vh);
      ctx.textAlign = "center";
      ctx.font = `600 ${(fs * 0.92).toFixed(1)}px "Inter", system-ui, sans-serif`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(meta.buttonText, bc.sx, bc.sy);
    }
  } else {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = isHigh ? palette.warnAmber : palette.textPrimary;
    ctx.fillText(clipText(ctx, meta.buttonText || node.label, pxW - 12), center.sx, center.sy - (isHigh ? 5 : 0));
    if (isHigh) {
      ctx.font = `700 ${Math.max(7.5, fs * 0.72).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillText(`▲ ${fanOut.touchedFiles} FILES`, center.sx, center.sy + 8);
    }
  }
  ctx.restore();
}

export function drawPlane1Wireframe(ctx, layout, ox, oy, z, camera, vw, vh, palette, focusState, animPhase) {
  drawAppShellChrome(ctx, layout, ox, oy, z, camera, vw, vh, palette, focusState.xrayAmount || 0);
  for (const node of layout.nodesByPlane.get(1) || []) {
    if (!isNodeVisibleInView(node, layout.activeView)) continue;
    const placed = layout.placedNodes.get(node.id);
    if (placed) drawWidgetNode(ctx, placed, layout, ox, oy, z, camera, vw, vh, palette, focusState, animPhase);
  }
}
