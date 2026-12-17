/**
 * Pure 2D orthographic Living Atlas layout engine.
 * Computes UI Wireframe Stage, Folder Neighborhoods, Proportional/Unfolding
 * File Cards, Nested Symbol Rows, Shared Foundation Rail, and optional in-place Isolation.
 * Zero DOM dependency.
 */

import { COLUMN_DEFINITIONS, buildAtlasModel } from "./atlas-tree.js";
import { PLANE_DEFINITIONS, computeFanOut } from "./schema.js";

export const UI_STAGE_WIDTH = 440;
export const UI_STAGE_HEIGHT = 480;

const M = {
  stagePadX: 20, stagePadTop: 64, stagePadBottom: 36,
  colStartX: UI_STAGE_WIDTH + 96, colW: 256, colGap: 64, meridianGap: 88,
  colHeaderY: -42, colHeaderH: 28,
  folderHeaderH: 30, folderCollapsedH: 52, folderPadX: 10, folderPadTop: 8, folderPadBottom: 10, folderGapY: 16,
  fileHeaderH: 34, fileGapY: 9, rowH: 30, rowRichH: 44, rowGap: 6, rowPadX: 9,
};

export function isNodeVisibleInView(node, activeView) {
  if (node.plane !== 1) return true;
  if (!node.view || node.view === "shared") return true;
  return node.view === activeView;
}

export function getShortFileName(filePath) {
  const parts = String(filePath || "").split("/");
  return parts[parts.length - 1] || filePath;
}

const makeRect = (x, y, w, h) => ({ x, y, w, h, cx: x + w / 2, cy: y + h / 2 });
const toSet = (v) => (v instanceof Set ? v : new Set(Array.isArray(v) ? v : []));
const makePlaced = (node, rect, fanOut, filePath, isCollapsedProxy) => ({
  node, rect, fanOut, filePath, isCollapsedProxy,
  anchorLeft: { x: rect.x, y: rect.cy },
  anchorRight: { x: rect.x + rect.w, y: rect.cy },
});

function viewportToStageRect(b, vpW, vpH) {
  const innerW = UI_STAGE_WIDTH - M.stagePadX * 2;
  const innerH = UI_STAGE_HEIGHT - M.stagePadTop - M.stagePadBottom;
  const nx = Math.max(0, Math.min(1, b.x / vpW));
  const ny = Math.max(0, Math.min(1, b.y / vpH));
  const nw = Math.max(0.06, Math.min(1 - nx, b.w / vpW));
  const nh = Math.max(0.055, Math.min(1 - ny, b.h / vpH));
  return makeRect(M.stagePadX + nx * innerW, M.stagePadTop + ny * innerH, nw * innerW, nh * innerH);
}

function placeStageWidgets(p1List, vpW, vpH, fanOutById, placedNodes) {
  const uiWidgetRects = new Map();
  const allBounded = p1List.length > 0 && p1List.every((n) => n.bounds);
  const innerW = UI_STAGE_WIDTH - M.stagePadX * 2;
  const innerH = UI_STAGE_HEIGHT - M.stagePadTop - M.stagePadBottom;
  const cols = p1List.length <= 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(p1List.length / cols));
  const cellW = (innerW - 14 * (cols - 1)) / cols;
  const cellH = Math.min(64, (innerH - 14 * (rows - 1)) / rows);
  p1List.forEach((node, idx) => {
    const rect = allBounded
      ? viewportToStageRect(node.bounds, vpW, vpH)
      : makeRect(M.stagePadX + (idx % cols) * (cellW + 14), M.stagePadTop + Math.floor(idx / cols) * (cellH + 14), cellW, cellH);
    const fanOut = fanOutById.get(node.id);
    uiWidgetRects.set(node.id, { node, rect, fanOut });
    placedNodes.set(node.id, makePlaced(node, rect, fanOut, node.filePath, false));
  });
  return uiWidgetRects;
}

