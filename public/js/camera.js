/**
 * Pure 3D perspective camera math, smooth spring presets (including adaptive
 * 2x2 / 4x1 Exposé layout for maximum screen utilization), inspector framing
 * offset, and exact ray-plane picking.
 */

import { PLANE_HEIGHT, PLANE_WIDTH, isNodeVisibleInView, planeIndexToZ } from "./layout.js";

export const EXPOSE_GAP = 0.46;
export const EXPOSE_GAP_Y = 0.42;

export const CAMERA_PRESETS = Object.freeze({
  isometric: Object.freeze({ yaw: -0.56, pitch: 0.24, distance: 10.6, panX: 0, panY: 0, expose: 0 }),
  front: Object.freeze({ yaw: 0.0, pitch: 0.0, distance: 8.4, panX: 0, panY: 0, expose: 0 }),
  side: Object.freeze({ yaw: -1.16, pitch: 0.14, distance: 11.4, panX: 0, panY: 0, expose: 0 }),
  expose: Object.freeze({ yaw: 0.0, pitch: 0.0, distance: 11.8, panX: 0, panY: 0, expose: 1 }),
});

export const MIN_PITCH = -1.1;
export const MAX_PITCH = 1.1;
export const MIN_DISTANCE = 4.6;
export const MAX_DISTANCE = 34.0;

export function computeExposeLayout(viewportWidth = 1280, viewportHeight = 800, inspectorOpen = false) {
  const availW = Math.max(320, viewportWidth - (inspectorOpen && viewportWidth >= 920 ? 440 : 64));
  const availH = Math.max(240, viewportHeight - 176);
  const focal = getFocalLength(viewportWidth, viewportHeight);

  let best = { cols: 2, rows: 2, maxScale: 0 };
  for (const [cols, rows] of [[2, 2], [4, 1]]) {
    const totalW = cols * PLANE_WIDTH + (cols - 1) * EXPOSE_GAP;
    const totalH = rows * PLANE_HEIGHT + (rows - 1) * EXPOSE_GAP_Y;
    const maxScale = Math.min(availW / totalW, availH / totalH);
    if (maxScale > best.maxScale) best = { cols, rows, maxScale };
  }
  const distance = Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, focal / (best.maxScale * 0.96)));
  return { cols: best.cols, rows: best.rows, distance };
}

export function createCameraState(presetName = "isometric") {
  const base = CAMERA_PRESETS[presetName] || CAMERA_PRESETS.isometric;
  return {
    yaw: base.yaw,
    pitch: base.pitch,
    distance: base.distance,
    panX: base.panX,
    panY: base.panY,
    expose: base.expose,
    exposeCols: 2,
    viewOffsetX: 0,
    target: { ...base, viewOffsetX: 0 },
    preset: presetName,
  };
}

export function updateCameraViewport(camera, viewportWidth, viewportHeight, inspectorOpen = false) {
  const fit = computeExposeLayout(viewportWidth, viewportHeight, inspectorOpen);
  camera.exposeCols = fit.cols;
  if (camera.preset === "expose") {
    camera.target.distance = fit.distance;
  }
}

export function setCameraPreset(camera, presetName, viewportWidth = null, viewportHeight = null, inspectorOpen = false) {
  const preset = CAMERA_PRESETS[presetName];
  if (!preset) return;
  camera.preset = presetName;
  let distance = preset.distance;
  if (presetName === "expose" && viewportWidth && viewportHeight) {
    const fit = computeExposeLayout(viewportWidth, viewportHeight, inspectorOpen);
    camera.exposeCols = fit.cols;
    distance = fit.distance;
  }
  camera.target = { ...preset, distance, viewOffsetX: camera.target.viewOffsetX || 0 };
}

export function setInspectorOffset(camera, offsetPx) {
  camera.target.viewOffsetX = offsetPx;
}

export function stepCamera(camera, alpha = 0.16) {
  const t = camera.target;
  const keys = ["yaw", "pitch", "distance", "panX", "panY", "expose", "viewOffsetX"];
  let moving = false;
  for (const key of keys) {
    const diff = t[key] - camera[key];
    if (Math.abs(diff) > 0.001) {
      camera[key] += diff * alpha;
      moving = true;
    } else {
      camera[key] = t[key];
    }
  }
  return moving;
}

export function clampCameraTarget(camera) {
  camera.target.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, camera.target.pitch));
  camera.target.distance = Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, camera.target.distance));
  const panLimitX = camera.target.expose > 0.5 ? 11.0 : 4.5;
  const panLimitY = camera.target.expose > 0.5 ? 5.5 : 3.5;
  camera.target.panX = Math.max(-panLimitX, Math.min(panLimitX, camera.target.panX));
  camera.target.panY = Math.max(-panLimitY, Math.min(panLimitY, camera.target.panY));
}

export function getPlaneTransform(planeId, zSpacing, camera) {
  const ex = camera.expose || 0;
  const cols = camera.exposeCols === 4 ? 4 : 2;
  if (cols === 4) {
    return {
      offsetX: (planeId - 2.5) * (PLANE_WIDTH + EXPOSE_GAP) * ex,
      offsetY: 0,
      z: planeIndexToZ(planeId, zSpacing) * (1 - ex),
    };
  }
  const col = (planeId - 1) % 2;
  const row = Math.floor((planeId - 1) / 2);
  return {
    offsetX: (col - 0.5) * (PLANE_WIDTH + EXPOSE_GAP) * ex,
    offsetY: (row - 0.5) * (PLANE_HEIGHT + EXPOSE_GAP_Y) * ex,
    z: planeIndexToZ(planeId, zSpacing) * (1 - ex),
  };
}

