/**
 * Canvas pointer (orbit/pan/click/hover + Plane 1 view-tab switching),
 * wheel zoom, and keyboard shortcut bindings.
 */

import { clampCameraTarget, pickAtScreen, setCameraPreset } from "./camera.js";

export function bindViewportControls({
  canvas,
  getState,
  isModalOpen,
  onSelectHit,
  onHoverNode,
  onCameraChange,
  onSelectPreset,
  onTogglePlane,
}) {
  let pointerDown = false;
  let dragMode = "orbit";
  let movedPixels = 0;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  canvas.addEventListener("pointerdown", (event) => {
    pointerDown = true;
    dragMode = event.button === 2 || event.shiftKey ? "pan" : "orbit";
    movedPixels = 0;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("is-dragging");
  });

  canvas.addEventListener("pointermove", (event) => {
    const state = getState();
    const rect = canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;

    if (pointerDown) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      movedPixels += Math.hypot(dx, dy);

      if (dragMode === "pan") {
        const factor = state.camera.distance * 0.0014;
        state.camera.target.panX -= dx * factor;
        state.camera.target.panY -= dy * factor;
      } else {
        state.camera.target.yaw += dx * 0.007;
        state.camera.target.pitch -= dy * 0.007;
      }
      clampCameraTarget(state.camera);
      state.camera.preset = null;
      onCameraChange(null);
      return;
    }

    const hit = pickAtScreen(
      sx,
      sy,
      state.layout,
      Array.from(state.visiblePlanes),
      state.zSpacing,
      state.camera,
      state.viewportW,
      state.viewportH
    );
    if (hit.nodeId !== state.hoveredId) {
      canvas.classList.toggle("is-hovering", Boolean(hit.nodeId || hit.viewTabId));
      onHoverNode(hit.nodeId);
    }
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!pointerDown) return;
    pointerDown = false;
    canvas.classList.remove("is-dragging");
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore if pointer capture already ended.
    }

    if (movedPixels < 6) {
      const state = getState();
      const rect = canvas.getBoundingClientRect();
      const hit = pickAtScreen(
        event.clientX - rect.left,
        event.clientY - rect.top,
        state.layout,
        Array.from(state.visiblePlanes),
        state.zSpacing,
        state.camera,
        state.viewportW,
        state.viewportH
      );
      onSelectHit(hit);
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const state = getState();
      state.camera.target.distance += event.deltaY * 0.0065;
      clampCameraTarget(state.camera);
      onCameraChange(state.camera.preset);
    },
    { passive: false }
  );

  window.addEventListener("keydown", (event) => {
    if (isModalOpen?.()) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (event.key === "Escape") {
      onSelectHit({ nodeId: null, viewTabId: null });
    } else if (event.key === "r" || event.key === "R") {
      const state = getState();
      setCameraPreset(state.camera, "isometric");
      onSelectPreset("isometric");
    } else if (event.key === "e" || event.key === "E") {
      const state = getState();
      setCameraPreset(state.camera, "expose", state.viewportW, state.viewportH, Boolean(state.selectedId));
      onSelectPreset("expose");
    } else if (["1", "2", "3", "4"].includes(event.key)) {
      onTogglePlane(Number(event.key));
    }
  });
}
