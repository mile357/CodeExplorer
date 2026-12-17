"""Canonical CodeExplorer graph schema validator, traversal, and complexity engine.

Single source of truth mirrored by `public/js/schema.js` and documented in
`docs/CONTRACTS.md`. Zero third-party dependencies.
"""

from __future__ import annotations

import math
from collections import deque
from typing import Any

ALLOWED_PLANES: tuple[int, ...] = (1, 2, 3, 4)

ALLOWED_EDGE_KINDS: tuple[str, ...] = (
    "renders",
    "styles",
    "triggers",
    "handles",
    "reads",
    "mutates",
    "fetches",
    "navigates",
)

ALLOWED_BOUNDARIES: tuple[str, ...] = ("browser", "network", "storage", "mock")
ALLOWED_PERSISTENCE: tuple[str, ...] = ("memory", "localStorage", "remote", "mock")
ALLOWED_FILE_ROLES: tuple[str, ...] = ("ui", "component", "style", "logic", "api", "backend", "other")

PLANE_DEFINITIONS: tuple[dict[str, Any], ...] = (
    {"id": 1, "code": "01", "label": "UI Wireframe", "shortLabel": "UI"},
    {"id": 2, "code": "02", "label": "Components & Styles", "shortLabel": "Components"},
    {"id": 3, "code": "03", "label": "Logic & State", "shortLabel": "Logic"},
    {"id": 4, "code": "04", "label": "Routes & Data", "shortLabel": "Routes"},
)

FAN_OUT_MODERATE_FILES = 4
FAN_OUT_HIGH_FILES = 6


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _is_non_empty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_safe_relative_path(path_value: Any) -> bool:
    if not _is_non_empty_str(path_value):
        return False
    cleaned = path_value.replace("\\", "/")
    if cleaned.startswith("/") or ":" in cleaned.split("/", 1)[0]:
        return False
    parts = [part for part in cleaned.split("/") if part]
    if not parts or any(part in (".", "..") for part in parts):
        return False
    return True


def _validate_bounds(bounds: Any, prefix: str) -> list[str]:
    if not isinstance(bounds, dict):
        return [f"{prefix}.bounds must be an object"]
    errors: list[str] = []
    for key in ("x", "y", "w", "h"):
        if key not in bounds or not _is_finite_number(bounds[key]):
            errors.append(f"{prefix}.bounds.{key} must be a finite number")
    if not errors and (bounds["w"] <= 0 or bounds["h"] <= 0):
        errors.append(f"{prefix}.bounds.w and h must be > 0")
    return errors


def _validate_ui_shell(ui_shell: Any) -> list[str]:
    if not isinstance(ui_shell, dict):
        return ["uiShell must be an object"]
    errors: list[str] = []
    if "brand" in ui_shell and ui_shell["brand"] is not None and not isinstance(ui_shell["brand"], str):
        errors.append("uiShell.brand must be a string")
    if "url" in ui_shell and ui_shell["url"] is not None and not isinstance(ui_shell["url"], str):
        errors.append("uiShell.url must be a string")
    if "defaultView" in ui_shell and ui_shell["defaultView"] is not None and not _is_non_empty_str(ui_shell["defaultView"]):
        errors.append("uiShell.defaultView must be a non-empty string")
    views = ui_shell.get("views")
    if views is not None:
        if not isinstance(views, list):
            errors.append("uiShell.views must be an array")
        else:
            seen_views: set[str] = set()
            for idx, v in enumerate(views):
                if not isinstance(v, dict) or not _is_non_empty_str(v.get("id")) or not _is_non_empty_str(v.get("label")):
                    errors.append(f"uiShell.views[{idx}] must have non-empty id and label")
                elif v["id"] in seen_views:
                    errors.append(f"Duplicate uiShell view id: {v['id']}")
                else:
                    seen_views.add(v["id"])
    return errors


