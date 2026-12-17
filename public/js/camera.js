/**
 * Pure 2D orthographic Pan/Zoom camera, safe-area framing, smooth spring
 * interpolation, and priority-ordered screen-to-world hit picking.
 * Zero DOM dependency.
 */

import { isNodeVisibleInView } from "./layout.js";

export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 2.4;

const PAN_MIN_X = -4000;
const PAN_MAX_X = 6000;
const PAN_MIN_Y = -3000;
const PAN_MAX_Y = 4000;

export function createCameraState() {
  return {
    panX: 220,
    panY: 240,
    zoom: 1,
    viewOffsetX: 0,
    target: { panX: 220, panY: 240, zoom: 1, viewOffsetX: 0 },
  };
}

export function worldToScreen(wx, wy, camera, vw, vh) {
  const scale = camera.zoom || 1;
  const centerX = vw * 0.5 + (camera.viewOffsetX || 0);
  const centerY = vh * 0.5;
  return {
    sx: centerX + (wx - camera.panX) * scale,
    sy: centerY + (wy - camera.panY) * scale,
    scale,
  };
}

export function screenToWorld(sx, sy, camera, vw, vh) {
  const scale = camera.zoom || 1;
  const centerX = vw * 0.5 + (camera.viewOffsetX || 0);
  const centerY = vh * 0.5;
  return {
    wx: camera.panX + (sx - centerX) / scale,
    wy: camera.panY + (sy - centerY) / scale,
  };
}

export function setInspectorOffset(camera, offsetPx) {
  camera.target.viewOffsetX = offsetPx;
}

export function clampCameraTarget(camera) {
  camera.target.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.target.zoom || 1));
  camera.target.panX = Math.max(PAN_MIN_X, Math.min(PAN_MAX_X, camera.target.panX || 0));
  camera.target.panY = Math.max(PAN_MIN_Y, Math.min(PAN_MAX_Y, camera.target.panY || 0));
}

export function fitBoundsToViewport(camera, bounds, vw, vh, inspectorOpen = false, immediate = false) {
  if (!bounds || !vw || !vh) return;
  const padTop = 76;
  const padBottom = 88;
  const padLeft = 36;
  const padRight = inspectorOpen && vw >= 920 ? 466 : 36;
  const availW = Math.max(240, vw - padLeft - padRight);
  const availH = Math.max(200, vh - padTop - padBottom);

  const bw = Math.max(1, bounds.w || 1);
  const bh = Math.max(1, bounds.h || 1);
  const targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(availW / bw, availH / bh) * 0.94));

  const safeCx = padLeft + availW * 0.5;
  const safeCy = padTop + availH * 0.5;
  const bcx = bounds.x + bw * 0.5;
  const bcy = bounds.y + bh * 0.5;

  camera.target.viewOffsetX = 0;
  camera.target.zoom = targetZoom;
  camera.target.panX = bcx - (safeCx - vw * 0.5) / targetZoom;
  camera.target.panY = bcy - (safeCy - vh * 0.5) / targetZoom;
  clampCameraTarget(camera);

  if (immediate) {
    camera.viewOffsetX = camera.target.viewOffsetX;
    camera.zoom = camera.target.zoom;
    camera.panX = camera.target.panX;
    camera.panY = camera.target.panY;
  }
}

export function zoomCameraAtScreen(camera, sx, sy, factor, vw, vh) {
  const centerX = vw * 0.5 + (camera.target.viewOffsetX || 0);
  const centerY = vh * 0.5;
  const oldZoom = camera.target.zoom || 1;
  const wx = camera.target.panX + (sx - centerX) / oldZoom;
  const wy = camera.target.panY + (sy - centerY) / oldZoom;

  const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * factor));
  camera.target.zoom = newZoom;
  camera.target.panX = wx - (sx - centerX) / newZoom;
  camera.target.panY = wy - (sy - centerY) / newZoom;
  clampCameraTarget(camera);
}

export function stepCamera(camera, alpha = 0.18) {
  const t = camera.target;
  const keys = ["panX", "panY", "zoom", "viewOffsetX"];
  let moving = false;
  for (const key of keys) {
    const eps = key === "zoom" ? 0.0005 : 0.05;
    const diff = t[key] - camera[key];
    if (Math.abs(diff) > eps) {
      camera[key] += diff * alpha;
      moving = true;
    } else {
      camera[key] = t[key];
    }
  }
  return moving;
}

function hitRect(r, wx, wy) {
  return Boolean(r && wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h);
}

export function pickAtScreen(sx, sy, layout, camera, vw, vh) {
  const miss = { kind: null, nodeId: null, viewTabId: null, filePath: null, folderId: null };
  if (!layout || !camera) return miss;
  const { wx, wy } = screenToWorld(sx, sy, camera, vw, vh);

  // 1. UI View Tabs
  for (const tab of layout.viewTabRects || []) {
    if (hitRect(tab.rect, wx, wy)) {
      return { kind: "tab", nodeId: tab.navNodeId || null, viewTabId: tab.viewId, filePath: null, folderId: null };
    }
  }

  // 2. Visible UI Widgets (reverse order so top-most widget wins)
  const widgets = layout.uiWidgetRects ? Array.from(layout.uiWidgetRects.values()) : [];
  for (let i = widgets.length - 1; i >= 0; i -= 1) {
    const item = widgets[i];
    if (!isNodeVisibleInView(item.node, layout.activeView)) continue;
    if (hitRect(item.rect, wx, wy)) {
      return { kind: "node", nodeId: item.node.id, viewTabId: null, filePath: null, folderId: null };
    }
  }

  // 3. Expanded Symbol Rows inside File Cards
  for (const card of layout.fileCards || []) {
    if (!card.expanded) continue;
    for (const sym of card.symbols || []) {
      if (hitRect(sym.rect, wx, wy)) {
        return { kind: "node", nodeId: sym.node.id, viewTabId: null, filePath: null, folderId: null };
      }
    }
  }

  // 5. File Card Headers / Collapsed File Cards
  for (const card of layout.fileCards || []) {
    const target = card.expanded ? card.headerRect : card.rect;
    if (hitRect(target, wx, wy)) {
      return { kind: "file", nodeId: null, viewTabId: null, filePath: card.file.path, folderId: null };
    }
  }

  // 6. Folder Headers / Collapsed Folder Boxes
  for (const box of layout.folderBoxes || []) {
    const target = box.collapsed ? box.rect : box.headerRect;
    if (hitRect(target, wx, wy)) {
      return { kind: "folder", nodeId: null, viewTabId: null, filePath: null, folderId: box.folder.id };
    }
  }

  return miss;
}
