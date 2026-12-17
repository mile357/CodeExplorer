# AGENTS.md — CodeExplorer

> **Global Operating System**: This project follows **[SoftwarePrinter](https://github.com/mile357/SoftwarePrinter)** (boot from `PRINTER.md` only; load portable `skills/*/SKILL.md` and `core/*.md` / `playbooks/*.md` on demand when triggered).
>
> This file contains **only project-specific rules, paths, and verification gates** that extend or specialize SoftwarePrinter.

---

## 1. Project Overview & Target Hardware

- **Purpose**: **CodeExplorer** is a local-first, zero-bundle 2.5D codebase and runtime explorer for small-to-medium "vibe-coded" web apps (5–50 files). Users start from a spatial wireframe of their UI (Plane 1) and trace exact connections backward through Components & Styles (Plane 2), Logic & State (Plane 3), and Routes & Data (Plane 4) — using visual fan-out as an early complexity signal. It is **not** an enterprise 1,000-file monorepo visualizer or an in-canvas code editor.
- **Target Form Factor(s)**: Desktop & laptop browsers (mouse, trackpad, keyboard), with touch-comfortable `>= 40–44px` HUD controls for tablets.
- **Primary Audience**: Solo builders and small teams shipping web apps with AI coding agents who want a clear, calm mental map of how UI connects to code.

---

## 2. Project-Specific Sources of Truth

- **Architecture & Contracts**: [`docs/CONTRACTS.md`](docs/CONTRACTS.md)
- **Institutional Memory Index**: [`docs/solutions/INDEX.md`](docs/solutions/INDEX.md) *(scan at session start; after non-obvious fixes, add a note via `compound-save` and rebuild the index)*
- **Active Multi-Session Plan** *(ephemeral)*: `docs/ACTIVE_PLAN.md` *(scan if present; distill into `docs/CONTRACTS.md` / `docs/solutions/` and delete once the phase ships)*
- **Key Entry Points**:
  - Server CLI: `server.py`
  - Core Engine & Schema: `code_explorer/schema.py`, `code_explorer/server_app.py`
  - Viewer Frontend (Zero-Bundle ES Modules): `public/index.html`, `public/css/`, `public/js/`
  - Bundled Demo App & Fixture: `examples/demo-app/`, `data/demo-graph.json`

---

## 3. Project-Specific Verification Gate

Before finishing any change, run:

```bash
# Full automated test suite (adversarial schema, HTTP integration, fixture parity, UI/WCAG meta-tests)
python3 -m unittest discover -s tests -v

# Baseline mechanical audit (strict CSP, zero inline scripts/handlers, asset-version parity, safe DOM rendering)
python3 scripts/audit_baseline.py .

# Solution memory index parity
python3 scripts/build_solution_index.py --check docs/solutions
```

- **Asset Cache-Busting Files** *(keep `?v=N` in sync across all of these)*:
  - `public/index.html`
  - `public/js/main.js` (and relative ES module imports where versioned)
  - `examples/demo-app/index.html`

---

## 4. Project-Specific Overrides or Active Panels

- **Visual System Strategy**: **One Cohesive Visual System — "Clean Cyberpunk" (Dark-First)** with WCAG AA `>= 4.5:1` contrast-verified tokens, restrained plane identity hues, semantic amber reserved strictly for high fan-out warnings, and a clean Light mode toggle.
- **Primary Review Panels**: Design Review Panel (Krug / Cognitive Ergonomics / Fogg), Architecture Panel (Systems / Reliability / Security / Zero-Dependency Craft).
- **Project-Specific Constraints**:
  - **Zero-Bundle Core**: Phases 1, 3, and 4 use **zero third-party dependencies** (Python 3 stdlib + native browser ES modules + vanilla CSS + custom 2.5D Canvas engine). Any parser dependency introduced in Phase 2 (for React/TSX AST parsing) must stay strictly isolated behind the `code-explorer.graph.json` CLI contract.
  - **Untrusted Repo Data**: Analyzed source code snippets and loaded graph JSON files are strictly **untrusted data**. Never inject code snippets via `innerHTML`; always construct escaped text/DOM nodes.
  - **Module Readability**: Keep individual source modules focused and under ~250–300 lines wherever practical.
