"""Adversarial Acceptance Spec for CodeExplorer canonical graph schema, traversal, and fan-out."""

from __future__ import annotations

import copy
import math
import unittest

from code_explorer.schema import (
    ALLOWED_EDGE_KINDS,
    ALLOWED_FILE_ROLES,
    ALLOWED_PLANES,
    PLANE_DEFINITIONS,
    compute_fan_out,
    compute_file_focus_subgraph,
    compute_focus_subgraph,
    validate_graph,
)


def make_valid_graph() -> dict:
    return {
        "version": "0.1.0",
        "projectName": "sample-app",
        "viewport": {"width": 1200, "height": 720},
        "nodes": [
            {
                "id": "ui:save",
                "plane": 1,
                "kind": "button",
                "label": "Save Task",
                "filePath": "components/task-form.js",
                "lineStart": 10,
                "lineEnd": 18,
                "codeSnippet": "<button>Save Task</button>",
                "summary": "Submits a new task",
                "bounds": {"x": 80, "y": 120, "w": 120, "h": 40},
            },
            {
                "id": "comp:form",
                "plane": 2,
                "kind": "component",
                "label": "TaskForm",
                "filePath": "components/task-form.js",
                "lineStart": 1,
                "lineEnd": 35,
                "codeSnippet": "export function mountTaskForm() {}",
            },
            {
                "id": "logic:add",
                "plane": 3,
                "kind": "handler",
                "label": "addTask",
                "filePath": "state/task-store.js",
                "lineStart": 12,
                "lineEnd": 24,
                "codeSnippet": "export function addTask(title) {}",
            },
            {
                "id": "api:tasks",
                "plane": 4,
                "kind": "endpoint",
                "label": "POST /api/tasks",
                "filePath": "api/client.js",
                "lineStart": 5,
                "lineEnd": 14,
                "codeSnippet": "fetch('/api/tasks', { method: 'POST' })",
            },
        ],
        "edges": [
            {"id": "e1", "from": "ui:save", "to": "comp:form", "kind": "renders"},
            {"id": "e2", "from": "comp:form", "to": "logic:add", "kind": "handles"},
            {"id": "e3", "from": "logic:add", "to": "api:tasks", "kind": "fetches"},
        ],
    }


