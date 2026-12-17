"""Zero-dependency HTTP server for CodeExplorer.

Serves the 2.5D viewer (`/`), bundled demo app (`/demo/`), and local JSON APIs
(`/api/health`, `/api/graph`, `/api/validate`) with strict CSP, no-store APIs,
Origin validation, and path containment.
"""

from __future__ import annotations

import json
import mimetypes
import pathlib
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from code_explorer import __version__
from code_explorer.analyzer import FetchError, analyze_source
from code_explorer.schema import summarize_graph, validate_graph

STRICT_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'self'"
)

MAX_JSON_BODY_BYTES = 2 * 1024 * 1024  # 2 MiB

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


class CodeExplorerServer(ThreadingHTTPServer):
    """Threading HTTP server carrying resolved root directories and graph path."""

    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        project_root: pathlib.Path,
        graph_path: pathlib.Path | None = None,
        initial_graph: dict[str, Any] | None = None,
    ) -> None:
        self.project_root = project_root.resolve()
        self.public_dir = (self.project_root / "public").resolve()
        self.demo_dir = (self.project_root / "examples" / "demo-app").resolve()
        self.graph_path = (
            graph_path.resolve()
            if graph_path is not None
            else (self.project_root / "data" / "demo-graph.json").resolve()
        )
        self.initial_graph = initial_graph
        super().__init__(server_address, CodeExplorerHandler)


