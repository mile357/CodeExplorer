/**
 * Canonical CodeExplorer client schema validator, traversal, and complexity engine.
 * Mirrors `code_explorer/schema.py` and `docs/CONTRACTS.md` verbatim.
 */

export const ALLOWED_PLANES = Object.freeze([1, 2, 3, 4]);

export const ALLOWED_EDGE_KINDS = Object.freeze([
  "renders", "styles", "triggers", "handles", "reads", "mutates", "fetches", "navigates",
]);

export const ALLOWED_BOUNDARIES = Object.freeze(["browser", "network", "storage", "mock"]);
export const ALLOWED_PERSISTENCE = Object.freeze(["memory", "localStorage", "remote", "mock"]);
export const ALLOWED_FILE_ROLES = Object.freeze(["ui", "component", "style", "logic", "api", "backend", "other"]);

export const PLANE_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 1, code: "01", label: "UI Wireframe", shortLabel: "UI" }),
  Object.freeze({ id: 2, code: "02", label: "Components & Styles", shortLabel: "Components" }),
  Object.freeze({ id: 3, code: "03", label: "Logic & State", shortLabel: "Logic" }),
  Object.freeze({ id: 4, code: "04", label: "Routes & Data", shortLabel: "Routes" }),
]);

export const FAN_OUT_MODERATE_FILES = 4;
export const FAN_OUT_HIGH_FILES = 6;

const isStrictInt = (v) => typeof v === "number" && Number.isInteger(v);
const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

function isSafeRelativePath(value) {
  if (!isNonEmptyString(value)) return false;
  const cleaned = value.replace(/\\/g, "/");
  if (cleaned.startsWith("/") || cleaned.split("/")[0].includes(":")) return false;
  const parts = cleaned.split("/").filter(Boolean);
  return parts.length > 0 && !parts.some((p) => p === "." || p === "..");
}

function validateUiShell(shell) {
  if (!shell || typeof shell !== "object" || Array.isArray(shell)) return ["uiShell must be an object"];
  const errors = [];
  if (shell.brand != null && typeof shell.brand !== "string") errors.push("uiShell.brand must be a string");
  if (shell.url != null && typeof shell.url !== "string") errors.push("uiShell.url must be a string");
  if (shell.defaultView != null && !isNonEmptyString(shell.defaultView)) errors.push("uiShell.defaultView must be a non-empty string");
  if (shell.views != null) {
    if (!Array.isArray(shell.views)) errors.push("uiShell.views must be an array");
    else {
      const seen = new Set();
      shell.views.forEach((v, idx) => {
        if (!v || typeof v !== "object" || !isNonEmptyString(v.id) || !isNonEmptyString(v.label)) errors.push(`uiShell.views[${idx}] must have non-empty id and label`);
        else if (seen.has(v.id)) errors.push(`Duplicate uiShell view id: ${v.id}`);
        else seen.add(v.id);
      });
    }
  }
  return errors;
}

function validateFiles(files) {
  if (!Array.isArray(files)) return ["files must be an array"];
  const errors = [];
  const seen = new Set();
  files.forEach((f, idx) => {
    const prefix = `files[${idx}]`;
    if (!f || typeof f !== "object" || Array.isArray(f)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!isSafeRelativePath(f.path)) errors.push(`${prefix}.path must be a safe relative path`);
    else if (seen.has(f.path)) errors.push(`Duplicate file path: ${f.path}`);
    else seen.add(f.path);
    if (typeof f.folder !== "string" || (f.folder !== "" && !isSafeRelativePath(f.folder))) {
      errors.push(`${prefix}.folder must be empty string or a safe relative path`);
    }
    if (!ALLOWED_FILE_ROLES.includes(f.role)) errors.push(`${prefix}.role must be valid`);
    if (f.boundary != null && !ALLOWED_BOUNDARIES.includes(f.boundary)) errors.push(`${prefix}.boundary must be valid`);
    if (!isStrictInt(f.lineCount) || f.lineCount < 1) errors.push(`${prefix}.lineCount must be an integer >= 1`);
    if (f.imports != null) {
      if (!Array.isArray(f.imports)) errors.push(`${prefix}.imports must be an array`);
      else f.imports.forEach((imp, j) => { if (!isSafeRelativePath(imp)) errors.push(`${prefix}.imports[${j}] must be a safe relative path`); });
    }
  });
  return errors;
}