def _validate_files(files: Any) -> list[str]:
    if not isinstance(files, list):
        return ["files must be an array"]
    errors: list[str] = []
    seen_paths: set[str] = set()
    for idx, entry in enumerate(files):
        prefix = f"files[{idx}]"
        if not isinstance(entry, dict):
            errors.append(f"{prefix} must be an object")
            continue

        path = entry.get("path")
        if not _is_safe_relative_path(path):
            errors.append(f"{prefix}.path must be a safe relative path")
        elif path in seen_paths:
            errors.append(f"Duplicate file path: {path}")
        else:
            seen_paths.add(path)

        folder = entry.get("folder")
        if not isinstance(folder, str) or (folder != "" and not _is_safe_relative_path(folder)):
            errors.append(f"{prefix}.folder must be empty string or a safe relative path")

        if entry.get("role") not in ALLOWED_FILE_ROLES:
            errors.append(f"{prefix}.role must be one of {ALLOWED_FILE_ROLES}")

        boundary = entry.get("boundary")
        if boundary is not None and boundary not in ALLOWED_BOUNDARIES:
            errors.append(f"{prefix}.boundary must be one of {ALLOWED_BOUNDARIES}")

        line_count = entry.get("lineCount")
        if not _is_strict_int(line_count) or line_count < 1:
            errors.append(f"{prefix}.lineCount must be an integer >= 1")

        if "imports" in entry and entry["imports"] is not None:
            imports = entry["imports"]
            if not isinstance(imports, list):
                errors.append(f"{prefix}.imports must be an array when present")
            else:
                for imp_idx, imp in enumerate(imports):
                    if not _is_safe_relative_path(imp):
                        errors.append(f"{prefix}.imports[{imp_idx}] must be a safe relative path")
    return errors


