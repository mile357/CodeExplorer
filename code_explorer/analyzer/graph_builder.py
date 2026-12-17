"""Synthesize parsed HTML, CSS, JS/TS/JSX, and Backend ASTs into a v0.2.0 CodeExplorerGraph.

Zero third-party dependencies. Produces calm, anti-hairball 4-plane graphs that
strictly validate against `code_explorer.schema.validate_graph`.
"""

from __future__ import annotations

import pathlib
import re
from typing import Any

from code_explorer import __version__
from code_explorer.analyzer.backend_parser import BackendEndpoint, parse_python_backend
from code_explorer.analyzer.html_css_parser import HtmlElement, ParsedCss, ParsedHtml, parse_css, parse_html
from code_explorer.analyzer.js_parser import ApiCallInfo, FunctionInfo, ParsedJsModule, parse_js_module
from code_explorer.analyzer.plane1_layout import VIEWPORT_H, VIEWPORT_W, assign_plane1_bounds
from code_explorer.analyzer.scanner import ScannedProject, resolve_web_asset, scan_project
from code_explorer.analyzer.symbol_linker import (
    ResolvedProjectLinks,
    build_symbol_links,
    collapse_api_group,
    match_backend_endpoint,
)
from code_explorer.schema import validate_graph

MAX_P1_NODES = 14
MAX_P2_NODES = 14
MAX_P3_NODES = 14
MAX_P4_NODES = 10


def _slug(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9_-]+", "-", text.strip().lower()).strip("-")
    return s[:48] or "node"


def _humanize_ident(name: str) -> str:
    cleaned = re.sub(
        r"^(?:btn|nav|view|tab|mount|render|handle|on|ui)(?:(?=[A-Z])|[-_])",
        "",
        name,
    )
    cleaned = cleaned or name
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", cleaned).replace("-", " ").replace("_", " ")
    return " ".join(w.capitalize() for w in spaced.split())[:36] or name


def _elem_text(elem: HtmlElement) -> str:
    parts = [elem.text] if elem.text else []
    for ch in elem.children:
        ct = _elem_text(ch)
        if ct:
            parts.append(ct)
    return " ".join(parts).strip()


def _elem_label(elem: HtmlElement) -> str:
    txt = _elem_text(elem)
    if txt:
        return txt[:36]
    for key in ("title", "aria-label", "placeholder"):
        if elem.attrs.get(key):
            return elem.attrs[key].strip()[:36]
    if elem.elem_id:
        return _humanize_ident(elem.elem_id)
    return elem.tag.capitalize()


def _find_child(elem: HtmlElement, tag: str) -> HtmlElement | None:
    for ch in elem.children:
        if ch.tag == tag:
            return ch
        found = _find_child(ch, tag)
        if found:
            return found
    return None


