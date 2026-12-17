#!/usr/bin/env python3
"""CodeExplorer local server CLI entry point (zero third-party dependencies)."""

from __future__ import annotations

import argparse
import os
import pathlib
import sys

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
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    graph_path = pathlib.Path(args.graph).resolve() if args.graph else None
    server = create_server(host=args.host, port=args.port, graph_path=graph_path)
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