export function validateGraph(graph) {
  if (!graph || typeof graph !== "object" || Array.isArray(graph)) {
    return ["Graph root must be a JSON object"];
  }
  const errors = [];
  if (!isNonEmptyString(graph.version)) errors.push("version must be a non-empty string");
  if (!isNonEmptyString(graph.projectName)) errors.push("projectName must be a non-empty string");

  if (graph.viewport != null) {
    if (typeof graph.viewport !== "object" || Array.isArray(graph.viewport)) errors.push("viewport must be an object");
    else for (const dim of ["width", "height"]) {
      if (!isFiniteNumber(graph.viewport[dim]) || graph.viewport[dim] <= 0) errors.push(`viewport.${dim} must be a finite number > 0`);
    }
  }
  if (graph.uiShell != null) errors.push(...validateUiShell(graph.uiShell));
  if (!Array.isArray(graph.nodes)) return [...errors, "nodes must be an array"];
  if (!Array.isArray(graph.edges)) return [...errors, "edges must be an array"];

  const seenNodes = new Set();
  graph.nodes.forEach((node, idx) => {
    const prefix = `nodes[${idx}]`;
    if (!node || typeof node !== "object" || Array.isArray(node)) { errors.push(`${prefix} must be an object`); return; }
    if (!isNonEmptyString(node.id)) errors.push(`${prefix}.id must be a non-empty string`);
    else if (seenNodes.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    else seenNodes.add(node.id);
    if (!isStrictInt(node.plane) || !ALLOWED_PLANES.includes(node.plane)) errors.push(`${prefix}.plane must be an integer in [1, 2, 3, 4]`);
    if (!isNonEmptyString(node.kind)) errors.push(`${prefix}.kind must be a non-empty string`);
    if (!isNonEmptyString(node.label)) errors.push(`${prefix}.label must be a non-empty string`);
    if (!isSafeRelativePath(node.filePath)) errors.push(`${prefix}.filePath must be a safe relative path`);
    if (!isStrictInt(node.lineStart) || node.lineStart < 1) errors.push(`${prefix}.lineStart must be an integer >= 1`);
    if (!isStrictInt(node.lineEnd) || (isStrictInt(node.lineStart) && node.lineEnd < node.lineStart)) errors.push(`${prefix}.lineEnd must be an integer >= lineStart`);
    if (typeof node.codeSnippet !== "string") errors.push(`${prefix}.codeSnippet must be a string`);
    if (node.summary != null && typeof node.summary !== "string") errors.push(`${prefix}.summary must be a string`);
    if (node.view != null && typeof node.view !== "string") errors.push(`${prefix}.view must be a string`);
    if (node.async != null && typeof node.async !== "boolean") errors.push(`${prefix}.async must be a boolean`);
    if (node.boundary != null && !ALLOWED_BOUNDARIES.includes(node.boundary)) errors.push(`${prefix}.boundary must be valid`);
    if (node.persistence != null && !ALLOWED_PERSISTENCE.includes(node.persistence)) errors.push(`${prefix}.persistence must be valid`);
    if (node.uiMeta != null && (typeof node.uiMeta !== "object" || Array.isArray(node.uiMeta))) errors.push(`${prefix}.uiMeta must be an object`);
    if (node.bounds != null) {
      const b = node.bounds;
      if (typeof b !== "object" || Array.isArray(b)) errors.push(`${prefix}.bounds must be an object`);
      else {
        const badKey = ["x", "y", "w", "h"].find((k) => !isFiniteNumber(b[k]));
        if (badKey) errors.push(`${prefix}.bounds.${badKey} must be a finite number`);
        else if (b.w <= 0 || b.h <= 0) errors.push(`${prefix}.bounds.w and h must be > 0`);
      }
    }
  });

  const seenEdges = new Set();
  graph.edges.forEach((edge, idx) => {
    const prefix = `edges[${idx}]`;
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) { errors.push(`${prefix} must be an object`); return; }
    if (!isNonEmptyString(edge.id)) errors.push(`${prefix}.id must be a non-empty string`);
    else if (seenEdges.has(edge.id)) errors.push(`Duplicate edge id: ${edge.id}`);
    else seenEdges.add(edge.id);
    if (typeof edge.from !== "string" || !seenNodes.has(edge.from)) errors.push(`${prefix}.from references unknown node id`);
    if (typeof edge.to !== "string" || !seenNodes.has(edge.to)) errors.push(`${prefix}.to references unknown node id`);
    if (!ALLOWED_EDGE_KINDS.includes(edge.kind)) errors.push(`${prefix}.kind is not an allowed edge kind`);
    if (edge.order != null && (!isStrictInt(edge.order) || edge.order < 1)) errors.push(`${prefix}.order must be an integer >= 1`);
    if (edge.dataLabel != null && typeof edge.dataLabel !== "string") errors.push(`${prefix}.dataLabel must be a string`);
    if (edge.async != null && typeof edge.async !== "boolean") errors.push(`${prefix}.async must be a boolean`);
  });

  if (graph.files != null) errors.push(...validateFiles(graph.files));
  return errors;
}

