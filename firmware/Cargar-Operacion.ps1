param(
    [Parameter(Mandatory)][string]$LimitesQ,
    [Parameter(Mandatory)][string]$PulsosQ,
    [ValidateSet(-1, 0, 1)][int]$Luz = -1,
    [ValidateSet(-1, 1)][int]$Musica = -1,
    [switch]$VerificadoEnBanco
)
$ErrorActionPreference = 'Stop'
if (!$VerificadoEnBanco) { throw 'Confirma presencialmente que los límites y niveles suministrados fueron medidos.' }
$limits = $LimitesQ.Split(',') | ForEach-Object {
    $value = 0
    if ($_.Trim() -notmatch '^\d+$' -or ![int]::TryParse($_.Trim(), [ref]$value)) {
        throw 'Usa enteros de 0 a 2147483647 ms. Cero mantiene deshabilitada la salida.'
    }
    $value
}
if ($limits.Count -ne 8) { throw 'Proporciona ocho límites físicos en orden Q0 a Q7.' }
$pulses = $PulsosQ.Split(',') | ForEach-Object {
    $value = 0
    if ($_.Trim() -notmatch '^\d+$' -or ![int]::TryParse($_.Trim(), [ref]$value) -or $value -gt 200) {
        throw 'Los límites medidos de pulso deben ser enteros de 0 a 200 ms.'
    }
    $value
}
if ($pulses.Count -ne 8) { throw 'Proporciona ocho límites de pulso en orden Q0 a Q7.' }

$sketch = Join-Path $PSScriptRoot 'DianaOperacion'
if (!(Test-Path -LiteralPath (Join-Path $sketch 'config_local.h') -PathType Leaf)) {
    throw 'Falta config_local.h en el sketch desplegado. Conserva la copia privada existente.'
}
$core = Join-Path $env:LOCALAPPDATA 'Arduino15\packages\esp8266\hardware\esp8266\3.1.2'
$cli = (Get-Command arduino-cli -ErrorAction Stop).Source
$build = Join-Path $env:TEMP ('vehiculoiot-' + [guid]::NewGuid().ToString('N'))
$config = Join-Path $sketch 'config_operacion.h'
$previous = $null
if (Test-Path -LiteralPath $config -PathType Leaf) {
    $previous = (Join-Path ([IO.Path]::GetTempPath()) ((Split-Path -Leaf $build) + "-config-operacion.h"))
    Copy-Item -LiteralPath $config -Destination $previous
    Write-Host "Perfil local previo: $previous"
}
try {
    @"
#pragma once
#undef IOT_CONTINUOUS_MOTOR_LIMITS_MS
#undef IOT_PULSE_MOTOR_LIMITS_MS
#undef IOT_LIGHT_ACTIVE_LEVEL
#undef IOT_MUSIC_ACTIVE_LEVEL
#define IOT_CONTINUOUS_MOTOR_LIMITS_MS $($limits -join ', ')
#define IOT_PULSE_MOTOR_LIMITS_MS $($pulses -join ', ')
#define IOT_LIGHT_ACTIVE_LEVEL $Luz
#define IOT_MUSIC_ACTIVE_LEVEL $Musica
"@ | Set-Content -LiteralPath $config -Encoding ascii
    & (Join-Path $PSScriptRoot 'Build-DianaOperacion.ps1') -ArduinoCli $cli -Esp8266Core $core -Sketch $sketch -BuildPath $build
    & $cli upload --fqbn esp8266:esp8266:nodemcuv2 --port COM3 --input-dir $build $sketch
    if ($LASTEXITCODE -ne 0) { throw "La carga por COM3 falló con código $LASTEXITCODE." }
    Write-Host "Binario y archivos de compilación: $build"
} catch {
    if ($previous) {
        Copy-Item -LiteralPath $previous -Destination $config -Force
    } elseif (Test-Path -LiteralPath $config -PathType Leaf) {
        Remove-Item -LiteralPath $config
    }
    throw
}
