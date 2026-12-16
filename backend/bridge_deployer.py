"""
KJL AutoCAD Automation Studio — Flask Blueprint : Bridge Builder, Verifier & Deployer.
A enregistrer dans le backend Flask existant :
    from bridge_deployer import bridge_bp
    app.register_blueprint(bridge_bp, url_prefix="/api/bridge")

Securite :
- Ecoute uniquement sur 127.0.0.1 (jamais 0.0.0.0).
- Aucune execution shell arbitraire : arguments strictement valides et passes en liste a subprocess.run.
- Ne deploie dans %APPDATA%\\Autodesk\\ApplicationPlugins que si Build-Verify-Deploy-Bridge.ps1
  valide 100% des gates bloquantes (G01..G10).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from flask import Blueprint, Flask, jsonify, request
try:
    from .bridge_verifier import run_csharp_tests, verify_bundle_dir, verify_live_bridge
    from .autocad_inventory import scan_autocad
except ImportError:
    from bridge_verifier import run_csharp_tests, verify_bundle_dir, verify_live_bridge
    from autocad_inventory import scan_autocad

bridge_bp = Blueprint("kjl_bridge", __name__)

REPO_ROOT = Path(__file__).resolve().parent.parent
PS_SCRIPT = REPO_ROOT / "scripts" / "Build-Verify-Deploy-Bridge.ps1"
VALID_YEARS = set(range(2015, 2028))
VALID_STRATEGIES = {"Family", "PerYear"}
VALID_SDK_MODES = {"Hybrid", "NuGet", "Local"}
VALID_CONFIGS = {"Release", "Debug"}
VALID_SCOPES = {"User", "AllUsers", "ProgramFiles", "Custom"}
SAFE_NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_.-]{1,48}$")
SAFE_ID_RE = re.compile(r"^[a-z][a-z0-9._-]{2,64}$")
SAFE_VER_RE = re.compile(r"^\d+\.\d+\.\d+$")
SAFE_PREFIX_RE = re.compile(r"^[A-Z][A-Z0-9_]{1,24}$")
SAFE_HEADER_RE = re.compile(r"^X-[A-Za-z0-9-]{2,40}$")
SAFE_GUID_RE = re.compile(r"^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$")

DEFAULT_BUNDLE_NAME = "KJLAutomationStudioBridge"
DEFAULT_APP_ID = "kjl-automation-studio-bridge"
DEFAULT_COMMAND_GROUP = "KJLAUTOSTUDIO"
DEFAULT_COMMAND_PREFIX = "KJLASTUDIO_"
DEFAULT_AUTH_HEADER = "X-KJL-Studio-Token"
DEFAULT_PRODUCT_CODE = "{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}"
DEFAULT_UPGRADE_CODE = "{EDA3241E-EF22-4A2B-996F-1B42084C0171}"
DEFAULT_APP_VERSION = "3.0.0"
DEFAULT_BRIDGE_PORT = 5280


def _run_ps(extra_args: list[str], timeout: int = 300) -> subprocess.CompletedProcess[str]:
    if os.name != "nt":
        raise RuntimeError("La compilation/deploiement Windows ApplicationPlugins requiert Windows + PowerShell.")
    cmd = [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        str(PS_SCRIPT),
        *extra_args,
    ]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=str(REPO_ROOT))


@bridge_bp.get("/ping")
def api_ping():
    """Sonde de disponibilite legere (utilisee par `npm run dev` pour attendre le backend)."""
    return jsonify({
        "ok": True,
        "service": "kjl-bridge-backend",
        "windows": os.name == "nt",
        "bundle": DEFAULT_BUNDLE_NAME,
        "port": int(os.environ.get("KJL_FLASK_PORT", "5000")),
        "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })


@bridge_bp.get("/environment")
def inspect_environment():
    try:
        proc = _run_ps(["-InspectEnv"], timeout=30)
        if proc.returncode != 0:
            return jsonify({"ok": False, "error": proc.stderr or proc.stdout}), 500
        return jsonify(json.loads(proc.stdout))
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "error": str(exc)}), 500


@bridge_bp.get("/inventory")
def api_inventory():
    """Inventaire REEL (lecture seule) des installations AutoCAD du poste + detection de conflits plugins."""
    bundle_name = str(request.args.get("bundle", DEFAULT_BUNDLE_NAME))
    product_code = str(request.args.get("productCode", DEFAULT_PRODUCT_CODE))
    upgrade_code = str(request.args.get("upgradeCode", DEFAULT_UPGRADE_CODE))
    if not SAFE_NAME_RE.match(bundle_name):
        return jsonify({"ok": False, "error": "Nom de bundle invalide."}), 400
    if not SAFE_GUID_RE.match(product_code) or not SAFE_GUID_RE.match(upgrade_code):
        return jsonify({"ok": False, "error": "ProductCode / UpgradeCode GUID invalide."}), 400
    try:
        report = scan_autocad(bundle_name=bundle_name, product_code=product_code, upgrade_code=upgrade_code)
        return jsonify(report), 200
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "windows": os.name == "nt", "error": f"Inventaire AutoCAD impossible : {exc}"}), 200


@bridge_bp.post("/pipeline")
def run_pipeline():
    data = request.get_json(silent=True) or {}
    targets = [int(y) for y in data.get("targets", [2026]) if str(y).isdigit() and int(y) in VALID_YEARS]
    if not targets:
        return jsonify({"ok": False, "error": "Aucune cible AutoCAD valide (2015-2027)."}), 400

    strategy = data.get("strategy", "Family")
    sdk_mode = data.get("sdkMode", "Hybrid")
    configuration = data.get("configuration", "Release")
    scope = data.get("scope", "User")
    bundle_name = str(data.get("bundleName", DEFAULT_BUNDLE_NAME))
    app_id = str(data.get("appId", DEFAULT_APP_ID))
    command_group = str(data.get("commandGroup", DEFAULT_COMMAND_GROUP))
    command_prefix = str(data.get("commandPrefix", DEFAULT_COMMAND_PREFIX))
    auth_header = str(data.get("authHeader", DEFAULT_AUTH_HEADER))
    product_code = str(data.get("productCode", DEFAULT_PRODUCT_CODE))
    upgrade_code = str(data.get("upgradeCode", DEFAULT_UPGRADE_CODE))
    app_version = str(data.get("appVersion", DEFAULT_APP_VERSION))
    port = int(data.get("port", DEFAULT_BRIDGE_PORT))
    verify_only = bool(data.get("verifyOnly", False))

    if strategy not in VALID_STRATEGIES or sdk_mode not in VALID_SDK_MODES:
        return jsonify({"ok": False, "error": "Parametre strategy/sdkMode invalide."}), 400
    if configuration not in VALID_CONFIGS or scope not in VALID_SCOPES:
        return jsonify({"ok": False, "error": "Parametre configuration/scope invalide."}), 400
    if not SAFE_NAME_RE.match(bundle_name) or not SAFE_VER_RE.match(app_version):
        return jsonify({"ok": False, "error": "Nom de bundle ou version SemVer invalide."}), 400
    if not SAFE_ID_RE.match(app_id) or not SAFE_PREFIX_RE.match(command_group) or not SAFE_PREFIX_RE.match(command_prefix):
        return jsonify({"ok": False, "error": "Identifiant unique appId, groupe ou prefixe de commandes invalide."}), 400
    if not SAFE_HEADER_RE.match(auth_header):
        return jsonify({"ok": False, "error": "Nom d'en-tete HTTP authHeader invalide (attendu X-...)."}), 400
    if not SAFE_GUID_RE.match(product_code) or not SAFE_GUID_RE.match(upgrade_code):
        return jsonify({"ok": False, "error": "ProductCode / UpgradeCode GUID invalide."}), 400
    if not (1024 <= port <= 65535):
        return jsonify({"ok": False, "error": "Port hors plage 1024-65535."}), 400

    with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tmp:
        report_path = tmp.name

    try:
        args = [
            "-Targets", ",".join(str(y) for y in sorted(set(targets))),
            "-Strategy", strategy,
            "-SdkMode", sdk_mode,
            "-Configuration", configuration,
            "-Scope", scope,
            "-BundleName", bundle_name,
            "-AppId", app_id,
            "-CommandGroup", command_group,
            "-CommandPrefix", command_prefix,
            "-AuthHeader", auth_header,
            "-ProductCode", product_code,
            "-UpgradeCode", upgrade_code,
            "-AppVersion", app_version,
            "-Port", str(port),
            "-JsonReport", report_path,
        ]
        if scope == "Custom" and data.get("customPluginsDir"):
            args += ["-CustomPluginsDir", str(data["customPluginsDir"])]
        if data.get("requireToken") and data.get("authToken"):
            args += ["-RequireToken", "-AuthToken", str(data["authToken"])]
        if verify_only:
            args.append("-VerifyOnly")

        proc = _run_ps(args, timeout=600)
        report = {}
        if os.path.exists(report_path) and os.path.getsize(report_path) > 0:
            report = json.loads(Path(report_path).read_text(encoding="utf-8-sig"))
        return jsonify({
            "ok": proc.returncode == 0,
            "exitCode": proc.returncode,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
            "report": report,
        }), (200 if proc.returncode in (0, 2) else 500)
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "error": str(exc)}), 500
    finally:
        try:
            os.remove(report_path)
        except OSError:
            pass


@bridge_bp.post("/rollback")
def rollback_bundle():
    data = request.get_json(silent=True) or {}
    args = ["-Rollback"]
    if data.get("backupName"):
        args += ["-BackupName", str(data["backupName"])]
    try:
        proc = _run_ps(args, timeout=60)
        return jsonify({"ok": proc.returncode == 0, "stdout": proc.stdout, "stderr": proc.stderr})
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "error": str(exc)}), 500


@bridge_bp.post("/uninstall")
def uninstall_bundle():
    try:
        proc = _run_ps(["-Uninstall"], timeout=60)
        return jsonify({"ok": proc.returncode == 0, "stdout": proc.stdout, "stderr": proc.stderr})
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "error": str(exc)}), 500


@bridge_bp.post("/verify-live")
def api_verify_live():
    data = request.get_json(silent=True) or {}
    port = int(data.get("port", DEFAULT_BRIDGE_PORT))
    if not (1024 <= port <= 65535):
        return jsonify({"ok": False, "error": "Port invalide (1024-65535)."}), 400
    token = str(data.get("authToken", ""))
    require_token = bool(data.get("requireToken", False))
    auth_header = str(data.get("authHeader", DEFAULT_AUTH_HEADER))
    expected_app_id = str(data.get("appId", DEFAULT_APP_ID))
    expected_service = str(data.get("bundleName", DEFAULT_BUNDLE_NAME))
    report = verify_live_bridge(
        "127.0.0.1", port, token=token, require_token=require_token,
        auth_header=auth_header, expected_app_id=expected_app_id, expected_service=expected_service,
    )
    return jsonify(report), 200


@bridge_bp.post("/verify-bundle")
def api_verify_bundle():
    data = request.get_json(silent=True) or {}
    bundle_name = str(data.get("bundleName", DEFAULT_BUNDLE_NAME))
    if not SAFE_NAME_RE.match(bundle_name):
        return jsonify({"ok": False, "error": "Nom de bundle invalide."}), 400
    bundle_dir = str(data.get("bundleDir", "")).strip()
    if not bundle_dir:
        appdata = os.environ.get("APPDATA", "")
        bundle_dir = str(Path(appdata) / "Autodesk" / "ApplicationPlugins" / f"{bundle_name}.bundle") if appdata else str(REPO_ROOT / ".staging" / f"{bundle_name}.bundle")
    report = verify_bundle_dir(bundle_dir)
    return jsonify(report), 200


@bridge_bp.post("/run-tests")
def api_run_tests():
    report = run_csharp_tests(REPO_ROOT)
    return jsonify(report), 200


@bridge_bp.route("/proxy/<path:subpath>", methods=["GET", "POST"])
def proxy_to_autocad(subpath: str):
    port = int(request.args.get("port", DEFAULT_BRIDGE_PORT))
    if not (1024 <= port <= 65535):
        return jsonify({"ok": False, "error": "Port invalide"}), 400
    extra_qs = urllib.parse.urlencode([(k, v) for k, v in request.args.items() if k != "port"])
    url = f"http://127.0.0.1:{port}/{subpath.lstrip('/')}" + (f"?{extra_qs}" if extra_qs else "")
    headers = {"Content-Type": "application/json"}
    token = request.headers.get(DEFAULT_AUTH_HEADER)
    if token:
        headers[DEFAULT_AUTH_HEADER] = token
    # Support custom auth header if the user customized it for isolation
    for hdr_name, hdr_val in request.headers.items():
        if hdr_name.lower().startswith("x-kjl-") and hdr_name.lower() != "x-kjl-token":
            headers[hdr_name] = hdr_val
    body = request.get_data() if request.method == "POST" else None
    req = urllib.request.Request(url, data=body, headers=headers, method=request.method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.read(), resp.status, {"Content-Type": "application/json; charset=utf-8"}
    except urllib.error.HTTPError as err:
        return err.read(), err.code, {"Content-Type": "application/json; charset=utf-8"}
    except Exception as exc:  # noqa: BLE001
        return jsonify({"ok": False, "error": f"Bridge AutoCAD injoignable ({url}) : {exc}"}), 502


if __name__ == "__main__":
    app = Flask(__name__)
    app.register_blueprint(bridge_bp, url_prefix="/api/bridge")

    @app.after_request
    def _cors(resp):
        origin = request.headers.get("Origin", "")
        if origin.startswith("http://127.0.0.1") or origin.startswith("http://localhost"):
            req_hdrs = request.headers.get("Access-Control-Request-Headers", "")
            allow_hdrs = ["Content-Type", DEFAULT_AUTH_HEADER]
            for h in [x.strip() for x in req_hdrs.split(",") if x.strip()]:
                if h.lower().startswith("x-kjl-") and h.lower() != "x-kjl-token" and h not in allow_hdrs:
                    allow_hdrs.append(h)
            resp.headers["Access-Control-Allow-Origin"] = origin
            resp.headers["Access-Control-Allow-Headers"] = ", ".join(allow_hdrs)
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
        return resp

    # Port configurable via KJL_FLASK_PORT (orchestrateur `npm run dev`) — loopback uniquement.
    app.run(host="127.0.0.1", port=int(os.environ.get("KJL_FLASK_PORT", "5000")), debug=False)
