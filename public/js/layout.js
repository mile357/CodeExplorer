/**
 * Deterministic view-aware Plane 1 coordinate mapper and file-clustered,
 * trigger-aligned layout for Planes 2–4. Zero DOM dependency.
 */

import { PLANE_DEFINITIONS, computeFanOut } from "./schema.js";

export const PLANE_WIDTH = 5.6;
export const PLANE_HEIGHT = 3.5;

const PAD_X = 0.24;
const PAD_TOP = 0.44;
const PAD_BOTTOM = 0.22;

export function planeIndexToZ(planeId, zSpacing) {
  return (2.5 - planeId) * zSpacing;
}

export function isNodeVisibleInView(node, activeView) {
  if (node.plane !== 1) return true;
  if (!node.view || node.view === "shared") return true;
  return node.view === activeView;
}

export function getShortFileName(filePath) {
  const parts = String(filePath || "").split("/");
  return parts[parts.length - 1] || filePath;
}

function viewportToPlaneRect(b, vpW, vpH) {
  const innerW = PLANE_WIDTH - PAD_X * 2;
  const innerH = PLANE_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const originX = -PLANE_WIDTH / 2 + PAD_X;
  const originY = -PLANE_HEIGHT / 2 + PAD_TOP;

  const nx = Math.max(0, Math.min(1, b.x / vpW));
  const ny = Math.max(0, Math.min(1, b.y / vpH));
  const nw = Math.max(0.055, Math.min(1 - nx, b.w / vpW));
  const nh = Math.max(0.055, Math.min(1 - ny, b.h / vpH));

  const x = originX + nx * innerW;
  const y = originY + ny * innerH;
  const w = nw * innerW;
  const h = nh * innerH;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

function layoutGridNodes(nodes, planeId, triggerHintX) {
  const placed = new Map();
  if (nodes.length === 0) return placed;

  const innerW = PLANE_WIDTH - PAD_X * 2;
  const innerH = PLANE_HEIGHT - PAD_TOP - PAD_BOTTOM;

  // Sort by file cluster & trigger proximity (Plane 4 separates browser vs external boundary)
  const fileAvgX = new Map();
  const byFile = new Map();
  for (const n of nodes) {
    if (!byFile.has(n.filePath)) byFile.set(n.filePath, []);
    byFile.get(n.filePath).push(n);
  }
  for (const [fp, group] of byFile) {
    const xs = group.map((n) => triggerHintX.get(n.id)).filter((v) => v !== undefined);
    fileAvgX.set(fp, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  }

  const ordered = nodes.slice().sort((a, b) => {
    if (planeId === 4) {
      const aBrowser = a.boundary === "browser" ? 0 : 1;
      const bBrowser = b.boundary === "browser" ? 0 : 1;
      if (aBrowser !== bBrowser) return aBrowser - bBrowser;
    }
    const fa = fileAvgX.get(a.filePath) ?? 0;
    const fb = fileAvgX.get(b.filePath) ?? 0;
    if (Math.abs(fa - fb) > 0.01) return fa - fb;
    if (a.filePath !== b.filePath) return a.filePath.localeCompare(b.filePath);
    if (a.kind === "store" && b.kind !== "store") return -1;
    if (b.kind === "store" && a.kind !== "store") return 1;
    return a.lineStart - b.lineStart;
  });

  // Special clean split on Plane 4 when both browser and external nodes exist
  const hasBrowserP4 = planeId === 4 && ordered.some((n) => n.boundary === "browser");
  const hasExternalP4 = planeId === 4 && ordered.some((n) => n.boundary !== "browser");
  if (hasBrowserP4 && hasExternalP4) {
    const leftNodes = ordered.filter((n) => n.boundary === "browser");
    const rightNodes = ordered.filter((n) => n.boundary !== "browser");
    const splitX = -PLANE_WIDTH / 2 + PAD_X + innerW * 0.34;

    const placeCol = (list, minX, maxX, cols) => {
      const colW = maxX - minX;
      const rows = Math.ceil(list.length / cols);
      const gapX = 0.16;
      const gapY = 0.22;
      const cellW = Math.min(1.52, (colW - gapX * (cols - 1)) / cols);
      const cellH = Math.min(0.66, (innerH - gapY * (rows - 1)) / rows);
      const totalW = cols * cellW + (cols - 1) * gapX;
      const totalH = rows * cellH + (rows - 1) * gapY;
      const startX = minX + (colW - totalW) / 2;
      const startY = -PLANE_HEIGHT / 2 + PAD_TOP + 0.18 + (innerH - 0.18 - totalH) / 2;
      list.forEach((node, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        const x = startX + c * (cellW + gapX);
        const y = startY + r * (cellH + gapY);
        placed.set(node.id, { x, y, w: cellW, h: cellH, cx: x + cellW / 2, cy: y + cellH / 2 });
      });
    };

    placeCol(leftNodes, -PLANE_WIDTH / 2 + PAD_X, splitX - 0.16, 1);
    placeCol(rightNodes, splitX + 0.16, PLANE_WIDTH / 2 - PAD_X, rightNodes.length > 2 ? 2 : 1);
    return placed;
  }

  const cols =
    ordered.length <= 2
      ? ordered.length
      : ordered.length <= 6
        ? 3
        : Math.min(4, Math.ceil(Math.sqrt(ordered.length * 1.45)));
  const rows = Math.ceil(ordered.length / cols);

  const gapX = 0.17;
  const gapY = 0.2;
  const cellW = Math.min(1.56, (innerW - gapX * (cols - 1)) / cols);
  const cellH = Math.min(0.64, (innerH - gapY * (rows - 1)) / rows);

  const totalW = cols * cellW + (cols - 1) * gapX;
  const totalH = rows * cellH + (rows - 1) * gapY;
  const startX = -totalW / 2;
  const startY = -PLANE_HEIGHT / 2 + PAD_TOP + (innerH - totalH) / 2;

  ordered.forEach((node, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = startX + col * (cellW + gapX);
    const y = startY + row * (cellH + gapY);
    placed.set(node.id, { x, y, w: cellW, h: cellH, cx: x + cellW / 2, cy: y + cellH / 2 });
  });
  return placed;
}

export function buildSceneLayout(graph, activeView = null) {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const viewport = graph?.viewport || { width: 1200, height: 720 };
  const vpW = Math.max(320, viewport.width || 1200);
  const vpH = Math.max(240, viewport.height || 720);
  const resolvedView = activeView || graph?.uiShell?.defaultView || "tasks";

  const nodesByPlane = new Map(PLANE_DEFINITIONS.map((p) => [p.id, []]));
  for (const node of nodes) {
    if (nodesByPlane.has(node.plane)) nodesByPlane.get(node.plane).push(node);
  }

  const placedNodes = new Map();
  const fanOutById = new Map();
  for (const node of nodes) fanOutById.set(node.id, computeFanOut(graph, node.id));

  // Plane 1 placement first so Planes 2–4 can align horizontally near their triggers
  const p1List = nodesByPlane.get(1) || [];
  const p1AllBounded = p1List.length > 0 && p1List.every((n) => n.bounds);
  const p1Placed = p1AllBounded
    ? new Map(p1List.map((n) => [n.id, viewportToPlaneRect(n.bounds, vpW, vpH)]))
    : layoutGridNodes(p1List, 1, new Map());

  const triggerHintX = new Map();
  for (const node of p1List) {
    const rect = p1Placed.get(node.id);
    if (rect) {
      placedNodes.set(node.id, { node, rect, fanOut: fanOutById.get(node.id) });
      triggerHintX.set(node.id, rect.cx);
    }
  }

  // Propagate X hints downstream along edges so connected nodes cluster cleanly
  for (let pass = 0; pass < 3; pass += 1) {
    for (const edge of edges) {
      if (triggerHintX.has(edge.from) && !triggerHintX.has(edge.to)) {
        triggerHintX.set(edge.to, triggerHintX.get(edge.from));
      }
    }
  }

  for (const planeId of [2, 3, 4]) {
    const list = nodesByPlane.get(planeId) || [];
    const mapped = layoutGridNodes(list, planeId, triggerHintX);
    for (const [id, rect] of mapped) {
      const node = list.find((n) => n.id === id);
      placedNodes.set(id, { node, rect, fanOut: fanOutById.get(id) });
    }
  }

  // Compute view tab hit rectangles (supports both combined `nav` and standalone per-tab `tab` nodes)
  const viewTabRects = [];
  const standaloneTabs = p1List.filter((n) => n.uiMeta?.widget === "tab" && n.uiMeta.tabId);
  if (standaloneTabs.length > 0) {
    for (const tabNode of standaloneTabs) {
      const placed = placedNodes.get(tabNode.id);
      if (!placed) continue;
      viewTabRects.push({
        viewId: tabNode.uiMeta.tabId,
        label: tabNode.uiMeta.buttonText || tabNode.label,
        navNodeId: tabNode.id,
        isStandaloneTab: true,
        rect: placed.rect,
      });
    }
  } else {
    const navNode = p1List.find((n) => n.uiMeta?.widget === "nav" && Array.isArray(n.uiMeta.tabs));
    if (navNode && placedNodes.has(navNode.id)) {
      const nr = placedNodes.get(navNode.id).rect;
      const tabs = navNode.uiMeta.tabs;
      const gap = 0.06;
      const tabW = (nr.w - gap * (tabs.length - 1)) / tabs.length;
      tabs.forEach((tab, idx) => {
        const x = nr.x + idx * (tabW + gap);
        viewTabRects.push({
          viewId: tab.id,
          label: tab.label,
          navNodeId: navNode.id,
          isStandaloneTab: false,
          rect: { x, y: nr.y, w: tabW, h: nr.h, cx: x + tabW / 2, cy: nr.y + nr.h / 2 },
        });
      });
    }
  }

  const plane4SplitX = -PLANE_WIDTH / 2 + PAD_X + (PLANE_WIDTH - PAD_X * 2) * 0.34;
  const p4Nodes = nodesByPlane.get(4) || [];
  const hasPlane4BoundarySplit =
    p4Nodes.some((n) => n.boundary === "browser") && p4Nodes.some((n) => n.boundary !== "browser");

  return {
    graph,
    activeView: resolvedView,
    viewport: { width: vpW, height: vpH },
    uiShell: graph?.uiShell || null,
    nodesByPlane,
    placedNodes,
    edges,
    fanOutById,
    viewTabRects,
    plane4SplitX,
    hasPlane4BoundarySplit,
    viewportToPlaneRect: (b) => viewportToPlaneRect(b, vpW, vpH),
  };
}
