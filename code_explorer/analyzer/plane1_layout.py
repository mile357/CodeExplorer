"""Deterministic 1200x720 Plane 1 UI wireframe box layout for analyzed repos.

Places header controls in the topbar band, supports both combined `nav` widgets
and individual per-entry `tab` nodes (auto-promoting to a full-width pivot row
when crowded), and packs per-view forms, cards, and action buttons cleanly.
"""

from __future__ import annotations

from typing import Any

VIEWPORT_W = 1200
VIEWPORT_H = 720


def assign_plane1_bounds(p1_nodes: list[dict[str, Any]], views: list[dict[str, str]]) -> None:
    """Mutate Plane 1 nodes in-place with clean, non-overlapping 1200x720 bounds."""
    if not p1_nodes:
        return

    nav_nodes = [n for n in p1_nodes if n.get("uiMeta", {}).get("widget") == "nav"]
    tab_nodes = [n for n in p1_nodes if n.get("uiMeta", {}).get("widget") == "tab"]
    shared_actions = [
        n
        for n in p1_nodes
        if n.get("view") == "shared"
        and n.get("uiMeta", {}).get("widget") not in ("nav", "tab")
    ]

    # Decide whether tabs fit inline in topbar or deserve their own clean full-width pivot row
    use_second_row_tabs = bool(tab_nodes) and (len(tab_nodes) + len(shared_actions) >= 5)
    body_start_y = 248 if use_second_row_tabs else 192

    # 1. Topbar row (y=78, h=62): brand occupies x=80..300
    if nav_nodes:
        nav = nav_nodes[0]
        tab_count = len(nav.get("uiMeta", {}).get("tabs") or [])
        nav_w = min(460, max(240, tab_count * 110))
        nav["bounds"] = {"x": 310, "y": 78, "w": nav_w, "h": 62}
        right_start = 310 + nav_w + 24
    elif tab_nodes and not use_second_row_tabs:
        gap = 10
        count = len(tab_nodes)
        tab_w = min(136, max(96, int((440 - gap * (count - 1)) / count)))
        x_cur = 310
        for tab in tab_nodes:
            tab["bounds"] = {"x": x_cur, "y": 78, "w": tab_w, "h": 62}
            x_cur += tab_w + gap
        right_start = x_cur + 16
    else:
        right_start = 340

    if shared_actions:
        avail_w = max(240, 1110 - right_start)
        gap = 12
        count = len(shared_actions)
        btn_w = min(260, max(126, int((avail_w - gap * (count - 1)) / count)))
        total_w = count * btn_w + gap * (count - 1)
        x_cursor = 1110 - total_w
        for node in shared_actions:
            node["bounds"] = {"x": x_cursor, "y": 78, "w": btn_w, "h": 62}
            x_cursor += btn_w + gap

    # 2. Dedicated full-width pivot tab bar right below header when crowded (e.g. heyJournal)
    if use_second_row_tabs:
        gap = 16
        count = len(tab_nodes)
        tab_w = int((1012 - gap * (count - 1)) / count)
        x_cur = 94
        for tab in tab_nodes:
            tab["bounds"] = {"x": x_cur, "y": 172, "w": tab_w, "h": 56}
            x_cur += tab_w + gap

    # 3. Group non-shared nodes by view
    by_view: dict[str, list[dict[str, Any]]] = {}
    view_order = [v["id"] for v in views] or ["main"]
    header_set = set(id(n) for n in nav_nodes + tab_nodes + shared_actions)
    for node in p1_nodes:
        if id(node) in header_set:
            continue
        vid = node.get("view") or view_order[0]
        by_view.setdefault(vid, []).append(node)

    for nodes in by_view.values():
        _layout_single_view(nodes, start_y=body_start_y)


def _layout_single_view(nodes: list[dict[str, Any]], *, start_y: int = 192) -> None:
    """Arrange widgets inside a single view canvas area (x=94..1106, y=start_y..660)."""
    forms = [n for n in nodes if n.get("uiMeta", {}).get("widget") == "input-action"]
    cards = [
        n
        for n in nodes
        if n.get("uiMeta", {}).get("widget") in ("card-action", "status-card", "chart-card")
    ]
    buttons = [n for n in nodes if n not in forms and n not in cards]

    y = start_y
    for form in forms:
        form["bounds"] = {"x": 94, "y": y, "w": 1012, "h": 76}
        y += 96

    if cards:
        if len(cards) <= 2 and not buttons:
            card_h = min(190, max(116, int((630 - y) / max(1, len(cards))) - 18))
            for card in cards:
                card["bounds"] = {"x": 94, "y": y, "w": 1012, "h": card_h}
                y += card_h + 22
        else:
            cols = 2 if len(cards) >= 2 else 1
            gap_x = 24
            card_w = int((1012 - gap_x * (cols - 1)) / cols)
            rows = (len(cards) + cols - 1) // cols
            avail_h = max(136, (540 if buttons else 640) - y)
            card_h = min(168, max(106, int((avail_h - 18 * (rows - 1)) / rows)))
            for idx, card in enumerate(cards):
                c = idx % cols
                r = idx // cols
                card["bounds"] = {
                    "x": 94 + c * (card_w + gap_x),
                    "y": y + r * (card_h + 18),
                    "w": card_w,
                    "h": card_h,
                }
            y += rows * (card_h + 18) + 12

    if buttons:
        cols = min(3, len(buttons))
        gap_x = 22
        gap_y = 20
        btn_w = min(320, int((1012 - gap_x * (cols - 1)) / cols))
        btn_h = 68
        rows = (len(buttons) + cols - 1) // cols
        btn_start_y = min(y + 12, max(start_y + 4, 650 - rows * (btn_h + gap_y)))
        for idx, btn in enumerate(buttons):
            c = idx % cols
            r = idx // cols
            row_count = min(cols, len(buttons) - r * cols)
            row_w = row_count * btn_w + (row_count - 1) * gap_x
            row_start_x = 94 + int((1012 - row_w) / 2) if row_count < cols else 94
            btn["bounds"] = {
                "x": row_start_x + c * (btn_w + gap_x),
                "y": btn_start_y + r * (btn_h + gap_y),
                "w": btn_w,
                "h": btn_h,
            }