function compareEdges(a, b) {
  const oa = isStrictInt(a.order) ? a.order : 9999;
  const ob = isStrictInt(b.order) ? b.order : 9999;
  if (oa !== ob) return oa - ob;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function computeFocusSubgraph(graph, focusId) {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const empty = { focusId, nodeIds: new Set(), edgeIds: new Set(), edgeHops: new Map(), upstreamIds: new Set(), downstreamIds: new Set(), directUpstreamEdges: [], orderedDownstreamSteps: [] };
  if (!nodeMap.has(focusId)) return empty;

  const outgoing = new Map(nodes.map((n) => [n.id, []]));
  const incoming = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of edges) {
    if (outgoing.has(edge.from) && incoming.has(edge.to)) {
      outgoing.get(edge.from).push(edge);
      incoming.get(edge.to).push(edge);
    }
  }
  for (const list of outgoing.values()) list.sort(compareEdges);
  for (const list of incoming.values()) list.sort(compareEdges);

  const downstreamIds = new Set();
  const downstreamEdges = new Set();
  const edgeHops = new Map();
  const orderedSteps = [];
  const seenStepEdges = new Set();
  const visitedDown = new Set([focusId]);
  const downQueue = [[focusId, 0]];

  while (downQueue.length > 0) {
    const [curr, hop] = downQueue.shift();
    for (const edge of outgoing.get(curr)) {
      downstreamEdges.add(edge.id);
      const nextHop = hop + 1;
      if (!edgeHops.has(edge.id) || nextHop < edgeHops.get(edge.id)) edgeHops.set(edge.id, nextHop);
      if (!seenStepEdges.has(edge.id)) {
        seenStepEdges.add(edge.id);
        orderedSteps.push({
          hop: nextHop,
          edgeId: edge.id,
          from: curr,
          to: edge.to,
          kind: edge.kind,
          order: edge.order ?? null,
          dataLabel: edge.dataLabel ?? null,
          async: Boolean(edge.async || edge.kind === "fetches"),
        });
      }
      if (edge.to !== focusId) downstreamIds.add(edge.to);
      if (!visitedDown.has(edge.to)) {
        visitedDown.add(edge.to);
        downQueue.push([edge.to, nextHop]);
      }
    }
  }

  const upstreamIds = new Set();
  const upstreamEdges = new Set();
  const visitedUp = new Set([focusId]);
  const upQueue = [[focusId, 0]];
  while (upQueue.length > 0) {
    const [curr, hop] = upQueue.shift();
    for (const edge of incoming.get(curr)) {
      upstreamEdges.add(edge.id);
      const nextHop = hop + 1;
      if (!edgeHops.has(edge.id) || nextHop < edgeHops.get(edge.id)) edgeHops.set(edge.id, nextHop);
      if (edge.from !== focusId) upstreamIds.add(edge.from);
      if (!visitedUp.has(edge.from)) {
        visitedUp.add(edge.from);
        upQueue.push([edge.from, nextHop]);
      }
    }
  }

  return {
    focusId,
    nodeIds: new Set([focusId, ...downstreamIds, ...upstreamIds]),
    edgeIds: new Set([...downstreamEdges, ...upstreamEdges]),
    edgeHops,
    upstreamIds,
    downstreamIds,
    directUpstreamEdges: [...incoming.get(focusId)],
    orderedDownstreamSteps: orderedSteps,
  };
}

