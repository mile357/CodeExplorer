# Project Brief: CodeExplorer — 2.5D Codebase & Runtime Explorer for Vibe-Coded Apps

> **Project Name:** CodeExplorer  
> **Primary Goal:** Help builders who "vibe code" web apps visually understand how their UI connects to their code—and keep their apps simple enough to stay understandable.

---

## 1. Problem & Core Philosophy

When you build a web app with AI coding agents, you can ship working features in minutes without writing code line-by-line. The trade-off is that you don't build a natural mental map of the codebase. Traditional IDEs assume you already know where to look; traditional 3D code visualizers fail because they try to render massive enterprise monorepos all at once and turn into unreadable hairballs.

**CodeExplorer flips both assumptions:**
1. **Start from the UI you can see:** Let the user click a button, form, or card in a spatial wireframe of their app and trace the exact wires backward into components, functions, state, and API routes.
2. **Design for simplicity, not enterprise scale:** CodeExplorer is intentionally scoped to small-to-medium web apps (5–50 source files). When a single button fans out into a tangled web of files and side effects, the visual clutter itself acts as a **complexity signal**—nudging the builder to refactor and keep the app understandable.

---

## 2. The 2.5D Layered Planes Concept

CodeExplorer organizes a web app into **four parallel, semi-transparent planes** stacked along the Z-axis in an interactive 2.5D viewport (orbit, tilt, pan, zoom, plus 1-click camera presets):

| Plane | Layer | What Appears Here |
| :--- | :--- | :--- |
| **Plane 1 (Front)** | **UI Wireframe** | Spatial bounding boxes of the rendered page (containers, buttons, inputs, links) arranged in their actual screen layout. |
| **Plane 2** | **Components & Styles** | The components or HTML/CSS modules that render each UI block. |
| **Plane 3** | **Logic & State** | Event handlers (`onClick`, `onSubmit`), hooks, client state stores, and helper functions. |
| **Plane 4 (Back)** | **Routes & Data** | Page navigation targets, `fetch`/API endpoints, and backend route handlers (when present in the repo). |

### Key UX Rules (Anti-Hairball Design)
- **Focus-on-Click (Progressive Disclosure):** By default, planes show clean node outlines with **no global spaghetti lines**. Selecting a UI element on Plane 1 illuminates *only* its connected path across Planes 1 → 4 with smooth curved connectors, dimming unrelated nodes.
- **Flip / Inspect Without 3D Eye Strain:** Clicking any node opens a **crisp, screen-aligned side drawer** displaying the exact HTML/JSX, CSS, or JS/TS snippet with syntax highlighting and line numbers. Never force the user to read tilted 3D text to understand code.
- **Live Trace Mode (Phase 3):** Clicking a button in the running app sends a live event to CodeExplorer, animating a pulse along the real execution path.
- **Simplicity Indicator:** Each interactive UI element displays a **fan-out score** (how many files/nodes it touches). High fan-out nodes highlight in semantic amber so the user can spot accidental complexity early.

---

## 3. Phased Roadmap

1. **Phase 1: Interactive 2.5D Viewer + Bundled Demo Graph** *(Complete)* — Zero-bundle Python 3 stdlib server + native ES modules + Clean Cyberpunk 2.5D Canvas engine + runnable Task & Notes demo app + verified `code-explorer.graph.json`.
2. **Phase 2: Static AST Repo Analyzer + GitHub Repo GUI** *(Complete)* — Pure Python stdlib static AST analyzer for vanilla HTML/CSS/JS, full-stack Python/Express, and React + Vite/TSX repos; CLI (`python3 -m code_explorer analyze`), `server.py --project`, hardened `codeload.github.com` fetcher, and in-viewer **Analyze Repo** GUI (`POST /api/analyze`).
3. **Phase 3: Live Runtime Bridge** — Lightweight drop-in `bridge.js` + loopback HTTP/SSE streaming real `getBoundingClientRect()` layout and live click/route/`fetch()` pulses.
4. **Phase 4: Simplicity Guardrails & Vibe-Coding Workflow** — Simplicity Report panel (high fan-out, orphan handlers/components) + **"Copy Simplification Prompt"** button generating concise refactor prompts for AI coding agents.
