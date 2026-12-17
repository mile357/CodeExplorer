"""Automated tests for Phase 2 static analysis on React + Vite / TSX + Express repos."""

from __future__ import annotations

import pathlib
import tempfile
import unittest

from code_explorer.analyzer import analyze_directory
from code_explorer.schema import validate_graph


def _write_react_fixture(root: pathlib.Path) -> None:
    (root / "package.json").write_text('{"name": "pulse-react-vite"}\n', encoding="utf-8")
    (root / "index.html").write_text(
        '<!DOCTYPE html><html><head><title>PulseReact</title></head>'
        '<body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n',
        encoding="utf-8",
    )
    src = root / "src"
    comps = src / "components"
    server = root / "server"
    comps.mkdir(parents=True, exist_ok=True)
    server.mkdir(parents=True, exist_ok=True)

    (src / "styles.css").write_text(
        ".app-shell { display: grid; }\n.task-btn { color: #22d3ee; }\n",
        encoding="utf-8",
    )
    (src / "App.tsx").write_text(
        """import React, { useState } from "react";
import "./styles.css";
import { NavBar } from "./components/NavBar";
import { TaskForm } from "./components/TaskForm";

export function App() {
  const [tasks, setTasks] = useState<string[]>([]);

  async function handleAddTask(title: string) {
    const res = await fetch("/api/tasks", { method: "POST" });
    if (res.ok) {
      setTasks([...tasks, title]);
    }
  }

  return (
    <div className="app-shell">
      <NavBar />
      <TaskForm onAdd={handleAddTask} />
    </div>
  );
}
""",
        encoding="utf-8",
    )
    (comps / "NavBar.tsx").write_text(
        """import React from "react";

export function NavBar() {
  return (
    <nav>
      <a href="#tasks" data-route="tasks">Tasks</a>
      <a href="#settings" data-route="settings">Settings</a>
    </nav>
  );
}
""",
        encoding="utf-8",
    )
    (comps / "TaskForm.tsx").write_text(
        """import React from "react";

export function TaskForm({ onAdd }: { onAdd: (t: string) => void }) {
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onAdd("New item");
  }

  return (
    <form onSubmit={handleSubmit}>
      <input placeholder="Add React task..." />
      <button type="submit" onClick={handleSubmit}>Add Task</button>
    </form>
  );
}
""",
        encoding="utf-8",
    )
    (server / "api.js").write_text(
        """export function registerRoutes(app) {
  app.get("/api/tasks", (req, res) => {
    res.json({ tasks: [] });
  });

  app.post("/api/tasks", (req, res) => {
    res.status(201).json({ ok: true });
  });
}
""",
        encoding="utf-8",
    )


class TestReactTsxAnalyzer(unittest.TestCase):
    def test_analyze_react_vite_tsx_with_express_backend(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_react_fixture(root)

            graph, stats = analyze_directory(root)
            self.assertEqual(validate_graph(graph), [])
            self.assertEqual(graph["projectName"], "pulse-react-vite")
            self.assertGreaterEqual(stats["jsFiles"], 4)

            planes = {n["plane"] for n in graph["nodes"]}
            self.assertEqual(planes, {1, 2, 3, 4})

            # Plane 1: JSX nav, form, button
            p1_kinds = {n["kind"] for n in graph["nodes"] if n["plane"] == 1}
            self.assertIn("form", p1_kinds)
            self.assertIn("button", p1_kinds)

            # Plane 2: React components + stylesheet
            p2_labels = {n["label"] for n in graph["nodes"] if n["plane"] == 2}
            self.assertIn("App", p2_labels)
            self.assertIn("TaskForm", p2_labels)
            self.assertIn("NavBar", p2_labels)
            self.assertIn("styles.css", p2_labels)

            # Plane 3: useState store detected
            p3_stores = [n for n in graph["nodes"] if n["plane"] == 3 and n["kind"] == "store"]
            self.assertTrue(any("tasks" in n["label"] for n in p3_stores))

            # Plane 4: Express POST /api/tasks matched to server/api.js
            p4_endpoints = [n for n in graph["nodes"] if n["plane"] == 4 and n["kind"] == "endpoint"]
            self.assertTrue(
                any(n["filePath"] == "server/api.js" and "/api/tasks" in n["label"] for n in p4_endpoints),
                f"Expected server/api.js endpoint in {p4_endpoints}",
            )

            # Emitted files[] metadata for React + CSS + Express backend
            files_by_path = {f["path"]: f for f in graph.get("files", [])}
            self.assertEqual(files_by_path["src/App.tsx"]["role"], "component")
            self.assertEqual(files_by_path["src/App.tsx"]["folder"], "src")
            self.assertEqual(files_by_path["src/styles.css"]["role"], "style")
            self.assertEqual(files_by_path["server/api.js"]["role"], "backend")
            self.assertEqual(files_by_path["server/api.js"]["boundary"], "network")
            self.assertEqual(
                sorted(files_by_path["src/App.tsx"]["imports"]),
                ["src/components/NavBar.tsx", "src/components/TaskForm.tsx", "src/styles.css"],
            )


if __name__ == "__main__":
    unittest.main()
