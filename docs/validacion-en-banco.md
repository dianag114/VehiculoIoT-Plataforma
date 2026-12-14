# Validación de la unidad 1

## Registro de salidas

La propietaria confirmó las funciones de Q0–Q7 y D7/D8. D1 es SHCP, D2 es STCP y D4 es DS. El botón FLASH conserva su función de consentimiento local.

| Código WSS | Código MySQL v2 | Función | Destino |
|---:|---:|---|---|
| 1 | 1 | Avanzar | Q0 · 0x01 |
| 2 | 2 | Retroceder | Q1 · 0x02 |
| 3 | 103 | Girar orugas izquierda | Q6 · 0x40 |
| 4 | 104 | Girar orugas derecha | Q7 · 0x80 |
| 5 | 5 | Subir brazo | Q4 · 0x10 |
| 6 | 6 | Bajar brazo | Q5 · 0x20 |
| 9 | 9 | Detener | Máscara de movimiento 0 |
| 10 | 110 | Girar cabina izquierda | Q2 · 0x04 |
| 11 | 111 | Girar cabina derecha | Q3 · 0x08 |
| 12 | 112 | Encender luz | D7 · GPIO13 |
| 13 | 113 | Apagar luz | D7 · GPIO13 |
| 14 | 114 | Encender música | D8 · GPIO15 |
| 15 | 115 | Apagar música | D8 · GPIO15 |

Los códigos 7 y 8 quedan disponibles para simulación de pala. WSS conserva el identificador lógico. MySQL usa filas nuevas para las funciones cuyo significado requería otra versión.

## Banco sin alimentación de motores

1. Desconecta físicamente la alimentación de los motores. Alimenta únicamente la lógica según el esquema de la placa. Comprueba el reposo de Q0–Q7 después de arrancar y tras perder el enlace.
2. Con el servicio de banco compatible con v2, pulsa **DETENER** y espera el ACK. En el monitor de Arduino a 115200 baud envía `ARM ONE` seguido de un salto de línea. Marca la confirmación presencial en la interfaz y envía un solo pulso de banco. Repite desde DETENER para cada salida. Mide nivel de reposo, polaridad y duración. El firmware limita los pulsos ordinarios a 200 ms.
3. Para cada accesorio, comprueba en el circuito si responde a un nivel mantenido o a un pulso de alternancia, el nivel inactivo y el activo, y qué sucede tras reiniciar. GPIO15 debe quedar bajo durante el arranque. Haz las primeras mediciones con las cargas desconectadas cuando el esquema permita alimentar solo la lógica.
4. Registra esas mediciones y los mensajes de conexión y ACK. Si el accesorio alterna con pulsos, conserva su GPIO deshabilitado hasta que exista realimentación o un mecanismo verificable de estado. Para un accesorio de nivel mantenido, D7 admite activo alto o bajo según la medida. D8 solo admite activo alto en esta revisión, con reposo bajo verificado en el circuito. El ACK confirma la salida aplicada por el ESP8266. El estado de la carga requiere medición propia.

## Firmware de banco

Abre `firmware/DianaOperacion/DianaOperacion.ino` en Arduino IDE. Comprueba la serigrafía de la placa antes de seleccionar **NodeMCU 1.0 (ESP-12E Module)**. Instala el núcleo ESP8266 **3.1.2** y las bibliotecas **ArduinoJson 7.4.3**, **WebSockets 2.7.2** y **WiFiManager 2.0.17**. Copia `config_local.example.h` a `config_local.h` en la misma carpeta y configura allí el token ya provisionado, la contraseña del portal local y la CA pública apropiada para el servidor. El portal Wi-Fi usa la red local de 2.4 GHz.

El panel, FastAPI y el sketch exigen `diana-74hc595-v2`. Conserva `IOT_LIGHT_ACTIVE_LEVEL=-1` e `IOT_MUSIC_ACTIVE_LEVEL=-1` hasta comprobar el comportamiento eléctrico. Mantén deshabilitado el movimiento continuo hasta validar los límites por salida. El array de límites del firmware se ordena físicamente Q0–Q7.

Conecta el USB con motores desconectados y selecciona en **Herramientas → Puerto** el COM que aparece al conectar la placa. Para compilar la misma revisión BearSSL que se verificó, usa PowerShell desde la raíz y sustituye las rutas por las de tu instalación. `-Esp8266Core` apunta a la carpeta `3.1.2` del núcleo, y `-Sketch` a la carpeta que contiene el archivo `.ino`.

```powershell
.\firmware\Build-DianaOperacion.ps1 -ArduinoCli 'C:\ruta\arduino-cli.exe' -Esp8266Core 'C:\ruta\esp8266\3.1.2' -Sketch (Resolve-Path .\firmware\DianaOperacion) -BuildPath "$PWD\build-diana"
arduino-cli upload --fqbn esp8266:esp8266:nodemcuv2 --port COM5 --input-dir "$PWD\build-diana" .\firmware\DianaOperacion
```

