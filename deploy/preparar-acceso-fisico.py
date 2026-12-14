"""Prepare narrowly scoped edits against the verified EC2 source tree."""

import argparse
import ast
from pathlib import Path


def function(tree, name):
    matches = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == name]
    if len(matches) != 1:
        raise ValueError(f"No se reconoció la función activa {name}")
    return matches[0]


def edit(source, node, replacement):
    raw = source.encode("utf-8")
    lines = raw.splitlines(keepends=True)
    start = sum(map(len, lines[:node.lineno - 1])) + node.col_offset
    end = sum(map(len, lines[:node.end_lineno - 1])) + node.end_col_offset
    return (raw[:start] + replacement.encode("utf-8") + raw[end:]).decode("utf-8")


def patch_identity(source):
    tree = ast.parse(source)
    identity = function(tree, "identity")
    me = function(tree, "me")
    if not any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
               and node.func.id == "identity" for node in ast.walk(me)):
        raise ValueError("La ruta de identidad activa no invoca identity")
    if [arg.arg for arg in identity.args.args] != ["user", "session", "db"]:
        raise ValueError("Firma activa de identity desconocida")
    returns = [node for node in ast.walk(identity) if isinstance(node, ast.Return)]
    if len(returns) != 1 or returns[0] not in identity.body:
        raise ValueError("La identidad activa no tiene un retorno inequívoco")
    value = returns[0].value
    if (isinstance(value, ast.Call) and ast.unparse(value.func) == "_with_physical_identity"
            and len(value.args) == 3 and [ast.unparse(arg) for arg in value.args[:2]] == ["db", "user"]):
        return source
    if not isinstance(value, ast.Dict) or not {"control_habilitado", "unidades_control"} <= {
        key.value for key in value.keys if isinstance(key, ast.Constant)
    }:
        raise ValueError("El perfil activo no contiene los campos de control esperados")
    expression = ast.get_source_segment(source, value)
    action = ("from app.access.physical_control import with_physical_identity as _with_physical_identity\n"
              "    return _with_physical_identity(db, user, " + expression + ")")
    return edit(source, returns[0], action)


def patch_order_queue(source):
    target = function(ast.parse(source), "accept_order")
    args = target.args
    if [arg.arg for arg in args.args] != ["vehicle_id", "body", "person", "db",
                                        "validate_command", "equivalent_keys"]:
        raise ValueError("Firma activa de accept_order desconocida")
    existing = [arg.arg for arg in args.kwonlyargs]
    calls = [node for node in target.body if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call)]
    if existing == ["validate_owner"] and ast.unparse(args.kw_defaults[0]) == "owner" and any(
        ast.unparse(node.value) == "validate_owner(db, person, unit)" for node in calls
    ):
        return source
    checks = [node.value.func for node in calls if ast.unparse(node.value) == "owner(db, person, unit)"]
    if existing or len(checks) != 1:
        raise ValueError("La cola activa no contiene la validación de propietario esperada")
    source = edit(source, checks[0], "validate_owner")
    lines = source.splitlines(keepends=True)
    signature = lines[target.lineno - 1]
    signature_end = "equivalent_keys=()):"
    if signature_end not in signature:
        raise ValueError("No se reconoció el delimitador de la cola activa")
    lines[target.lineno - 1] = signature.replace(signature_end, "equivalent_keys=(), *, validate_owner=owner):", 1)
    return "".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backend", type=Path)
    parser.add_argument("staging", type=Path)
    args = parser.parse_args()
    for relative, transform in (("app/access/api.py", patch_identity),
                                ("app/services/simulation.py", patch_order_queue)):
        live = args.backend / relative
        if not live.is_file() or live.is_symlink():
            raise SystemExit(f"Archivo activo requerido: {relative}")
        try:
            candidate = transform(live.read_text(encoding="utf-8"))
            compile(candidate, relative, "exec")
        except (SyntaxError, ValueError) as error:
            raise SystemExit(f"{relative}: {error}") from None
        dst = args.staging / relative
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(candidate, encoding="utf-8")


if __name__ == "__main__":
    main()
