/**
 * CodeExplorer composition root.
 * Coordinates graph loading, Plane 1 view switching, cached hover/selection X-Ray
 * spotlighting, Exposé framing, on-demand rendering, HUD, and Code Inspector.
 */

import {
  createCameraState,
  isFrontFlatMode,
  setCameraPreset,
  setInspectorOffset,
  stepCamera,
} from "./camera.js";
import { bindViewportControls } from "./controls.js";
import { createHudController } from "./hud.js";
import { createInspectorController } from "./inspector.js";
import { buildSceneLayout } from "./layout.js";
import { readThemePalette, renderScene } from "./renderer.js";
import { ALLOWED_PLANES, computeFanOut, computeFocusSubgraph, validateGraph } from "./schema.js";

const THEME_STORAGE_KEY = "code-explorer.theme";
const HOVER_DEBOUNCE_MS = 70;

const canvas = document.getElementById("explorer-canvas");
const ctx = canvas.getContext("2d");
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const state = {
  graph: null,
  layout: null,
  activeView: "tasks",
  visiblePlanes: new Set(ALLOWED_PLANES),
  zSpacing: 1.55,
  selectedId: null,
  hoveredId: null,
  connectedNodeIds: new Set(),
  connectedEdgeIds: new Set(),
  hoveredNodeIds: new Set(),
  hoveredEdgeIds: new Set(),
  xrayAmount: 0,
  xrayTarget: 0,
  hoverTimerId: null,
  camera: createCameraState("isometric"),
  palette: readThemePalette(),
  viewportW: window.innerWidth,
  viewportH: window.innerHeight,
  animPhase: 0,
  rafId: null,
  lastFrameTime: 0,
};

function computeInspectorShiftPx(isOpen) {
  if (!isOpen || state.viewportW < 920) return 0;
  return -Math.min(200, Math.round(state.viewportW * 0.145));
}

function applyTheme(theme) {
  const resolved = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", resolved);
  try { window.localStorage.setItem(THEME_STORAGE_KEY, resolved); } catch { /* ignore */ }
  state.palette = readThemePalette();
  requestRender();
}

function initTheme() {
  let saved = "dark";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark") saved = raw;
  } catch { /* ignore */ }
  applyTheme(saved);
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  state.viewportW = window.innerWidth;
  state.viewportH = window.innerHeight;
  canvas.width = Math.round(state.viewportW * dpr);
  canvas.height = Math.round(state.viewportH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  setInspectorOffset(state.camera, computeInspectorShiftPx(Boolean(state.selectedId)));
  requestRender();
}

function togglePlane(planeId) {
  if (state.visiblePlanes.has(planeId)) {
    if (state.visiblePlanes.size === 1) return;
    state.visiblePlanes.delete(planeId);
  } else {
    state.visiblePlanes.add(planeId);
  }
  hud.setVisiblePlanes(state.visiblePlanes);
  requestRender();
}

function setActiveView(viewId) {
  if (!state.graph || !viewId || viewId === state.activeView) return;
  state.activeView = viewId;
  if (state.layout) state.layout.activeView = viewId;
  requestRender();
}

function clearHoverTimer() {
  if (state.hoverTimerId !== null) {
    window.clearTimeout(state.hoverTimerId);
    state.hoverTimerId = null;
  }
}

function setHover(nodeId) {
  state.hoveredId = nodeId;
  clearHoverTimer();

  if (nodeId && state.graph) {
    const sub = computeFocusSubgraph(state.graph, nodeId);
    state.hoveredNodeIds = sub.nodeIds;
    state.hoveredEdgeIds = sub.edgeIds;
    if (!state.selectedId) {
      // Skip debounce when already in X-Ray so scrubbing between buttons stays fluid
      if (state.xrayAmount > 0.15 || reducedMotionQuery.matches) {
        state.xrayTarget = 1;
      } else {
        state.hoverTimerId = window.setTimeout(() => {
          state.hoverTimerId = null;
          if (!state.selectedId && state.hoveredId === nodeId) {
            state.xrayTarget = 1;
            requestRender();
          }
        }, HOVER_DEBOUNCE_MS);
      }
    }
  } else {
    state.hoveredNodeIds = new Set();
    state.hoveredEdgeIds = new Set();
    if (!state.selectedId) {
      state.xrayTarget = 0;
    }
  }
  requestRender();
}

function setSelection(nodeId) {
  clearHoverTimer();
  state.selectedId = nodeId;
  if (nodeId && state.graph) {
    const node = state.graph.nodes.find((n) => n.id === nodeId);
    if (node?.plane === 1 && node.view && node.view !== "shared") {
      setActiveView(node.view);
    }
    if (isFrontFlatMode(state.camera)) {
      setCameraPreset(state.camera, "isometric");
      hud.setActivePreset("isometric");
    }
    const sub = computeFocusSubgraph(state.graph, nodeId);
    state.connectedNodeIds = sub.nodeIds;
    state.connectedEdgeIds = sub.edgeIds;
    state.xrayTarget = 1;
  } else {
    state.connectedNodeIds = new Set();
    state.connectedEdgeIds = new Set();
    state.xrayTarget = state.hoveredId ? 1 : 0;
  }
  setInspectorOffset(state.camera, computeInspectorShiftPx(Boolean(nodeId)));
  hud.setDiscoverCueVisible(!nodeId);
  inspector.render(state.graph, nodeId);
  requestRender();
}

