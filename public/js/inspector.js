/**
 * Screen-aligned Code Inspector drawer.
 * Presents plain-English coupling & blast radius, boundary/persistence cues,
 * an ordered step-by-step Execution Trace, safe syntax-highlighted code,
 * and a 1-click "Copy Trace" markdown export for AI coding agents.
 */

import { getShortFileName } from "./layout.js";
import { PLANE_DEFINITIONS, computeFanOut, computeFocusSubgraph } from "./schema.js";
import { createHighlightedCodeElement } from "./syntax.js";

const PLANE_BY_ID = new Map(PLANE_DEFINITIONS.map((p) => [p.id, p]));

const BOUNDARY_LABELS = {
  browser: "Browser-only",
  network: "External network I/O",
  storage: "Local storage",
  mock: "Mock API boundary",
};

const PERSISTENCE_LABELS = {
  memory: "In-memory (lost on reload)",
  localStorage: "Persisted in localStorage",
  remote: "Remote backend",
  mock: "Simulated response",
};

const LANG_BY_EXT = {
  js: "js", mjs: "js", cjs: "js", jsx: "jsx",
  ts: "ts", tsx: "tsx", html: "html", htm: "html",
  css: "css", py: "python", json: "json",
};

function formatRepoLabel(graph) {
  const rawUrl = String(graph?.uiShell?.url || "").trim();
  if (rawUrl.startsWith("github.com/")) {
    const [repoPart, refPart] = rawUrl.split("@");
    return refPart ? `https://${repoPart} (branch: ${refPart})` : `https://${repoPart}`;
  }
  if (rawUrl.startsWith("https://") || rawUrl.startsWith("http://")) return rawUrl;
  return graph?.projectName || "this codebase";
}

export function buildAskPrompt(graph, node, sub, nodeMap) {
  const repoLabel = formatRepoLabel(graph);
  const planeDef = PLANE_BY_ID.get(node.plane);
  const ext = String(node.filePath || "").split(".").pop()?.toLowerCase() || "";
  const lang = LANG_BY_EXT[ext] || "";
  const snippet = String(node.codeSnippet || "");
  const fence = snippet.includes("```") ? "````" : "```";

  const connected = Array.from(sub?.downstreamIds || [])
    .slice(0, 6)
    .map((id) => nodeMap.get(id)?.label)
    .filter(Boolean);

  const lines = [
    `I'm using CodeExplorer (https://github.com/mile357/CodeExplorer) to understand this app (${repoLabel}) and I'm curious about this section of code. Could you walk me through what it does step by step and make sure that I understand along the way?`,
    "",
    `- **Item**: ${node.label} (${planeDef ? `${planeDef.code} // ${planeDef.shortLabel}` : node.kind})`,
    `- **File**: \`${node.filePath}\` (lines ${node.lineStart}-${node.lineEnd})`,
  ];
  if (connected.length > 0) lines.push(`- **Connects to**: ${connected.join(", ")}`);
  lines.push("", `${fence}${lang}`, snippet, fence);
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
      if (!target) return;
      const data = step.dataLabel ? ` \`(${step.dataLabel})\`` : "";
      lines.push(
        `${idx + 1}. **${step.kind}** → \`${target.label}\`${data} (\`${target.filePath}:${target.lineStart}\`)`
      );
    });
  }
  lines.push("", `### Affected Files (${fanOut.files.length})`, ...fanOut.files.map((f) => `- \`${f}\``));
  return lines.join("\n");
}

