"""Safe, zero-dependency GitHub archive fetcher for CodeExplorer.

Strictly allowlists `github.com/<owner>/<repo>` and downloads zip archives ONLY
from `https://codeload.github.com/...` with download size, file count, uncompressed
size, and zip-slip path containment enforcement.
"""

from __future__ import annotations

import io
import pathlib
import re
import stat
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass
from typing import Callable

OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
REF_RE = re.compile(r"^[A-Za-z0-9._/-]{1,80}$")

MAX_ARCHIVE_BYTES = 25 * 1024 * 1024  # 25 MiB compressed download cap
MAX_EXTRACTED_BYTES = 45 * 1024 * 1024  # 45 MiB uncompressed cap
MAX_EXTRACTED_FILES = 2500
FETCH_TIMEOUT_SECONDS = 25


class FetchError(ValueError):
    """Raised when a GitHub reference is invalid, unreachable, or unsafe."""


@dataclass(frozen=True)
class GitHubSpec:
    owner: str
    repo: str
    ref: str | None = None

    @property
    def slug(self) -> str:
        return f"{self.owner}/{self.repo}"

    @property
    def display_url(self) -> str:
        base = f"github.com/{self.owner}/{self.repo}"
        return f"{base}@{self.ref}" if self.ref else base


def _validate_ref(ref: str | None) -> str | None:
    if ref is None:
        return None
    cleaned = ref.strip()
    if not cleaned:
        return None
    if (
        not REF_RE.match(cleaned)
        or ".." in cleaned
        or cleaned.startswith(("-", "/", "."))
        or cleaned.endswith("/")
    ):
        raise FetchError(f"Invalid Git ref: {ref!r}")
    return cleaned


def _validate_owner_repo(owner: str, repo: str) -> tuple[str, str]:
    clean_repo = repo[:-4] if repo.endswith(".git") else repo
    if not OWNER_RE.match(owner):
        raise FetchError(f"Invalid GitHub owner name: {owner!r}")
    if (
        not REPO_RE.match(clean_repo)
        or clean_repo in (".", "..")
        or ".." in clean_repo
    ):
        raise FetchError(f"Invalid GitHub repository name: {repo!r}")
    return owner, clean_repo


def parse_github_spec(raw: str, explicit_ref: str | None = None) -> GitHubSpec | None:
    """Parse a GitHub URL or `owner/repo` shorthand into a strictly validated GitHubSpec.

    Returns `None` only when `raw` looks like a local filesystem path rather than a URL/slug.
    Raises `FetchError` when `raw` is a URL/GitHub-like input that violates security rules.
    """
    text = (raw or "").strip()
    if not text:
        raise FetchError("Repository source cannot be empty.")

    validated_ref = _validate_ref(explicit_ref)

    # Full URL case (`https://...`, `http://...`, `file://...`, etc.)
    if "://" in text:
        parsed = urllib.parse.urlparse(text)
        if parsed.scheme != "https":
            raise FetchError("Only https://github.com/<owner>/<repo> URLs are allowed.")
        if parsed.username or parsed.password or parsed.port is not None:
            raise FetchError("GitHub URLs must not include credentials or custom ports.")
        host = (parsed.hostname or "").lower()
        if host not in ("github.com", "www.github.com"):
            raise FetchError(f"Unsupported host {host!r}; only github.com is allowed.")
        if parsed.query or parsed.fragment:
            raise FetchError("GitHub URLs must not contain query strings or fragments.")
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) < 2:
            raise FetchError("GitHub URL must include both owner and repository name.")
        owner, repo = _validate_owner_repo(parts[0], parts[1])
        url_ref: str | None = None
        if len(parts) >= 4 and parts[2] == "tree":
            url_ref = _validate_ref("/".join(parts[3:]))
        elif len(parts) > 2:
            raise FetchError("Unsupported GitHub URL path; use https://github.com/<owner>/<repo>.")
        return GitHubSpec(owner=owner, repo=repo, ref=validated_ref or url_ref)

    # Bare `github.com/owner/repo` shorthand
    if text.lower().startswith(("github.com/", "www.github.com/")):
        return parse_github_spec(f"https://{text}", explicit_ref=explicit_ref)

    # Reject local-looking paths cleanly so caller can treat them as local directories
    if text.startswith(("/", "./", "../", "~")) or "\\" in text or ":" in text:
        return None

    # `owner/repo` shorthand (only if exact 2 segments)
    parts = text.split("/")
    if len(parts) == 2 and parts[0] and parts[1]:
        # If an actual local directory exists at this relative path, let local path win
        if pathlib.Path(text).is_dir():
            return None
        owner, repo = _validate_owner_repo(parts[0], parts[1])
        return GitHubSpec(owner=owner, repo=repo, ref=validated_ref)

    return None


