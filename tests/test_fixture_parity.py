"""Executable Meta-Test: Verify data/demo-graph.json stays locked in parity with examples/demo-app/."""

from __future__ import annotations

import json
import pathlib
import unittest

from code_explorer.schema import compute_fan_out, compute_file_focus_subgraph, validate_graph

PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent
GRAPH_PATH = PROJECT_ROOT / "data" / "demo-graph.json"
DEMO_ROOT = PROJECT_ROOT / "examples" / "demo-app"


class TestFixtureParity(unittest.TestCase):
    def setUp(self) -> None:
        self.graph = json.loads(GRAPH_PATH.read_text(encoding="utf-8"))

    def test_demo_graph_passes_canonical_schema(self) -> None:
        self.assertEqual(validate_graph(self.graph), [])

    def test_every_node_matches_exact_real_source_lines(self) -> None:
        for node in self.graph["nodes"]:
            src_path = (DEMO_ROOT / node["filePath"]).resolve()
            self.assertTrue(
                src_path.is_file(),
                f"Node {node['id']} references missing file: {node['filePath']}",
            )
            lines = src_path.read_text(encoding="utf-8").splitlines()
            start = node["lineStart"]
            end = node["lineEnd"]
            self.assertLessEqual(
                end,
                len(lines),
                f"Node {node['id']} lineEnd {end} exceeds {node['filePath']} ({len(lines)} lines)",
            )
            expected_snippet = "\n".join(lines[start - 1 : end])
            self.assertEqual(
                node["codeSnippet"],
                expected_snippet,
                f"Snippet drift on {node['id']} ({node['filePath']}:{start}-{end})",
            )

    def test_demo_graph_demonstrates_all_complexity_tiers_and_orphan(self) -> None:
        severities = {
            n["id"]: compute_fan_out(self.graph, n["id"])["severity"]
            for n in self.graph["nodes"]
            if n["plane"] == 1
        }
        self.assertEqual(severities.get("ui:sync-export"), "high")
        self.assertIn("low", severities.values())
        self.assertIn("moderate", severities.values())

        # Verify at least one orphan node exists for Phase 1 & Phase 4 verification
        referenced = set()
        for edge in self.graph["edges"]:
            referenced.add(edge["from"])
            referenced.add(edge["to"])
        orphans = [n["id"] for n in self.graph["nodes"] if n["id"] not in referenced]
        self.assertIn("comp:legacy-banner", orphans)

    def test_demo_graph_files_match_real_sources_and_file_focus(self) -> None:
        files = self.graph.get("files")
        self.assertIsInstance(files, list)
        files_by_path = {f["path"]: f for f in files}  # type: ignore[union-attr]
        node_files = {n["filePath"] for n in self.graph["nodes"]}
        self.assertTrue(node_files.issubset(files_by_path.keys()))

        for fp, entry in files_by_path.items():
            src_path = (DEMO_ROOT / fp).resolve()
            self.assertTrue(src_path.is_file(), f"Missing file in demo-app: {fp}")
            lines = src_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(entry["lineCount"], len(lines), f"lineCount drift on {fp}")
            expected_folder = "" if "/" not in fp else fp.rsplit("/", 1)[0]
            self.assertEqual(entry["folder"], expected_folder)
            for imp in entry.get("imports", []):
                self.assertIn(imp, files_by_path)

        store_focus = compute_file_focus_subgraph(self.graph, "state/task-store.js")
        self.assertEqual(len(store_focus["fileNodeIds"]), 5)
        self.assertEqual(
            store_focus["upstreamUiIds"],
            {"ui:task-form", "ui:task-toggle", "ui:task-delete", "ui:sync-export"},
        )

        sync_focus = compute_file_focus_subgraph(self.graph, "components/sync-toolbar.js")
        self.assertEqual(sync_focus["severity"], "high")
        self.assertGreaterEqual(sync_focus["touchedFiles"], 6)

        legacy_focus = compute_file_focus_subgraph(self.graph, "components/legacy-banner.js")
        self.assertTrue(legacy_focus["isOrphan"])


if __name__ == "__main__":
    unittest.main()
