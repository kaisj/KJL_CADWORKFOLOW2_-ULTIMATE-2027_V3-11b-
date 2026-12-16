"""
KJL AutoCAD Automation Studio — Verificateur REEL du Bridge (100% stdlib Python, ZERO mock).

Fonctionnalites :
  1. inspect_pe_dll(path)        : parse les vrais en-tetes MZ / PE32+ / COFF / CLR, TFM, SHA-256, marqueurs AutoCAD.
  2. verify_bundle_dir(path)     : verifie un vrai dossier .bundle sur disque (XML, GUID, SeriesMin/Max, DLLs, fuites, SHA-256).
  3. verify_live_bridge(...)     : execute 12 vraies sondes TCP/HTTP sur 127.0.0.1:<port> (rejette simulated=true,
                                   verifie l'echo nonce, selftest, pipeline dry-run, 400/401/404, CORS, concurrence).
  4. run_csharp_tests(repo_root) : execute reellement `dotnet run --project autocad_plugin/KJLAutomationStudioBridge.Tests`.

CLI :
  python backend/bridge_verifier.py --port 5280
  python backend/bridge_verifier.py --bundle "%APPDATA%\\Autodesk\\ApplicationPlugins\\KJLAutomationStudioBridge.bundle"
  python backend/bridge_verifier.py --csharp-tests --json report.json
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import http.client
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

FORBIDDEN_AUTODESK_DLLS = {
    "acmgd.dll",
    "acdbmgd.dll",
    "accoremgd.dll",
    "adwindows.dll",
    "acdbmgdbrep.dll",
}

GUID_RE = re.compile(r"^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$")
HEX_HANDLE_RE = re.compile(r"^[0-9A-Fa-f]+$")
TFM_RE = re.compile(rb"\.NET(?:Framework|CoreApp),Version=v\d+\.\d+(?:\.\d+)?")

DEFAULT_APP_ID = "kjl-automation-studio-bridge"
DEFAULT_SERVICE_NAME = "KJLAutomationStudioBridge"
DEFAULT_AUTH_HEADER = "X-KJL-Studio-Token"
DEFAULT_PORT = 5280

REQUIRED_MARKERS = (
    "IExtensionApplication",
    "ExtensionApplicationAttribute",
    "CommandClassAttribute",
    "KJLASTUDIO_SELFTEST",
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def inspect_pe_bytes(data: bytes, filename: str = "KJLAutomationStudioBridge.dll", expected_clr: str | None = None) -> dict[str, Any]:
    """Analyse binaire reelle d'une DLL Windows PE/COFF/CLR."""
    digest = hashlib.sha256(data).hexdigest().upper()
    errors: list[str] = []
    warnings: list[str] = []

    if filename.lower() in FORBIDDEN_AUTODESK_DLLS:
        errors.append(f"DLL Autodesk interdite dans le bundle (CopyLocal=true) : {filename}")

    if len(data) < 64 or data[0:2] != b"MZ":
        return {
            "ok": False, "filename": filename, "sizeBytes": len(data), "sha256": digest,
            "isPe": False, "isPe32Plus": False, "machine": "N/A", "hasClr": False,
            "targetFramework": None, "markers": {}, "errors": errors + ["Signature DOS MZ absente."], "warnings": warnings,
        }

    pe_offset = struct.unpack_from("<I", data, 0x3C)[0]
    if pe_offset + 26 > len(data) or data[pe_offset:pe_offset + 4] != b"PE\x00\x00":
        return {
            "ok": False, "filename": filename, "sizeBytes": len(data), "sha256": digest,
            "isPe": False, "isPe32Plus": False, "machine": "N/A", "hasClr": False,
            "targetFramework": None, "markers": {}, "errors": errors + ["Signature PE\\0\\0 absente ou offset invalide."], "warnings": warnings,
        }

    machine = struct.unpack_from("<H", data, pe_offset + 4)[0]
    opt_size = struct.unpack_from("<H", data, pe_offset + 20)[0]
    opt_off = pe_offset + 24
    magic = struct.unpack_from("<H", data, opt_off)[0]
    is_pe32_plus = magic == 0x020B
    machine_hex = f"0x{machine:04X}"

    if machine != 0x8664:
        errors.append(f"Architecture {machine_hex} non conforme (attendu 0x8664 AMD64/x64).")
    if not is_pe32_plus:
        errors.append(f"OptionalHeader Magic 0x{magic:04X} (attendu 0x020B PE32+).")

    # DataDirectory[14] = COM Descriptor / CLR Runtime Header
    clr_dir_off = opt_off + (224 if is_pe32_plus else 208)
    clr_rva = 0
    clr_size = 0
    if opt_size >= (232 if is_pe32_plus else 216) and clr_dir_off + 8 <= len(data):
        clr_rva, clr_size = struct.unpack_from("<II", data, clr_dir_off)
    has_clr = clr_rva > 0 and clr_size >= 72
    if not has_clr:
        errors.append("En-tete CLR .NET absent (DataDirectory[14] vide — binaire non manage).")

    tfm_match = TFM_RE.search(data)
    tfm = tfm_match.group(0).decode("ascii", errors="ignore") if tfm_match else None
    if expected_clr and tfm != expected_clr:
        errors.append(f"TargetFrameworkAttribute={tfm or 'introuvable'} (attendu {expected_clr}).")
    elif not tfm:
        warnings.append("TargetFrameworkAttribute non detecte dans les metadonnees.")

    markers = {m: (m.encode("ascii") in data) for m in REQUIRED_MARKERS}
    if filename.lower() not in FORBIDDEN_AUTODESK_DLLS:
        missing = [m for m, ok in markers.items() if not ok]
        if missing:
            warnings.append("Marqueurs AutoCAD absents : " + ", ".join(missing))

    return {
        "ok": len(errors) == 0,
        "filename": filename,
        "sizeBytes": len(data),
        "sha256": digest,
        "isPe": True,
        "isPe32Plus": is_pe32_plus,
        "machine": machine_hex,
        "hasClr": has_clr,
        "clrRva": f"0x{clr_rva:X}",
        "targetFramework": tfm,
        "markers": markers,
        "errors": errors,
        "warnings": warnings,
    }


