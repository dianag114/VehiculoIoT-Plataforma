# Puesta en servicio de VEHÍCULO IoT

La revisión operativa de partida es `f92a3ed96e71067e3667a3ad80e11fef71119e0c`. El panel, FastAPI y el ESP8266 deben anunciar `diana-74hc595-v2`. El [mapa de banco](validacion-en-banco.md) contiene las asignaciones confirmadas y los códigos de catálogo. Esta instalación conserva las cuatro modalidades y el arranque desarmado.

## 1. Inspección de solo lectura en EC2

Entra a AWS en la cuenta y región de la instancia existente. Abre **EC2 → Instancias**, selecciona la instancia que aloja el dominio y pulsa **Conectar → Session Manager → Conectar**. Si esa opción no está disponible, usa el método SSH o EC2 Instance Connect que ya tengas autorizado para esa misma instancia. La inspección no requiere cambiar IAM, reglas de seguridad ni abrir puertos.

En la terminal de EC2, copia el archivo `deploy/inspect-ec2.sh` de esta revisión a un directorio de trabajo. Si conoces el endpoint de RDS, sustituye el ejemplo por los datos de **RDS → Bases de datos → tu instancia → Conectividad y seguridad**. El segundo argumento es su puerto. También puedes ejecutar el script sin argumentos y hacer la comparación localmente.

```bash
sudo bash deploy/inspect-ec2.sh
sudo bash deploy/inspect-ec2.sh 'endpoint-real.rds.amazonaws.com' 3306
sudo nginx -t
```

La salida identifica la unidad, sus rutas, el directorio real del proceso, el posible commit del repositorio, la raíz estática y la huella de `index.html`, los puertos y los indicadores efectivos de liberación. Para MySQL solo informa la coincidencia de candidatos de entorno reconocidos. Comparte los estados y rutas resultantes, la huella del frontend y el resultado **coincide/difiere** del endpoint. Mantén en EC2 los archivos de entorno, los DSN, los argumentos de arranque y las credenciales.

Verifica aparte el vhost y el proxy existentes. En EC2, usa el puerto que anuncie el servicio al interpretar los resultados de Nginx.

```bash
curl -fsS --max-time 12 --resolve vehiculoo-iot.duckdns.org:443:127.0.0.1 https://vehiculoo-iot.duckdns.org/health
curl -fsSI --max-time 12 --resolve vehiculoo-iot.duckdns.org:443:127.0.0.1 https://vehiculoo-iot.duckdns.org/plataforma/
```

Para avanzar, confirma que ambas unidades están activas, Nginx valida, la ruta del backend contiene `app/routers` y conoces la raíz estática real. Comprueba desde tu navegador que el dominio público también responde. La huella del HTML puede compararse con `git show REVISION:frontend/index.html | sha256sum` contra la revisión que se cree desplegada.

## 2. Confirmación de RDS y catálogo

Desde la misma infraestructura que usa FastAPI, identifica en el código activo cómo construye su conexión y comprueba que el host y puerto efectivos coinciden con los de la instancia de RDS. Usa la cuenta de auditoría ya autorizada y la CA oficial de RDS correspondiente. Abre una sesión MySQL con verificación de identidad. Con el cliente MySQL que admite estas opciones, sustituye los valores de ejemplo. El cliente solicitará la contraseña de forma interactiva.

```bash
mysql --host='endpoint-real.rds.amazonaws.com' --port=3306 --user='usuario-auditoria' --password --ssl-mode=VERIFY_IDENTITY --ssl-ca='/ruta/ca-rds.pem' --database='esquema-del-servicio'
```

```sql
SELECT DATABASE() AS esquema, @@hostname AS servidor_mysql, @@port AS puerto, VERSION() AS version;
SHOW SESSION STATUS LIKE 'Ssl_cipher';
SOURCE database/documentation/inventory-readonly.sql;
SHOW CREATE PROCEDURE sp_crear_comando;
```

`@@hostname` identifica el servidor SQL y puede ser distinto del nombre DNS del endpoint. Confirma que el esquema y la configuración coinciden con lo que carga FastAPI. La respuesta de `/health` por sí sola no resuelve esa comprobación. Si el permiso de auditoría no alcanza a mostrar el procedimiento, pide al administrador su firma y las restricciones relevantes, sin exportar datos de acceso.

