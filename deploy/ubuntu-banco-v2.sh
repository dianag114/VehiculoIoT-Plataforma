#!/usr/bin/env bash
# Despliegue coordinado y limitado al router de control y al frontend de banco.
set -Eeuo pipefail
umask 077

[[ $EUID -eq 0 && $# -eq 2 && $1 =~ ^(--check|--apply)$ && $2 =~ ^[a-f0-9]{40}$ ]] || {
  printf 'Uso: sudo bash deploy/ubuntu-banco-v2.sh --check|--apply SHA_COMPLETO\n' >&2
  exit 2
}
mode=$1
revision=$2
service=vehiculo-iot-wss.service
backend=/home/ubuntu/iot-wss.U2cj6QaV/source/vehiculo_iot-ubuntu
router=$backend/app/routers/control_ws.py
overlay=deploy/continuo/backend-overlay/app/routers/control_ws.py
site=/etc/nginx/sites-available/vehiculo
current=/var/www/vehiculoiot/current
host=vehiculoo-iot.duckdns.org

check_bank() {
  local pid
  systemctl is-active --quiet "$service"
  pid=$(systemctl show "$service" -p MainPID --value)
  [[ $pid =~ ^[1-9][0-9]*$ && $(readlink -f "/proc/$pid/cwd") == "$backend" ]]
  python3 - "$pid" <<'PY'
from pathlib import Path
import sys
raw = Path("/proc", sys.argv[1], "environ").read_bytes()
values = dict(entry.split(b"=", 1) for entry in raw.split(b"\0") if b"=" in entry)
required = {
    b"IOT_WSS_CONTROL_ENABLED": b"1",
    b"IOT_SIMULATION_ENABLED": b"0",
    b"IOT_PHYSICAL_RELEASE_VALIDATED": b"0",
    b"IOT_WSS_CONTINUOUS_ENABLED": b"0",
}
bad = [name.decode() for name, expected in required.items() if values.get(name) != expected]
if bad:
    sys.exit("El proceso no tiene el perfil de banco esperado: " + ", ".join(bad))
print("Perfil efectivo del proceso: WSS activo, banco, operación normal y continua deshabilitadas.")
PY
}

http() {
  curl --noproxy '*' --resolve "$host:443:127.0.0.1" --fail --silent --show-error --max-time 20 "$@"
}
check_bank
nginx -t
[[ -f $router && ! -L $router && -f $site && ! -L $site ]]
[[ ! -e $current || -L $current ]]
http "https://$host/health" >/dev/null

staging=$(mktemp -d)
trap 'rm -rf -- "$staging"' EXIT
git init -q "$staging/repo"
git -C "$staging/repo" fetch -q --depth 1 https://github.com/dianag114/VehiculoIoT-Plataforma.git "$revision"
[[ $(git -C "$staging/repo" rev-parse FETCH_HEAD) == "$revision" ]]
git -C "$staging/repo" show "$revision:$overlay" > "$staging/control_ws.py"
git -C "$staging/repo" show "$revision:deploy/ubuntu-frontend.sh" > "$staging/frontend.sh"
python3 -m py_compile "$staging/control_ws.py"
bash -n "$staging/frontend.sh"
sha256sum "$router" "$staging/control_ws.py"
if [[ $mode == --check ]]; then
  printf 'Revisión verificada. --check no cambia servicios ni archivos activos.\n'
  exit 0
fi

exec 8>/run/lock/vehiculoiot-banco-v2.lock
flock -n 8
check_bank
backup=$(mktemp -d /var/backups/vehiculoiot-banco-v2.XXXXXXXX)
cp -a -- "$router" "$backup/control_ws.py"
cp -a -- "$site" "$backup/nginx-vehiculo"
readlink "$current" > "$backup/frontend-link" || :
printf '%s\n' "$revision" > "$backup/revision"
printf 'Respaldo privado: %s\n' "$backup"

rollback_on_failure() {
  local result=$?
  trap - EXIT
  if (( result != 0 )); then
    printf 'Falló el despliegue: restaurando los archivos previos desde %s\n' "$backup" >&2
    set +e
    systemctl stop "$service"
    cp -a -- "$backup/control_ws.py" "$router"
    cp -a -- "$backup/nginx-vehiculo" "$site"
    if [[ -s $backup/frontend-link ]]; then
      ln -s -- "$(cat "$backup/frontend-link")" "$current.rollback.$$"
      mv -Tf -- "$current.rollback.$$" "$current"
    elif [[ -L $current ]]; then
      rm -- "$current"
    fi
    nginx -t && systemctl reload nginx
    systemctl start "$service"
    check_bank || printf 'Revisa de inmediato el servicio y el perfil de banco.\n' >&2
  fi
  rm -rf -- "$staging"
  exit "$result"
}
trap rollback_on_failure EXIT
systemctl stop "$service"
cp -- "$staging/control_ws.py" "$router"
systemctl start "$service"
check_bank
for (( attempt=0; attempt<15; attempt++ )); do
  if http --max-time 2 "https://$host/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
http "https://$host/health" >/dev/null
cmp -- "$staging/control_ws.py" "$router"
bash "$staging/frontend.sh" "$revision"
for file in index.html assets/js/app.js assets/js/core/bank.js; do
  git -C "$staging/repo" show "$revision:frontend/$file" > "$staging/expected"
  http "https://$host/plataforma/$file" -o "$staging/served"
  cmp -- "$staging/expected" "$staging/served"
  printf '%s  %s\n' "$(sha256sum "$staging/served" | cut -d' ' -f1)" "$file"
done
printf 'Banco publicado. Conserva el respaldo %s para revertir.\n' "$backup"
