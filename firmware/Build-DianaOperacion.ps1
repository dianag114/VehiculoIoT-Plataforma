param(
    [Parameter(Mandatory)][string]$ArduinoCli,
    [Parameter(Mandatory)][string]$Esp8266Core,
    [Parameter(Mandatory)][string]$Sketch,
    [Parameter(Mandatory)][string]$BuildPath
)

$ErrorActionPreference = 'Stop'
$sourceLibrary = Join-Path $Esp8266Core 'libraries/ESP8266WiFi'
$source = Join-Path $sourceLibrary 'src/WiFiClientSecureBearSSL.cpp'
$expected = 'C993CCD21B962C67E3E07FF4747AB4D812ECBF619223AAF54443E971CFD5C487'
if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $expected) {
    throw 'Se necesita el código BearSSL comprobado del paquete ESP8266 3.1.2.'
}

$build = [IO.Path]::GetFullPath($BuildPath)
$overlay = Join-Path (Split-Path -Parent $build) "tls-$(Split-Path -Leaf $build)"
New-Item -ItemType Directory -Path $overlay -Force | Out-Null
$library = Join-Path $overlay 'ESP8266WiFi'
if (!(Test-Path -LiteralPath $library)) {
    Copy-Item -LiteralPath $sourceLibrary -Destination $overlay -Recurse
}
$body = [IO.File]::ReadAllText($source)
$writeFlush = [regex]'(?m)^(      br_ssl_engine_flush\(_eng, 0\);\r?\n)      flush\(\);'
if ($writeFlush.Matches($body).Count -ne 1) {
    throw 'El punto de envío TLS no coincide con la versión comprobada.'
}

# Keep TLS record transmission and let lwIP handle TCP acknowledgments.
$patched = $writeFlush.Replace($body, '${1}      if (_run_until(BR_SSL_SENDAPP) < 0) break;', 1)
$patchedSource = Join-Path $library 'src/WiFiClientSecureBearSSL.cpp'
[IO.File]::WriteAllText($patchedSource, $patched)
& $ArduinoCli compile --fqbn esp8266:esp8266:nodemcuv2 --library $library --build-path $build $Sketch
if ($LASTEXITCODE -ne 0) { throw "La compilación falló con código $LASTEXITCODE." }

$commands = Get-Content -LiteralPath (Join-Path $build 'compile_commands.json') -Raw | ConvertFrom-Json
if (!($commands | Where-Object { $_.file -and [IO.Path]::GetFullPath($_.file) -eq $patchedSource })) {
    throw 'La compilación no utilizó la implementación BearSSL verificada.'
}
