/**
 * Floating HUD, Plane Dock, clickable hotspot cue, and toggleable visual Legend.
 */

import { PLANE_DEFINITIONS } from "./schema.js";

export function createHudController({
  onSelectPreset,
  onTogglePlane,
  onSpreadChange,
  onToggleTheme,
  onUploadGraph,
  onRetryLoad,
  onSelectHotspot,
}) {
  const projectNameEl = document.getElementById("project-name");
  const presetBtns = Array.from(document.querySelectorAll("[data-preset]"));
  const planePillsEl = document.getElementById("plane-pills");
  const spreadSlider = document.getElementById("z-spread-slider");
  const themeToggleBtn = document.getElementById("theme-toggle");
  const fileInput = document.getElementById("graph-file-input");
  const discoverCue = document.getElementById("discover-cue");
  const hotspotBtn = document.getElementById("cue-hotspot-btn");
  const legendToggleBtn = document.getElementById("legend-toggle");
  const legendPopover = document.getElementById("legend-popover");
  const statusBanner = document.getElementById("status-banner");
  const statusText = document.getElementById("status-banner-text");
  const retryBtn = document.getElementById("status-retry-btn");

  let hotspotNodeId = null;
  let legendOpen = false;

  const pillMap = new Map();
  planePillsEl.replaceChildren();

  for (const plane of PLANE_DEFINITIONS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plane-pill";
    btn.dataset.planeId = String(plane.id);
    btn.setAttribute("aria-pressed", "true");
    btn.title = `Toggle ${plane.code} ${plane.label} (Key ${plane.id})`;

    const dot = document.createElement("span");
    dot.className = "plane-dot";
    dot.dataset.plane = String(plane.id);

    const code = document.createElement("span");
    code.className = "plane-code";
    code.textContent = plane.code;

    const label = document.createElement("span");
    label.textContent = plane.shortLabel;

    btn.append(dot, code, label);
    btn.addEventListener("click", () => onTogglePlane(plane.id));
    planePillsEl.appendChild(btn);
    pillMap.set(plane.id, btn);
  }

  for (const btn of presetBtns) {
    btn.addEventListener("click", () => onSelectPreset(btn.dataset.preset));
  }

  spreadSlider.addEventListener("input", () => onSpreadChange(parseFloat(spreadSlider.value)));
  themeToggleBtn.addEventListener("click", () => onToggleTheme());
  retryBtn.addEventListener("click", () => onRetryLoad());

  hotspotBtn.addEventListener("click", () => {
    if (hotspotNodeId) onSelectHotspot(hotspotNodeId);
  });

  legendToggleBtn.addEventListener("click", () => {
    legendOpen = !legendOpen;
    legendPopover.classList.toggle("is-hidden", !legendOpen);
    legendToggleBtn.classList.toggle("is-active", legendOpen);
    legendToggleBtn.setAttribute("aria-expanded", String(legendOpen));
    if (legendOpen) discoverCue.classList.add("is-hidden");
  });

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      onUploadGraph(JSON.parse(text), file.name);
    } catch {
      showError(`Could not parse "${file.name}" as JSON.`);
    }
  });

  function setProjectName(name) {
    projectNameEl.textContent = name || "Untitled";
  }

  function setHotspot(node, touchedFiles) {
    if (node) {
      hotspotNodeId = node.id;
      hotspotBtn.textContent = `▲ ${node.label} (${touchedFiles} files)`;
      hotspotBtn.classList.remove("is-hidden");
    } else {
      hotspotNodeId = null;
      hotspotBtn.classList.add("is-hidden");
    }
  }

  function setActivePreset(presetName) {
    for (const btn of presetBtns) {
      btn.classList.toggle("is-active", btn.dataset.preset === presetName);
    }
  }

  function setVisiblePlanes(visibleSet) {
    for (const [id, btn] of pillMap) {
      const isOn = visibleSet.has(id);
      btn.classList.toggle("is-off", !isOn);
      btn.setAttribute("aria-pressed", String(isOn));
    }
  }

  function setDiscoverCueVisible(visible) {
    discoverCue.classList.toggle("is-hidden", !visible || legendOpen);
  }

  function showError(message) {
    statusText.textContent = message;
    statusBanner.classList.remove("is-hidden");
  }

  function clearError() {
    statusBanner.classList.add("is-hidden");
  }

  return {
    setProjectName,
    setHotspot,
    setActivePreset,
    setVisiblePlanes,
    setDiscoverCueVisible,
    showError,
    clearError,
  };
}
