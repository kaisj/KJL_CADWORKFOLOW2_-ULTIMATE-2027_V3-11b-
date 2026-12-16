"""
Tests automatises REELS du verificateur Bridge (Python stdlib unittest — zero mock de socket).
Execution :
    python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import hashlib
import http.server
import json
import os
import re
import socket
import struct
import sys
import tempfile
import threading
import unittest
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

import bridge_verifier as bv  # noqa: E402


def make_pe_dll(
    *,
    machine: int = 0x8664,
    pe32_plus: bool = True,
    clr_rva: int = 0x2008,
    clr_size: int = 72,
    tfm: str = ".NETCoreApp,Version=v8.0",
    include_markers: bool = True,
) -> bytes:
    """Construit un binaire PE/COFF/CLR minimal conforme a la spec Microsoft PE pour tester le parseur."""
    buf = bytearray(1024)
    buf[0:2] = b"MZ"
    pe_off = 0x80
    struct.pack_into("<I", buf, 0x3C, pe_off)
    buf[pe_off:pe_off + 4] = b"PE\x00\x00"
    opt_size = 240 if pe32_plus else 224
    struct.pack_into("<H", buf, pe_off + 4, machine)
    struct.pack_into("<H", buf, pe_off + 20, opt_size)
    opt_off = pe_off + 24
    struct.pack_into("<H", buf, opt_off, 0x020B if pe32_plus else 0x010B)
    clr_off = opt_off + (224 if pe32_plus else 208)
    struct.pack_into("<II", buf, clr_off, clr_rva, clr_size)
    meta = tfm.encode("ascii") + b"\x00"
    if include_markers:
        meta += b"\x00".join(m.encode("ascii") for m in bv.REQUIRED_MARKERS) + b"\x00ExecutePipeline\x00"
    buf[512:512 + len(meta)] = meta
    return bytes(buf)


def start_loopback_contract_server(
    *, simulated: bool = False, require_token: bool = False, token: str = "tok_secret_99",
    static_counter: bool = False, service: str = bv.DEFAULT_SERVICE_NAME,
    app_id: str = bv.DEFAULT_APP_ID, auth_header: str = bv.DEFAULT_AUTH_HEADER,
):
    """Demarre un vrai serveur HTTP/1.1 multi-thread sur 127.0.0.1:0 (socket TCP reelle)."""
    state = {"count": 0, "lock": threading.Lock()}

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def _send(self, code: int, payload: dict | None, origin: str | None = None):
            raw = json.dumps(payload).encode("utf-8") if payload is not None else b""
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Connection", "close")
            if origin and (origin.startswith("http://127.0.0.1") or origin.startswith("http://localhost")):
                self.send_header("Access-Control-Allow-Origin", origin)
            self.end_headers()
            if raw:
                self.wfile.write(raw)

        def _next_seq(self) -> int:
            with state["lock"]:
                if not static_counter:
                    state["count"] += 1
                return state["count"]

        def do_OPTIONS(self):  # noqa: N802
            self._send(204, None, self.headers.get("Origin"))

        def _check_auth(self, path: str) -> bool:
            if not require_token or path in ("/health", "/api/v1/ping"):
                return True
            if self.headers.get(auth_header) != token:
                self._send(401, {"ok": False, "error": {"code": "UNAUTHORIZED", "message": "bad token"}})
                return False
            return True

        def do_GET(self):  # noqa: N802
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path.rstrip("/") or "/"
            qs = urllib.parse.parse_qs(parsed.query)
            seq = self._next_seq()
            if not self._check_auth(path):
                return
            if path == "/health":
                self._send(200, {
                    "ok": True, "simulated": simulated, "realAutoCadHost": False,
                    "appId": app_id, "service": service, "version": "3.0.0", "contractVersion": "1.3",
                    "target": "R26.0 (2027 / net10.0-windows)", "host": "127.0.0.1",
                    "port": self.server.server_address[1], "pid": os.getpid(),
                    "totalRequests": seq, "requireToken": require_token,
                })
            elif path == "/api/v1/ping":
                self._send(200, {"ok": True, "pong": True, "simulated": simulated, "nonce": (qs.get("nonce") or [""])[0], "requestSeq": seq})
            elif path == "/api/v1/capabilities":
                self._send(200, {"ok": True, "simulated": simulated, "contractVersion": "1.2", "supportsAtomicPipeline": True, "endpoints": ["GET /health", "POST /api/v1/pipeline/execute"]})
            elif path == "/api/v1/document/active":
                self._send(200, {"ok": True, "simulated": simulated, "document": {"name": "TEST.dwg", "identity": "{11111111-2222-3333-4444-555555555555}", "units": "Millimeters", "modelSpaceCount": 2}})
            elif path == "/api/v1/layers":
                self._send(200, {"ok": True, "simulated": simulated, "count": 1, "layers": [{"handle": "10", "name": "0", "on": True, "locked": False, "frozen": False}]})
            elif path == "/api/v1/blocks":
                self._send(200, {"ok": True, "simulated": simulated, "count": 1, "blocks": [{"handle": "2A", "name": "PT-A1", "count": 2, "unused": False}]})
            else:
                self._send(404, {"ok": False, "error": {"code": "NOT_FOUND", "message": path}})

        def do_POST(self):  # noqa: N802
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path.rstrip("/") or "/"
            self._next_seq()
            if not self._check_auth(path):
                return
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            try:
                body = json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                self._send(400, {"ok": False, "error": {"code": "INVALID_JSON", "message": "bad json"}})
                return
            if path == "/api/v1/selftest":
                self._send(200, {"ok": True, "simulated": simulated, "passed": True, "checks": [{"id": "tx_rollback_integrity", "ok": True, "detail": "ok"}]})
            elif path == "/api/v1/selection/query":
                self._send(200, {"ok": True, "simulated": simulated, "totalMatched": 1, "entities": [{"handle": "2A1F", "type": "INSERT", "layer": "STRUCTURE", "x": 120, "y": 80, "z": 0}]})
            elif path == "/api/v1/entities/create":
                self._send(200, {"ok": True, "simulated": simulated, "simulation": bool(body.get("simulation", True)), "created": False})
            elif path == "/api/v1/pipeline/execute":
                steps = body.get("steps") or []
                self._send(200, {"ok": True, "simulated": simulated, "simulation": True, "committed": False, "rolledBack": False, "steps": [{"id": s.get("id", "s"), "status": "ok"} for s in steps]})
            else:
                self._send(404, {"ok": False, "error": {"code": "NOT_FOUND", "message": path}})

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv, srv.server_address[1]


class TestPeAndBundleVerification(unittest.TestCase):
    def test_valid_pe32plus_amd64_clr(self):
        data = make_pe_dll(tfm=".NETCoreApp,Version=v10.0")
        rep = bv.inspect_pe_bytes(data, "KJLCadBridge.dll", expected_clr=".NETCoreApp,Version=v10.0")
        self.assertTrue(rep["ok"], rep["errors"])
        self.assertEqual(rep["machine"], "0x8664")
        self.assertTrue(rep["isPe32Plus"])
        self.assertTrue(rep["hasClr"])
        self.assertEqual(rep["sha256"], hashlib.sha256(data).hexdigest().upper())
        self.assertEqual(rep["warnings"], [])

    def test_rejects_x86_and_native_and_corrupt_and_autodesk_leak(self):
        self.assertFalse(bv.inspect_pe_bytes(b"not a dll", "KJLCadBridge.dll")["ok"])
        self.assertFalse(bv.inspect_pe_bytes(make_pe_dll(machine=0x014C, pe32_plus=False), "KJLCadBridge.dll")["ok"])
        self.assertFalse(bv.inspect_pe_bytes(make_pe_dll(clr_rva=0, clr_size=0), "KJLCadBridge.dll")["ok"])
        self.assertFalse(bv.inspect_pe_bytes(make_pe_dll(), "acdbmgd.dll")["ok"])
        self.assertFalse(bv.inspect_pe_bytes(make_pe_dll(tfm=".NETFramework,Version=v4.8"), "KJLCadBridge.dll", expected_clr=".NETCoreApp,Version=v10.0")["ok"])

    def test_bundle_dir_valid_and_tamper_and_leak(self):
        with tempfile.TemporaryDirectory() as tmp:
            b = Path(tmp) / "KJLCadBridge.bundle"
            dll_dir = b / "Contents" / "Win64" / "R25_net8"
            dll_dir.mkdir(parents=True)
            dll_path = dll_dir / "KJLCadBridge.dll"
            dll_path.write_bytes(make_pe_dll())
            pkg = b / "PackageContents.xml"
            pkg.write_text(
                '<?xml version="1.0" encoding="utf-8"?>'
                '<ApplicationPackage SchemaVersion="1.0" Name="KJLCadBridge" '
                'ProductCode="{7E4A9B12-6C3D-4F81-9A20-5B1D8E3C2026}" '
                'UpgradeCode="{3C8F1A04-2D9E-4B70-8E11-9F4C6A2B2015}">'
                '<Components><RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="R25.0" SeriesMax="R25.1" />'
                '<ComponentEntry ModuleName="./Contents/Win64/R25_net8/KJLCadBridge.dll" /></Components>'
                '</ApplicationPackage>',
                encoding="utf-8",
            )
            mf = {"files": {
                "PackageContents.xml": bv.sha256_file(pkg),
                "Contents/Win64/R25_net8/KJLCadBridge.dll": bv.sha256_file(dll_path),
            }}
            (b / "bundle.manifest.json").write_text(json.dumps(mf), encoding="utf-8")

            ok_rep = bv.verify_bundle_dir(b)
            self.assertTrue(ok_rep["ok"], ok_rep["errors"])
            self.assertEqual(ok_rep["manifestFilesChecked"], 2)

            # Tamper DLL -> SHA-256 mismatch
            dll_path.write_bytes(dll_path.read_bytes() + b"\x00")
            tamper = bv.verify_bundle_dir(b)
            self.assertFalse(tamper["ok"])
            self.assertTrue(any("SHA-256" in e for e in tamper["errors"]))

            # Leak acdbmgd.dll -> detected
            (dll_dir / "acdbmgd.dll").write_bytes(b"MZ")
            leak = bv.verify_bundle_dir(b)
            self.assertTrue(any("Fuite DLL Autodesk" in e for e in leak["errors"]))

    def test_repo_xml_and_all_years(self):
        csproj = REPO_ROOT / "autocad_plugin" / "KJLAutomationStudioBridge" / "KJLAutomationStudioBridge.csproj"
        ET.parse(csproj)
        txt = csproj.read_text(encoding="utf-8")
        for y in range(2015, 2028):
            self.assertIn(f"'$(AcadYear)' == '{y}'", txt)
        self.assertIn("<AssemblyName>KJLAutomationStudioBridge</AssemblyName>", txt)
        test_csproj = REPO_ROOT / "autocad_plugin" / "KJLAutomationStudioBridge.Tests" / "KJLAutomationStudioBridge.Tests.csproj"
        ET.parse(test_csproj)
        for project_text in (txt, test_csproj.read_text(encoding="utf-8")):
            self.assertIn("<EnableSourceLink>false</EnableSourceLink>", project_text)
            self.assertIn("<EnableSourceControlManagerQueries>false</EnableSourceControlManagerQueries>", project_text)
        pkg = ET.parse(REPO_ROOT / "autocad_plugin" / "KJLAutomationStudioBridge" / "Bundle" / "PackageContents.xml").getroot()
        self.assertEqual(pkg.attrib.get("Name"), "KJLAutomationStudioBridge")
        self.assertNotIn(pkg.attrib.get("ProductCode"), ("{7E4A9B12-6C3D-4F81-9A20-5B1D8E3C2026}", "{3C8F1A04-2D9E-4B70-8E11-9F4C6A2B2015}"))

    def test_powershell_xml_templates_well_formed(self):
        script = (REPO_ROOT / "scripts" / "Build-Verify-Deploy-Bridge.ps1").read_text(encoding="utf-8-sig")
        unit_match = re.search(r"\$unitXml = @'\r?\n(.*?)\r?\n'@", script, re.DOTALL)
        pkg_match = re.search(r"\$pkgXml = @'\r?\n(.*?)\r?\n'@", script, re.DOTALL)
        self.assertIsNotNone(unit_match)
        self.assertIsNotNone(pkg_match)
        replacements = {
            "__BUNDLE_NAME__": "KJLAutomationStudioBridge",
            "__UNIT_ID__": "R25_net8",
            "__UNIT_TFM__": "net8.0-windows",
            "__SERIES_MIN__": "R25.0",
            "__SERIES_MAX__": "R25.1",
            "__APP_VERSION__": "3.0.0",
            "__UNIT_FOLDER__": "R25_net8",
            "__COMMAND_GROUP__": "KJLAUTOSTUDIO",
            "__APP_ID__": "kjl-automation-studio-bridge",
            "__PORT__": "5280",
            "__PRODUCT_CODE__": "{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}",
            "__UPGRADE_CODE__": "{EDA3241E-EF22-4A2B-996F-1B42084C0171}",
        }
        unit = unit_match.group(1)
        package = pkg_match.group(1)
        for key, value in replacements.items():
            unit = unit.replace(key, value)
            package = package.replace(key, value)
        unit = unit.replace("__COMMANDS__", '        <Command Global="KJLASTUDIO_STATUS" Local="KJLASTUDIO_STATUS" />')
        package = package.replace("__COMPONENTS__", unit)
        root = ET.fromstring(package)
        entry = root.find(".//ComponentEntry")
        self.assertIsNotNone(entry)
        self.assertEqual(entry.attrib["ModuleName"], "./Contents/Win64/R25_net8/KJLAutomationStudioBridge.dll")
        runtime = root.find(".//RuntimeRequirements")
        self.assertEqual(runtime.attrib["SeriesMin"], "R25.0")
        self.assertEqual(runtime.attrib["SeriesMax"], "R25.1")


class TestLiveBridgeTcpProbes(unittest.TestCase):
    def test_real_tcp_12_probes_pass_with_token(self):
        srv, port = start_loopback_contract_server(simulated=False, require_token=True, token="tok_secret_99")
        try:
            rep = bv.verify_live_bridge("127.0.0.1", port, token="tok_secret_99", require_token=True)
            self.assertTrue(rep["ok"], rep["tests"])
            self.assertEqual(rep["passed"], 12)
            self.assertEqual(rep["failed"], 0)
        finally:
            srv.shutdown(); srv.server_close()

    def test_rejects_simulated_mock_server(self):
        srv, port = start_loopback_contract_server(simulated=True)
        try:
            rep = bv.verify_live_bridge("127.0.0.1", port)
            self.assertFalse(rep["ok"])
            t02 = next(t for t in rep["tests"] if t["id"] == "T02")
            self.assertEqual(t02["status"], "fail")
            self.assertIn("simulated=true", t02["detail"])
        finally:
            srv.shutdown(); srv.server_close()

    def test_rejects_static_cached_counter(self):
        srv, port = start_loopback_contract_server(simulated=False, static_counter=True)
        try:
            rep = bv.verify_live_bridge("127.0.0.1", port)
            self.assertFalse(rep["ok"])
            t12 = next(t for t in rep["tests"] if t["id"] == "T12")
            self.assertEqual(t12["status"], "fail")
        finally:
            srv.shutdown(); srv.server_close()

    def test_unreachable_port_fails_honestly(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            free_port = s.getsockname()[1]
        rep = bv.verify_live_bridge("127.0.0.1", free_port, timeout=0.5)
        self.assertFalse(rep["ok"])
        self.assertEqual(rep["tests"][0]["status"], "fail")

    def test_rejects_foreign_plugin_on_same_port(self):
        srv, port = start_loopback_contract_server(service="KJLProToolsBridge", app_id="kjl-pro-tools")
        try:
            rep = bv.verify_live_bridge("127.0.0.1", port)
            self.assertFalse(rep["ok"])
            t02 = next(t for t in rep["tests"] if t["id"] == "T02")
            self.assertEqual(t02["status"], "fail")
            self.assertIn("CONFLIT PLUGIN", t02["detail"])
        finally:
            srv.shutdown(); srv.server_close()

    def test_rejects_non_loopback_host(self):
        with self.assertRaises(ValueError):
            bv.verify_live_bridge("8.8.8.8", 5280)


if __name__ == "__main__":
    unittest.main()
