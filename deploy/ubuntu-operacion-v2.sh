#!/usr/bin/env bash
# Usa el vhost directo ya instalado. El perfil operativo es opcional y explícito.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $# -ge 1 && $# -le 4 && $1 =~ ^[a-f0-9]{40}$ ]] || {
  printf 'Uso: sudo bash ubuntu-operacion-v2.sh SHA [CODIGOS_FISICOS_VERIFICADOS [CODIGOS_CONTINUOS_VERIFICADOS [CODIGOS_PULSO_VERIFICADOS]]]\n' >&2
  exit 2
}
revision=$1
physical=${2:-}
continuous=${3:-}
pulses=${4:-}
service=vehiculo-iot-wss.service
backend=/home/ubuntu/iot-wss.U2cj6QaV/source/vehiculo_iot-ubuntu
router=$backend/app/routers/control_ws.py
overlay=deploy/continuo/backend-overlay
backend_files=(app/routers/control_ws.py app/access/api.py app/services/simulation.py app/access/physical_control.py)
site=/etc/nginx/sites-available/vehiculo
base=/var/www/vehiculoiot/releases
release=$base/$revision
dropin=/etc/systemd/system/$service.d/zz-vehiculoiot-operacion.conf
profile=/etc/vehiculo-iot/operacion-validada.env
host=vehiculoo-iot.duckdns.org
if [[ -n $physical && ${IOT_MEDICIONES_CONFIRMADAS:-} != SI ]]; then
  printf 'La liberación requiere confirmar presencialmente las mediciones.
' >&2
  exit 2
fi
[[ -f $site && ! -L $site && -f $router && ! -L $router && -d $base && -d ${dropin%/*} && -d ${profile%/*} ]]
python3 - "$physical" "$continuous" "$pulses" <<'PY'
import sys
def codes(raw):
    if not raw:
        return set()
    parts = raw.split(",")
    if any(part not in {"1","2","3","4","5","6","10","11","12","13","14","15"} for part in parts) or len(set(parts)) != len(parts):
        sys.exit("Códigos inválidos o repetidos")
    return set(parts)
physical, continuous, pulses = map(codes, sys.argv[1:])
if not (continuous | pulses) <= physical & {"1","2","3","4","5","6","10","11"}:
    sys.exit("Continuo y pulso deben ser subconjuntos de los motores liberados.")
PY
exec 9>/run/lock/vehiculoiot-banco-v2.lock
flock -n 9
exec 8>"/var/www/vehiculoiot/.frontend.lock"
flock -n 8
systemctl is-active --quiet "$service"
pid=$(systemctl show "$service" -p MainPID --value)
[[ $pid =~ ^[1-9][0-9]*$ && $(readlink -f "/proc/$pid/cwd") == "$backend" ]]
nginx -t
http() { curl --noproxy '*' --resolve "$host:443:127.0.0.1" --fail --silent --show-error --max-time 12 "$@"; }
http "https://$host/health" >/dev/null
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
git init -q "$tmp/repo"
git -C "$tmp/repo" fetch -q --depth 1 https://github.com/dianag114/VehiculoIoT-Plataforma.git "$revision"
[[ $(git -C "$tmp/repo" rev-parse FETCH_HEAD) == "$revision" ]]
mkdir -p "$tmp/backend/app/routers" "$tmp/backend/app/access"
git -C "$tmp/repo" show "$revision:$overlay/app/routers/control_ws.py" > "$tmp/backend/app/routers/control_ws.py"
git -C "$tmp/repo" show "$revision:$overlay/app/access/physical_control.py" > "$tmp/backend/app/access/physical_control.py"
git -C "$tmp/repo" show "$revision:deploy/preparar-acceso-fisico.py" > "$tmp/preparar-acceso-fisico.py"
python3 "$tmp/preparar-acceso-fisico.py" "$backend" "$tmp/backend"
for file in "${backend_files[@]}"; do
    [[ ! -L $backend/$file ]]
    python3 -m py_compile "$tmp/backend/$file"
done
mkdir "$tmp/frontend"
git -C "$tmp/repo" archive "$revision:frontend" index.html assets | tar -x --no-same-owner --no-same-permissions -C "$tmp/frontend"
[[ -z $(find "$tmp/frontend" ! -type f ! -type d -print -quit) ]]
python3 - "$site" "$tmp/nginx" "$release" <<'PY'
from pathlib import Path
import re
import sys
before, after, release = sys.argv[1:]
pattern = r'^([ \t]*(?:alias|root)[ \t]+)/var/www/vehiculoiot/releases/[a-f0-9]{40}(?=[/;\s])'
body, count = re.subn(pattern, lambda m: m[1] + release, Path(before).read_text(), flags=re.M)
if not count:
    sys.exit("No encontré el alias directo a una revisión instalada. Sin cambios.")
Path(after).write_text(body)
PY
# Cuando no se entrega un perfil nuevo se conservan los permisos efectivos (incluido banco).
use_profile=0
if [[ -n $physical ]]; then use_profile=1; fi
backup=$(mktemp -d /var/backups/vehiculoiot-operacion.XXXXXXXX)
for file in "${backend_files[@]}"; do
    if [[ -f $backend/$file ]]; then
        (cd "$backend" && cp -a --parents -- "$file" "$backup/")
    fi
done
cp -a -- "$router" "$backup/control_ws.py"
cp -a -- "$site" "$backup/nginx"
for file in "$dropin" "$profile"; do
    [[ ! -e $file ]] || cp -a -- "$file" "$backup/"
done
if (( use_profile )); then touch "$backup/perfil-modificado"; fi
printf 'Respaldo privado: %s\n' "$backup"
restore() {
    local code=$?
    trap - EXIT
    if (( code )); then
        set +e
        systemctl stop "$service"
        for file in "${backend_files[@]}"; do
            if [[ -f $backup/$file ]]; then
                cp -a -- "$backup/$file" "$backend/$file"
            else
                rm -f -- "$backend/$file"
            fi
        done
        cp -a -- "$backup/nginx" "$site"
        if (( use_profile )); then
            for file in "$dropin" "$profile"; do
                if [[ -f $backup/${file##*/} ]]; then cp -a -- "$backup/${file##*/}" "$file"; else rm -f -- "$file"; fi
            done
        fi
        systemctl daemon-reload
        systemctl start "$service"
        nginx -t && systemctl restart nginx
        printf 'Reversión intentada desde %s. Comprueba ambos servicios.\n' "$backup" >&2
    fi
    rm -f -- "$site.next.$$"
    rm -rf -- "$tmp"
    exit "$code"
}
trap restore EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ -e $release ]]; then
    [[ -d $release && ! -L $release ]]
    diff -qr "$tmp/frontend" "$release"
