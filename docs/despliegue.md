# Despliegue y reversión

## Revisión estática

```bash
python deploy/package-frontend.py vehiculoiot-frontend.zip --revision HEAD
```

El ZIP contiene exclusivamente `index.html`, `vercel.json` y archivos de `assets/` de la revisión Git. Vercel debe usar `frontend` como Root Directory, el preset Other y una publicación estática. Los únicos rewrites conectan el catálogo y la salud con FastAPI y comprueban que exista el acceso de AWS. REST privado y WSS salen directamente del origen de AWS cuando la interfaz está alojada allí.

El proyecto `vehiculoiot-plataforma` del equipo `daiana11` publica desde `main` del repositorio público `dianag114/VehiculoIoT-Plataforma`. La publicación se comprobó en el dominio de producción. La vinculación automática de futuros pushes se configura en Settings → Git. Los repositorios y proyectos anteriores permanecen disponibles. [Producción](https://vehiculoiot-plataforma.vercel.app/).

## EC2

1. Recuperar el código que importa Uvicorn y confirmar el sistema operativo y el proxy. `deploy/inspect-ec2.ps1` y `deploy/inspect-ec2.sh` muestran servicios y listeners sin imprimir credenciales.
2. Verificar que EC2 esté en ejecución y que DuckDNS coincida con la IP pública vigente. Desde EC2, comprobar la aplicación en el puerto que usa el proxy y la ruta pública `/health`. Tras recuperar EC2, la salud responde HTTP 200. La ruta estática de acceso autenticado sigue devolviendo HTTP 404.
3. Confirmar y conservar el proxy activo. Crear una revisión estática separada para `/plataforma/`. El proxy debe entregar HTML, JS, MJS y WASM con MIME correcto y mantener accesibles HTTPS, REST y WSS. Validar su configuración antes de recargarla.
4. Probar inicio y cierre con una cuenta autorizada en el origen AWS. Revisar roles, asignación de unidades y rechazo de acceso cruzado en servidor. Confirmar la operación de Vercel como entrada pública y el paso al acceso autenticado en AWS.
5. Restaurar la revisión estática anterior o el mapeo previo de la ruta si falla una comprobación. Revalidar HTTPS, API, WSS y RDS antes de promover la revisión. La reversión de frontend no modifica la base.

## RDS y ESP8266

Antes de cambios de esquema, documentar las tablas, sus relaciones, restricciones y procedimientos. Obtener un respaldo verificable, ensayar su restauración en un entorno autorizado y registrar conteos antes y después. Diseñar cada reversión con las restricciones de DDL de MySQL, incluido el commit implícito.

Antes de una prueba física, comprobar el firmware, el watchdog, la caducidad, la prioridad de DETENER y la exclusión en el servidor. Probar la pérdida de comunicación en banco, con la operadora presente y el vehículo en una zona despejada. Las pruebas positivas quedan pendientes de ese acceso y supervisión.
