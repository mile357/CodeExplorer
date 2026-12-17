"""End-to-end HTTP integration tests for CodeExplorer server security, caching, and API contracts."""

from __future__ import annotations

import http.client
import json
import pathlib
import tempfile
import threading
import unittest

from code_explorer.server_app import STRICT_CSP, create_server


class TestServerIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = create_server(host="127.0.0.1", port=0, quiet=True)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def request(
        self,
        method: str,
        path: str,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            data = resp.read()
            hdrs = {k.lower(): v for k, v in resp.getheaders()}
            return resp.status, hdrs, data
        finally:
            conn.close()

    def test_health_endpoint_headers_and_no_store(self) -> None:
        status, headers, body = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("cache-control"), "no-store")
        self.assertEqual(headers.get("content-security-policy"), STRICT_CSP)
        self.assertEqual(headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(headers.get("x-frame-options"), "SAMEORIGIN")
        data = json.loads(body.decode("utf-8"))
        self.assertTrue(data["ok"])
        self.assertEqual(data["app"], "CodeExplorer")

    def test_get_graph_returns_valid_demo_graph(self) -> None:
        status, headers, body = self.request("GET", "/api/graph")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("cache-control"), "no-store")
        graph = json.loads(body.decode("utf-8"))
        self.assertEqual(graph["projectName"], "PulseDeck (demo-app)")
        self.assertGreaterEqual(len(graph["nodes"]), 20)
        self.assertGreaterEqual(len(graph["edges"]), 15)

    def test_demo_app_route_and_redirect(self) -> None:
        status, headers, _ = self.request("GET", "/demo")
        self.assertEqual(status, 302)
        self.assertEqual(headers.get("location"), "/demo/")

        status2, headers2, body2 = self.request("GET", "/demo/")
        self.assertEqual(status2, 200)
        self.assertIn("text/html", headers2.get("content-type", ""))
        self.assertIn(b"PulseDeck", body2)

    def test_path_traversal_is_blocked(self) -> None:
        for probe in ("/../server.py", "/%2e%2e/server.py", "/demo/../../server.py"):
            status, _, _ = self.request("GET", probe)
            self.assertEqual(status, 404, f"Traversal probe {probe} must return 404")

    def test_post_validate_security_and_contracts(self) -> None:
        valid_body = json.dumps(
            {"version": "0.1.0", "projectName": "ok", "nodes": [], "edges": []}
        ).encode("utf-8")

        # Reject Origin: null (CSRF/sandboxed iframe defense)
        status, _, _ = self.request(
            "POST",
            "/api/validate",
            body=valid_body,
            headers={"Content-Type": "application/json", "Origin": "null"},
        )
        self.assertEqual(status, 403)

        # Reject foreign Origin
        status, _, _ = self.request(
            "POST",
            "/api/validate",
            body=valid_body,
            headers={"Content-Type": "application/json", "Origin": "https://evil.example"},
        )
        self.assertEqual(status, 403)

        # Reject wrong Content-Type (415)
        status, _, _ = self.request(
            "POST",
            "/api/validate",
            body=valid_body,
            headers={"Content-Type": "text/plain"},
        )
        self.assertEqual(status, 415)

        # Reject invalid graph schema (400)
        bad_body = json.dumps({"version": "", "nodes": "nope"}).encode("utf-8")
        status, _, resp_body = self.request(
            "POST",
            "/api/validate",
            body=bad_body,
            headers={"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"},
        )
        self.assertEqual(status, 400)
        self.assertFalse(json.loads(resp_body)["ok"])

        # Accept valid same-origin JSON payload
        status, _, resp_body = self.request(
            "POST",
            "/api/validate",
            body=valid_body,
            headers={"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(resp_body)["ok"])

    def test_post_analyze_demo_local_and_security(self) -> None:
        origin = f"http://127.0.0.1:{self.port}"
        demo_dir = str((pathlib.Path(__file__).resolve().parent.parent / "examples" / "demo-app").resolve())

        # Cross-origin rejected -> 403
        status, _, _ = self.request(
            "POST",
            "/api/analyze",
            body=json.dumps({"source": "demo"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": "https://evil.example"},
        )
        self.assertEqual(status, 403)

        # SSRF / non-GitHub URL rejected -> 400
        status, _, body = self.request(
            "POST",
            "/api/analyze",
            body=json.dumps({"source": "https://evil.example/a/b"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        self.assertEqual(status, 400)
        self.assertFalse(json.loads(body)["ok"])

        # Switch back to bundled demo -> 200
        status, headers, body = self.request(
            "POST",
            "/api/analyze",
            body=json.dumps({"source": "demo"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("cache-control"), "no-store")
        data = json.loads(body)
        self.assertTrue(data["ok"])
        self.assertEqual(data["meta"]["sourceType"], "demo")

        # Analyze local demo-app directory -> 200 valid 4-plane graph
        status, _, body = self.request(
            "POST",
            "/api/analyze",
            body=json.dumps({"source": demo_dir}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": origin},
        )
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertTrue(data["ok"])
        self.assertEqual(data["meta"]["sourceType"], "local")
        self.assertGreaterEqual(data["meta"]["nodeCount"], 20)

    def test_corrupted_graph_file_returns_clean_500_without_crashing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_graph = pathlib.Path(tmp) / "broken.json"
            bad_graph.write_text("{not valid json", encoding="utf-8")
            srv = create_server(host="127.0.0.1", port=0, graph_path=bad_graph, quiet=True)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
                conn.request("GET", "/api/graph")
                resp = conn.getresponse()
                payload = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(resp.status, 500)
                self.assertIn("malformed", payload["error"].lower())
                conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                t.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
