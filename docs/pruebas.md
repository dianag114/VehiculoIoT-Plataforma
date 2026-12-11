# Matriz de pruebas

Estados actualizados para la recuperación visual y la instalación operativa de Ubuntu. Las pruebas aisladas interceptan tráfico y ejercitan sólo el frontend. El [diagnóstico](auditoria.md) conserva resultados históricos y actuales.

| N.º | Caso | Estado | Evidencia o dependencia |
|---:|---|---|---|
| 1 | Inicio de sesión real de administrador | Bloqueada | La ruta /plataforma/ responde HTTP 200. Falta verificar una sesión real del rol desde Cloud. |
| 2 | Inicio de sesión real de usuario | Bloqueada | La ruta /plataforma/ responde HTTP 200. Falta verificar una sesión real del rol desde Cloud. |
| 3 | Credenciales incorrectas | Aprobada | FastAPI volvió a devolver 401 para el origen permitido y datos de prueba inválidos. Vercel recibió 403 por origen. |
| 4 | Cierre de sesión | Bloqueada | Se comprobó el envío de CSRF y el retorno al acceso en la prueba aislada. |
| 5 | Expiración | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 6 | Revocación | Bloqueada | Requiere cuentas válidas, asignaciones verificadas y API AWS disponible. |
| 7 | Invitado | Bloqueada | Se verificó la navegación pública y el catálogo real. La API reporta prueba física deshabilitada y OpenAPI no anuncia sesión temporal. |
| 8 | Acceso sin autorización | Aprobada | Sin sesión, /api/me, /api/vehiculos y /api/control/modo devolvieron 401. Los dos upgrades WSS devolvieron 403. |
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
| 21 | Persistencia en RDS | Bloqueada | FastAPI confirma que accede a RDS. La evidencia de una escritura y su lectura posterior requiere una cuenta autorizada y un registro de prueba. |
| 22 | Catálogo real | Aprobada | HTTP 200 con cuatro modelos y tres entradas de exhibición. La visita pública carga los datos reales en escritorio, tablet y teléfono. |
| 23 | Disponibilidad de unidades | Bloqueada | La exhibición y los detalles públicos están visibles. FastAPI indica que la prueba física está deshabilitada y no informa disponibilidad reservable. |
| 24 | Reserva temporal | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 25 | Exclusión de reservas simultáneas | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 26 | Expiración | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 27 | Liberación segura | Bloqueada | Faltan el contrato backend y las pruebas reales de la sesión temporal y las reservas. |
| 28 | Bloqueo de comandos no autorizados | Bloqueada | La UI bloqueó órdenes. Falta verificar autorización del servidor con sesiones reales. |
| 29 | HTTPS real | Aprobada | Los endpoints públicos respondieron mediante HTTPS con validación TLS desde Cloud. La inspección directa del certificado del origen queda pendiente. |
| 30 | API AWS | Aprobada | /health, /docs, /openapi.json y /api/catalogo respondieron HTTP 200. OpenAPI anuncia 25 rutas HTTP. |
| 31 | Diagnóstico de RDS | Aprobada | /health respondió HTTP 200 con rds=conectado. La auditoría directa del esquema permanece pendiente. |
| 32 | WSS autenticado | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 33 | Autorización WSS por unidad | Bloqueada | Requiere sesión válida, contrato WSS activo y dispositivo cuando corresponda. |
| 34 | Conexión ESP8266 | Bloqueada | No hay una sesión autorizada para verificar la unidad. El catálogo informa que la prueba física está deshabilitada. |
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
| 59 | Navegación | Aprobada | Navegación pública y prueba aislada con entradas diferenciadas: dashboard empresarial y Mis vehículos. |
| 60 | Accesibilidad | Pendiente | Verificadas etiquetas, controles y presencia de foco visible. Falta recorrido integral con tecnologías de asistencia. |
| 61 | Ausencia de errores importantes en consola | Aprobada | No hubo errores JavaScript no controlados en las rutas de interfaz probadas. |
| 62 | Rendimiento | Pendiente | Verificada la carga separada de 3D y recursos WASM. Falta medir rendimiento en dispositivos reales. |
| 63 | Carga del modelo 3D | Aprobada | Prueba aislada de Three.js con WebGL. Persiste el mismo canvas al cambiar de modalidad. |
| 64 | Permisos de cámara y micrófono | Pendiente | Probada visualización de controles. MediaPipe cargó MJS, WASM y TASK e inició el detector con cámara de prueba. Pendientes: cámara física, una y dos manos, y micrófono físico. |
| 65 | Compatibilidad sensorial | Pendiente | Falta un teléfono Android y un iPhone con sensores habilitados. |

## Capturas

El acceso se capturó en [escritorio](evidencias/acceso-escritorio.png), [tablet](evidencias/acceso-tablet.png) y [teléfono](evidencias/acceso-telefono.png). El catálogo en [escritorio](evidencias/catalogo-escritorio.png), [tablet](evidencias/catalogo-tablet.png) y [teléfono](evidencias/catalogo-telefono.png) muestra la indisponibilidad real del origen al repetir la prueba.

Después de recuperar EC2, la interfaz volvió a cargar los datos reales de AWS. Las nuevas capturas conservan la exhibición y muestran el estado de la prueba física en [escritorio](evidencias/catalogo-en-linea/catalogo-escritorio.png), [tablet](evidencias/catalogo-en-linea/catalogo-tablet.png) y [teléfono](evidencias/catalogo-en-linea/catalogo-telefono.png).

## Aceptación funcional del prototipo físico

Los 200 ms son el límite nominal programado en Timer1. La medición instrumental del contacto fue un criterio adicional de desarrollo y la operadora confirma que no es un requisito académico. Los ocho ACK reales y la observación de los optoacopladores respaldan la selección individual de canales, sin cuantificar la duración del cierre.

La comprobación supervisada empieza con la batería de la excavadora retirada: Encendido, ARM SESSION, DETENER, Apagado y rechazo de órdenes sin una sesión válida. Para la prueba con batería, usar una superficie plana despejada, con observación directa y capacidad presencial de interrumpir la alimentación. Probar un movimiento breve cada vez; comprobar retorno a reposo y la correspondencia entre movimiento observado, ACK, gemelo e historial. Parar si el movimiento persiste, se activa otra función o se pierde supervisión. La demostración funcional no certifica la duración eléctrica, el estado de los contactos antes de inicializar GPIO ni la posición mecánica. D7/D8 quedan fuera hasta confirmar sus señales.