export function computeFileFocusSubgraph(graph, filePath) {
  const nodes = graph?.nodes || [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  let fileNodes = nodes.filter((n) => n.filePath === filePath && n.plane !== 1);
  if (fileNodes.length === 0) fileNodes = nodes.filter((n) => n.filePath === filePath);
  const fileNodeIds = new Set(fileNodes.map((n) => n.id));
  if (fileNodeIds.size === 0) {
    return { filePath, fileNodeIds, nodeIds: new Set(), edgeIds: new Set(), edgeHops: new Map(), upstreamIds: new Set(), downstreamIds: new Set(), upstreamUiIds: new Set(), touchedFiles: 0, files: [], isOrphan: false, severity: "low" };
  }
  const nodeIds = new Set();
  const edgeIds = new Set();
  const edgeHops = new Map();
  const upstreamIds = new Set();
  const downstreamIds = new Set();
  for (const fid of fileNodeIds) {
    const sub = computeFocusSubgraph(graph, fid);
    for (const id of sub.nodeIds) nodeIds.add(id);
    for (const id of sub.edgeIds) edgeIds.add(id);
    for (const id of sub.upstreamIds) upstreamIds.add(id);
    for (const id of sub.downstreamIds) downstreamIds.add(id);
    for (const [eid, hop] of sub.edgeHops.entries()) {
      if (!edgeHops.has(eid) || hop < edgeHops.get(eid)) edgeHops.set(eid, hop);
    }
  }
  for (const id of fileNodeIds) { upstreamIds.delete(id); downstreamIds.delete(id); }
  const upstreamUiIds = new Set([...upstreamIds].filter((id) => nodeMap.get(id)?.plane === 1));
  const fileSet = new Set();
  for (const id of [...fileNodeIds, ...downstreamIds]) { const n = nodeMap.get(id); if (n) fileSet.add(n.filePath); }
  const files = Array.from(fileSet).sort();
  const touchedFiles = files.length;
  const isOrphan = edgeIds.size === 0;
  const severity = touchedFiles >= FAN_OUT_HIGH_FILES ? "high" : touchedFiles >= FAN_OUT_MODERATE_FILES ? "moderate" : "low";
  return { filePath, fileNodeIds, nodeIds, edgeIds, edgeHops, upstreamIds, downstreamIds, upstreamUiIds, touchedFiles, files, isOrphan, severity };
}

export function computeFanOut(graph, focusId) {
  const nodes = graph?.nodes || [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sub = computeFocusSubgraph(graph, focusId);
  if (sub.nodeIds.size === 0) {
    return { touchedNodes: 0, touchedFiles: 0, files: [], allFilesCount: 0, upstreamCount: 0, downstreamCount: 0, writeCount: 0, ioCount: 0, isOrphan: false, severity: "low" };
  }
  const downstreamNodes = new Set([focusId, ...sub.downstreamIds]);
  const fileSet = new Set();
  for (const nid of downstreamNodes) { const n = nodeMap.get(nid); if (n) fileSet.add(n.filePath); }
  const allFileSet = new Set();
  for (const nid of sub.nodeIds) { const n = nodeMap.get(nid); if (n) allFileSet.add(n.filePath); }
  const files = Array.from(fileSet).sort();
  const touchedFiles = files.length;
  const severity = touchedFiles >= FAN_OUT_HIGH_FILES ? "high" : touchedFiles >= FAN_OUT_MODERATE_FILES ? "moderate" : "low";
  return {
    touchedNodes: Math.max(0, downstreamNodes.size - 1),
    touchedFiles,
    files,
    allFilesCount: allFileSet.size,
    upstreamCount: sub.upstreamIds.size,
    downstreamCount: sub.downstreamIds.size,
    writeCount: sub.orderedDownstreamSteps.filter((s) => s.kind === "mutates").length,
    ioCount: sub.orderedDownstreamSteps.filter((s) => s.kind === "fetches").length,
    isOrphan: sub.edgeIds.size === 0,
    severity,
  };
}
