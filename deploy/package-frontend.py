"""Empaqueta exclusivamente el frontend de una revisión local de Git."""

import argparse
import subprocess
import zipfile
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path, help="Ruta del ZIP que se creará")
    parser.add_argument("--revision", default="HEAD")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    revision = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "--verify", "--end-of-options", args.revision + "^{commit}"],
        text=True,
    ).strip()
    with args.output.open("xb") as target:
        try:
            subprocess.run(
                ["git", "-C", str(repo), "archive", "--format=zip", revision + ":frontend"],
                stdout=target,
                check=True,
            )
            with zipfile.ZipFile(args.output) as archive:
                matches = {name for name in archive.namelist() if not name.endswith("/")}
                if "index.html" not in matches or any(
                    name not in {"index.html", "vercel.json"} and not name.startswith("assets/")
                    for name in matches
                ):
                    raise ValueError("El árbol contiene archivos fuera del contrato estático.")
                if archive.testzip() is not None:
                    raise ValueError("ZIP con errores de integridad.")
        except BaseException:
            target.close()
            args.output.unlink()
            raise
    print(f"{revision}  {args.output}")


if __name__ == "__main__":
    main()