function getFocalLength(viewportWidth, viewportHeight) {
  return Math.min(viewportWidth, viewportHeight) * 1.18;
}

export function worldToCamera(wx, wy, wz, camera) {
  const x0 = wx - camera.panX;
  const y0 = wy - camera.panY;
  const z0 = wz;

  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const x1 = x0 * cosY + z0 * sinY;
  const z1 = -x0 * sinY + z0 * cosY;

  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const y2 = y0 * cosP - z1 * sinP;
  const z2 = y0 * sinP + z1 * cosP;

  return { x: x1, y: y2, z: camera.distance - z2 };
}

export function projectPoint(wx, wy, wz, camera, viewportWidth, viewportHeight) {
  const cam = worldToCamera(wx, wy, wz, camera);
  const depth = Math.max(0.25, cam.z);
  const focal = getFocalLength(viewportWidth, viewportHeight);
  const scale = focal / depth;
  const centerX = viewportWidth * 0.5 + (camera.viewOffsetX || 0);
  return {
    sx: centerX + cam.x * scale,
    sy: viewportHeight * 0.5 + cam.y * scale,
    scale,
    depth,
    visible: cam.z > 0.25,
  };
}

function cameraToWorldPoint(cx, cy, cz, camera) {
  const z2 = camera.distance - cz;
  const y2 = cy;
  const x1 = cx;

  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const y0 = y2 * cosP + z2 * sinP;
  const z1 = -y2 * sinP + z2 * cosP;

  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const x0 = x1 * cosY - z1 * sinY;
  const z0 = x1 * sinY + z1 * cosY;

  return { x: x0 + camera.panX, y: y0 + camera.panY, z: z0 };
}

export function screenToWorldRay(sx, sy, camera, viewportWidth, viewportHeight) {
  const focal = getFocalLength(viewportWidth, viewportHeight);
  const centerX = viewportWidth * 0.5 + (camera.viewOffsetX || 0);
  const dx = (sx - centerX) / focal;
  const dy = (sy - viewportHeight * 0.5) / focal;

  const origin = cameraToWorldPoint(0, 0, 0, camera);
  const p1 = cameraToWorldPoint(dx, dy, 1, camera);
  return {
    origin,
    dir: { x: p1.x - origin.x, y: p1.y - origin.y, z: p1.z - origin.z },
  };
}

export function getPlanesSortedBackToFront(visiblePlanes, zSpacing, camera) {
  const scored = visiblePlanes.map((planeId) => {
    const { offsetX, offsetY, z } = getPlaneTransform(planeId, zSpacing, camera);
    const cam = worldToCamera(offsetX, offsetY, z, camera);
    return { planeId, offsetX, offsetY, z, depth: cam.z };
  });
  scored.sort((a, b) => b.depth - a.depth);
  return scored;
}

export function isFrontFlatMode(camera) {
  return (camera.expose || 0) < 0.05 && Math.abs(camera.yaw) < 0.08 && Math.abs(camera.pitch) < 0.08;
}

export function pickAtScreen(
  sx,
  sy,
  layout,
  visiblePlanes,
  zSpacing,
  camera,
  viewportWidth,
  viewportHeight
) {
  if (!layout || visiblePlanes.length === 0) return { nodeId: null, viewTabId: null };
  const ray = screenToWorldRay(sx, sy, camera, viewportWidth, viewportHeight);
  const frontToBack = getPlanesSortedBackToFront(visiblePlanes, zSpacing, camera).reverse();

  const halfW = PLANE_WIDTH / 2;
  const halfH = PLANE_HEIGHT / 2;

  for (const { planeId, offsetX, offsetY, z } of frontToBack) {
    if (Math.abs(ray.dir.z) < 1e-6) continue;
    const t = (z - ray.origin.z) / ray.dir.z;
    if (t <= 0.1) continue;
    const hx = ray.origin.x + t * ray.dir.x - offsetX;
    const hy = ray.origin.y + t * ray.dir.y - offsetY;
    if (hx < -halfW || hx > halfW || hy < -halfH || hy > halfH) continue;

    if (planeId === 1) {
      for (const tab of layout.viewTabRects || []) {
        const r = tab.rect;
        if (hx >= r.x && hx <= r.x + r.w && hy >= r.y && hy <= r.y + r.h) {
          return { nodeId: tab.navNodeId, viewTabId: tab.viewId };
        }
      }
    }

    const planeNodes = layout.nodesByPlane.get(planeId) || [];
    for (let i = planeNodes.length - 1; i >= 0; i -= 1) {
      const node = planeNodes[i];
      if (!isNodeVisibleInView(node, layout.activeView)) continue;
      const placed = layout.placedNodes.get(node.id);
      if (!placed) continue;
      const r = placed.rect;
      if (hx >= r.x && hx <= r.x + r.w && hy >= r.y && hy <= r.y + r.h) {
        return { nodeId: placed.node.id, viewTabId: null };
      }
    }

    if (planeId === 1 && isFrontFlatMode(camera)) {
      return { nodeId: null, viewTabId: null };
    }
  }
  return { nodeId: null, viewTabId: null };
}

export function pickNodeAtScreen(
  sx,
  sy,
  layout,
  visiblePlanes,
  zSpacing,
  camera,
  viewportWidth,
  viewportHeight
) {
  return pickAtScreen(
    sx,
    sy,
    layout,
    visiblePlanes,
    zSpacing,
    camera,
    viewportWidth,
    viewportHeight
  ).nodeId;
}