else
    staging=$(mktemp -d "$base/.operacion.XXXXXXXX")
    cp -a "$tmp/frontend/." "$staging/"
    find "$staging" -type d -exec chmod 0755 {} +
    find "$staging" -type f -exec chmod 0644 {} +
    mv -T "$staging" "$release"
fi
systemctl stop "$service"
for file in "${backend_files[@]}"; do
    if [[ -f $backend/$file ]]; then
        cp -- "$tmp/backend/$file" "$backend/$file"
    else
        install -m 0644 -- "$tmp/backend/$file" "$backend/$file"
        chown --reference="$router" "$backend/$file"
    fi
done
if (( use_profile )); then
    flag=0
    if [[ -n $continuous ]]; then flag=1; fi
    printf 'IOT_PHYSICAL_RELEASE_VALIDATED=1\nIOT_WSS_CONTINUOUS_ENABLED=%s\nIOT_PHYSICAL_MOVEMENT_CODES=%s\nIOT_WSS_CONTINUOUS_CODES=%s\nIOT_WSS_PULSE_CODES=%s\n' "$flag" "$physical" "$continuous" "$pulses" > "$profile"
    printf '[Service]\nEnvironmentFile=%s\n' "$profile" > "$dropin"
    systemctl daemon-reload
fi
systemctl start "$service"
if (( use_profile )); then
    pid=$(systemctl show "$service" -p MainPID --value)
    python3 - "$pid" "$flag" "$physical" "$continuous" "$pulses" <<'PY'
from pathlib import Path
import sys
pid, flag, physical, continuous, pulses = sys.argv[1:]
data = dict(part.split(b"=",1) for part in Path("/proc", pid, "environ").read_bytes().split(b"\0") if b"=" in part)
expected = {"IOT_WSS_CONTROL_ENABLED":"1","IOT_SIMULATION_ENABLED":"0","IOT_PHYSICAL_RELEASE_VALIDATED":"1",
            "IOT_WSS_CONTINUOUS_ENABLED":flag,"IOT_PHYSICAL_MOVEMENT_CODES":physical,"IOT_WSS_CONTINUOUS_CODES":continuous,"IOT_WSS_PULSE_CODES":pulses}
if any(data.get(k.encode()) != v.encode() for k,v in expected.items()):
    sys.exit("La configuración efectiva difiere del perfil solicitado.")
PY
fi
cp -a -- "$site" "$site.next.$$"
cat "$tmp/nginx" > "$site.next.$$"
mv -Tf -- "$site.next.$$" "$site"
nginx -t
systemctl restart nginx
for i in {1..15}; do
    if http --max-time 2 "https://$host/health" >/dev/null 2>&1; then break; fi
    sleep 1
done
http "https://$host/health" >/dev/null
for file in index.html assets/js/app.js assets/js/voz/voice-panel.js; do
    http "https://$host/plataforma/$file" -o "$tmp/served"
    cmp "$release/$file" "$tmp/served"
    sha256sum "$release/$file"
done
for file in "${backend_files[@]}"; do cmp "$backend/$file" "$tmp/backend/$file"; done
printf 'Publicado por alias directo. Respaldo: %s\n' "$backup"