def inspect_pe_dll(path: str | Path, expected_clr: str | None = None) -> dict[str, Any]:
    p = Path(path)
    if not p.is_file():
        return {"ok": False, "filename": p.name, "errors": [f"Fichier introuvable : {p}"], "warnings": []}
    res = inspect_pe_bytes(p.read_bytes(), p.name, expected_clr=expected_clr)
    res["path"] = str(p)
    if os.name == "nt":
        ads = Path(str(p) + ":Zone.Identifier")
        if ads.exists():
            res["warnings"].append("Flux NTFS Zone.Identifier present (executez Unblock-File).")
    return res


def verify_bundle_dir(bundle_dir: str | Path) -> dict[str, Any]:
    """Verifie integralement un vrai dossier .bundle sur disque."""
    root = Path(bundle_dir)
    errors: list[str] = []
    warnings: list[str] = []
    inspected: list[dict[str, Any]] = []
    components_info: list[dict[str, Any]] = []

    if not root.is_dir():
        return {"ok": False, "bundleDir": str(root), "errors": [f"Dossier bundle introuvable : {root}"], "warnings": [], "dlls": [], "components": []}

    # 1. Fuites DLL Autodesk
    for dll in root.rglob("*.dll"):
        if dll.name.lower() in FORBIDDEN_AUTODESK_DLLS:
            errors.append(f"Fuite DLL Autodesk : {dll.relative_to(root)}")

    # 2. PackageContents.xml
    pkg_path = root / "PackageContents.xml"
    if not pkg_path.is_file():
        errors.append("PackageContents.xml absent a la racine du .bundle.")
    else:
        try:
            xml_root = ET.parse(pkg_path).getroot()
            if xml_root.tag != "ApplicationPackage":
                errors.append("Racine XML <ApplicationPackage> attendue.")
            if xml_root.attrib.get("SchemaVersion") != "1.0":
                errors.append("SchemaVersion='1.0' requis.")
            pc = xml_root.attrib.get("ProductCode", "")
            uc = xml_root.attrib.get("UpgradeCode", "")
            if not GUID_RE.match(pc):
                errors.append(f"ProductCode GUID invalide : {pc}")
            if not GUID_RE.match(uc):
                errors.append(f"UpgradeCode GUID invalide : {uc}")
            if pc and pc == uc:
                errors.append("ProductCode et UpgradeCode identiques.")

            ranges: list[tuple[float, float, str]] = []
            comps = xml_root.findall("Components")
            if not comps:
                errors.append("Aucun bloc <Components> dans PackageContents.xml.")
            for c in comps:
                rr = c.find("RuntimeRequirements")
                ce = c.find("ComponentEntry")
                if rr is None or ce is None:
                    errors.append("RuntimeRequirements ou ComponentEntry manquant.")
                    continue
                smin_s = rr.attrib.get("SeriesMin", "")
                smax_s = rr.attrib.get("SeriesMax", "")
                try:
                    smin = float(smin_s.lstrip("R"))
                    smax = float(smax_s.lstrip("R"))
                except ValueError:
                    errors.append(f"Serie invalide : {smin_s}..{smax_s}")
                    continue
                if smin > smax:
                    errors.append(f"SeriesMin > SeriesMax : {smin_s}..{smax_s}")
                for pmin, pmax, plabel in ranges:
                    if smin <= pmax and smax >= pmin:
                        errors.append(f"Chevauchement : {smin_s}..{smax_s} coupe {plabel}")
                ranges.append((smin, smax, f"{smin_s}..{smax_s}"))

                mod_rel = ce.attrib.get("ModuleName", "").lstrip("./").replace("\\", "/")
                mod_path = root / mod_rel
                components_info.append({"seriesMin": smin_s, "seriesMax": smax_s, "module": mod_rel, "exists": mod_path.is_file()})
                if not mod_path.is_file():
                    errors.append(f"ModuleName introuvable : {mod_rel}")
                else:
                    pe = inspect_pe_dll(mod_path)
                    inspected.append(pe)
                    for e in pe["errors"]:
                        errors.append(f"{mod_rel}: {e}")
                    for w in pe["warnings"]:
                        warnings.append(f"{mod_rel}: {w}")
        except ET.ParseError as exc:
            errors.append(f"PackageContents.xml mal forme : {exc}")

    # 3. Manifeste SHA-256
    manifest_path = root / "bundle.manifest.json"
    manifest_checked = 0
    if manifest_path.is_file():
        try:
            mf = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
            files = mf.get("files", {})
            for rel, expected_hash in files.items():
                fp = root / rel.replace("\\", "/")
                if not fp.is_file():
                    errors.append(f"Fichier du manifeste absent : {rel}")
                    continue
                actual = sha256_file(fp)
                manifest_checked += 1
                if actual.upper() != str(expected_hash).upper():
                    errors.append(f"Mismatch SHA-256 : {rel} (attendu {str(expected_hash)[:12]}..., reel {actual[:12]}...)")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"bundle.manifest.json illisible : {exc}")
    else:
        warnings.append("bundle.manifest.json absent (aucun controle d'integrite SHA-256 possible).")

    return {
        "ok": len(errors) == 0,
        "bundleDir": str(root),
        "components": components_info,
        "dlls": inspected,
        "manifestFilesChecked": manifest_checked,
        "errors": errors,
        "warnings": warnings,
    }