class _GraphBuilder:
    def __init__(
        self,
        project: ScannedProject,
        html: ParsedHtml | None,
        css_map: dict[str, ParsedCss],
        js_modules: dict[str, ParsedJsModule],
        backend_endpoints: list[BackendEndpoint],
        links: ResolvedProjectLinks,
        url_hint: str | None = None,
    ) -> None:
        self.project = project
        self.html = html
        self.css_map = css_map
        self.js_modules = js_modules
        self.backend_endpoints = backend_endpoints
        self.links = links
        self.url_hint = url_hint

        self.nodes: dict[str, dict[str, Any]] = {}
        self.edges: list[dict[str, Any]] = []
        self._edge_keys: set[tuple[str, str, str]] = set()
        self._edge_order: dict[str, int] = {}

        # Tracking maps for cross-plane wiring
        self.dom_id_to_p1: dict[str, str] = {}
        self.view_to_p1: dict[str, list[str]] = {}
        self.tab_node_by_view: dict[str, str] = {}
        self.fn_to_node_id: dict[tuple[str, str], str] = {}
        self.file_to_store_id: dict[str, str] = {}
        self.file_to_module_node: dict[str, str] = {}
        self.endpoint_key_to_p4: dict[str, str] = {}
        self.route_node_id: str | None = None
        self.views: list[dict[str, str]] = []
        self.dynamic_view_nodes: dict[tuple[str, str], list[str]] = {}

    def add_node(self, node: dict[str, Any]) -> str:
        nid = node["id"]
        if nid not in self.nodes:
            self.nodes[nid] = node
        return nid

    def add_edge(
        self,
        src: str,
        dst: str,
        kind: str,
        *,
        data_label: str | None = None,
        is_async: bool = False,
    ) -> None:
        if src == dst or src not in self.nodes or dst not in self.nodes:
            return
        key = (src, dst, kind)
        if key in self._edge_keys:
            return
        self._edge_keys.add(key)
        order = self._edge_order.get(src, 0) + 1
        self._edge_order[src] = order
        edge: dict[str, Any] = {
            "id": f"e:{len(self.edges) + 1}",
            "from": src,
            "to": dst,
            "kind": kind,
            "order": order,
        }
        if data_label:
            edge["dataLabel"] = data_label[:36]
        if is_async or kind == "fetches":
            edge["async"] = True
        self.edges.append(edge)

    def _is_react_project(self) -> bool:
        return any(
            fp.endswith((".jsx", ".tsx"))
            or any(fn.is_react_component for fn in mod.functions)
            or any(imp.specifier.startswith("react") for imp in mod.imports)
            for fp, mod in self.js_modules.items()
        )

    def _discover_views(self) -> list[dict[str, str]]:
        if self.html and self.html.views:
            return list(self.html.views)

        # React Router <Route path="/..."> or <Link to="/...">
        seen: set[str] = set()
        views: list[dict[str, str]] = []
        for mod in self.js_modules.values():
            for fn in mod.functions:
                for jsx in fn.jsx_elements:
                    raw = jsx.attrs.get("path") or jsx.attrs.get("to") or ""
                    if raw.startswith("/") and len(raw) > 1 and not raw.startswith("/api"):
                        vid = _slug(raw.strip("/").split("/")[0])
                        if vid and vid not in seen:
                            seen.add(vid)
                            views.append({"id": vid, "label": jsx.label or _humanize_ident(vid)})
                    elif jsx.attrs.get("data-tab") or jsx.attrs.get("data-route"):
                        vid = _slug(jsx.attrs.get("data-tab") or jsx.attrs.get("data-route") or "")
                        if vid and vid not in seen:
                            seen.add(vid)
                            views.append({"id": vid, "label": jsx.label or _humanize_ident(vid)})
        if not views:
            views = [{"id": "main", "label": "Main"}]
        return views[:6]

    def build(self) -> dict[str, Any]:
        self.views = self._discover_views()
        default_view = self.views[0]["id"]
        is_react = self._is_react_project()

        # Build planes in semantic order
        if is_react:
            self._build_react_planes()
        else:
            self._build_vanilla_planes()

        self._build_css_nodes()
        self._build_plane4_routes_and_endpoints()
        self._wire_cross_plane_edges()

        # Guarantee at least 1 Plane 1 node if repo had unusual HTML/JS
        p1_nodes = [n for n in self.nodes.values() if n["plane"] == 1]
        if not p1_nodes and self.project.file_texts:
            first_file = (
                self.project.html_files[0]
                if self.project.html_files
                else next(iter(self.project.file_texts))
            )
            self.add_node(
                {
                    "id": "ui:app-root",
                    "plane": 1,
                    "kind": "status",
                    "label": self.project.project_name,
                    "view": default_view,
                    "boundary": "browser",
                    "filePath": first_file,
                    "lineStart": 1,
                    "lineEnd": min(12, max(1, len(self.project.read_text(first_file).splitlines()))),
                    "codeSnippet": self.project.snippet(first_file, 1, 12),
                    "summary": f"Entry UI shell for {self.project.project_name}.",
                    "uiMeta": {
                        "widget": "status-card",
                        "heading": self.project.project_name,
                        "body": "Static entry surface discovered by CodeExplorer analyzer.",
                    },
                }
            )
            p1_nodes = [n for n in self.nodes.values() if n["plane"] == 1]

        assign_plane1_bounds(p1_nodes, self.views)

        brand = (self.html.brand if self.html and self.html.brand else "") or self.project.project_name
        url_display = self.url_hint or f"local://{self.project.project_name}"

        graph: dict[str, Any] = {
            "version": __version__,
            "projectName": self.project.project_name,
            "viewport": {"width": VIEWPORT_W, "height": VIEWPORT_H},
            "uiShell": {
                "brand": brand[:32],
                "url": url_display[:64],
                "defaultView": default_view,
                "views": self.views,
            },
            "nodes": list(self.nodes.values()),
            "edges": self.edges,
            "files": self._build_files(),
        }

        errors = validate_graph(graph)
        if errors:
            raise ValueError(f"Analyzer produced invalid graph: {'; '.join(errors[:5])}")
        return graph

    # ------------------------------------------------------------------
    # Vanilla HTML/CSS/ES-Module Graph Extraction
    # ------------------------------------------------------------------
    def _build_vanilla_planes(self) -> None:
        default_view = self.views[0]["id"]
        p1_count = 0

        # 1. Plane 1 from HTML
        if self.html:
            hfile = self.html.file_path
            if self.html.nav_element and len(self.views) >= 2:
                nav = self.html.nav_element
                # Emit one Plane 1 node per pivot/nav tab so each tab traces only its own slice
                tab_children = {
                    (
                        ch.attrs.get("data-route")
                        or ch.attrs.get("data-tab")
                        or ch.attrs.get("data-view")
                        or ch.attrs.get("href", "").lstrip("#/")
                    ).strip(): ch
                    for ch in nav.children
                    if ch.tag in ("button", "a")
                }
                for view in self.views:
                    vid = view["id"]
                    vlabel = view["label"]
                    ch = tab_children.get(vid, nav)
                    nid = f"ui:tab-{_slug(vid)}"
                    self.add_node(
                        {
                            "id": nid,
                            "plane": 1,
                            "kind": "nav",
                            "label": f"{vlabel} Tab",
                            "view": "shared",
                            "boundary": "browser",
                            "filePath": hfile,
                            "lineStart": ch.line_start,
                            "lineEnd": ch.line_end,
                            "codeSnippet": self.project.snippet(hfile, ch.line_start, ch.line_end),
                            "summary": f"Switches workspace to the {vlabel} view and renders its controls.",
                            "uiMeta": {
                                "widget": "tab",
                                "tabId": vid,
                                "buttonText": vlabel,
                            },
                        }
                    )
                    self.tab_node_by_view[vid] = nid
                    p1_count += 1

            consumed: set[int] = set()
            if self.html.nav_element:
                consumed.add(id(self.html.nav_element))
                for ch in self.html.nav_element.children:
                    consumed.add(id(ch))

            for elem in self.html.elements:
                if p1_count >= MAX_P1_NODES - 3:
                    break
                if id(elem) in consumed:
                    continue

                # Forms -> input-action widget
                if elem.tag == "form":
                    inp = _find_child(elem, "input") or _find_child(elem, "textarea")
                    btn = _find_child(elem, "button")
                    placeholder = inp.attrs.get("placeholder", "Enter value...") if inp else "Type here..."
                    btn_text = _elem_label(btn) if btn else "Submit"
                    label = _humanize_ident(elem.elem_id) if elem.elem_id else f"{btn_text} Form"
                    view = elem.parent_view or default_view
                    nid = f"ui:{_slug(elem.elem_id or label)}"
                    self.add_node(
                        {
                            "id": nid,
                            "plane": 1,
                            "kind": "form",
                            "label": label,
                            "view": view,
                            "boundary": "browser",
                            "filePath": hfile,
                            "lineStart": elem.line_start,
                            "lineEnd": elem.line_end,
                            "codeSnippet": self.project.snippet(hfile, elem.line_start, elem.line_end),
                            "summary": f"Form submitting input via '{btn_text}'.",
                            "uiMeta": {
                                "widget": "input-action",
                                "placeholder": placeholder[:48],
                                "buttonText": btn_text[:28],
                            },
                        }
                    )
                    if elem.elem_id:
                        self.dom_id_to_p1[elem.elem_id] = nid
                    if inp and inp.elem_id:
                        self.dom_id_to_p1[inp.elem_id] = nid
                    if btn and btn.elem_id:
                        self.dom_id_to_p1[btn.elem_id] = nid
                    self.view_to_p1.setdefault(view, []).append(nid)
                    for ch in elem.children:
                        consumed.add(id(ch))
                    p1_count += 1
                    continue

                # Cards containing heading + paragraph + optional button
                if elem.tag == "div" and any("card" in c for c in elem.classes):
                    h_el = _find_child(elem, "h2") or _find_child(elem, "h3")
                    p_el = _find_child(elem, "p")
                    btn = _find_child(elem, "button")
                    if h_el and (p_el or btn):
                        heading = _elem_label(h_el)
                        body = _elem_text(p_el)[:72] if p_el else ""
                        view = elem.parent_view or default_view
                        nid = f"ui:{_slug(btn.elem_id if btn and btn.elem_id else (p_el.elem_id if p_el and p_el.elem_id else heading))}"
                        widget = "card-action" if btn else "status-card"
                        ui_meta: dict[str, Any] = {
                            "widget": widget,
                            "heading": heading,
                            "body": body,
                        }
                        if btn:
                            ui_meta["buttonText"] = _elem_label(btn)
                        self.add_node(
                            {
                                "id": nid,
                                "plane": 1,
                                "kind": "button" if btn else "status",
                                "label": _elem_label(btn) if btn else heading,
                                "view": view,
                                "boundary": "browser",
                                "filePath": hfile,
                                "lineStart": elem.line_start,
                                "lineEnd": elem.line_end,
                                "codeSnippet": self.project.snippet(hfile, elem.line_start, elem.line_end),
                                "summary": f"Card section '{heading}' in {view} view.",
                                "uiMeta": ui_meta,
                            }
                        )
                        if btn and btn.elem_id:
                            self.dom_id_to_p1[btn.elem_id] = nid
                        if p_el and p_el.elem_id:
                            self.dom_id_to_p1[p_el.elem_id] = nid
                        if elem.elem_id:
                            self.dom_id_to_p1[elem.elem_id] = nid
                        self.view_to_p1.setdefault(view, []).append(nid)
                        for ch in elem.children:
                            consumed.add(id(ch))
                        p1_count += 1
                        continue

                # Standalone buttons (header actions or view actions)
                if elem.tag == "button" and elem.elem_id:
                    label = _elem_label(elem)
                    view = elem.parent_view or "shared"
                    nid = f"ui:{_slug(elem.elem_id)}"
                    self.add_node(
                        {
                            "id": nid,
                            "plane": 1,
                            "kind": "button",
                            "label": label,
                            "view": view,
                            "boundary": "browser",
                            "filePath": hfile,
                            "lineStart": elem.line_start,
                            "lineEnd": elem.line_end,
                            "codeSnippet": self.project.snippet(hfile, elem.line_start, elem.line_end),
                            "summary": f"Interactive button '{label}' (#{elem.elem_id}).",
                            "uiMeta": {"widget": "button", "buttonText": label},
                        }
                    )
                    self.dom_id_to_p1[elem.elem_id] = nid
                    self.view_to_p1.setdefault(view, []).append(nid)
                    p1_count += 1

        # 2. Synthesize dynamic JS-rendered Plane 1 controls for empty views & dynamic list buttons
        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                # Dynamic view renderer matching a view tab (e.g. renderInputTab / renderMetricsTab)
                m_tab = re.match(r"^render([A-Za-z]+?)(?:Tab|View|Page|Panel)?$", fn.name)
                if m_tab:
                    vid = m_tab.group(1).lower()
                    if any(v["id"] == vid for v in self.views) and not self.view_to_p1.get(vid):
                        peeked = self._peek_dynamic_view_widgets(fp, fn, vid)
                        for spec in peeked:
                            self.add_node(spec)
                            self.view_to_p1.setdefault(vid, []).append(spec["id"])
                            self.dynamic_view_nodes.setdefault((fp, fn.name), []).append(spec["id"])
                        if peeked:
                            self.dom_id_to_p1[f"__view_fn_{fn.name}"] = peeked[0]["id"]

                # Dynamically created list action buttons (e.g. task-list.js createElement("button"))
                # Skip generic helper vars inside flyouts/modals when view tabs already exist
                if "flyout" in fn.name.lower() or "modal" in fn.name.lower():
                    continue
                created_clicks = [
                    b
                    for b in fn.dom_bindings
                    if b.kind == "created"
                    and b.event == "click"
                    and b.label.lower() not in ("el", "card", "item", "btn", "button", "row")
                ]
                if created_clicks and p1_count < MAX_P1_NODES:
                    for b in created_clicks[:2]:
                        if p1_count >= MAX_P1_NODES:
                            break
                        label = _humanize_ident(b.label or b.selector)
                        nid = f"ui:{_slug(pathlib.Path(fp).stem)}-{_slug(label)}"
                        if nid in self.nodes:
                            continue
                        self.add_node(
                            {
                                "id": nid,
                                "plane": 1,
                                "kind": "button",
                                "label": f"{label} Action",
                                "view": default_view,
                                "boundary": "browser",
                                "filePath": fp,
                                "lineStart": max(fn.line_start, b.line - 2),
                                "lineEnd": min(fn.line_end, b.line + 4),
                                "codeSnippet": self.project.snippet(fp, max(fn.line_start, b.line - 2), b.line + 4),
                                "summary": f"Dynamically rendered '{label}' click control in {pathlib.Path(fp).name}.",
                                "uiMeta": {"widget": "button", "buttonText": label},
                            }
                        )
                        self.dom_id_to_p1[f"__dyn_{fp}_{fn.name}_{b.line}"] = nid
                        p1_count += 1

        # 3. Plane 2 (Components) & Plane 3 (Stores & Logic Handlers)
        self._classify_js_into_planes_2_and_3()

    # ------------------------------------------------------------------
    # React / Vite / JSX / TSX Graph Extraction
    # ------------------------------------------------------------------
    def _build_react_planes(self) -> None:
        default_view = self.views[0]["id"]
        p1_count = 0

        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                if not fn.is_react_component:
                    continue
                comp_id = f"comp:{_slug(fn.name)}"
                self.add_node(
                    {
                        "id": comp_id,
                        "plane": 2,
                        "kind": "component",
                        "label": fn.name,
                        "boundary": "browser",
                        "filePath": fp,
                        "lineStart": fn.line_start,
                        "lineEnd": min(fn.line_end, fn.line_start + 16),
                        "codeSnippet": self.project.snippet(fp, fn.line_start, fn.line_start + 16),
                        "summary": f"React component `{fn.name}` in {pathlib.Path(fp).name}.",
                    }
                )
                self.fn_to_node_id[(fp, fn.name)] = comp_id

                # React useState / useReducer hooks -> Plane 3 store nodes
                for hook in fn.hooks[:3]:
                    store_id = f"store:{_slug(fn.name)}-{_slug(hook.name)}"
                    self.add_node(
                        {
                            "id": store_id,
                            "plane": 3,
                            "kind": "store",
                            "label": f"{hook.name} (state)",
                            "boundary": "browser",
                            "persistence": "localStorage" if (fn.uses_storage or mod.uses_storage) else "memory",
                            "filePath": fp,
                            "lineStart": hook.line_start,
                            "lineEnd": hook.line_end,
                            "codeSnippet": self.project.snippet(fp, hook.line_start, hook.line_end + 1),
                            "summary": f"React state `{hook.name}` managed inside `{fn.name}`.",
                        }
                    )
                    self.add_edge(comp_id, store_id, "reads", data_label=hook.name)

                # JSX UI controls -> Plane 1
                is_header = any(k in fn.name.lower() for k in ("nav", "header", "topbar", "toolbar"))
                comp_view = "shared" if is_header else default_view
                for v in self.views:
                    if v["id"] in fn.name.lower():
                        comp_view = v["id"]
                        break

                nav_done = "ui:nav-tabs" in self.nodes
                for jsx in fn.jsx_elements:
                    if jsx.is_component or p1_count >= MAX_P1_NODES:
                        continue
                    if jsx.tag == "nav" and not nav_done and len(self.views) >= 2:
                        nid = "ui:nav-tabs"
                        self.add_node(
                            {
                                "id": nid,
                                "plane": 1,
                                "kind": "nav",
                                "label": "Navigation",
                                "view": "shared",
                                "boundary": "browser",
                                "filePath": fp,
                                "lineStart": jsx.line,
                                "lineEnd": min(fn.line_end, jsx.line + 6),
                                "codeSnippet": self.project.snippet(fp, jsx.line, jsx.line + 6),
                                "summary": f"Navigation tabs rendered by `{fn.name}`.",
                                "uiMeta": {"widget": "nav", "tabs": self.views},
                            }
                        )
                        self.add_edge(nid, comp_id, "renders")
                        nav_done = True
                        p1_count += 1
                    elif jsx.tag == "form" or "onSubmit" in jsx.events:
                        label = jsx.label or f"{_humanize_ident(fn.name)} Form"
                        nid = f"ui:{_slug(fn.name)}-form-{jsx.line}"
                        self.add_node(
                            {
                                "id": nid,
                                "plane": 1,
                                "kind": "form",
                                "label": label,
                                "view": comp_view,
                                "boundary": "browser",
                                "filePath": fp,
                                "lineStart": jsx.line,
                                "lineEnd": min(fn.line_end, jsx.line + 6),
                                "codeSnippet": self.project.snippet(fp, jsx.line, jsx.line + 6),
                                "summary": f"Form rendered by `{fn.name}`.",
                                "uiMeta": {
                                    "widget": "input-action",
                                    "placeholder": jsx.attrs.get("placeholder", "Type here..."),
                                    "buttonText": label[:24],
                                },
                            }
                        )
                        self.add_edge(nid, comp_id, "triggers", data_label="onSubmit")
                        p1_count += 1
                    elif jsx.tag == "button" and ("onClick" in jsx.events or jsx.label):
                        label = jsx.label or _humanize_ident(jsx.events.get("onClick", fn.name))
                        nid = f"ui:{_slug(fn.name)}-{_slug(label)}-{jsx.line}"
                        self.add_node(
                            {
                                "id": nid,
                                "plane": 1,
                                "kind": "button",
                                "label": label,
                                "view": comp_view,
                                "boundary": "browser",
                                "filePath": fp,
                                "lineStart": jsx.line,
                                "lineEnd": min(fn.line_end, jsx.line + 3),
                                "codeSnippet": self.project.snippet(fp, jsx.line, jsx.line + 3),
                                "summary": f"Button '{label}' in `{fn.name}`.",
                                "uiMeta": {"widget": "button", "buttonText": label},
                            }
                        )
                        self.add_edge(nid, comp_id, "triggers", data_label="onClick")
                        p1_count += 1

        # Add remaining non-component stores & logic handlers
        self._classify_js_into_planes_2_and_3()

        # Wire JSX child component renders (`<App>` -> `<TaskForm>`)
        comp_by_name = {
            fn.name: self.fn_to_node_id[(fp, fn.name)]
            for fp, mod in self.js_modules.items()
            for fn in mod.functions
            if (fp, fn.name) in self.fn_to_node_id and self.nodes[self.fn_to_node_id[(fp, fn.name)]]["plane"] == 2
        }
        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                src_id = self.fn_to_node_id.get((fp, fn.name))
                if not src_id:
                    continue
                for jsx in fn.jsx_elements:
                    if jsx.is_component and jsx.tag in comp_by_name:
                        self.add_edge(src_id, comp_by_name[jsx.tag], "renders")

    # ------------------------------------------------------------------
    # Shared Plane 2 & Plane 3 Classification (Anti-Hairball Budgeted)
    # ------------------------------------------------------------------
    def _classify_js_into_planes_2_and_3(self) -> None:
        p2_count = sum(1 for n in self.nodes.values() if n["plane"] == 2)
        p3_count = sum(1 for n in self.nodes.values() if n["plane"] == 3)

        # 1. Module stores -> Plane 3 `store` nodes
        for fp, mod in self.js_modules.items():
            if not mod.stores or p3_count >= MAX_P3_NODES:
                continue
            store = mod.stores[0]
            sid = f"store:{_slug(pathlib.Path(fp).stem)}-{_slug(store.name)}"
            self.add_node(
                {
                    "id": sid,
                    "plane": 3,
                    "kind": "store",
                    "label": f"{store.name} ({pathlib.Path(fp).stem})",
                    "boundary": "browser",
                    "persistence": store.persistence,
                    "filePath": fp,
                    "lineStart": store.line_start,
                    "lineEnd": min(store.line_end, store.line_start + 14),
                    "codeSnippet": self.project.snippet(fp, store.line_start, store.line_start + 14),
                    "summary": f"Shared mutable client store `{store.name}` in {fp}.",
                }
            )
            self.file_to_store_id[fp] = sid
            p3_count += 1

        # Boost functions directly invoked inside DOM event listener callbacks
        callback_targets: set[str] = set()
        for mod in self.js_modules.values():
            for fn in mod.functions:
                for b in fn.dom_bindings:
                    callback_targets.update(b.callback_calls)

        # 2. Score & classify functions into Plane 2 (components) vs Plane 3 (handlers/modules)
        comp_candidates: list[tuple[int, str, FunctionInfo]] = []
        logic_candidates: list[tuple[int, str, FunctionInfo]] = []

        for fp, mod in self.js_modules.items():
            if mod.express_routes:
                continue  # Backend file handled in Plane 4
            fp_low = fp.lower()
            is_comp_file = "/components/" in f"/{fp_low}" or "/views/" in f"/{fp_low}" or "/pages/" in f"/{fp_low}"
            is_api_file = "/api/" in f"/{fp_low}" or pathlib.Path(fp).stem.lower() in ("api", "client")
            is_state_file = "/state/" in f"/{fp_low}" or "/store/" in f"/{fp_low}"
            is_helper_module = (
                not is_comp_file
                and not is_state_file
                and not is_api_file
                and pathlib.Path(fp).stem.lower() not in ("app", "main", "index")
                and len(mod.functions) >= 3
            )

            # Collapse multi-function domain utility modules (crypto.js, charts.js, export.js, quiz-engine.js)
            # into one clean Plane 3 module node so large helper libraries don't flood the canvas.
            if is_helper_module:
                first_fn = next((f for f in mod.functions if f.is_exported), mod.functions[0])
                mid = f"logic:mod-{_slug(pathlib.Path(fp).stem)}"
                self.add_node(
                    {
                        "id": mid,
                        "plane": 3,
                        "kind": "handler",
                        "label": _humanize_ident(pathlib.Path(fp).stem),
                        "boundary": "browser",
                        "async": any(f.is_async for f in mod.functions),
                        "persistence": "localStorage" if mod.uses_storage else "memory",
                        "filePath": fp,
                        "lineStart": first_fn.line_start,
                        "lineEnd": min(first_fn.line_end, first_fn.line_start + 14),
                        "codeSnippet": self.project.snippet(fp, first_fn.line_start, first_fn.line_start + 14),
                        "summary": f"Logic module `{pathlib.Path(fp).name}` exporting {len(mod.exports) or len(mod.functions)} function(s).",
                    }
                )
                self.file_to_module_node[fp] = mid
                for fn in mod.functions:
                    self.fn_to_node_id[(fp, fn.name)] = mid
                p3_count += 1
                continue

            for fn in mod.functions:
                if (fp, fn.name) in self.fn_to_node_id:
                    continue
                if is_api_file and fn.api_calls:
                    # Pure API wrapper functions connect straight through to Plane 4 endpoints
                    continue

                is_p2_fn = (
                    is_comp_file
                    or fn.name.startswith(("mount", "render"))
                    or (
                        len(fn.dom_bindings) > 0
                        and not fn.name.startswith(("handle", "sync", "save", "load", "wire", "boot", "apply", "show", "close", "open"))
                    )
                )
                is_minor_util = fn.name.startswith(
                    ("format", "toLocal", "parse", "escape", "safe", "localDate", "structured", "generateClient", "hasUnsaved", "count")
                )
                is_dispatcher = fn.name.lower() in ("wireglobalevents", "bindevents", "initevents")
                score = (
                    len(fn.dom_bindings) * (1 if is_dispatcher else 4)
                    + len(fn.api_calls) * 6
                    + len(fn.calls) * 2
                    + (3 if fn.is_exported else 0)
                    + (24 if fn.name in callback_targets else 0)
                    + (6 if fn.name.startswith(("mount", "render", "handle", "sync", "navigate", "setActive", "load", "save", "add", "toggle", "delete", "append", "record", "mark", "open", "lock")) else 0)
                    - (12 if is_minor_util else 0)
                    - (14 if is_dispatcher else 0)
                )
                if is_p2_fn:
                    comp_candidates.append((score, fp, fn))
                elif not is_state_file or fn.name.startswith(("add", "toggle", "delete", "mark", "append", "record", "save")):
                    logic_candidates.append((score, fp, fn))

        comp_candidates.sort(key=lambda item: (-item[0], item[1], item[2].line_start))
        for _, fp, fn in comp_candidates:
            if p2_count >= MAX_P2_NODES - 1:
                break
            cid = f"comp:{_slug(pathlib.Path(fp).stem)}-{_slug(fn.name)}"
            self.add_node(
                {
                    "id": cid,
                    "plane": 2,
                    "kind": "component",
                    "label": _humanize_ident(fn.name),
                    "boundary": "browser",
                    "async": fn.is_async,
                    "filePath": fp,
                    "lineStart": fn.line_start,
                    "lineEnd": min(fn.line_end, fn.line_start + 16),
                    "codeSnippet": self.project.snippet(fp, fn.line_start, fn.line_start + 16),
                    "summary": f"UI component `{fn.name}()` in {fp}.",
                }
            )
            self.fn_to_node_id[(fp, fn.name)] = cid
            p2_count += 1

        logic_candidates.sort(key=lambda item: (-item[0], item[1], item[2].line_start))
        for _, fp, fn in logic_candidates:
            if p3_count >= MAX_P3_NODES:
                break
            lid = f"logic:{_slug(pathlib.Path(fp).stem)}-{_slug(fn.name)}"
            self.add_node(
                {
                    "id": lid,
                    "plane": 3,
                    "kind": "handler",
                    "label": _humanize_ident(fn.name),
                    "boundary": "browser",
                    "async": fn.is_async,
                    "filePath": fp,
                    "lineStart": fn.line_start,
                    "lineEnd": min(fn.line_end, fn.line_start + 14),
                    "codeSnippet": self.project.snippet(fp, fn.line_start, fn.line_start + 14),
                    "summary": f"Logic handler `{fn.name}()` in {fp}.",
                }
            )
            self.fn_to_node_id[(fp, fn.name)] = lid
            p3_count += 1

    # ------------------------------------------------------------------
    # Plane 2 Stylesheets
    # ------------------------------------------------------------------
    def _build_css_nodes(self) -> None:
        if not self.css_map:
            return
        # Prioritize linked stylesheets from HTML, then shortest path CSS
        ordered_css: list[str] = []
        if self.html:
            for href in self.html.stylesheets:
                resolved = resolve_web_asset(self.project, self.html.file_path, href)
                if resolved and resolved in self.css_map and resolved not in ordered_css:
                    ordered_css.append(resolved)
        for fp in sorted(self.css_map, key=lambda p: (p.count("/"), p)):
            if fp not in ordered_css:
                ordered_css.append(fp)

        for fp in ordered_css[:2]:
            css = self.css_map[fp]
            sid = f"style:{_slug(pathlib.Path(fp).stem)}"
            self.add_node(
                {
                    "id": sid,
                    "plane": 2,
                    "kind": "style",
                    "label": pathlib.Path(fp).name,
                    "boundary": "browser",
                    "filePath": fp,
                    "lineStart": 1,
                    "lineEnd": min(css.line_count, 16),
                    "codeSnippet": self.project.snippet(fp, 1, 16),
                    "summary": f"Stylesheet `{fp}` ({len(css.rules)} rules).",
                }
            )
            # Connect stylesheet to matching Plane 1 elements (at most 4 clean style wires)
            wired = 0
            if self.html:
                for elem in self.html.elements:
                    if wired >= 4:
                        break
                    p1_id = self.dom_id_to_p1.get(elem.elem_id)
                    if not p1_id:
                        continue
                    if (elem.elem_id in css.all_ids) or any(c in css.all_classes for c in elem.classes):
                        self.add_edge(p1_id, sid, "styles")
                        wired += 1
            if wired == 0:
                first_p1 = next((nid for nid, n in self.nodes.items() if n["plane"] == 1), None)
                if first_p1:
                    self.add_edge(first_p1, sid, "styles")

    # ------------------------------------------------------------------
    # Plane 4 Routes & Backend / Mock API Endpoints
    # ------------------------------------------------------------------
    def _build_plane4_routes_and_endpoints(self) -> None:
        # 1. Browser view router node if multiple views exist
        if len(self.views) >= 2:
            route_file = self.html.file_path if self.html else next(iter(self.project.file_texts))
            route_start, route_end = 1, 10
            for fp, mod in self.js_modules.items():
                for fn in mod.functions:
                    if fn.name in ("navigateToView", "setActiveTab") or fn.nav_targets:
                        route_file, route_start, route_end = fp, fn.line_start, min(fn.line_end, fn.line_start + 12)
                        break
            rid = "route:views"
            self.add_node(
                {
                    "id": rid,
                    "plane": 4,
                    "kind": "route",
                    "label": f"Views ({' / '.join(v['label'] for v in self.views[:4])})",
                    "boundary": "browser",
                    "filePath": route_file,
                    "lineStart": route_start,
                    "lineEnd": route_end,
                    "codeSnippet": self.project.snippet(route_file, route_start, route_end),
                    "summary": f"Client-side view navigation across {len(self.views)} screens.",
                }
            )
            self.route_node_id = rid

        # 2. Collect all frontend API calls + backend endpoints
        all_calls: list[tuple[str, FunctionInfo, ApiCallInfo]] = []
        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                for call in fn.api_calls:
                    all_calls.append((fp, fn, call))

        raw_keys = {(c.method, c.path) for _, _, c in all_calls}
        should_group = len(raw_keys) > 6 or len(self.backend_endpoints) > 8

        p4_count = sum(1 for n in self.nodes.values() if n["plane"] == 4)
        for fp, fn, call in all_calls:
            key = collapse_api_group(call.path) if should_group else f"{call.method} {call.path}"
            if key in self.endpoint_key_to_p4 or p4_count >= MAX_P4_NODES:
                continue
            matched_be = match_backend_endpoint(call, self.backend_endpoints)
            node_file = matched_be.file_path if matched_be else fp
            line_start = matched_be.line_start if matched_be else call.line
            line_end = matched_be.line_end if matched_be else min(fn.line_end, call.line + 6)
            boundary = "mock" if call.is_mock and not matched_be else "network"
            persistence = "mock" if boundary == "mock" else "remote"

            eid = f"api:{_slug(key)}"
            self.add_node(
                {
                    "id": eid,
                    "plane": 4,
                    "kind": "endpoint",
                    "label": key,
                    "async": True,
                    "boundary": boundary,
                    "persistence": persistence,
                    "filePath": node_file,
                    "lineStart": line_start,
                    "lineEnd": line_end,
                    "codeSnippet": self.project.snippet(node_file, line_start, line_end),
                    "summary": (
                        f"Backend route `{key}` served by {node_file}."
                        if matched_be
                        else f"{'Mock' if call.is_mock else 'HTTP'} endpoint `{key}` called from {fp}."
                    ),
                }
            )
            self.endpoint_key_to_p4[key] = eid
            self.endpoint_key_to_p4[f"{call.method} {call.path}"] = eid
            p4_count += 1

        # Add any unmatched backend endpoints (up to budget)
        for ep in self.backend_endpoints:
            key = collapse_api_group(ep.path) if should_group else f"{ep.method} {ep.path}"
            if key in self.endpoint_key_to_p4 or p4_count >= MAX_P4_NODES:
                continue
            eid = f"api:{_slug(key)}"
            self.add_node(
                {
                    "id": eid,
                    "plane": 4,
                    "kind": "endpoint",
                    "label": key,
                    "async": True,
                    "boundary": "network",
                    "persistence": ep.persistence,
                    "filePath": ep.file_path,
                    "lineStart": ep.line_start,
                    "lineEnd": ep.line_end,
                    "codeSnippet": self.project.snippet(ep.file_path, ep.line_start, ep.line_end),
                    "summary": f"Backend endpoint `{key}` in {ep.file_path}.",
                }
            )
            self.endpoint_key_to_p4[key] = eid
            p4_count += 1

    # ------------------------------------------------------------------
    # Cross-Plane Edge Wiring
    # ------------------------------------------------------------------
    def _wire_cross_plane_edges(self) -> None:
        # Collect Plane 1 IDs that already have an explicit event listener (so passive
        # class-toggles in renderShell() do not create false dispatcher links).
        p1_has_listener: set[str] = set()
        for mod in self.js_modules.values():
            for fn in mod.functions:
                for b in fn.dom_bindings:
                    if b.event:
                        pid = self.dom_id_to_p1.get(b.selector) or (
                            self.dom_id_to_p1.get(b.selector[1:]) if b.selector.startswith("#") else None
                        )
                        if pid:
                            p1_has_listener.add(pid)

        # 1. Wire Plane 1 DOM controls -> exact callback targets or enclosing component
        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                fn_nid = self.fn_to_node_id.get((fp, fn.name))

                # Dynamic view cards -> their render<View>Tab component
                dyn_p1_list = self.dynamic_view_nodes.get((fp, fn.name)) or []
                if not dyn_p1_list:
                    view_p1 = self.dom_id_to_p1.get(f"__view_fn_{fn.name}")
                    if view_p1:
                        dyn_p1_list = [view_p1]
                for view_p1 in dyn_p1_list:
                    if fn_nid:
                        self.add_edge(view_p1, fn_nid, "renders")

                # Track highest-priority binding per P1 node (prefer triggers over handles)
                best_by_p1: dict[str, tuple[str, str | None, list[str]]] = {}
                for b in fn.dom_bindings:
                    p1_id = self.dom_id_to_p1.get(b.selector)
                    if not p1_id and b.selector.startswith("#"):
                        p1_id = self.dom_id_to_p1.get(b.selector[1:])
                    if not p1_id and ("nav-link" in b.selector or "pivot-tab" in b.selector):
                        p1_id = self.dom_id_to_p1.get("__nav__")
                    if not p1_id and b.kind == "created":
                        p1_id = self.dom_id_to_p1.get(f"__dyn_{fp}_{fn.name}_{b.line}")
                    if not p1_id:
                        continue
                    # Skip passive reads in shell/dispatcher functions when a real listener exists
                    if not b.event and p1_id in p1_has_listener:
                        continue
                    ekind = "triggers" if b.event else "handles"
                    prev = best_by_p1.get(p1_id)
                    if prev is None or (prev[0] == "handles" and ekind == "triggers"):
                        best_by_p1[p1_id] = (ekind, b.event, list(b.callback_calls))

                for p1_id, (ekind, ev, cb_calls) in best_by_p1.items():
                    # If this binding lives in a multi-control setup function (e.g. wireGlobalEvents)
                    # and calls specific handlers inside the listener callback, wire directly to them!
                    wired_direct = False
                    if cb_calls and fn.name.lower() in ("wireglobalevents", "bindevents", "initevents"):
                        for callee_name in cb_calls:
                            tgt_id = self._resolve_handler_node(fp, callee_name)
                            if tgt_id:
                                self.add_edge(p1_id, tgt_id, "triggers", data_label=ev)
                                wired_direct = True
                    if not wired_direct and fn_nid:
                        self.add_edge(p1_id, fn_nid, ekind, data_label=ev)

        # 1b. Wire individual pivot/nav tabs (`ui:tab-<view>`) ONLY to their own view slice!
        for view in self.views:
            vid = view["id"]
            tab_nid = self.tab_node_by_view.get(vid)
            if not tab_nid:
                continue
            if self.route_node_id:
                self.add_edge(tab_nid, self.route_node_id, "navigates", data_label=vid)

            # Prefer explicit render<View>Tab component
            matched_comp: str | None = None
            for (fp, fname), nid in self.fn_to_node_id.items():
                fl = fname.lower()
                if fl in (f"render{vid}tab", f"render{vid}view", f"render{vid}panel", f"mount{vid}panel"):
                    matched_comp = nid
                    break
            # Fallback: any Plane 2 component linked from a Plane 1 control inside this view
            if not matched_comp:
                for p1_in_view in self.view_to_p1.get(vid, []):
                    for edge in self.edges:
                        if edge["from"] == p1_in_view and edge["kind"] != "styles":
                            dst = self.nodes.get(edge["to"])
                            if dst and dst["plane"] == 2 and dst["kind"] == "component":
                                matched_comp = edge["to"]
                                break
                    if matched_comp:
                        break
            if matched_comp:
                self.add_edge(tab_nid, matched_comp, "renders", data_label=vid)

        # Legacy single-node nav fallback (for React `<nav>`)
        if self.route_node_id and "ui:nav-tabs" in self.nodes:
            nav_targets = [e["to"] for e in self.edges if e["from"] == "ui:nav-tabs" and e["kind"] != "styles"]
            if nav_targets:
                self.add_edge(nav_targets[0], self.route_node_id, "navigates", data_label="view")
            else:
                self.add_edge("ui:nav-tabs", self.route_node_id, "navigates", data_label="view")

        # 2. Wire function-to-function calls, store reads/mutations, and API calls (including through thin wrappers)
        for fp, mod in self.js_modules.items():
            for fn in mod.functions:
                src_id = self.fn_to_node_id.get((fp, fn.name))
                if not src_id:
                    continue

                # Store reads & mutations in same file
                local_store = self.file_to_store_id.get(fp)
                if local_store and src_id != local_store:
                    if fn.mutates_state:
                        self.add_edge(src_id, local_store, "mutates")
                    elif fn.reads_state:
                        self.add_edge(src_id, local_store, "reads")

                # Direct API calls
                for call in fn.api_calls:
                    ep_id = self._resolve_endpoint_node(call)
                    if ep_id:
                        self.add_edge(src_id, ep_id, "fetches", is_async=True, data_label=call.method)

                # Navigation calls
                if fn.nav_targets and self.route_node_id:
                    self.add_edge(src_id, self.route_node_id, "navigates", data_label=fn.nav_targets[0])

                # Calls to other functions (and 1-hop resolution through thin store/API wrappers)
                for tgt_fp, tgt_name in self.links.call_edges.get((fp, fn.name), []):
                    tgt_id = self.fn_to_node_id.get((tgt_fp, tgt_name))
                    tgt_mod = self.js_modules.get(tgt_fp)
                    tgt_fn = next((f for f in tgt_mod.functions if f.name == tgt_name), None) if tgt_mod else None

                    if tgt_id and tgt_id != src_id:
                        src_plane = self.nodes[src_id]["plane"]
                        tgt_plane = self.nodes[tgt_id]["plane"]
                        ekind = "renders" if (src_plane == 3 and tgt_plane == 2) else "handles"
                        if tgt_name.startswith(("get", "read", "find", "compute", "filter", "format")):
                            ekind = "reads"
                        elif tgt_name.startswith(("set", "add", "update", "mark", "delete", "append", "save", "record")):
                            ekind = "mutates"
                        self.add_edge(
                            src_id,
                            tgt_id,
                            ekind,
                            is_async=bool(tgt_fn and tgt_fn.is_async),
                        )
                    else:
                        # Thin wrapper (e.g. `api/client.js` or `state/task-store.js` getter) -> bridge directly
                        if tgt_fp in self.file_to_store_id:
                            ekind = (
                                "reads"
                                if tgt_name.startswith(("get", "read", "list", "has", "count"))
                                else "mutates"
                            )
                            self.add_edge(src_id, self.file_to_store_id[tgt_fp], ekind, data_label=tgt_name)
                        if tgt_fn:
                            for call in tgt_fn.api_calls:
                                ep_id = self._resolve_endpoint_node(call)
                                if ep_id:
                                    self.add_edge(src_id, ep_id, "fetches", is_async=True, data_label=call.method)

        # Ensure Plane 1 view cards connect to matching tab-specific handlers in large single-file apps
        for nid, node in list(self.nodes.items()):
            if node["plane"] != 1 or any(e["from"] == nid and e["kind"] != "styles" for e in self.edges):
                continue
            # Try connecting orphaned Plane 1 buttons (e.g., #btnSyncVault wired inside wireGlobalEvents)
            for fp, mod in self.js_modules.items():
                for fn in mod.functions:
                    if any(b.selector == nid.removeprefix("ui:") for b in fn.dom_bindings):
                        fn_id = self.fn_to_node_id.get((fp, fn.name))
                        if fn_id:
                            self.add_edge(nid, fn_id, "triggers")

    def _clean_template_label(self, raw: str) -> str:
        text = re.sub(r"\$\{[^}]*\}", "", raw or "")
        text = re.sub(r"<[^>]+>", " ", text)
        text = re.sub(r"&amp;", "&", text)
        text = re.sub(r"\s+", " ", text).strip(" ·—-:|")
        return text[:34]

    def _collect_fn_source_with_helpers(self, fp: str, fn: FunctionInfo) -> str:
        chunks: list[str] = []
        lines = self.project.read_text(fp).splitlines()
        if lines:
            chunks.append("\n".join(lines[max(0, fn.line_start - 1) : min(len(lines), fn.line_end)]))
        for tgt_fp, tgt_name in self.links.call_edges.get((fp, fn.name), [])[:3]:
            tgt_mod = self.js_modules.get(tgt_fp)
            if not tgt_mod:
                continue
            tgt_fn = next((f for f in tgt_mod.functions if f.name == tgt_name), None)
            if tgt_fn:
                t_lines = self.project.read_text(tgt_fp).splitlines()
                chunks.append(
                    "\n".join(t_lines[max(0, tgt_fn.line_start - 1) : min(len(t_lines), tgt_fn.line_end)])
                )
        return "\n".join(chunks)

    def _peek_dynamic_view_widgets(self, fp: str, fn: FunctionInfo, vid: str) -> list[dict[str, Any]]:
        """Statically peek into JS template literals / DOM creation inside render*Tab()."""
        src = self._collect_fn_source_with_helpers(fp, fn)
        base_snippet = self.project.snippet(fp, fn.line_start, fn.line_start + 14)
        base_end = min(fn.line_end, fn.line_start + 14)
        fname = pathlib.Path(fp).name
        widgets: list[dict[str, Any]] = []
        seen_labels: set[str] = set()

        def add_widget(
            suffix: str, kind: str, label: str, summary: str, ui_meta: dict[str, Any]
        ) -> None:
            key = label.lower()
            if not label or key in seen_labels or len(widgets) >= 4:
                return
            seen_labels.add(key)
            widgets.append(
                {
                    "id": f"ui:view-{vid}-{suffix}",
                    "plane": 1,
                    "kind": kind,
                    "label": label,
                    "view": vid,
                    "boundary": "browser",
                    "filePath": fp,
                    "lineStart": fn.line_start,
                    "lineEnd": base_end,
                    "codeSnippet": base_snippet,
                    "summary": summary,
                    "uiMeta": ui_meta,
                }
            )

        # 1. Inputs / textareas / forms
        m_input = re.search(
            r"<(?:input|textarea)\b[^>]*placeholder\s*=\s*['\"]([^'\"]{2,60})['\"]",
            src,
            re.IGNORECASE,
        )
        m_btn_matches = [
            self._clean_template_label(m.group(1))
            for m in re.finditer(r"<button\b[^>]*>(.*?)</button>", src, re.IGNORECASE | re.S)
        ]
        btn_labels = [b for b in m_btn_matches if len(b) >= 2 and re.search(r"[A-Za-z]", b)]
        if m_input or vid in ("input", "editor", "compose", "create"):
            placeholder = (
                self._clean_template_label(m_input.group(1))
                if m_input
                else f"Write in {vid} ({fn.name})..."
            )
            btn_text = btn_labels.pop(0) if btn_labels else ("Save Entry" if vid in ("input", "editor", "compose") else "Submit")
            add_widget(
                "input",
                "form",
                f"{vid.capitalize()} Input",
                f"Dynamic input control detected in {fn.name}() ({fname}).",
                {"widget": "input-action", "placeholder": placeholder[:48], "buttonText": btn_text[:24]},
            )

        # 2. Headings + chart / canvas / SVG / metric sections
        has_chart = bool(re.search(r"<(?:canvas|svg)\b|\bchart\b|\bsparkline\b|\btrend\b|\bmetric", src, re.IGNORECASE))
        headings = [
            self._clean_template_label(m.group(1))
            for m in re.finditer(r"<h[1-4]\b[^>]*>(.*?)</h[1-4]>", src, re.IGNORECASE | re.S)
        ]
        headings = [h for h in headings if len(h) >= 2 and re.search(r"[A-Za-z]", h)]
        for idx, heading in enumerate(headings[:2]):
            is_chart_card = has_chart and (
                idx == 0 or bool(re.search(r"metric|chart|trend|mood|streak|score|stat|insight|graph|summary", heading, re.IGNORECASE))
            )
            add_widget(
                f"card-{idx + 1}",
                "status",
                heading,
                f"Static template preview of '{heading}' rendered by {fn.name}() in {fname}.",
                {
                    "widget": "chart-card" if is_chart_card else "status-card",
                    "heading": heading,
                    "body": f"Rendered by {fn.name}() · {fname}",
                },
            )
        if not headings and has_chart:
            add_widget(
                "chart",
                "status",
                f"{vid.capitalize()} Charts",
                f"Dynamic chart/canvas surface detected inside {fn.name}() ({fname}).",
                {
                    "widget": "chart-card",
                    "heading": f"{vid.capitalize()} Analytics",
                    "body": f"Canvas / SVG visualization in {fn.name}()",
                },
            )

        # 3. Remaining buttons / selects
        for idx, b_lbl in enumerate(btn_labels[:3]):
            add_widget(
                f"btn-{idx + 1}",
                "button",
                b_lbl,
                f"Dynamic button '{b_lbl}' detected in {fn.name}() ({fname}).",
                {"widget": "button", "buttonText": b_lbl},
            )
        if len(widgets) < 4 and re.search(r"<select\b", src, re.IGNORECASE):
            add_widget(
                "filter",
                "button",
                "Filter / Range",
                f"Dynamic <select> filter control detected in {fn.name}() ({fname}).",
                {"widget": "button", "buttonText": "Filter ▾"},
            )

        # 4. Graceful fallback if nothing recognizable was found in template literals
        if not widgets:
            add_widget(
                "main",
                "card",
                f"{vid.capitalize()} Workspace",
                f"Dynamic '{vid}' view UI rendered by {fn.name}() in {fname}.",
                {
                    "widget": "card-action",
                    "heading": f"{vid.capitalize()} View",
                    "body": f"Dynamically rendered by {fn.name}() in {fname}.",
                    "buttonText": f"Inspect {vid.capitalize()}",
                },
            )
        return widgets

    def _build_files(self) -> list[dict[str, Any]]:
        nodes_by_file: dict[str, list[dict[str, Any]]] = {}
        file_paths: set[str] = set(self.project.file_texts.keys())
        for node in self.nodes.values():
            fp = node["filePath"]
            nodes_by_file.setdefault(fp, []).append(node)
            if fp in self.project.file_texts:
                file_paths.add(fp)

        for css_set in self.links.css_imports.values():
            for css_fp in css_set:
                if css_fp in self.project.file_texts:
                    file_paths.add(css_fp)
        for tgt_fp, _ in self.links.import_targets.values():
            if tgt_fp in self.project.file_texts:
                file_paths.add(tgt_fp)
        if self.html:
            for ref in (*self.html.stylesheets, *self.html.scripts):
                resolved = self._resolve_html_asset(self.html.file_path, ref)
                if resolved and resolved in self.project.file_texts:
                    file_paths.add(resolved)
        for fp, mod in self.js_modules.items():
            for imp in mod.imports:
                resolved = resolve_web_asset(self.project, fp, imp.specifier)
                if resolved and resolved in self.project.file_texts:
                    file_paths.add(resolved)

        entries: list[dict[str, Any]] = []
        for fp in sorted(file_paths):
            file_nodes = nodes_by_file.get(fp, [])
            parent = pathlib.PurePosixPath(fp).parent.as_posix()
            folder = "" if parent == "." else parent
            role = self._infer_file_role(fp, file_nodes)
            boundary = self._infer_file_boundary(fp, role, file_nodes)
            line_count = max(1, len(self.project.read_text(fp).splitlines()))
            entries.append(
                {
                    "path": fp,
                    "folder": folder,
                    "role": role,
                    "boundary": boundary,
                    "lineCount": line_count,
                    "imports": self._collect_file_imports(fp),
                }
            )
        return entries

    def _infer_file_role(self, fp: str, file_nodes: list[dict[str, Any]]) -> str:
        fp_low = f"/{fp.lower()}"
        stem = pathlib.PurePosixPath(fp).stem.lower()
        if fp in self.css_map or fp.endswith(".css"):
            return "style"
        if (
            fp in self.project.backend_py_files
            or (fp in self.js_modules and self.js_modules[fp].express_routes)
            or any(seg in fp_low for seg in ("/server/", "/routes/", "/backend/"))
        ):
            return "backend"
        if fp in self.project.html_files or fp.endswith((".html", ".htm")) or (
            file_nodes and all(n["plane"] == 1 for n in file_nodes)
        ):
            return "ui"
        if "/api/" in fp_low or stem in ("api", "client") or (
            file_nodes and all(n["plane"] == 4 and n["kind"] == "endpoint" for n in file_nodes)
        ):
            return "api"
        if "/state/" in fp_low or "/store/" in fp_low or any(n["kind"] == "route" for n in file_nodes):
            return "logic"
        if (
            "/components/" in fp_low
            or "/views/" in fp_low
            or "/pages/" in fp_low
            or any(n["plane"] == 2 and n["kind"] == "component" for n in file_nodes)
        ):
            return "component"
        if any(n["plane"] == 3 for n in file_nodes) or fp in self.js_modules:
            return "logic"
        return "other"

    def _infer_file_boundary(
        self, fp: str, role: str, file_nodes: list[dict[str, Any]]
    ) -> str:
        if role == "backend":
            return "network"
        node_boundaries = {n.get("boundary") for n in file_nodes if n.get("boundary")}
        for candidate in ("network", "mock", "storage", "browser"):
            if candidate in node_boundaries:
                return candidate
        if role == "api":
            mod = self.js_modules.get(fp)
            if mod:
                calls = [c for fn in mod.functions for c in fn.api_calls]
                if calls and all(c.is_mock for c in calls):
                    return "mock"
            return "network"
        return "browser"

    def _resolve_html_asset(self, fp: str, ref: str) -> str | None:
        resolved = resolve_web_asset(self.project, fp, ref)
        if resolved:
            return resolved
        if ref and not ref.startswith((".", "/", "http://", "https://", "//", "data:", "mailto:")):
            return resolve_web_asset(self.project, fp, f"./{ref}")
        return None

    def _collect_file_imports(self, fp: str) -> list[str]:
        imports: set[str] = set()
        if self.html and self.html.file_path == fp:
            for ref in (*self.html.stylesheets, *self.html.scripts):
                resolved = self._resolve_html_asset(fp, ref)
                if resolved and resolved != fp and resolved in self.project.file_texts:
                    imports.add(resolved)
        for css_fp in self.links.css_imports.get(fp, ()):
            if css_fp != fp and css_fp in self.project.file_texts:
                imports.add(css_fp)
        for (src_fp, _), (tgt_fp, _) in self.links.import_targets.items():
            if src_fp == fp and tgt_fp != fp and tgt_fp in self.project.file_texts:
                imports.add(tgt_fp)
        if fp in self.js_modules:
            for imp in self.js_modules[fp].imports:
                resolved = resolve_web_asset(self.project, fp, imp.specifier)
                if resolved and resolved != fp and resolved in self.project.file_texts:
                    imports.add(resolved)
        return sorted(imports)

    def _resolve_handler_node(self, from_fp: str, callee_name: str) -> str | None:
        direct = self.fn_to_node_id.get((from_fp, callee_name))
        if direct:
            return direct
        # 1-hop through a thin wrapper (e.g. openFlyout -> renderFlyout)
        for tgt_fp, tgt_name in self.links.call_edges.get((from_fp, callee_name), []):
            nid = self.fn_to_node_id.get((tgt_fp, tgt_name))
            if nid:
                return nid
        return None

    def _resolve_endpoint_node(self, call: ApiCallInfo) -> str | None:
        exact = f"{call.method} {call.path}"
        if exact in self.endpoint_key_to_p4:
            return self.endpoint_key_to_p4[exact]
        grouped = collapse_api_group(call.path)
        return self.endpoint_key_to_p4.get(grouped)