class CodeExplorerHandler(BaseHTTPRequestHandler):
    """Strict, self-contained request handler with zero directory listings."""

    server: CodeExplorerServer

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Keep server output concise; silence during tests when server.quiet is set.
        if getattr(self.server, "quiet", False):
            return
        super().log_message(format, *args)

    def _send_security_headers(self) -> None:
        self.send_header("Content-Security-Policy", STRICT_CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_security_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _send_bytes(self, status: int, content_type: str, data: bytes, cache_control: str) -> None:
        self.send_response(status)
        self._send_security_headers()
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", cache_control)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _safe_static_file(self, base_dir: pathlib.Path, rel_path: str) -> pathlib.Path | None:
        decoded = urllib.parse.unquote(rel_path)
        if "\x00" in decoded or "\\" in decoded:
            return None
        clean = decoded.lstrip("/")
        if not clean:
            clean = "index.html"
        candidate = (base_dir / clean).resolve()
        try:
            candidate.relative_to(base_dir)
        except ValueError:
            return None
        if not candidate.is_file():
            return None
        return candidate

    def _serve_file(self, path: pathlib.Path) -> None:
        ctype = CONTENT_TYPES.get(
            path.suffix.lower(),
            mimetypes.guess_type(str(path))[0] or "application/octet-stream",
        )
        data = path.read_bytes()
        cache_control = "no-cache" if path.suffix.lower() == ".html" else "public, max-age=300"
        self._send_bytes(HTTPStatus.OK, ctype, data, cache_control)

    def _origin_is_allowed(self) -> bool:
        headers = getattr(self, "headers", None)
        if headers is None:
            return False
        origin = headers.get("Origin")
        if origin is None:
            return True
        origin_clean = origin.strip()
        if not origin_clean or origin_clean.lower() == "null":
            return False
        parsed = urllib.parse.urlparse(origin_clean)
        host_header = (headers.get("Host") or "").strip().lower()
        if not parsed.scheme or not parsed.netloc:
            return False
        if parsed.scheme not in ("http", "https"):
            return False
        if host_header and parsed.netloc.lower() == host_header:
            return True
        return parsed.hostname in ("127.0.0.1", "localhost", "::1")

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        route = parsed.path

        if route == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {"ok": True, "app": "CodeExplorer", "version": __version__},
            )
            return

        if route == "/api/graph":
            self._handle_get_graph()
            return

        if route == "/demo":
            self.send_response(HTTPStatus.FOUND)
            self._send_security_headers()
            self.send_header("Location", "/demo/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if route.startswith("/demo/"):
            sub = route[len("/demo/") :]
            target = self._safe_static_file(self.server.demo_dir, sub)
            if target is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Demo asset not found"})
                return
            self._serve_file(target)
            return

        if route.startswith("/api/"):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "API endpoint not found"})
            return

        target = self._safe_static_file(self.server.public_dir, route)
        if target is None:
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Asset not found"})
            return
        self._serve_file(target)

    def _handle_get_graph(self) -> None:
        if self.server.initial_graph is not None:
            self._send_json(HTTPStatus.OK, self.server.initial_graph)
            return
        graph_path = self.server.graph_path
        if not graph_path.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Configured graph file not found"})
            return
        try:
            payload = json.loads(graph_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": "Configured graph file is unreadable or malformed JSON"},
            )
            return

        errors = validate_graph(payload)
        if errors:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": "Configured graph failed schema validation", "details": errors[:5]},
            )
            return

        self._send_json(HTTPStatus.OK, payload)

    def _read_json_body(self) -> dict[str, Any] | None:
        if not self._origin_is_allowed():
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Cross-origin or null origin rejected"})
            return None

        ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if ctype != "application/json":
            self._send_json(
                HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
                {"error": "Content-Type must be application/json"},
            )
            return None

        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return None

        if length <= 0:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty request body"})
            return None
        if length > MAX_JSON_BODY_BYTES:
            self._send_json(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {"error": "Graph payload exceeds 2 MiB limit"},
            )
            return None

        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Malformed JSON payload"})
            return None
        if not isinstance(payload, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "JSON body must be an object"})
            return None
        return payload

    def _handle_post_analyze(self, payload: dict[str, Any]) -> None:
        source = payload.get("source")
        ref = payload.get("ref")
        if not isinstance(source, str) or not source.strip():
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "Field 'source' must be a non-empty GitHub URL or folder path"},
            )
            return
        if ref is not None and not isinstance(ref, str):
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Field 'ref' must be a string"})
            return

        cleaned = source.strip()
        if cleaned.lower() == "demo":
            demo_graph_path = (self.server.project_root / "data" / "demo-graph.json").resolve()
            try:
                graph = json.loads(demo_graph_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                self._send_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {"ok": False, "error": "Bundled demo graph could not be loaded"},
                )
                return
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "graph": graph,
                    "summary": summarize_graph(graph),
                    "meta": {
                        "sourceType": "demo",
                        "source": "PulseDeck (demo-app)",
                        "nodeCount": len(graph.get("nodes", [])),
                        "edgeCount": len(graph.get("edges", [])),
                    },
                },
            )
            return

        try:
            graph, meta = analyze_source(cleaned, ref=ref)
        except (FetchError, ValueError) as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return
        except Exception:
            self._send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"ok": False, "error": "Unexpected error while analyzing repository"},
            )
            return

        self._send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "graph": graph,
                "summary": summarize_graph(graph),
                "meta": meta,
            },
        )

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path not in ("/api/validate", "/api/analyze"):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "API endpoint not found"})
            return

        payload = self._read_json_body()
        if payload is None:
            return

        if parsed.path == "/api/analyze":
            self._handle_post_analyze(payload)
            return

        errors = validate_graph(payload)
        if errors:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "errors": errors})
            return

        self._send_json(HTTPStatus.OK, {"ok": True, "summary": summarize_graph(payload)})

    def do_PUT(self) -> None:
        self._send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed"})

    def do_DELETE(self) -> None:
        self._send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed"})


def create_server(
    host: str = "127.0.0.1",
    port: int = 4173,
    project_root: pathlib.Path | None = None,
    graph_path: pathlib.Path | None = None,
    initial_graph: dict[str, Any] | None = None,
    quiet: bool = False,
) -> CodeExplorerServer:
    root = project_root if project_root is not None else pathlib.Path(__file__).resolve().parent.parent
    srv = CodeExplorerServer(
        (host, port),
        project_root=root,
        graph_path=graph_path,
        initial_graph=initial_graph,
    )
    srv.quiet = quiet  # type: ignore[attr-defined]
    return srv
