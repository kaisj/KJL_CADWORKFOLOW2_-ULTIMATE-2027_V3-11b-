"""Exports documentaires réels, en mémoire et sans chemin de fichier utilisateur."""
from __future__ import annotations

import io
import json
import re

MAX_SHEETS = 20
MAX_ROWS = 20_000
MAX_COLUMNS = 100
MAX_CELL_CHARS = 32_767


def _safe_filename(value: str) -> str:
    name = value.strip() if isinstance(value, str) else ""
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", name):
        raise ValueError("Nom de fichier invalide.")
    return name if name.lower().endswith(".xlsx") else f"{name}.xlsx"


def _cell_value(value):
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, (dict, list, tuple)):
        value = json.dumps(value, ensure_ascii=False)
    elif not isinstance(value, str):
        value = str(value)
    value = value[:MAX_CELL_CHARS]
    # Empêche l'injection de formules à l'ouverture du classeur dans Excel.
    if value.startswith(("=", "+", "-", "@", "\t", "\r")):
        value = "'" + value
    return value


def build_xlsx(sheets: list[dict], filename: str) -> tuple[bytes, str, int]:
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    safe_name = _safe_filename(filename)
    if not isinstance(sheets, list) or not 1 <= len(sheets) <= MAX_SHEETS:
        raise ValueError(f"Le classeur doit contenir 1 à {MAX_SHEETS} feuilles.")
    total_rows = sum(len(sheet.get("rows", [])) if isinstance(sheet, dict) else 0 for sheet in sheets)
    if total_rows > MAX_ROWS:
        raise ValueError(f"Trop de lignes ({total_rows} > {MAX_ROWS}).")

    workbook = Workbook()
    workbook.remove(workbook.active)
    used_names: set[str] = set()
    for index, sheet in enumerate(sheets):
        if not isinstance(sheet, dict) or not isinstance(sheet.get("rows"), list):
            raise ValueError("Format de feuille invalide.")
        rows = sheet["rows"]
        if not all(isinstance(row, dict) for row in rows):
            raise ValueError("Chaque ligne doit être un objet clé/valeur.")
        if not all(isinstance(key, str) for row in rows for key in row):
            raise ValueError("Les clés de colonnes doivent être des chaînes.")
        raw_name = str(sheet.get("name") or f"Feuille {index + 1}")
        clean_name = re.sub(r"[\[\]:*?/\\]", "_", raw_name).strip()[:31] or f"Feuille {index + 1}"
        base = clean_name
        suffix = 2
        while clean_name.lower() in used_names:
            clean_name = f"{base[:27]}_{suffix}"
            suffix += 1
        used_names.add(clean_name.lower())
        ws = workbook.create_sheet(clean_name)

        columns: list[str] = []
        for row in rows:
            for key in row:
                label = str(key)
                if label not in columns:
                    columns.append(label)
        if len(columns) > MAX_COLUMNS:
            raise ValueError(f"Trop de colonnes dans {clean_name} ({len(columns)} > {MAX_COLUMNS}).")
        for col_index, label in enumerate(columns, 1):
            cell = ws.cell(row=1, column=col_index, value=label[:MAX_CELL_CHARS])
            cell.font = Font(bold=True)
        for row_index, row in enumerate(rows, 2):
            for col_index, label in enumerate(columns, 1):
                ws.cell(row=row_index, column=col_index, value=_cell_value(row.get(label)))
        if columns:
            ws.freeze_panes = "A2"
            ws.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{max(1, len(rows) + 1)}"
            for col_index, label in enumerate(columns, 1):
                ws.column_dimensions[get_column_letter(col_index)].width = min(40, max(10, len(label) + 4))

    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue(), safe_name, total_rows
