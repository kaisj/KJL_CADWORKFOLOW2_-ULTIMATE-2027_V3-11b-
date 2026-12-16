"""
KJL AutoCAD Automation Studio — Inventaire RÉEL des installations AutoCAD du poste (Windows).

Detecte, sans aucune ecriture ni dependance externe :
  - les installations AutoCAD via le registre Autodesk (HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\<Serie>\\<Produit>) ;
  - les entrees « Programmes et fonctionnalites » (Uninstall) contenant un InstallLocation ;
  - les dossiers %ProgramFiles%\\Autodesk\\AutoCAD 20XX\\acad.exe ;
  - les DLL du SDK local (acdbmgd.dll, accoremgd.dll, acmgd.dll) ;
  - les SDK .NET installes (dotnet --list-sdks) et le respect du runtime requis (net45 -> net10) ;
  - les processus AutoCAD en cours (PID, chemin, titre de fenetre) ;
  - le bundle KJLAutomationStudioBridge deja deploye dans ApplicationPlugins (APPDATA / PROGRAMDATA / PROGRAMFILES)
    et sa compatibilite avec chaque installation (SeriesMin/SeriesMax + DLL presente),
    ainsi que les conflits eventuels avec les autres *.bundle du poste (GUID, nom, commandes).

La matrice annee -> serie/TFM est lue directement dans KJLAutomationStudioBridge.csproj (source unique de verite).
Les entrees hors plage 2015-2027 et AutoCAD LT sont listees mais marquees non supportees.

CLI :
    python backend/autocad_inventory.py [--json rapport.json] [--bundle-name KJLAutomationStudioBridge]
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping

try:  # Present uniquement sous Windows
    import winreg  # type: ignore
except ImportError:  # pragma: no cover - plateformes non Windows
    winreg = None

REPO_ROOT = Path(__file__).resolve().parent.parent
CSPROJ_PATH = REPO_ROOT / "autocad_plugin" / "KJLAutomationStudioBridge" / "KJLAutomationStudioBridge.csproj"
DEFAULT_BUNDLE_NAME = "KJLAutomationStudioBridge"
DEFAULT_PRODUCT_CODE = "{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}"
DEFAULT_UPGRADE_CODE = "{EDA3241E-EF22-4A2B-996F-1B42084C0171}"
DEFAULT_COMMANDS = (
    "KJLASTUDIO_START",
    "KJLASTUDIO_STOP",
    "KJLASTUDIO_RESTART",
    "KJLASTUDIO_STATUS",
    "KJLASTUDIO_SELFTEST",
)
SDK_DLL_NAMES = ("accoremgd.dll", "acdbmgd.dll", "acmgd.dll")
BUNDLE_NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_.-]{1,48}$")
SUPPORTED_MIN_YEAR, SUPPORTED_MAX_YEAR = 2015, 2027
APPLICATION_PLUGINS_REL = ("Autodesk", "ApplicationPlugins")

Runner = Callable[..., Any]


# --------------------------------------------------------------------------- #
# Matrice AutoCAD (source unique : KJLAutomationStudioBridge.csproj)
# --------------------------------------------------------------------------- #
def required_sdk_major(tfm: str) -> int:
    """SDK .NET minimal pour compiler une cible (SDK-style + ReferenceAssemblies pour net4x)."""
    if tfm.startswith("net10"):
        return 10
    return 8


def runtime_label(tfm: str) -> str:
    if tfm == "net45":
        return ".NET Framework 4.5"
    if tfm == "net46":
        return ".NET Framework 4.6"
    if tfm == "net47":
        return ".NET Framework 4.7"
    if tfm == "net48":
        return ".NET Framework 4.8"
    if tfm.startswith("net8"):
        return ".NET 8.0"
    if tfm.startswith("net10"):
        return ".NET 10.0"
    return tfm


def series_number(series: str | None) -> float | None:
    """'R25.1' -> 25.1 ; 'R20.0' -> 20.0 ; sinon None."""
    if not series:
        return None
    m = re.match(r"^R(\d+)(?:\.(\d+))?$", str(series).strip())
    if not m:
        return None
    return float(f"{m.group(1)}.{m.group(2) or '0'}")


def load_year_matrix(csproj_path: Path | str = CSPROJ_PATH) -> dict[int, dict[str, Any]]:
    """Lit la matrice annee -> {series, family, tfm, ...} dans le .csproj du plugin."""
    text = Path(csproj_path).read_text(encoding="utf-8")
    matrix: dict[int, dict[str, Any]] = {}
    block_re = re.compile(r"<PropertyGroup Condition=\"'\$\(AcadYear\)' == '(\d{4})'\">(.*?)</PropertyGroup>", re.S)
    for match in block_re.finditer(text):
        year = int(match.group(1))
        body = match.group(2)

        def grab(tag: str) -> str | None:
            m = re.search(rf"<{tag}>([^<]+)</{tag}>", body)
            return m.group(1).strip() if m else None

        series = grab("AcadSeries")
        tfm = grab("TargetFramework")
        if not series or not tfm:
            continue
        family = grab("AcadFamily") or ""
        folder = family if family.startswith("R") else series.split(".")[0]
        matrix[year] = {
            "year": year,
            "series": series,
            "seriesNum": series_number(series),
            "family": family,
            "folder": folder,
            "tfm": tfm,
            "runtime": runtime_label(tfm),
            "requiredSdkMajor": required_sdk_major(tfm),
            "nugetVersion": grab("AcadNuGetVersion") or "",
        }
    return matrix


# --------------------------------------------------------------------------- #
# Acces registre Windows (abstrait pour etre testable)
# --------------------------------------------------------------------------- #
class WindowsRegistry:
    """Lecture seule du registre HKLM, vues 64 et 32 bits."""

    VIEWS = tuple(getattr(winreg, name) for name in ("KEY_WOW64_64KEY", "KEY_WOW64_32KEY") if winreg is not None and hasattr(winreg, name))

    def __init__(self) -> None:
        if winreg is None:
            raise RuntimeError("winreg indisponible : detection registre reservee a Windows.")

    def subkeys(self, path: str) -> list[str]:
        found: set[str] = set()
        for view in self.VIEWS:
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path, 0, winreg.KEY_READ | view) as key:
                    index = 0
                    while True:
                        try:
                            found.add(winreg.EnumKey(key, index))
                            index += 1
                        except OSError:
                            break
            except OSError:
                continue
        return sorted(found)

    def values(self, path: str) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for view in self.VIEWS:
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path, 0, winreg.KEY_READ | view) as key:
                    index = 0
                    while True:
                        try:
                            name, value, _kind = winreg.EnumValue(key, index)
                        except OSError:
                            break
                        out.setdefault(str(name), value)
                        index += 1
            except OSError:
                continue
        return out


def _safe_subkeys(registry: Any, path: str) -> list[str]:
    try:
        return [str(k) for k in (registry.subkeys(path) or [])]
    except Exception:  # noqa: BLE001
        return []


def _safe_values_lower(registry: Any, path: str) -> dict[str, Any]:
    try:
        raw = registry.values(path) or {}
    except Exception:  # noqa: BLE001
        return {}
    return {str(k).lower(): v for k, v in raw.items()}


def _env_get(env: Mapping[str, str], name: str) -> str:
    if name in env:
        return str(env[name] or "")
    target = name.lower()
    for key, value in env.items():
        if str(key).lower() == target:
            return str(value or "")
    return ""


# --------------------------------------------------------------------------- #
# Processus et SDK .NET
# --------------------------------------------------------------------------- #
def _run_capture(cmd: list[str], runner: Runner | None, timeout: int = 20) -> Any | None:
    if runner is None:
        return None
    try:
        return runner(cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        return None


def find_dotnet_sdks(runner: Runner | None) -> tuple[list[dict[str, Any]], str | None]:
    proc = _run_capture(["dotnet", "--list-sdks"], runner, timeout=15)
    if proc is None:
        return [], "Commande dotnet introuvable ou non executable."
    if getattr(proc, "returncode", 1) != 0:
        return [], (getattr(proc, "stderr", "") or "dotnet --list-sdks a echoue.").strip()[:300]
    sdks: list[dict[str, Any]] = []
    for line in (getattr(proc, "stdout", "") or "").splitlines():
        m = re.match(r"^\s*(\d+)\.(\d+)\.(\d+)(\S*)\s+\[(.+?)\]\s*$", line)
        if m:
            sdks.append({"version": f"{m.group(1)}.{m.group(2)}.{m.group(3)}{m.group(4)}", "major": int(m.group(1)), "path": m.group(5)})
    return sdks, None


def list_autocad_processes(runner: Runner | None) -> tuple[list[dict[str, Any]], str | None]:
    """Retourne les processus AutoCAD en cours (lecture seule, sans privilege)."""
    if runner is None:
        return [], "Verification des processus ignoree (hote non Windows)."
    ps_cmd = [
        "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "Get-Process -Name acad,accoreconsole -ErrorAction SilentlyContinue | "
        "Select-Object Id,ProcessName,Path,MainWindowTitle | ConvertTo-Json -Compress",
    ]
    proc = _run_capture(ps_cmd, runner, timeout=20)
    if proc is not None and getattr(proc, "returncode", 1) == 0:
        text = (getattr(proc, "stdout", "") or "").strip()
        if not text:
            return [], None
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                data = [data]
            out: list[dict[str, Any]] = []
            for item in data if isinstance(data, list) else []:
                if not isinstance(item, dict):
                    continue
                out.append({
                    "pid": int(item.get("Id") or 0),
                    "name": str(item.get("ProcessName") or ""),
                    "path": str(item.get("Path") or ""),
                    "title": str(item.get("MainWindowTitle") or ""),
                })
            return out, None
        except (ValueError, TypeError):
            pass

    # Repli : tasklist (pas de chemin d'executable, PID uniquement)
    proc = _run_capture(["tasklist", "/FO", "CSV", "/NH", "/FI", "IMAGENAME eq acad.exe"], runner, timeout=15)
    if proc is not None and getattr(proc, "returncode", 1) == 0:
        rows: list[dict[str, Any]] = []
        for parts in csv.reader((getattr(proc, "stdout", "") or "").splitlines()):
            if len(parts) >= 2 and parts[0].lower() == "acad.exe" and parts[1].isdigit():
                rows.append({"pid": int(parts[1]), "name": "acad", "path": "", "title": ""})
        return rows, None
    return [], "Processus AutoCAD non listes (PowerShell et tasklist indisponibles)."


# --------------------------------------------------------------------------- #
# Bundle deja deploye
# --------------------------------------------------------------------------- #
def inspect_installed_bundles(
    env: Mapping[str, str],
    bundle_name: str,
    bundles: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Analyse les bundles <bundle_name>.bundle presents dans les dossiers ApplicationPlugins."""
    results = bundles if bundles is not None else []
    roots: list[Path] = []
    for key in ("APPDATA", "PROGRAMDATA", "PROGRAMFILES"):
        base = _env_get(env, key)
        if base:
            roots.append(Path(base, *APPLICATION_PLUGINS_REL))

    for root in roots:
        bundle_dir = root / f"{bundle_name}.bundle"
        xml_path = bundle_dir / "PackageContents.xml"
        if not bundle_dir.is_dir() or not xml_path.is_file():
            continue
        entry: dict[str, Any] = {
            "root": str(bundle_dir),
            "appVersion": None,
            "productCode": None,
            "upgradeCode": None,
            "manifestPresent": (bundle_dir / "bundle.manifest.json").is_file(),
            "entries": [],
            "commands": [],
            "error": None,
        }
        try:
            import xml.etree.ElementTree as ET

            xml_root = ET.parse(xml_path).getroot()
            entry["appVersion"] = (xml_root.attrib.get("AppVersion") or "").strip() or None
            entry["productCode"] = (xml_root.attrib.get("ProductCode") or "").strip() or None
            entry["upgradeCode"] = (xml_root.attrib.get("UpgradeCode") or "").strip() or None
            cmds: list[str] = []
            for comp in xml_root.findall("Components"):
                rr = comp.find("RuntimeRequirements")
                ce = comp.find("ComponentEntry")
                if rr is None or ce is None:
                    continue
                smin = rr.attrib.get("SeriesMin", "")
                smax = rr.attrib.get("SeriesMax", "")
                module = (ce.attrib.get("ModuleName") or "").replace("\\", "/").lstrip("./")
                mod_path = bundle_dir / module
                entry["entries"].append({
                    "seriesMin": smin,
                    "seriesMax": smax,
                    "seriesMinNum": series_number(smin),
                    "seriesMaxNum": series_number(smax),
                    "module": module,
                    "exists": mod_path.is_file(),
                    "moduleFile": mod_path.name,
                })
                for cmd_el in ce.findall(".//Command"):
                    g = (cmd_el.attrib.get("Global") or "").strip()
                    if g and g not in cmds:
                        cmds.append(g)
            entry["commands"] = cmds
        except Exception as exc:  # noqa: BLE001
            entry["error"] = f"PackageContents.xml illisible : {exc}"
        results.append(entry)
    return results


