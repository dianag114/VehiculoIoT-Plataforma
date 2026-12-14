# Operación y validación de VEHÍCULO IoT

## Diagnóstico de la revisión de partida

La base de esta revisión es `20fdaa3e28958de421c65f410d33094246199329` de `dianag114/VehiculoIoT-Plataforma`. El repositorio histórico `carrito` en `9c18507` contiene las prácticas anteriores. `Backend_VehiculoIoT` en `d6e1fba` usa un archivo local para estado y un WebSocket distinto. Los routers en `deploy/continuo/backend-overlay` dependen de módulos del backend que se ejecuta en EC2. El repositorio contiene el sketch actual de referencia. La versión cargada en la placa queda por cotejar.

| Componente | Causa y efecto observados | Archivos y verificación |
|---|---|---|
| Manual | Una inversión del joystick podía dejar una dirección en espera hasta el ACK de reposo. La liberación debía cancelar también esa dirección. | `app.js`, `modalities.js`. Zona muerta, eje dominante y navegación en pruebas locales. La renovación y el reposo de la placa requieren banco. |
| Gestos | La mano derecha utilizaba dos acciones virtuales de prácticas anteriores y el controlador central solo aceptaba los códigos 1–4 de visión. Un cambio de gesto podía prolongar la intención anterior mientras se confirmaba la nueva. | `gesture-engine.js`, `vision-input.js`, `camera-panel.js`, `command-catalog.js`, `gestos.html`. Clasificación sintética de ambas manos, puño, conflicto y pérdida de la mano activa. |
| Giroscopio | Hay dos clasificadores de orientación según la postura de calibración y un detector de sacudidas separado. Las instrucciones de la interfaz llamaban pala a la elevación del brazo. Los giros físicos de orugas siguen sujetos a comprobación de cableado. | `sensor-panel.js`, `giroscopio.html`. Pruebas sintéticas de signos, perfiles de postura, neutral y dirección del impulso. |
| Ruki | El filtro global rechazaba toda negación. Algunas expresiones direccionales eran rechazadas o tenían dos interpretaciones. | `ai-client.js`, `config.js`, `voice-panel.js`. Pruebas de dirección, corrección, detención, pregunta y ambigüedad. La confirmación de movimientos sigue en el panel. |
| EC2, WSS y firmware | El control efectivo depende de la versión desplegada, el modo autorizado, la presencia del ESP8266, la sesión exclusiva y el consentimiento local. La revisión más reciente introdujo el botón FLASH para confirmar la sesión. | `control_ws.py`, `operation-session.js`, `DianaOperacion.ino`. Comprobaciones públicas y compilación completadas. Falta comprobar servicios y sesiones en EC2. |
| Historial | La API devolvía como máximo diez registros. Los pulsos salen de un procedimiento MySQL y las órdenes continuas de las ejecuciones reportadas. | `api.py`, `api-client.js`, `app.js`, `index.html`. Resumen y consulta paginada probados con datos aislados. Falta comprobar si el procedimiento entrega todos los pulsos históricos en la base activa. |
| Gemelo | El modelo ya consume confirmaciones de pulso y estados de movimiento continuo. La pose se estima a partir del comando. | `app.js`, `twin-motion.js`. El historial paginado no alimenta la animación. La comparación de pose con un movimiento observado requiere banco. |
| Vista previa | El servidor de desarrollo publicaba archivos de documentación internos al directorio estático. La prueba esperaba 404. | `deploy/preview.py`. La prueba verifica el archivo de entrada, los recursos permitidos, MIME y rutas excluidas. |

## Correspondencia a comprobar en banco

| Código | Salida lógica | Función |
|---:|---|---|
| 1 | Q0 | Avanzar |
| 2 | Q1 | Retroceder |
| 3 | Q2 | Izquierda. En la unidad 1, el commit `f2781e8` documenta cabina. |
| 4 | Q3 | Derecha. En la unidad 1, el commit `f2781e8` documenta cabina. |
| 5 | Q4 | Subir brazo |
| 6 | Q5 | Bajar brazo |
| 7 | Q6 | Abrir pala |
| 8 | Q7 | Cerrar pala |
| 9 | Enmascarar todas las salidas | DETENER |

