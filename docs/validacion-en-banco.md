# Validación de la unidad 1

## Registro de salidas

Este cuadro distingue los valores obtenidos del sketch, la clasificación registrada en Git y las mediciones que faltan. El firmware usa un registro de desplazamiento de ocho bits. D4 entrega datos, D2 controla el enclavamiento y D1 entrega el reloj. GPIO0 corresponde al botón FLASH usado para confirmar la sesión.

| Código | Comando esperado | Salida lógica | Pin o circuito identificado en código | Movimiento observado | Estado |
|---:|---|---|---|---|---|
| 1 | Avanzar | Q0 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 2 | Retroceder | Q1 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 3 | Izquierda | Q2 | Registro de desplazamiento | Pendiente | Git registra cabina en `f2781e8` |
| 4 | Derecha | Q3 | Registro de desplazamiento | Pendiente | Git registra cabina en `f2781e8` |
| 5 | Subir brazo | Q4 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 6 | Bajar brazo | Q5 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 7 | Abrir pala | Q6 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 8 | Cerrar pala | Q7 | Registro de desplazamiento | Pendiente | Sin medida en esta unidad |
| 9 | Detener | Máscara en cero | Registro de desplazamiento | Pendiente | Verificar reposo en todas las salidas |

## Banco sin alimentación de motores

1. Con la excavadora apagada y el USB desconectado, identifica en la foto o el esquema la placa NodeMCU, la referencia del registro, la referencia de los optoacopladores y los conectores de potencia. Desconecta físicamente la alimentación de los motores. Si no es posible identificar de forma inequívoca cuál es, detente antes de energizar el circuito.
2. Con el circuito aún apagado, sigue Q2 y Q3 hasta la entrada del optoacoplador correspondiente y desde su lado aislado hasta el canal etiquetado del controlador o del mando original. Identifica los nombres de ambos canales. Una medida de continuidad confirma una ruta de cobre en el mismo lado del circuito. Usa el esquema para identificar la función al otro lado de la barrera óptica.
3. Con la alimentación de motores todavía retirada, alimenta únicamente la lógica según el esquema de la placa. En el banco autorizado, solicita DETENER y comprueba el reposo de todas las salidas. Usa una sonda de lógica compatible para observar un solo pulso por salida. El pulso ordinario del firmware tiene un límite de 200 ms. Verifica que las salidas regresen a reposo y comprueba el corte al interrumpir la conexión del equipo.
4. Envía las referencias legibles de la placa y del circuito, las etiquetas de los canales asociados a Q2/Q3 y, si puedes medirlos, el nivel de reposo y la duración del pulso de cada canal. Registra por separado si la etiqueta describe orugas, cabina o sigue sin identificar. Incluye la observación de pérdida de enlace. Omite tokens, nombres de red, contraseñas e identificadores privados.

La medición inicial confirma activación eléctrica. El movimiento mecánico se comprueba después, con la unidad supervisada presencialmente, espacio despejado y posibilidad de cortar la alimentación. Si Q2 y Q3 corresponden a mecanismos distintos, quedan deshabilitadas para operación normal hasta disponer de un mapa específico.

## Firmware de banco

Abre `firmware/DianaOperacion/DianaOperacion.ino` en Arduino IDE. Comprueba la serigrafía de la placa antes de seleccionar **NodeMCU 1.0 (ESP-12E Module)**. Instala el núcleo ESP8266 **3.1.2** y las bibliotecas **ArduinoJson 7.4.3**, **WebSockets 2.7.2** y **WiFiManager 2.0.17**. Copia `config_local.example.h` a `config_local.h` en la misma carpeta y configura allí el token ya provisionado, la contraseña del portal local y la CA pública apropiada para el servidor. El portal Wi-Fi usa la red local de 2.4 GHz.

Esta revisión bloquea Q2/Q3 en el firmware de operación normal mientras `IOT_VERIFIED_TURN_OUTPUTS` sea 0. El banco conserva la confirmación previa de parada y el permiso local de un pulso. Tras verificar que ambas salidas pertenecen al mismo mecanismo, el backend y la configuración local del firmware deben coincidir con la hoja de medidas. El backend usa `IOT_VERIFIED_TURN_MECHANISM=cabina` u `orugas` y conserva la lista de movimientos permitidos. La validación del cableado no acredita límites para movimiento continuo.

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
