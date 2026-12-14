# Vercel como proxy HTTPS y WSS

Referencia de arquitectura: https://github.com/Julioces-m/vehiculo-iot-proxy (revisión 46fc02b2a41aea94ac6825f69b31e28045f53aeb). Se utiliza la misma idea de frontend modular, Node.js y ws, sin copiar su código, credenciales, dominio ni servidor.

El proyecto de referencia conserva FastAPI en EC2; Vercel es el proxy, no reemplaza la base de datos ni el backend. Este candidato sigue esa arquitectura y conserva el contrato propio (sesión HttpOnly, CSRF, mapa físico y rutas /ws/control, /ws/monitoreo y /ws/dispositivo). No se sustituye por el protocolo ajeno.

## Vercel (preview)
Root Directory: frontend. Node.js, dependencias en frontend/package.json. Configurar en el servidor, no en JS público:
- IOT_UPSTREAM_HTTPS: origen HTTPS del backend **propio**, sin ruta, con certificado válido para ese nombre o IP. No usar DuckDNS ni la IP de la referencia.
- IOT_PUBLIC_ORIGIN: origen HTTPS exacto de Vercel que se prueba.
- IOT_PROXY_ENABLE_PRIVATE: dejar ausente hasta comprobar cookies host-only Secure, origen exacto, CSRF, login y asignaciones.
- IOT_PROXY_ENABLE_WSS: dejar ausente hasta comprobar integración WSS y parada segura en entorno aislado. También requiere el interruptor privado.

El proxy público consulta salud y catálogo reales; no inventa datos. REST privado tiene lista de rutas y métodos. WebSocket utiliza un relay por conexión, transmite cookie/origen o Bearer al backend y no almacena ni repite mensajes. No sustituye las autorizaciones de FastAPI. Los interruptores no habilitan el perfil físico de AWS.

## Pendiente
Configurar un endpoint propio sin DuckDNS con certificado TLS válido (por ejemplo IP pública estable con certificado IP), y permitir exactamente el origen Vercel en FastAPI. No usar HTTP ni desactivar TLS. Verificar que las cookies y los límites de origen sean compatibles con el proxy. Probar rewrites, sesión, asignación, desconexión, expiración de funciones Vercel y pérdida de red con simulador. El firmware conserva el destino anterior hasta validar la ruta /api/ws?channel=dispositivo&vehicle=1 y su CA. No flashear ni mover la máquina en preview. Las pruebas históricas siguen usando la arquitectura anterior; ejecutar node tests/vercel-migration.cjs para la política nueva y añadir integración real antes de promover. No se migran datos ni se elimina EC2: hacerlo exigiría un backend persistente nuevo, no solamente un proxy.

Vercel Functions dispone de WebSockets desde octubre de 2026, con duración limitada por invocación. https://vercel.com/changelog/websocket-support-is-now-generally-available
