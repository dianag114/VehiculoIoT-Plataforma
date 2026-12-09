# Aceptación de la candidata de mandos y Ubuntu

La [matriz de 65 casos](pruebas.md) distingue los requisitos de producción de los ensayos aislados. El vehículo permaneció fuera de las pruebas de envío. La rama candidata no cambia la revisión de producción.

| Acción | Resultado esperado | Resultado observado y evidencia | Estado |
|---|---|---|---|
| Abrir AWS y Vercel en Chromium, entrar como invitado y abrir el detalle de un producto | Formulario y catálogo utilizables | Catálogo público visible en ambos orígenes; en Vercel abrió el detalle Modelo X. En la consola se vieron mensajes de la extensión Cloud, separados del código de la aplicación. | Aprobada, sitios publicados |
| Arrastrar el mando desde la zona muerta, moverlo a derecha/arriba y liberar; repetir con teclado | La perilla se desplaza, la lectura cambia, vuelve al centro y la red no recibe órdenes bloqueadas | Chromium interpretó códigos 4 y 1; centro al soltar. Chromium también interpretó la flecha izquierda. El interceptor WSS recibió cero órdenes. | Aprobada, aplicación aislada |
| Tocar, arrastrar y cancelar el gesto en tamaño móvil | Dirección visible y retorno al centro después de la cancelación | Chromium recibió eventos táctiles y la dirección se mostró; el estado volvió a neutral. | Aprobada, móvil emulado |
| Pulsar brazo y pala con el envío bloqueado | Mostrar el código interpretado y mantener el historial físico sin cambios | Códigos 5 y 8 visibles como no enviados. Sin tramas WSS de tipo orden y sin escrituras REST de movimiento. | Aprobada, aplicación aislada |
| Abrir el menú de DEMOS de una unidad y comprobar la protección | Vista disponible; ejecución bloqueada si falta autorización física | Se abrió el editor de DEMOS. Ejecutar permaneció deshabilitado. La ejecución de una DEMO física sigue pendiente. | Aprobada sólo para el bloqueo |
| Iniciar cámara y pasar una secuencia de una y dos manos por MediaPipe | Detecciones de 21 y 42 puntos; cierre de la pista al salir | El modelo real procesó las imágenes suministradas mediante la cámara de prueba de Chromium. El cierre liberó la pista. Las fotos no prueban la calibración de una cámara física. | Aprobada, cámara de prueba |
| Inyectar orientación vertical estable, aportar una inclinación y desactivar el sensor | Calibrar, mostrar una dirección y dejar de recibir lecturas al desactivar | Calibración y dirección `forward`; al desactivar se borraron las lecturas y el listener dejó de actualizarlas. | Aprobada, eventos de prueba |
| Activar Ruki, aportar una transcripción de prueba y apagar | Reconocer el prefijo y la orden, bloquear el envío y abortar el reconocedor | La vista mostró transcripción y propuesta. DETENER indicó bloqueo de envío y el reconocedor fue abortado. | Aprobada, reconocedor interceptado |
| Simular un 503 del CSS de Voz y volver a pulsar la pestaña | Mostrar el error y poder montar de nuevo la vista | La vista de Voz cargó en el segundo intento, sin ShadowRoot duplicado. | Aprobada, error inyectado |
| Girar, alejar y restablecer el gemelo; cambiar modalidad | El render cambia y se conserva una sola instancia | El canvas reaccionó al arrastre y a la rueda. Se conservó el mismo elemento durante la navegación. | Aprobada, WebGL aislado |
| Ejecutar con la configuración Ubuntu aportada y forzar una respuesta obsoleta tras cambiar el alias | Cambiar sólo el alias; restaurarlo y recargar al detectar HTML incorrecto; permitir repetir la publicación | Los procesos de prueba conservaron API y WSS, restauraron la configuración y repitieron la instalación sin una recarga extra. | Aprobada, archivos y procesos temporales |
| Consultar salud, OpenAPI y catálogos; probar acceso sin sesión | Respuestas reales y rechazo de solicitudes anónimas | AWS respondió a `/health`, OpenAPI y catálogo. FastAPI rechazó REST privado con 401 y los upgrades WSS sin sesión con 403. | Aprobada, AWS sin sesión |
| Verificar administrador, operador, permisos, reservas, Gemini, base de datos y vehículo en producción | Sesiones reales y trazabilidad de las operaciones | Falta una sesión autenticada disponible para el ensayo, el código activo y una verificación supervisada del hardware. | Pendiente |

Reproducción de las pruebas: `CHROMIUM_PATH=/usr/bin/chromium REQUIRE_LIVE_CATALOG=1 npm test`. Las fotos públicas de prueba [una mano](https://storage.googleapis.com/mediapipe-assets/thumb_up.jpg) y [dos manos](https://storage.googleapis.com/mediapipe-assets/right_hands.jpg) se usaron como entrada visual, sin publicar imágenes de una cámara real. Concatena las dos fotos en un Y4M, ocho segundos cada una, y usa `HAND_FIXTURE_VIDEO=/ruta/manos.y4m` para repetir las comprobaciones de 21 y 42 puntos.

Los recortes del mando muestran una dirección interpretada y el envío bloqueado, sin datos de cuenta ni sesión. [Escritorio](evidencias/candidata/mando-vista-escritorio.png) · [Móvil](evidencias/candidata/mando-vista-movil.png).

Se detectó que el gemelo con posición fija durante el desplazamiento móvil podía cubrir el joystick. La candidata deja el gemelo en el flujo normal de móvil y conserva la posición fija en escritorio. La prueba de Chromium verifica cuál elemento recibe el toque en el centro del joystick.

## Integración con el backend recuperado

El ZIP del servicio confirmó que el modo del operador es `wss`. Las pruebas aisladas usan ese valor y el formato de catálogo WSS con nombre e identificador. La habilitación física sigue condicionada a la verificación de firmware. La navegación administrativa incluye modelos, asignaciones, reservas vigentes y auditoría. Playwright verificó el envío con CSRF del formulario de modelos y la lectura de auditoría mediante un interceptor. El backend candidato se valida y entrega por separado en privado. La publicación web por sí sola no instala sus rutas administrativas en Ubuntu.

## Firmware y Voz

El ZIP privado contiene el sketch NodeMCU ESP8266 y la guía de las pruebas en banco. La evaluación del ESP8266 requiere medir el pulso y el estado de las salidas con los motores desconectados. La interfaz de Voz conserva Ruki y añade una consulta explícita a Gemini para la unidad seleccionada. El resultado sólo se presenta como propuesta. El botón de confirmación sigue las mismas reglas del control central. Las pruebas de navegador interceptan Gemini; el servicio de Google requiere configuración privada y validación con una cuenta real.