def validate_graph(graph: Any) -> list[str]:
    """Validate a CodeExplorerGraph dict and return a list of error strings."""
    if not isinstance(graph, dict):
        return ["Graph root must be a JSON object"]

    errors: list[str] = []

    if not _is_non_empty_str(graph.get("version")):
        errors.append("version must be a non-empty string")
    if not _is_non_empty_str(graph.get("projectName")):
        errors.append("projectName must be a non-empty string")

    viewport = graph.get("viewport")
    if viewport is not None:
        if not isinstance(viewport, dict):
            errors.append("viewport must be an object")
        else:
            for dim in ("width", "height"):
                val = viewport.get(dim)
                if not _is_finite_number(val) or val <= 0:
                    errors.append(f"viewport.{dim} must be a finite number > 0")

    if "uiShell" in graph and graph["uiShell"] is not None:
        errors.extend(_validate_ui_shell(graph["uiShell"]))

    nodes = graph.get("nodes")
    edges = graph.get("edges")
    if not isinstance(nodes, list):
        errors.append("nodes must be an array")
        return errors
    if not isinstance(edges, list):
        errors.append("edges must be an array")
        return errors

    seen_node_ids: set[str] = set()
    for idx, node in enumerate(nodes):
        prefix = f"nodes[{idx}]"
        if not isinstance(node, dict):
            errors.append(f"{prefix} must be an object")
            continue

        node_id = node.get("id")
        if not _is_non_empty_str(node_id):
            errors.append(f"{prefix}.id must be a non-empty string")
        elif node_id in seen_node_ids:
            errors.append(f"Duplicate node id: {node_id}")
        else:
            seen_node_ids.add(node_id)

        plane = node.get("plane")
        if not _is_strict_int(plane) or plane not in ALLOWED_PLANES:
            errors.append(f"{prefix}.plane must be an integer in {ALLOWED_PLANES}")

        if not _is_non_empty_str(node.get("kind")):
            errors.append(f"{prefix}.kind must be a non-empty string")
        if not _is_non_empty_str(node.get("label")):
            errors.append(f"{prefix}.label must be a non-empty string")
        if not _is_safe_relative_path(node.get("filePath")):
            errors.append(f"{prefix}.filePath must be a safe relative path")

        line_start = node.get("lineStart")
        line_end = node.get("lineEnd")
        if not _is_strict_int(line_start) or line_start < 1:
            errors.append(f"{prefix}.lineStart must be an integer >= 1")
        if not _is_strict_int(line_end) or (_is_strict_int(line_start) and line_end < line_start):
            errors.append(f"{prefix}.lineEnd must be an integer >= lineStart")

        if not isinstance(node.get("codeSnippet"), str):
            errors.append(f"{prefix}.codeSnippet must be a string")

        for opt_str in ("summary", "view"):
            val = node.get(opt_str)
            if val is not None and not isinstance(val, str):
                errors.append(f"{prefix}.{opt_str} must be a string when present")

        if "async" in node and node["async"] is not None and not isinstance(node["async"], bool):
            errors.append(f"{prefix}.async must be a boolean when present")

        boundary = node.get("boundary")
        if boundary is not None and boundary not in ALLOWED_BOUNDARIES:
            errors.append(f"{prefix}.boundary must be one of {ALLOWED_BOUNDARIES}")

        persistence = node.get("persistence")
        if persistence is not None and persistence not in ALLOWED_PERSISTENCE:
            errors.append(f"{prefix}.persistence must be one of {ALLOWED_PERSISTENCE}")

        if "uiMeta" in node and node["uiMeta"] is not None and not isinstance(node["uiMeta"], dict):
            errors.append(f"{prefix}.uiMeta must be an object when present")

        if "bounds" in node and node["bounds"] is not None:
            errors.extend(_validate_bounds(node["bounds"], prefix))

    seen_edge_ids: set[str] = set()
    for idx, edge in enumerate(edges):
        prefix = f"edges[{idx}]"
        if not isinstance(edge, dict):
            errors.append(f"{prefix} must be an object")
            continue

        edge_id = edge.get("id")
        if not _is_non_empty_str(edge_id):
            errors.append(f"{prefix}.id must be a non-empty string")
        elif edge_id in seen_edge_ids:
            errors.append(f"Duplicate edge id: {edge_id}")
        else:
            seen_edge_ids.add(edge_id)

        src = edge.get("from")
        dst = edge.get("to")
        if not isinstance(src, str) or src not in seen_node_ids:
            errors.append(f"{prefix}.from references unknown node id: {src!r}")
        if not isinstance(dst, str) or dst not in seen_node_ids:
            errors.append(f"{prefix}.to references unknown node id: {dst!r}")

        kind = edge.get("kind")
        if kind not in ALLOWED_EDGE_KINDS:
            errors.append(f"{prefix}.kind must be one of {ALLOWED_EDGE_KINDS}")

        if "order" in edge and edge["order"] is not None:
            if not _is_strict_int(edge["order"]) or edge["order"] < 1:
                errors.append(f"{prefix}.order must be an integer >= 1 when present")

        if "dataLabel" in edge and edge["dataLabel"] is not None and not isinstance(edge["dataLabel"], str):
            errors.append(f"{prefix}.dataLabel must be a string when present")

        if "async" in edge and edge["async"] is not None and not isinstance(edge["async"], bool):
            errors.append(f"{prefix}.async must be a boolean when present")

    if "files" in graph and graph["files"] is not None:
        errors.extend(_validate_files(graph["files"]))

    return errors


def _edge_sort_key(edge: dict[str, Any]) -> tuple[int, str]:
    order = edge.get("order")
    return (order if isinstance(order, int) and not isinstance(order, bool) else 9999, edge["id"])


