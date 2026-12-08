#!/usr/bin/env bash
# Sólo verifica el rechazo anónimo durante el upgrade. Nunca envía tramas.
set -euo pipefail
origin='https://vehiculoo-iot.duckdns.org'
for channel in control monitoreo; do
  key=$(openssl rand -base64 16)
  status=$(curl --http1.1 --silent --show-error --max-time 10 \
    -o /dev/null -w '%{http_code}' \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H "Sec-WebSocket-Key: $key" \
    -H "Origin: $origin" "$origin/ws/$channel/1")
  printf '%s /ws/%s/1\n' "$status" "$channel"
  [[ $status == 403 || $status == 401 ]]
done