function handleCanvasHit({ nodeId, viewTabId }) {
  if (viewTabId && viewTabId !== state.activeView) {
    setActiveView(viewTabId);
    if (state.selectedId && state.selectedId === nodeId) {
      setSelection(nodeId);
    }
    return;
  }
  setSelection(nodeId);
}

function loadGraphData(graph, sourceLabel) {
  const errors = validateGraph(graph);
  if (errors.length > 0) {
    hud.showError(`Invalid graph (${sourceLabel}): ${errors[0]}`);
    return;
  }
  hud.clearError();
  state.graph = graph;
  state.activeView = graph.uiShell?.defaultView || "tasks";
  state.layout = buildSceneLayout(graph, state.activeView);
  hud.setProjectName(graph.projectName);

  const highP1 = graph.nodes.find(
    (n) => n.plane === 1 && computeFanOut(graph, n.id).severity === "high"
  );
  hud.setHotspot(highP1 || null, highP1 ? computeFanOut(graph, highP1.id).touchedFiles : 0);

  setSelection(null);
  requestRender();
}

async function fetchDefaultGraph() {
  hud.clearError();
  try {
    const resp = await fetch("/api/graph", { cache: "no-store" });
    if (!resp.ok) {
      let msg = `Server returned HTTP ${resp.status}`;
      try { const err = await resp.json(); if (err?.error) msg = err.error; } catch { /* fallback */ }
      hud.showError(`Failed to load graph: ${msg}`);
      return;
    }
    const graph = await resp.json();
    loadGraphData(graph, "/api/graph");
  } catch {
    hud.showError("Server unreachable — check that CodeExplorer is running and retry.");
  }
}

const inspector = createInspectorController({
  onSelectNode: (id) => setSelection(id),
  onClose: () => setSelection(null),
});

const hud = createHudController({
  onSelectPreset: (presetName) => {
    setCameraPreset(state.camera, presetName);
    hud.setActivePreset(presetName);
    requestRender();
  },
  onTogglePlane: (planeId) => togglePlane(planeId),
  onSpreadChange: (value) => {
    state.zSpacing = value;
    requestRender();
  },
  onToggleTheme: () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "light" ? "dark" : "light");
  },
  onUploadGraph: (json, filename) => loadGraphData(json, filename),
  onRetryLoad: () => fetchDefaultGraph(),
  onSelectHotspot: (id) => setSelection(id),
});

function stepXray() {
  if (reducedMotionQuery.matches) {
    state.xrayAmount = state.xrayTarget;
    return false;
  }
  const diff = state.xrayTarget - state.xrayAmount;
  if (Math.abs(diff) > 0.008) {
    state.xrayAmount += diff * 0.24;
    return true;
  }
  state.xrayAmount = state.xrayTarget;
  return false;
}

function renderFrame(timestamp) {
  state.rafId = null;
  const dt = state.lastFrameTime ? Math.min(0.05, (timestamp - state.lastFrameTime) / 1000) : 0.016;
  state.lastFrameTime = timestamp;

  const cameraMoving = stepCamera(state.camera, 0.18);
  const xrayMoving = stepXray();
  const pulseActive = Boolean(state.selectedId) && !reducedMotionQuery.matches;
  if (pulseActive) state.animPhase += dt;

  const isHoverOnly = !state.selectedId && Boolean(state.hoveredId);
  const activeFocusId = state.selectedId || (state.xrayAmount > 0.02 ? state.hoveredId : null);

  renderScene(ctx, state.viewportW, state.viewportH, state.layout, Array.from(state.visiblePlanes), state.zSpacing, state.camera, {
    selectedId: state.selectedId,
    hoveredId: state.hoveredId,
    activeFocusId,
    connectedNodeIds: state.selectedId ? state.connectedNodeIds : state.hoveredNodeIds,
    connectedEdgeIds: state.selectedId ? state.connectedEdgeIds : state.hoveredEdgeIds,
    xrayAmount: state.xrayAmount,
    isHoverOnly,
  }, state.palette, state.animPhase, reducedMotionQuery.matches);

  if (cameraMoving || xrayMoving || pulseActive) {
    state.rafId = window.requestAnimationFrame(renderFrame);
  }
}

function requestRender() {
  if (state.rafId === null) {
    state.lastFrameTime = performance.now();
    state.rafId = window.requestAnimationFrame(renderFrame);
  }
}

bindViewportControls({
  canvas,
  getState: () => state,
  onSelectHit: (hit) => handleCanvasHit(hit),
  onHoverNode: (id) => setHover(id),
  onCameraChange: (preset) => {
    hud.setActivePreset(preset);
    requestRender();
  },
  onSelectPreset: (preset) => {
    hud.setActivePreset(preset);
    requestRender();
  },
  onTogglePlane: (planeId) => togglePlane(planeId),
});

window.addEventListener("resize", resizeCanvas);

initTheme();
resizeCanvas();
fetchDefaultGraph();