function computeViewTabRects(p1List, placedNodes) {
  const standalone = p1List.filter((n) => n.uiMeta?.widget === "tab" && n.uiMeta.tabId);
  if (standalone.length > 0) {
    return standalone.map((n) => placedNodes.get(n.id)).filter(Boolean).map((p) => ({
      viewId: p.node.uiMeta.tabId, label: p.node.uiMeta.buttonText || p.node.label,
      navNodeId: p.node.id, isStandaloneTab: true, rect: p.rect,
    }));
  }
  const navNode = p1List.find((n) => n.uiMeta?.widget === "nav" && Array.isArray(n.uiMeta.tabs));
  if (!navNode || !placedNodes.has(navNode.id)) return [];
  const nr = placedNodes.get(navNode.id).rect;
  const tabs = navNode.uiMeta.tabs;
  const tabW = (nr.w - 4 * (tabs.length - 1)) / Math.max(1, tabs.length);
  return tabs.map((tab, idx) => ({
    viewId: tab.id, label: tab.label, navNodeId: navNode.id, isStandaloneTab: false,
    rect: makeRect(nr.x + idx * (tabW + 4), nr.y, tabW, nr.h),
  }));
}

function computeTriggerAffinityY(nodes, edges, uiWidgetRects) {
  const hintY = new Map();
  for (const [id, entry] of uiWidgetRects) hintY.set(id, entry.rect.cy);
  const incoming = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of edges) if (incoming.has(edge.to)) incoming.get(edge.to).push(edge.from);
  for (let pass = 0; pass < 4; pass += 1) {
    for (const node of nodes) {
      if (hintY.has(node.id)) continue;
      const vals = incoming.get(node.id).map((id) => hintY.get(id)).filter((v) => v !== undefined);
      if (vals.length > 0) hintY.set(node.id, vals.reduce((a, b) => a + b, 0) / vals.length);
    }
  }
  return hintY;
}

const avgHint = (items, getVal) => {
  const vals = items.map(getVal).filter((v) => Number.isFinite(v));
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : Infinity;
};

function buildFileCard(file, x, y, w, expanded, activeInFocus, activeFocusIds, fanOutById, placedNodes) {
  const headerRect = makeRect(x, y, w, M.fileHeaderH);
  const symbols = [];
  let h;
  if (expanded && file.nodes.length > 0) {
    let sy = y + M.fileHeaderH + 4;
    const symW = w - M.rowPadX * 2;
    for (const node of file.nodes) {
      const hasSummaryLine = Boolean(activeInFocus && activeFocusIds.has(node.id) && node.summary);
      const rh = hasSummaryLine ? M.rowRichH : M.rowH;
      const symRect = makeRect(x + M.rowPadX, sy, symW, rh);
      const fo = fanOutById.get(node.id);
      symbols.push({ node, rect: symRect, fanOut: fo, hasSummaryLine });
      placedNodes.set(node.id, makePlaced(node, symRect, fo, file.path, false));
      sy += rh + M.rowGap;
    }
    h = sy - M.rowGap + 9 - y;
  } else {
    const weight = file.isUntraced ? 0 : Math.min(1, Math.max(0, (file.symbolCount - 1) * 0.14 + Math.min(file.lineCount, 240) / 480));
    h = file.isUntraced ? 36 : Math.round(42 + weight * 10);
    const cardRect = makeRect(x, y, w, h);
    for (const node of file.nodes) placedNodes.set(node.id, makePlaced(node, cardRect, fanOutById.get(node.id), file.path, true));
  }
  return { file, rect: makeRect(x, y, w, h), headerRect, expanded, activeInFocus, symbols };
}

function isFileActive(file, opts) {
  return file.path === opts.focusFilePath || file.nodes.some((n) => opts.activeFocusIds.has(n.id));
}

