"""CLI entry point for `python3 -m code_explorer` (analyze & serve)."""

from __future__ import annotations

import argparse
import json
import pathlib
import sys

from code_explorer.analyzer import FetchError, analyze_source


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="code-explorer",
        description="CodeExplorer — Static AST Analyzer & 2.5D Codebase Viewer CLI.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    an = sub.add_parser(
        "analyze",
        help="Analyze a local directory or public GitHub repo into code-explorer.graph.json",
    )
    an.add_argument(
        "source",
        help="Local folder path or GitHub repo (e.g. https://github.com/mile357/heyJournal or owner/repo)",
    )
    an.add_argument(
        "-o",
        "--output",
        default="code-explorer.graph.json",
        help="Output JSON file path (default: code-explorer.graph.json)",
    )
    an.add_argument("--ref", default=None, help="Optional Git branch, tag, or commit SHA")
    an.add_argument("--name", default=None, help="Optional custom project name")
    an.add_argument(
        "--stdout",
        action="store_true",
        help="Print JSON graph to stdout instead of writing a file",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    if args.command == "analyze":
        try:
            graph, meta = analyze_source(args.source, ref=args.ref, project_name=args.name)
        except (FetchError, ValueError) as exc:
            print(f"Error: {exc}", file=sys.stderr)
            return 1

        serialized = json.dumps(graph, indent=2, ensure_ascii=False) + "\n"
        if args.stdout:
            sys.stdout.write(serialized)
            return 0

        out_path = pathlib.Path(args.output).resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(serialized, encoding="utf-8")
        print(
            f"Analyzed {meta['source']} -> {out_path} "
            f"({meta['filesScanned']} files, {meta['nodeCount']} nodes, {meta['edgeCount']} edges)"
        )
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
