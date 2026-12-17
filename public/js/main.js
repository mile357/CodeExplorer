/**
 * CodeExplorer composition root (Living Atlas + Thread Mode).
 * Coordinates graph loading, Atlas/Thread layout, 2D pan/zoom camera,
 * debounced hover-unfold, file reverse-impact inspection, and HUD controls.
 */

import { buildAtlasModel } from "./atlas-tree.js";
import { createCameraState, fitBoundsToViewport, stepCamera } from "./camera.js";
import { bindViewportControls } from "./controls.js";
import { createHudController } from "./hud.js";
import { createInspectorController } from "./inspector.js";
import { buildAtlasLayout } from "./layout.js";
import { createMotionState, resetMotionState, stepMotion } from "./motion.js";
import { readThemePalette, renderScene } from "./renderer.js";
import { createRepoModalController } from "./repo-modal.js";
import { computeFanOut, computeFileFocusSubgraph, computeFocusSubgraph, validateGraph } from "./schema.js";

const THEME_STORAGE_KEY = "code-explorer.theme";
const HOVER_DEBOUNCE_MS = 70;
const EMPTY_SUB = () => ({ nodeIds: new Set(), edgeIds: new Set(), edgeHops: new Map() });

const canvas = document.getElementById("explorer-canvas");
const ctx = canvas.getContext("2d");
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const state = {
  graph: null, atlasModel: null, layout: null, renderLayout: null,
  activeView: "tasks", isolateActive: false,
  expandAll: false, expandedFiles: new Set(), collapsedFolders: new Set(),
  selectedId: null, selectedFilePath: null, lastFileSelectAt: 0,
  hoveredId: null, hoveredFilePath: null, hoverActive: false, directTraceOnly: false,
  connected: EMPTY_SUB(), hovered: EMPTY_SUB(), hoverTimerId: null,
  camera: createCameraState(), motion: createMotionState(), palette: readThemePalette(),
  viewportW: window.innerWidth, viewportH: window.innerHeight,
  animPhase: 0, rafId: null, lastFrameTime: 0,
};

const isInspectorOpen = () => Boolean(state.selectedId || state.selectedFilePath);

function applyTheme(theme) {
  const resolved = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", resolved);
  try { window.localStorage.setItem(THEME_STORAGE_KEY, resolved); } catch { /* ignore */ }
  state.palette = readThemePalette(); requestRender();
}

function initTheme() {
  let saved = "dark";
  try { const raw = window.localStorage.getItem(THEME_STORAGE_KEY); if (raw === "light" || raw === "dark") saved = raw; } catch { /* ignore */ }
  applyTheme(saved);
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  state.viewportW = window.innerWidth; state.viewportH = window.innerHeight;
  canvas.width = Math.round(state.viewportW * dpr); canvas.height = Math.round(state.viewportH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); requestRender();
}

const clearHoverTimer = () => { if (state.hoverTimerId !== null) { window.clearTimeout(state.hoverTimerId); state.hoverTimerId = null; } };

function filterSubgraphByDepth(graph, seedIds, sub) {
  if (!state.directTraceOnly) return { nodeIds: sub.nodeIds, edgeIds: sub.edgeIds, edgeHops: sub.edgeHops };
  const nodeIds = new Set(seedIds);
  const edgeIds = new Set();
  for (const edge of graph.edges) {
    const hop = sub.edgeHops.get(edge.id);
    if (hop && hop <= 2) { edgeIds.add(edge.id); nodeIds.add(edge.from); nodeIds.add(edge.to); }
  }
  return { nodeIds, edgeIds, edgeHops: sub.edgeHops };
}

function computeTargetFocus(nodeId, filePath) {
  const raw = nodeId ? computeFocusSubgraph(state.graph, nodeId) : computeFileFocusSubgraph(state.graph, filePath);
  const seeds = nodeId ? [nodeId] : raw.fileNodeIds;
  return { raw, filtered: filterSubgraphByDepth(state.graph, seeds, raw) };
}

