/**
 * Clean Cyberpunk 2D Orthographic Living Atlas Canvas Engine.
 * Renders dot-grid backdrop, architectural columns, Browser/Network meridian,
 * folder neighborhoods, proportional unfolding file cards, Thread prompt chips,
 * left UI Wireframe stage, and cubic Bézier connection wires.
 */

import { worldToScreen } from "./camera.js";
import { clipText, drawUiWireframeStage, fillStrokeRect, roundedRectPath, worldRectToScreen } from "./wireframe.js";
import { drawConnectionWires } from "./wires.js";

export function readThemePalette() {
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const styles = getComputedStyle(document.documentElement);
  const t = (name, fb) => styles.getPropertyValue(name).trim() || fb;
  return {
    isLight,
    bgVoid: t("--bg-void", isLight ? "#f3f6fc" : "#060911"), surfaceHud: t("--surface-hud", isLight ? "#ffffff" : "#0c1220"),
    surfaceCard: t("--surface-card", isLight ? "#f8fafe" : "#111a2d"), surfaceElevated: t("--surface-elevated", isLight ? "#eaf0fa" : "#17233b"),
    borderSubtle: t("--border-subtle", isLight ? "#d4dfee" : "#1e2e4a"), borderStrong: t("--border-strong", isLight ? "#aebfd8" : "#2e446b"),
    textPrimary: t("--text-primary", isLight ? "#0b1324" : "#ecf3ff"), textSecondary: t("--text-secondary", isLight ? "#334463" : "#a8b8d8"),
    textMuted: t("--text-muted", isLight ? "#4e6080" : "#8296b8"), warnAmber: t("--warn-amber", isLight ? "#9a4d00" : "#fbbf24"),
    warnAmberBg: t("--warn-amber-bg", isLight ? "#fff7e6" : "#2d1e08"), warnAmberBorder: t("--warn-amber-border", "#d97706"),
    okMint: t("--ok-mint", isLight ? "#047857" : "#34d399"),
    planeColors: { 1: t("--plane-1", isLight ? "#0e7490" : "#22d3ee"), 2: t("--plane-2", isLight ? "#4338ca" : "#93a3ff"), 3: t("--plane-3", isLight ? "#047857" : "#34d399"), 4: t("--plane-4", isLight ? "#7e22ce" : "#d19bff") },
  };
}

function symbolTag(node) {
  if (node.kind === "store") return "STORE";
  if (node.async) return "ASYNC";
  if (node.kind === "component") return "COMP";
  if (node.kind === "style") return "CSS";
  if (node.kind === "route" || node.kind === "api") return "API";
  return (node.kind || "fn").slice(0, 5).toUpperCase();
}

