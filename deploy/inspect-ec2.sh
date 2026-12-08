#!/usr/bin/env bash
# Diagnóstico de Linux sin volcar variables de entorno ni argumentos.
set -eu
cat /etc/os-release
if command -v systemctl >/dev/null; then
  systemctl list-units --all --type=service --no-legend |
    awk 'tolower($1) ~ /(caddy|nginx|uvicorn|fastapi|vehiculo)/ { print $1, $3, $4 }'
fi
if command -v ss >/dev/null; then
  ss -lnt '( sport = :80 or sport = :443 )'
fi
