/**
 * Screen-aligned Code Inspector drawer (Node Execution Trace + File Reverse Impact).
 */
import { getShortFileName } from "./layout.js";
import { PLANE_DEFINITIONS, computeFanOut, computeFocusSubgraph } from "./schema.js";
import { createHighlightedCodeElement } from "./syntax.js";

const PLANE_BY_ID = new Map(PLANE_DEFINITIONS.map((p) => [p.id, p]));
const BOUNDARY_LABELS = { browser: "Browser-only", network: "External network I/O", storage: "Local storage", mock: "Mock API boundary" };
const PERSISTENCE_LABELS = { memory: "In-memory (lost on reload)", localStorage: "Persisted in localStorage", remote: "Remote backend", mock: "Simulated response" };
const LANG_BY_EXT = { js: "js", mjs: "js", cjs: "js", jsx: "jsx", ts: "ts", tsx: "tsx", html: "html", htm: "html", css: "css", py: "python", json: "json" };

function formatRepoLabel(graph) {
  const rawUrl = String(graph?.uiShell?.url || "").trim();
  if (rawUrl.startsWith("github.com/")) {
    const [repoPart, refPart] = rawUrl.split("@");
    return refPart ? `https://${repoPart} (branch: ${refPart})` : `https://${repoPart}`;
  }
  if (rawUrl.startsWith("https://") || rawUrl.startsWith("http://")) return rawUrl;
  return graph?.projectName || "this codebase";
}

function codeFence(snippet, filePath) {
  const ext = String(filePath || "").split(".").pop()?.toLowerCase() || "";
  const fence = snippet.includes("```") ? "````" : "```";
  return `${fence}${LANG_BY_EXT[ext] || ""}\n${snippet}\n${fence}`;
}

export function buildAskPrompt(graph, node, sub, nodeMap) {
  const planeDef = PLANE_BY_ID.get(node.plane);
  const connected = Array.from(sub?.downstreamIds || []).slice(0, 6).map((id) => nodeMap.get(id)?.label).filter(Boolean);
  const lines = [
    `I'm using CodeExplorer (https://github.com/mile357/CodeExplorer) to understand this app (${formatRepoLabel(graph)}) and I'm curious about this section of code. Could you walk me through what it does step by step and make sure that I understand along the way?`,
    "",
    `- **Item**: ${node.label} (${planeDef ? `${planeDef.code} // ${planeDef.shortLabel}` : node.kind})`,
    `- **File**: \`${node.filePath}\` (lines ${node.lineStart}-${node.lineEnd})`,
  ];
  if (connected.length > 0) lines.push(`- **Connects to**: ${connected.join(", ")}`);
  lines.push("", codeFence(String(node.codeSnippet || ""), node.filePath));
  return lines.join("\n");
}

function buildFileAskPrompt(graph, fileEntry, fileFocus, nodeMap) {
  const syms = fileEntry.nodes || [];
  const snippet = String(syms[0]?.codeSnippet || "");
  const uiLabels = Array.from(fileFocus?.upstreamUiIds || []).map((id) => nodeMap.get(id)?.label).filter(Boolean).slice(0, 6);
  const lines = [
    `I'm using CodeExplorer (https://github.com/mile357/CodeExplorer) to understand this app (${formatRepoLabel(graph)}) and I'd like an architectural overview of this file and how it connects to the UI.`,
    "",
    `- **File**: \`${fileEntry.path}\` (${fileEntry.role || "code"}, ${fileEntry.lineCount} lines, ${syms.length} symbols)`,
    `- **Symbols**: ${syms.map((s) => s.label).join(", ") || "none"}`,
  ];
  if (uiLabels.length > 0) lines.push(`- **Triggered by UI**: ${uiLabels.join(", ")}`);
  if (fileEntry.imports?.length > 0) lines.push(`- **Imports**: ${fileEntry.imports.join(", ")}`);
  if (snippet) lines.push("", codeFence(snippet, fileEntry.path));
  return lines.join("\n");
}

