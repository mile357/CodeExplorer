# CodeExplorer — Architecture & Schema Contracts

> **Single Source of Truth** for all backend modules, frontend ES modules, graph fixtures, future analyzers, and automated tests.
> Every module communicates strictly across these contracts. Do not invent ad-hoc field names or reach across module internals.

---

## 1. Tech Stack & Runtime Invariants

- **Backend**: Python 3.9+ standard library only (`http.server`, `json`, `pathlib`, `urllib`, `threading`). Default bind: `127.0.0.1:4173` (local-first loopback).
- **Frontend**: Native browser ES modules (`type="module"`), vanilla CSS custom properties, and custom 2D Orthographic Living Atlas Canvas Engine (zero bundler, zero npm dependencies).
- **Security & Caching**:
  - Strict CSP header on every response: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`.
  - Zero inline `<script>` blocks, zero `on*=` attributes, and zero `innerHTML` on untrusted graph/code snippet content.
  - Standard headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - `Cache-Control: no-store` on all `/api/*` responses paired with client `fetch(..., { cache: "no-store" })`.
  - Path containment via `Path.resolve()` + `relative_to` on all static file serving (preventing directory traversal).
  - Static asset version parity: `?v=14` matching across `public/index.html` and `examples/demo-app/index.html`.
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

### Optional Top-Level `files[]` Contract (v0.3.0 — Backward-Compatible)
- Optional array of file descriptors (`path`, `folder`, `role`, optional `boundary`, `lineCount >= 1`, optional `imports[]`):
  - `path`: unique safe relative path (same rules as `node.filePath`).
  - `folder`: `""` for repository root, otherwise a safe relative directory path.
  - `role`: `"ui" | "component" | "style" | "logic" | "api" | "backend" | "other"` (`ALLOWED_FILE_ROLES`).
  - `boundary`: optional `"browser" | "network" | "storage" | "mock"`.
  - `lineCount`: strict integer `>= 1`.
  - `imports`: optional list of safe relative local paths.
- When omitted (legacy v0.1.0/v0.2.0 graphs), `public/js/atlas-tree.js` deterministically synthesizes file entries from `nodes[]` and `edges[]`.

### Visual Grammar & Complexity Metric Contract
- **Wire Strokes (`public/js/wires.js`)**:
  - **Solid**: sync control/data flow (`triggers`, `handles`, `mutates`, `navigates`, `renders`)
  - **Dashed**: async I/O / external boundary (`fetches` or `edge.async === true`)
  - **Dotted**: passive dependencies (`reads`, `styles`)
- **Focus Subgraph (`computeFocusSubgraph(graph, nodeId)`)**:
  - Traverses both **downstream** (`from -> to`) and **upstream** (`to -> from`) using cycle-safe BFS (`visited` set — guaranteed termination on cycles and self-loops).
  - Returns `{ focusId, nodeIds, edgeIds, edgeHops, upstreamIds, downstreamIds, directUpstreamEdges, orderedDownstreamSteps }`.
- **File Focus Subgraph (`computeFileFocusSubgraph(graph, filePath)`)**:
  - Unions `computeFocusSubgraph` across all non-Plane-1 symbols in `filePath` (falling back to all symbols in `filePath` if Plane 1 only).
  - Returns `{ filePath, fileNodeIds, nodeIds, edgeIds, edgeHops, upstreamIds, downstreamIds, upstreamUiIds, touchedFiles, files, isOrphan, severity }` powering reverse file-impact inspection.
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

No module reaches into another module's private DOM or internal state (every module strictly `<= 320` lines):
- `schema.js`: Pure data validation (including optional `files[]`), `PLANE_DEFINITIONS`, `ALLOWED_FILE_ROLES`, `computeFocusSubgraph`, `computeFileFocusSubgraph`, `computeFanOut`. Zero DOM dependency.
- `atlas-tree.js`: Pure hierarchical container model (`buildAtlasModel`, `COLUMN_DEFINITIONS`) grouping symbols by exact `filePath` (zero file shredding) plus all scanned supporting files from `files[]`, assigning architectural depth columns (`01 NEAR UI`, `02 CORE & STATE`, `03 API & SERVER`), optional Shared Foundation rail, and fractal folder auto-collapse (`> 40` files). Zero DOM dependency.
- `layout.js`: Pure 2D orthographic Living Atlas layout engine (`buildAtlasLayout`), mapping the left UI Wireframe Stage, depth columns, `IN-BROWSER ┆ NETWORK / API` meridian, folder frames, compact ghostly/unfolding file cards, rich active symbol rows, and optional in-place `isolateActive` filtering. Zero DOM dependency.
- `camera.js`: Crisp 2D orthographic pan/zoom camera (`worldToScreen`, `screenToWorld`, `fitBoundsToViewport`, `zoomCameraAtScreen`, `stepCamera`) and priority-ordered screen-to-world hit picking (`pickAtScreen` for tabs, UI widgets, expanded symbols, file headers, and folder headers). Zero DOM dependency.
- `motion.js`: Pure frame-rate-independent spring & staggered wire-reveal engine (`createMotionState`, `resetMotionState`, `stepMotion`) driving smooth accordion file unfolding/reflow, ghost opacity cross-fades, hop-staggered De Casteljau wire draw-on, and origin selection ripple rings (honoring `prefers-reduced-motion`). Zero DOM dependency.
- `wireframe.js`: Crisp 2D orthographic Plane 1 UI Wireframe Stage renderer (browser glass shell, corner brackets, clickable view tabs, input+action rows, task cards, chart-cards, status blocks, amber hotspots).
- `renderer.js`: Clean Cyberpunk 2D Living Atlas scene renderer (dot-grid backdrop, column headers, `IN-BROWSER ┆ NETWORK / API` meridian, ghostly wireframe outlines for inactive/supporting folders & files, solid elevated active cards with inline symbol summaries, Shared Foundation rail, and `UNUSED` dashed orphans).
- `wires.js`: 2D cubic Bézier connection ribbon renderer (left-to-right flow + return arcs, `solid`/`dashed`/`dotted` stroke grammar, numbered step pills on direct outgoing edges, concise `dataLabel` payload pills on selected wires, and animated photon pulses).
- `syntax.js`: Pure token scanner + XSS-safe DOM builder (`createHighlightedCodeElement`). Zero `innerHTML`.
- `inspector.js`: Screen-aligned Code Inspector drawer supporting both **Node Execution Trace** (`render`) and **File Reverse Impact** (`renderFile`: upstream UI triggers, symbols in file, supporting-file state, imports, tailored "Ask about this" & "Copy Trace").
- `hud.js`: Top HUD brand/actions, Analyze Repo trigger, theme toggle, JSON file loader, live **Workflow Footprint** coverage pill (with contextual `Isolate` toggle appearing only when `totalFiles > 25`), calm 4-button Atlas Dock (`Expand Files`, `Direct`, `Fit`, `Key`), and clickable hotspot cue.
- `repo-modal.js`: Accessible Clean Cyberpunk "Analyze Repository" modal dialog (`POST /api/analyze`) for public GitHub URLs, `owner/repo` slugs, local folder paths, and quick-try presets. Zero `innerHTML`.
- `controls.js`: 2D canvas drag-to-pan, cursor-anchored wheel zoom, hover/click/double-click picking, and keyboard shortcuts (`X`, `D`, `R`, `Esc`), safely paused while modals or inputs have focus.
- `main.js`: Composition root wiring unified Living Atlas state, debounced UI hover-unfolding (zero hover jitter on file cards), workflow footprint coverage + large-repo isolation, file reverse-impact inspection, double-click zoom framing, and on-demand rendering.

---

## 5. Key Architectural Decisions

- **2026-12-16 — Zero-Bundle Core (Python 3 stdlib + Native ES Modules + Custom Canvas Engine)**: Chosen to eliminate ~300–500 transitive npm packages, avoid WebGL context-loss & build-chain churn, and render razor-sharp DPR vector typography for the Clean Cyberpunk aesthetic. *(Rejected: React + Vite + R3F + Tailwind for the viewer.)*
- **2026-12-16 — Clean Cyberpunk Dark-First Visual System**: Deep obsidian surface (`#060911`), restrained semantic role hues, semantic amber strictly for high coupling (`>= 6` files), WCAG AA `>= 4.5:1` verified programmatically, plus a clean Light mode toggle.
- **2026-12-16 — Panel-Driven Architectural Semantics & Practical Plane 1 Wireframe (v0.2.0)**: Extended schema with optional, AST-extractable metadata (`triggers`/`reads`, `order`, `dataLabel`, `async`, `view`, `uiShell`/`uiMeta`, `boundary`, `persistence`) and data-driven Plane 1 wireframe widgets so beginners recognize the actual app UI, trace shared mutable stores & re-render loops, and see browser-vs-network trust boundaries without UML clutter.
- **2026-12-16 — Pure Python Stdlib Static AST Analyzer & Hardened GitHub Archive Fetcher (Phase 2)**: Built zero-dependency HTML/CSS, JS/TS/JSX/TSX, and Python `ast` + Express backend analyzers under `code_explorer/analyzer/`, paired with a strict `codeload.github.com`-only zip fetcher exposed via CLI, `server.py --project`, and the in-viewer "Analyze Repo" GUI (`POST /api/analyze`).
- **2026-12-17 — Living Atlas + Thread Mode Spatial Architecture (v0.3.0)**: Replaced the 4 stacked 2.5D perspective planes with a crisp 2D orthographic **Living Atlas + Pull-the-Thread** canvas anchored to the interactive UI Wireframe on the left and real Folder Neighborhoods → Proportional Unfolding File Cards on the right (`NEAR UI` → `CORE & STATE` ┆ `BROWSER / NETWORK` ┆ `API & SERVER`), backed by optional `files[]` schema metadata and `computeFileFocusSubgraph`. Eliminates file shredding, 3D text skew/occlusion, and camera excise while scaling fractally from 5–50 file vibe-coded apps to enterprise monorepos via folder auto-collapse and `O(trace)` Thread slices.