function layoutAtlasMode(atlasModel, triggerHintY, fanOutById, placedNodes, opts) {
  const columns = [], folderBoxes = [], fileCards = [];
  const isolate = Boolean(opts.isolateActive && (opts.activeFocusIds.size > 0 || opts.focusFilePath));
  let maxColBottom = UI_STAGE_HEIGHT;
  let nextColX = M.colStartX;
  let meridianX = null;

  for (const colDef of COLUMN_DEFINITIONS) {
    const colFolders = atlasModel.folders
      .filter((f) => f.column === colDef.id)
      .map((folder) => {
        const visibleFiles = isolate ? folder.files.filter((f) => isFileActive(f, opts)) : folder.files;
        return { folder, visibleFiles, avgY: avgHint(visibleFiles, (f) => avgHint(f.nodes, (n) => triggerHintY.get(n.id))) };
      })
      .filter((item) => item.visibleFiles.length > 0)
      .sort((a, b) => (Math.abs(a.avgY - b.avgY) > 1 ? a.avgY - b.avgY : a.folder.path.localeCompare(b.folder.path)));
    if (colFolders.length === 0) continue;
    if (columns.length > 0) {
      if (colDef.id === 2) {
        meridianX = nextColX + M.meridianGap / 2;
        nextColX += M.meridianGap;
      } else {
        nextColX += M.colGap;
      }
    } else if (colDef.id === 2) {
      meridianX = nextColX - M.meridianGap / 2;
    }
    const colX = nextColX;
    nextColX += M.colW;
    columns.push({ ...colDef, ...makeRect(colX, M.colHeaderY, M.colW, M.colHeaderH) });

    let curY = 0;
    for (const { folder, visibleFiles } of colFolders) {
      const files = visibleFiles
        .map((file) => ({ file, avgY: avgHint(file.nodes, (n) => triggerHintY.get(n.id)) }))
        .sort((a, b) => (Math.abs(a.avgY - b.avgY) > 1 ? a.avgY - b.avgY : a.file.path.localeCompare(b.file.path)))
        .map((x) => x.file);
      const hasFocus = files.some((f) => isFileActive(f, opts));
      const collapsed = !isolate && !opts.expandAll && !hasFocus && (opts.hasExplicitCollapsed ? opts.collapsedFolders.has(folder.id) : folder.defaultCollapsed);
      const headerRect = makeRect(colX, curY, M.colW, M.folderHeaderH);

      if (collapsed) {
        const folderRect = makeRect(colX, curY, M.colW, M.folderCollapsedH);
        folderBoxes.push({ folder, rect: folderRect, headerRect, collapsed: true });
        for (const f of files) for (const n of f.nodes) placedNodes.set(n.id, makePlaced(n, folderRect, fanOutById.get(n.id), f.path, true));
        curY += M.folderCollapsedH + M.folderGapY;
      } else {
        let fy = curY + M.folderHeaderH + M.folderPadTop;
        for (const file of files) {
          const activeInFocus = isFileActive(file, opts);
          const card = buildFileCard(file, colX + M.folderPadX, fy, M.colW - M.folderPadX * 2, opts.expandAll || opts.expandedFiles.has(file.path) || activeInFocus, activeInFocus, opts.activeFocusIds, fanOutById, placedNodes);
          fileCards.push(card);
          fy += card.rect.h + M.fileGapY;
        }
        const folderH = fy - M.fileGapY + M.folderPadBottom - curY;
        folderBoxes.push({ folder, rect: makeRect(colX, curY, M.colW, folderH), headerRect, collapsed: false });
        curY += folderH + M.folderGapY;
      }
    }
    maxColBottom = Math.max(maxColBottom, curY - M.folderGapY);
  }

  let sharedRailRect = null;
  const visibleShared = isolate ? atlasModel.sharedFiles.filter((f) => isFileActive(f, opts)) : atlasModel.sharedFiles;
  if (visibleShared.length > 0) {
    const lastCol = columns[columns.length - 1];
    const railW = Math.max(M.colW * 2 + M.colGap, lastCol ? lastCol.x + lastCol.w - M.colStartX : M.colW * 2);
    const railY = maxColBottom + 36;
    let rx = M.colStartX + 12, ry = railY + 38, rowMaxH = 0;
    for (const file of visibleShared) {
      if (rx + 224 > M.colStartX + railW - 12) { rx = M.colStartX + 12; ry += rowMaxH + M.fileGapY; rowMaxH = 0; }
      const activeInFocus = isFileActive(file, opts);
      const card = buildFileCard(file, rx, ry, 224, opts.expandAll || opts.expandedFiles.has(file.path) || activeInFocus, activeInFocus, opts.activeFocusIds, fanOutById, placedNodes);
      fileCards.push(card);
      rowMaxH = Math.max(rowMaxH, card.rect.h);
      rx += 236;
    }
    sharedRailRect = makeRect(M.colStartX, railY, railW, ry + rowMaxH + 14 - railY);
  }
  return { columns, meridianX, sharedRailRect, folderBoxes, fileCards };
}