function buildMarkdownTrace(node, fanOut, sub, nodeMap) {
  const lines = [
    `## CodeExplorer Trace: ${node.label} (\`${node.filePath}:${node.lineStart}-${node.lineEnd}\`)`,
    `- **Coupling**: ${fanOut.severity.toUpperCase()} (${fanOut.touchedFiles} files · ${fanOut.writeCount} state writes · ${fanOut.ioCount} API calls · ${fanOut.upstreamCount} upstream callers)`,
  ];
  if (node.summary) lines.push(`- **Summary**: ${node.summary}`);
  if (sub.orderedDownstreamSteps.length > 0) {
    lines.push("", "### Execution Flow");
    sub.orderedDownstreamSteps.forEach((step, idx) => {
      const target = nodeMap.get(step.to);
      if (target) lines.push(`${idx + 1}. **${step.kind}** → \`${target.label}\`${step.dataLabel ? ` \`(${step.dataLabel})\`` : ""} (\`${target.filePath}:${target.lineStart}\`)`);
    });
  }
  lines.push("", `### Affected Files (${fanOut.files.length})`, ...fanOut.files.map((f) => `- \`${f}\``));
  return lines.join("\n");
}

function buildFileMarkdownTrace(fileEntry, fileFocus, nodeMap) {
  const severity = (fileFocus?.severity || fileEntry.fanOutSeverity || "low").toUpperCase();
  const touched = fileFocus?.touchedFiles ?? fileEntry.maxTouchedFiles ?? 1;
  const uiTriggers = Array.from(fileFocus?.upstreamUiIds || []).map((id) => nodeMap.get(id)).filter(Boolean);
  const lines = [
    `## CodeExplorer File Impact: \`${fileEntry.path}\` (${fileEntry.lineCount} lines)`,
    `- **Role**: ${(fileEntry.role || "code").toUpperCase()} · **Coupling**: ${severity} (${touched} files)`,
  ];
  if (uiTriggers.length > 0) lines.push("", `### Triggered by UI (${uiTriggers.length})`, ...uiTriggers.map((n) => `- \`${n.label}\` (${n.kind})`));
  lines.push("", `### Symbols (${(fileEntry.nodes || []).length})`, ...(fileEntry.nodes || []).map((s) => `- \`${s.label}\` (L${s.lineStart}–${s.lineEnd})`));
  if (fileEntry.imports?.length > 0) lines.push("", `### Imports (${fileEntry.imports.length})`, ...fileEntry.imports.map((imp) => `- \`${imp}\``));
  return lines.join("\n");
}