Desde el navegador en una sesión autorizada, abre `/api/vehiculos/1/comandos` en el mismo dominio. Revisa si los códigos 103, 104 y 110–115 existen con los nombres de `deploy/continuo/backend-overlay/app/routers/physical_catalog.py`. Si un número está ocupado por otro nombre, detén el alta para revisar la restricción. Si la fila correcta ya existe, reutilízala. Cualquier inserción requiere respaldo, confirmar la firma del procedimiento real y autorización de escritura. Mantén los IDs de las filas históricas.

Comparte solo el esquema esperado, coincidencia del endpoint, presencia de cifrado, firma del procedimiento y una lista de pares código/nombre/activo, sin incluir datos de acceso. Puedes avanzar al despliegue cuando el catálogo esté validado y el administrador haya autorizado y realizado exclusivamente las altas faltantes.

## 3. Compilación y carga en Windows

Abre PowerShell en el directorio donde guardarás el proyecto. Descarga y verifica la rama publicada. Si estás usando el commit exacto de referencia, usa estos comandos en una carpeta nueva:

```powershell
git clone --branch correcciones/vehiculo-iot https://github.com/dianag114/VehiculoIoT-Plataforma.git
Set-Location VehiculoIoT-Plataforma
git switch --detach f92a3ed96e71067e3667a3ad80e11fef71119e0c
git rev-parse HEAD
Add-Content .git/info/exclude "/firmware/DianaOperacion/config_local.h"
```

En Arduino IDE entra a **Archivo → Preferencias → Gestor de URLs adicionales de tarjetas** y agrega `https://arduino.esp8266.com/stable/package_esp8266com_index.json`. En **Herramientas → Placa → Gestor de tarjetas** instala la versión `esp8266 3.1.2`. En el gestor de bibliotecas selecciona `ArduinoJson 7.4.3`, `WebSockets 2.7.2` y `WiFiManager 2.0.17`. Abre **Archivo → Abrir → firmware/DianaOperacion/DianaOperacion.ino** y selecciona **NodeMCU 1.0 (ESP-12E Module)** si coincide con la placa.

Copia `firmware/DianaOperacion/config_local.example.h` a `firmware/DianaOperacion/config_local.h`. Conserva `IOT_LIGHT_ACTIVE_LEVEL=-1` e `IOT_MUSIC_ACTIVE_LEVEL=-1` para la primera carga.

- `DEVICE_TOKEN` debe venir de la copia privada de configuración con la que se provisionó la unidad 1 o de quien administra el aprovisionamiento. FastAPI compara un hash. Si solo se conserva ese hash, el administrador debe seguir el procedimiento autorizado de rotación y registrar la nueva credencial en el vehículo. Conserva la credencial en tu equipo.
- `PORTAL_PASSWORD` es la clave local del portal que configurarás. El sketch exige entre 8 y 63 caracteres. El portal es `Diana-WSS` en Wi-Fi de 2.4 GHz. En el monitor serie puedes enviar `WIFI` con salto de línea para solicitar el portal según el estado actual del equipo.
- `CA_PEM` contiene el certificado público de CA en formato PEM. En una conexión de confianza, inspecciona la cadena HTTPS de `vehiculoo-iot.duckdns.org`, identifica su CA y obtén el certificado desde el sitio oficial del emisor o del administrador del certificado. Valida nombre, vigencia y cadena. Una CA de proxy de inspección de tu navegador y el certificado de RDS son distintos de la CA de este WSS.

El botón **Verificar** de Arduino IDE sirve para revisar el sketch. Para reproducir el firmware verificado en este proyecto utiliza el script de PowerShell, que comprueba el SHA-256 de BearSSL del núcleo 3.1.2 y confirma que se compiló la biblioteca adaptada. El botón normal de carga del IDE puede volver a compilar con la biblioteca sin adaptación. Carga el binario ya generado con Arduino CLI.

Con motores desconectados, conecta la placa por USB y selecciona el puerto que aparece en **Herramientas → Puerto**. Cierra el monitor mientras se carga. Usa la carpeta real del núcleo si Arduino CLI reporta un directorio de datos diferente al predeterminado.