export function buildAtlasLayout(graph, options = {}) {
  const raw = typeof options === "string" ? { activeView: options } : options || {};
  const opts = {
    expandedFiles: toSet(raw.expandedFiles),
    hasExplicitCollapsed: raw.collapsedFolders instanceof Set || Array.isArray(raw.collapsedFolders),
    collapsedFolders: toSet(raw.collapsedFolders),
    expandAll: Boolean(raw.expandAll),
    isolateActive: Boolean(raw.isolateActive),
    activeFocusIds: toSet(raw.activeFocusIds),
    focusNodeId: raw.focusNodeId || null,
    focusFilePath: raw.focusFilePath || null,
  };
  const nodes = graph?.nodes || [], edges = graph?.edges || [];
  const vp = graph?.viewport || { width: 1200, height: 720 };
  const vpW = Math.max(320, vp.width || 1200), vpH = Math.max(240, vp.height || 720);
  const activeView = raw.activeView || graph?.uiShell?.defaultView || "tasks";

  const nodesByPlane = new Map(PLANE_DEFINITIONS.map((p) => [p.id, []]));
  const fanOutById = new Map();
  for (const node of nodes) {
    if (nodesByPlane.has(node.plane)) nodesByPlane.get(node.plane).push(node);
    fanOutById.set(node.id, computeFanOut(graph, node.id));
  }

  const atlasModel = buildAtlasModel(graph, fanOutById);
  const uiStageRect = makeRect(0, 0, UI_STAGE_WIDTH, UI_STAGE_HEIGHT);
  const placedNodes = new Map();
  const p1List = nodesByPlane.get(1) || [];
  const uiWidgetRects = placeStageWidgets(p1List, vpW, vpH, fanOutById, placedNodes);
  const viewTabRects = computeViewTabRects(p1List, placedNodes);
  const triggerHintY = computeTriggerAffinityY(nodes, edges, uiWidgetRects);

  const body = layoutAtlasMode(atlasModel, triggerHintY, fanOutById, placedNodes, opts);

  const rects = [uiStageRect, ...body.columns, ...body.folderBoxes.map((b) => b.rect), ...body.fileCards.map((c) => c.rect), body.sharedRailRect];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rects) if (r) { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); }
  if (body.meridianX !== null) minY = Math.min(minY, -68);
  const worldBounds = makeRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));

  return {
    graph, activeView, isolated: Boolean(opts.isolateActive && (opts.activeFocusIds.size > 0 || opts.focusFilePath)),
    viewport: { width: vpW, height: vpH }, uiShell: graph?.uiShell || null,
    nodesByPlane, edges, fanOutById, atlasModel, uiStageRect, uiWidgetRects, viewTabRects,
    ...body, placedNodes, worldBounds, viewportToStageRect: (b) => viewportToStageRect(b, vpW, vpH),
  };
}

export const buildSceneLayout = buildAtlasLayout;
