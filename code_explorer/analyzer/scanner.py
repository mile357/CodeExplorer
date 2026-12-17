"""Repository file discovery and noise filtering for CodeExplorer static analysis.

Zero third-party dependencies. Walks a project directory safely (never following
symlinks outside the root) and classifies source files for HTML, CSS, JS/TS/JSX/TSX,
and backend route analyzers.
"""

from __future__ import annotations

import json
import pathlib
import re
from dataclasses import dataclass, field

SKIP_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        ".hg",
        ".svn",
        "node_modules",
        "bower_components",
        "dist",
        "build",
        "out",
        ".next",
        ".nuxt",
        ".svelte-kit",
        ".vercel",
        ".cache",
        ".venv",
        "venv",
        "env",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        "coverage",
        "tests",
        "__tests__",
        "test",
        "spec",
        "e2e",
        "docs",
        "scripts",
        "vendor",
        "third_party",
        "fixtures",
        "migrations",
        "quizzes",
        "data",
    }
)

SKIP_FILE_NAMES: frozenset[str] = frozenset(
    {
        "sw.js",
        "service-worker.js",
        "vite.config.js",
        "vite.config.ts",
        "vitest.config.js",
        "vitest.config.ts",
        "webpack.config.js",
        "rollup.config.js",
        "tailwind.config.js",
        "tailwind.config.ts",
        "postcss.config.js",
        "babel.config.js",
        "eslint.config.js",
        "jest.config.js",
        "setupTests.js",
        "setupTests.ts",
    }
)

SKIP_SUFFIX_RE = re.compile(
    r"(?:\.min\.(?:js|css)|\.d\.ts|\.(?:test|spec)\.(?:js|mjs|cjs|jsx|ts|tsx))$",
    re.IGNORECASE,
)

HTML_EXTS = frozenset({".html", ".htm"})
CSS_EXTS = frozenset({".css"})
JS_EXTS = frozenset({".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"})
PY_BACKEND_HINT_RE = re.compile(
    r"(?:BaseHTTPRequestHandler|SimpleHTTPRequestHandler|def\s+do_(?:GET|POST|PUT|DELETE)|"
    r"@(?:app|router|bp)\.(?:route|get|post|put|patch|delete)\s*\(|FastAPI\(|Flask\()",
)

MAX_FILE_BYTES = 512 * 1024  # 512 KiB per source file
MAX_SCAN_FILES = 120


@dataclass
class ScannedProject:
    root: pathlib.Path
    project_name: str
    web_root: pathlib.Path
    html_files: list[str] = field(default_factory=list)
    css_files: list[str] = field(default_factory=list)
    js_files: list[str] = field(default_factory=list)
    backend_py_files: list[str] = field(default_factory=list)
    skipped_theme_files: int = 0
    total_scanned: int = 0
    file_texts: dict[str, str] = field(default_factory=dict)

    def read_text(self, rel_path: str) -> str:
        return self.file_texts.get(rel_path, "")

    def snippet(self, rel_path: str, line_start: int, line_end: int, max_lines: int = 16) -> str:
        text = self.file_texts.get(rel_path, "")
        if not text:
            return ""
        lines = text.splitlines()
        start = max(1, line_start)
        end = min(len(lines), max(start, line_end))
        if end - start + 1 > max_lines:
            end = start + max_lines - 1
        return "\n".join(lines[start - 1 : end])


def _safe_rel(root: pathlib.Path, path: pathlib.Path) -> str | None:
    try:
        resolved = path.resolve()
        rel = resolved.relative_to(root)
    except (OSError, ValueError):
        return None
    parts = rel.parts
    if not parts or any(part in (".", "..") for part in parts):
        return None
    return "/".join(parts)


def _infer_project_name(root: pathlib.Path, explicit_name: str | None) -> str:
    if explicit_name and explicit_name.strip():
        return explicit_name.strip()
    pkg_json = root / "package.json"
    if pkg_json.is_file():
        try:
            pkg = json.loads(pkg_json.read_text(encoding="utf-8", errors="replace"))
            name = pkg.get("name")
            if isinstance(name, str) and name.strip():
                return name.strip()
        except (OSError, json.JSONDecodeError):
            pass
    return root.name or "Analyzed Project"