def _default_fetch_bytes(url: str) -> bytes:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != "codeload.github.com":
        raise FetchError("Refusing to fetch from non-codeload host.")
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "CodeExplorer/0.2 (+local-static-analyzer)",
            "Accept": "application/zip",
        },
    )
    with urllib.request.urlopen(req, timeout=FETCH_TIMEOUT_SECONDS) as resp:
        cl = resp.headers.get("Content-Length")
        if cl and cl.isdigit() and int(cl) > MAX_ARCHIVE_BYTES:
            raise FetchError("Repository archive exceeds 25 MiB limit.")
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_ARCHIVE_BYTES:
                raise FetchError("Repository archive exceeds 25 MiB limit.")
            chunks.append(chunk)
        return b"".join(chunks)


def safe_extract_zip(archive_bytes: bytes, dest_dir: pathlib.Path) -> pathlib.Path:
    """Safely extract a GitHub zip archive with zip-slip, symlink, and size caps."""
    dest = dest_dir.resolve()
    dest.mkdir(parents=True, exist_ok=True)

    try:
        zf = zipfile.ZipFile(io.BytesIO(archive_bytes))
    except zipfile.BadZipFile as exc:
        raise FetchError("Downloaded GitHub archive is not a valid zip file.") from exc

    extracted_files = 0
    extracted_bytes = 0
    top_dirs: set[str] = set()

    with zf:
        for info in zf.infolist():
            name = info.filename
            if not name or name.startswith("/") or "\\" in name:
                raise FetchError(f"Unsafe archive entry path: {name!r}")

            # Reject symlinks encoded in Unix external_attr
            unix_mode = info.external_attr >> 16
            if stat.S_ISLNK(unix_mode):
                continue

            parts = [p for p in name.split("/") if p]
            if not parts or any(p in (".", "..") for p in parts):
                raise FetchError(f"Path traversal in archive entry: {name!r}")
            top_dirs.add(parts[0])

            target = (dest / pathlib.PurePosixPath(*parts)).resolve()
            try:
                target.relative_to(dest)
            except ValueError as exc:
                raise FetchError(f"Zip-slip containment violation: {name!r}") from exc

            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue

            extracted_files += 1
            if extracted_files > MAX_EXTRACTED_FILES:
                raise FetchError(f"Archive exceeds {MAX_EXTRACTED_FILES} files limit.")

            extracted_bytes += info.file_size
            if extracted_bytes > MAX_EXTRACTED_BYTES:
                raise FetchError("Archive exceeds 45 MiB uncompressed size limit.")

            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src, target.open("wb") as out:
                written = 0
                while True:
                    block = src.read(65536)
                    if not block:
                        break
                    written += len(block)
                    if written > MAX_EXTRACTED_BYTES:
                        raise FetchError("Archive entry exceeds uncompressed size limit.")
                    out.write(block)

    # GitHub zip archives wrap all files in a single `<repo>-<ref>/` directory
    if len(top_dirs) == 1:
        sole = dest / next(iter(top_dirs))
        if sole.is_dir():
            return sole
    return dest


def download_and_extract_github(
    spec: GitHubSpec,
    dest_dir: pathlib.Path,
    *,
    fetcher: Callable[[str], bytes] | None = None,
) -> pathlib.Path:
    """Download a public GitHub repo zipball and safely extract it into `dest_dir`."""
    fetch_fn = fetcher or _default_fetch_bytes
    ref_candidates = (
        [f"refs/heads/{spec.ref}", f"refs/tags/{spec.ref}", spec.ref]
        if spec.ref
        else ["HEAD", "refs/heads/main", "refs/heads/master"]
    )

    last_error: Exception | None = None
    archive_bytes: bytes | None = None
    for ref_path in ref_candidates:
        encoded_ref = urllib.parse.quote(ref_path, safe="/")
        url = f"https://codeload.github.com/{spec.owner}/{spec.repo}/zip/{encoded_ref}"
        try:
            archive_bytes = fetch_fn(url)
            break
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code == 404:
                continue
            raise FetchError(f"GitHub returned HTTP {exc.code} for {spec.slug}.") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise FetchError(f"Network error fetching {spec.slug}: {exc}") from exc

    if archive_bytes is None:
        ref_note = f" (ref: {spec.ref})" if spec.ref else ""
        raise FetchError(
            f"Repository {spec.slug}{ref_note} was not found or is private on GitHub."
        ) from last_error

    return safe_extract_zip(archive_bytes, dest_dir)