Q0–Q7 son salidas del registro de desplazamiento. El sketch declara D4, D2 y D1 para datos y relojes del registro, y GPIO0 para confirmar la sesión con el botón FLASH. La salida física correspondiente a cada Q se verifica con los motores sin alimentación antes de habilitarla. El sketch limita los pulsos a 200 ms y exige límites por canal para la operación continua. Luz y sonido se muestran en la demostración virtual.

## Sesiones y uso

Desde el origen HTTPS, inicia sesión y selecciona la unidad asignada. Comprueba que el equipo esté conectado, pulsa **Encendido** y sigue la indicación de confirmación local. Con `20fdaa3` en el backend y la placa, la confirmación usa el botón FLASH durante la ventana indicada. **DETENER** cancela el movimiento y **Apagado** cierra la autorización. La capacidad de consultar historial depende de los permisos de la unidad. **Consultar historial físico** muestra la primera página y **Movimientos anteriores** navega hacia atrás.

- **Joystick**. Usa la palanca, las flechas con foco en la palanca o los botones de movimiento. En la unidad 1, los controles físicos laterales requieren un mecanismo verificado en banco y anunciado por el backend.
- **Gestos**. Calibra la mano abierta frente a la cámara. La izquierda dirige el desplazamiento. Con la derecha, índice arriba o abajo mueve el brazo, V abre la pala y pinza la cierra. Inclinar la palma derecha identifica cabina. Un puño cancela el movimiento.
- **Giroscopio**. Autoriza sensores y calibra la postura de cada modo. Mantén la habilitación para el control físico. En el modo de sacudidas, arriba y abajo corresponden al brazo.
- **Ruki**. Activa el micrófono o usa la palabra de activación, formula una orden y confirma la propuesta de movimiento. Una detención hablada solicita la parada directamente. La clasificación usa gramática y reglas locales de intención. Gemini y otros servicios externos siguen fuera de la ruta de control.

## Contrato HTTP y WSS de la revisión

| Canal | Función |
|---|---|
| `GET /api/me`, `GET /api/vehiculos`, `GET /api/control/modo` | Sesión del operador, unidades visibles y capacidades anunciadas por el backend. |
| `/ws/control/{vehicleId}` | Sesión autenticada del panel. Las solicitudes de operación y movimiento llevan CSRF y autorización de operación según el tipo. `orden` lleva identificador de catálogo, clave única y modalidad. `movimiento_inicio`, `movimiento_renovar` y `movimiento_fin` gestionan la intención continua. `detener` cancela la autorización de operación. |
| `/ws/dispositivo/{vehicleId}` | Conexión saliente del ESP8266. El backend autoriza el dispositivo y envía órdenes identificadas. El firmware comprueba vigencia, autorización, identificador y nonce. El ACK o rechazo se correlaciona con la orden. |
| `/ws/monitoreo/{vehicleId}` | Eventos autorizados de presencia, actividad e historial. La presencia del socket de monitoreo por sí sola indica la conexión del panel. |
| `GET /api/vehiculos/{id_vehiculo}/historial?limite=10&fisico=true` | Resumen de confirmaciones que utiliza la interfaz y la reproducción estimada de pulsos. |
| `GET /api/vehiculos/{id_vehiculo}/historial/fisico` | Vista paginada de confirmaciones por unidad. Parámetros opcionales `limite` de 1 a 50 y `antes` con el cursor devuelto por la API. Respuesta con `movimientos` y `siguiente`. |

La ruta nueva requiere autorización sobre la unidad y mezcla pulsos `ESP8266_ACK` del procedimiento `sp_obtener_historial` con ejecuciones continuas reportadas. Usa fecha UTC e identificador como criterio de orden. La interfaz convierte fechas con zona a `America/Mexico_City`. El ACK acredita lo reportado por la electrónica. Verificar movimiento mecánico o posición requiere observación o sensores que lo midan. Para asociar todos los registros a un dispositivo cliente y usuario a largo plazo hace falta confirmar el esquema, su retención y la procedencia de los pulsos antiguos.

