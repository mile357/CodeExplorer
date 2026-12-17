"""Executable Meta-Test: Verify data/demo-graph.json stays locked in parity with examples/demo-app/."""

from __future__ import annotations

import json
import pathlib
import unittest

from code_explorer.schema import compute_fan_out, validate_graph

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


if __name__ == "__main__":
    unittest.main()
