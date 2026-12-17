"""Automated tests for Phase 2 static analysis on vanilla HTML/CSS/ES-module apps."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

from code_explorer.analyzer import analyze_directory
from code_explorer.schema import compute_fan_out, validate_graph

PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO_APP_DIR = PROJECT_ROOT / "examples" / "demo-app"


class TestVanillaAnalyzer(unittest.TestCase):
    def test_analyze_demo_app_produces_valid_four_plane_graph_with_source_parity(self) -> None:
        graph, stats = analyze_directory(DEMO_APP_DIR, project_name="PulseDeck (Analyzed)")
        self.assertEqual(validate_graph(graph), [])
        self.assertGreaterEqual(stats["filesScanned"], 10)

        planes_present = {n["plane"] for n in graph["nodes"]}
        self.assertEqual(planes_present, {1, 2, 3, 4})

        # Views discovered from HTML nav tabs and split into individual per-tab Plane 1 nodes
        view_ids = [v["id"] for v in graph["uiShell"]["views"]]
        self.assertEqual(view_ids, ["tasks", "notes", "settings"])
        tab_nodes = [
            n for n in graph["nodes"] if n["plane"] == 1 and n.get("uiMeta", {}).get("widget") == "tab"
        ]
        self.assertEqual([n["uiMeta"]["tabId"] for n in tab_nodes], ["tasks", "notes", "settings"])

        # Every node's filePath, lineStart..lineEnd, and codeSnippet match real source files
        for node in graph["nodes"]:
            src_path = (DEMO_APP_DIR / node["filePath"]).resolve()
            self.assertTrue(src_path.is_file(), f"Missing source file: {node['filePath']}")
            lines = src_path.read_text(encoding="utf-8").splitlines()
            ls, le = node["lineStart"], node["lineEnd"]
            self.assertGreaterEqual(ls, 1)
            self.assertLessEqual(le, len(lines))
            expected_first = lines[ls - 1]
            self.assertIn(expected_first, node["codeSnippet"])

        # High fan-out complexity signal detected on Sync & Export All
        sync_node = next(
            (n for n in graph["nodes"] if n["plane"] == 1 and "Sync" in n["label"]),
            None,
        )
        self.assertIsNotNone(sync_node)
        sync_fan = compute_fan_out(graph, sync_node["id"])  # type: ignore[index]
        self.assertEqual(sync_fan["severity"], "high")
        self.assertGreaterEqual(sync_fan["touchedFiles"], 6)

        # Unused component detected as orphan
        legacy = next(
            (n for n in graph["nodes"] if "legacy-banner.js" in n["filePath"]),
            None,
        )
        self.assertIsNotNone(legacy)
        self.assertTrue(compute_fan_out(graph, legacy["id"])["isOrphan"])  # type: ignore[index]

        # Stores on Plane 3 and mock endpoints on Plane 4
        p3_stores = [n for n in graph["nodes"] if n["plane"] == 3 and n["kind"] == "store"]
        p4_endpoints = [n for n in graph["nodes"] if n["plane"] == 4 and n["kind"] == "endpoint"]
        self.assertGreaterEqual(len(p3_stores), 3)
        self.assertGreaterEqual(len(p4_endpoints), 4)

        # Emitted files[] metadata matches real files and resolved imports
        files_by_path = {f["path"]: f for f in graph.get("files", [])}
        self.assertIn("index.html", files_by_path)
        self.assertIn("app.js", files_by_path)
        self.assertIn("state/task-store.js", files_by_path)
        self.assertIn("api/client.js", files_by_path)
        self.assertEqual(files_by_path["app.js"]["folder"], "")
        self.assertEqual(files_by_path["app.js"]["role"], "logic")
        self.assertEqual(files_by_path["api/client.js"]["role"], "api")
        self.assertIn("api/client.js", files_by_path["state/task-store.js"]["imports"])
        self.assertIn("styles.css", files_by_path["index.html"]["imports"])
        self.assertIn("app.js", files_by_path["index.html"]["imports"])
        for fp, entry in files_by_path.items():
            real_lines = (DEMO_APP_DIR / fp).read_text(encoding="utf-8").splitlines()
            self.assertEqual(entry["lineCount"], len(real_lines))

    def test_cli_analyze_stdout_emits_valid_json(self) -> None:
        res = subprocess.run(
            [sys.executable, "-m", "code_explorer", "analyze", str(DEMO_APP_DIR), "--stdout"],
            cwd=str(PROJECT_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(validate_graph(payload), [])
        self.assertGreater(len(payload["nodes"]), 15)

    def test_dynamic_tab_template_peek_and_complete_repo_file_inventory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "index.html").write_text(
                """<!DOCTYPE html><html><head><title>MetricsApp</title></head><body>
                <nav><button data-tab="input">Input</button><button data-tab="metrics">Metrics</button></nav>
                <main id="stage"></main>
                <script type="module" src="app.js"></script>
                </body></html>""",
                encoding="utf-8",
            )
            (root / "app.js").write_text(
                """export function renderMetricsTab(el) {
  el.innerHTML = `<div class="metrics">
    <h2>Mood Trend</h2>
    <canvas id="moodChart"></canvas>
    <select id="range"><option>30d</option></select>
    <button id="exportMetrics">Export CSV</button>
  </div>`;
}
export function renderInputTab(el) {
  el.innerHTML = `<form><textarea placeholder="How was today?"></textarea><button>Save Entry</button></form>`;
}
""",
                encoding="utf-8",
            )
            (root / "utils").mkdir()
            (root / "utils" / "format.js").write_text("export const fmt = (v) => String(v);\n", encoding="utf-8")

            graph, _ = analyze_directory(root, project_name="MetricsApp")
            self.assertEqual(validate_graph(graph), [])

            # Dynamic Metrics tab peeked chart card + button + select filter
            metrics_nodes = [n for n in graph["nodes"] if n["plane"] == 1 and n.get("view") == "metrics"]
            widgets = [n.get("uiMeta", {}).get("widget") for n in metrics_nodes]
            self.assertIn("chart-card", widgets)
            self.assertTrue(any(n["label"] == "Mood Trend" for n in metrics_nodes))
            self.assertTrue(any(n["label"] == "Export CSV" for n in metrics_nodes))

            # Untraced supporting file still included in files[] inventory for ghostly outline
            file_paths = {f["path"] for f in graph.get("files", [])}
            self.assertIn("utils/format.js", file_paths)


if __name__ == "__main__":
    unittest.main()
