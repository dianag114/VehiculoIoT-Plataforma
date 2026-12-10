# Plataforma Vehículo IoT

Interfaz modular para operar, monitorizar y administrar la excavadora y su catálogo. El sitio estático se sirve desde [la plataforma](https://vehiculoo-iot.duckdns.org/plataforma/) y consume FastAPI en el mismo origen. FastAPI usa Amazon RDS MySQL. Nginx termina TLS y publica HTTPS y WSS.

## Estructura y ejecución

- `index.html` está en la raíz de la publicación. Los módulos, vistas, CSS, bibliotecas y recursos del modelo están en `assets/`.
- Sirve el directorio por HTTP para revisar la interfaz. La sesión y las órdenes reales solo funcionan desde el origen HTTPS definido por la plataforma. El arnés de regresión intercepta REST y WSS y usa datos ficticios.
- El backend administra usuarios, asignaciones, catálogo y consultas. Los roles se validan en el servidor. El navegador usa la cookie `iot_session` y CSRF cuando corresponde.
- La configuración pública de la interfaz se encuentra en `assets/js/core/config.js`. El firmware usa un archivo local separado para configuración sensible.

## REST y WebSocket

`/health` informa la disponibilidad. Las rutas por vehículo consultan catálogo, estado, historial y demostraciones. Se conservan `/ws/control/{id}`, `/ws/dispositivo/{id}` y `/ws/monitoreo/{id}`. El despachador comprueba el catálogo asignado y las autorizaciones antes de enviar. El identificador de catálogo y el código físico son campos distintos.

## Modalidades y gemelo

- Joystick y botones comparten el despachador. El joystick admite puntero y teclado y se mueve visualmente en diagonal. El comando se elige por el eje dominante.
- Encendido autoriza temporalmente la sesión de control. Apagado solicita parada y revoca la operación. DETENER funciona de forma independiente cuando hay un canal autorizado.
- MediaPipe conserva calibración y detección de orugas. La guía de torreta y pala sirve para diagnóstico de gestos que carecen de correspondencia física confirmada.
- Los sensores del teléfono conservan calibración de inclinación y sacudidas. Cabina permite diagnosticar la inclinación. El modo Pala requiere datos recientes tanto de orientación como de movimiento.
- Ruki se activa con la palabra de llamada o escucha puntual en español de México. El intérprete local admite sinónimos y direcciones opuestas. La prueba de texto solo muestra una propuesta. Las propuestas habladas de movimiento caducan y requieren confirmación manual. Cuando hay un modelo local compatible, la captura puntual usa una sola pista con medidor, hasta ocho segundos y 2 MiB. Si falta el modelo, el navegador puede usar su servicio de reconocimiento de voz.
- El gemelo anima un movimiento de la sesión únicamente tras el ACK correlacionado. Es una pose estimada basada en la orden, con el inicio físico sin instrumentar. El historial muestra confirmaciones del dispositivo. Las secuencias de demostración usan el mismo modelo en una vista previa identificada como simulación y cancelable.

## Firmware y seguridad

ESP8266 con TLS, Bearer individual, nonce, confirmación idempotente, caducidad, parada local y pulso máximo de 200 ms. El registro 74HC595 usa D4 para DS, D2 para STCP y D1 para SHCP. El banco conserva ARM ONE y una parada confirmada previa a cada pulso. La sesión de operación usa desafío, autorización física y revocación. La habilitación de movimientos en producción requiere comprobación eléctrica y aprobación explícita.

| Código | Movimiento | Salida |
| --- | --- | --- |
| 1 | Avanzar | Q0 |
| 2 | Retroceder | Q1 |
| 3 | Girar izquierda | Q2 |
| 4 | Girar derecha | Q3 |
| 5 | Subir brazo | Q4 |
| 6 | Bajar brazo | Q5 |
| 7 | Abrir pala | Q6 |
| 8 | Cerrar pala | Q7 |
| 9 | Detener | Todas apagadas |

## Publicación y recuperación

Extrae una versión nueva y reversible de la interfaz. La publicación requiere comprobar el contrato del backend activo, los roles, la disponibilidad del canal y el bloqueo de movimientos. Conserva el puntero de la versión previa y restáuralo si falla una comprobación crítica. Verifica la huella del HTML servido, `/health`, la sesión y el catálogo después de publicar o revertir.