export function createInspectorController({ onSelectNode, onSelectFile, onClose }) {
  const el = (id) => document.getElementById(id);
  const drawer = el("code-inspector");
  const askBtn = el("inspector-ask-btn");
  const copyBtn = el("inspector-copy-trace");
  const planeBadge = el("inspector-plane-badge");
  const kindChip = el("inspector-kind");
  const titleEl = el("inspector-title");
  const fileEl = el("inspector-file");
  const fanoutBand = el("inspector-fanout-band");
  const fanoutBadge = el("inspector-fanout-badge");
  const blastEl = el("inspector-blast-radius");
  const archMetaEl = el("inspector-arch-meta");
  const summaryEl = el("inspector-summary");
  const flowHeadingEl = el("inspector-flow-heading");
  const flowGroupsEl = el("inspector-flow-groups");
  const codeHeadingEl = el("inspector-code-heading");
  const linesEl = el("inspector-lines");
  const codeFrame = el("inspector-code");

  let lastTraceMarkdown = "";
  let lastAskPrompt = "";

  el("inspector-close")?.addEventListener("click", () => onClose());
  async function copyToClipboard(btn, text, defaultLabel, successLabel) {
    if (!text) return;
    try { await navigator.clipboard.writeText(text); btn.textContent = successLabel; }
    catch { btn.textContent = "Copy failed"; }
    window.setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
  }
  askBtn?.addEventListener("click", () => copyToClipboard(askBtn, lastAskPrompt, "Ask about this", "Prompt copied ✓"));
  copyBtn?.addEventListener("click", () => copyToClipboard(copyBtn, lastTraceMarkdown, "Copy Trace", "Copied ✓"));

  function closeDrawer() {
    drawer.classList.add("is-closed");
    drawer.setAttribute("aria-hidden", "true");
    lastTraceMarkdown = "";
    lastAskPrompt = "";
  }

  function applyCouplingBand(severity, isOrphan, touchedFiles, detail = "", orphanLabel = "UNUSED / ORPHAN") {
    fanoutBand.classList.toggle("is-high", severity === "high");
    fanoutBadge.className = "fanout-badge";
    if (isOrphan) fanoutBadge.textContent = `○ ${orphanLabel} · 0 connections`;
    else if (severity === "high") { fanoutBadge.classList.add("is-high"); fanoutBadge.textContent = `▲ HIGH COUPLING · ${touchedFiles} files${detail}`; }
    else if (severity === "moderate") { fanoutBadge.classList.add("is-moderate"); fanoutBadge.textContent = `◆ MODERATE · ${touchedFiles} files${detail}`; }
    else fanoutBadge.textContent = `● CLEAN · ${touchedFiles} ${touchedFiles === 1 ? "file" : "files"}${detail}`;
  }

  function makeChipButton({ numText, plane, kind, labelText, metaText, deep, onClick }) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `flow-chip${deep ? " is-hop-deep" : ""}`;
    const left = document.createElement("span");
    left.className = "flow-chip-left";
    if (numText) { const num = document.createElement("span"); num.className = "step-num"; num.textContent = numText; left.appendChild(num); }
    const dot = document.createElement("span"); dot.className = "plane-dot"; dot.dataset.plane = String(plane || 2);
    const verb = document.createElement("span"); verb.className = "verb-tag"; verb.dataset.kind = kind; verb.textContent = kind;
    const label = document.createElement("span"); label.textContent = labelText;
    left.append(dot, verb, label);
    const meta = document.createElement("span"); meta.className = "flow-chip-meta"; meta.textContent = metaText;
    btn.append(left, meta);
    btn.addEventListener("click", onClick);
    return btn;
  }

  function appendTraceBlock(title, buttons) {
    const block = document.createElement("div");
    block.className = "trace-block";
    const heading = document.createElement("div");
    heading.className = "trace-subheading";
    heading.textContent = title;
    block.append(heading, ...buttons);
    flowGroupsEl.appendChild(block);
  }

  function setArchPills(tags) {
    archMetaEl.replaceChildren(...tags.map((text) => {
      const pill = document.createElement("span");
      pill.className = "arch-pill";
      pill.textContent = text;
      return pill;
    }));
  }

  function openDrawer(snippet, lineStart, lineRangeText, filePath) {
    linesEl.textContent = lineRangeText;
    codeFrame.replaceChildren(...(snippet != null ? [createHighlightedCodeElement(snippet, lineStart, filePath)] : []));
    drawer.classList.remove("is-closed");
    drawer.setAttribute("aria-hidden", "false");
  }

  function render(graph, selectedId) {
    const nodeMap = new Map((graph?.nodes || []).map((n) => [n.id, n]));
    const node = graph && selectedId ? nodeMap.get(selectedId) : null;
    if (!node) return closeDrawer();

    const planeDef = PLANE_BY_ID.get(node.plane);
    const fanOut = computeFanOut(graph, node.id);
    const sub = computeFocusSubgraph(graph, node.id);
    lastTraceMarkdown = buildMarkdownTrace(node, fanOut, sub, nodeMap);
    lastAskPrompt = buildAskPrompt(graph, node, sub, nodeMap);

    planeBadge.textContent = `${planeDef.code} // ${planeDef.shortLabel.toUpperCase()}`;
    planeBadge.dataset.plane = String(node.plane);
    kindChip.textContent = node.kind;
    titleEl.textContent = node.label;
    fileEl.textContent = `${node.filePath}:${node.lineStart}–${node.lineEnd}`;
    if (flowHeadingEl) flowHeadingEl.textContent = "Execution Trace";
    if (codeHeadingEl) codeHeadingEl.textContent = "Source Snippet";

    const effects = [];
    if (fanOut.writeCount > 0) effects.push(`${fanOut.writeCount} ${fanOut.writeCount === 1 ? "write" : "writes"}`);
    if (fanOut.ioCount > 0) effects.push(`${fanOut.ioCount} ${fanOut.ioCount === 1 ? "API call" : "API calls"}`);
    applyCouplingBand(fanOut.severity, fanOut.isOrphan, fanOut.touchedFiles, effects.length ? ` · ${effects.join(" · ")}` : "");

    blastEl.textContent = `↳ Blast radius: used by ${fanOut.upstreamCount} upstream callers`;
    blastEl.classList.toggle("is-hidden", fanOut.upstreamCount < 2);

    const tags = [];
    if (node.boundary && BOUNDARY_LABELS[node.boundary]) tags.push(BOUNDARY_LABELS[node.boundary]);
    if (node.persistence && PERSISTENCE_LABELS[node.persistence]) tags.push(PERSISTENCE_LABELS[node.persistence]);
    if (node.async) tags.push("Async / await");
    if (node.view && node.view !== "shared") tags.push(`View: ${node.view}`);
    setArchPills(tags);
    summaryEl.textContent = node.summary || `Located in ${node.filePath} (lines ${node.lineStart}–${node.lineEnd}).`;

    flowGroupsEl.replaceChildren();
    if (sub.directUpstreamEdges.length === 0 && sub.orderedDownstreamSteps.length === 0) {
      const empty = document.createElement("p");
      empty.className = "flow-empty";
      empty.textContent = "No connected nodes — candidate for cleanup or dead-code removal.";
      flowGroupsEl.appendChild(empty);
    } else {
      const upBtns = sub.directUpstreamEdges.map((edge) => {
        const caller = nodeMap.get(edge.from);
        return caller && makeChipButton({
          numText: "←", plane: caller.plane, kind: edge.kind,
          labelText: edge.dataLabel ? `${caller.label} (${edge.dataLabel})` : caller.label,
          metaText: getShortFileName(caller.filePath), onClick: () => onSelectNode(caller.id),
        });
      }).filter(Boolean);
      if (upBtns.length > 0) appendTraceBlock("TRIGGERED / CALLED BY", upBtns);

      const downBtns = sub.orderedDownstreamSteps.map((step, idx) => {
        const target = nodeMap.get(step.to);
        return target && makeChipButton({
          numText: `${idx + 1}.`, plane: target.plane, kind: step.kind, deep: step.hop > 1,
          labelText: step.dataLabel ? `${target.label} (${step.dataLabel})` : target.label,
          metaText: getShortFileName(target.filePath), onClick: () => onSelectNode(target.id),
        });
      }).filter(Boolean);
      if (downBtns.length > 0) appendTraceBlock("DOWNSTREAM FLOW (ORDERED)", downBtns);
    }
    openDrawer(node.codeSnippet, node.lineStart, `L${node.lineStart}–${node.lineEnd}`, node.filePath);
  }

  function renderFile(graph, fileEntry, fileFocus) {
    if (!graph || !fileEntry) return closeDrawer();
    const nodeMap = new Map((graph.nodes || []).map((n) => [n.id, n]));
    const syms = fileEntry.nodes || [];
    const uiNodes = Array.from(fileFocus?.upstreamUiIds || []).map((id) => nodeMap.get(id)).filter(Boolean);
    const severity = fileFocus?.severity || fileEntry.fanOutSeverity || "low";
    const touchedFiles = fileFocus?.touchedFiles ?? fileEntry.maxTouchedFiles ?? 1;
    const isOrphan = Boolean(fileFocus ? fileFocus.isOrphan : fileEntry.isOrphan);

    lastTraceMarkdown = buildFileMarkdownTrace(fileEntry, fileFocus, nodeMap);
    lastAskPrompt = buildFileAskPrompt(graph, fileEntry, fileFocus, nodeMap);

    planeBadge.textContent = `FILE // ${String(fileEntry.role || "code").toUpperCase()}`;
    planeBadge.dataset.plane = String(fileEntry.planeColorId || 2);
    kindChip.textContent = `${syms.length} ${syms.length === 1 ? "symbol" : "symbols"}`;
    titleEl.textContent = fileEntry.name;
    fileEl.textContent = `${fileEntry.path} · ${fileEntry.lineCount} lines`;
    if (flowHeadingEl) flowHeadingEl.textContent = "Reverse Impact & Symbols";
    if (codeHeadingEl) codeHeadingEl.textContent = "Primary Symbol Preview";

    if (fileEntry.isUntraced) {
      fanoutBand.classList.remove("is-high");
      fanoutBadge.className = "fanout-badge";
      fanoutBadge.textContent = "◦ SUPPORTING FILE · 0 traced UI wires";
    } else {
      applyCouplingBand(severity, isOrphan, touchedFiles, "", "UNUSED FILE");
    }
    blastEl.textContent = `↳ Used by ${uiNodes.length} UI ${uiNodes.length === 1 ? "control" : "controls"} across app`;
    blastEl.classList.toggle("is-hidden", uiNodes.length === 0);

    const tags = [];
    if (fileEntry.boundary && BOUNDARY_LABELS[fileEntry.boundary]) tags.push(BOUNDARY_LABELS[fileEntry.boundary]);
    if (fileEntry.folder) tags.push(`Folder: ${fileEntry.folder}`);
    setArchPills(tags);
    summaryEl.textContent = fileEntry.isUntraced
      ? `${fileEntry.name} is part of this repository (${fileEntry.lineCount} lines) with no direct static UI trace links.`
      : `${fileEntry.name} defines ${syms.length} ${syms.length === 1 ? "symbol" : "symbols"} and reaches ${touchedFiles} ${touchedFiles === 1 ? "file" : "files"} downstream.`;

    flowGroupsEl.replaceChildren();
    if (uiNodes.length > 0) {
      appendTraceBlock("TRIGGERED BY UI", uiNodes.map((u) => makeChipButton({
        numText: "←", plane: u.plane, kind: u.kind, labelText: u.label,
        metaText: u.view && u.view !== "shared" ? u.view : "shared", onClick: () => onSelectNode(u.id),
      })));
    }
    if (syms.length > 0) {
      appendTraceBlock("SYMBOLS IN THIS FILE", syms.map((s) => makeChipButton({
        plane: s.plane, kind: s.kind, labelText: s.label,
        metaText: `L${s.lineStart}–${s.lineEnd}`, onClick: () => onSelectNode(s.id),
      })));
    }
    if (fileEntry.imports?.length > 0) {
      appendTraceBlock("IMPORTS", fileEntry.imports.map((imp) => makeChipButton({
        plane: 3, kind: "import", labelText: getShortFileName(imp), metaText: imp, onClick: () => onSelectFile?.(imp),
      })));
    }

    const primary = syms[0];
    openDrawer(primary ? primary.codeSnippet : null, primary?.lineStart || 1, primary ? `L${primary.lineStart}–${primary.lineEnd}` : `1–${fileEntry.lineCount}`, fileEntry.path);
  }

  return { render, renderFile };
}
