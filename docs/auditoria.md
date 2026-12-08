# Auditoría de recuperación

## Fuentes

| Fuente | Revisión observada | Resultado |
|---|---|---|
| `dianag114/carrito` | `verificacion-plataforma` · `c46b83a62aabde8d9655d0afd49ef47293ddeb9f` | El HTML integrado cargaba aplicaciones antiguas dentro de árboles de prácticas. Selección y actividad podían recurrir a simulación. |
| `dianag114/Backend_VehiculoIoT` | `main` · `d6e1fba10fea9fc7509f23be68e5c0498fb0e5c4` | Implementación histórica con `/status`, `/ws` y estado en archivo. Se mantiene como referencia histórica. |
| API desplegada | OpenAPI capturado el 8 de diciembre de 2026 | FastAPI anuncia recursos REST de vehículos, comandos, estado, historial, DEMOS, movimientos, autenticación, catálogo y simulador histórico. El código fuente del despliegue no está en las referencias recuperadas. |

Se revisaron el acceso, el tablero, los clientes REST y WSS, recursos administrativos, el catálogo de comandos, el gemelo y los módulos de las prácticas. El script anterior `deploy/plataforma-ec2.sh` requiere Linux y Nginx. El sistema operativo y el proxy activo requieren acceso a EC2 para confirmarse.

## Evidencia HTTP del 8 de diciembre de 2026

| Comprobación | Primera ejecución | Reanudación |
|---|---|---|
| `GET /health` | HTTP 200, API disponible y RDS conectado según el diagnóstico FastAPI | HTTP 503, tiempo de espera antes de recibir cabeceras del origen |
| `GET /docs`, `GET /openapi.json` | HTTP 200 | `/openapi.json` HTTP 503 |
| `GET /api/catalogo` | HTTP 200, cuatro modelos anunciados, prueba física deshabilitada | Catálogo inaccesible desde la vista previa al repetir la prueba |
| `GET /api/me`, `GET /api/control/modo` sin sesión | HTTP 401 | Pendientes de repetir cuando responda el origen |
| `POST /api/auth/login`, prueba negativa | Desde Vercel, 403 por origen. Desde el origen AWS, 401 por credenciales inválidas | Pendiente con cuentas reales |
| `GET /plataforma/` | HTTP 404 | Publicación estática pendiente en AWS |
| Upgrade a `/ws/control/1` y `/ws/monitoreo/1` sin sesión | HTTP 403 en ambas rutas | Handshake autenticado pendiente |
| Vercel anterior | Raíz pública HTTP 200. La vista previa previa redirigió a autenticación | El proxy antiguo de salud agotó la espera |

Origen comprobado [API](https://vehiculoo-iot.duckdns.org/) · [Swagger](https://vehiculoo-iot.duckdns.org/docs).

OpenAPI documenta REST. La forma de mensajes WSS recuperada de los clientes anteriores es una referencia de implementación. Las sesiones válidas, el permiso por unidad, la exclusividad global, la vigencia de órdenes y el watchdog del dispositivo requieren inspección del backend activo y pruebas supervisadas. Un registro `ESP8266_ACK` indica confirmación del dispositivo. La interfaz lo muestra como pose estimada.

## RDS y firmware

El diagnóstico inicial acredita acceso de FastAPI a RDS. El DDL, los procedimientos, las vistas y los conteos necesitan un usuario de lectura autorizado. La consulta disponible en `database/documentation/inventory-readonly.sql` obtiene metadatos del esquema seleccionado. El diagrama entidad-relación, las migraciones UP/DOWN y la verificación del respaldo quedan pendientes del esquema real. No se aplicaron cambios ni se ejecutaron escrituras de prueba.

El historial de ambos repositorios no contiene el firmware del ESP8266. La identificación del dispositivo, sus pines y el protocolo quedan pendientes de recuperar el código que está efectivamente cargado. No se enviaron órdenes físicas.

## Recuperación de EC2 y comprobación del 8 de diciembre de 2026

DuckDNS resolvió a `50.16.226.254`. La asociación de esa dirección a la instancia requiere acceso a AWS. Cloud pudo validar HTTPS mediante su proxy administrado. La conexión directa desde Cloud se rechazó, así que el certificado en el origen y el proxy inverso activo siguen pendientes de inspección en EC2.

- `/health`, `/docs`, `/openapi.json` y `/api/catalogo` respondieron HTTP 200. El diagnóstico reportó `api=disponible` y `rds=conectado`.
- OpenAPI anuncia 25 rutas HTTP. El catálogo devolvió cuatro modelos y tres entradas de exhibición. El campo `prueba_fisica_habilitada` sigue en `false`.
- `/api/me`, `/api/vehiculos` y `/api/control/modo` devolvieron 401 sin sesión. FastAPI distinguió origen no autorizado (403) de credenciales inválidas desde su propio origen (401).
- Los handshakes WSS sin sesión de la unidad de referencia devolvieron 403 tanto en control como monitoreo. No se enviaron tramas ni órdenes.
- `/plataforma/` sigue devolviendo 404. Quedan pendientes la publicación en el origen AWS, las sesiones de administrador y usuario, y la inspección de Uvicorn, el proxy, el esquema RDS y el firmware.
- El repositorio público de destino conserva los tres commits de recuperación. Gitleaks 8.30.1 revisó el historial previo a la publicación sin encontrar secretos. Se revisaron las capturas de acceso y catálogo antes de publicar.
