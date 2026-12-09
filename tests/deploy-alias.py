"""Regresión del adaptador de Nginx, sobre una copia temporal de la configuración."""
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

script = (Path(__file__).resolve().parents[1] / "deploy" / "ubuntu-frontend.sh").read_text()
code = re.search(r"""<<'PY'
(?P<code>.+?)
PY
""", script, re.S)["code"]
old = "/var/www/vehiculoiot/releases/d9d5bfb8f6c62ee670ae5a8e123f1c774da8638f/"
new = "/var/www/vehiculoiot/releases/" + "3" * 40
config = f"""
server {{
    location = /plataforma {{ return 308 /plataforma/; }}
    location = /plataforma/ {{ rewrite ^ /plataforma/index.html last; }}
    location ^~ /plataforma/ {{
        alias {old};
        index index.html;
    }}
    location /api/ {{ proxy_pass http://127.0.0.1:8012; }}
    location /ws/ {{ proxy_pass http://127.0.0.1:8012; }}
    location ~ /otro {{ alias {old}; }}
}}
"""
with TemporaryDirectory() as directory:
    source, target, prior = (Path(directory) / item for item in ("source", "target", "prior"))

    def rewrite(text):
        source.write_text(text)
        return subprocess.run(
            [sys.executable, "-c", code, str(source), str(target), new, str(prior)],
            capture_output=True, text=True,
        )

    result = rewrite(config)
    assert result.returncode == 0, result.stderr
    assert target.read_text() == config.replace(old, new + "/", 1)
    assert prior.read_text() == old
    assert rewrite(target.read_text()).returncode == 0
    conflicting = config.replace(f"alias {old};", f"alias {old};\n        alias {old};", 1)
    assert rewrite(conflicting).returncode != 0
    assert rewrite(config.replace(old, "/var/www/vehiculoiot/current/", 1)).returncode != 0
    assert rewrite(config.replace("^~ /plataforma/", "^~ /distinta/")).returncode != 0
    print("APROBADA: alias directo, preservación de API/WSS, repetición y rechazo de configuración inesperada")

# Ejecuta la secuencia completa con archivos temporales y procesos de prueba.
# El verificador y la reversión son los del script de producción.
import os

with TemporaryDirectory() as directory:
    sandbox = Path(directory)
    base = sandbox / "web"
    base.mkdir()
    original = base / "releases" / ("1" * 40)
    original.mkdir(parents=True)
    (original / "index.html").write_text("<p>Anterior</p>")
    server_conf = sandbox / "vehiculo"
    contents = config.replace(old, f"{original}/")
    server_conf.write_text(contents)
    repository = sandbox / "source-repo"
    repository.mkdir()
    subprocess.run(["git", "init", "-q", repository], check=True)
    frontend = repository / "frontend"
    assets = [
        *(f"assets/css/{name}.css" for name in ("operations", "control", "gestos", "giroscopio", "voz", "practicas")),
        *(f"assets/views/{name}.html" for name in ("control", "gestos", "giroscopio", "voz")),
        "assets/js/control/modalities.js",
        "assets/js/control/manual-panel.js",
        "assets/js/core/config.js",
        "assets/vendor/mediapipe/vision_bundle.mjs",
        "assets/vendor/mediapipe/wasm/vision_wasm_internal.wasm",
        "assets/vendor/mediapipe/hand_landmarker.task",
        "assets/vendor/three/three.module.js",
    ]
    for relative in ["index.html", *assets]:
        path = frontend / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("Revisión de prueba " + relative)
    subprocess.run(["git", "-C", repository, "add", "frontend"], check=True)
    subprocess.run(["git", "-C", repository, "-c", "user.email=fixture@example.invalid",
                    "-c", "user.name=Fixture", "commit", "-qm", "candidata"], check=True)
    commit = subprocess.check_output(["git", "-C", repository, "rev-parse", "HEAD"], text=True).strip()
    executable = sandbox / "bin"
    executable.mkdir()
    fixtures = {
        "nginx": "#!/bin/sh\nexit 0\n",
        "systemctl": '#!/bin/sh\nif [ "$1" = reload ]; then printf "reload\\n" >> "$VEHICULO_TEST_RELOADS"; fi\n',
        "curl": f"#!{sys.executable}\n" + r'''
from pathlib import Path
from urllib.parse import urlsplit
import os, re, sys

args = sys.argv[1:]
url = next(value for value in args if value.startswith("https://"))
route = urlsplit(url).path
output = Path(args[args.index("-o") + 1])
if route == "/health":
    output.write_text('{"api":"disponible","rds":"conectado"}')
else:
    content = Path(os.environ["VEHICULO_TEST_CONFIG"]).read_text()
    path = re.search(r'alias ([^;]+);', content)[1]
    relative = route.removeprefix("/plataforma/") or "index.html"
    served = Path(path) / relative
    output.write_bytes(served.read_bytes())
    if route.endswith("control.html") and os.environ.get("VEHICULO_TEST_FAIL"):
        output.write_text("Respuesta obsoleta")
    if "-w" in args:
        print({".html": "text/html", ".css": "text/css", ".js": "application/javascript",
               ".mjs": "application/javascript", ".wasm": "application/wasm",
               ".task": "application/octet-stream"}[served.suffix], end="")
''',
    }
    for name, content in fixtures.items():
        path = executable / name
        path.write_text(content)
        path.chmod(0o700)
    copy = sandbox / "deploy"
    copy.write_text(script.replace("$EUID -eq 0", "1 -eq 1")
                    .replace("/etc/nginx/sites-available/vehiculo", str(server_conf))
                    .replace("/var/www/vehiculoiot", str(base))
                    .replace("https://github.com/dianag114/VehiculoIoT-Plataforma.git", repository.as_uri()))
    reloads = sandbox / "reloads"
    env = dict(os.environ, PATH=f"{executable}:{os.environ['PATH']}",
               VEHICULO_TEST_CONFIG=str(server_conf), VEHICULO_TEST_RELOADS=str(reloads))
    failed = subprocess.run(["bash", copy, commit], env={**env, "VEHICULO_TEST_FAIL": "1"},
                            capture_output=True, text=True)
    assert failed.returncode != 0, failed.stdout
    assert server_conf.read_text() == contents
    assert reloads.read_text().splitlines() == ["reload", "reload"]
    for _ in range(2):
        passed = subprocess.run(["bash", copy, commit], env=env, capture_output=True, text=True)
        assert passed.returncode == 0, passed.stdout + passed.stderr
    assert reloads.read_text().splitlines() == ["reload", "reload", "reload"]
    deployed = base / "releases" / commit
    assert server_conf.read_text() == contents.replace(f"{original}/", f"{deployed}/", 1)
    assert original.is_dir()
    print("APROBADA: despliegue directo, detección de contenido obsoleto, reversión y segunda ejecución")
