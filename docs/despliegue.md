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

## Ubuntu · actualización de la revisión estática

La instancia operativa declarada usa Ubuntu 26.04.1, Nginx y `vehiculo-iot-wss.service` en `127.0.0.1:8012`. El sitio `/plataforma/` ya sirve la revisión anterior. No requiere repetir los cambios de MIME. El script sólo conmuta los archivos estáticos.

Ejecuta en la terminal **de Ubuntu EC2** y sustituye `REV` con el SHA definitivo de GitHub comunicado en la entrega.

```bash
REV=COMMIT_PUBLICADO_DE_40_CARACTERES
archivo=$(mktemp)
if curl -fsSL "https://raw.githubusercontent.com/dianag114/VehiculoIoT-Plataforma/${REV}/deploy/ubuntu-frontend.sh" -o "$archivo"; then
  sudo bash "$archivo" "$REV"
  resultado=$?
else
  resultado=1
fi
rm -f -- "$archivo"
test "$resultado" -eq 0
```

Se verifica el objeto Git del SHA solicitado y se extraen `index.html` y `assets/`. La primera ejecución ajusta únicamente los alias o raíces que apuntan a `a1e2ac4.KlItQLGx` para usar `/var/www/vehiculoiot/current`. Conserva el archivo anterior, valida Nginx antes de recargar y mantiene la revisión anterior instalada. Las siguientes ejecuciones sólo actualizan el enlace. Una falla en los recursos, MIME, comparación de bytes o salud activa la reversión.

La prueba se realiza con HTTPS local conservando el hostname. El script no reinicia FastAPI, no toca MySQL y no modifica los bloques de API o WSS. Si se necesita una reversión después de una publicación exitosa, se puede volver a ejecutar el script con el SHA de una revisión publicada por él.
