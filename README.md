# CodeExplorer

**Local-first, zero-bundle 2.5D codebase & runtime explorer for vibe-coded web apps (5–50 files).**

Start from the UI you can see (**Plane 01 // UI Wireframe**), click any button or form, and trace exact glowing fiber-optic connections backward through **Components & Styles (Plane 02)**, **Logic & State (Plane 03)**, and **Routes & Data (Plane 04)** — with semantic amber highlighting high fan-out flows as an early complexity signal.

---

## Quick Start (Zero Dependencies)

Requires **Python 3.9+** and any modern browser. Zero `npm install`, zero bundler, zero third-party packages.

```bash
python3 server.py
```

- **CodeExplorer Viewer**: `http://127.0.0.1:4173/`
- **Live Bundled Demo App (PulseDeck)**: `http://127.0.0.1:4173/demo/`
- **Analyze a GitHub repo or local folder in the GUI**:
  Click **Analyze Repo** in the top HUD and paste any public GitHub URL (e.g. `https://github.com/mile357/heyJournal`), `owner/repo` shorthand, or local project directory path.
- **Analyze from the CLI**:
  ```bash
  # Emit code-explorer.graph.json for a GitHub repo or local folder
  python3 -m code_explorer analyze https://github.com/mile357/heyJournal -o heyjournal.graph.json
  python3 -m code_explorer analyze ./examples/demo-app -o demo.graph.json

  # Or analyze and open directly in the 2.5D viewer
  python3 server.py --project https://github.com/mile357/heyJournal
  python3 server.py --graph path/to/code-explorer.graph.json --port 4173
  ```
  You can also click **Load JSON** directly in the top HUD.

---

## Controls & Shortcuts

- **Click any node** — Focus its upstream/downstream path across all 4 planes and open the crisp screen-aligned Code Inspector.
- **Drag** — Orbit 2.5D camera · **Shift + Drag / Right-Drag** — Pan · **Scroll** — Zoom.
- **`3D` / `2D`** — Toggle between 2.5D stacked layers (`R`) and adaptive 2D Exposé grid (`E`).
- **`1` `2` `3` `4`** — Toggle Planes 01–04 visibility · **Spread slider** — Adjust Z-axis plane spacing · **`Direct`** — Filter dense hubs to 1–2 hop connections.
- **`Esc`** — Clear focus & close inspector · **`◐`** — Toggle Dark (Clean Cyberpunk) / Light mode.

---

## Architecture

- [`docs/CONTRACTS.md`](docs/CONTRACTS.md) — Single source of truth for `code-explorer.graph.json`, REST APIs, security invariants, and module boundaries.
- `code_explorer/schema.py` & `public/js/schema.js` — Canonical graph validator, cycle-safe traversal, and fan-out engine.
- `code_explorer/analyzer/` — Zero-dependency Python static AST analyzer for vanilla HTML/CSS/ES modules, React/Vite/TSX, Python `ast` + Express backend routes, and hardened `codeload.github.com` archive fetching.
- `code_explorer/server_app.py` & `server.py` — Zero-dependency Python stdlib HTTP server (`127.0.0.1` loopback, strict CSP, `no-store` APIs, `POST /api/analyze`, path containment).
- `public/` — Zero-bundle native ES modules + Clean Cyberpunk CSS tokens + custom 2.5D Perspective Canvas engine.
- `examples/demo-app/` & `data/demo-graph.json` — Real runnable 3-view Task & Notes app paired with a 100% source-verified graph fixture.

---

## Verification Suite

```bash
# Full automated suite (adversarial schema, HTTP integration, fixture parity, WCAG/UI meta-tests)
python3 -m unittest discover -s tests -v

# Baseline mechanical audit (strict CSP, zero inline scripts/handlers, zero innerHTML, asset parity)
python3 scripts/audit_baseline.py .

# Institutional memory index parity
python3 scripts/build_solution_index.py --check docs/solutions
```