La única evidencia pública sobre MySQL es el diagnóstico de `/health`. Para acreditar RDS, revisa en EC2 el destino efectivo de las conexiones del API y de los modelos de acceso, coteja el destino con la instancia desde AWS y ejecuta la consulta de `database/documentation/inventory-readonly.sql` con un usuario de lectura. Comprueba qué devuelve el procedimiento para una unidad con más de diez pulsos. La aceptación de persistencia exige un movimiento supervisado que pueda consultarse desde otra sesión autorizada.

## Compilar el sketch

1. En Arduino IDE, instala el soporte ESP8266 3.1.2 del índice oficial `https://arduino.esp8266.com/stable/package_esp8266com_index.json`.
2. Abre `firmware/DianaOperacion/DianaOperacion.ino` y selecciona **NodeMCU 1.0 (ESP-12E Module)**. Las versiones usadas en la compilación de prueba fueron ArduinoJson 7.4.3, WebSockets 2.7.2 y WiFiManager 2.0.17.
3. Copia `config_local.example.h` como `config_local.h` local. Configura el token provisionado para el dispositivo, la contraseña privada del portal Wi-Fi y la cadena de CA pública que valida el origen WSS. Mantén el archivo de equipo fuera del repositorio.
4. Para reproducir el build con la adaptación BearSSL del repositorio, usa `firmware/Build-DianaOperacion.ps1` con las rutas de Arduino CLI, el núcleo 3.1.2, el directorio del sketch y un directorio de compilación. El script comprueba la huella del código BearSSL antes de adaptar la escritura TLS y verifica qué archivo entró en la compilación.
5. Conecta la placa al USB, identifica su puerto y mantén desconectada la alimentación de los motores. Carga el binario revisado y abre el monitor serial a 115200. Comprueba Wi-Fi, WSS autenticado y reposo inicial. Verifica el botón local, una orden corta por salida, el ACK, el vencimiento, la pérdida de comunicación y la reconexión antes de probar la mecánica.

## Resultados de comprobación

| Prueba | Resultado |
|---|---|
| API pública | HTTP 200 en `/health`, `/openapi.json`, `/docs`, `/api/catalogo` y `/plataforma/`. HTTP 401 en las rutas de sesión consultadas sin autenticación. |
| WSS público | HTTP 403 al intentar el upgrade sin sesión para control y monitoreo, sin enviar tramas. |
| Interfaz | Chromium con tráfico interceptado para administrador y usuario. Historial, navegación, gemelo y liberación de una pista de video de prueba en MediaPipe. El catálogo público se comprobó en tres tamaños de pantalla. |
| Mandos | Firmas geométricas, frases, posturas y sacudidas sintéticas. La prueba no certifica actuación física ni permisos de sensores en Android o iPhone. |
| Historial HTTP | FastAPI con SQLite de prueba y procedimiento legado simulado. Se comprobó autorización por unidad, exclusión de registros virtuales y paginación con fechas empatadas. |
| Firmware | Compilación NodeMCU con configuración de ejemplo, sin credenciales. RAM estática 34 500 bytes, IRAM 61 371 de 65 536 bytes y código en flash 459 236 de 1 048 576 bytes. |
| Aceptación física | Pendiente. Sin sesión autenticada de producción, acceso a EC2/RDS ni placa conectada a este equipo. |

## Publicación y aceptación

Usa `deploy/preview.py` para la vista pública de desarrollo y `npm test` para las comprobaciones aisladas. La vista previa pública reenvía lecturas concretas y conserva privadas las sesiones del origen AWS. Para una prueba autenticada, utiliza la revisión publicada en el origen HTTPS y un operador autorizado.

Aplica el router de historial solo después de comparar el entorno EC2 con `deploy/continuo/backend-overlay` y verificar sus módulos dependientes y permisos. Conserva una copia de la revisión activa y sigue [Despliegue y reversión](despliegue.md) para publicar el frontend. La verificación final requiere el ESP8266 conectado, comprobación eléctrica supervisada y ejecución desde dos redes con una cuenta autorizada. Incluye el cambio de modalidad, la transferencia de control, el historial consultado desde otro equipo y la parada autónoma al perder la conexión.
