"""Lance Python Studio dans un processus isolé, sans shell, avec imports contrôlés."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

WORKER = Path(__file__).resolve().with_name("python_worker.py")
MAX_ENTITIES = 5_000
MAX_CODE_CHARS = 20_000


def run_python_script(code: str, entities: list[dict], timeout: int = 10) -> dict:
    if not isinstance(code, str) or not code.strip():
        return {"ok": False, "error": {"code": "EMPTY_CODE", "message": "Le code Python est vide."}}
    if len(code) > MAX_CODE_CHARS:
        return {"ok": False, "error": {"code": "CODE_TOO_LARGE", "message": "Le code dépasse 20 000 caractères."}}
    if not isinstance(entities, list) or len(entities) > MAX_ENTITIES or not all(isinstance(e, dict) for e in entities):
        return {"ok": False, "error": {"code": "INVALID_ENTITIES", "message": f"entities doit contenir 0 à {MAX_ENTITIES} objets."}}
    try:
        payload = json.dumps({"code": code, "entities": entities}, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as exc:
        return {"ok": False, "error": {"code": "INVALID_ENTITIES", "message": str(exc)}}

    env = {
        "PATH": os.environ.get("PATH", ""),
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    if os.name == "nt":
        env["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
    try:
        with tempfile.TemporaryDirectory(prefix="kjl-python-") as workdir:
            proc = subprocess.run(
                [sys.executable, "-I", "-S", str(WORKER)],
                input=payload,
                text=True,
                capture_output=True,
                timeout=timeout,
                cwd=workdir,
                env=env,
                shell=False,
                check=False,
            )
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": {"code": "TIMEOUT", "message": f"Exécution interrompue après {timeout} s."}}
    except OSError as exc:
        return {"ok": False, "error": {"code": "WORKER_UNAVAILABLE", "message": str(exc)}}

    if proc.returncode != 0:
        return {
            "ok": False,
            "error": {"code": "WORKER_CRASH", "message": (proc.stderr or "Le worker s'est arrêté.")[-2000:]},
        }
    try:
        report = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return {"ok": False, "error": {"code": "WORKER_PROTOCOL", "message": "Réponse du worker illisible."}}
    if not isinstance(report, dict) or "ok" not in report:
        return {"ok": False, "error": {"code": "WORKER_PROTOCOL", "message": "Réponse du worker invalide."}}
    return report