def _http_call(host: str, port: int, method: str, path: str, body: str | None = None,
               headers: dict[str, str] | None = None, timeout: float = 4.0) -> dict[str, Any]:
    t0 = time.perf_counter()
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        hdrs = {"Connection": "close"}
        if body is not None:
            hdrs["Content-Type"] = "application/json"
        if headers:
            hdrs.update(headers)
        conn.request(method, path, body=body.encode("utf-8") if body is not None else None, headers=hdrs)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        ms = round((time.perf_counter() - t0) * 1000.0, 2)
        parsed: Any = None
        if raw.strip():
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                parsed = raw
        return {
            "status": resp.status,
            "headers": {k.lower(): v for k, v in resp.getheaders()},
            "data": parsed,
            "raw": raw,
            "ms": ms,
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "status": 0, "headers": {}, "data": None, "raw": "",
            "ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "error": str(exc),
        }
    finally:
        conn.close()


def verify_live_bridge(
    host: str = "127.0.0.1",
    port: int = DEFAULT_PORT,
    token: str = "",
    require_token: bool = False,
    timeout: float = 4.0,
    auth_header: str = DEFAULT_AUTH_HEADER,
    expected_app_id: str | None = DEFAULT_APP_ID,
    expected_service: str | None = DEFAULT_SERVICE_NAME,
) -> dict[str, Any]:
    """Execute 12 vraies sondes TCP/HTTP contre KJLAutomationStudioBridge (anti-mock + anti-confusion plugin)."""
    if host not in ("127.0.0.1", "localhost"):
        raise ValueError("Verification limitee au loopback (127.0.0.1 / localhost).")

    tests: list[dict[str, Any]] = []
    auth = {auth_header: token} if token else {}

    def add(tid: str, name: str, status: str, detail: str, ms: float = 0.0, http_status: int = 0) -> None:
        tests.append({"id": tid, "name": name, "status": status, "detail": detail, "elapsedMs": round(ms, 2), "httpStatus": http_status})

    # T01 — Socket TCP brute
    t0 = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            pass
        add("T01", "Connexion TCP loopback", "pass", f"Socket ouverte sur {host}:{port}", (time.perf_counter() - t0) * 1000)
    except OSError as exc:
        add("T01", "Connexion TCP loopback", "fail", f"Port {host}:{port} injoignable : {exc}", (time.perf_counter() - t0) * 1000)
        return _finalize_live(host, port, tests, None)

    # T02 — GET /health (anti-mock strict)
    h = _http_call(host, port, "GET", "/health", timeout=timeout)
    hd = h["data"] if isinstance(h["data"], dict) else {}
    if h["status"] != 200 or not hd.get("ok"):
        add("T02", "GET /health (anti-mock)", "fail", f"HTTP {h['status']} {h['error'] or h['raw'][:120]}", h["ms"], h["status"])
        return _finalize_live(host, port, tests, None)
    if hd.get("simulated") is True:
        add("T02", "GET /health (anti-mock)", "fail", "REJETE : le serveur renvoie simulated=true (mock detecte).", h["ms"], 200)
        return _finalize_live(host, port, tests, hd)
    if hd.get("host") != "127.0.0.1" or int(hd.get("pid") or 0) <= 0:
        add("T02", "GET /health (anti-mock)", "fail", f"Champs host/pid invalides : host={hd.get('host')} pid={hd.get('pid')}", h["ms"], 200)
        return _finalize_live(host, port, tests, hd)
    got_service = str(hd.get("service") or "")
    got_app_id = str(hd.get("appId") or "")
    if (expected_service and got_service and got_service != expected_service) or (expected_app_id and got_app_id and got_app_id != expected_app_id):
        add("T02", "GET /health (identite unique)", "fail", f"CONFLIT PLUGIN : {got_service} (appId={got_app_id or 'absent'}) repond sur :{port} au lieu de {expected_service} ({expected_app_id}). Changez le port.", h["ms"], 200)
        return _finalize_live(host, port, tests, hd)
    add("T02", "GET /health (anti-mock & identite)", "pass", f"{got_service} v{hd.get('version')} · id={got_app_id or '?'} · PID={hd.get('pid')} · {hd.get('target')} · simulated=false", h["ms"], 200)

    # T03 — GET /api/v1/ping?nonce=... (anti-cache / preuve dynamique)
    nonce = uuid.uuid4().hex
    p = _http_call(host, port, "GET", f"/api/v1/ping?nonce={nonce}", timeout=timeout)
    pd = p["data"] if isinstance(p["data"], dict) else {}
    if p["status"] == 200 and pd.get("nonce") == nonce and pd.get("simulated") is not True:
        add("T03", "Echo nonce /api/v1/ping", "pass", f"Nonce verifie ({nonce[:10]}...) seq={pd.get('requestSeq')}", p["ms"], 200)
    else:
        add("T03", "Echo nonce /api/v1/ping", "fail", f"HTTP {p['status']} · nonce attendu {nonce[:10]}", p["ms"], p["status"])

    # T04 — GET /api/v1/capabilities
    c = _http_call(host, port, "GET", "/api/v1/capabilities", headers=auth, timeout=timeout)
    cd = c["data"] if isinstance(c["data"], dict) else {}
    eps = cd.get("endpoints") if isinstance(cd.get("endpoints"), list) else []
    has_pipe = any("/api/v1/pipeline/execute" in str(x) for x in eps)
    if c["status"] == 200 and cd.get("ok") and has_pipe:
        add("T04", "Contrat /api/v1/capabilities", "pass", f"Contrat v{cd.get('contractVersion')} · {len(eps)} endpoints · pipeline atomique OK", c["ms"], 200)
    else:
        add("T04", "Contrat /api/v1/capabilities", "fail", f"HTTP {c['status']} · pipeline/execute present={has_pipe}", c["ms"], c["status"])

    # T05 — POST /api/v1/selftest
    st = _http_call(host, port, "POST", "/api/v1/selftest", body="{}", headers=auth, timeout=timeout)
    std = st["data"] if isinstance(st["data"], dict) else {}
    if st["status"] == 200 and std.get("passed") is True and std.get("simulated") is not True:
        checks = std.get("checks") or []
        add("T05", "Self-test natif (Lock+Tx+Rollback)", "pass", f"{len(checks)} controle(s) interne(s) PASS", st["ms"], 200)
    else:
        add("T05", "Self-test natif (Lock+Tx+Rollback)", "fail", f"HTTP {st['status']} · {st['raw'][:140]}", st["ms"], st["status"])

    # T06 — GET /api/v1/document/active
    doc = _http_call(host, port, "GET", "/api/v1/document/active", headers=auth, timeout=timeout)
    dd = doc["data"] if isinstance(doc["data"], dict) else {}
    if doc["status"] == 200 and isinstance(dd.get("document"), dict) and dd["document"].get("identity"):
        d = dd["document"]
        add("T06", "Document actif (FingerprintGuid)", "pass", f"{d.get('name')} · id={str(d.get('identity'))[:18]} · {d.get('modelSpaceCount')} ent.", doc["ms"], 200)
    elif doc["status"] == 409:
        add("T06", "Document actif (FingerprintGuid)", "warn", "Aucun DWG ouvert dans AutoCAD (HTTP 409). Ouvrez un dessin pour tester la DB.", doc["ms"], 409)
    else:
        add("T06", "Document actif (FingerprintGuid)", "fail", f"HTTP {doc['status']} · {doc['raw'][:120]}", doc["ms"], doc["status"])

    # T07 — GET /api/v1/layers & /blocks (handles hex, zero objectId)
    ly = _http_call(host, port, "GET", "/api/v1/layers", headers=auth, timeout=timeout)
    bk = _http_call(host, port, "GET", "/api/v1/blocks", headers=auth, timeout=timeout)
    if ly["status"] == 200 and bk["status"] == 200 and isinstance(ly["data"], dict) and isinstance(bk["data"], dict):
        layers = ly["data"].get("layers") or []
        bad_h = [l for l in layers if not HEX_HANDLE_RE.match(str(l.get("handle", ""))) or "objectId" in l]
        if bad_h:
            add("T07", "Calques & Blocs (Handles hex)", "fail", f"{len(bad_h)} calque(s) avec Handle invalide ou objectId expose", ly["ms"] + bk["ms"], 200)
        else:
            add("T07", "Calques & Blocs (Handles hex)", "pass", f"{len(layers)} calque(s) · {bk['data'].get('count', 0)} bloc(s) · 0 ObjectId", ly["ms"] + bk["ms"], 200)
    elif ly["status"] == 409:
        add("T07", "Calques & Blocs (Handles hex)", "warn", "Aucun DWG actif (HTTP 409).", ly["ms"], 409)
    else:
        add("T07", "Calques & Blocs (Handles hex)", "fail", f"layers={ly['status']} blocks={bk['status']}", ly["ms"] + bk["ms"], ly["status"])

    # T08 — POST /api/v1/selection/query (avec briques d'options)
    sq_body = json.dumps({"space": "Model", "skipLocked": True, "deduplicate": True, "tolerance": 0.01, "sortBy": "handle", "limit": 20})
    sq = _http_call(host, port, "POST", "/api/v1/selection/query", body=sq_body, headers=auth, timeout=timeout)
    sqd = sq["data"] if isinstance(sq["data"], dict) else {}
    if sq["status"] == 200 and isinstance(sqd.get("entities"), list):
        ents = sqd["entities"]
        has_oid = any("objectId" in e for e in ents if isinstance(e, dict))
        add("T08", "Selection + briques d'options", "fail" if has_oid else "pass",
            "objectId interdit detecte" if has_oid else f"total={sqd.get('totalMatched')} · retourne={len(ents)}", sq["ms"], 200)
    elif sq["status"] == 409:
        add("T08", "Selection + briques d'options", "warn", "Aucun DWG actif (HTTP 409).", sq["ms"], 409)
    else:
        add("T08", "Selection + briques d'options", "fail", f"HTTP {sq['status']} · {sq['raw'][:120]}", sq["ms"], sq["status"])

    # T09 — Garde ecriture non-destructive + Pipeline atomique dry-run
    cr = _http_call(host, port, "POST", "/api/v1/entities/create",
                    body=json.dumps({"kind": "LINE", "x1": 0, "y1": 0, "x2": 10, "y2": 10, "simulation": True}),
                    headers=auth, timeout=timeout)
    crd = cr["data"] if isinstance(cr["data"], dict) else {}
    pipe_body = json.dumps({
        "name": "kjl-live-verify", "simulation": True, "atomic": True, "rollbackOnError": True,
        "steps": [
            {"id": "s1", "op": "select", "label": "Select", "params": {"limit": 10}},
            {"id": "s2", "op": "guard", "label": "Guard", "params": {"min": 0}},
            {"id": "s3", "op": "snapshot", "label": "Checkpoint", "params": {"tag": "verify"}},
        ],
    })
    pp = _http_call(host, port, "POST", "/api/v1/pipeline/execute", body=pipe_body, headers=auth, timeout=timeout)
    ppd = pp["data"] if isinstance(pp["data"], dict) else {}
    create_safe = cr["status"] == 200 and crd.get("created") is not True
    if create_safe and pp["status"] == 200 and ppd.get("ok") and ppd.get("committed") is False:
        add("T09", "Garde dry-run & Pipeline atomique", "pass", f"0 ecriture DWG · {len(ppd.get('steps') or [])} etapes · committed=false", cr["ms"] + pp["ms"], 200)
    elif create_safe and pp["status"] == 409:
        add("T09", "Garde dry-run & Pipeline atomique", "warn", "Create dry-run OK ; pipeline en attente d'un DWG actif (409).", cr["ms"] + pp["ms"], 409)
    else:
        add("T09", "Garde dry-run & Pipeline atomique", "fail", f"create={cr['status']}(created={crd.get('created')}) pipe={pp['status']}", cr["ms"] + pp["ms"], pp["status"])

    # T10 — Gestion d'erreurs HTTP 400 & 404
    r400 = _http_call(host, port, "POST", "/api/v1/selection/query", body="{malformed", headers=auth, timeout=timeout)
    r404 = _http_call(host, port, "GET", "/api/v1/__nonexistent_probe__", headers=auth, timeout=timeout)
    if r400["status"] == 400 and r404["status"] == 404:
        add("T10", "Erreurs protocole (400 / 404)", "pass", "JSON invalide -> 400 · route inconnue -> 404", r400["ms"] + r404["ms"], 200)
    else:
        add("T10", "Erreurs protocole (400 / 404)", "fail", f"Attendu 400/404, recu {r400['status']}/{r404['status']}", r400["ms"] + r404["ms"], r400["status"])

    # T11 — Securite CORS externe + auth_header dedie
    cors_bad = _http_call(host, port, "OPTIONS", "/health", headers={"Origin": "https://evil.example.invalid"}, timeout=timeout)
    cors_ok = "access-control-allow-origin" not in cors_bad["headers"]
    if require_token or hd.get("requireToken") is True:
        r401 = _http_call(host, port, "GET", "/api/v1/capabilities", headers={auth_header: "invalid_probe_000"}, timeout=timeout)
        tok_ok = r401["status"] == 401
        add("T11", f"Securite CORS & {auth_header}", "pass" if (cors_ok and tok_ok) else "fail",
            f"CORS externe bloque={cors_ok} · mauvais token HTTP {r401['status']}", cors_bad["ms"] + r401["ms"], r401["status"])
    else:
        add("T11", f"Securite CORS & {auth_header}", "warn" if cors_ok else "fail",
            f"CORS externe bloque ; {auth_header} desactive (loopback seul)" if cors_ok else "CORS externe autorise a tort !", cors_bad["ms"], cors_bad["status"])

    # T12 — Rafale concurrente (4 requetes) + incrementation totalRequests
    before = _http_call(host, port, "GET", "/health", timeout=timeout)
    b_cnt = int((before["data"] or {}).get("totalRequests", 0)) if isinstance(before["data"], dict) else 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_http_call, host, port, "GET", "/health", None, None, timeout) for _ in range(4)]
        burst = [f.result() for f in futs]
    after = _http_call(host, port, "GET", "/health", timeout=timeout)
    a_cnt = int((after["data"] or {}).get("totalRequests", 0)) if isinstance(after["data"], dict) else 0
    lats = [b["ms"] for b in burst]
    all_200 = all(b["status"] == 200 for b in burst)
    delta = a_cnt - b_cnt
    if all_200 and delta >= 5:
        add("T12", "Concurrence & compteur reel", "pass",
            f"4/4 OK · delta totalRequests=+{delta} · min/moy/max={min(lats):.1f}/{sum(lats)/len(lats):.1f}/{max(lats):.1f} ms", sum(lats) / len(lats), 200)
    else:
        add("T12", "Concurrence & compteur reel", "fail",
            f"all200={all_200} · delta totalRequests=+{delta} (attendu >= 5, serveur statique/cache ?)", sum(lats), 200 if all_200 else 0)

    return _finalize_live(host, port, tests, hd)


