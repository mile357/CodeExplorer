/**
 * Analyze Repository modal controller (GitHub URL / owner/repo / local folder / Demo).
 * Zero innerHTML, strict no-store fetch against POST /api/analyze.
 */

export function createRepoModalController({ onGraphAnalyzed }) {
  const backdrop = document.getElementById("repo-modal-backdrop");
  const closeBtn = document.getElementById("repo-modal-close");
  const form = document.getElementById("repo-analyze-form");
  const sourceInput = document.getElementById("repo-source-input");
  const refInput = document.getElementById("repo-ref-input");
  const submitBtn = document.getElementById("repo-analyze-submit");
  const statusEl = document.getElementById("repo-modal-status");
  const presetBtns = Array.from(document.querySelectorAll("[data-quick-source]"));

  let openState = false;
  let busy = false;

  function setStatus(message, tone = "info") {
    statusEl.textContent = message || "";
    statusEl.dataset.tone = tone;
    statusEl.classList.toggle("is-hidden", !message);
  }

  function setBusy(isBusy) {
    busy = isBusy;
    sourceInput.disabled = isBusy;
    refInput.disabled = isBusy;
    submitBtn.disabled = isBusy;
    submitBtn.textContent = isBusy ? "Analyzing…" : "Analyze";
    for (const btn of presetBtns) btn.disabled = isBusy;
  }

  function open(prefill = "") {
    openState = true;
    backdrop.classList.remove("is-hidden");
    backdrop.setAttribute("aria-hidden", "false");
    if (prefill) sourceInput.value = prefill;
    setStatus("");
    window.setTimeout(() => {
      sourceInput.focus();
      sourceInput.select();
    }, 20);
  }

  function close() {
    if (busy) return;
    openState = false;
    backdrop.classList.add("is-hidden");
    backdrop.setAttribute("aria-hidden", "true");
  }

  async function runAnalyze(source, ref = "") {
    const cleaned = String(source || "").trim();
    if (!cleaned) {
      setStatus("Enter a GitHub repo URL (e.g. https://github.com/mile357/heyJournal) or local folder path.", "error");
      sourceInput.focus();
      return;
    }

    setBusy(true);
    const label = cleaned.toLowerCase() === "demo" ? "PulseDeck demo" : cleaned;
    setStatus(`Fetching & analyzing ${label}…`, "info");

    try {
      const body = { source: cleaned };
      if (ref && ref.trim()) body.ref = ref.trim();

      const resp = await fetch("/api/analyze", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      let payload = null;
      try {
        payload = await resp.json();
      } catch {
        payload = null;
      }

      if (!resp.ok || !payload?.ok || !payload?.graph) {
        const msg = payload?.error || `Analyzer returned HTTP ${resp.status}`;
        setStatus(msg, "error");
        setBusy(false);
        return;
      }

      setBusy(false);
      close();
      onGraphAnalyzed(payload.graph, payload.meta || { source: cleaned });
    } catch {
      setStatus("Could not reach the local CodeExplorer server. Check that server.py is running.", "error");
      setBusy(false);
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!busy) runAnalyze(sourceInput.value, refInput.value);
  });

  for (const btn of presetBtns) {
    btn.addEventListener("click", () => {
      if (busy) return;
      const src = btn.dataset.quickSource || "";
      sourceInput.value = src === "demo" ? "" : src;
      refInput.value = "";
      runAnalyze(src, "");
    });
  }

  closeBtn.addEventListener("click", () => close());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });

  window.addEventListener("keydown", (event) => {
    if (openState && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });

  return {
    open,
    close,
    isOpen: () => openState,
  };
}
