"""Worker JSON isolé pour Python Studio. Appelé uniquement par python_runner.py."""
from __future__ import annotations

import ast
import builtins
import contextlib
import io
import json
import sys

MAX_CODE_CHARS = 20_000
MAX_AST_NODES = 5_000
MAX_OUTPUT_CHARS = 1_000_000
ALLOWED_IMPORTS = {
    "math", "statistics", "json", "re", "datetime", "collections", "itertools", "functools",
}
BANNED_NAMES = {
    "open", "eval", "exec", "compile", "globals", "locals", "vars", "getattr", "setattr",
    "delattr", "input", "breakpoint", "exit", "quit", "help", "memoryview", "object",
    "super", "type", "ctypes", "os", "sys", "subprocess", "pathlib", "socket", "shutil",
    "importlib", "pickle", "marshal", "builtins",
}
BANNED_ATTRIBUTES = {"format", "format_map", "system", "popen", "connect", "create_connection"}
SAFE_BUILTIN_NAMES = {
    "abs", "all", "any", "bool", "dict", "enumerate", "filter", "float", "int", "len",
    "list", "map", "max", "min", "print", "range", "reversed", "round", "set", "sorted",
    "str", "sum", "tuple", "zip", "isinstance", "Exception", "ValueError", "TypeError",
    "KeyError", "IndexError", "ZeroDivisionError",
}


class SecurityViolation(ValueError):
    pass


class LimitedBuffer(io.StringIO):
    def write(self, value: str) -> int:
        if len(self.getvalue()) + len(value) > MAX_OUTPUT_CHARS:
            raise SecurityViolation("Sortie stdout trop volumineuse.")
        return super().write(value)


def validate_code(code: str) -> ast.Module:
    if len(code) > MAX_CODE_CHARS:
        raise SecurityViolation(f"Code trop long ({len(code)} > {MAX_CODE_CHARS} caractères).")
    try:
        tree = ast.parse(code, mode="exec")
    except SyntaxError as exc:
        raise SecurityViolation(f"Syntaxe Python invalide : {exc.msg} (ligne {exc.lineno}).") from exc
    nodes = list(ast.walk(tree))
    if len(nodes) > MAX_AST_NODES:
        raise SecurityViolation("Code trop complexe pour le worker.")
    for node in nodes:
        if isinstance(node, (ast.ClassDef, ast.AsyncFunctionDef, ast.Await, ast.Global, ast.Nonlocal)):
            raise SecurityViolation(f"Construction interdite : {type(node).__name__}.")
        if isinstance(node, ast.Name):
            if node.id in BANNED_NAMES or (node.id.startswith("__") and node.id.endswith("__")):
                raise SecurityViolation(f"Nom interdit : {node.id}.")
        elif isinstance(node, ast.Attribute):
            if node.attr in BANNED_ATTRIBUTES or (node.attr.startswith("__") and node.attr.endswith("__")):
                raise SecurityViolation(f"Attribut interdit : {node.attr}.")
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".", 1)[0] not in ALLOWED_IMPORTS:
                    raise SecurityViolation(f"Import interdit : {alias.name}.")
        elif isinstance(node, ast.ImportFrom):
            if node.level or not node.module or node.module.split(".", 1)[0] not in ALLOWED_IMPORTS:
                raise SecurityViolation(f"Import interdit : {node.module or 'relatif'}.")
    return tree


def safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level or name.split(".", 1)[0] not in ALLOWED_IMPORTS:
        raise SecurityViolation(f"Import interdit : {name}.")
    return builtins.__import__(name, globals, locals, fromlist, level)


def execute(code: str, entities: list[dict]) -> dict:
    try:
        tree = validate_code(code)
    except SecurityViolation as exc:
        return {"ok": False, "error": {"code": "SECURITY_VIOLATION", "message": str(exc)}}
    safe_builtins = {name: getattr(builtins, name) for name in SAFE_BUILTIN_NAMES}
    safe_builtins["__import__"] = safe_import
    scope = {"__builtins__": safe_builtins, "entities": entities, "result": None}
    stdout = LimitedBuffer()
    try:
        with contextlib.redirect_stdout(stdout):
            exec(compile(tree, "<python-studio>", "exec"), scope, scope)
    except Exception as exc:  # L'erreur utilisateur est renvoyée sans traceback ni chemins locaux.
        return {
            "ok": False,
            "error": {"code": "SCRIPT_ERROR", "message": f"{type(exc).__name__}: {exc}"},
            "stdout": stdout.getvalue()[-MAX_OUTPUT_CHARS:],
        }
    result = scope.get("result")
    try:
        serialized = json.dumps(result, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as exc:
        return {
            "ok": False,
            "error": {"code": "INVALID_RESULT", "message": f"result doit être sérialisable en JSON : {exc}"},
            "stdout": stdout.getvalue()[-MAX_OUTPUT_CHARS:],
        }
    if len(serialized) > MAX_OUTPUT_CHARS or len(stdout.getvalue()) > MAX_OUTPUT_CHARS:
        return {
            "ok": False,
            "error": {"code": "OUTPUT_TOO_LARGE", "message": "Sortie du script trop volumineuse."},
        }
    return {"ok": True, "result": result, "stdout": stdout.getvalue(), "simulated": False}


def main() -> None:
    try:
        raw = sys.stdin.read(MAX_OUTPUT_CHARS + 1)
        if len(raw) > MAX_OUTPUT_CHARS:
            raise ValueError("Entrée trop volumineuse.")
        payload = json.loads(raw)
        code = payload.get("code", "")
        entities = payload.get("entities", [])
        if not isinstance(code, str) or not isinstance(entities, list) or not all(isinstance(e, dict) for e in entities):
            raise ValueError("Payload code/entities invalide.")
        report = execute(code, entities)
    except Exception as exc:
        report = {"ok": False, "error": {"code": "WORKER_INPUT_ERROR", "message": str(exc)}}
    sys.stdout.write(json.dumps(report, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
