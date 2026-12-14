# Liberación operativa v2

La renovación usa el mismo mapa y la misma sesión exclusiva. El panel envía el fin de la intención al soltar el control, perder el gesto o la habilitación, o usar DETENER. Timer1 sigue siendo el corte local si se pierde el enlace y el límite total por salida se aplica también cuando llegan renovaciones. La transición a otro canal sostenido espera el reposo confirmado, cancela la intención anterior y descarta una selección liberada. Ruki conserva la confirmación: mantén el botón para un movimiento continuo anunciado y suéltalo para detener. La confirmación ordinaria de voz sigue teniendo una ventana acotada.

## Dos aprobaciones explícitas

- En Windows, proporciona los ocho límites máximos sostenidos medidos en orden Q0–Q7. Usa 0 para excluir una salida. El script de carga comprueba las entradas, conserva `config_local.h`, escribe `config_operacion.h` local y usa el compilador BearSSL del repositorio. En luz, encendido activo bajo es 0 y alto es 1. En música solo se admite 1 después de confirmar el arranque y reposo bajo. Mantén -1 si el accesorio no ha sido comprobado, si usa alternancia o si el estado no puede verificarse.
- En EC2, especifica los códigos físicos aprobados y el subconjunto de motores aprobados para continuo. El backend no usa listas implícitas. Para continuo requiere el código tanto en la autorización de EC2 como en la capacidad anunciada por el ESP8266. Encendido todavía necesita la prueba previa de parada y la confirmación presencial. Despliega con motores sin alimentación.

Para actualizar AWS desde la rama, ejecuta este bloque en la instancia existente. Sustituye `SHA_PUBLICADO` por el commit exacto. Usa listas vacías para conservar la liberación efectiva que ya existe. La confirmación escrita al final solo se pasa al script si proporcionaste una lista física y escribiste `SI`.

```bash
REV=SHA_PUBLICADO
work=$(mktemp -d)
git clone --branch correcciones/vehiculo-iot https://github.com/dianag114/VehiculoIoT-Plataforma.git "$work/repo" &&
git -C "$work/repo" switch --detach "$REV" &&
{
  read -rp 'Códigos físicos comprobados (CSV, vacío conserva el perfil): ' physical
  read -rp 'Códigos incluidos en continuo comprobados (CSV): ' continuous
  approval=
  if [[ -n $physical ]]; then
    read -rp 'Escribe SI si tú verificaste el perfil en banco: ' approval
  fi
  sudo env IOT_MEDICIONES_CONFIRMADAS="$approval" bash "$work/repo/deploy/ubuntu-operacion-v2.sh" "$REV" "$physical" "$continuous"
}
```

El script solo acepta la ruta de servicio prevista y el vhost con alias directo. Instala bajo `/var/www/vehiculoiot/releases/SHA`, reinicia Nginx y compara los archivos servidos por HTTPS con la revisión. Los archivos del perfil son separados de `backend.env` y del drop-in del banco. El script lee el entorno real para comprobar que el perfil autorizado quedó efectivo.

## Reversión

El despliegue intenta revertir automáticamente ante fallas. Para una reversión posterior, con motores sin alimentación, usa el respaldo privado `/var/backups/vehiculoiot-operacion.*` que imprimió la instalación. Detén `vehiculo-iot-wss.service`, restaura `control_ws.py` al directorio activo y `nginx` a `/etc/nginx/sites-available/vehiculo`. Si el despliegue aplicó un nuevo perfil, restaura `zz-vehiculoiot-operacion.conf` y `operacion-validada.env` desde ese respaldo. Si un archivo de perfil no existía al respaldar, retira solo ese archivo. Ejecuta `systemctl daemon-reload`, inicia FastAPI, valida `nginx -t` y ejecuta `systemctl restart nginx`. Comprueba la configuración efectiva, la huella anterior y el ACK de DETENER antes de probar nuevamente.

## Carga por COM3

Con la copia de Windows en el mismo commit y con los motores sin alimentación, ejecuta:

```powershell
Set-Location "$HOME\VehiculoIoT-v2"
$limites = Read-Host 'Ocho límites medidos en ms, orden Q0,Q1,Q2,Q3,Q4,Q5,Q6,Q7'
$luz = [int](Read-Host 'Luz medida: -1 deshabilitada, 0 bajo, 1 alto')
$musica = [int](Read-Host 'Música medida: -1 deshabilitada, 1 alto')
.\firmware\Cargar-Operacion.ps1 -LimitesQ $limites -Luz $luz -Musica $musica -VerificadoEnBanco
```

En las primeras pruebas con el nuevo perfil, verifica reposo en cada salida, movimiento sostenido dentro del límite medido, corte al soltar y pérdida de enlace. Comprueba los ACK e historial desde ambas redes antes de usar los motores. Una comprobación de software o una conexión WSS estable no determina los límites eléctricos.
