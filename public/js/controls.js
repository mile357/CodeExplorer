/**
 * 2D orthographic canvas controls: drag-to-pan, cursor-anchored wheel zoom,
 * hover/click/double-click picking, and keyboard shortcuts.
 */

import { clampCameraTarget, pickAtScreen, zoomCameraAtScreen } from "./camera.js";

const EMPTY_HIT = Object.freeze({ kind: null, nodeId: null, viewTabId: null, filePath: null, folderId: null });

function hitKey(hit) {
  if (!hit || !hit.kind) return "";
  return `${hit.kind}:${hit.nodeId || ""}:${hit.viewTabId || ""}:${hit.filePath || ""}:${hit.folderId || ""}`;
}

export function bindViewportControls({
  canvas,
  getState,
  isModalOpen,
  onSelectHit,
  onDoubleClickHit,
  onHoverHit,
  onCameraChange,
  onToggleExpandAll,
  onToggleDirectTrace,
  onFitView,
}) {
  let pointerDown = false;
  let movedPixels = 0;
  let lastX = 0;
  let lastY = 0;
  let lastHoverKey = "";

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  function localCoords(event) {
    const rect = canvas.getBoundingClientRect();
    return { sx: event.clientX - rect.left, sy: event.clientY - rect.top };
  }

  function clearHover() {
    if (!lastHoverKey) return;
    lastHoverKey = "";
    canvas.classList.remove("is-hovering");
    onHoverHit?.(EMPTY_HIT);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 2) return;
    pointerDown = true;
    movedPixels = 0;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("is-dragging");
  });

  canvas.addEventListener("pointermove", (event) => {
    const state = getState();
    if (pointerDown) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      movedPixels += Math.hypot(dx, dy);

      const zoom = state.camera.target.zoom || state.camera.zoom || 1;
      state.camera.target.panX -= dx / zoom;
      state.camera.target.panY -= dy / zoom;
      clampCameraTarget(state.camera);
      onCameraChange?.();
      return;
    }

    const { sx, sy } = localCoords(event);
    const hit = pickAtScreen(sx, sy, state.renderLayout || state.layout, state.camera, state.viewportW, state.viewportH);
    const nextKey = hitKey(hit);
    if (nextKey !== lastHoverKey) {
      lastHoverKey = nextKey;
      canvas.classList.toggle("is-hovering", Boolean(nextKey));
      onHoverHit?.(hit);
    }
  });

  function endDrag(event) {
    if (!pointerDown) return false;
    pointerDown = false;
    canvas.classList.remove("is-dragging");
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already ended.
    }
    return true;
  }

  canvas.addEventListener("pointerup", (event) => {
    if (!endDrag(event)) return;
    if (movedPixels < 6) {
      const state = getState();
      const { sx, sy } = localCoords(event);
      const hit = pickAtScreen(sx, sy, state.renderLayout || state.layout, state.camera, state.viewportW, state.viewportH);
      onSelectHit?.(hit);
    }
  });

  canvas.addEventListener("pointercancel", (event) => endDrag(event));
  canvas.addEventListener("pointerleave", () => {
    if (!pointerDown) clearHover();
  });

  canvas.addEventListener("dblclick", (event) => {
    const state = getState();
    const { sx, sy } = localCoords(event);
    const hit = pickAtScreen(sx, sy, state.renderLayout || state.layout, state.camera, state.viewportW, state.viewportH);
    onDoubleClickHit?.(hit);
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const state = getState();
      const { sx, sy } = localCoords(event);
      const factor = Math.max(0.75, Math.min(1.35, Math.exp(-event.deltaY * 0.0015)));
      zoomCameraAtScreen(state.camera, sx, sy, factor, state.viewportW, state.viewportH);
      clampCameraTarget(state.camera);
      onCameraChange?.();
    },
    { passive: false }
  );

  window.addEventListener("keydown", (event) => {
    if (isModalOpen?.() || event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const k = event.key.toLowerCase();
    if (event.key === "Escape") {
      onSelectHit?.(EMPTY_HIT);
    } else if (k === "x") {
      onToggleExpandAll?.();
    } else if (k === "d") {
      onToggleDirectTrace?.();
    } else if (k === "r") {
      onFitView?.();
    }
  });
}
