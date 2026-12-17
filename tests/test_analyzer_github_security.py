"""Adversarial security & archive tests for GitHub repo fetching."""

from __future__ import annotations

import io
import pathlib
import stat
import tempfile
import unittest
import zipfile

from code_explorer.analyzer import FetchError, analyze_source, parse_github_spec
from code_explorer.analyzer.github_fetch import safe_extract_zip
from code_explorer.schema import validate_graph

PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO_APP_DIR = PROJECT_ROOT / "examples" / "demo-app"


def _make_zip_bytes(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


class TestGitHubSecurityAndFetcher(unittest.TestCase):
    def test_valid_github_urls_and_shorthands(self) -> None:
        cases = [
            ("https://github.com/mile357/heyJournal", "mile357", "heyJournal", None),
            ("https://github.com/mile357/heyJournal.git", "mile357", "heyJournal", None),
            ("https://github.com/mile357/heyJournal/tree/main", "mile357", "heyJournal", "main"),
            ("github.com/mile357/heyJournal", "mile357", "heyJournal", None),
            ("mile357/heyJournal", "mile357", "heyJournal", None),
        ]
        for raw, owner, repo, ref in cases:
            spec = parse_github_spec(raw)
            self.assertIsNotNone(spec, f"Expected spec for {raw}")
            self.assertEqual((spec.owner, spec.repo, spec.ref), (owner, repo, ref))  # type: ignore[union-attr]

    def test_ssrf_and_malicious_urls_rejected(self) -> None:
        bad_inputs = [
            "",
            "http://github.com/mile357/heyJournal",
            "file:///etc/passwd",
            "https://evil.example/mile357/heyJournal",
            "https://127.0.0.1/mile357/heyJournal",
            "https://user:pass@github.com/mile357/heyJournal",
            "https://github.com:8443/mile357/heyJournal",
            "https://github.com/mile357/heyJournal?token=secret",
            "https://github.com/mile357/heyJournal#frag",
            "https://github.com/mile357/..",
            "https://github.com/-bad/repo",
            "https://github.com/mile357/heyJournal/blob/main/server.py",
        ]
        for bad in bad_inputs:
            with self.assertRaises(FetchError, msg=f"Should reject {bad!r}"):
                parse_github_spec(bad)

    def test_bad_refs_rejected(self) -> None:
        for bad_ref in ("-c", "../escape", "/etc/passwd", "main..evil", "bad ref with spaces"):
            with self.assertRaises(FetchError, msg=f"Should reject ref {bad_ref!r}"):
                parse_github_spec("https://github.com/mile357/heyJournal", explicit_ref=bad_ref)

    def test_zip_slip_and_symlink_safety(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dest = pathlib.Path(tmp)

            # Path traversal entry rejected
            evil_zip = _make_zip_bytes({"repo-main/../../escape.txt": b"pwned"})
            with self.assertRaises(FetchError):
                safe_extract_zip(evil_zip, dest / "t1")

            # Absolute path entry rejected
            abs_zip = _make_zip_bytes({"/etc/passwd": b"root"})
            with self.assertRaises(FetchError):
                safe_extract_zip(abs_zip, dest / "t2")

            # Corrupt zip rejected
            with self.assertRaises(FetchError):
                safe_extract_zip(b"not-a-zip", dest / "t3")

            # Symlink entry skipped safely without creating symlink
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as zf:
                info = zipfile.ZipInfo("repo-main/link.js")
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
                zf.writestr(info, "/etc/passwd")
                zf.writestr("repo-main/index.html", "<html></html>")
            extracted = safe_extract_zip(buf.getvalue(), dest / "t4")
            self.assertFalse((extracted / "link.js").exists())
            self.assertTrue((extracted / "index.html").is_file())

    def test_mock_github_zip_end_to_end_analysis(self) -> None:
        entries: dict[str, bytes] = {}
        for path in sorted(DEMO_APP_DIR.rglob("*")):
            if path.is_file():
                rel = path.relative_to(DEMO_APP_DIR).as_posix()
                entries[f"demo-app-main/{rel}"] = path.read_bytes()
        archive = _make_zip_bytes(entries)

        fetched_urls: list[str] = []

        def fake_fetcher(url: str) -> bytes:
            fetched_urls.append(url)
            return archive

        graph, meta = analyze_source(
            "https://github.com/mile357/demo-app",
            fetcher=fake_fetcher,
        )
        self.assertEqual(validate_graph(graph), [])
        self.assertEqual(meta["sourceType"], "github")
        self.assertEqual(graph["projectName"], "mile357/demo-app")
        self.assertTrue(fetched_urls[0].startswith("https://codeload.github.com/mile357/demo-app/zip/"))


if __name__ == "__main__":
    unittest.main()
