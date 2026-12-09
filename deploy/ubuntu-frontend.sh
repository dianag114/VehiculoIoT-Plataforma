#!/usr/bin/env bash
# Publica sólo archivos estáticos de un commit exacto en el Nginx existente.
set -Eeuo pipefail
umask 022

revision=${1:-}
[[ $EUID -eq 0 && $# -eq 1 && $revision =~ ^[a-f0-9]{40}$ ]] || {
  printf 'Uso: sudo bash ubuntu-frontend.sh COMMIT_SHA_DE_40_CARACTERES\n' >&2
  exit 2
}
site=/etc/nginx/sites-available/vehiculo
base=/var/www/vehiculoiot
release=$base/releases/$revision
host=vehiculoo-iot.duckdns.org
upstream=https://github.com/dianag114/VehiculoIoT-Plataforma.git
service=vehiculo-iot-wss.service

install -d -m 0755 "$base/releases"
exec 9>"$base/.frontend.lock"
flock -n 9
nginx -t
systemctl is-active --quiet nginx
systemctl is-active --quiet "$service"
[[ -f $site && ! -L $site ]]
scratch=$(mktemp -d)
staging=$(mktemp -d "$base/releases/.frontend.XXXXXXXX")
backup=''
changed_config=0
reload_required=0

finish() {
  code=$?
  trap - EXIT
  set +e
  if (( code )); then
    printf 'Falló la publicación; restaurando el alias anterior si se había cambiado.\n' >&2
    if (( changed_config )); then
      cp -a -- "$backup" "$site.restore.$BASHPID" && mv -Tf -- "$site.restore.$BASHPID" "$site"
    fi
    if (( reload_required )); then nginx -t && systemctl reload nginx || printf 'Revisa el respaldo %s\n' "$backup" >&2; fi
  fi
  rm -f -- "$site.new.$BASHPID"
  [[ -z $staging ]] || rm -rf -- "$staging"
  rm -rf -- "$scratch"
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

http() {
  curl --noproxy '*' --resolve "$host:443:127.0.0.1" --max-time 30 --fail --silent --show-error "$@"
}
http "https://$host/health" -o "$scratch/health-before"
http "https://$host/plataforma/" -o "$scratch/page-before"

git init -q "$scratch/repository"
git -C "$scratch/repository" fetch -q --depth 1 "$upstream" "$revision"
[[ $(git -C "$scratch/repository" rev-parse FETCH_HEAD) == "$revision" ]]
git -C "$scratch/repository" archive "$revision:frontend" index.html assets |
  tar -xf - -C "$staging" --no-same-owner --no-same-permissions
if [[ -n $(find "$staging" ! -type d ! -type f -print -quit) ]]; then
  printf 'La revisión contiene recursos que no son archivos estáticos regulares.\n' >&2
  exit 2
fi
find "$staging" -type d -exec chmod 0755 {} +
find "$staging" -type f -exec chmod 0644 {} +
if [[ -e $release ]]; then
  [[ -d $release && ! -L $release ]]
  diff -qr -- "$staging" "$release"
else
  mv -T -- "$staging" "$release"
  staging=''
fi

# Edita una sola directiva en la ubicación estática. Deja intactos el rewrite,
# las ubicaciones API/WSS y cualquier otro alias del sitio.
python3 - "$site" "$scratch/site-next" "$release" "$scratch/previous" <<'PY'
from pathlib import Path
import re
import sys

source, target, release, previous = sys.argv[1:]
content = Path(source).read_bytes()
location = rb"^[ \t]*location[ \t]+\^~[ \t]+/plataforma/[ \t]*\{[^\r\n]*\r?\n"
end = rb"^[ \t]*}[ \t]*(?:\#[^\r\n]*)?\r?$"
pattern = re.compile(location + rb"(?P<body>.*?)" + end, re.M | re.S)
blocks = list(pattern.finditer(content))
if len(blocks) != 1 or re.search(rb"[{}]", blocks[0]["body"]):
    sys.exit("La ubicación estática de /plataforma/ no coincide con la estructura esperada.")
block = blocks[0]
alias = re.compile(
    rb"^[ \t]*alias[ \t]+(?P<path>/var/www/vehiculoiot/releases/[a-f0-9]{40}/)"
    rb"[ \t]*;[ \t]*(?:\#[^\r\n]*)?\r?$",
    re.M,
)
directives = list(alias.finditer(block["body"]))
if len(directives) != 1:
    sys.exit("Se esperaba exactamente un alias directo a una revisión SHA en /plataforma/.")
old = directives[0]
start, stop = (block.start("body") + i for i in old.span("path"))
replacement = (release + "/").encode()
updated = content[:start] + replacement + content[stop:]
Path(target).write_bytes(updated)
Path(previous).write_bytes(old["path"])
PY

# Verifica también que el alias anterior corresponde a lo que sirve este Nginx.
previous=$(cat "$scratch/previous")
cmp -- "${previous}index.html" "$scratch/page-before"
if ! cmp -s "$site" "$scratch/site-next"; then
  backup=$(mktemp "$site.before-frontend.XXXXXXXX")
  cp -a -- "$site" "$backup"
  cp -- "$scratch/site-next" "$site.new.$BASHPID"
  chown --reference="$site" -- "$site.new.$BASHPID"
  chmod --reference="$site" -- "$site.new.$BASHPID"
  mv -Tf -- "$site.new.$BASHPID" "$site"
  changed_config=1
  cmp -- "$scratch/site-next" "$site"
  nginx -t
  reload_required=1
  systemctl reload nginx
fi

verify() {
  local route=$1 file=$2 type=$3 content_type
  content_type=$(http -o "$scratch/verify" -w '%{content_type}' "https://$host/plataforma/$route")
  [[ $content_type == "$type"* ]]
  cmp -- "$release/$file" "$scratch/verify"
}

verify '' index.html text/html
verify index.html index.html text/html
for style in operations control gestos giroscopio voz practicas; do
  verify "assets/css/$style.css" "assets/css/$style.css" text/css
done
for view in control gestos giroscopio voz; do
  verify "assets/views/$view.html" "assets/views/$view.html" text/html
done
verify assets/js/control/modalities.js assets/js/control/modalities.js application/javascript
verify assets/js/control/manual-panel.js assets/js/control/manual-panel.js application/javascript
verify assets/js/core/config.js assets/js/core/config.js application/javascript
verify assets/vendor/mediapipe/vision_bundle.mjs assets/vendor/mediapipe/vision_bundle.mjs application/javascript
verify assets/vendor/mediapipe/wasm/vision_wasm_internal.wasm assets/vendor/mediapipe/wasm/vision_wasm_internal.wasm application/wasm
verify assets/vendor/mediapipe/hand_landmarker.task assets/vendor/mediapipe/hand_landmarker.task application/octet-stream
verify assets/vendor/three/three.module.js assets/vendor/three/three.module.js application/javascript
http "https://$host/health" -o "$scratch/health-after"
python3 - "$scratch/health-after" <<'PY'
import json
import sys

with open(sys.argv[1]) as response:
    result = json.load(response)
if result.get("api") != "disponible":
    sys.exit("FastAPI no confirmó disponibilidad.")
PY
systemctl is-active --quiet nginx
systemctl is-active --quiet "$service"
printf 'Publicado %s en https://%s/plataforma/\n' "$revision" "$host"
[[ -z $backup ]] || printf 'Configuración anterior: %s\n' "$backup"
printf 'Alias anterior: %s\n' "$previous"
