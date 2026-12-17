"""Pure Python AST backend route extractor (http.server, Flask, FastAPI).

Uses Python's built-in `ast` module — never executes untrusted repo code.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass


@dataclass
class BackendEndpoint:
    method: str
    path: str
    file_path: str
    line_start: int
    line_end: int
    handler_name: str
    persistence: str = "remote"


HTTP_METHOD_MAP = {
    "do_GET": "GET",
    "do_POST": "POST",
    "do_PUT": "PUT",
    "do_PATCH": "PATCH",
    "do_DELETE": "DELETE",
}


def _extract_string_constant(node: ast.AST) -> str | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def _extract_route_from_test(test: ast.AST) -> str | None:
    # path == "/api/entries" or route == "/api/graph"
    if isinstance(test, ast.Compare):
        for comp in test.comparators:
            val = _extract_string_constant(comp)
            if val and val.startswith("/api/"):
                return val
    # path.startswith("/api/entries/")
    if isinstance(test, ast.Call) and isinstance(test.func, ast.Attribute):
        if test.func.attr == "startswith" and test.args:
            val = _extract_string_constant(test.args[0])
            if val and val.startswith("/api/") and val != "/api/":
                return val.rstrip("/") + "/:id" if val.endswith("/") else val
    # Compound boolean: `if path == "/api/x" and ...`
    if isinstance(test, ast.BoolOp):
        for val in test.values:
            found = _extract_route_from_test(val)
            if found:
                return found
    return None


def _extract_handler_call(stmts: list[ast.stmt]) -> str | None:
    for stmt in stmts[:4]:
        for node in ast.walk(stmt):
            if isinstance(node, ast.Call):
                if isinstance(node.func, ast.Attribute):
                    if node.func.attr.startswith(("_handle", "handle", "api_")):
                        return node.func.attr
                elif isinstance(node.func, ast.Name):
                    if node.func.id.startswith(("_handle", "handle", "api_")):
                        return node.func.id
    return None


def parse_python_backend(file_path: str, text: str) -> list[BackendEndpoint]:
    """Extract `/api/*` endpoints from a Python server module via stdlib `ast`."""
    try:
        tree = ast.parse(text, filename=file_path)
    except SyntaxError:
        return []

    endpoints: list[BackendEndpoint] = []
    seen: set[tuple[str, str]] = set()
    has_db = any(tok in text for tok in ("sqlite3", "psycopg", "sqlalchemy", "DB_PATH", ".db"))
    persistence = "remote" if has_db else "remote"

    for node in ast.walk(tree):
        # 1. http.server Handler methods (do_GET / do_POST / do_PUT / do_DELETE)
        if isinstance(node, ast.FunctionDef) and node.name in HTTP_METHOD_MAP:
            method = HTTP_METHOD_MAP[node.name]
            for sub in ast.walk(node):
                if isinstance(sub, ast.If):
                    route = _extract_route_from_test(sub.test)
                    if route and (method, route) not in seen:
                        seen.add((method, route))
                        handler = _extract_handler_call(sub.body) or node.name
                        line_start = getattr(sub, "lineno", node.lineno)
                        line_end = getattr(sub, "end_lineno", line_start + 3) or (line_start + 3)
                        endpoints.append(
                            BackendEndpoint(
                                method=method,
                                path=route,
                                file_path=file_path,
                                line_start=line_start,
                                line_end=min(line_end, line_start + 10),
                                handler_name=handler,
                                persistence=persistence,
                            )
                        )

        # 2. Flask / FastAPI decorator routes (@app.get("/api/..."), @app.route(...))
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.decorator_list:
            for dec in node.decorator_list:
                if not isinstance(dec, ast.Call) or not isinstance(dec.func, ast.Attribute):
                    continue
                attr = dec.func.attr.lower()
                if attr not in ("route", "get", "post", "put", "patch", "delete"):
                    continue
                if not dec.args:
                    continue
                route = _extract_string_constant(dec.args[0])
                if not route or not route.startswith("/"):
                    continue
                methods = [attr.upper()] if attr != "route" else ["GET"]
                for kw in dec.keywords:
                    if kw.arg == "methods" and isinstance(kw.value, (ast.List, ast.Tuple)):
                        parsed_m = [
                            _extract_string_constant(e).upper()
                            for e in kw.value.elts
                            if _extract_string_constant(e)
                        ]
                        if parsed_m:
                            methods = parsed_m
                for method in methods:
                    if (method, route) not in seen:
                        seen.add((method, route))
                        line_start = getattr(dec, "lineno", node.lineno)
                        line_end = getattr(node, "end_lineno", line_start + 8) or (line_start + 8)
                        endpoints.append(
                            BackendEndpoint(
                                method=method,
                                path=route,
                                file_path=file_path,
                                line_start=line_start,
                                line_end=min(line_end, line_start + 12),
                                handler_name=node.name,
                                persistence=persistence,
                            )
                        )

    return endpoints
