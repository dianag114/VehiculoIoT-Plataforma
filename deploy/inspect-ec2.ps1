# Diagnóstico de Windows Server sin volcar variables de entorno ni argumentos.
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version
Get-Service | Where-Object {
    $_.Name -match 'Caddy|Uvicorn|FastAPI|Vehiculo|Nginx' -or
    $_.DisplayName -match 'Caddy|Uvicorn|FastAPI|Vehiculo|Nginx'
} | Select-Object Name, Status
Get-Process caddy, nginx, python, uvicorn -ErrorAction SilentlyContinue |
    Select-Object ProcessName, Id
Get-NetTCPConnection -State Listen -LocalPort 80,443 -ErrorAction SilentlyContinue |
    Select-Object LocalAddress, LocalPort, OwningProcess