def scan_other_plugins_and_conflicts(
    env: Mapping[str, str],
    bundle_name: str,
    product_code: str = DEFAULT_PRODUCT_CODE,
    upgrade_code: str = DEFAULT_UPGRADE_CODE,
    commands: Iterable[str] = DEFAULT_COMMANDS,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Scanne les autres *.bundle presents dans ApplicationPlugins pour detecter toute collision GUID/commande/nom."""
    other_plugins: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    target_dir_name = f"{bundle_name}.bundle".lower()
    target_cmds = {str(c).upper() for c in commands if str(c).strip()}
    pc_norm = product_code.strip().upper()
    uc_norm = upgrade_code.strip().upper()

    import xml.etree.ElementTree as ET

    for key in ("APPDATA", "PROGRAMDATA", "PROGRAMFILES"):
        base = _env_get(env, key)
        if not base:
            continue
        root = Path(base, *APPLICATION_PLUGINS_REL)
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir()):
            if not child.is_dir() or not child.name.lower().endswith(".bundle"):
                continue
            if child.name.lower() == target_dir_name:
                continue
            xml_path = child / "PackageContents.xml"
            info: dict[str, Any] = {
                "folder": child.name,
                "path": str(child),
                "scope": key,
                "name": None,
                "appVersion": None,
                "productCode": None,
                "upgradeCode": None,
                "commands": [],
                "isLegacyKjl": child.name.lower() in ("kjlcadbridge.bundle", "kjlprotoolsbridge.bundle"),
            }
            if xml_path.is_file():
                try:
                    xroot = ET.parse(xml_path).getroot()
                    info["name"] = (xroot.attrib.get("Name") or "").strip() or None
                    info["appVersion"] = (xroot.attrib.get("AppVersion") or "").strip() or None
                    o_pc = (xroot.attrib.get("ProductCode") or "").strip()
                    o_uc = (xroot.attrib.get("UpgradeCode") or "").strip()
                    info["productCode"] = o_pc or None
                    info["upgradeCode"] = o_uc or None
                    o_cmds: list[str] = []
                    for cmd_el in xroot.findall(".//Command"):
                        g = (cmd_el.attrib.get("Global") or "").strip()
                        if g and g not in o_cmds:
                            o_cmds.append(g)
                    info["commands"] = o_cmds

                    if pc_norm and o_pc.upper() == pc_norm:
                        conflicts.append({"kind": "productCode", "plugin": child.name, "value": o_pc, "detail": f"Même ProductCode que {child.name}."})
                    if uc_norm and o_uc.upper() == uc_norm:
                        conflicts.append({"kind": "upgradeCode", "plugin": child.name, "value": o_uc, "detail": f"Même UpgradeCode que {child.name}."})
                    if info["name"] and str(info["name"]).lower() == bundle_name.lower():
                        conflicts.append({"kind": "name", "plugin": child.name, "value": info["name"], "detail": f"Même nom ApplicationPackage que {child.name}."})
                    overlap = sorted({c for c in o_cmds if c.upper() in target_cmds})
                    if overlap:
                        conflicts.append({"kind": "command", "plugin": child.name, "value": ", ".join(overlap), "detail": f"Commande(s) AutoCAD en conflit avec {child.name} : {', '.join(overlap)}."})
                except Exception:  # noqa: BLE001
                    pass
            other_plugins.append(info)
    return other_plugins, conflicts


def _plugin_matches(series_num: float | None, bundles: list[dict[str, Any]], bundle_name: str) -> bool:
    if series_num is None:
        return False
    expected_dll = f"{bundle_name}.dll".lower()
    for bundle in bundles:
        for e in bundle.get("entries", []):
            lo, hi = e.get("seriesMinNum"), e.get("seriesMaxNum")
            if lo is None or hi is None:
                continue
            if lo <= series_num <= hi and e.get("exists") and str(e.get("moduleFile") or "").lower() == expected_dll:
                return True
    return False


# --------------------------------------------------------------------------- #
# Collecte des candidats
# --------------------------------------------------------------------------- #
def _year_from_texts(*texts: Any) -> int | None:
    for text in texts:
        m = re.search(r"AutoCAD(?:\s+LT)?\s+(20\d{2})", str(text or ""), re.I)
        if m:
            return int(m.group(1))
    return None


def _is_lt(*texts: Any) -> bool:
    return any(re.search(r"\bAutoCAD\s+LT\b|\bLT\s+20\d{2}\b", str(t or ""), re.I) for t in texts)


def _registry_candidates(registry: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    base = r"SOFTWARE\Autodesk\AutoCAD"
    for release_key in _safe_subkeys(registry, base):
        for product_key in _safe_subkeys(registry, f"{base}\\{release_key}"):
            vals = _safe_values_lower(registry, f"{base}\\{release_key}\\{product_key}")
            location = vals.get("acadlocation") or vals.get("location") or vals.get("installdir") or ""
            product_name = vals.get("productname") or ""
            if not str(location).strip() and not str(product_name).strip():
                continue
            out.append({
                "source": "registry-autodesk",
                "install_dir": str(location or "").strip(),
                "name": str(product_name or f"AutoCAD ({release_key})").strip(),
                "release_key": release_key,
                "product_key": product_key,
                "year": _year_from_texts(product_name, location),
                "is_lt": _is_lt(product_name),
            })

    uninstall_roots = (
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
    )
    for root in uninstall_roots:
        for sub in _safe_subkeys(registry, root):
            vals = _safe_values_lower(registry, f"{root}\\{sub}")
            display = str(vals.get("displayname") or "").strip()
            if not re.match(r"^AutoCAD(\s+LT)?\s+20\d{2}", display, re.I):
                continue
            location = str(vals.get("installlocation") or "").strip()
            if not location:
                continue  # entree sans dossier exploitable : ignoree (pas de faux positif)
            out.append({
                "source": "registry-uninstall",
                "install_dir": location,
                "name": display,
                "release_key": "",
                "product_key": sub,
                "year": _year_from_texts(display, location),
                "is_lt": _is_lt(display),
            })
    return out


def _filesystem_candidates(program_files: Iterable[Path | str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen_roots: set[str] = set()
    for pf in program_files:
        if not pf:
            continue
        root = str(pf).strip()
        if not root or root.lower() in seen_roots:
            continue
        seen_roots.add(root.lower())
        autodesk = Path(root) / "Autodesk"
        try:
            dirs = sorted(autodesk.glob("AutoCAD*"))
        except OSError:
            continue
        for folder in dirs:
            exe = folder / "acad.exe"
            if not exe.is_file():
                continue
            out.append({
                "source": "filesystem",
                "install_dir": str(folder),
                "name": folder.name,
                "release_key": "",
                "product_key": "",
                "year": _year_from_texts(folder.name),
                "is_lt": _is_lt(folder.name),
            })
    return out


def _default_program_files(env: Mapping[str, str]) -> list[Path]:
    roots: list[Path] = []
    for key in ("PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432"):
        value = _env_get(env, key)
        if value and Path(value).is_dir():
            path = Path(value)
            if path not in roots:
                roots.append(path)
    return roots


def _norm_dir(path: str) -> str:
    return os.path.normcase(os.path.normpath(path)) if path else ""


# --------------------------------------------------------------------------- #
# Scan principal
# --------------------------------------------------------------------------- #
def scan_autocad(
    *,
    registry: Any | None = None,
    program_files: Iterable[Path | str] | None = None,
    env: Mapping[str, str] | None = None,
    runner: Runner | None = None,
    matrix: dict[int, dict[str, Any]] | None = None,
    bundle_name: str = DEFAULT_BUNDLE_NAME,
    product_code: str = DEFAULT_PRODUCT_CODE,
    upgrade_code: str = DEFAULT_UPGRADE_CODE,
    commands: Iterable[str] = DEFAULT_COMMANDS,
    is_windows: bool | None = None,
) -> dict[str, Any]:
    """Inventaire reel, en lecture seule. Ne leve jamais pour un environnement absent : renvoie un rapport explicite."""
    if not BUNDLE_NAME_RE.match(bundle_name):
        raise ValueError("Nom de bundle invalide.")
    matrix = matrix or load_year_matrix()
    windows = (os.name == "nt") if is_windows is None else bool(is_windows)
    injected = registry is not None or program_files is not None
    scanned_at = datetime.now(timezone.utc).isoformat(timespec="seconds")

    report: dict[str, Any] = {
        "ok": False,
        "windows": windows,
        "message": None,
        "bundleName": bundle_name,
        "error": None,
        "installations": [],
        "supportedInstallations": 0,
        "detectedYears": [],
        "supportedYears": sorted(matrix.keys()),
        "running": [],
        "runningCount": 0,
        "dotnetSdks": [],
        "dotnetMessage": None,
        "prerequisites": [],
        "bundles": [],
        "bundle": None,
        "otherPlugins": [],
        "conflicts": [],
        "warnings": [],
        "scannedAt": scanned_at,
    }

    if not windows and not injected:
        report["ok"] = True
        report["message"] = (
            "La détection materielle des installations AutoCAD est disponible uniquement sous Windows "
            "(registre HKLM\\SOFTWARE\\Autodesk\\AutoCAD, %ProgramFiles%/Autodesk et ApplicationPlugins). "
            "Sur cet hote non Windows, l'application reste utilisable en mode demo hors-ligne. "
            "Lancez Flask sur le PC Windows equipe d'AutoCAD, puis cliquez « Scanner le poste »."
        )
        return report

    env_map: Mapping[str, str] = env if env is not None else (dict(os.environ) if windows else {})
    pf_list = [Path(p) for p in program_files] if program_files is not None else (_default_program_files(env_map) if windows else [])
    run_cmd: Runner | None = runner if runner is not None else (subprocess.run if windows else None)

    reg = registry
    if reg is None and windows:
        try:
            reg = WindowsRegistry()
        except Exception as exc:  # noqa: BLE001
            report["warnings"].append(f"Registre Windows indisponible : {exc}")
            reg = None

    candidates: list[dict[str, Any]] = []
    if reg is not None:
        candidates.extend(_registry_candidates(reg))
    candidates.extend(_filesystem_candidates(pf_list))
    # priorite : registre Autodesk > programmes desinstalles > systeme de fichiers
    priority = {"registry-autodesk": 0, "registry-uninstall": 1, "filesystem": 2}
    candidates.sort(key=lambda c: priority.get(c["source"], 9))

    merged: list[dict[str, Any]] = []
    seen: set[str] = set()
    for cand in candidates:
        install_dir = cand.get("install_dir") or ""
        year = cand.get("year")
        series = ""
        if year in matrix:
            series = matrix[year]["series"]
        elif cand.get("release_key"):
            series = cand["release_key"]
        key = _norm_dir(install_dir) or f"{series}|{year}|{cand.get('name', '')}"
        if key in seen:
            continue
        seen.add(key)
        is_lt = bool(cand.get("is_lt"))
        supported = bool(year in matrix and series and not is_lt)
        reason = None
        if is_lt:
            reason = "AutoCAD LT ne charge pas les extensions .NET (NETLOAD / API .NET indisponibles)."
        elif year is None:
            reason = "Annee AutoCAD non identifiable (ni registre Release ni nom de dossier)."
        elif year not in matrix:
            reason = f"AutoCAD {year} hors plage prise en charge (2015 a 2027, series R20.0 a R26.0)."
        elif not series:
            reason = "Serie AutoCAD non mappee dans KJLAutomationStudioBridge.csproj."
        merged.append({
            "year": year,
            "series": series or None,
            "seriesNum": series_number(series) if series else None,
            "supported": supported,
            "reason": reason,
            "isLt": is_lt,
            "name": cand.get("name") or "AutoCAD",
            "source": cand.get("source"),
            "releaseKey": cand.get("release_key") or "",
            "productKey": cand.get("product_key") or "",
            "installDir": install_dir,
            "exePath": str(Path(install_dir) / "acad.exe") if install_dir else "",
        })

    # SDK .NET et processus
    sdks: list[dict[str, Any]] = []
    dotnet_message: str | None = None
    if run_cmd is not None:
        sdks, dotnet_message = find_dotnet_sdks(run_cmd)
        running, running_message = list_autocad_processes(run_cmd)
        if running_message:
            report["warnings"].append(running_message)
    else:
        running = []
        report["warnings"].append("Verification des SDK .NET et des processus ignoree (hote non Windows).")
    report["dotnetSdks"] = sdks
    report["dotnetMessage"] = dotnet_message
    report["running"] = running
    report["runningCount"] = len(running)

    installed_bundles: list[dict[str, Any]] = []
    other_plugins: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    if env_map:
        installed_bundles = inspect_installed_bundles(env_map, bundle_name)
        other_plugins, conflicts = scan_other_plugins_and_conflicts(
            env_map, bundle_name, product_code=product_code, upgrade_code=upgrade_code, commands=commands,
        )
    elif windows:
        report["warnings"].append("Variables APPDATA / PROGRAMDATA indisponibles : bundle non inspecte.")
    report["bundles"] = installed_bundles
    report["bundle"] = installed_bundles[0] if installed_bundles else None
    report["otherPlugins"] = other_plugins
    report["conflicts"] = conflicts
    for c in conflicts:
        report["warnings"].append(f"[CONFLIT] {c['detail']}")

    for inst in merged:
        if not inst["supported"]:
            inst.update({
                "exeExists": bool(inst["exePath"]) and Path(inst["exePath"]).is_file() if inst["exePath"] else False,
                "sdkDllsPresent": [], "sdkDllsMissing": list(SDK_DLL_NAMES), "sdkComplete": False,
                "tfm": None, "requiredRuntime": None, "requiredSdkMajor": None, "sdkAvailable": False,
                "pluginForThisVersion": False, "runningInstances": 0,
            })
            continue
        info = matrix[inst["year"]]
        install_dir = inst["installDir"]
        dll_present: list[str] = []
        dll_missing: list[str] = []
        for dll in SDK_DLL_NAMES:
            if install_dir and (Path(install_dir) / dll).is_file():
                dll_present.append(dll)
            else:
                dll_missing.append(dll)
        exe_path = inst["exePath"]
        exe_exists = bool(exe_path) and Path(exe_path).is_file()
        req_major = info["requiredSdkMajor"]
        inst.update({
            "exeExists": exe_exists,
            "sdkDllsPresent": dll_present,
            "sdkDllsMissing": dll_missing,
            "sdkComplete": len(dll_missing) == 0,
            "tfm": info["tfm"],
            "requiredRuntime": info["runtime"],
            "requiredSdkMajor": req_major,
            "sdkAvailable": any(int(s.get("major") or 0) >= req_major for s in sdks) if run_cmd is not None else False,
            "pluginForThisVersion": _plugin_matches(inst["seriesNum"], installed_bundles, bundle_name),
            "runningInstances": 0,
        })
        norm_dir = _norm_dir(install_dir)
        if norm_dir:
            count = 0
            for proc in running:
                p = _norm_dir(str(proc.get("path") or ""))
                if p and (p == _norm_dir(exe_path) or p.startswith(norm_dir + os.sep)):
                    count += 1
            inst["runningInstances"] = count

    merged.sort(key=lambda i: (not i["supported"], -(i["year"] or 0), str(i.get("series") or "")))

    detected_years = sorted({i["year"] for i in merged if i["supported"] and i["year"] is not None})
    report["installations"] = merged
    report["supportedInstallations"] = sum(1 for i in merged if i["supported"])
    report["detectedYears"] = detected_years

    if run_cmd is not None or windows:
        prereqs: list[dict[str, Any]] = []
        for major, label, why in (
            (8, "SDK .NET 8.0", "Compilation SDK-style des cibles net45 a net48 et net8.0-windows (AutoCAD 2015-2026)."),
            (10, "SDK .NET 10.0", "Compilation de la cible net10.0-windows (AutoCAD 2027 / R26.0)."),
        ):
            ok = any(int(s.get("major") or 0) >= major for s in sdks)
            needed_for = [y for y in detected_years if matrix[y]["requiredSdkMajor"] == major]
            detail = (
                f"Detecte : {', '.join(s['version'] for s in sdks if int(s['major']) >= major)}"
                if ok else (
                    f"Aucun SDK .NET {major}.x detecte (dotnet --list-sdks). Installez le SDK .NET {major}.0 x64."
                    + (f" Requis pour : AutoCAD {', '.join(str(y) for y in needed_for)}." if needed_for else "")
                )
            )
            prereqs.append({"id": f"dotnet-sdk-{major}", "label": label, "ok": ok, "detail": detail, "why": why, "neededFor": needed_for})
        report["prerequisites"] = prereqs

    report["ok"] = True
    if not windows:
        report["warnings"].append(
            "Hote non Windows : inventaire calcule a partir de sources injectees (tests). "
            "Aucune installation reelle n'a ete lue sur cette machine."
        )
    return report


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="KJL — inventaire reel des installations AutoCAD (Windows)")
    parser.add_argument("--json", default="", help="Chemin du rapport JSON a ecrire")
    parser.add_argument("--bundle-name", default=DEFAULT_BUNDLE_NAME)
    parser.add_argument("--product-code", default=DEFAULT_PRODUCT_CODE)
    parser.add_argument("--upgrade-code", default=DEFAULT_UPGRADE_CODE)
    args = parser.parse_args(argv)

    report = scan_autocad(bundle_name=args.bundle_name, product_code=args.product_code, upgrade_code=args.upgrade_code)
    text = json.dumps(report, indent=2, ensure_ascii=False)
    if args.json:
        Path(args.json).write_text(text, encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