def _is_theme_pack_file(rel_parts: tuple[str, ...]) -> bool:
    lower_parts = [p.lower() for p in rel_parts]
    if "themes" in lower_parts:
        idx = lower_parts.index("themes")
        # e.g. public/themes/apollo/theme.css -> depth >= 2 inside themes/
        return len(lower_parts) - idx >= 3
    return False


def scan_project(root_dir: pathlib.Path, project_name: str | None = None) -> ScannedProject:
    """Walk `root_dir` and collect bounded, noise-filtered web source files."""
    root = root_dir.resolve()
    if not root.is_dir():
        raise ValueError(f"Project path is not a directory: {root_dir}")

    name = _infer_project_name(root, project_name)
    project = ScannedProject(root=root, project_name=name, web_root=root)

    candidates: list[tuple[str, pathlib.Path, str]] = []
    for path in sorted(root.rglob("*")):
        if len(candidates) >= MAX_SCAN_FILES * 2:
            break
        if path.is_symlink() or not path.is_file():
            continue
        rel = _safe_rel(root, path)
        if not rel:
            continue
        parts = tuple(rel.split("/"))
        if any(part in SKIP_DIRS or part.startswith(".") for part in parts[:-1]):
            continue
        fname = parts[-1]
        if fname.startswith(".") or fname.lower() in SKIP_FILE_NAMES:
            continue
        if SKIP_SUFFIX_RE.search(fname):
            continue
        if _is_theme_pack_file(parts):
            project.skipped_theme_files += 1
            continue

        ext = path.suffix.lower()
        if ext in HTML_EXTS:
            candidates.append(("html", path, rel))
        elif ext in CSS_EXTS:
            candidates.append(("css", path, rel))
        elif ext in JS_EXTS:
            candidates.append(("js", path, rel))
        elif ext == ".py":
            candidates.append(("py", path, rel))

    # Prioritize primary app files over deep nested utilities
    candidates.sort(key=lambda item: (item[2].count("/"), item[2]))

    for kind, path, rel in candidates:
        if project.total_scanned >= MAX_SCAN_FILES:
            break
        try:
            if path.stat().st_size > MAX_FILE_BYTES:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue

        if kind == "py":
            if not PY_BACKEND_HINT_RE.search(text):
                continue
            project.backend_py_files.append(rel)
            project.file_texts[rel] = text
            project.total_scanned += 1
        elif kind == "html":
            project.html_files.append(rel)
            project.file_texts[rel] = text
            project.total_scanned += 1
        elif kind == "css":
            project.css_files.append(rel)
            project.file_texts[rel] = text
            project.total_scanned += 1
        elif kind == "js":
            project.js_files.append(rel)
            project.file_texts[rel] = text
            project.total_scanned += 1

    # Infer web_root from primary index.html location
    for html_rel in project.html_files:
        if html_rel.endswith("index.html"):
            project.web_root = (root / html_rel).parent.resolve()
            break

    return project


def resolve_web_asset(project: ScannedProject, from_rel: str, spec: str) -> str | None:
    """Resolve an HTML href/src or JS import specifier to a scanned relative path."""
    cleaned = spec.split("?", 1)[0].split("#", 1)[0].strip()
    if not cleaned or cleaned.startswith(("http://", "https://", "//", "data:", "mailto:")):
        return None

    all_files = set(project.file_texts.keys())
    if cleaned.startswith("/"):
        base_dir = project.web_root
        rel_part = cleaned.lstrip("/")
    elif cleaned.startswith("."):
        base_dir = (project.root / from_rel).parent.resolve()
        rel_part = cleaned
    else:
        return None

    candidate = (base_dir / rel_part).resolve()
    probes = [candidate]
    if not candidate.suffix:
        for ext in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".css"):
            probes.append(candidate.with_suffix(ext))
        for ext in ("index.tsx", "index.ts", "index.jsx", "index.js"):
            probes.append(candidate / ext)

    for probe in probes:
        rel = _safe_rel(project.root, probe)
        if rel and rel in all_files:
            return rel
    return None