def analyze_directory(
    root_dir: pathlib.Path,
    *,
    project_name: str | None = None,
    url_hint: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Analyze a local project directory and return `(graph, stats)`."""
    project = scan_project(root_dir, project_name=project_name)
    if project.total_scanned == 0:
        raise ValueError(
            "No supported web source files (.html, .css, .js, .jsx, .ts, .tsx) found in project."
        )

    # Pick primary index.html if present
    primary_html: ParsedHtml | None = None
    for html_rel in sorted(project.html_files, key=lambda p: (not p.endswith("index.html"), p.count("/"), p)):
        primary_html = parse_html(html_rel, project.read_text(html_rel))
        break

    css_map = {fp: parse_css(fp, project.read_text(fp)) for fp in project.css_files}
    js_modules = {fp: parse_js_module(fp, project.read_text(fp)) for fp in project.js_files}

    backend_endpoints: list[BackendEndpoint] = []
    for fp in project.backend_py_files:
        backend_endpoints.extend(parse_python_backend(fp, project.read_text(fp)))
    for fp, mod in js_modules.items():
        for er in mod.express_routes:
            backend_endpoints.append(
                BackendEndpoint(
                    method=er.method,
                    path=er.path,
                    file_path=fp,
                    line_start=er.line_start,
                    line_end=er.line_end,
                    handler_name="express",
                )
            )

    links = build_symbol_links(project, js_modules)
    builder = _GraphBuilder(
        project=project,
        html=primary_html,
        css_map=css_map,
        js_modules=js_modules,
        backend_endpoints=backend_endpoints,
        links=links,
        url_hint=url_hint,
    )
    graph = builder.build()

    stats = {
        "filesScanned": project.total_scanned,
        "htmlFiles": len(project.html_files),
        "cssFiles": len(project.css_files),
        "jsFiles": len(project.js_files),
        "backendFiles": len(project.backend_py_files),
        "skippedThemeFiles": project.skipped_theme_files,
        "nodeCount": len(graph["nodes"]),
        "edgeCount": len(graph["edges"]),
    }
    return graph, stats
