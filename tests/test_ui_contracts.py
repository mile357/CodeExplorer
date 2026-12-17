"""Executable Meta-Tests: WCAG AA contrast, mechanical audit, ES module imports, and modularity."""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess
import sys
import unittest

from code_explorer.schema import compute_fan_out, compute_focus_subgraph, validate_graph

PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent
TOKENS_CSS = PROJECT_ROOT / "public" / "css" / "tokens.css"
PUBLIC_JS = PROJECT_ROOT / "public" / "js"
DEMO_GRAPH_PATH = PROJECT_ROOT / "data" / "demo-graph.json"
JSC_BIN = pathlib.Path(
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
)


def _hex_to_rgb(hex_color: str) -> tuple[float, float, float]:
    h = hex_color.lstrip("#")
    return tuple(int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))  # type: ignore[return-value]


def _rel_luminance(hex_color: str) -> float:
    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = _hex_to_rgb(hex_color)
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def contrast_ratio(fg: str, bg: str) -> float:
    l1 = _rel_luminance(fg)
    l2 = _rel_luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def parse_theme_blocks(css_text: str) -> dict[str, dict[str, str]]:
    themes: dict[str, dict[str, str]] = {"dark": {}, "light": {}}
    dark_match = re.search(r':root,\s*\[data-theme="dark"\]\s*\{([^}]+)\}', css_text, re.S)
    light_match = re.search(r'\[data-theme="light"\]\s*\{([^}]+)\}', css_text, re.S)
    var_re = re.compile(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\b")

    if dark_match:
        for name, val in var_re.findall(dark_match.group(1)):
            themes["dark"][name] = val.lower()
    if light_match:
        for name, val in var_re.findall(light_match.group(1)):
            themes["light"][name] = val.lower()
    return themes


class TestUIContracts(unittest.TestCase):
    def test_wcag_aa_contrast_all_dark_and_light_tokens(self) -> None:
        themes = parse_theme_blocks(TOKENS_CSS.read_text(encoding="utf-8"))
        self.assertTrue(themes["dark"], "Failed to parse dark theme tokens")
        self.assertTrue(themes["light"], "Failed to parse light theme tokens")

        text_tokens = [
            "--text-primary",
            "--text-secondary",
            "--text-muted",
            "--plane-1",
            "--plane-2",
            "--plane-3",
            "--plane-4",
            "--ok-mint",
            "--danger",
        ]
        syntax_tokens = [
            "--syn-keyword",
            "--syn-string",
            "--syn-number",
            "--syn-comment",
            "--syn-tag",
            "--syn-attr",
            "--syn-punct",
        ]

        for mode, palette in themes.items():
            for surface_key in ("--bg-void", "--surface-hud", "--surface-card"):
                bg = palette[surface_key]
                for fg_key in text_tokens:
                    ratio = contrast_ratio(palette[fg_key], bg)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"[{mode}] {fg_key} ({palette[fg_key]}) on {surface_key} ({bg}) = {ratio:.2f}:1 (< 4.5:1)",
                    )

            # High fan-out amber text against both standard HUD and amber warning surface
            for bg_key in ("--surface-hud", "--warn-amber-bg"):
                ratio = contrast_ratio(palette["--warn-amber"], palette[bg_key])
                self.assertGreaterEqual(
                    ratio,
                    4.5,
                    f"[{mode}] --warn-amber on {bg_key} = {ratio:.2f}:1 (< 4.5:1)",
                )

            # Syntax tokens on code frame surface (--surface-card)
            code_bg = palette["--surface-card"]
            for syn_key in syntax_tokens:
                ratio = contrast_ratio(palette[syn_key], code_bg)
                self.assertGreaterEqual(
                    ratio,
                    4.5,
                    f"[{mode}] {syn_key} ({palette[syn_key]}) on --surface-card ({code_bg}) = {ratio:.2f}:1 (< 4.5:1)",
                )

    def test_baseline_mechanical_audit_passes(self) -> None:
        res = subprocess.run(
            [sys.executable, str(PROJECT_ROOT / "scripts" / "audit_baseline.py"), str(PROJECT_ROOT)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_solution_index_in_sync(self) -> None:
        res = subprocess.run(
            [
                sys.executable,
                str(PROJECT_ROOT / "scripts" / "build_solution_index.py"),
                "--check",
                str(PROJECT_ROOT / "docs" / "solutions"),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_es_module_relative_imports_resolve_and_modules_stay_lean(self) -> None:
        import_re = re.compile(r"""from\s+["'](\.[^"']+)["']""")
        for js_file in sorted(PUBLIC_JS.glob("*.js")):
            text = js_file.read_text(encoding="utf-8")
            line_count = len(text.splitlines())
            self.assertLessEqual(
                line_count,
                320,
                f"{js_file.name} has {line_count} lines (keep modules focused <= 320 lines)",
            )
            for rel_import in import_re.findall(text):
                clean = rel_import.split("?", 1)[0]
                target = (js_file.parent / clean).resolve()
                self.assertTrue(
                    target.is_file(),
                    f"Broken relative ES import in {js_file.name}: {rel_import}",
                )

    def test_javascriptcore_syntax_differential_parity_and_ray_picking(self) -> None:
        if not JSC_BIN.is_file() and not shutil.which("jsc"):
            self.skipTest("JavaScriptCore CLI (jsc) not available on this platform")
        jsc = str(JSC_BIN if JSC_BIN.is_file() else shutil.which("jsc"))

        # 1. Verify every ES module parses cleanly with zero syntax errors
        js_paths = [
            str(p)
            for folder in (PUBLIC_JS, PROJECT_ROOT / "examples" / "demo-app")
            for p in sorted(folder.rglob("*.js"))
        ]
        syntax_script = f"""
const files = {json.dumps(js_paths)};
for (const path of files) {{
  checkModuleSyntax(readFile(path));
}}
"""
        syntax_res = subprocess.run(
            [jsc, "-e", syntax_script],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            syntax_res.returncode,
            0,
            f"JS syntax error:\n{syntax_res.stdout}\n{syntax_res.stderr}",
        )

        # 2. Differential parity (Python vs JS) + 3D projection <-> ray-plane pick roundtrip
        graph = json.loads(DEMO_GRAPH_PATH.read_text(encoding="utf-8"))
        py_fan = {n["id"]: compute_fan_out(graph, n["id"]) for n in graph["nodes"]}
        py_sub = {
            n["id"]: sorted(compute_focus_subgraph(graph, n["id"])["nodeIds"])
            for n in graph["nodes"]
        }

        harness = f"""
import {{ validateGraph, computeFocusSubgraph, computeFanOut }} from "{PUBLIC_JS / 'schema.js'}";
import {{ buildSceneLayout, isNodeVisibleInView }} from "{PUBLIC_JS / 'layout.js'}";
import {{ computeExposeLayout, createCameraState, getPlaneTransform, projectPoint, pickAtScreen, CAMERA_PRESETS }} from "{PUBLIC_JS / 'camera.js'}";
import {{ tokenizeLine }} from "{PUBLIC_JS / 'syntax.js'}";
import {{ buildAskPrompt }} from "{PUBLIC_JS / 'inspector.js'}";

const graph = {json.dumps(graph)};
const errs = validateGraph(graph);
if (errs.length !== 0) throw new Error("JS validateGraph failed: " + errs.join("; "));

const badVectors = [
  null,
  {{}},
  {{ version: "0.2.0", projectName: "bad", nodes: [{{ id: "a", plane: 5, kind: "btn", label: "x", filePath: "a.js", lineStart: 1, lineEnd: 1, codeSnippet: "" }}], edges: [] }},
  {{ version: "0.2.0", projectName: "bad", nodes: [{{ id: "a", plane: 1, kind: "btn", label: "x", filePath: "../escape.js", lineStart: 1, lineEnd: 1, codeSnippet: "" }}], edges: [] }},
  {{ version: "0.2.0", projectName: "bad", nodes: [], edges: [{{ id: "e1", from: "missing", to: "missing2", kind: "handles" }}] }},
];
for (const vec of badVectors) {{
  if (validateGraph(vec).length === 0) throw new Error("JS failed to reject invalid vector");
}}

const jsFan = {{}};
const jsSub = {{}};
for (const n of graph.nodes) {{
  jsFan[n.id] = computeFanOut(graph, n.id);
  jsSub[n.id] = Array.from(computeFocusSubgraph(graph, n.id).nodeIds).sort();
}}

// Verify adaptive Exposé chooses 2x2 four-square on standard desktops and 4x1 on super-ultrawides
if (computeExposeLayout(1440, 900, false).cols !== 2) throw new Error("Expected 2x2 Exposé on 1440x900");
if (computeExposeLayout(3440, 1080, false).cols !== 4) throw new Error("Expected 4x1 Exposé on 3440x1080");

// Verify 3D projection -> ray-plane picking across all 4 presets (incl. 2x2 Expose) & all Plane 1 views
const vw = 1280, vh = 800, zSpacing = 1.55;
for (const viewId of ["tasks", "notes", "settings"]) {{
  const layout = buildSceneLayout(graph, viewId);
  for (const preset of Object.keys(CAMERA_PRESETS)) {{
    const cam = createCameraState(preset);
    const t1 = getPlaneTransform(1, zSpacing, cam);
    for (const tab of layout.viewTabRects) {{
      const pt = projectPoint(tab.rect.cx + t1.offsetX, tab.rect.cy + t1.offsetY, t1.z, cam, vw, vh);
      const hit = pickAtScreen(pt.sx, pt.sy, layout, [1, 2, 3, 4], zSpacing, cam, vw, vh);
      if (hit.viewTabId !== tab.viewId) {{
        throw new Error(`Tab pick mismatch on ${{preset}}/${{viewId}} for ${{tab.viewId}}: got ${{hit.viewTabId}}`);
      }}
    }}
    const planesToCheck = preset === "expose" ? [1, 2, 3, 4] : [1];
    for (const pid of planesToCheck) {{
      const tp = getPlaneTransform(pid, zSpacing, cam);
      for (const node of layout.nodesByPlane.get(pid)) {{
        if (!isNodeVisibleInView(node, viewId)) continue;
        const placed = layout.placedNodes.get(node.id);
        const pt = projectPoint(placed.rect.cx + tp.offsetX, placed.rect.cy + tp.offsetY, tp.z, cam, vw, vh);
        const hit = pickAtScreen(pt.sx, pt.sy, layout, [1, 2, 3, 4], zSpacing, cam, vw, vh);
        if (hit.nodeId !== node.id) {{
          throw new Error(`Ray pick mismatch on ${{preset}}/${{viewId}}/P${{pid}} for ${{node.id}}: got ${{hit.nodeId}}`);
        }}
      }}
    }}
  }}
}}

// Verify XSS payload stays inert tokenized text
const xssLine = '<img src=x onerror="alert(1)">';
const toks = tokenizeLine(xssLine, true);
if (toks.map((t) => t.text).join("") !== xssLine) {{
  throw new Error("Tokenizer mutated source text");
}}

// Verify "Ask about this" prompt builder includes GitHub repo link and code snippet
const sampleNode = graph.nodes[0];
const sampleMap = new Map(graph.nodes.map((n) => [n.id, n]));
const ghGraph = {{ ...graph, uiShell: {{ ...graph.uiShell, url: "github.com/mile357/heyJournal" }} }};
const askPrompt = buildAskPrompt(ghGraph, sampleNode, computeFocusSubgraph(ghGraph, sampleNode.id), sampleMap);
if (!askPrompt.includes("https://github.com/mile357/CodeExplorer") || !askPrompt.includes("https://github.com/mile357/heyJournal") || !askPrompt.includes(sampleNode.codeSnippet)) {{
  throw new Error("buildAskPrompt missing CodeExplorer URL, target repo URL, or code snippet");
}}

print(JSON.stringify({{ jsFan, jsSub }}));
"""
        res = subprocess.run(
            [jsc, "-m", "-e", harness],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, f"jsc harness failed:\n{res.stdout}\n{res.stderr}")
        out = json.loads(res.stdout.strip().splitlines()[-1])
        self.assertEqual(out["jsFan"], py_fan)
        self.assertEqual(out["jsSub"], py_sub)


if __name__ == "__main__":
    unittest.main()
