#!/usr/bin/env bash
set -euo pipefail
if [[ $EUID != 0 || $# != 1 || ! $1 =~ ^/var/backups/vehiculoiot-operacion\.[a-zA-Z0-9]+$ ]]; then
  printf 'Uso: sudo bash ubuntu-revertir-operacion-v2.sh RUTA_DE_RESPALDO\n' >&2
  exit 2
fi
backup=$1
service=vehiculo-iot-wss.service
backend=/home/ubuntu/iot-wss.U2cj6QaV/source/vehiculo_iot-ubuntu
site=/etc/nginx/sites-available/vehiculo
dropin=/etc/systemd/system/$service.d/zz-vehiculoiot-operacion.conf
profile=/etc/vehiculo-iot/operacion-validada.env
files=(app/routers/control_ws.py app/access/api.py app/services/simulation.py)
[[ -d $backup && ! -L $backup && -f $backup/nginx && ! -L $site ]]
for file in "${files[@]}"; do
    [[ -f $backup/$file && ! -L $backend/$file ]]
done
[[ ! -L $backend/app/access/physical_control.py && ! -L $dropin && ! -L $profile ]]
exec 9>/run/lock/vehiculoiot-banco-v2.lock
flock -n 9
exec 8>/var/www/vehiculoiot/.frontend.lock
flock -n 8
pid=$(systemctl show "$service" -p MainPID --value)
if [[ $pid =~ ^[1-9][0-9]*$ ]]; then
    [[ $(readlink -f "/proc/$pid/cwd") == "$backend" ]]
else
    [[ $(systemctl show "$service" -p WorkingDirectory --value) == "$backend" ]]
fi
systemctl stop "$service"
for file in "${files[@]}"; do
    cp -a -- "$backup/$file" "$backend/$file"
done
file=app/access/physical_control.py
if [[ -f $backup/$file ]]; then cp -a -- "$backup/$file" "$backend/$file"; else rm -f -- "$backend/$file"; fi
cp -a -- "$backup/nginx" "$site"
if [[ -f $backup/perfil-modificado ]]; then
    for file in "$dropin" "$profile"; do
        if [[ -f $backup/${file##*/} ]]; then cp -a -- "$backup/${file##*/}" "$file"; else rm -f -- "$file"; fi
    done
fi
systemctl daemon-reload
systemctl start "$service"
nginx -t
systemctl restart nginx
systemctl is-active --quiet "$service"
host=vehiculoo-iot.duckdns.org
curl --noproxy '*' --resolve "$host:443:127.0.0.1" --fail --silent --show-error --max-time 12 "https://$host/health"