def _finalize_live(host: str, port: int, tests: list[dict[str, Any]], health: dict[str, Any] | None) -> dict[str, Any]:
    passed = sum(1 for t in tests if t["status"] == "pass")
    warns = sum(1 for t in tests if t["status"] == "warn")
    failed = sum(1 for t in tests if t["status"] == "fail")
    return {
        "ok": failed == 0 and passed > 0,
        "realProbe": True,
        "endpoint": f"http://{host}:{port}",
        "passed": passed,
        "warnings": warns,
        "failed": failed,
        "total": len(tests),
        "health": health,
        "tests": tests,
    }


def run_csharp_tests(repo_root: str | Path, timeout: int = 120) -> dict[str, Any]:
    """Execute reellement KJLAutomationStudioBridge.Tests via dotnet CLI (ne simule jamais un succes)."""
    dotnet = shutil.which("dotnet")
    if not dotnet:
        return {"ok": False, "available": False, "error": "dotnet CLI introuvable sur cette machine. Installez .NET SDK 8.0 ou 10.0."}
    proj = Path(repo_root) / "autocad_plugin" / "KJLAutomationStudioBridge.Tests" / "KJLAutomationStudioBridge.Tests.csproj"
    if not proj.is_file():
        return {"ok": False, "available": True, "error": f"Projet de test introuvable : {proj}"}

    sdks = subprocess.run([dotnet, "--list-sdks"], capture_output=True, text=True, timeout=15).stdout
    tfm = "net8.0" if re.search(r"(?m)^8\.", sdks) else "net10.0"
    with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tmp:
        jpath = tmp.name
    try:
        proc = subprocess.run(
            [dotnet, "run", "--project", str(proj), "-c", "Release", f"-p:TestTfm={tfm}", "--nologo", "--", "--json", jpath],
            capture_output=True, text=True, timeout=timeout, cwd=str(repo_root),
        )
        report = json.loads(Path(jpath).read_text(encoding="utf-8-sig")) if os.path.getsize(jpath) > 0 else {}
        return {"ok": proc.returncode == 0, "available": True, "tfm": tfm, "exitCode": proc.returncode, "stdout": proc.stdout, "stderr": proc.stderr, "report": report}
    finally:
        try:
            os.remove(jpath)
        except OSError:
            pass