class TestSchemaAdversarial(unittest.TestCase):
    def test_valid_graph_passes(self) -> None:
        errors = validate_graph(make_valid_graph())
        self.assertEqual(errors, [])

    def test_empty_graph_nodes_and_edges_allowed(self) -> None:
        graph = {"version": "0.1.0", "projectName": "empty", "nodes": [], "edges": []}
        self.assertEqual(validate_graph(graph), [])

    def test_rejects_non_dict_and_empty_payload(self) -> None:
        for bad in (None, [], "graph", 42, {}):
            errors = validate_graph(bad)  # type: ignore[arg-type]
            self.assertTrue(len(errors) > 0, f"Expected errors for {bad!r}")

    def test_rejects_invalid_planes_including_bool_and_str(self) -> None:
        for bad_plane in (0, 5, -1, "1", True, False, 1.5, None):
            g = make_valid_graph()
            g["nodes"][0]["plane"] = bad_plane
            errors = validate_graph(g)
            self.assertTrue(errors, f"Plane {bad_plane!r} must be rejected")

    def test_rejects_invalid_edge_kind(self) -> None:
        g = make_valid_graph()
        g["edges"][0]["kind"] = "calls_magic"
        errors = validate_graph(g)
        self.assertTrue(any("kind" in e for e in errors))

    def test_rejects_duplicate_node_and_edge_ids(self) -> None:
        g = make_valid_graph()
        g["nodes"].append(copy.deepcopy(g["nodes"][0]))
        errors = validate_graph(g)
        self.assertTrue(any("duplicate node id" in e.lower() for e in errors))

        g2 = make_valid_graph()
        g2["edges"].append(copy.deepcopy(g2["edges"][0]))
        errors2 = validate_graph(g2)
        self.assertTrue(any("duplicate edge id" in e.lower() for e in errors2))

    def test_rejects_dangling_edge_endpoints(self) -> None:
        g = make_valid_graph()
        g["edges"][0]["to"] = "node:does-not-exist"
        errors = validate_graph(g)
        self.assertTrue(any("unknown" in e.lower() for e in errors))

    def test_rejects_path_traversal_and_absolute_file_paths(self) -> None:
        for bad_path in ("../secret.js", "/etc/passwd", "src/../../outside.js", "", "   "):
            g = make_valid_graph()
            g["nodes"][0]["filePath"] = bad_path
            errors = validate_graph(g)
            self.assertTrue(errors, f"filePath {bad_path!r} must be rejected")

    def test_rejects_non_finite_and_invalid_bounds(self) -> None:
        bad_bounds_list = [
            {"x": math.nan, "y": 0, "w": 10, "h": 10},
            {"x": 0, "y": math.inf, "w": 10, "h": 10},
            {"x": 0, "y": 0, "w": 0, "h": 10},
            {"x": 0, "y": 0, "w": 10, "h": -5},
            {"x": True, "y": 0, "w": 10, "h": 10},
            {"x": 0, "y": 0, "w": 10},
        ]
        for bad_bounds in bad_bounds_list:
            g = make_valid_graph()
            g["nodes"][0]["bounds"] = bad_bounds
            errors = validate_graph(g)
            self.assertTrue(errors, f"bounds {bad_bounds!r} must be rejected")

    def test_rejects_invalid_line_ranges(self) -> None:
        for start, end in ((0, 5), (10, 5), (True, 5), (1.2, 5)):
            g = make_valid_graph()
            g["nodes"][0]["lineStart"] = start
            g["nodes"][0]["lineEnd"] = end
            errors = validate_graph(g)
            self.assertTrue(errors, f"line range ({start!r}, {end!r}) must be rejected")

    def test_cycle_and_self_loop_traversal_terminates_cleanly(self) -> None:
        g = make_valid_graph()
        g["edges"].append({"id": "e_cycle", "from": "api:tasks", "to": "ui:save", "kind": "navigates"})
        g["edges"].append({"id": "e_self", "from": "logic:add", "to": "logic:add", "kind": "mutates"})
        self.assertEqual(validate_graph(g), [])

        sub = compute_focus_subgraph(g, "ui:save")
        self.assertEqual(sub["nodeIds"], {"ui:save", "comp:form", "logic:add", "api:tasks"})
        self.assertEqual(len(sub["edgeIds"]), 5)

        fan = compute_fan_out(g, "ui:save")
        self.assertEqual(fan["touchedNodes"], 3)
        self.assertEqual(fan["touchedFiles"], 3)
        self.assertEqual(fan["severity"], "low")

    def test_orphan_node_and_unknown_node_traversal(self) -> None:
        g = make_valid_graph()
        g["nodes"].append(
            {
                "id": "comp:orphan",
                "plane": 2,
                "kind": "component",
                "label": "UnusedWidget",
                "filePath": "components/unused.js",
                "lineStart": 1,
                "lineEnd": 5,
                "codeSnippet": "export function unused() {}",
            }
        )
        sub = compute_focus_subgraph(g, "comp:orphan")
        self.assertEqual(sub["nodeIds"], {"comp:orphan"})
        self.assertEqual(sub["edgeIds"], set())
        fan = compute_fan_out(g, "comp:orphan")
        self.assertEqual(fan["touchedNodes"], 0)
        self.assertEqual(fan["touchedFiles"], 1)
        self.assertTrue(fan["isOrphan"])
        self.assertEqual(fan["severity"], "low")

        empty_sub = compute_focus_subgraph(g, "missing:id")
        self.assertEqual(empty_sub["nodeIds"], set())

    def test_rejects_invalid_v02_optional_architectural_fields(self) -> None:
        g = make_valid_graph()
        g["nodes"][0]["boundary"] = "cloud_magic"
        self.assertTrue(validate_graph(g))

        g2 = make_valid_graph()
        g2["nodes"][0]["persistence"] = "quantum_tape"
        self.assertTrue(validate_graph(g2))

        g3 = make_valid_graph()
        g3["edges"][0]["order"] = 0
        self.assertTrue(validate_graph(g3))

        g4 = make_valid_graph()
        g4["uiShell"] = {"views": [{"id": "a", "label": "A"}, {"id": "a", "label": "Dup"}]}
        self.assertTrue(validate_graph(g4))

    def test_ordered_downstream_steps_and_fan_in_fan_out_split(self) -> None:
        g = make_valid_graph()
        g["edges"][0]["kind"] = "triggers"
        g["edges"][0]["order"] = 1
        g["edges"][1]["order"] = 1
        g["edges"][2]["order"] = 2
        g["edges"][2]["dataLabel"] = "task"
        g["edges"][2]["async"] = True
        self.assertEqual(validate_graph(g), [])

        sub = compute_focus_subgraph(g, "ui:save")
        steps = sub["orderedDownstreamSteps"]
        self.assertEqual([s["to"] for s in steps], ["comp:form", "logic:add", "api:tasks"])
        self.assertTrue(steps[2]["async"])
        self.assertEqual(steps[2]["dataLabel"], "task")

        fan_mid = compute_fan_out(g, "logic:add")
        self.assertEqual(fan_mid["upstreamCount"], 2)
        self.assertEqual(fan_mid["downstreamCount"], 1)
        self.assertEqual(fan_mid["ioCount"], 1)
        self.assertFalse(fan_mid["isOrphan"])

    def test_fan_out_severity_thresholds(self) -> None:
        def graph_with_files(count: int) -> dict:
            nodes = [
                {
                    "id": f"n{i}",
                    "plane": ((i % 4) + 1),
                    "kind": "handler",
                    "label": f"Node {i}",
                    "filePath": f"src/file_{i}.js",
                    "lineStart": 1,
                    "lineEnd": 4,
                    "codeSnippet": f"// file {i}",
                }
                for i in range(count)
            ]
            edges = [
                {"id": f"e{i}", "from": "n0", "to": f"n{i}", "kind": "handles"}
                for i in range(1, count)
            ]
            return {"version": "0.1.0", "projectName": "fan", "nodes": nodes, "edges": edges}

        self.assertEqual(compute_fan_out(graph_with_files(3), "n0")["severity"], "low")
        self.assertEqual(compute_fan_out(graph_with_files(4), "n0")["severity"], "moderate")
        self.assertEqual(compute_fan_out(graph_with_files(5), "n0")["severity"], "moderate")
        self.assertEqual(compute_fan_out(graph_with_files(6), "n0")["severity"], "high")

    def test_plane_definitions_and_constants(self) -> None:
        self.assertEqual(ALLOWED_PLANES, (1, 2, 3, 4))
        self.assertEqual([p["id"] for p in PLANE_DEFINITIONS], [1, 2, 3, 4])
        self.assertIn("handles", ALLOWED_EDGE_KINDS)
        self.assertEqual(
            ALLOWED_FILE_ROLES,
            ("ui", "component", "style", "logic", "api", "backend", "other"),
        )

    def test_valid_files_array_and_backward_compat(self) -> None:
        g = make_valid_graph()
        g["files"] = [
            {
                "path": "app.js",
                "folder": "",
                "role": "logic",
                "boundary": "browser",
                "lineCount": 25,
                "imports": ["components/task-form.js"],
            },
            {
                "path": "state/task-store.js",
                "folder": "state",
                "role": "logic",
                "lineCount": 34,
            },
        ]
        self.assertEqual(validate_graph(g), [])

    def test_rejects_invalid_files_entries(self) -> None:
        g = make_valid_graph()
        g["files"] = "not-a-list"
        self.assertTrue(validate_graph(g))

        bad_entries = [
            "not-an-object",
            {"path": "../escape.js", "folder": "", "role": "logic", "lineCount": 1},
            {"path": "/abs.js", "folder": "", "role": "logic", "lineCount": 1},
            {"path": "a.js", "folder": "../bad", "role": "logic", "lineCount": 1},
            {"path": "a.js", "folder": "   ", "role": "logic", "lineCount": 1},
            {"path": "a.js", "folder": "", "role": "database", "lineCount": 1},
            {"path": "a.js", "folder": "", "role": "logic", "boundary": "cloud", "lineCount": 1},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 0},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": True},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 1.5},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 5, "imports": "bad"},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 5, "imports": ["../secret.js"]},
        ]
        for entry in bad_entries:
            bad_g = make_valid_graph()
            bad_g["files"] = [entry]
            self.assertTrue(validate_graph(bad_g), f"Expected files entry {entry!r} to be rejected")

        dup_g = make_valid_graph()
        dup_g["files"] = [
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 1},
            {"path": "a.js", "folder": "", "role": "logic", "lineCount": 2},
        ]
        self.assertTrue(any("duplicate file path" in e.lower() for e in validate_graph(dup_g)))

    def test_compute_file_focus_subgraph_semantics(self) -> None:
        g = make_valid_graph()
        g["nodes"].extend(
            [
                {
                    "id": "store:tasks",
                    "plane": 3,
                    "kind": "store",
                    "label": "tasks[]",
                    "filePath": "state/task-store.js",
                    "lineStart": 1,
                    "lineEnd": 5,
                    "codeSnippet": "const tasks = [];",
                },
                {
                    "id": "ui:other",
                    "plane": 1,
                    "kind": "button",
                    "label": "Only P1",
                    "filePath": "index.html",
                    "lineStart": 1,
                    "lineEnd": 2,
                    "codeSnippet": "<button>Hi</button>",
                },
                {
                    "id": "comp:orphan",
                    "plane": 2,
                    "kind": "component",
                    "label": "Orphan",
                    "filePath": "components/orphan.js",
                    "lineStart": 1,
                    "lineEnd": 2,
                    "codeSnippet": "export function orphan() {}",
                },
            ]
        )
        g["edges"].append({"id": "e4", "from": "logic:add", "to": "store:tasks", "kind": "mutates"})

        # Mixed P1 + P2 file: fileNodeIds picks only non-P1 (comp:form), ui:save becomes upstreamUiId
        comp_sub = compute_file_focus_subgraph(g, "components/task-form.js")
        self.assertEqual(comp_sub["fileNodeIds"], {"comp:form"})
        self.assertEqual(comp_sub["upstreamIds"], {"ui:save"})
        self.assertEqual(comp_sub["upstreamUiIds"], {"ui:save"})
        self.assertEqual(comp_sub["downstreamIds"], {"logic:add", "store:tasks", "api:tasks"})
        self.assertEqual(comp_sub["files"], ["api/client.js", "components/task-form.js", "state/task-store.js"])
        self.assertEqual(comp_sub["touchedFiles"], 3)
        self.assertFalse(comp_sub["isOrphan"])
        self.assertEqual(comp_sub["severity"], "low")

        # Multi-symbol file excludes internal fileNodeIds from upstreamIds/downstreamIds
        store_sub = compute_file_focus_subgraph(g, "state/task-store.js")
        self.assertEqual(store_sub["fileNodeIds"], {"logic:add", "store:tasks"})
        self.assertEqual(store_sub["upstreamIds"], {"ui:save", "comp:form"})
        self.assertEqual(store_sub["upstreamUiIds"], {"ui:save"})
        self.assertEqual(store_sub["downstreamIds"], {"api:tasks"})
        self.assertEqual(store_sub["edgeHops"]["e4"], 1)

        # P1-only file falls back to P1 nodes
        p1_sub = compute_file_focus_subgraph(g, "index.html")
        self.assertEqual(p1_sub["fileNodeIds"], {"ui:other"})
        self.assertTrue(p1_sub["isOrphan"])

        # Orphan file
        orphan_sub = compute_file_focus_subgraph(g, "components/orphan.js")
        self.assertTrue(orphan_sub["isOrphan"])
        self.assertEqual(orphan_sub["touchedFiles"], 1)

        # Missing file
        missing_sub = compute_file_focus_subgraph(g, "missing.js")
        self.assertEqual(missing_sub["fileNodeIds"], set())
        self.assertEqual(missing_sub["touchedFiles"], 0)
        self.assertFalse(missing_sub["isOrphan"])


if __name__ == "__main__":
    unittest.main()
