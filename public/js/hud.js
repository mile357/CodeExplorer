/**
 * Floating HUD, Atlas Bottom Dock, clickable hotspot cue, and visual Legend.
 */

export const ISOLATE_FILE_THRESHOLD = 25;

export function createHudController({
  onToggleExpandAll,
  onToggleDirectTrace,
  onToggleIsolate,
  onFitView,
  onToggleTheme,
  onUploadGraph,
  onOpenRepoModal,
  onRetryLoad,
  onSelectHotspot,
}) {
  const projectNameEl = document.getElementById("project-name");
  const expandFilesBtn = document.getElementById("expand-files-toggle");
  const traceDepthBtn = document.getElementById("trace-depth-toggle");
  const fitViewBtn = document.getElementById("fit-view-btn");
  const themeToggleBtn = document.getElementById("theme-toggle");
  const analyzeBtn = document.getElementById("analyze-repo-btn");
  const fileInput = document.getElementById("graph-file-input");
  const discoverCue = document.getElementById("discover-cue");
  const hotspotBtn = document.getElementById("cue-hotspot-btn");
  const legendToggleBtn = document.getElementById("legend-toggle");
  const legendPopover = document.getElementById("legend-popover");
  const statusBanner = document.getElementById("status-banner");
  const statusText = document.getElementById("status-banner-text");
  const retryBtn = document.getElementById("status-retry-btn");
  const footprintPill = document.getElementById("footprint-pill");
  const footprintLabel = document.getElementById("footprint-label");
  const footprintFill = document.getElementById("footprint-fill");
  const isolateBtn = document.getElementById("footprint-isolate-btn");

  let hotspotNodeId = null;
  let legendOpen = false;

  expandFilesBtn?.addEventListener("click", () => onToggleExpandAll?.());
  traceDepthBtn?.addEventListener("click", () => onToggleDirectTrace?.());
  isolateBtn?.addEventListener("click", () => onToggleIsolate?.());
  fitViewBtn?.addEventListener("click", () => onFitView?.());
  themeToggleBtn?.addEventListener("click", () => onToggleTheme?.());
  analyzeBtn?.addEventListener("click", () => onOpenRepoModal?.());
  retryBtn?.addEventListener("click", () => onRetryLoad?.());

  hotspotBtn?.addEventListener("click", () => {
    if (hotspotNodeId) onSelectHotspot?.(hotspotNodeId);
  });

  legendToggleBtn?.addEventListener("click", () => {
    legendOpen = !legendOpen;
    legendPopover?.classList.toggle("is-hidden", !legendOpen);
    legendToggleBtn.classList.toggle("is-active", legendOpen);
    legendToggleBtn.setAttribute("aria-expanded", String(legendOpen));
    if (legendOpen) discoverCue?.classList.add("is-hidden");
  });

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      onUploadGraph?.(JSON.parse(text), file.name);
    } catch {
      showError(`Could not parse "${file.name}" as JSON.`);
    }
  });

  function setProjectName(name) {
    if (projectNameEl) projectNameEl.textContent = name || "Untitled";
  }

  function setHotspot(node, touchedFiles) {
    if (!hotspotBtn) return;
    if (node) {
      hotspotNodeId = node.id;
      hotspotBtn.textContent = `▲ ${node.label} (${touchedFiles} files)`;
      hotspotBtn.classList.remove("is-hidden");
    } else {
      hotspotNodeId = null;
      hotspotBtn.classList.add("is-hidden");
    }
  }

  function setIsolateActive(isIsolated) {
    if (!isolateBtn) return;
    const active = Boolean(isIsolated);
    isolateBtn.classList.toggle("is-active", active);
    isolateBtn.setAttribute("aria-pressed", String(active));
    isolateBtn.textContent = active ? "Show All" : "Isolate";
  }

  function setExpandAll(isExpanded) {
    if (!expandFilesBtn) return;
    const active = Boolean(isExpanded);
    expandFilesBtn.classList.toggle("is-active", active);
    expandFilesBtn.setAttribute("aria-pressed", String(active));
  }

  function setDirectTrace(isDirect) {
    if (!traceDepthBtn) return;
    const active = Boolean(isDirect);
    traceDepthBtn.classList.toggle("is-active", active);
    traceDepthBtn.setAttribute("aria-pressed", String(active));
  }

  function setDiscoverCueVisible(visible) {
    discoverCue?.classList.toggle("is-hidden", !visible || legendOpen);
  }

  function setWorkflowFootprint(stats) {
    if (!footprintPill || !footprintLabel || !footprintFill) return;
    if (!stats || !stats.totalFiles) {
      footprintPill.classList.add("is-hidden");
      return;
    }
    const pct = Math.min(100, Math.round((stats.activeFiles / stats.totalFiles) * 100));
    footprintLabel.textContent = `WORKFLOW: ${stats.activeFiles} / ${stats.totalFiles} files (${pct}%) · ${stats.activeFolders} / ${stats.totalFolders} folders`;
    footprintFill.style.width = `${Math.max(4, pct)}%`;
    footprintPill.classList.toggle("is-high", stats.severity === "high");
    isolateBtn?.classList.toggle("is-hidden", stats.totalFiles <= ISOLATE_FILE_THRESHOLD);
    footprintPill.classList.remove("is-hidden");
  }

  function showError(message) {
    if (statusText) statusText.textContent = message;
    statusBanner?.classList.remove("is-hidden");
  }

  function clearError() {
    statusBanner?.classList.add("is-hidden");
  }

  return {
    setProjectName,
    setHotspot,
    setIsolateActive,
    setExpandAll,
    setDirectTrace,
    setDiscoverCueVisible,
    setWorkflowFootprint,
    showError,
    clearError,
  };
}