def main() -> int:
    ap = argparse.ArgumentParser(description="KJL AutoCAD Automation Studio Bridge — Verificateur reel (zero mock)")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--app-id", default=DEFAULT_APP_ID)
    ap.add_argument("--service", default=DEFAULT_SERVICE_NAME)
    ap.add_argument("--auth-header", default=DEFAULT_AUTH_HEADER)
    ap.add_argument("--token", default="")
    ap.add_argument("--require-token", action="store_true")
    ap.add_argument("--bundle", default="")
    ap.add_argument("--csharp-tests", action="store_true")
    ap.add_argument("--skip-live", action="store_true")
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    out: dict[str, Any] = {"ok": True}
    if args.bundle:
        b = verify_bundle_dir(args.bundle)
        out["bundle"] = b
        out["ok"] = out["ok"] and b["ok"]
    if args.csharp_tests:
        cs = run_csharp_tests(Path(__file__).resolve().parent.parent)
        out["csharpTests"] = cs
        out["ok"] = out["ok"] and cs["ok"]
    if not args.skip_live:
        lv = verify_live_bridge(
            "127.0.0.1", args.port, args.token, args.require_token,
            auth_header=args.auth_header, expected_app_id=args.app_id, expected_service=args.service,
        )
        out["live"] = lv
        out["ok"] = out["ok"] and lv["ok"]

    txt = json.dumps(out, indent=2, ensure_ascii=False)
    if args.json:
        Path(args.json).write_text(txt, encoding="utf-8")
    print(txt)
    return 0 if out["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