function drawBackdrop(ctx, vw, vh, camera, palette) {
  ctx.fillStyle = palette.bgVoid;
  ctx.fillRect(0, 0, vw, vh);
  const grad = ctx.createRadialGradient(vw * 0.5, vh * 0.48, Math.min(vw, vh) * 0.08, vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.72);
  grad.addColorStop(0, palette.isLight ? "rgba(14, 116, 144, 0.06)" : "rgba(34, 211, 238, 0.07)");
  grad.addColorStop(1, palette.isLight ? "rgba(243, 246, 252, 0)" : "rgba(6, 9, 17, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, vw, vh);

  const step = 36;
  const ox = (((-(camera?.panX || 0) * (camera?.zoom || 1)) % step) + step) % step;
  const oy = (((-(camera?.panY || 0) * (camera?.zoom || 1)) % step) + step) % step;
  ctx.fillStyle = palette.isLight ? "rgba(15, 23, 42, 0.07)" : "rgba(148, 163, 184, 0.11)";
  for (let gx = ox; gx < vw; gx += step) {
    for (let gy = oy; gy < vh; gy += step) ctx.fillRect(gx, gy, 1.2, 1.2);
  }
}

function drawColumnsAndMeridian(ctx, layout, camera, vw, vh, palette) {
  const cols = layout.columns || [];
  for (const col of cols) {
    const cr = worldRectToScreen(col, camera, vw, vh);
    const s = cr.scale;
    ctx.save();
    const title = col.code ? `${col.code} // ${col.label}` : col.label;
    ctx.font = `700 ${Math.max(8, Math.min(12.5, 10.5 * s)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = palette.textMuted;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(clipText(ctx, String(title).toUpperCase(), cr.sw - 8 * s), cr.sx + 4 * s, cr.cy);
    ctx.strokeStyle = palette.borderSubtle;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cr.sx, cr.sy + cr.sh - 2 * s); ctx.lineTo(cr.sx + cr.sw, cr.sy + cr.sh - 2 * s); ctx.stroke();
    ctx.restore();
  }

  if (layout.meridianX == null) return;
  const topY = cols.length > 0 ? Math.min(...cols.map((c) => c.y)) : -42;
  const botY = Math.max(480, ...(layout.folderBoxes || []).map((b) => b.rect.y + b.rect.h), ...(layout.fileCards || []).map((c) => c.rect.y + c.rect.h));
  const top = worldToScreen(layout.meridianX, topY, camera, vw, vh);
  const bot = worldToScreen(layout.meridianX, botY, camera, vw, vh);
  const s = top.scale;
  const labelY = top.sy - 16 * s;
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = palette.planeColors[4];
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.moveTo(top.sx, top.sy - 4 * s); ctx.lineTo(bot.sx, bot.sy); ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `700 ${Math.max(7.5, Math.min(11, 9.5 * s)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.globalAlpha = 0.88;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = palette.textMuted;
  ctx.fillText("IN-BROWSER", top.sx - 10 * s, labelY);
  ctx.textAlign = "left";
  ctx.fillStyle = palette.planeColors[4];
  ctx.fillText("NETWORK / API", top.sx + 10 * s, labelY);
  ctx.restore();
}

function drawFolderBoxes(ctx, layout, camera, vw, vh, palette, hasFocus, focusState) {
  const connectedIds = focusState?.connectedNodeIds || new Set();
  const focusFile = focusState?.activeFilePath;
  for (const box of layout.folderBoxes || []) {
    const { folder, rect, headerRect, collapsed } = box;
    const active = !hasFocus || (folder.files || []).some((f) => f.path === focusFile || (f.nodes || []).some((n) => connectedIds.has(n.id) || n.id === focusState?.activeFocusId));
    const sr = worldRectToScreen(rect, camera, vw, vh);
    const hr = worldRectToScreen(headerRect, camera, vw, vh);
    const s = sr.scale;
    ctx.save();
    ctx.globalAlpha = box.renderAlpha ?? (active ? 1.0 : 0.28);
    if (!active) ctx.setLineDash([4, 4]);
    fillStrokeRect(ctx, sr.sx, sr.sy, sr.sw, sr.sh, Math.max(5, 10 * s),
      active ? (palette.isLight ? "rgba(255, 255, 255, 0.56)" : "rgba(12, 18, 32, 0.56)") : null,
      active ? palette.borderStrong : palette.borderSubtle, 1);
    ctx.setLineDash([]);
    const fs = Math.max(8, Math.min(12.5, 10.5 * s));
    ctx.font = `700 ${fs.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = active ? palette.textSecondary : palette.textMuted;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(clipText(ctx, `${collapsed ? "▸" : "▾"} ${folder.label}`, hr.sw - 46 * s), hr.sx + 10 * s, hr.cy);
    ctx.font = `600 ${Math.max(7.5, fs * 0.88).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = palette.textMuted;
    ctx.textAlign = "right";
    ctx.fillText(`${(folder.files || []).length}f`, hr.sx + hr.sw - (folder.hotspotCount > 0 ? 20 * s : 10 * s), hr.cy);
    if (folder.hotspotCount > 0) {
      ctx.beginPath(); ctx.arc(hr.sx + hr.sw - 11 * s, hr.cy, Math.max(2.5, 3.5 * s), 0, Math.PI * 2);
      ctx.fillStyle = palette.warnAmber; ctx.fill();
    }
    if (collapsed && (folder.files || []).length > 0) {
      const pips = Math.min(8, folder.files.length);
      const pipW = Math.max(6 * s, (sr.sw - 20 * s - (pips - 1) * 4 * s) / pips);
      for (let i = 0; i < pips; i += 1) {
        fillStrokeRect(ctx, sr.sx + 10 * s + i * (pipW + 4 * s), sr.sy + sr.sh - 11 * s, pipW, Math.max(3, 4 * s), 1.5, null, palette.borderStrong, 0.9);
      }
    }
    ctx.restore();
  }
}

function drawSharedRail(ctx, layout, camera, vw, vh, palette) {
  if (!layout.sharedRailRect) return;
  const sr = worldRectToScreen(layout.sharedRailRect, camera, vw, vh);
  const s = sr.scale;
  ctx.save();
  ctx.setLineDash([4, 4]);
  fillStrokeRect(ctx, sr.sx, sr.sy, sr.sw, sr.sh, Math.max(5, 10 * s),
    palette.isLight ? "rgba(234, 240, 250, 0.52)" : "rgba(12, 18, 32, 0.5)", palette.borderSubtle, 1);
  ctx.setLineDash([]);
  ctx.font = `700 ${Math.max(7.5, Math.min(11.5, 9.5 * s)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillStyle = palette.textMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(`SHARED FOUNDATION (${layout.atlasModel?.sharedFiles?.length || 0})`, sr.sx + 12 * s, sr.sy + 14 * s);
  ctx.restore();
}

function drawSymbolRow(ctx, sym, camera, vw, vh, palette, focusState, hasFocus, connectedIds, fileAccent) {
  const { node, rect, fanOut } = sym;
  const isSelected = focusState?.selectedId === node.id;
  const isHovered = focusState?.hoveredId === node.id;
  const isConnected = connectedIds.has(node.id);
  const isHigh = fanOut?.severity === "high";
  const accent = isHigh ? palette.warnAmber : fileAccent;
  const sr = worldRectToScreen(rect, camera, vw, vh);
  const s = sr.scale;

  ctx.save();
  ctx.globalAlpha = !hasFocus || connectedIds.size === 0 || isConnected || isSelected || isHovered ? 1.0 : 0.4;
  fillStrokeRect(ctx, sr.sx, sr.sy, sr.sw, sr.sh, Math.max(3, 5 * s),
    isSelected || (hasFocus && isConnected)
      ? (palette.isLight ? "rgba(224, 242, 254, 0.85)" : "rgba(23, 35, 59, 0.96)")
      : (palette.isLight ? "rgba(255, 255, 255, 0.88)" : "rgba(12, 18, 32, 0.85)"),
    isSelected || isHovered || (hasFocus && isConnected) ? accent : palette.borderSubtle,
    isSelected ? 1.8 : isHovered || (hasFocus && isConnected) ? 1.4 : 0.9);

  const topCy = sym.hasSummaryLine ? sr.sy + 14.5 * s : sr.cy;
  const tag = symbolTag(node);
  const tagFs = Math.max(6.8, Math.min(9.5, 8 * s));
  ctx.font = `700 ${tagFs.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  const tagW = Math.min(44 * s, ctx.measureText(tag).width + 8 * s);
  fillStrokeRect(ctx, sr.sx + 6 * s, topCy - 7.5 * s, tagW, 15 * s, Math.max(2, 3 * s),
    palette.isLight ? "rgba(15, 23, 42, 0.06)" : "rgba(148, 163, 184, 0.14)", null);
  ctx.fillStyle = node.kind === "store" ? palette.planeColors[3] : isHigh ? palette.warnAmber : accent;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(tag, sr.sx + 6 * s + tagW * 0.5, topCy);

  const rightStr = isHigh ? `▲${fanOut.touchedFiles}f L${node.lineStart}` : `L${node.lineStart}`;
  ctx.font = `500 ${Math.max(7, tagFs).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  const rightW = ctx.measureText(rightStr).width + 10 * s;
  ctx.fillStyle = isHigh ? palette.warnAmber : palette.textMuted;
  ctx.textAlign = "right";
  ctx.fillText(rightStr, sr.sx + sr.sw - 7 * s, topCy);

  ctx.font = `600 ${Math.max(8, Math.min(12.5, 10.5 * s)).toFixed(1)}px "Inter", system-ui, sans-serif`;
  ctx.fillStyle = palette.textPrimary;
  ctx.textAlign = "left";
  ctx.fillText(clipText(ctx, node.label, sr.sw - tagW - rightW - 18 * s), sr.sx + 11 * s + tagW, topCy);

  if (sym.hasSummaryLine && node.summary) {
    ctx.font = `400 ${Math.max(7.2, Math.min(10.5, 8.8 * s)).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(clipText(ctx, node.summary, sr.sw - 14 * s), sr.sx + 7 * s, sr.sy + sr.sh - 10 * s);
  }
  ctx.restore();
}

function drawFileCards(ctx, layout, camera, vw, vh, palette, focusState, hasFocus) {
  const connectedIds = focusState?.connectedNodeIds || new Set();
  const focusFile = focusState?.activeFilePath || focusState?.selectedFilePath || focusState?.hoveredFilePath;

  for (const card of layout.fileCards || []) {
    const { file, rect, headerRect, expanded, symbols } = card;
    const isHigh = file.fanOutSeverity === "high";
    const isOrphan = file.isOrphan;
    const baseAccent = palette.planeColors[file.planeColorId || 3] || palette.planeColors[3];
    const accent = isHigh ? palette.warnAmber : isOrphan ? palette.textMuted : baseAccent;
    const isFileSelected = focusState?.selectedFilePath === file.path;
    const isActive = Boolean(card.activeInFocus) || isFileSelected || focusFile === file.path || (file.nodes || []).some((n) => connectedIds.has(n.id) || n.id === focusState?.activeFocusId);
    const sr = worldRectToScreen(rect, camera, vw, vh);
    const hr = worldRectToScreen(headerRect, camera, vw, vh);
    const s = sr.scale;

    const isGhost = (hasFocus && !isActive) || (!hasFocus && Boolean(file.isUntraced));
    const cardAlpha = card.renderAlpha ?? (hasFocus && !isActive ? 0.3 : file.isUntraced && !isActive ? 0.58 : isOrphan && !isActive ? 0.72 : 1.0);
    const expandMix = card.expandMix ?? (expanded ? 1 : 0);
    const cardRad = Math.max(4, 8 * s);
    ctx.save();
    ctx.globalAlpha = cardAlpha;
    if (!isGhost && (expanded || isActive)) {
      ctx.shadowColor = isActive && !palette.isLight ? accent : (palette.isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(2, 6, 16, 0.58)");
      ctx.shadowBlur = isActive ? 16 : 12;
      ctx.shadowOffsetY = isActive ? 4 : 3;
    }
    roundedRectPath(ctx, sr.sx, sr.sy, sr.sw, sr.sh, cardRad);
    if (!isGhost) {
      ctx.fillStyle = isHigh && isActive ? palette.warnAmberBg : isActive ? palette.surfaceElevated : palette.surfaceCard;
      ctx.fill();
    }
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    if (isOrphan || isGhost) ctx.setLineDash([4, 4]);
    ctx.strokeStyle = isGhost ? palette.borderStrong : isFileSelected || isActive ? accent : isHigh ? palette.warnAmberBorder : palette.borderStrong;
    ctx.lineWidth = isFileSelected ? 2.0 : isActive ? 1.6 : 1.0;
    ctx.stroke();
    ctx.setLineDash([]);

    if (!isOrphan && !isGhost) {
      ctx.save(); ctx.beginPath(); ctx.rect(sr.sx, sr.sy, Math.max(3, 4 * s), sr.sh); ctx.clip();
      roundedRectPath(ctx, sr.sx, sr.sy, sr.sw, sr.sh, cardRad);
      ctx.fillStyle = accent; ctx.fill(); ctx.restore();
    }

    const badge = file.isUntraced ? `${file.lineCount}L` : isOrphan ? "UNUSED" : isHigh ? `▲ ${file.maxTouchedFiles}f` : `${file.symbolCount} sym · ${file.lineCount}L`;
    ctx.font = `600 ${Math.max(7, Math.min(10.5, 8.8 * s)).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const badgeW = ctx.measureText(badge).width + 12 * s;
    ctx.fillStyle = isGhost ? palette.textMuted : isHigh ? palette.warnAmber : palette.textMuted;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(badge, hr.sx + hr.sw - 8 * s, hr.cy);

    ctx.font = `600 ${Math.max(8.5, Math.min(13.5, 11.0 * s)).toFixed(1)}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = isGhost ? palette.textSecondary : palette.textPrimary;
    ctx.textAlign = "left";
    const prefix = file.isUntraced ? "◦" : expanded ? "▾" : "▸";
    ctx.fillText(clipText(ctx, `${prefix} ${file.name}`, hr.sw - badgeW - 14 * s), hr.sx + 10 * s, hr.cy);

    if (!expanded && !file.isUntraced) {
      const ratio = Math.max(0.18, Math.min(1, (file.lineCount || 20) / 160));
      roundedRectPath(ctx, sr.sx + 10 * s, sr.sy + sr.sh - 7 * s, (sr.sw - 20 * s) * ratio, Math.max(2, 2.5 * s), 1.5);
      ctx.fillStyle = isGhost ? palette.textMuted : accent; ctx.globalAlpha *= 0.42; ctx.fill();
    } else if (expanded && expandMix > 0.04) {
      ctx.save();
      roundedRectPath(ctx, sr.sx + 1, sr.sy + hr.sh, sr.sw - 2, Math.max(0, sr.sh - hr.sh - 1), Math.max(2, cardRad - 1));
      ctx.clip();
      ctx.globalAlpha = cardAlpha * Math.min(1, expandMix * 1.15);
      for (const sym of symbols || []) drawSymbolRow(ctx, sym, camera, vw, vh, palette, focusState, hasFocus, connectedIds, baseAccent);
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawOriginPulse(ctx, pulse, camera, vw, vh, palette) {
  if (!pulse?.rect || pulse.alpha <= 0.01) return;
  const sr = worldRectToScreen(pulse.rect, camera, vw, vh);
  const pad = (4 + pulse.progress * 18) * sr.scale;
  ctx.save();
  ctx.globalAlpha = pulse.alpha;
  roundedRectPath(ctx, sr.sx - pad, sr.sy - pad, sr.sw + pad * 2, sr.sh + pad * 2, Math.max(5, 10 * sr.scale));
  ctx.strokeStyle = pulse.isHigh ? palette.warnAmber : palette.planeColors[1];
  ctx.lineWidth = Math.max(1.2, 2.4 * (1 - pulse.progress * 0.5));
  ctx.stroke();
  ctx.restore();
}

export function renderScene(ctx, vw, vh, layout, camera, focusState, palette, animPhase, reducedMotion) {
  drawBackdrop(ctx, vw, vh, camera, palette);
  if (!layout) return;
  const hasFocus = Boolean(focusState?.activeFocusId || focusState?.activeFilePath);
  drawColumnsAndMeridian(ctx, layout, camera, vw, vh, palette);
  drawFolderBoxes(ctx, layout, camera, vw, vh, palette, hasFocus, focusState);
  drawSharedRail(ctx, layout, camera, vw, vh, palette);
  drawFileCards(ctx, layout, camera, vw, vh, palette, focusState, hasFocus);
  drawUiWireframeStage(ctx, layout, camera, vw, vh, palette, focusState, animPhase);
  drawOriginPulse(ctx, focusState?.originPulse, camera, vw, vh, palette);
  drawConnectionWires(ctx, layout, camera, vw, vh, palette, focusState, animPhase, reducedMotion);
}
