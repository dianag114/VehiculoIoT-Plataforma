#!/usr/bin/env bash
# Inventario de solo lectura. Nunca imprime argumentos ni el entorno completo.
set -eu

if (( $# > 2 )) || [[ ${1:-} != "" && ! ${1} =~ ^[a-zA-Z0-9.-]+$ ]] ||
   [[ ${2:-3306} != "" && ! ${2:-3306} =~ ^[0-9]{1,5}$ ]]; then
  printf 'Uso: sudo bash deploy/inspect-ec2.sh [endpoint-RDS [puerto]]\n' >&2
  exit 2
fi

service=vehiculo-iot-wss.service
site=/etc/nginx/sites-available/vehiculo
cat /etc/os-release
printf '\nServicios\n'
for unit in nginx "$service"; do
  systemctl show --no-pager "$unit" -p Id -p ActiveState -p SubState -p FragmentPath -p DropInPaths -p WorkingDirectory -p User -p MainPID
done
printf '\nRaíz estática declarada y referencia actual\n'
if [[ -r $site ]]; then
  awk '$1 == "root" || $1 == "alias" {
    if ($2 ~ /^\/var\/www\/vehiculoiot\//) print $1, $2
  }' "$site"
fi
if [[ -e /var/www/vehiculoiot/current ]]; then
  readlink -f /var/www/vehiculoiot/current
  if [[ -r /var/www/vehiculoiot/current/index.html ]]; then
    sha256sum /var/www/vehiculoiot/current/index.html
  fi
fi
if command -v ss >/dev/null; then
  printf '\nListeners HTTPS y backend\n'
  ss -lnt '( sport = :80 or sport = :443 or sport = :8012 )'
fi

pid=$(systemctl show "$service" -p MainPID --value)
if [[ $pid =~ ^[1-9][0-9]*$ ]]; then
  cwd=$(readlink -f "/proc/$pid/cwd" 2>/dev/null || :)
  printf '\nDirectorio real del proceso: %s\n' "${cwd:-no disponible}"
  if [[ -n $cwd ]]; then
    git -C "$cwd" rev-parse --verify HEAD 2>/dev/null || :
  fi
  if [[ -r /proc/$pid/environ ]] && command -v python3 >/dev/null; then
    python3 - "$pid" "${1:-}" "${2:-3306}" <<'PY'
from pathlib import Path
from urllib.parse import urlsplit
import sys

pid, expected_host, expected_port = sys.argv[1:]
try:
    raw = Path("/proc", pid, "environ").read_bytes()
except OSError:
    sys.exit("Entorno del proceso no disponible. Comprueba el PID y los permisos.")

entries = {}
for field in raw.split(b"\0"):
    name, separator, value = field.partition(b"=")
    if separator:
        entries[name.decode("utf-8", "replace")] = value.decode("utf-8", "replace")

print("\nIndicadores efectivos del entorno del proceso:")
for name in ("IOT_WSS_CONTROL_ENABLED", "IOT_SIMULATION_ENABLED", "IOT_PHYSICAL_RELEASE_VALIDATED", "IOT_WSS_CONTINUOUS_ENABLED"):
    value = entries.get(name)
    print(f"  {name}: {value if value in ('0', '1') else 'no definido o inválido'}")

for name in ("IOT_PHYSICAL_MOVEMENT_CODES", "IOT_WSS_CONTINUOUS_CODES", "IOT_WSS_PULSE_CODES"):
    value = entries.get(name, "")
    codes = [part.strip() for part in value.split(",")]
    valid = value and all(code.isascii() and code.isdecimal() and len(code) <= 2 for code in codes)
    print(f"  {name}: {','.join(codes) if valid else 'no definido o inválido'}")

print("\nCandidatos de conexión MySQL. Los nombres, puertos y datos de acceso permanecen ocultos:")
found = False
for host_var, port_var in (("DB_HOST", "DB_PORT"), ("MYSQL_HOST", "MYSQL_PORT"), ("RDS_HOST", "RDS_PORT")):
    host = entries.get(host_var)
    if not host:
        continue
    found = True
    port = entries.get(port_var)
    host_match = host.casefold().rstrip(".") == expected_host.casefold().rstrip(".")
    verdict = ("host coincide" if host_match else "host diferente") if expected_host else "endpoint esperado sin indicar"
    if port and expected_host:
        verdict += ", puerto coincide" if port == expected_port else ", puerto diferente"
    print(f"  {host_var}: {verdict}")

for name in ("DATABASE_URL", "SQLALCHEMY_DATABASE_URI", "MYSQL_URL", "DB_DSN"):
    if not entries.get(name):
        continue
    found = True
    try:
        dsn = urlsplit(entries[name])
        if dsn.scheme.split("+")[0] != "mysql" or not dsn.hostname:
            print(f"  {name}: formato no reconocido como MySQL")
            continue
        host_match = dsn.hostname.casefold().rstrip(".") == expected_host.casefold().rstrip(".")
        port_match = str(dsn.port or 3306) == expected_port
        result = ("coincide" if host_match and port_match else "difiere") if expected_host else "endpoint esperado sin indicar"
        print(f"  {name}: {result}")
    except ValueError:
        print(f"  {name}: formato no reconocido")
if not found:
    print("  Sin candidatos reconocidos. Identifica el origen de la configuración revisando el código y la unidad localmente.")
print("Esta comparación describe variables candidatas, requiere confirmar qué configuración lee FastAPI.")
PY
  else
    printf 'Entorno del proceso no disponible. Ejecuta con permisos autorizados de lectura.\n'
  fi
fi
