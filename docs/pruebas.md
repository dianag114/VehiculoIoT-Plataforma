# Matriz de pruebas

Estados registrados el 8 de diciembre de 2026. Las pruebas aisladas interceptan tráfico y ejercitan sólo el frontend. La evidencia de conectividad anterior al 503 se conserva en el [diagnóstico](auditoria.md).

| N.º | Caso | Estado | Evidencia o dependencia |
|---:|---|---|---|
| 1 | Inicio de sesión real de administrador | Bloqueada | Acceso AWS y cuenta autorizada. Navegación del rol probada de forma aislada. |
| 2 | Inicio de sesión real de usuario | Bloqueada | Acceso AWS y cuenta autorizada. Navegación del rol probada de forma aislada. |
| 3 | Credenciales incorrectas | Aprobada | FastAPI devolvió 401 para el origen permitido y datos de prueba inválidos. |
| 4 | Cierre de sesión | Bloqueada | Se comprobó el envío de CSRF y el retorno al acceso en la prueba aislada. |
| 5 | Expiración | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 6 | Revocación | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 7 | Invitado | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 8 | Acceso sin autorización | Aprobada | Sin sesión, /api/me respondió 401 y FastAPI rechazó dos upgrades WSS con 403 en la primera ejecución. |
| 9 | Usuario A no accede al vehículo de usuario B | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 10 | Administrador sin autorización no opera un vehículo vendido | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 11 | Invitado no accede a recursos privados | Bloqueada | La visita pública oculta sección privada y selector. Falta una sesión temporal real. |
| 12 | Registro de modelos | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 13 | Registro de unidades | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 14 | Registro de clientes autorizados | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 15 | Asignaciones | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 16 | Desasignaciones | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 17 | Gestión de comandos | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 18 | DEMOS comerciales | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 19 | DEMOS privadas | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 20 | Auditoría | Bloqueada | Requiere cuenta de prueba, AWS disponible y verificación de autorización y persistencia. |
| 21 | Persistencia en RDS | Bloqueada | El health inicial acreditó conectividad. La persistencia de un cambio de prueba exige acceso a RDS. |
| 22 | Catálogo real | Fallida | HTTP 200 con cuatro modelos en la primera ejecución. Catálogo inaccesible al repetir. |
| 23 | Disponibilidad de unidades | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 24 | Reserva temporal | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 25 | Exclusión de reservas simultáneas | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 26 | Expiración | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 27 | Liberación segura | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 28 | Bloqueo de comandos no autorizados | Bloqueada | La UI bloqueó órdenes. Falta verificar autorización del servidor con sesiones reales. |
| 29 | HTTPS real | Fallida | HTTPS con verificación TLS en la primera ejecución. La reanudación devolvió 503 desde la ruta de red. |
| 30 | API AWS | Fallida | /health y /openapi.json respondieron inicialmente. Última prueba de /health recibió 503. |
| 31 | Diagnóstico de RDS | Bloqueada | La primera respuesta informó RDS conectado. AWS inaccesible en la reanudación. |
| 32 | WSS autenticado | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 33 | Autorización WSS por unidad | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 34 | Conexión ESP8266 | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 35 | Reconexión | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 36 | Ausencia de repetición de comandos antiguos | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 37 | Bloqueo de suscripciones cruzadas | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 38 | Manejo de desconexiones | Bloqueada | Se probó la interfaz en indisponibilidad HTTP y el cierre WSS aislado. Falta pérdida de comunicación real. |
| 39 | Joystick | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 40 | Gestos | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 41 | Giroscopio | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 42 | Voz | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 43 | DEMO COMPLETA | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 44 | DETENER | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 45 | Cancelación de DEMO | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 46 | Detención ante desconexión | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 47 | Cambio seguro de modalidad | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 48 | Confirmaciones del dispositivo | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 49 | Sincronización del gemelo digital | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 50 | Persistencia del historial | Bloqueada | Requiere FastAPI activo, firmware desplegado y prueba física supervisada. |
| 51 | Escritorio | Aprobada | Chromium 1440 × 900, acceso y visita pública. Tablero probado de forma aislada. |
| 52 | Tablet | Aprobada | Chromium 820 × 1180, acceso y visita pública. |
| 53 | Teléfono | Aprobada | Chromium 390 × 844, acceso y visita pública. La prueba usa un viewport, no un teléfono real. |
| 54 | Formulario de acceso completo | Aprobada | Campos visibles al cargar, con etiquetas y visualización de contraseña. |
| 55 | Botón de invitado centrado | Aprobada | Alineación horizontal comprobada en tres tamaños. |
| 56 | Historial desplegable | Aprobada | Aislada. Contraído inicialmente y muestra historial al abrirse. |
| 57 | Ausencia de paneles duplicados | Aprobada | Un historial común y paneles de modalidad sin consolas duplicadas. |
| 58 | Ausencia de simulación operativa | Aprobada | Sin recorrido de simulación en el HTML integrado y sin datos de catálogo de sustitución. |
| 59 | Navegación | Aprobada | Navegación pública y prueba aislada de usuario y administrador. |
| 60 | Accesibilidad | Pendiente | Verificadas etiquetas, controles y presencia de foco visible. Falta recorrido integral con tecnologías de asistencia. |
| 61 | Ausencia de errores importantes en consola | Aprobada | No hubo errores JavaScript no controlados en las rutas de interfaz probadas. |
| 62 | Rendimiento | Pendiente | Verificada la carga separada de 3D y recursos WASM. Falta medir rendimiento en dispositivos reales. |
| 63 | Carga del modelo 3D | Aprobada | Prueba aislada de Three.js con WebGL. Persiste el mismo canvas al cambiar de modalidad. |
| 64 | Permisos de cámara y micrófono | Pendiente | Probada visualización de controles. Falta comprobar permisos y hardware en navegadores compatibles. |
| 65 | Compatibilidad sensorial | Pendiente | Falta un teléfono Android y un iPhone con sensores habilitados. |

## Capturas

El acceso se capturó en [escritorio](evidencias/acceso-escritorio.png), [tablet](evidencias/acceso-tablet.png) y [teléfono](evidencias/acceso-telefono.png). El catálogo en [escritorio](evidencias/catalogo-escritorio.png), [tablet](evidencias/catalogo-tablet.png) y [teléfono](evidencias/catalogo-telefono.png) muestra la indisponibilidad real del origen al repetir la prueba.
