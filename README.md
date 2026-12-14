# VEHÍCULO.IOT

Frontend unificado de gestión, monitoreo y control de vehículos IoT. Recupera el trabajo de la rama `verificacion-plataforma` y conserva FastAPI en la infraestructura existente. La entrada pública está en Vercel y el acceso autenticado vive bajo el origen de AWS. La activación del control físico está condicionada a la verificación del backend activo y del firmware.

## Arquitectura

```mermaid
flowchart LR
    V[Vercel · acceso y catálogo público]
    O[AWS HTTPS · aplicación del mismo origen]
    F[FastAPI]
    R[(Amazon RDS · MySQL)]
    H[ESP8266]
    V -->|GET públicos| F
    O -->|REST con sesión y CSRF · WSS con sesión| F
    F --> R
    H -->|WSS saliente · órdenes y confirmaciones| F
```

- `frontend/index.html` es el punto de entrada. `frontend/assets/` contiene estilos, módulos ES6, fuentes, imágenes, Three.js, MediaPipe y licencias.
- `database/documentation/` contiene la consulta de solo lectura para levantar el esquema real.
- `firmware/DianaOperacion/` contiene el sketch NodeMCU de referencia.
- `deploy/` contiene la vista previa, el empaquetado estático y la publicación reversible en Ubuntu.
- `tests/` contiene integración HTTP real y pruebas de interfaz. Las pruebas aisladas interceptan tráfico y mantienen sus datos fuera de la publicación.
- `docs/` contiene el diagnóstico, el procedimiento de despliegue, la matriz y las capturas.

## Vista previa y comprobaciones

Requiere Python 3 y Node.js 24. Instala las dependencias desde la raíz del proyecto. Para Chromium ya instalado, configura `CHROMIUM_PATH` y omite la descarga del navegador.

```bash
npm ci
npx playwright install chromium
python deploy/preview.py --port 3000
# En otra terminal:
npm test
npm run test:live
```

`PREVIEW_URL`, `CHROMIUM_PATH` y `EVIDENCE_DIR` son opcionales para las pruebas. `REQUIRE_LIVE_CATALOG=1` hace fallar la comprobación de la interfaz cuando AWS está inaccesible. `--auth-negative` habilita dos solicitudes de login con una cuenta de prueba inexistente para probar origen y credenciales inválidas. En un entorno con proxy, Node 24 admite `--use-env-proxy`.

La vista previa sólo reenvía lecturas públicas predefinidas a la API existente. Las sesiones autenticadas requieren publicar la misma revisión en `https://vehiculoo-iot.duckdns.org/plataforma/` y conservar las protecciones de FastAPI. La entrada pública abre el origen de AWS antes de habilitar los campos de credenciales.

## Roles y operación

Consulta la [guía de operación](docs/operacion-vehiculo-iot.md) para los contratos HTTP y WSS y la [validación en banco](docs/validacion-en-banco.md) para el mapa pendiente, el firmware y el frontend local conectado a AWS.

Administrador y usuario dependen de `/api/me` y acceden a las unidades que les devuelve FastAPI. Administración se muestra al administrador. La visita pública permite consultar el catálogo. Las reservas requieren una sesión de invitado emitida por el servidor. Los controles permanecen bloqueados hasta acreditar exclusión, caducidad y parada autónoma en FastAPI y ESP8266. El 3D muestra pose estimada y sólo se actualiza con confirmaciones del dispositivo identificadas en el historial.

[Recuperación visual](docs/recuperacion-visual.md) · [Auditoría](docs/auditoria.md) · [Despliegue y reversión](docs/despliegue.md) · [Pruebas](docs/pruebas.md)

Desarrollado por Diana Laura González Rivera · 2026.

Para instalar y validar la unidad física, sigue la [puesta en servicio del mapa v2](docs/puesta-en-servicio-v2.md).