Sustituye `COM5` por el puerto detectado. Puedes usar **Herramientas → Monitor serie** a **115200 baud**. Al arrancar, los mensajes relevantes del sketch son `Wi-Fi listo. Esperando hora para validar TLS.` y `WSS autenticado. Esperando orden de parada.`. Cuando se solicita una operación, aparece `Solicitud recibida. Pulsa FLASH en el equipo encendido.` y, al aceptar, `Confirmacion presencial recibida.`. El ACK posterior puede producir `ACK recibido por el servidor.`. Un ACK acredita lo que reportó la electrónica.

## Frontend de desarrollo con AWS

Desde la raíz de una copia confiable de la rama:

```powershell
npm ci
npx playwright install chromium
node deploy/local-aws.mjs
```

La ventana abre `https://vehiculoo-iot.duckdns.org/plataforma/` en un perfil temporal. Los recursos de la plataforma proceden del checkout local. El navegador accede por HTTPS y WSS al servidor AWS para los endpoints y el monitoreo. La sesión y CSRF conservan el origen real. La conexión WSS de control está bloqueada por defecto en ese navegador. Para habilitarla en una prueba supervisada tras la preparación del banco, inicia con `node deploy/local-aws.mjs --control-real`. Ese comando deja vigentes las comprobaciones y el armado del servidor y de la placa. `node deploy/local-aws.mjs --verificar` comprueba la ruta web sin inicio de sesión ni órdenes.

## Inspección autorizada de AWS y aceptación

Abre la instancia existente desde **EC2 → Instancias → Conectar → Session Manager** si está disponible en tu cuenta. Desde la sesión, usa primero estas comprobaciones de solo lectura:

```bash
systemctl is-active nginx vehiculo-iot-wss.service
systemctl show vehiculo-iot-wss.service -p MainPID -p FragmentPath -p WorkingDirectory
sudo nginx -t
sudo ss -lnt
curl -fsS https://vehiculoo-iot.duckdns.org/health
sudo journalctl -u vehiculo-iot-wss.service --since '15 minutes ago' -p warning --no-pager -n 30
```

Identifica en el entorno de configuración del servicio el destino de la conexión MySQL y compáralo con **RDS → Bases de datos → Conectividad y seguridad**. Registra si coinciden el host y el puerto, el identificador de la instancia, el motor y el esquema. Revisa localmente el resultado de `database/documentation/inventory-readonly.sql`. Comparte el resultado redactado si contiene datos de tu infraestructura. Evita compartir archivos de entorno o líneas de log que incluyan credenciales.

Antes de publicar, registra el SHA y la ruta activa de frontend, el directorio del backend, su unidad de servicio y la configuración de Nginx. Respalda esas rutas en el entorno autorizado y confirma de antemano cómo se restablecerán exactamente. Comprueba el origen local de Nginx, los dos WSS con una cuenta realmente autorizada y la presencia del ESP8266 como pruebas independientes. Con una orden de banco correlacionada por su ID de ejecución, compara el ACK, el registro en RDS y la consulta desde otro dispositivo. Usa la segunda red y todos los mandos solamente después de la comprobación eléctrica y con supervisión presencial. Los movimientos virtuales y los datos sintéticos quedan fuera de ese resultado.


## Alta del catálogo y orden de despliegue

1. Respalda la configuración del servicio, los archivos instalados y la base de datos con el procedimiento autorizado. Inspecciona con el usuario de lectura de RDS la firma de `sp_crear_comando`, que en el código del repositorio recibe vehículo, nombre, código y descripción, y verifica cómo aplica unicidad y estado activo.
2. Revisa el catálogo de la unidad 1 con `GET /api/vehiculos/1/comandos` desde una sesión autorizada. Conserva las filas anteriores y sus IDs, incluidas las de pala y las que usaban rótulos de giro genérico. Agrega filas activas para 103, 104 y 110–115 con los nombres exactos que anuncia `physical_catalog.py`. Solo inserta filas que falten. Si un código ya está ocupado por otro nombre, detén el despliegue y revisa la colisión.
3. Publica juntos `physical_catalog.py`, `control_ws.py`, `websocket.py` y `api.py`. Comprueba la importación y carga de los routers en el servicio real. Publica el frontend v2 y carga el firmware v2 con los motores desconectados. Conserva `IOT_PHYSICAL_RELEASE_VALIDATED` deshabilitado durante la validación en banco.
4. Verifica credenciales y TLS con los dos WebSockets autenticados, la presencia del firmware v2 y un ACK de parada. Tras probar los pulsos, añade a `IOT_PHYSICAL_MOVEMENT_CODES` solo los códigos lógicos eléctricamente comprobados. Los accesorios requieren también que el dispositivo anuncie su capacidad. La habilitación del modo normal y del modo continuo sigue siendo independiente.
5. Para revertir, bloquea la operación normal y confirma reposo primero. Restaura backend y frontend compatibles con el mismo firmware. El firmware v2 rechaza backend sin la versión de mapa y el backend v2 bloquea la entrega de movimiento a firmware antiguo. Conserva las filas v2 si ya tienen referencias históricas.

El historial pagina los ACK y las ejecuciones continuas. Las filas nuevas se distinguen por su identidad de catálogo sin alterar filas anteriores. La comprobación del almacenamiento real, de los permisos efectivos y de los campos disponibles de usuario, dispositivo y sesión queda a cargo de la verificación en EC2 y RDS.
