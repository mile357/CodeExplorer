/**
 * Deterministic hierarchical Atlas model: groups non-Plane-1 symbols by exact
 * filePath (zero file shredding), routes files into architectural columns and
 * optional Shared Foundation rail, and aggregates folder neighborhoods.
 * Zero DOM dependency.
 */

import { PLANE_DEFINITIONS, computeFanOut } from "./schema.js";

export const COLUMN_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 0, code: "01", label: "NEAR UI", shortLabel: "Near UI" }),
  Object.freeze({ id: 1, code: "02", label: "CORE & STATE", shortLabel: "Core & State" }),
  Object.freeze({ id: 2, code: "03", label: "API & SERVER", shortLabel: "API & Server" }),
]);

const SEVERITY_RANK = Object.freeze({ low: 0, moderate: 1, high: 2 });
const UTIL_PATH_RE = /(?:^|\/)(?:utils?|lib|shared)\//i;
const API_PATH_RE = /^(?:api|server|routes)\//i;

function getFolderFromPath(filePath) {
  const idx = String(filePath || "").lastIndexOf("/");
  return idx >= 0 ? filePath.slice(0, idx) : "";
}

function getFileNameFromPath(filePath) {
  const parts = String(filePath || "").split("/");
  return parts[parts.length - 1] || filePath;
}

function inferBoundary(nodes, meta) {
  if (meta?.boundary) return meta.boundary;
  const bounds = new Set(nodes.map((n) => n.boundary).filter(Boolean));
  if (bounds.has("network")) return "network";
  if (bounds.has("mock")) return "mock";
  if (bounds.has("storage")) return "storage";
  return "browser";
}

function inferRole(filePath, nodes, meta) {
  if (meta?.role) return meta.role;
  const hasNetOrEndpoint = nodes.some(
    (n) => n.boundary === "network" || n.boundary === "mock" || n.kind === "endpoint"
  );
  if (API_PATH_RE.test(filePath) || hasNetOrEndpoint) {
    return filePath.startsWith("server/") ? "backend" : "api";
  }
  const p2Count = nodes.filter((n) => n.plane === 2).length;
  if (p2Count * 2 > nodes.length) {
    const allStyles = nodes.every((n) => n.kind === "style");
    return allStyles ? "style" : "component";
  }
  return "logic";
}

function assignColumn(filePath, role, nodes) {
  if (
    role === "api" ||
    role === "backend" ||
    API_PATH_RE.test(filePath) ||
    nodes.some((n) => n.boundary === "network" || n.boundary === "mock")
  ) {
    return 2;
  }
  const p2Count = nodes.filter((n) => n.plane === 2).length;
  if (role === "component" || role === "style" || p2Count * 2 > nodes.length) {
    return 0;
  }
  return 1;
}

function pickPlaneColorId(column, nodes) {
  if (column === 0) return 2;
  if (column === 2) return 4;
  const validPlanes = new Set(PLANE_DEFINITIONS.map((p) => p.id));
  const allP4 = nodes.length > 0 && nodes.every((n) => n.plane === 4);
  if (allP4 && validPlanes.has(4)) return 4;
  return 3;
}

