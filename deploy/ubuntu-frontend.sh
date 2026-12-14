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
current=$base/current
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
[[ ! -e $current || -L $current ]]
previous=$(readlink "$current" || :)
scratch=$(mktemp -d)
staging=$(mktemp -d "$base/releases/.frontend.XXXXXXXX")
pending="$base/.current.$BASHPID"
backup=''
changed_config=0
changed_link=0
reload_required=0

point_current() {
  ln -s -- "$1" "$pending"
  mv -Tf -- "$pending" "$current"
}

finish() {
  code=$?
  trap - EXIT
  set +e
  if (( code )); then
    printf 'Falló la publicación; restaurando la referencia y configuración previas.\n' >&2
    if (( changed_link )); then
      if [[ -n $previous ]]; then point_current "$previous"; else rm -f -- "$current"; fi
    fi
    if (( changed_config )); then
      cp -a -- "$backup" "$site.restore.$BASHPID" && mv -Tf -- "$site.restore.$BASHPID" "$site"
    fi
    if (( reload_required )); then nginx -t && systemctl reload nginx || printf 'Revisa el respaldo %s\n' "$backup" >&2; fi
  fi
  rm -f -- "$pending" "$site.new.$BASHPID"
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

# Cambia una sola vez las directivas estáticas que apuntan a la revisión confirmada.
# Se rechaza una instalación distinta para preservar rutas ajenas.
python3 - "$site" "$scratch/site-next" <<'PY'
from pathlib import Path
import re
import sys

source, target = map(Path, sys.argv[1:])
content = source.read_text()
old = re.compile(r'^([ \t]*(?:alias|root)[ \t]+)/var/www/vehiculoiot/releases/(?:a1e2ac4\.KlItQLGx|2988a774258c8460b1a2b75d2f22c2557f9e4e93)(?=[/;\s])', re.M)
stable = re.compile(r'^[ \t]*(?:alias|root)[ \t]+/var/www/vehiculoiot/current(?=[/;\s])', re.M)
updated, count = old.subn(r'\g<1>/var/www/vehiculoiot/current', content)
if count == 0 and not stable.search(content):
    sys.exit('No se encontró el alias de la revisión confirmada ni la referencia estable.')
if '/var/www/vehiculoiot/releases/a1e2ac4.KlItQLGx' in updated:
    sys.exit('La revisión anterior aparece fuera de alias/root. Examina la configuración antes de continuar.')
target.write_text(updated)
PY

point_current "$release"
changed_link=1
if ! cmp -s "$site" "$scratch/site-next"; then
  backup=$(mktemp "$site.before-frontend.XXXXXXXX")
  cp -a -- "$site" "$backup"
  cp -a -- "$site" "$site.new.$BASHPID"
  cat "$scratch/site-next" > "$site.new.$BASHPID"
  mv -Tf -- "$site.new.$BASHPID" "$site"
  changed_config=1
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
verify assets/css/operations.css assets/css/operations.css text/css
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
printf 'Referencia anterior: %s\n' "${previous:-/var/www/vehiculoiot/releases/a1e2ac4.KlItQLGx}"