```powershell
arduino-cli core list
arduino-cli lib list
arduino-cli board list

$cli = (Get-Command arduino-cli -ErrorAction Stop).Source
$core = Join-Path $env:LOCALAPPDATA 'Arduino15\packages\esp8266\hardware\esp8266\3.1.2'
$sketch = (Resolve-Path .\firmware\DianaOperacion).Path
$build = Join-Path $env:TEMP 'vehiculoiot-f92a3ed-build'
$port = 'COM5'  # Sustituir por el puerto detectado

& .\firmware\Build-DianaOperacion.ps1 -ArduinoCli $cli -Esp8266Core $core -Sketch $sketch -BuildPath $build
if ($LASTEXITCODE -ne 0) { throw 'Compilación fallida' }
& $cli upload --fqbn esp8266:esp8266:nodemcuv2 --port $port --input-dir $build $sketch
if ($LASTEXITCODE -ne 0) { throw 'Carga fallida' }
```

Abre **Herramientas → Monitor serie**, elige **115200 baud** y terminación **Nueva línea**. Al conectar Wi-Fi debe aparecer `Wi-Fi listo. Esperando hora para validar TLS.`. Cuando el backend desplegado autentique al equipo y reconozca v2, debe aparecer `WSS autenticado. Esperando orden de parada.`. Una advertencia de configuración, hora, credencial o mapa requiere corregir su causa antes de armar. Comparte las líneas de estado, omitiendo el ID de chip, nombres de Wi-Fi y credenciales.

## 4. Respaldo y despliegue autorizado

Primero acuerda la ventana, deja la excavadora físicamente sin alimentación de motores y confirma que los indicadores de operación normal y movimiento continuo están deshabilitados en el entorno efectivo. Guarda un respaldo de RDS por el mecanismo aprobado y espera su confirmación antes de aplicar altas. En EC2 guarda una copia privada de las rutas identificadas en el paso 1, incluido el origen real de las variables, y registra la referencia estática que devolvió el inventario. Usa directorios restringidos para el respaldo. En este ejemplo el directorio backend debe ser exactamente el que contiene `app/routers`.

```bash
BACKEND='/ruta/confirmada/del/backend'
CHECKOUT='/ruta/al/checkout/verificado'
test -d "$BACKEND/app/routers" && test -f "$CHECKOUT/deploy/continuo/backend-overlay/app/routers/physical_catalog.py"
BACKUP=$(sudo mktemp -d /var/backups/vehiculoiot-v2.XXXXXXXX)
sudo cp -a -- "$BACKEND/app/routers" "$BACKUP/routers"
sudo cp -a -- /etc/nginx/sites-available/vehiculo "$BACKUP/nginx-vehiculo"
sudo readlink -f /var/www/vehiculoiot/current | sudo tee "$BACKUP/frontend-anterior" >/dev/null
printf 'Respaldo privado: %s\n' "$BACKUP"
```

Conserva también la unidad y sus `DropInPaths` mostrados en la inspección, así como su archivo de configuración efectivo, dentro del respaldo privado. Comprueba que la ruta de frontend anterior realmente existe. Si `current` es nuevo y Nginx usa un alias directo, el respaldo del vhost conserva la ruta previa.

Tras la autorización, con los procesos de control detenidos para evitar un intervalo con archivos mezclados, copia juntos los cuatro routers de v2 a las rutas activas, preservando dueño y permisos del servicio. Ajusta la configuración existente y vuelve a comprobarla tras arrancar. `IOT_WSS_CONTROL_ENABLED=1` e `IOT_SIMULATION_ENABLED=0` habilitan el servicio WSS. Durante el banco, los valores efectivos `IOT_PHYSICAL_RELEASE_VALIDATED=0` e `IOT_WSS_CONTINUOUS_ENABLED=0` mantienen la operación normal y continua bloqueada. La lista `IOT_PHYSICAL_MOVEMENT_CODES` se libera por código lógico únicamente tras la comprobación.

En una ventana autorizada y con permisos y rutas ya verificados, estos son los pasos de instalación. Usa `install` cuando la configuración del servicio requiera preservar un propietario o grupo específico; el ejemplo conserva los permisos existentes mediante `cp` sobre los archivos ya presentes y aplica permiso de lectura al módulo nuevo.

```bash
set -e
sudo systemctl stop vehiculo-iot-wss.service
for name in physical_catalog.py control_ws.py websocket.py api.py; do
  sudo cp -- "$CHECKOUT/deploy/continuo/backend-overlay/app/routers/$name" "$BACKEND/app/routers/$name"
done
sudo chmod 0644 "$BACKEND/app/routers/physical_catalog.py"
sudo systemctl start vehiculo-iot-wss.service
sudo systemctl is-active --quiet vehiculo-iot-wss.service
sudo bash "$CHECKOUT/deploy/ubuntu-frontend.sh" f92a3ed96e71067e3667a3ad80e11fef71119e0c
```

