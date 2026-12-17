#!/usr/bin/env python3
"""CodeExplorer local server CLI entry point (zero third-party dependencies)."""

from __future__ import annotations

import argparse
import os
import pathlib
import sys

from code_explorer.analyzer import FetchError, analyze_source
from code_explorer.server_app import create_server


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the local CodeExplorer 2.5D viewer server."
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("CODE_EXPLORER_HOST", "127.0.0.1"),
        help="Bind host (default: 127.0.0.1 loopback)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("CODE_EXPLORER_PORT", "4173")),
        help="Bind port (default: 4173)",
    )
    parser.add_argument(
        "--graph",
        default=os.environ.get("CODE_EXPLORER_GRAPH"),
        help="Path to a code-explorer.graph.json file (default: data/demo-graph.json)",
    )
    parser.add_argument(
        "--project",
        default=os.environ.get("CODE_EXPLORER_PROJECT"),
        help="Analyze a local folder or GitHub repo URL on startup and serve it",
    )
    parser.add_argument(
        "--ref",
        default=None,
        help="Optional Git branch/tag when using --project with a GitHub repo",
    )
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    graph_path = pathlib.Path(args.graph).resolve() if args.graph else None
    initial_graph = None
    if args.project:
        try:
            initial_graph, meta = analyze_source(args.project, ref=args.ref)
            print(
                f"Analyzed {meta['source']} "
                f"({meta['filesScanned']} files, {meta['nodeCount']} nodes, {meta['edgeCount']} edges)"
            )
        except (FetchError, ValueError) as exc:
            print(f"Error analyzing project: {exc}", file=sys.stderr)
            return 1

    server = create_server(
        host=args.host,
        port=args.port,
        graph_path=graph_path,
        initial_graph=initial_graph,
    )
    actual_host, actual_port = server.server_address[:2]
    print(f"CodeExplorer running at http://{actual_host}:{actual_port}/")
    print(f"Bundled Demo App at    http://{actual_host}:{actual_port}/demo/")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping CodeExplorer server.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