export function createInspectorController({ onSelectNode, onClose }) {
  const drawer = document.getElementById("code-inspector");
  const closeBtn = document.getElementById("inspector-close");
  const askBtn = document.getElementById("inspector-ask-btn");
  const copyBtn = document.getElementById("inspector-copy-trace");
  const planeBadge = document.getElementById("inspector-plane-badge");
  const kindChip = document.getElementById("inspector-kind");
  const titleEl = document.getElementById("inspector-title");
  const fileEl = document.getElementById("inspector-file");
  const fanoutBand = document.getElementById("inspector-fanout-band");
  const fanoutBadge = document.getElementById("inspector-fanout-badge");
  const blastEl = document.getElementById("inspector-blast-radius");
  const archMetaEl = document.getElementById("inspector-arch-meta");
  const summaryEl = document.getElementById("inspector-summary");
  const flowGroupsEl = document.getElementById("inspector-flow-groups");
  const linesEl = document.getElementById("inspector-lines");
  const codeFrame = document.getElementById("inspector-code");

  let lastTraceMarkdown = "";
  let lastAskPrompt = "";

  closeBtn.addEventListener("click", () => onClose());

  async function copyToClipboard(btn, text, defaultLabel, successLabel) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = successLabel;
    } catch {
      btn.textContent = "Copy failed";
    }
    window.setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
  }

  askBtn?.addEventListener("click", () => copyToClipboard(askBtn, lastAskPrompt, "Ask about this", "Prompt copied ✓"));
  copyBtn.addEventListener("click", () => copyToClipboard(copyBtn, lastTraceMarkdown, "Copy Trace", "Copied ✓"));

  function makeStepButton({ numText, kind, target, dataLabel, deep }) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `flow-chip${deep ? " is-hop-deep" : ""}`;

    const left = document.createElement("span");
    left.className = "flow-chip-left";

    if (numText) {
      const num = document.createElement("span");
      num.className = "step-num";
      num.textContent = numText;
      left.appendChild(num);
    }

    const dot = document.createElement("span");
    dot.className = "plane-dot";
    dot.dataset.plane = String(target.plane);

    const verb = document.createElement("span");
    verb.className = "verb-tag";
    verb.dataset.kind = kind;
    verb.textContent = kind;

    const label = document.createElement("span");
    label.textContent = dataLabel ? `${target.label} (${dataLabel})` : target.label;

    left.append(dot, verb, label);

    const meta = document.createElement("span");
    meta.className = "flow-chip-meta";
    meta.textContent = getShortFileName(target.filePath);

    btn.append(left, meta);
    btn.addEventListener("click", () => onSelectNode(target.id));
    return btn;
  }

  function render(graph, selectedId) {
    if (!graph || !selectedId) {
      drawer.classList.add("is-closed");
      drawer.setAttribute("aria-hidden", "true");
      lastTraceMarkdown = "";
      lastAskPrompt = "";
      return;
    }

    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const node = nodeMap.get(selectedId);
    if (!node) {
      drawer.classList.add("is-closed");
      drawer.setAttribute("aria-hidden", "true");
      return;
    }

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
    linesEl.textContent = `L${node.lineStart}–${node.lineEnd}`;

    fanoutBand.classList.toggle("is-high", fanOut.severity === "high");
    fanoutBadge.className = "fanout-badge";
    const effects = [];
    if (fanOut.writeCount > 0) effects.push(`${fanOut.writeCount} ${fanOut.writeCount === 1 ? "write" : "writes"}`);
    if (fanOut.ioCount > 0) effects.push(`${fanOut.ioCount} ${fanOut.ioCount === 1 ? "API call" : "API calls"}`);
    const detail = effects.length > 0 ? ` · ${effects.join(" · ")}` : "";

    if (fanOut.isOrphan) {
      fanoutBadge.textContent = "○ UNUSED / ORPHAN · 0 connections";
    } else if (fanOut.severity === "high") {
      fanoutBadge.classList.add("is-high");
      fanoutBadge.textContent = `▲ HIGH COUPLING · ${fanOut.touchedFiles} files${detail}`;
    } else if (fanOut.severity === "moderate") {
      fanoutBadge.classList.add("is-moderate");
      fanoutBadge.textContent = `◆ MODERATE · ${fanOut.touchedFiles} files${detail}`;
    } else {
      fanoutBadge.textContent = `● CLEAN · ${fanOut.touchedFiles} ${fanOut.touchedFiles === 1 ? "file" : "files"}${detail}`;
    }

    if (fanOut.upstreamCount >= 2) {
      blastEl.textContent = `↳ Blast radius: used by ${fanOut.upstreamCount} upstream callers`;
      blastEl.classList.remove("is-hidden");
    } else {
      blastEl.classList.add("is-hidden");
    }

    archMetaEl.replaceChildren();
    const tags = [];
    if (node.boundary && BOUNDARY_LABELS[node.boundary]) tags.push(BOUNDARY_LABELS[node.boundary]);
    if (node.persistence && PERSISTENCE_LABELS[node.persistence]) tags.push(PERSISTENCE_LABELS[node.persistence]);
    if (node.async) tags.push("Async / await");
    if (node.view && node.view !== "shared") tags.push(`View: ${node.view}`);
    for (const text of tags) {
      const pill = document.createElement("span");
      pill.className = "arch-pill";
      pill.textContent = text;
      archMetaEl.appendChild(pill);
    }

    summaryEl.textContent =
      node.summary || `Located in ${node.filePath} (lines ${node.lineStart}–${node.lineEnd}).`;

    flowGroupsEl.replaceChildren();
    if (sub.directUpstreamEdges.length === 0 && sub.orderedDownstreamSteps.length === 0) {
      const empty = document.createElement("p");
      empty.className = "flow-empty";
      empty.textContent = "No connected nodes — candidate for cleanup or dead-code removal.";
      flowGroupsEl.appendChild(empty);
    } else {
      if (sub.directUpstreamEdges.length > 0) {
        const upBlock = document.createElement("div");
        upBlock.className = "trace-block";
        const heading = document.createElement("div");
        heading.className = "trace-subheading";
        heading.textContent = "TRIGGERED / CALLED BY";
        upBlock.appendChild(heading);
        for (const edge of sub.directUpstreamEdges) {
          const caller = nodeMap.get(edge.from);
          if (!caller) continue;
          upBlock.appendChild(
            makeStepButton({
              numText: "←",
              kind: edge.kind,
              target: caller,
              dataLabel: edge.dataLabel,
              deep: false,
            })
          );
        }
        flowGroupsEl.appendChild(upBlock);
      }

      if (sub.orderedDownstreamSteps.length > 0) {
        const downBlock = document.createElement("div");
        downBlock.className = "trace-block";
        const heading = document.createElement("div");
        heading.className = "trace-subheading";
        heading.textContent = "DOWNSTREAM FLOW (ORDERED)";
        downBlock.appendChild(heading);
        sub.orderedDownstreamSteps.forEach((step, idx) => {
          const target = nodeMap.get(step.to);
          if (!target) return;
          downBlock.appendChild(
            makeStepButton({
              numText: `${idx + 1}.`,
              kind: step.kind,
              target,
              dataLabel: step.dataLabel,
              deep: step.hop > 1,
            })
          );
        });
        flowGroupsEl.appendChild(downBlock);
      }
    }

    codeFrame.replaceChildren(
      createHighlightedCodeElement(node.codeSnippet, node.lineStart, node.filePath)
    );

    drawer.classList.remove("is-closed");
    drawer.setAttribute("aria-hidden", "false");
  }

  return { render };
}
