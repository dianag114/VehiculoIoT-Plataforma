# Entrada a banco con el ESP8266 v2 conectado

La liberación normal y la operación continua siguen bajo control del servidor. El banco funciona con la conexión auténtica del dispositivo, confirmación presencial y un solo pulso autorizado. Esta revisión cambia el panel y FastAPI. Conserva el firmware `f92a3ed`, el mapa `diana-74hc595-v2` y las ocho asignaciones ya instaladas.

## Diagnóstico

El panel anterior interpretaba `movimiento_habilitado=false` como modo virtual al iniciar sesión. En el perfil de banco ese valor es intencional y FastAPI puede autorizar DETENER y pulsos de prueba. El panel nuevo distingue los dos casos. El canal WSS del navegador consulta `estado_control` después de validar la sesión y la unidad. FastAPI obtiene la autenticación, presencia y compatibilidad del mapa del enlace real del ESP8266. Un navegador con WSS abierto no acredita por sí solo que el ESP8266 esté conectado.

Los parámetros del banco son `IOT_WSS_CONTROL_ENABLED=1`, `IOT_SIMULATION_ENABLED=0`, `IOT_PHYSICAL_RELEASE_VALIDATED=0` y `IOT_WSS_CONTINUOUS_ENABLED=0`. En systemd, las variables leídas de `EnvironmentFile=` prevalecen sobre `Environment=` incluso cuando este último se declara en un drop-in. Entre varios `EnvironmentFile=`, gana el último que define la variable. El script verifica el entorno del proceso activo, sin imprimir datos de acceso.

## Despliegue en la instancia actual

En **EC2 → Instancias → Conectar**, abre la sesión autorizada de la instancia existente. Mantén la alimentación de motores físicamente desconectada. Ejecuta desde un directorio que permita clonar el repositorio. Sustituye `SHA_DE_LA_ENTREGA` por el SHA completo publicado.

```bash
REV=SHA_DE_LA_ENTREGA
WORKDIR=$(mktemp -d)
git clone --branch correcciones/vehiculo-iot https://github.com/dianag114/VehiculoIoT-Plataforma.git "$WORKDIR/repo"
git -C "$WORKDIR/repo" switch --detach "$REV"
sudo bash "$WORKDIR/repo/deploy/ubuntu-banco-v2.sh" --check "$REV"
```

`--check` no cambia el servicio ni los archivos activos. Comprueba que el proceso corre desde `/home/ubuntu/iot-wss.U2cj6QaV/source/vehiculo_iot-ubuntu`, que los cuatro indicadores de banco están efectivos y que Nginx/TLS y la revisión responden. Si detecta un indicador distinto, revisa en privado `/etc/vehiculo-iot/backend.env`, la unidad y el drop-in `99-v2-bank.conf`. El script no modifica esos archivos ni intenta asumir el orden de configuración.

Después de revisar el resultado y autorizar la interrupción breve del backend:

```bash
sudo bash "$WORKDIR/repo/deploy/ubuntu-banco-v2.sh" --apply "$REV"
```

El script respalda el router, el vhost y el enlace previo en `/var/backups/vehiculoiot-banco-v2.*`. Reinicia solo el backend existente, vuelve a verificar el entorno efectivo de banco, publica los estáticos y compara byte por byte el HTML, el JavaScript principal y el módulo del banco a través de Nginx con TLS. Imprime sus SHA-256. Si la publicación falla, intenta restaurar el respaldo y vuelve a comprobar el perfil. La operación no modifica RDS, el token, el firmware ni Nginx fuera del vhost previsto.

### Reversión solicitada

Con motores desconectados, usa la ruta de respaldo devuelta por el script. Comprueba que corresponde a esta instalación antes de ejecutar los comandos.

```bash
BACKUP=/var/backups/vehiculoiot-banco-v2.REEMPLAZAR
BACKEND=/home/ubuntu/iot-wss.U2cj6QaV/source/vehiculo_iot-ubuntu
CURRENT=/var/www/vehiculoiot/current
sudo test -f "$BACKUP/control_ws.py" &&
sudo test -f "$BACKUP/nginx-vehiculo" &&
sudo test -f "$BACKUP/frontend-link" || exit 1
sudo systemctl stop vehiculo-iot-wss.service
sudo cp -a -- "$BACKUP/control_ws.py" "$BACKEND/app/routers/control_ws.py"
sudo cp -a -- "$BACKUP/nginx-vehiculo" /etc/nginx/sites-available/vehiculo
PREVIOUS=$(sudo cat "$BACKUP/frontend-link")
if [ -n "$PREVIOUS" ]; then
  sudo ln -sfnT -- "$PREVIOUS" "$CURRENT"
elif sudo test -L "$CURRENT"; then
  sudo rm -- "$CURRENT"
fi
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl start vehiculo-iot-wss.service
sudo systemctl is-active nginx vehiculo-iot-wss.service
```

## Banco desde la interfaz

1. Cierra otras pestañas que tengan el WSS exclusivo de control y abre la plataforma con el operador asignado al vehículo 1. Debe aparecer **Banco de pruebas** y **ESP8266: conectado y autenticado · mapa compatible · disponible para banco**. El botón Encendido permanece bloqueado.
2. Con los motores sin alimentación, selecciona la salida Q0–Q7. Pulsa **DETENER** y espera el ID de parada confirmado. Durante su ventana de 15 s, envía `ARM ONE` por el monitor serie con salto de línea, marca la confirmación presencial y pulsa **Enviar un pulso de banco**. Repite DETENER antes de cada salida.
3. Con el osciloscopio o analizador lógico registra reposo, activo, milisegundos y regreso a reposo únicamente después del ACK con ID de ejecución. Mide también reinicio y pérdida de enlace antes de marcar la comprobación de recuperación. Descarga el informe antes de cerrar la sesión. El informe conserva los IDs y las observaciones de la operadora; el historial de órdenes continúa en la base del servidor. La descarga no cambia permisos ni almacena mediciones en RDS.
4. Revisa el informe presencialmente. Solo los códigos aceptados después de la medición y la prueba de recuperación se pueden declarar explícitamente en `IOT_PHYSICAL_MOVEMENT_CODES`. La liberación global `IOT_PHYSICAL_RELEASE_VALIDATED=1` requiere aprobación de la operadora. Conserva `IOT_WSS_CONTINUOUS_ENABLED=0` hasta haber validado los límites eléctricos del modo continuo. El servidor rechaza movimientos si se activa la liberación sin una lista explícita de códigos.
5. Mantén D7 y D8 deshabilitados mientras el ESP8266 no anuncie sus capacidades. Con la alimentación de cargas desconectada, confirma nivel activo, estado de reposo y comportamiento de arranque antes de cambiar el firmware de accesorios. Conserva los pulsos de alternancia sin habilitar hasta contar con una forma verificable de conocer el estado.

La prueba integral termina después de cotejar cada ID confirmado con RDS, validar el gemelo y consultar el mismo historial desde una segunda red autorizada. La medición eléctrica y la supervisión presencial son necesarias para la aceptación mecánica.