def compute_focus_subgraph(graph: dict[str, Any], focus_id: str) -> dict[str, Any]:
    """Compute cycle-safe upstream & downstream connected nodes, edges, and ordered causal steps."""
    node_map = {n["id"]: n for n in graph.get("nodes", [])}
    if focus_id not in node_map:
        return {
            "focusId": focus_id,
            "nodeIds": set(),
            "edgeIds": set(),
            "edgeHops": {},
            "upstreamIds": set(),
            "downstreamIds": set(),
            "directUpstreamEdges": [],
            "orderedDownstreamSteps": [],
        }

    outgoing: dict[str, list[dict[str, Any]]] = {nid: [] for nid in node_map}
    incoming: dict[str, list[dict[str, Any]]] = {nid: [] for nid in node_map}
    for edge in graph.get("edges", []):
        src = edge.get("from")
        dst = edge.get("to")
        if src in outgoing and dst in incoming:
            outgoing[src].append(edge)
            incoming[dst].append(edge)

    for nid in node_map:
        outgoing[nid].sort(key=_edge_sort_key)
        incoming[nid].sort(key=_edge_sort_key)

    downstream_ids: set[str] = set()
    downstream_edges: set[str] = set()
    edge_hops: dict[str, int] = {}
    ordered_steps: list[dict[str, Any]] = []
    queue: deque[tuple[str, int]] = deque([(focus_id, 0)])
    visited_down: set[str] = {focus_id}
    seen_step_edges: set[str] = set()

    while queue:
        curr, hop = queue.popleft()
        for edge in outgoing[curr]:
            downstream_edges.add(edge["id"])
            next_hop = hop + 1
            if edge["id"] not in edge_hops or next_hop < edge_hops[edge["id"]]:
                edge_hops[edge["id"]] = next_hop
            nxt = edge["to"]
            if edge["id"] not in seen_step_edges:
                seen_step_edges.add(edge["id"])
                ordered_steps.append(
                    {
                        "hop": next_hop,
                        "edgeId": edge["id"],
                        "from": curr,
                        "to": nxt,
                        "kind": edge["kind"],
                        "order": edge.get("order"),
                        "dataLabel": edge.get("dataLabel"),
                        "async": bool(edge.get("async") or edge["kind"] == "fetches"),
                    }
                )
            if nxt != focus_id:
                downstream_ids.add(nxt)
            if nxt not in visited_down:
                visited_down.add(nxt)
                queue.append((nxt, next_hop))

    upstream_ids: set[str] = set()
    upstream_edges: set[str] = set()
    up_queue: deque[tuple[str, int]] = deque([(focus_id, 0)])
    visited_up: set[str] = {focus_id}
    while up_queue:
        curr, hop = up_queue.popleft()
        for edge in incoming[curr]:
            upstream_edges.add(edge["id"])
            next_hop = hop + 1
            if edge["id"] not in edge_hops or next_hop < edge_hops[edge["id"]]:
                edge_hops[edge["id"]] = next_hop
            prev = edge["from"]
            if prev != focus_id:
                upstream_ids.add(prev)
            if prev not in visited_up:
                visited_up.add(prev)
                up_queue.append((prev, next_hop))

    node_ids = {focus_id} | downstream_ids | upstream_ids
    edge_ids = downstream_edges | upstream_edges
    return {
        "focusId": focus_id,
        "nodeIds": node_ids,
        "edgeIds": edge_ids,
        "edgeHops": edge_hops,
        "upstreamIds": upstream_ids,
        "downstreamIds": downstream_ids,
        "directUpstreamEdges": list(incoming[focus_id]),
        "orderedDownstreamSteps": ordered_steps,
    }


def compute_file_focus_subgraph(graph: dict[str, Any], file_path: str) -> dict[str, Any]:
    """Compute union focus subgraph and file-level blast radius across a file's code symbols."""
    nodes = graph.get("nodes", [])
    node_map = {n["id"]: n for n in nodes}
    file_nodes = [n for n in nodes if n.get("filePath") == file_path and n.get("plane") != 1]
    if not file_nodes:
        file_nodes = [n for n in nodes if n.get("filePath") == file_path]
    file_node_ids = {n["id"] for n in file_nodes}

    if not file_node_ids:
        return {
            "filePath": file_path,
            "fileNodeIds": set(),
            "nodeIds": set(),
            "edgeIds": set(),
            "edgeHops": {},
            "upstreamIds": set(),
            "downstreamIds": set(),
            "upstreamUiIds": set(),
            "touchedFiles": 0,
            "files": [],
            "isOrphan": False,
            "severity": "low",
        }

    node_ids: set[str] = set()
    edge_ids: set[str] = set()
    edge_hops: dict[str, int] = {}
    upstream_ids: set[str] = set()
    downstream_ids: set[str] = set()

    for fid in file_node_ids:
        sub = compute_focus_subgraph(graph, fid)
        node_ids |= sub["nodeIds"]
        edge_ids |= sub["edgeIds"]
        upstream_ids |= sub["upstreamIds"]
        downstream_ids |= sub["downstreamIds"]
        for eid, hop in sub["edgeHops"].items():
            if eid not in edge_hops or hop < edge_hops[eid]:
                edge_hops[eid] = hop

    upstream_ids -= file_node_ids
    downstream_ids -= file_node_ids
    upstream_ui_ids = {nid for nid in upstream_ids if nid in node_map and node_map[nid].get("plane") == 1}
    files = sorted({node_map[nid]["filePath"] for nid in (file_node_ids | downstream_ids) if nid in node_map})
    touched_files = len(files)
    is_orphan = len(edge_ids) == 0

    if touched_files >= FAN_OUT_HIGH_FILES:
        severity = "high"
    elif touched_files >= FAN_OUT_MODERATE_FILES:
        severity = "moderate"
    else:
        severity = "low"

    return {
        "filePath": file_path,
        "fileNodeIds": file_node_ids,
        "nodeIds": node_ids,
        "edgeIds": edge_ids,
        "edgeHops": edge_hops,
        "upstreamIds": upstream_ids,
        "downstreamIds": downstream_ids,
        "upstreamUiIds": upstream_ui_ids,
        "touchedFiles": touched_files,
        "files": files,
        "isOrphan": is_orphan,
        "severity": severity,
    }


