"""Tests de non-régression P0 : CORS strict, authentification Flask et proxy borné."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

try:
    from flask import Flask
    import bridge_deployer as bd
except ImportError:  # Les tests stdlib historiques restent utilisables sans Flask.
    Flask = None
    bd = None

GOOD_ORIGIN = "http://localhost:5173"
TEST_TOKEN = "kjl_test_0123456789abcdef0123456789abcdef"


class FakeResponse:
    def __init__(self, body: bytes, content_type: str = "application/json", status: int = 200):
        self.body = body
        self.headers = {"Content-Type": content_type}
        self.status = status

    def read(self, limit: int = -1) -> bytes:
        return self.body if limit < 0 else self.body[:limit]

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


@unittest.skipIf(bd is None, "Flask non installé dans l'interpréteur courant")
class TestBridgeApiSecurity(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {
            "KJL_API_TOKEN": TEST_TOKEN,
            "KJL_API_TOKEN_FILE": str(Path(self.tmp.name) / "absent-token"),
            "KJL_ALLOWED_ORIGINS": "http://localhost:5173,http://127.0.0.1:5173",
            "KJL_BRIDGE_PORT": "5280",
        }, clear=False)
        self.env.start()
        app = Flask(__name__)
        app.config["TESTING"] = True
        app.register_blueprint(bd.bridge_bp, url_prefix="/api/bridge")
        self.client = app.test_client()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    @staticmethod
    def auth_headers(origin: str = GOOD_ORIGIN, token: str = TEST_TOKEN):
        return {"Origin": origin, bd.API_AUTH_HEADER: token}

    def test_ping_est_public_mais_refuse_les_origines_par_prefixe(self):
        ok = self.client.get("/api/bridge/ping", headers={"Origin": GOOD_ORIGIN})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.headers.get("Access-Control-Allow-Origin"), GOOD_ORIGIN)
        self.assertTrue(ok.get_json()["authConfigured"])

        for origin in (
            "http://localhost.evil.example",
            "http://127.0.0.1.evil.example",
            "http://localhost:5173.evil.example",
            "https://example.com",
        ):
            with self.subTest(origin=origin):
                response = self.client.get("/api/bridge/ping", headers={"Origin": origin})
                self.assertEqual(response.status_code, 403)
                self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))

    def test_routes_sensibles_exigent_le_bon_jeton(self):
        missing = self.client.get("/api/bridge/environment", headers={"Origin": GOOD_ORIGIN})
        self.assertEqual(missing.status_code, 401)
        wrong = self.client.get("/api/bridge/environment", headers=self.auth_headers(token="mauvais"))
        self.assertEqual(wrong.status_code, 401)

        completed = mock.Mock(returncode=0, stdout='{"ok":true,"dotnetAvailable":true}', stderr="")
        with mock.patch.object(bd, "_run_ps", return_value=completed):
            valid = self.client.get("/api/bridge/environment", headers=self.auth_headers())
        self.assertEqual(valid.status_code, 200)
        self.assertTrue(valid.get_json()["ok"])

    def test_configuration_absente_echoue_de_maniere_fermee(self):
        os.environ["KJL_API_TOKEN"] = ""
        response = self.client.get("/api/bridge/environment", headers=self.auth_headers())
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["code"], "API_AUTH_NOT_CONFIGURED")

    def test_preflight_ne_demande_pas_le_jeton_mais_reste_strict(self):
        response = self.client.options("/api/bridge/environment", headers={
            "Origin": GOOD_ORIGIN,
            "Access-Control-Request-Headers": "content-type, x-kjl-studio-token",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("Access-Control-Allow-Origin"), GOOD_ORIGIN)
        forbidden = self.client.options("/api/bridge/environment", headers={"Origin": "http://localhost.evil.example"})
        self.assertEqual(forbidden.status_code, 403)

    def test_proxy_refuse_autres_ports_et_routes(self):
        with mock.patch.object(bd.urllib.request, "urlopen") as urlopen:
            other_port = self.client.get("/api/bridge/proxy/health?port=5173", headers=self.auth_headers())
            self.assertEqual(other_port.status_code, 403)
            unknown = self.client.get("/api/bridge/proxy/index.html?port=5280", headers=self.auth_headers())
            self.assertEqual(unknown.status_code, 404)
            urlopen.assert_not_called()

    def test_proxy_refuse_html_et_mauvaise_identite(self):
        html = FakeResponse(b"<html>secret local</html>", "text/html")
        with mock.patch.object(bd.urllib.request, "urlopen", return_value=html):
            response = self.client.get("/api/bridge/proxy/health?port=5280", headers=self.auth_headers())
        self.assertEqual(response.status_code, 502)
        self.assertNotIn(b"secret local", response.data)

        wrong_identity = FakeResponse(json.dumps({
            "ok": True, "simulated": False, "appId": "autre-app", "service": "AutreService",
        }).encode())
        with mock.patch.object(bd.urllib.request, "urlopen", return_value=wrong_identity):
            response = self.client.get("/api/bridge/proxy/health?port=5280", headers=self.auth_headers())
        self.assertEqual(response.status_code, 502)

    def test_proxy_accepte_un_vrai_health_json(self):
        health = FakeResponse(json.dumps({
            "ok": True,
            "simulated": False,
            "appId": bd.DEFAULT_APP_ID,
            "service": bd.DEFAULT_BUNDLE_NAME,
        }).encode())
        with mock.patch.object(bd.urllib.request, "urlopen", return_value=health):
            response = self.client.get("/api/bridge/proxy/health?port=5280", headers=self.auth_headers())
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.get_json()["ok"])

        custom = FakeResponse(json.dumps({
            "ok": True, "simulated": False, "appId": "kjl-custom", "service": "KJLCustom",
        }).encode())
        with mock.patch.object(bd.urllib.request, "urlopen", return_value=custom):
            response = self.client.get(
                "/api/bridge/proxy/health?port=5280&expectedAppId=kjl-custom&expectedService=KJLCustom",
                headers=self.auth_headers(),
            )
        self.assertEqual(response.status_code, 200)

    def test_python_endpoint_execute_reellement(self):
        response = self.client.post("/api/bridge/python/execute", json={
            "code": "result = sum(e['length'] for e in entities)",
            "entities": [{"length": 2.5}, {"length": 4.5}],
        }, headers=self.auth_headers())
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertTrue(payload["ok"], payload)
        self.assertEqual(payload["result"], 7.0)
        self.assertFalse(payload["simulated"])

    def test_xlsx_endpoint_telecharge_un_vrai_classeur(self):
        response = self.client.post("/api/bridge/export/xlsx", json={
            "filename": "audit.xlsx",
            "sheets": [{"name": "Audit", "rows": [{"Handle": "A1", "Layer": "STRUCTURE"}]}],
        }, headers=self.auth_headers())
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data.startswith(b"PK"))
        self.assertEqual(
            response.headers.get("Content-Type"),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        self.assertIn('filename="audit.xlsx"', response.headers.get("Content-Disposition", ""))
        self.assertEqual(response.headers.get("X-KJL-Rows-Exported"), "1")
        self.assertIn("X-KJL-Rows-Exported", response.headers.get("Access-Control-Expose-Headers", ""))

    def test_pipeline_impose_authentification_du_bridge(self):
        with mock.patch.object(bd, "_run_ps") as run_ps:
            disabled = self.client.post("/api/bridge/pipeline", json={
                "targets": [2026], "requireToken": False, "authToken": TEST_TOKEN,
            }, headers=self.auth_headers())
            self.assertEqual(disabled.status_code, 400)
            short = self.client.post("/api/bridge/pipeline", json={
                "targets": [2026], "requireToken": True, "authToken": "court",
            }, headers=self.auth_headers())
            self.assertEqual(short.status_code, 400)
            run_ps.assert_not_called()

        completed = mock.Mock(returncode=0, stdout="", stderr="")
        with mock.patch.object(bd, "_run_ps", return_value=completed) as run_ps:
            valid = self.client.post("/api/bridge/pipeline", json={
                "targets": [2026],
                "requireToken": True,
                "authToken": TEST_TOKEN,
                "allowedOrigins": [GOOD_ORIGIN],
            }, headers=self.auth_headers())
        self.assertEqual(valid.status_code, 200)
        args = run_ps.call_args.args[0]
        self.assertIn("-RequireToken", args)
        self.assertIn("-AllowedOrigins", args)


if __name__ == "__main__":
    unittest.main()
