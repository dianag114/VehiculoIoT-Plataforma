#!/usr/bin/env bash
# Obtener certificado IP propio sin apagar Nginx ni cambiar FastAPI.
set -euo pipefail
[[ $EUID -eq 0 && $# -eq 1 ]] || { echo 'Uso: sudo bash deploy/ubuntu-certificado-ip.sh IP_PUBLICA'; exit 2; }
ip="$1"
python3 - "$ip" <<'PY'
import ipaddress, sys
ip = ipaddress.IPv4Address(sys.argv[1])
if not ip.is_global or str(ip) != sys.argv[1]:
    raise SystemExit("Se requiere IPv4 pública válida")
PY
# Solo consultar la IP pública de la instancia; no recuperar credenciales IMDS.
token=$(curl -fsS --max-time 4 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)
actual=$(curl -fsS --max-time 4 -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/public-ipv4)
unset token
[[ "$actual" == "$ip" ]] || { echo 'La IPv4 no coincide con la instancia EC2 actual.'; exit 1; }
certbot_bin=$(command -v certbot)
"$certbot_bin" --version
python3 - "$("$certbot_bin" --version 2>&1)" <<'PY'
import re, sys
m = re.search(r"certbot\s+(\d+)\.(\d+)", sys.argv[1])
if not m or tuple(map(int,m.groups())) < (5,4):
    raise SystemExit("Se requiere Certbot 5.4 o superior con soporte IP webroot")
PY
nginx -t
systemctl is-active --quiet nginx
root=/var/www/vehiculoiot-acme
[[ -d "$root/.well-known/acme-challenge" ]] || { echo 'Primero configura el webroot ACME de Nginx.'; exit 1; }
args=(certonly --webroot --webroot-path "$root" --preferred-profile shortlived --ip-address "$ip" --cert-name "vehiculoiot-ip-$ip")
# staging sin guardar certificados; nunca servir un certificado de prueba.
"$certbot_bin" "${args[@]}" --dry-run
read -r -p 'La prueba ACME pasó. Escribe SI para emitir el certificado real: ' confirm
[[ "$confirm" == SI ]] || { echo 'Emisión cancelada.'; exit 1; }
"$certbot_bin" "${args[@]}" --deploy-hook 'nginx -t && systemctl reload nginx'
openssl x509 -in "/etc/letsencrypt/live/vehiculoiot-ip-$ip/fullchain.pem" -noout -issuer -dates -ext subjectAltName
echo 'Certificado emitido. Revisar la plantilla TLS y comprobar renovación antes de habilitar el proxy.'
