# CodeExplorer — Architecture & Schema Contracts

> **Single Source of Truth** for all backend modules, frontend ES modules, graph fixtures, future analyzers, and automated tests.
> Every module communicates strictly across these contracts. Do not invent ad-hoc field names or reach across module internals.

---

## 1. Tech Stack & Runtime Invariants

- **Backend**: Python 3.9+ standard library only (`http.server`, `json`, `pathlib`, `urllib`, `threading`). Default bind: `127.0.0.1:4173` (local-first loopback).
- **Frontend**: Native browser ES modules (`type="module"`), vanilla CSS custom properties, and custom 2.5D Perspective Canvas Engine — zero bundler, zero npm dependencies.
- **Security & Caching**:
  - Strict CSP header on every response: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`.
  - Zero inline `<script>` blocks, zero `on*=` attributes, and zero `innerHTML` on untrusted graph/code snippet content.
  - Standard headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - `Cache-Control: no-store` on all `/api/*` responses paired with client `fetch(..., { cache: "no-store" })`.
  - Path containment via `Path.resolve()` + `relative_to` on all static file serving (preventing directory traversal).
  - Static asset version parity: `?v=9` matching across `public/index.html` and `examples/demo-app/index.html`.
- **Visual System ("Clean Cyberpunk" — Dark-First)**:
  - One cohesive visual system with Dark default (`[data-theme="dark"]`) and clean Light mode (`[data-theme="light"]`).
  - Every foreground text token against every surface token MUST meet WCAG AA `>= 4.5:1` contrast (enforced automatically by `tests/test_ui_contracts.py`).
  - **Semantic Amber** (`#FBBF24` dark / `#9A4D00` light) is reserved strictly for high coupling / high fan-out warnings and never used for decorative UI accents.

---

## 2. Canonical Graph Schema (`code-explorer.graph.json`)

Shared between Python (`code_explorer/schema.py`) and browser JS (`public/js/schema.js`) with identical validation, traversal, and complexity metrics. All architectural metadata fields added beyond the core required fields are **optional and AST-extractable** so v0.1.0 graphs remain 100% backward-compatible.

### Top-Level Structure
```json
{
  "version": "0.2.0",
  "projectName": "PulseDeck (demo-app)",
  "viewport": { "width": 1200, "height": 720 },
  "uiShell": {
    "brand": "PulseDeck",
    "url": "localhost:4173/demo/",
    "defaultView": "tasks",
    "views": [
      { "id": "tasks", "label": "Tasks" },
      { "id": "notes", "label": "Notes" },
      { "id": "settings", "label": "Settings" }
    ]
  },
  "nodes": [ ... ],
  "edges": [ ... ]
}
```

### Plane Registry (`PLANE_DEFINITIONS` — Uniform Contract, No Special Cases)
| Plane ID | Code | Label | Accent Role |
| :--- | :--- | :--- | :--- |
| `1` | `01` | `UI Wireframe` | Electric Cyan (`#22D3EE`) |
| `2` | `02` | `Components & Styles` | Ice Indigo (`#93A3FF`) |
| `3` | `03` | `Logic & State` | Bio Mint (`#34D399`) |
| `4` | `04` | `Routes & Data` | Neon Violet (`#D19BFF`) |

### Node Contract
- **Required**:
  - `id` (`string`, non-empty, unique across `nodes`)
  - `plane` (`1 | 2 | 3 | 4`, strict integer — never string or float)
  - `kind` (`string`, non-empty, e.g., `nav`, `form`, `button`, `status`, `component`, `style`, `handler`, `state`, `store`, `route`, `endpoint`)
  - `label` (`string`, non-empty)
  - `filePath` (`string`, non-empty relative path; must not contain `..` traversal or absolute `/` prefix)
  - `lineStart` (`int >= 1`)
  - `lineEnd` (`int >= lineStart`)
  - `codeSnippet` (`string`)
- **Optional (AST-Extractable Architectural & UI Wireframe Metadata)**:
  - `summary` (`string`, plain-English 1-line description)
  - `bounds` (`{ x, y, w, h }`, all finite numbers, `w > 0`, `h > 0`)
  - `view` (`string`, e.g., `"shared"`, `"tasks"`, `"notes"`, `"settings"` — scopes Plane 1 visibility to active screen view)
  - `async` (`boolean`, marks async/await boundaries)
  - `boundary` (`"browser" | "network" | "storage" | "mock"`, trust/I/O boundary classification)
  - `persistence` (`"memory" | "localStorage" | "remote" | "mock"`, state durability indicator)
  - `uiMeta` (`object`, generic data-driven Plane 1 widget hints: `widget`, `tabs`, `placeholder`, `buttonText`, `heading`, `body`, `variant`, `rows`)

### Edge Contract
- **Required**:
  - `id` (`string`, non-empty, unique across `edges`)
  - `from` (`string`, must match an existing `node.id`)
  - `to` (`string`, must match an existing `node.id`)
  - `kind` (`"renders" | "styles" | "triggers" | "handles" | "reads" | "mutates" | "fetches" | "navigates"`)
- **Optional**:
  - `order` (`int >= 1`, execution step order from the source node)
  - `dataLabel` (`string`, concise data payload crossing this edge, e.g., `"title"`, `"{ tasks, notes }"`)
  - `async` (`boolean`, marks an awaited/async edge)

### Visual Grammar & Complexity Metric Contract
- **Wire Strokes (`public/js/wires.js`)**:
  - **Solid**: sync control/data flow (`triggers`, `handles`, `mutates`, `navigates`, `renders`)
  - **Dashed**: async I/O / external boundary (`fetches` or `edge.async === true`)
  - **Dotted**: passive dependencies (`reads`, `styles`)
- **Focus Subgraph (`computeFocusSubgraph(graph, nodeId)`)**:
  - Traverses both **downstream** (`from -> to`) and **upstream** (`to -> from`) using cycle-safe BFS (`visited` set — guaranteed termination on cycles and self-loops).
  - Returns `{ focusId, nodeIds, edgeIds, upstreamIds, downstreamIds, directUpstreamEdges, orderedDownstreamSteps }`.
- **Coupling & Blast Radius (`computeFanOut(graph, nodeId)`)**:
  - `touchedNodes`: count of connected nodes excluding `nodeId`.
  - `touchedFiles`: count of distinct `filePath` values across the connected subgraph (including `nodeId`).
  - `upstreamCount`: count of upstream dependents (Fan-In / change blast radius).
  - `downstreamCount`: count of downstream targets (Fan-Out).
  - `writeCount`: count of `mutates` edges in the downstream subgraph.
  - `ioCount`: count of `fetches` edges in the downstream subgraph.
  - `isOrphan`: `true` when the node has zero incoming and zero outgoing edges.
  - `severity`: `"low"` (`<= 3` files), `"moderate"` (`4–5` files), `"high"` (`>= 6` files → unified semantic Amber highlight across all planes).

---

## 3. REST API Contract

All `/api/*` endpoints return `application/json; charset=utf-8` with `Cache-Control: no-store`. Errors return `{"error": "<message>"}` with appropriate HTTP status (`400`, `403`, `404`, `405`, `413`, `415`, `500`).

- `GET /api/health` → `200 {"ok": true, "app": "CodeExplorer", "version": "0.2.0"}`
- `GET /api/graph` → `200` validated `CodeExplorerGraph` JSON (defaulting to `data/demo-graph.json`)
- `POST /api/validate` → accepts `Content-Type: application/json` (same-origin / loopback `Origin` check, rejecting `Origin: null`), validates a graph payload against the canonical schema, returns `200 {"ok": true, "summary": {...}}` or `400 {"ok": false, "errors": [...]}`
- `POST /api/analyze` → accepts `Content-Type: application/json` (same-origin / loopback `Origin` check) with `{"source": "https://github.com/<owner>/<repo>" | "<owner>/<repo>" | "<local_dir>" | "demo", "ref": "<optional>"}`. Strictly allowlists `https://github.com/<owner>/<repo>` downloaded via `https://codeload.github.com/...` (25 MiB archive / 45 MiB extracted / 2,500 file caps + zip-slip & symlink defense). Returns `200 {"ok": true, "graph": {...}, "summary": {...}, "meta": {...}}` or `400 {"ok": false, "error": "..."}`
- `GET /` → serves `public/index.html` (CodeExplorer 2.5D Viewer)
- `GET /demo/` → serves `examples/demo-app/index.html` (live runnable Task & Notes Demo App)

---

## 4. Frontend Module Boundaries (`public/js/`)

No module reaches into another module's private DOM or internal state:
- `schema.js`: Pure data validation, `PLANE_DEFINITIONS`, `computeFocusSubgraph`, `computeFanOut`. Zero DOM dependency.
- `layout.js`: Deterministic view-aware Plane 1 placement + file-clustered, trigger-aligned layout for Planes 2–4. Zero DOM dependency.
- `camera.js`: 3D perspective camera math, uniform per-plane `(offsetX, z)` Exposé transform, smooth preset & inspector-offset interpolation, and exact ray-plane hit-testing (including Plane 1 view tabs). Zero DOM dependency.
- `wireframe.js`: Practical, data-driven Plane 1 UI wireframe renderer (browser shell, topbar, clickable view tabs, input+button rows, stacked cards, status blocks).
- `renderer.js`: Clean Cyberpunk 2.5D scene renderer (backdrop, Planes 2–4 with filename plates, `store` markers, dashed `UNUSED` orphans, and Plane 4 trust-boundary divider).
- `wires.js`: Focused & full-subgraph hover 3D cubic Bézier renderer with stroke grammar (`solid` / `dashed` / `dotted`) and photon pulses.
- `syntax.js`: Pure token scanner + XSS-safe DOM builder (`createHighlightedCodeElement`). Zero `innerHTML`.
- `inspector.js`: Screen-aligned Code Inspector drawer with plain-English coupling/blast-radius summary, boundary/persistence line, ordered Execution Trace, "Ask about this" LLM learning prompt copy button, and "Copy Trace" button.
- `hud.js`: Top HUD brand/actions, Analyze Repo trigger, theme toggle, JSON file loader, bottom Plane Dock (`3D`/`2D` Exposé toggle, plane toggles, spread slider, `Direct` trace toggle, Legend popover), and clickable hotspot cue.
- `repo-modal.js`: Accessible Clean Cyberpunk "Analyze Repository" modal dialog (`POST /api/analyze`) for public GitHub URLs, `owner/repo` slugs, local folder paths, and quick-try presets. Zero `innerHTML`.
- `controls.js`: Canvas pointer orbit/pan/click/hover, wheel zoom, and keyboard shortcuts (`1–4`, `R`, `E`, `Esc`), safely paused while modals or text inputs have focus.
- `main.js`: Composition root wiring state, active Plane 1 view, server fetch, controls, and on-demand render scheduling.

---

## 5. Key Architectural Decisions

- **2026-12-16 — Zero-Bundle Core (Python 3 stdlib + Native ES Modules + Custom 2.5D Canvas Engine)**: Chosen for Phases 1, 3, and 4 to eliminate ~300–500 transitive npm packages, avoid WebGL context-loss & build-chain churn, and render razor-sharp DPR vector typography for the Clean Cyberpunk aesthetic. *(Rejected: React + Vite + R3F + Tailwind for the viewer; Phase 2 React/TSX AST parsing remains cleanly decoupled behind `code-explorer.graph.json`.)*
- **2026-12-16 — Clean Cyberpunk Dark-First Visual System**: Deep obsidian surface (`#060911`), restrained plane identity hues, semantic amber strictly for high coupling (`>= 6` files), WCAG AA `>= 4.5:1` verified programmatically, plus a clean Light mode toggle.
- **2026-12-16 — Panel-Driven Architectural Semantics & Practical Plane 1 Wireframe (v0.2.0)**: Extended schema with optional, AST-extractable metadata (`triggers`/`reads`, `order`, `dataLabel`, `async`, `view`, `uiShell`/`uiMeta`, `boundary`, `persistence`) and data-driven Plane 1 wireframe widgets so beginners recognize the actual app UI, trace shared mutable stores & re-render loops, and see browser-vs-network trust boundaries without UML clutter.
- **2026-12-16 — Pure Python Stdlib Static AST Analyzer & Hardened GitHub Archive Fetcher (Phase 2)**: Built zero-dependency HTML/CSS, JS/TS/JSX/TSX (recursive template-literal & regex-safe tokenizer), and Python `ast` + Express backend analyzers under `code_explorer/analyzer/`, paired with a strict `codeload.github.com`-only zip fetcher (SSRF/zip-slip/symlink/size defenses) exposed via CLI (`python3 -m code_explorer analyze`), `server.py --project`, and the in-viewer "Analyze Repo" GUI (`POST /api/analyze`).
