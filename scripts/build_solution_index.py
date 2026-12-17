#!/usr/bin/env python3
"""
CodeExplorer — Zero-Dependency Solution Memory Indexer
Copied from SoftwarePrinter templates/build_solution_index.py.

Usage:
    python3 scripts/build_solution_index.py [solutions_dir]
    python3 scripts/build_solution_index.py --check [solutions_dir]
"""

from __future__ import annotations

import pathlib
import re
import sys

TITLE_RE = re.compile(r"^#\s+(.+?)\s*$")
FIELD_RE = re.compile(r"^-\s+\*\*([^*]+)\*\*:\s*(.+?)\s*$")

IGNORED_FILES = {"README.md", "INDEX.md"}


def parse_note(path: pathlib.Path) -> dict[str, str]:
    text = path.read_text(encoding="utf-8", errors="replace")
    title = path.stem.replace("-", " ").replace("_", " ").title()
    fields: dict[str, str] = {}

    for line in text.splitlines():
        if not fields and TITLE_RE.match(line):
            title = TITLE_RE.match(line).group(1).strip()  # type: ignore[union-attr]
            continue
        m = FIELD_RE.match(line)
        if m:
            key = m.group(1).strip().lower()
            val = m.group(2).strip()
            fields[key] = val

    status_raw = fields.get("status", "active").lower()
    status = "superseded" if status_raw.startswith("superseded") else "active"
    return {
        "file": path.name,
        "title": title,
        "area": fields.get("area", "General"),
        "trigger": fields.get("trigger", "—"),
        "date": fields.get("date established", "—"),
        "confidence": fields.get("confidence", "—").split("—", 1)[0].strip(),
        "status": status,
        "status_raw": fields.get("status", "active"),
    }


def escape_cell(value: str) -> str:
    return value.replace("|", "\\|").strip()


def render_index(notes: list[dict[str, str]]) -> str:
    active = [n for n in notes if n["status"] == "active"]
    superseded = [n for n in notes if n["status"] != "active"]

    lines = [
        "# Solutions Index (`docs/solutions/INDEX.md`)",
        "",
        "> **Auto-generated** by `scripts/build_solution_index.py`. Scan this file at session start instead of opening every note.",
        "",
        "## Active Solutions",
        "",
    ]

    if not active:
        lines.append("*No active solution notes yet.*")
    else:
        lines.extend(
            [
                "| Solution | Area | Trigger / When to Load | Date | Confidence |",
                "| :--- | :--- | :--- | :--- | :--- |",
            ]
        )
        for n in active:
            link = f"[{escape_cell(n['title'])}]({n['file']})"
            lines.append(
                f"| {link} | {escape_cell(n['area'])} | {escape_cell(n['trigger'])} | "
                f"{escape_cell(n['date'])} | {escape_cell(n['confidence'])} |"
            )

    if superseded:
        lines.extend(
            [
                "",
                "## Superseded Solutions (Historical Reference)",
                "",
                "| Solution | Area | Status | Date |",
                "| :--- | :--- | :--- | :--- |",
            ]
        )
        for n in superseded:
            link = f"[{escape_cell(n['title'])}]({n['file']})"
            lines.append(
                f"| {link} | {escape_cell(n['area'])} | {escape_cell(n['status_raw'])} | "
                f"{escape_cell(n['date'])} |"
            )

    lines.append("")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    check_only = False
    args = [a for a in argv[1:] if a != "--check"]
    if "--check" in argv[1:]:
        check_only = True

    solutions_dir = (
        pathlib.Path(args[0]).resolve()
        if args
        else (pathlib.Path.cwd() / "docs" / "solutions").resolve()
    )
    if not solutions_dir.is_dir():
        print(f"Error: solutions directory not found: {solutions_dir}", file=sys.stderr)
        return 2

    note_paths = sorted(
        p for p in solutions_dir.glob("*.md") if p.name not in IGNORED_FILES
    )
    notes = [parse_note(p) for p in note_paths]
    rendered = render_index(notes)
    index_path = solutions_dir / "INDEX.md"

    if check_only:
        if not index_path.is_file():
            print(f"[Index] Missing {index_path}; run build_solution_index.py")
            return 1
        current = index_path.read_text(encoding="utf-8")
        if current != rendered:
            print(f"[Index] {index_path} is out of date; run build_solution_index.py")
            return 1
        print(f"Solution index up to date ({len(notes)} note(s)).")
        return 0

    index_path.write_text(rendered, encoding="utf-8")
    print(f"Wrote {index_path} ({len(notes)} note(s)).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