function activeFocusPayload() {
  const hasSel = isInspectorOpen();
  const hoverShow = !hasSel && state.hoverActive && Boolean(state.hoveredId || state.hoveredFilePath);
  const sub = hasSel ? state.connected : (hoverShow ? state.hovered : EMPTY_SUB());
  return {
    selectedId: state.selectedId, hoveredId: state.hoveredId,
    activeFocusId: hasSel ? state.selectedId : (hoverShow ? state.hoveredId : null),
    selectedFilePath: state.selectedFilePath, hoveredFilePath: state.hoveredFilePath,
    activeFilePath: hasSel ? state.selectedFilePath : (hoverShow ? state.hoveredFilePath : null),
    connectedNodeIds: sub.nodeIds, connectedEdgeIds: sub.edgeIds, edgeHops: sub.edgeHops, isHoverOnly: hoverShow,
  };
}

function rebuildLayout() {
  if (!state.graph) return;
  const focus = activeFocusPayload();
  const hoveredIsUi = Boolean(focus.activeFocusId && state.graph.nodes.some((n) => n.id === focus.activeFocusId && n.plane === 1));
  const allow = isInspectorOpen() || hoveredIsUi;
  state.layout = buildAtlasLayout(state.graph, {
    activeView: state.activeView,
    expandedFiles: state.expandedFiles, collapsedFolders: state.collapsedFolders,
    expandAll: state.expandAll, isolateActive: state.isolateActive && isInspectorOpen(),
    activeFocusIds: allow ? focus.connectedNodeIds : new Set(), activeEdgeHops: allow ? focus.edgeHops : new Map(),
    focusNodeId: allow ? focus.activeFocusId : null, focusFilePath: allow ? focus.activeFilePath : null,
  });
}

function updateWorkflowFootprint() {
  if (!state.atlasModel || !isInspectorOpen()) return hud.setWorkflowFootprint(null);
  const files = Array.from(state.atlasModel.filesByPath.values());
  const activeSet = new Set();
  if (state.selectedFilePath && state.atlasModel.filesByPath.has(state.selectedFilePath)) activeSet.add(state.selectedFilePath);
  for (const nid of state.connected.nodeIds) {
    const n = state.graph?.nodes.find((item) => item.id === nid);
    if (n && state.atlasModel.filesByPath.has(n.filePath)) activeSet.add(n.filePath);
  }
  const activeFolders = state.atlasModel.folders.filter((f) => f.files.some((file) => activeSet.has(file.path))).length;
  const sev = state.selectedId ? computeFanOut(state.graph, state.selectedId).severity : state.atlasModel.filesByPath.get(state.selectedFilePath)?.fanOutSeverity || "low";
  hud.setWorkflowFootprint({ activeFiles: activeSet.size, totalFiles: files.length, activeFolders, totalFolders: state.atlasModel.folders.length, severity: sev });
}

function fitBounds(bounds, immediate = false) {
  if (!bounds) return;
  fitBoundsToViewport(state.camera, bounds, state.viewportW, state.viewportH, isInspectorOpen(), immediate);
  requestRender();
}

function selectNode(nodeId) {
  clearHoverTimer();
  const wasOpen = isInspectorOpen();
  state.selectedId = nodeId || null; state.selectedFilePath = null;
  if (nodeId && state.graph) {
    const node = state.graph.nodes.find((n) => n.id === nodeId);
    if (node?.plane === 1 && node.view && node.view !== "shared") state.activeView = node.view;
    state.connected = computeTargetFocus(nodeId, null).filtered;
  } else {
    state.connected = EMPTY_SUB();
    if (state.isolateActive) { state.isolateActive = false; hud.setIsolateActive(false); }
  }
  rebuildLayout(); updateWorkflowFootprint();
  hud.setDiscoverCueVisible(!isInspectorOpen());
  inspector.render(state.graph, state.selectedId);
  if (isInspectorOpen() !== wasOpen || state.isolateActive) fitBounds(state.layout?.worldBounds, false);
  requestRender();
}

function selectFile(filePath, toggleExpand = false) {
  clearHoverTimer();
  const wasOpen = isInspectorOpen();
  const fileEntry = filePath ? state.atlasModel?.filesByPath?.get(filePath) : null;
  if (!fileEntry) return selectNode(null);
  if (toggleExpand && state.selectedFilePath === filePath) {
    if (performance.now() - state.lastFileSelectAt < 380) return;
    state.expandedFiles.delete(filePath); return selectNode(null);
  }
  if (toggleExpand) state.expandedFiles.add(filePath);
  state.lastFileSelectAt = performance.now();
  state.selectedId = null; state.selectedFilePath = filePath;
  const { raw, filtered } = computeTargetFocus(null, filePath);
  state.connected = filtered; rebuildLayout(); updateWorkflowFootprint();
  hud.setDiscoverCueVisible(false);
  inspector.renderFile(state.graph, fileEntry, raw);
  if (!wasOpen || state.isolateActive) fitBounds(state.layout?.worldBounds, false);
  requestRender();
}

