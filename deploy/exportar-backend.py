#!/usr/bin/env python3
"""Identifica el código del servicio y exporta exclusivamente fuentes revisadas."""
from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import os
import re
import subprocess

SERVICE = "vehiculo-iot-wss.service"
SOURCE_EXTENSIONS = {".py", ".toml", ".ino", ".cpp", ".h", ".hpp"}
IGNORED = {
    "__pycache__", "venv", "virtualenv", "node_modules", "site-packages", "secrets",
    "credentials", "certs", "certificates", "keys", "logs", "backups", "uploads",
    "tests", "fixtures", "data", "dist", "build",
}
SUSPICIOUS = re.compile(
    r"-----BEGIN (?:\w+ )*PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"
    r"|\b(?:AIza[\w-]{30,}|gh[pousr]_[\w-]{25,}|github_pat_[\w-]{30,}|xox[baprs]-[\w-]{15,})\b"
    r"|\b\w+(?:\+\w+)?://[^:/\s]+:[^@/\s]+@"
    r"|\b(?:[\w-]*password|[\w-]*passwd|[\w-]*secret|[\w-]*token|[\w-]*api[_-]?key)"
    r"\s*[:=]\s*['\"][^'\"]+['\"]"
    r"|\b(?:getenv|environ\.get)\(\s*['\"][^'\"]*(?:PASSWORD|TOKEN|SECRET|KEY)[^'\"]*['\"]\s*,\s*['\"][^'\"]+['\"]",
    re.I,
)


def service_root():
    result = subprocess.check_output(
        ["systemctl", "show", SERVICE, "--property=WorkingDirectory,MainPID"], text=True,
    )
    properties = dict(line.split("=", 1) for line in result.splitlines() if "=" in line)
    directory = properties.get("WorkingDirectory")
    if directory and directory != "/":
        return Path(directory).resolve(strict=True)
    pid = properties.get("MainPID", "")
    if pid.isdecimal() and int(pid) > 0:
        root = Path("/proc") / pid / "cwd"
        return root.resolve(strict=True)
    raise SystemExit("No se pudo determinar el directorio activo. Usa --origen con la ruta que verificaste en Ubuntu.")


def permitted(relative):
    name = relative.name.lower()
    return (not relative.is_absolute()
            and not any(part.startswith(".") or part.lower() in IGNORED for part in relative.parts)
            and not re.search(r"(credential|password|secret|private[_-]?key|backup|dump|session[_-]?data)", name)
            and (relative.suffix.lower() in SOURCE_EXTENSIONS
                 or re.fullmatch(r"requirements(?:[-_.][a-z0-9_-]+)?\.txt", name) is not None))


def candidates(root):
    for directory, subdirs, files in os.walk(root):
        location = Path(directory)
        subdirs[:] = [name for name in subdirs
                      if not name.startswith(".") and name.lower() not in IGNORED
                      and not (location / name).is_symlink()]
        for name in files:
            path = location / name
            relative = path.relative_to(root)
            if permitted(relative) and path.is_file() and not path.is_symlink():
                yield relative.as_posix()


def checked(root, names):
    result = {}
    for name in names:
        relative = Path(name)
        absolute = root / relative
        if not permitted(relative) or absolute.resolve() != absolute or not absolute.is_file():
            raise SystemExit("Ruta excluida o inválida en la lista: " + name)
        if absolute.stat().st_size > 1_000_000:
            raise SystemExit("Revisa este archivo de más de 1 MB antes de exportar: " + name)
        content = absolute.read_bytes()
        try:
            source = content.decode("utf-8")
        except UnicodeDecodeError:
            raise SystemExit("Sólo se permite código de texto UTF-8: " + name) from None
        if SUSPICIOUS.search(source):
            raise SystemExit("Posible credencial incrustada en " + name + ". Revisa una copia local y elimina el dato antes de exportar.")
        result[relative.as_posix()] = content
    return result


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--origen", type=Path, help="directorio activo si systemd no lo expone, o copia revisada")
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--listar", type=Path, help="genera una lista de candidatos que debes revisar")
    modes.add_argument("--empaquetar", type=Path, help="lista de rutas que ya revisaste")
    parser.add_argument("--salida", type=Path, default=Path("backend-activo-revisado.zip"))
    args = parser.parse_args()
    root = args.origen.resolve(strict=True) if args.origen else service_root()
    if not root.is_dir() or root == Path("/"):
        raise SystemExit("Usa un directorio de aplicación específico.")
    print(f"Directorio inspeccionado: {root}")
    os.umask(0o077)
    if args.listar:
        names = sorted(candidates(root))
        if not names:
            raise SystemExit("No se encontraron archivos fuente candidatos.")
        with args.listar.open("x") as manifest:
            manifest.write("\n".join(names) + "\n")
        print(f"Lista local: {args.listar}. Revisa contenido y elimina entradas innecesarias.")
        return
    names = [line.strip() for line in args.empaquetar.read_text().splitlines() if line.strip()]
    if not names:
        raise SystemExit("La lista revisada está vacía.")
    files = checked(root, names)
    if input("Confirma que revisaste cada archivo y que está libre de secretos y datos personales [SI]: ") != "SI":
        raise SystemExit("Exportación cancelada.")
    with ZipFile(args.salida, "x", ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    with ZipFile(args.salida) as archive:
        if archive.testzip() is not None:
            raise SystemExit("El ZIP no pasó la comprobación de integridad.")
    print(f"ZIP local privado: {args.salida}")
    print("SHA-256:", sha256(args.salida.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
