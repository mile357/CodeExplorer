/**
 * 2D Orthographic Plane 1 UI Wireframe Stage Renderer.
 * Anchors the left-hand browser wireframe with crisp CSS-pixel world scaling,
 * subtle elevation halos, and non-destructive focus dimming.
 */

import { worldToScreen } from "./camera.js";
import { isNodeVisibleInView } from "./layout.js";

export function worldRectToScreen(r, camera, vw, vh) {
  const tl = worldToScreen(r.x, r.y, camera, vw, vh);
  const sw = r.w * tl.scale;
  const sh = r.h * tl.scale;
  return { sx: tl.sx, sy: tl.sy, sw, sh, cx: tl.sx + sw * 0.5, cy: tl.sy + sh * 0.5, scale: tl.scale };
}

export function roundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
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
}

export function fillStrokeRect(ctx, x, y, w, h, rad, fill, stroke, lw = 1) {
  roundedRectPath(ctx, x, y, w, h, rad);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

export function clipText(ctx, text, maxW) {
  if (maxW <= 10 || !text) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
  return `${out}…`;
}

function mapViewportRect(layout, stageRect, b) {
  if (typeof layout.viewportToStageRect === "function") return layout.viewportToStageRect(b);
  const vpW = Math.max(320, layout.viewport?.width || 1200);
  const vpH = Math.max(240, layout.viewport?.height || 720);
  const x = stageRect.x + 18 + (b.x / vpW) * (stageRect.w - 36);
  const y = stageRect.y + 40 + (b.y / vpH) * (stageRect.h - 70);
  const w = (b.w / vpW) * (stageRect.w - 36);
  const h = (b.h / vpH) * (stageRect.h - 70);
  return { x, y, w, h, cx: x + w * 0.5, cy: y + h * 0.5 };
}

function drawCornerBrackets(ctx, sr, color) {
  const t = Math.max(6, Math.min(16, 12 * sr.scale));
  const { sx: x, sy: y, sw: w, sh: h } = sr;
  const corners = [
    [[x, y + t], [x, y], [x + t, y]], [[x + w - t, y], [x + w, y], [x + w, y + t]],
    [[x + w, y + h - t], [x + w, y + h], [x + w - t, y + h]], [[x + t, y + h], [x, y + h], [x, y + h - t]],
  ];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1.8;
  for (const [a, b, c] of corners) {
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
  }
  ctx.restore();
}

function drawPulseDeckRows(ctx, layout, stageRect, s, camera, vw, vh, palette, hasFocus, connectedIds) {
  const inlineBtns = (layout.nodesByPlane?.get(1) || []).filter(
    (n) => isNodeVisibleInView(n, layout.activeView) && n.uiMeta?.widget === "inline-btn"
  );
  if (inlineBtns.length === 0 || layout.uiShell?.brand !== "PulseDeck") return;
  const rows = [
    { y: 304, title: "Wire up 2.5D layer planes", done: true, buttons: ["Undo", "Delete"], active: false },
    { y: 404, title: "Trace high fan-out sync button", done: false, buttons: null, active: !hasFocus || inlineBtns.some((b) => connectedIds.has(b.id)) },
  ];
  for (const row of rows) {
    const rr = worldRectToScreen(mapViewportRect(layout, stageRect, { x: 94, y: row.y, w: 1012, h: 86 }), camera, vw, vh);
    ctx.save();
    ctx.globalAlpha = !hasFocus || row.active ? 1.0 : 0.36;
    fillStrokeRect(ctx, rr.sx, rr.sy, rr.sw, rr.sh, Math.max(4, 6 * s),
      palette.isLight ? "rgba(248, 250, 254, 0.92)" : "rgba(17, 26, 45, 0.85)", palette.borderStrong || palette.textMuted, 1);
    const rfs = Math.max(8, Math.min(13, 10.5 * s));
    ctx.font = `500 ${rfs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = row.done ? palette.textMuted : palette.textPrimary;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(clipText(ctx, row.done ? `✓ ${row.title}` : `○ ${row.title}`, rr.sw * 0.62), rr.sx + 10 * s, rr.cy);
    if (row.buttons) {
      const specs = [{ x: 790, y: row.y + 16, w: 136, h: 54 }, { x: 944, y: row.y + 16, w: 144, h: 54 }];
      row.buttons.forEach((lbl, idx) => {
        const br = worldRectToScreen(mapViewportRect(layout, stageRect, specs[idx]), camera, vw, vh);
        ctx.globalAlpha = (!hasFocus || row.active ? 1 : 0.36) * 0.6;
        fillStrokeRect(ctx, br.sx, br.sy, br.sw, br.sh, Math.max(3, 5 * s), null, palette.borderStrong || palette.textMuted, 1);
        ctx.fillStyle = palette.textMuted;
        ctx.textAlign = "center";
        ctx.font = `600 ${Math.max(7.5, rfs * 0.86).toFixed(1)}px "Inter", system-ui, sans-serif`;
        ctx.fillText(lbl, br.cx, br.cy);
      });
    }
    ctx.restore();
  }
}

function drawStageShell(ctx, layout, stageRect, sr, camera, vw, vh, palette, hasFocus, connectedIds) {
  const cyan = palette.planeColors[1];
  const shell = layout.uiShell;
  const s = sr.scale;

  ctx.save();
  ctx.shadowColor = palette.isLight ? "rgba(15, 23, 42, 0.12)" : "rgba(2, 6, 16, 0.55)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  fillStrokeRect(ctx, sr.sx, sr.sy, sr.sw, sr.sh, Math.max(6, Math.min(14, 12 * s)),
    palette.isLight ? "rgba(255, 255, 255, 0.94)" : "rgba(12, 18, 32, 0.9)", null);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = palette.isLight ? "rgba(14, 116, 144, 0.34)" : "rgba(34, 211, 238, 0.34)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  drawCornerBrackets(ctx, sr, cyan);

  ctx.strokeStyle = palette.isLight ? "rgba(14, 116, 144, 0.22)" : "rgba(34, 211, 238, 0.22)";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(sr.sx + 10 * s, sr.sy + 30 * s); ctx.lineTo(sr.sx + sr.sw - 10 * s, sr.sy + 30 * s); ctx.stroke();

  const monoSize = Math.max(8, Math.min(13, 10.5 * s));
  ctx.font = `700 ${monoSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillStyle = cyan;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("01 // APP UI", sr.sx + 14 * s, sr.sy + 15 * s);

  if (shell?.url && sr.sw > 180) {
    ctx.font = `500 ${Math.max(7.5, monoSize * 0.92).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = palette.textMuted;
    ctx.textAlign = "right";
    ctx.fillText(clipText(ctx, shell.url, sr.sw * 0.5), sr.sx + sr.sw - 14 * s, sr.sy + 15 * s);
  }

  if (shell) {
    const topbar = worldRectToScreen(mapViewportRect(layout, stageRect, { x: 64, y: 58, w: 1072, h: 100 }), camera, vw, vh);
    fillStrokeRect(ctx, topbar.sx, topbar.sy, topbar.sw, topbar.sh, Math.max(4, 7 * s),
      palette.isLight ? "rgba(234, 240, 250, 0.85)" : "rgba(17, 26, 45, 0.86)",
      palette.isLight ? "rgba(14, 116, 144, 0.28)" : "rgba(34, 211, 238, 0.3)", 1);
    if (shell.brand) {
      ctx.font = `700 ${Math.max(9, Math.min(16, 12.5 * s)).toFixed(1)}px "Inter", system-ui, sans-serif`;
      ctx.fillStyle = cyan;
      ctx.textAlign = "left";
      ctx.fillText(clipText(ctx, shell.brand, topbar.sw * 0.21), topbar.sx + 10 * s, topbar.cy);
    }
    drawPulseDeckRows(ctx, layout, stageRect, s, camera, vw, vh, palette, hasFocus, connectedIds);
    const otherViews = (shell.views || []).filter((v) => v.id !== layout.activeView);
    if (otherViews.length > 0 && sr.sw > 180) {
      ctx.font = `600 ${Math.max(7.5, Math.min(11, 9 * s)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillStyle = palette.textMuted;
      ctx.textAlign = "center";
      const cue = `VIEW: ${String(layout.activeView || "").toUpperCase()} · CLICK TABS FOR ${otherViews.map((v) => v.label.toUpperCase()).join(" / ")}`;
      ctx.fillText(clipText(ctx, cue, sr.sw - 24 * s), sr.cx, sr.sy + sr.sh - 13 * s);
    }
  }
  ctx.restore();
}

function drawTabGroup(ctx, items, isSelected, isHovered, accent, widget, camera, vw, vh, palette) {
  for (const item of items) {
    const tr = worldRectToScreen(item.rect, camera, vw, vh);
    const fill = item.active
      ? (palette.isLight ? "rgba(14, 116, 144, 0.18)" : "rgba(22, 78, 99, 0.9)")
      : (palette.isLight ? "rgba(255, 255, 255, 0.9)" : "rgba(15, 23, 42, 0.85)");
    if ((isSelected || isHovered) && !palette.isLight && widget === "tab") { ctx.shadowColor = accent; ctx.shadowBlur = isSelected ? 14 : 10; }
    fillStrokeRect(ctx, tr.sx, tr.sy, tr.sw, tr.sh, Math.max(3, 5 * tr.scale), fill,
      item.active || isSelected || isHovered ? accent : palette.borderStrong || palette.textMuted,
      isSelected ? 2.2 : isHovered ? 1.9 : item.active ? 1.6 : 1.0);
    ctx.shadowBlur = 0;
    ctx.font = `600 ${Math.max(8, Math.min(13, 10.5 * tr.scale)).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = item.active || isSelected ? palette.textPrimary : palette.textSecondary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(clipText(ctx, item.label, tr.sw - 8), tr.cx, tr.cy);
  }
}

function drawWidget(ctx, placed, layout, camera, vw, vh, palette, focusState, animPhase, hasFocus, connectedIds) {
  const { node, rect, fanOut } = placed;
  const meta = node.uiMeta || {};
  const widget = meta.widget || "button";
  const isHigh = fanOut?.severity === "high";
  const accent = isHigh ? palette.warnAmber : palette.planeColors[1];
  const isSelected = focusState?.selectedId === node.id;
  const isHovered = focusState?.hoveredId === node.id;

  ctx.save();
  ctx.globalAlpha = placed.renderAlpha ?? (!hasFocus || connectedIds.has(node.id) || isSelected || isHovered ? 1.0 : 0.36);
  if (widget === "tab" || (widget === "nav" && (layout.viewTabRects || []).length > 0)) {
    const items = widget === "tab"
      ? [{ rect, label: meta.buttonText || node.label, active: meta.tabId === layout.activeView }]
      : layout.viewTabRects.map((t) => ({ rect: t.rect, label: t.label, active: t.viewId === layout.activeView }));
    drawTabGroup(ctx, items, isSelected, isHovered, accent, widget, camera, vw, vh, palette);
    ctx.restore();
    return;
  }

  const wr = worldRectToScreen(rect, camera, vw, vh);
  const s = wr.scale;
  const fs = Math.max(8, Math.min(13.5, 10.5 * s));
  ctx.textBaseline = "middle";

  if (widget === "input-action") {
    const gap = Math.min(10 * s, wr.sw * 0.03);
    const btnW = Math.min(98 * s, wr.sw * 0.27);
    const inW = Math.max(20, wr.sw - btnW - gap);
    fillStrokeRect(ctx, wr.sx, wr.sy, inW, wr.sh, Math.max(4, 6 * s),
      palette.isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(8, 13, 24, 0.94)",
      isSelected || isHovered ? accent : palette.borderStrong || palette.textMuted, isSelected || isHovered ? 2.0 : 1.1);
    ctx.font = `400 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textMuted;
    ctx.textAlign = "left";
    ctx.fillText(clipText(ctx, meta.placeholder || "Type here...", inW - 14), wr.sx + 10 * s, wr.cy);

    const bx = wr.sx + inW + gap;
    if ((isSelected || isHovered) && !palette.isLight) { ctx.shadowColor = accent; ctx.shadowBlur = 14; }
    fillStrokeRect(ctx, bx, wr.sy, btnW, wr.sh, Math.max(4, 6 * s),
      palette.isLight ? "rgba(14, 116, 144, 0.16)" : "rgba(22, 78, 99, 0.92)", accent, isSelected ? 2.2 : isHovered ? 1.9 : 1.4);
    ctx.shadowBlur = 0;
    ctx.font = `600 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textPrimary;
    ctx.textAlign = "center";
    ctx.fillText(clipText(ctx, meta.buttonText || node.label, btnW - 8), bx + btnW * 0.5, wr.cy);
    ctx.restore();
    return;
  }

  const fill = palette.isLight
    ? (isHigh ? "rgba(255, 247, 230, 0.98)" : "rgba(255, 255, 255, 0.96)")
    : (isHigh ? "rgba(45, 30, 8, 0.94)" : isSelected ? "rgba(23, 35, 59, 0.98)" : "rgba(17, 26, 45, 0.94)");
  if ((isSelected || isHovered || (isHigh && !hasFocus)) && !palette.isLight) {
    ctx.shadowColor = accent;
    ctx.shadowBlur = isSelected ? 16 : isHovered ? 12 : 7 + Math.sin(animPhase * 2.5) * 2.5;
  }
  fillStrokeRect(ctx, wr.sx, wr.sy, wr.sw, wr.sh, Math.max(4, 7 * s), fill, accent, isSelected ? 2.3 : isHovered ? 1.9 : isHigh ? 1.7 : 1.2);
  ctx.shadowBlur = 0;

  if (widget === "card-action" || widget === "status-card" || widget === "chart-card") {
    ctx.textAlign = "left";
    ctx.font = `700 ${(fs * 1.08).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textPrimary;
    ctx.fillText(clipText(ctx, meta.heading || node.label, wr.sw * 0.64), wr.sx + 12 * s, wr.sy + wr.sh * 0.28);
    ctx.font = `400 ${(fs * 0.88).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(clipText(ctx, meta.body || "", wr.sw * 0.64), wr.sx + 12 * s, wr.sy + wr.sh * 0.56);
    if (widget === "chart-card") {
      const bars = [0.35, 0.62, 0.48, 0.85, 0.72, 0.94];
      const chartW = Math.min(116 * s, wr.sw * 0.34);
      const chartH = Math.max(18 * s, wr.sh * 0.48);
      const cx0 = wr.sx + wr.sw - chartW - 12 * s;
      const cy0 = wr.sy + wr.sh - chartH - 10 * s;
      const bw = (chartW - (bars.length - 1) * 4 * s) / bars.length;
      bars.forEach((v, i) => {
        const bh = Math.max(4 * s, chartH * v);
        fillStrokeRect(ctx, cx0 + i * (bw + 4 * s), cy0 + chartH - bh, bw, bh, 2, palette.isLight ? "rgba(14, 116, 144, 0.24)" : "rgba(34, 211, 238, 0.3)", accent, 0.8);
      });
    } else if (widget === "card-action" && meta.buttonText) {
      const bw = Math.min(104 * s, wr.sw * 0.27);
      const bh = wr.sh * 0.42;
      const bx = wr.sx + wr.sw - bw - 12 * s;
      const by = wr.sy + (wr.sh - bh) * 0.5;
      fillStrokeRect(ctx, bx, by, bw, bh, Math.max(3, 5 * s), palette.isLight ? "rgba(14, 116, 144, 0.14)" : "rgba(22, 78, 99, 0.85)", accent, 1.3);
      ctx.textAlign = "center";
      ctx.font = `600 ${(fs * 0.92).toFixed(1)}px "Inter", system-ui, sans-serif`;
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(clipText(ctx, meta.buttonText, bw - 8), bx + bw * 0.5, by + bh * 0.5);
    }
  } else {
    ctx.textAlign = "center";
    ctx.font = `600 ${fs.toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = isHigh ? palette.warnAmber : palette.textPrimary;
    ctx.fillText(clipText(ctx, meta.buttonText || node.label, wr.sw - 10), wr.cx, wr.cy - (isHigh ? 5.5 * s : 0));
    if (isHigh) {
      ctx.font = `700 ${Math.max(7, fs * 0.76).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.fillText(`▲ ${fanOut.touchedFiles} FILES`, wr.cx, wr.cy + 7.5 * s);
    }
  }
  ctx.restore();
}

export function drawUiWireframeStage(ctx, layout, camera, vw, vh, palette, focusState, animPhase) {
  if (!layout?.uiStageRect) return;
  const hasFocus = Boolean(focusState?.activeFocusId || focusState?.activeFilePath);
  const connectedIds = focusState?.connectedNodeIds || new Set();
  const stageRect = layout.uiStageRect;
  const sr = worldRectToScreen(stageRect, camera, vw, vh);
  drawStageShell(ctx, layout, stageRect, sr, camera, vw, vh, palette, hasFocus, connectedIds);
  const widgets = layout.uiWidgetRects
    ? Array.from(layout.uiWidgetRects.values())
    : (layout.nodesByPlane?.get(1) || []).map((n) => layout.placedNodes?.get(n.id)).filter(Boolean);
  for (const placed of widgets) {
    if (isNodeVisibleInView(placed.node, layout.activeView)) {
      drawWidget(ctx, placed, layout, camera, vw, vh, palette, focusState, animPhase, hasFocus, connectedIds);
    }
  }
}
