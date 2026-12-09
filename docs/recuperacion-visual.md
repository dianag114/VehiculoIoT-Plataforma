# Recuperación de las prácticas

Fuente inmutable: [carrito en c46b83a](https://github.com/dianag114/carrito/tree/c46b83a62aabde8d9655d0afd49ef47293ddeb9f). Se capturaron las cinco prácticas originales en Chromium antes de modificar las vistas. Se compararon con las capturas aportadas de la plataforma integrada.

| Práctica | Componente que faltaba | Fuente original | Integración |
|---|---|---|---|
| CONTROL 4.1 | Hero con excavadora, cruceta, orbe, botones táctiles con iconos | `control-4.1/index.html`, `assets/css/styles.css`, `assets/js/joystick.js` | Vista y CSS originales en `assets/views/control.html` y `assets/css/control.css`. Los botones usan el catálogo central. |
| MONITOREO 4.2 | Lectura humana del estado, comandos y origen del historial | `monitoreo-4.2/index.html`, `monitor.js` | Se mantiene el desplegable único. El módulo de monitoreo muestra nombres legibles, distingue Workbench y no inventa una zona horaria. |
| GESTOS 5.1 | Hero, visor, guías, detección izquierda/derecha, calibración y sensibilidad | `practica-5.1/index.html`, `assets/css/styles.css`, motor de gestos y MediaPipe | Vista original filtrada y conectada a MediaPipe ya incluido. Se conserva la indicación de gestos de mecanismos sin asignar equivalencias físicas sin verificar. |
| GIROSCOPIO 5.2 | Hero, instrumento, teléfono y compás, lecturas, modos de orugas/cabina/pala, guía | `practica-5.2/index.html`, `assets/css/styles.css`, motores de orientación y sacudida | Vista original con datos del sensor real, calibración y mando de habilitación mantenida. |
| VOZ 5.3 | Hero Excavadora IA, visualizador, Ruki, transcripción, propuestas y guía | `practica-5.3/index.html`, `assets/css/styles.css`, `wake-voice.js` | Vista original conectada al reconocedor del navegador. El envío requiere confirmación para los movimientos. Gemini queda pendiente del backend. |

Las vistas son parciales dentro de `assets/views`. Comparten sesión, unidad, canal de control, monitoreo y gemelo. Se retiraron de las parciales los giros programados, las consolas repetidas, los simuladores y la configuración de conexiones duplicadas.

## Comparación y evidencias

La prueba automatizada captura administración, Mis vehículos, Joystick, Gestos, Giroscopio, Voz, historial y DEMOS con cuentas sintéticas e interceptación de servicios. Se conserva la comparación visual en el espacio de trabajo. Para reproducirla, instala las dependencias y ejecuta `OPERATIONAL_EVIDENCE_DIR=./test-results/comparacion node tests/operational-ui.cjs`.

La prueba de cámara inicia MediaPipe con el bundle, WASM y modelo incluidos, procesa el flujo de prueba de Chromium y verifica que se libera la pista al cerrar. Las pruebas de una y dos manos reales y los movimientos físicos quedan pendientes.