function setHoverHit(hit) {
  const nextNodeId = hit?.kind === "node" || hit?.kind === "tab" ? hit.nodeId : null;
  const nextFilePath = hit?.kind === "file" ? hit.filePath : null;
  if (nextNodeId === state.hoveredId && nextFilePath === state.hoveredFilePath) return;
  clearHoverTimer();
  state.hoveredId = nextNodeId; state.hoveredFilePath = nextFilePath; state.hoverActive = false;
  if (!state.graph || (!nextNodeId && !nextFilePath)) {
    state.hovered = EMPTY_SUB();
    if (!isInspectorOpen()) rebuildLayout();
    return requestRender();
  }
  state.hovered = computeTargetFocus(nextNodeId, nextFilePath).filtered;
  if (!isInspectorOpen()) {
    state.hoverTimerId = window.setTimeout(() => {
      state.hoverTimerId = null;
      if (isInspectorOpen() || state.hoveredId !== nextNodeId || state.hoveredFilePath !== nextFilePath) return;
      state.hoverActive = true;
      rebuildLayout();
      requestRender();
    }, HOVER_DEBOUNCE_MS);
  }
  requestRender();
}

function handleCanvasHit(hit) {
  if (!hit || !hit.kind) return selectNode(null);
  if (hit.kind === "tab") {
    const isStandalone = state.graph?.nodes.find((n) => n.id === hit.nodeId)?.uiMeta?.widget === "tab";
    if (hit.viewTabId && hit.viewTabId !== state.activeView) {
      state.activeView = hit.viewTabId;
      if (!isStandalone) { rebuildLayout(); return requestRender(); }
    }
    return selectNode(hit.nodeId);
  }
  if (hit.kind === "node") return selectNode(hit.nodeId);
  if (hit.kind === "file") return selectFile(hit.filePath, true);
  if (hit.kind === "folder" && hit.folderId) {
    if (state.collapsedFolders.has(hit.folderId)) state.collapsedFolders.delete(hit.folderId);
    else state.collapsedFolders.add(hit.folderId);
    rebuildLayout(); requestRender();
  }
}

function handleDoubleClickHit(hit) {
  if (!hit || !state.layout) return;
  if (hit.kind === "file" && hit.filePath) {
    state.expandedFiles.add(hit.filePath);
    if (state.selectedFilePath !== hit.filePath) selectFile(hit.filePath, false);
    else rebuildLayout();
  }
  const r = hit.kind === "file" && hit.filePath
    ? state.layout.fileCards?.find((c) => c.file.path === hit.filePath)?.rect
    : hit.kind === "folder" && hit.folderId
      ? state.layout.folderBoxes?.find((b) => b.folder.id === hit.folderId)?.rect
      : null;
  if (r) fitBounds({ x: r.x - 24, y: r.y - 24, w: r.w + 48, h: r.h + 48 }, false);
}

function toggleIsolate() {
  if (!isInspectorOpen()) return;
  state.isolateActive = !state.isolateActive; hud.setIsolateActive(state.isolateActive);
  rebuildLayout(); fitBounds(state.layout?.worldBounds, false);
}

function toggleExpandAll() {
  state.expandAll = !state.expandAll; hud.setExpandAll(state.expandAll);
  rebuildLayout(); requestRender();
}

function toggleDirectTrace() {
  state.directTraceOnly = !state.directTraceOnly; hud.setDirectTrace(state.directTraceOnly);
  if (state.selectedId) selectNode(state.selectedId);
  else if (state.selectedFilePath) selectFile(state.selectedFilePath, false);
  else requestRender();
}

