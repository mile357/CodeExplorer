"""Automated tests for Phase 2 static analysis on vanilla HTML/CSS/ES-module apps."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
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


if __name__ == "__main__":
    unittest.main()