function sortFileNodes(nodes) {
  return nodes.slice().sort((a, b) => {
    const aStore = a.kind === "store" ? 0 : 1;
    const bStore = b.kind === "store" ? 0 : 1;
    if (aStore !== bStore) return aStore - bStore;
    if (a.lineStart !== b.lineStart) return a.lineStart - b.lineStart;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function buildAtlasModel(graph, precomputedFanOut = null) {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const rawFiles = Array.isArray(graph?.files) ? graph.files : [];

  const metaByPath = new Map();
  for (const f of rawFiles) {
    if (f?.path) metaByPath.set(f.path, f);
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const p1Ids = new Set(nodes.filter((n) => n.plane === 1).map((n) => n.id));

  const fanOutById = precomputedFanOut || new Map();
  if (!precomputedFanOut) {
    for (const node of nodes) {
      fanOutById.set(node.id, computeFanOut(graph, node.id));
    }
  }

  // Group non-P1 nodes by exact filePath (zero file shredding)
  const nodesByPath = new Map();
  for (const node of nodes) {
    if (node.plane === 1) continue;
    if (!nodesByPath.has(node.filePath)) nodesByPath.set(node.filePath, []);
    nodesByPath.get(node.filePath).push(node);
  }

  // Direct P1 triggers, external fan-in count, and synthesized outgoing file imports
  const uiTriggersByPath = new Map();
  const externalFanInByPath = new Map();
  const outgoingFilesByPath = new Map();

  for (const edge of edges) {
    const src = nodeById.get(edge.from);
    const dst = nodeById.get(edge.to);
    if (!src || !dst) continue;
    if (dst.plane !== 1) {
      if (p1Ids.has(src.id)) {
        if (!uiTriggersByPath.has(dst.filePath)) uiTriggersByPath.set(dst.filePath, new Set());
        uiTriggersByPath.get(dst.filePath).add(src.id);
      }
      if (src.filePath !== dst.filePath) {
        externalFanInByPath.set(dst.filePath, (externalFanInByPath.get(dst.filePath) || 0) + 1);
      }
    }
    if (src.plane !== 1 && dst.plane !== 1 && src.filePath !== dst.filePath) {
      if (!outgoingFilesByPath.has(src.filePath)) outgoingFilesByPath.set(src.filePath, new Set());
      outgoingFilesByPath.get(src.filePath).add(dst.filePath);
    }
  }

  const filesByPath = new Map();
  const pathSet = new Set(nodesByPath.keys());
  for (const [fp, meta] of metaByPath.entries()) {
    if (meta.role === "ui" && !nodesByPath.has(fp)) continue;
    pathSet.add(fp);
  }
  const sortedPaths = Array.from(pathSet).sort((a, b) => a.localeCompare(b));

  for (const filePath of sortedPaths) {
    const meta = metaByPath.get(filePath);
    const fileNodes = sortFileNodes(nodesByPath.get(filePath) || []);
    const isUntraced = fileNodes.length === 0;
    const folder = typeof meta?.folder === "string" ? meta.folder : getFolderFromPath(filePath);
    const boundary = inferBoundary(fileNodes, meta);
    const role = inferRole(filePath, fileNodes, meta);
    const column = assignColumn(filePath, role, fileNodes);
    const planeColorId = pickPlaneColorId(column, fileNodes);
    const lineCount =
      Number.isInteger(meta?.lineCount) && meta.lineCount >= 1
        ? meta.lineCount
        : Math.max(1, ...fileNodes.map((n) => n.lineEnd || n.lineStart || 1), 1);

    let maxTouchedFiles = 0;
    let fanOutSeverity = "low";
    let isOrphan = !isUntraced && fileNodes.length > 0;
    for (const n of fileNodes) {
      const fo = fanOutById.get(n.id);
      if (!fo) continue;
      if (fo.touchedFiles > maxTouchedFiles) maxTouchedFiles = fo.touchedFiles;
      if (SEVERITY_RANK[fo.severity] > SEVERITY_RANK[fanOutSeverity]) {
        fanOutSeverity = fo.severity;
      }
      if (!fo.isOrphan) isOrphan = false;
    }

    const imports = Array.isArray(meta?.imports)
      ? meta.imports.slice()
      : Array.from(outgoingFilesByPath.get(filePath) || []).sort();
    const uiNodeIds = Array.from(uiTriggersByPath.get(filePath) || []).sort();

    filesByPath.set(filePath, {
      path: filePath,
      name: getFileNameFromPath(filePath),
      folder,
      column,
      isSharedRail: false,
      isUntraced,
      role,
      planeColorId,
      boundary,
      lineCount,
      nodes: fileNodes,
      symbolCount: fileNodes.length,
      fanOutSeverity,
      maxTouchedFiles,
      isOrphan,
      imports,
      uiNodeIds,
    });
  }

  const totalCodeFiles = filesByPath.size;
  const sharedFiles = [];

  if (totalCodeFiles >= 12) {
    for (const file of filesByPath.values()) {
      const fanIn = externalFanInByPath.get(file.path) || 0;
      if (UTIL_PATH_RE.test(file.path) && file.uiNodeIds.length === 0 && fanIn >= 3) {
        file.isSharedRail = true;
        sharedFiles.push(file);
      }
    }
  }

  // Group non-shared files into folders per column
  const folderColsSeen = new Map();
  for (const file of filesByPath.values()) {
    if (file.isSharedRail) continue;
    if (!folderColsSeen.has(file.folder)) folderColsSeen.set(file.folder, new Set());
    folderColsSeen.get(file.folder).add(file.column);
  }

  const defaultCollapsed = totalCodeFiles > 40;
  const folderMap = new Map();

  for (const file of filesByPath.values()) {
    if (file.isSharedRail) continue;
    const key = `${file.column}::${file.folder}`;
    if (!folderMap.has(key)) {
      const multiCol = (folderColsSeen.get(file.folder)?.size || 0) > 1;
      const id =
        file.folder === ""
          ? `folder:__root__${file.column}`
          : multiCol
            ? `folder:${file.column}:${file.folder}`
            : `folder:${file.folder}`;
      folderMap.set(key, {
        id,
        path: file.folder,
        label: file.folder || "root",
        column: file.column,
        files: [],
        totalSymbols: 0,
        hotspotCount: 0,
        defaultCollapsed,
      });
    }
    const entry = folderMap.get(key);
    entry.files.push(file);
    entry.totalSymbols += file.symbolCount;
    if (file.fanOutSeverity === "high") entry.hotspotCount += 1;
  }

  const folders = Array.from(folderMap.values()).sort((a, b) => {
    if (a.column !== b.column) return a.column - b.column;
    if (a.path !== b.path) return a.path.localeCompare(b.path);
    return a.id.localeCompare(b.id);
  });

  return { filesByPath, folders, sharedFiles, totalCodeFiles };
}