function loadGraphData(graph, sourceLabel) {
  const errors = validateGraph(graph);
  if (errors.length > 0) return hud.showError(`Invalid graph (${sourceLabel}): ${errors[0]}`);
  hud.clearError(); clearHoverTimer();
  state.graph = graph; state.renderLayout = null;
  resetMotionState(state.motion, graph);
  state.atlasModel = buildAtlasModel(graph);
  state.activeView = graph.uiShell?.defaultView || graph.uiShell?.views?.[0]?.id || "main";
  state.expandedFiles = new Set();
  state.collapsedFolders = new Set(state.atlasModel.folders.filter((f) => f.defaultCollapsed).map((f) => f.id));
  state.isolateActive = false; hud.setIsolateActive(false);
  state.selectedId = null; state.selectedFilePath = null;
  state.hoveredId = null; state.hoveredFilePath = null; state.hoverActive = false;
  state.connected = EMPTY_SUB(); state.hovered = EMPTY_SUB();
  hud.setProjectName(graph.projectName);
  const highP1 = graph.nodes.find((n) => n.plane === 1 && computeFanOut(graph, n.id).severity === "high");
  hud.setHotspot(highP1 || null, highP1 ? computeFanOut(graph, highP1.id).touchedFiles : 0);
  hud.setDiscoverCueVisible(true); hud.setWorkflowFootprint(null);
  inspector.render(graph, null);
  rebuildLayout(); fitBounds(state.layout?.worldBounds, true);
}

async function fetchDefaultGraph() {
  hud.clearError();
  try {
    const resp = await fetch("/api/graph", { cache: "no-store" });
    if (!resp.ok) {
      let msg = `Server returned HTTP ${resp.status}`;
      try { const err = await resp.json(); if (err?.error) msg = err.error; } catch { /* fallback */ }
      return hud.showError(`Failed to load graph: ${msg}`);
    }
    loadGraphData(await resp.json(), "/api/graph");
  } catch { hud.showError("Server unreachable — check that CodeExplorer is running and retry."); }
}

const inspector = createInspectorController({
  onSelectNode: (id) => selectNode(id),
  onSelectFile: (fp) => { if (state.atlasModel?.filesByPath?.has(fp)) selectFile(fp, false); },
  onClose: () => selectNode(null),
});
const repoModal = createRepoModalController({ onGraphAnalyzed: (graph, meta) => loadGraphData(graph, meta.source || "analyzed repo") });
const hud = createHudController({
  onToggleExpandAll: toggleExpandAll, onToggleDirectTrace: toggleDirectTrace, onToggleIsolate: toggleIsolate,
  onFitView: () => fitBounds(state.layout?.worldBounds, false),
  onToggleTheme: () => applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light"),
  onUploadGraph: loadGraphData, onOpenRepoModal: () => repoModal.open(),
  onRetryLoad: fetchDefaultGraph, onSelectHotspot: (id) => selectNode(id),
});

function renderFrame(timestamp) {
  state.rafId = null;
  const dt = state.lastFrameTime ? Math.min(0.05, (timestamp - state.lastFrameTime) / 1000) : 0.016;
  state.lastFrameTime = timestamp;
  const cameraMoving = stepCamera(state.camera, 0.18);
  const focus = activeFocusPayload();
  const stepped = stepMotion(state.motion, state.layout, focus, dt, reducedMotionQuery.matches);
  state.renderLayout = stepped.layout;
  const pulseActive = isInspectorOpen() && !reducedMotionQuery.matches;
  if (pulseActive) state.animPhase += dt;
  renderScene(ctx, state.viewportW, state.viewportH, stepped.layout, state.camera, { ...focus, wireProgress: stepped.wireProgress, originPulse: stepped.originPulse }, state.palette, state.animPhase, reducedMotionQuery.matches);
  if (cameraMoving || stepped.animating || pulseActive) state.rafId = window.requestAnimationFrame(renderFrame);
}

const requestRender = () => { if (state.rafId === null) { state.lastFrameTime = performance.now(); state.rafId = window.requestAnimationFrame(renderFrame); } };

bindViewportControls({
  canvas, getState: () => state, isModalOpen: () => repoModal.isOpen(),
  onSelectHit: handleCanvasHit, onDoubleClickHit: handleDoubleClickHit, onHoverHit: setHoverHit,
  onCameraChange: requestRender,
  onToggleExpandAll: toggleExpandAll, onToggleDirectTrace: toggleDirectTrace,
  onFitView: () => fitBounds(state.layout?.worldBounds, false),
});

window.addEventListener("resize", resizeCanvas);
initTheme(); resizeCanvas(); fetchDefaultGraph();
