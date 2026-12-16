"""Tests du vrai worker Python et de la génération XLSX OpenPyXL."""
from __future__ import annotations

import io
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

from python_runner import run_python_script  # noqa: E402

try:
    from openpyxl import load_workbook
    from document_exporters import build_xlsx
except ImportError:
    load_workbook = None
    build_xlsx = None


ENTITIES = [
    {"handle": "A1", "layer": "STRUCTURE", "length": 10.0, "x": 0.0, "y": 2.0},
    {"handle": "B2", "layer": "ARCHI", "length": 5.0, "x": 4.0, "y": 6.0},
]


class TestRealPythonWorker(unittest.TestCase):
    def test_filtre_reel_et_stdout(self):
        report = run_python_script(
            "result = [e for e in entities if e['layer'] == 'STRUCTURE']\n"
            "print(f\"Sélection : {len(result)}\")",
            ENTITIES,
        )
        self.assertTrue(report["ok"], report)
        self.assertEqual(len(report["result"]), 1)
        self.assertEqual(report["result"][0]["handle"], "A1")
        self.assertIn("Sélection : 1", report["stdout"])
        self.assertFalse(report["simulated"])

    def test_calculs_et_import_autorise(self):
        total = run_python_script("result = sum(e['length'] for e in entities)", ENTITIES)
        self.assertTrue(total["ok"], total)
        self.assertEqual(total["result"], 15.0)
        sqrt = run_python_script("import math\nresult = math.sqrt(81)", [])
        self.assertTrue(sqrt["ok"], sqrt)
        self.assertEqual(sqrt["result"], 9.0)

    def test_code_dangereux_refuse(self):
        samples = [
            "import os\nresult = os.getcwd()",
            "from pathlib import Path\nresult = str(Path('.'))",
            "result = open('secret.txt').read()",
            "result = entities[0].__class__",
            "result = getattr(entities[0], 'layer')",
            "import subprocess\nresult = subprocess.run(['id'])",
        ]
        for code in samples:
            with self.subTest(code=code):
                report = run_python_script(code, ENTITIES)
                self.assertFalse(report["ok"])
                self.assertIn(report["error"]["code"], {"SECURITY_VIOLATION", "SCRIPT_ERROR"})

    def test_sortie_non_json_refusee(self):
        report = run_python_script("result = {1, 2, 3}", [])
        self.assertFalse(report["ok"])
        self.assertEqual(report["error"]["code"], "INVALID_RESULT")

    def test_boucle_infinie_interrompue(self):
        report = run_python_script("while True:\n    pass", [], timeout=1)
        self.assertFalse(report["ok"])
        self.assertEqual(report["error"]["code"], "TIMEOUT")


@unittest.skipIf(build_xlsx is None, "OpenPyXL non installé")
class TestRealXlsxExport(unittest.TestCase):
    def test_classeur_reel_lisible_et_formules_neutralisees(self):
        content, filename, count = build_xlsx([
            {"name": "Inventaire", "rows": [
                {"Handle": "A1", "Layer": "STRUCTURE", "Length": 10},
                {"Handle": "=HYPERLINK(\"https://evil.example\")", "Layer": "+ARCHI", "Length": -5},
            ]},
            {"name": "Métré", "rows": [{"Layer": "STRUCTURE", "Count": 1}]},
        ], "rapport.xlsx")
        self.assertEqual(filename, "rapport.xlsx")
        self.assertEqual(count, 3)
        self.assertTrue(content.startswith(b"PK"))
        workbook = load_workbook(io.BytesIO(content), data_only=False)
        self.assertEqual(workbook.sheetnames, ["Inventaire", "Métré"])
        sheet = workbook["Inventaire"]
        self.assertEqual(sheet["A2"].value, "A1")
        self.assertEqual(sheet["C2"].value, 10)
        self.assertTrue(str(sheet["A3"].value).startswith("'="))
        self.assertTrue(str(sheet["B3"].value).startswith("'+"))
        self.assertEqual(sheet["C3"].value, -5)

    def test_entrees_invalides_refusees(self):
        with self.assertRaises(ValueError):
            build_xlsx([], "rapport.xlsx")
        with self.assertRaises(ValueError):
            build_xlsx([{"name": "X", "rows": []}], "../../rapport.xlsx")


if __name__ == "__main__":
    unittest.main()
