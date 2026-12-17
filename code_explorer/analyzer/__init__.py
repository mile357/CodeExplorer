"""CodeExplorer Phase 2 Static AST Repo Analyzer (zero third-party dependencies).

Supports local directories and public GitHub repositories (`https://github.com/owner/repo`
or `owner/repo`) across vanilla HTML/CSS/JS, full-stack Python/Express, and React/TSX apps.
"""

from __future__ import annotations

import pathlib
import tempfile
from typing import Any, Callable

from code_explorer.analyzer.github_fetch import (
    FetchError,
    GitHubSpec,
    download_and_extract_github,
    parse_github_spec,
)
from code_explorer.analyzer.graph_builder import analyze_directory

__all__ = [
    "FetchError",
    "GitHubSpec",
    "analyze_directory",
    "analyze_source",
    "parse_github_spec",
]


def analyze_source(
    source: str,
    *,
    ref: str | None = None,
    project_name: str | None = None,
    fetcher: Callable[[str], bytes] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Analyze a GitHub repo URL/slug or local directory and return `(graph, meta)`."""
    raw = (source or "").strip()
    if not raw:
        raise ValueError("Source path or GitHub repository URL is required.")

    gh_spec = parse_github_spec(raw, explicit_ref=ref)
    if gh_spec is not None:
        with tempfile.TemporaryDirectory(prefix="code_explorer_gh_") as tmp:
            repo_root = download_and_extract_github(
                gh_spec, pathlib.Path(tmp), fetcher=fetcher
            )
            graph, stats = analyze_directory(
                repo_root,
                project_name=project_name or gh_spec.slug,
                url_hint=gh_spec.display_url,
            )
        meta = {
            **stats,
            "sourceType": "github",
            "source": gh_spec.display_url,
        }
        return graph, meta

    local_path = pathlib.Path(raw).expanduser().resolve()
    if not local_path.is_dir():
        raise ValueError(f"Directory not found: {raw}")
    graph, stats = analyze_directory(
        local_path,
        project_name=project_name,
        url_hint=f"local://{local_path.name}",
    )
    meta = {
        **stats,
        "sourceType": "local",
        "source": str(local_path),
    }
    return graph, meta