def compute_fan_out(graph: dict[str, Any], focus_id: str) -> dict[str, Any]:
    """Compute coupling, outbound side effects, inbound blast radius, and orphan status."""
    node_map = {n["id"]: n for n in graph.get("nodes", [])}
    sub = compute_focus_subgraph(graph, focus_id)
    node_ids: set[str] = sub["nodeIds"]
    if not node_ids:
        return {
            "touchedNodes": 0,
            "touchedFiles": 0,
            "files": [],
            "allFilesCount": 0,
            "upstreamCount": 0,
            "downstreamCount": 0,
            "writeCount": 0,
            "ioCount": 0,
            "isOrphan": False,
            "severity": "low",
        }

    downstream_nodes = {focus_id} | sub["downstreamIds"]
    files = sorted({node_map[nid]["filePath"] for nid in downstream_nodes if nid in node_map})
    all_files = sorted({node_map[nid]["filePath"] for nid in node_ids if nid in node_map})
    touched_nodes = max(0, len(downstream_nodes) - 1)
    touched_files = len(files)
    steps = sub["orderedDownstreamSteps"]
    write_count = sum(1 for s in steps if s["kind"] == "mutates")
    io_count = sum(1 for s in steps if s["kind"] == "fetches")
    is_orphan = len(sub["edgeIds"]) == 0

    if touched_files >= FAN_OUT_HIGH_FILES:
        severity = "high"
    elif touched_files >= FAN_OUT_MODERATE_FILES:
        severity = "moderate"
    else:
        severity = "low"

    return {
        "touchedNodes": touched_nodes,
        "touchedFiles": touched_files,
        "files": files,
        "allFilesCount": len(all_files),
        "upstreamCount": len(sub["upstreamIds"]),
        "downstreamCount": len(sub["downstreamIds"]),
        "writeCount": write_count,
        "ioCount": io_count,
        "isOrphan": is_orphan,
        "severity": severity,
    }


def summarize_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """Return compact summary statistics for a validated graph."""
    plane_counts = {str(p): 0 for p in ALLOWED_PLANES}
    files: set[str] = set()
    high_fan_out_ids: list[str] = []
    orphan_ids: list[str] = []

    for node in graph.get("nodes", []):
        plane_counts[str(node["plane"])] += 1
        files.add(node["filePath"])
        fan = compute_fan_out(graph, node["id"])
        if fan["severity"] == "high":
            high_fan_out_ids.append(node["id"])
        if fan["isOrphan"]:
            orphan_ids.append(node["id"])

    return {
        "projectName": graph.get("projectName", ""),
        "version": graph.get("version", ""),
        "nodeCount": len(graph.get("nodes", [])),
        "edgeCount": len(graph.get("edges", [])),
        "fileCount": len(files),
        "planeCounts": plane_counts,
        "highFanOutNodeIds": high_fan_out_ids,
        "orphanNodeIds": orphan_ids,
    }
