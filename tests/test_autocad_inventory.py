"""
Tests automatises de l'inventaire AutoCAD (backend/autocad_inventory.py).
Aucun faux serveur : on injecte un faux registre / de vrais fichiers temporaires / un runner simule
pour verifier la logique de detection qui sera executee sur Windows.

Execution : python3 -m unittest tests.test_autocad_inventory -v
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

import autocad_inventory as inv  # noqa: E402


class FakeRegistry:
    """Registre en memoire : {chemin: {'subkeys': [...], 'values': {...}}}"""

    def __init__(self, tree: dict[str, dict] | None = None, boom: bool = False) -> None:
        self.tree = tree or {}
        self.boom = boom

    def subkeys(self, path: str) -> list[str]:
        if self.boom:
            raise OSError("acces refuse")
        return list(self.tree.get(path, {}).get("subkeys", []))

    def values(self, path: str) -> dict:
        if self.boom:
            raise OSError("acces refuse")
        return dict(self.tree.get(path, {}).get("values", {}))


def write_install(root: Path, year: int, *, sdk: tuple[str, ...] = ("accoremgd.dll", "acdbmgd.dll", "acmgd.dll")) -> Path:
    folder = root / "Autodesk" / f"AutoCAD {year}"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "acad.exe").write_bytes(b"MZ")
    for dll in sdk:
        (folder / dll).write_bytes(b"MZ")
    return folder


def make_runner(acad_path: Path, *, sdk8: bool = True, sdk10: bool = False, processes: list | None = None):
    calls: list[list[str]] = []

    def runner(cmd, **kwargs):
        calls.append(list(cmd))
        if isinstance(cmd, (list, tuple)) and cmd and cmd[0] == "dotnet" and "--list-sdks" in cmd:
            lines = []
            if sdk8:
                lines.append(r"8.0.404 [C:\Program Files\dotnet\sdk]")
            if sdk10:
                lines.append(r"10.0.100 [C:\Program Files\dotnet\sdk]")
            return SimpleNamespace(returncode=0, stdout="\n".join(lines) + ("\n" if lines else ""), stderr="")
        if isinstance(cmd, (list, tuple)) and cmd and cmd[0] == "powershell.exe":
            payload = processes if processes is not None else []
            return SimpleNamespace(returncode=0, stdout=json.dumps(payload) if payload else "", stderr="")
        raise AssertionError(f"Commande inattendue : {cmd}")

    runner.calls = calls  # type: ignore[attr-defined]
    return runner


def write_bundle(appdata: Path, *, r24_dll: bool = True, r25_dll: bool = False) -> Path:
    bundle = appdata / "Autodesk" / "ApplicationPlugins" / "KJLAutomationStudioBridge.bundle"
    (bundle / "Contents" / "Win64" / "R24_net48").mkdir(parents=True, exist_ok=True)
    (bundle / "Contents" / "Win64" / "R25_net8").mkdir(parents=True, exist_ok=True)
    if r24_dll:
        (bundle / "Contents" / "Win64" / "R24_net48" / "KJLAutomationStudioBridge.dll").write_bytes(b"MZ")
    if r25_dll:
        (bundle / "Contents" / "Win64" / "R25_net8" / "KJLAutomationStudioBridge.dll").write_bytes(b"MZ")
    (bundle / "PackageContents.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>'
        '<ApplicationPackage SchemaVersion="1.0" AppVersion="3.0.0">'
        '<Components><RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="R24.0" SeriesMax="R24.3" />'
        '<ComponentEntry ModuleName="./Contents/Win64/R24_net48/KJLAutomationStudioBridge.dll" /></Components>'
        '<Components><RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="R25.0" SeriesMax="R25.1" />'
        '<ComponentEntry ModuleName="./Contents/Win64/R25_net8/KJLAutomationStudioBridge.dll" /></Components>'
        '</ApplicationPackage>',
        encoding="utf-8",
    )
    return bundle


class TestMatrix(unittest.TestCase):
    def test_matrix_lue_depuis_le_vrai_csproj(self):
        matrix = inv.load_year_matrix(REPO_ROOT / "autocad_plugin" / "KJLAutomationStudioBridge" / "KJLAutomationStudioBridge.csproj")
        self.assertEqual(sorted(matrix), list(range(2015, 2028)))
        self.assertEqual(matrix[2015]["series"], "R20.0")
        self.assertEqual(matrix[2015]["tfm"], "net45")
        self.assertEqual(matrix[2015]["folder"], "R20_net45")
        self.assertEqual(matrix[2026]["series"], "R25.1")
        self.assertEqual(matrix[2026]["tfm"], "net8.0-windows")
        self.assertEqual(matrix[2026]["folder"], "R25_net8")
        self.assertEqual(matrix[2027]["series"], "R26.0")
        self.assertEqual(matrix[2027]["tfm"], "net10.0-windows")
        self.assertEqual(matrix[2027]["requiredSdkMajor"], 10)
        self.assertEqual(matrix[2024]["folder"], "R24_net48")
        self.assertEqual(inv.series_number("R26.0"), 26.0)
        self.assertEqual(inv.series_number("R24.3"), 24.3)
        self.assertIsNone(inv.series_number("invalide"))


class TestInventoryScan(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.pf = self.root / "Program Files"
        self.autodesk = self.pf / "Autodesk"
        # Dossiers AutoCAD reels (fichiers factices) : 2022, 2024 (SDK incomplet), 2026, 2027
        self.d22 = write_install(self.pf, 2022)
        self.d24 = write_install(self.pf, 2024, sdk=("accoremgd.dll", "acdbmgd.dll"))  # acmgd manquant
        self.d26 = write_install(self.pf, 2026)
        self.d27 = write_install(self.pf, 2027)
        (self.root / "ACAD2028").mkdir()
        self.appdata = self.root / "AppData"
        self.env = {
            "APPDATA": str(self.appdata),
            "PROGRAMDATA": str(self.root / "ProgramData"),
            "PROGRAMFILES": str(self.pf),
        }
        base = r"SOFTWARE\Autodesk\AutoCAD"
        self.registry_tree = {
            base: {"subkeys": ["R24.3", "R25.1", "R26.0", "R27.0"]},
            f"{base}\\R24.3": {"subkeys": ["ACAD-6101:409"]},
            f"{base}\\R24.3\\ACAD-6101:409": {"values": {"AcadLocation": str(self.d24), "ProductName": "AutoCAD 2024 - Francais", "Release": "24.3"}},
            f"{base}\\R25.1": {"subkeys": ["ACAD-8101:409"]},
            f"{base}\\R25.1\\ACAD-8101:409": {"values": {"AcadLocation": str(self.d26), "ProductName": "AutoCAD 2026", "Release": "25.1"}},
            f"{base}\\R26.0": {"subkeys": ["ACAD-9101:409"]},
            f"{base}\\R26.0\\ACAD-9101:409": {"values": {"AcadLocation": str(self.d27), "ProductName": "AutoCAD 2027", "Release": "26.0"}},
            f"{base}\\R27.0": {"subkeys": ["ACAD-10001:409"]},
            f"{base}\\R27.0\\ACAD-10001:409": {"values": {"AcadLocation": str(self.root / "ACAD2028"), "ProductName": "AutoCAD 2028", "Release": "27.0"}},
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall": {"subkeys": ["AutoCADLT2026", "AutoCAD2022"]},
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AutoCADLT2026": {
                "values": {"DisplayName": "AutoCAD LT 2026", "InstallLocation": str(self.root / "LT2026")}
            },
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AutoCAD2022": {
                "values": {"DisplayName": "AutoCAD 2022 - English", "InstallLocation": ""}
            },
        }

    def tearDown(self):
        self.tmp.cleanup()

    def _scan(self, **kw):
        params = dict(
            registry=FakeRegistry(self.registry_tree),
            program_files=[self.pf],
            env=self.env,
            runner=make_runner(self.d26 / "acad.exe"),
            bundle_name="KJLAutomationStudioBridge",
            is_windows=True,
        )
        params.update(kw)
        return inv.scan_autocad(**params)

    def test_detection_registre_uninstall_dossiers_et_dedup(self):
        rep = self._scan()
        self.assertTrue(rep["ok"])
        self.assertTrue(rep["windows"])
        self.assertEqual(rep["detectedYears"], [2022, 2024, 2026, 2027])
        by_year = {}
        for inst in rep["installations"]:
            if inst["supported"]:
                by_year[inst["year"]] = inst
        self.assertEqual(sorted(by_year), [2022, 2024, 2026, 2027])
        # 2026 present dans le registre ET sur disque : une seule entree, source registre prioritaire
        self.assertEqual(by_year[2026]["source"], "registry-autodesk")
        self.assertEqual(by_year[2026]["series"], "R25.1")
        self.assertEqual(by_year[2026]["seriesNum"], 25.1)
        self.assertEqual(by_year[2026]["tfm"], "net8.0-windows")
        self.assertTrue(by_year[2026]["sdkComplete"])
        # 2024 : SDK incomplet (acmgd.dll manquant)
        self.assertFalse(by_year[2024]["sdkComplete"])
        self.assertIn("acmgd.dll", by_year[2024]["sdkDllsMissing"])
        self.assertEqual(by_year[2024]["requiredRuntime"], ".NET Framework 4.8")
        # 2022 : detecte par le systeme de fichiers
        self.assertEqual(by_year[2022]["source"], "filesystem")
        self.assertEqual(by_year[2022]["series"], "R24.1")
        # 2027 : runtime .NET 10 exige
        self.assertEqual(by_year[2027]["requiredSdkMajor"], 10)
        self.assertEqual(by_year[2027]["requiredRuntime"], ".NET 10.0")
        # Unsupported : R27.0 (hors plage) + AutoCAD LT
        unsupported = [i for i in rep["installations"] if not i["supported"]]
        self.assertEqual(len(unsupported), 2, unsupported)
        reasons = " | ".join(str(i["reason"]) for i in unsupported)
        self.assertIn("hors plage", reasons)
        self.assertIn("LT", reasons)
        self.assertTrue(any(i["isLt"] for i in unsupported))
        self.assertEqual(rep["supportedInstallations"], 4)

    def test_acces_registre_refuse_ne_plante_pas(self):
        rep = self._scan(registry=FakeRegistry(boom=True))
        self.assertTrue(rep["ok"])
        self.assertEqual(rep["detectedYears"], [2022, 2024, 2026, 2027])
        self.assertTrue(all(i["source"] == "filesystem" for i in rep["installations"] if i["supported"]))

    def test_bundle_deploye_et_compatibilite_par_serie(self):
        write_bundle(self.appdata, r24_dll=True, r25_dll=False)
        rep = self._scan()
        by_year = {i["year"]: i for i in rep["installations"] if i["supported"]}
        # R24.0..R24.3 couvre 2022 (R24.1) et 2024 (R24.3) et la DLL R24 existe
        self.assertTrue(by_year[2022]["pluginForThisVersion"])
        self.assertTrue(by_year[2024]["pluginForThisVersion"])
        # R25.0..R25.1 couvre 2026 mais la DLL R25 est absente -> plugin non fonctionnel
        self.assertFalse(by_year[2026]["pluginForThisVersion"])
        self.assertFalse(by_year[2027]["pluginForThisVersion"])
        self.assertEqual(rep["bundle"]["appVersion"], "3.0.0")
        self.assertEqual(len(rep["bundle"]["entries"]), 2)
        self.assertFalse(rep["bundle"]["manifestPresent"])
        # Ajout de la DLL R25 -> 2026 devient compatible
        (self.appdata / "Autodesk" / "ApplicationPlugins" / "KJLAutomationStudioBridge.bundle" / "Contents" / "Win64" / "R25_net8" / "KJLAutomationStudioBridge.dll").write_bytes(b"MZ")
        rep2 = self._scan()
        by_year2 = {i["year"]: i for i in rep2["installations"] if i["supported"]}
        self.assertTrue(by_year2[2026]["pluginForThisVersion"])

    def test_xml_bundle_illisible_est_signale(self):
        bundle = write_bundle(self.appdata)
        (bundle / "PackageContents.xml").write_text("<ApplicationPackage><Components>", encoding="utf-8")
        rep = self._scan()
        self.assertIsNotNone(rep["bundle"]["error"])
        self.assertIn("illisible", rep["bundle"]["error"])
        self.assertTrue(all(not i["pluginForThisVersion"] for i in rep["installations"]))

    def test_sdk_net_et_prerequis(self):
        runner = make_runner(self.d26 / "acad.exe", sdk8=True, sdk10=False)
        rep = self._scan(runner=runner)
        prereqs = {p["id"]: p for p in rep["prerequisites"]}
        self.assertTrue(prereqs["dotnet-sdk-8"]["ok"])
        self.assertFalse(prereqs["dotnet-sdk-10"]["ok"])
        self.assertEqual(prereqs["dotnet-sdk-10"]["neededFor"], [2027])
        by_year = {i["year"]: i for i in rep["installations"] if i["supported"]}
        self.assertTrue(by_year[2026]["sdkAvailable"])
        self.assertFalse(by_year[2027]["sdkAvailable"])
        self.assertEqual(len(rep["dotnetSdks"]), 1)
        # Avec les deux SDK, plus aucun prerequis manquant
        rep2 = self._scan(runner=make_runner(self.d26 / "acad.exe", sdk10=True))
        self.assertTrue(all(p["ok"] for p in rep2["prerequisites"]))
        self.assertTrue({i["year"]: i for i in rep2["installations"] if i["supported"]}[2027]["sdkAvailable"])
        # dotnet absent
        rep3 = self._scan(runner=make_runner(self.d26 / "acad.exe", sdk8=False, sdk10=False))
        self.assertFalse(rep3["prerequisites"][0]["ok"])
        self.assertFalse({i["year"]: i for i in rep3["installations"] if i["supported"]}[2026]["sdkAvailable"])

    def test_processus_autocad_par_pid_et_chemin(self):
        procs = [{"Id": 4321, "ProcessName": "acad", "Path": str(self.d26 / "acad.exe"), "MainWindowTitle": "AutoCAD 2026 - PLAN_R+2.dwg"}]
        rep = self._scan(runner=make_runner(self.d26 / "acad.exe", processes=procs))
        self.assertEqual(rep["runningCount"], 1)
        self.assertEqual(rep["running"][0]["pid"], 4321)
        by_year = {i["year"]: i for i in rep["installations"] if i["supported"]}
        self.assertEqual(by_year[2026]["runningInstances"], 1)
        self.assertEqual(by_year[2024]["runningInstances"], 0)
        # Aucun processus -> aucun verrou signale
        rep2 = self._scan(runner=make_runner(self.d26 / "acad.exe", processes=[]))
        self.assertEqual(rep2["runningCount"], 0)

    def test_detection_conflits_autres_plugins(self):
        plugins_dir = self.appdata / "Autodesk" / "ApplicationPlugins"
        # Plugin tiers sans conflit (ex. ancien KJLProToolsBridge)
        other_ok = plugins_dir / "KJLProToolsBridge.bundle"
        other_ok.mkdir(parents=True, exist_ok=True)
        (other_ok / "PackageContents.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>'
            '<ApplicationPackage SchemaVersion="1.0" Name="KJLProToolsBridge" AppVersion="1.0.0" '
            'ProductCode="{11111111-1111-4111-8111-111111111111}" UpgradeCode="{22222222-2222-4222-8222-222222222222}">'
            '<Components><ComponentEntry><Commands><Command Global="KJLPRO_START" /></Commands></ComponentEntry></Components>'
            '</ApplicationPackage>',
            encoding="utf-8",
        )
        rep_clean = self._scan()
        self.assertEqual(len(rep_clean["otherPlugins"]), 1)
        self.assertTrue(rep_clean["otherPlugins"][0]["isLegacyKjl"])
        self.assertEqual(rep_clean["conflicts"], [])

        # Plugin en conflit (meme ProductCode + commande KJLASTUDIO_STATUS)
        other_bad = plugins_dir / "DuplicatePlugin.bundle"
        other_bad.mkdir(parents=True, exist_ok=True)
        (other_bad / "PackageContents.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>'
            f'<ApplicationPackage SchemaVersion="1.0" Name="Other" AppVersion="1.0.0" '
            f'ProductCode="{inv.DEFAULT_PRODUCT_CODE}" UpgradeCode="{{33333333-3333-4333-8333-333333333333}}">'
            '<Components><ComponentEntry><Commands><Command Global="KJLASTUDIO_STATUS" /></Commands></ComponentEntry></Components>'
            '</ApplicationPackage>',
            encoding="utf-8",
        )
        rep_bad = self._scan()
        kinds = {c["kind"] for c in rep_bad["conflicts"]}
        self.assertIn("productCode", kinds)
        self.assertIn("command", kinds)

    def test_hote_non_windows_explicite(self):
        rep = inv.scan_autocad(is_windows=False)
        self.assertTrue(rep["ok"])
        self.assertFalse(rep["windows"])
        self.assertEqual(rep["installations"], [])
        self.assertIn("Windows", rep["message"])
        self.assertEqual(rep["detectedYears"], [])
        # bundle_name invalide refuse (pas d'injection de chemin)
        with self.assertRaises(ValueError):
            inv.scan_autocad(bundle_name="..\\evil")
        # program_files sans dossier Autodesk : aucun crash
        empty = self.root / "Vide"
        empty.mkdir()
        rep2 = self._scan(program_files=[empty], registry=FakeRegistry({}))
        self.assertTrue(rep2["ok"])
        self.assertEqual(rep2["installations"], [])


class TestCli(unittest.TestCase):
    def test_cli_produit_un_json_valide(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "inventaire.json"
            proc = subprocess.run(
                [sys.executable, str(REPO_ROOT / "backend" / "autocad_inventory.py"), "--json", str(out)],
                capture_output=True, text=True, timeout=60,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data = json.loads(out.read_text(encoding="utf-8"))
            self.assertIn("installations", data)
            self.assertIn("prerequisites", data)
            self.assertIn("scannedAt", data)
            self.assertEqual(data["supportedYears"], list(range(2015, 2028)))
            # Le résultat dépend de l'OS réel du poste de test, pas d'un Linux supposé.
            self.assertEqual(data["windows"], os.name == "nt")
            if os.name != "nt":
                self.assertIn("message", data)


if __name__ == "__main__":
    unittest.main()