El script de frontend valida Nginx y la raíz prevista, verifica TLS y compara recursos servidos contra el commit. Ante una falla, vuelve a la referencia y configuración previas. Para revertir todo, bloquea la operación y comprueba reposo primero. Detén FastAPI, restaura los routers originales y la configuración de unidad desde el respaldo y retira únicamente `physical_catalog.py` si no existía en el respaldo. Restaura el vhost, apunta `current` a la ruta previa si el vhost lo usa, valida `nginx -t`, recarga Nginx y arranca FastAPI. Verifica que el firmware y el backend restaurados tengan el mismo contrato antes de intentar usar el vehículo. Conserva las filas nuevas si ya tienen historial.

## 5. Medición eléctrica y aceptación

Mantén desconectada físicamente la alimentación de motores. Une la referencia del instrumento únicamente a la tierra del lado lógico identificado en el esquema. Si hay aislamiento, no unas ambos lados con la pinza de tierra. Un multímetro sirve para medir tensión de alimentación y nivel de reposo mantenido. Usa un osciloscopio o analizador lógico de nivel compatible para medir polaridad, duración del pulso y transitorios en arranque. El analizador lógico distingue tiempos y niveles digitales. El osciloscopio permite observar la tensión real de arranque y detectar transitorios.

1. Conecta las sondas a una salida y su referencia. Arranca solo la lógica. Registra reposo y cualquier cambio en el arranque. Repite Q0–Q7 y verifica D7 y D8. En D8 comprueba GPIO15 en bajo al arrancar.
2. Con el backend v2 en banco, entra al panel, solicita **DETENER** y espera confirmación. En el monitor serie envía `ARM ONE` con salto de línea. Confirma presencialmente y envía un pulso del banco. Registra reposo, nivel activo, ancho y regreso a reposo. Repítelo por cada salida, solicitando DETENER antes de cada armado. Un pulso ordinario está limitado a 200 ms.
3. Con el motor todavía desconectado, corta la conectividad durante una comprobación de banco. Verifica con el instrumento que el pulso termina y que, tras reconectar, la salida permanece en reposo hasta otra acción autorizada. Comprueba también reinicio y pérdida de Wi-Fi mientras el equipo está inactivo.
4. Usa el esquema o el mando conocido del accesorio para distinguir transición, pulso y nivel mantenido. Si es mantenido, D7 admite activo bajo `0` o alto `1` tras confirmar el reposo. D8 admite activo alto `1` con reposo y arranque en bajo. Conserva `-1` en un accesorio de alternancia hasta disponer de realimentación o un estado inequívoco. El ACK acredita el comando aplicado al GPIO.
5. Comparte por salida el nivel observado, duración, regreso a reposo y resultado tras reinicio y pérdida de enlace. Los nombres de movimientos ya están confirmados.

Para abrir el frontend local usa `npm ci`, `npx playwright install chromium` y `node deploy/local-aws.mjs`. Los estáticos provienen de la copia actual y el origen, la autenticación, TLS y CSRF siguen siendo los de AWS. El canal de control físico se bloquea en la sesión de desarrollo predeterminada. Tras preparar el banco y confirmar permisos, ábrelo explícitamente con `node deploy/local-aws.mjs --control-real`.

Registra cada hito como una prueba diferente. **HTTPS** responde desde otra red. **Sesión** permite abrir el panel. **WSS navegador** abre monitoreo y control en una sesión autorizada. **WSS dispositivo** aparece en el monitor serie con autenticación y mapa compatibles. **DETENER** obtiene un ACK de la unidad. **Banco** devuelve un ACK y el osciloscopio confirma el pulso. **RDS** contiene el registro correlacionado de la misma orden y su hora. **Gemelo** actualiza la operación confirmada. Por último, con supervisión presencial y dispositivo de corte accesible, verifica individualmente los ocho movimientos, luz, música y parada desde las cuatro modalidades aplicables. Repite pérdida de enlace, reconexión, cambio de modalidad y cierre de sesión. Comprueba el mismo historial desde el celular en datos móviles y desde la computadora en otra red.
