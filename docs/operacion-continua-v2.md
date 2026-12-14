# Liberación operativa v2

La renovación usa el mismo mapa y la misma sesión exclusiva. El panel envía el fin de la intención al soltar el control, perder el gesto o la habilitación, o usar DETENER. Timer1 sigue siendo el corte local si se pierde el enlace y el límite total por salida se aplica también cuando llegan renovaciones. La transición a otro canal sostenido espera el reposo confirmado, cancela la intención anterior y descarta una selección liberada. Ruki conserva la confirmación: mantén el botón para un movimiento continuo anunciado y suéltalo para detener. La confirmación ordinaria de voz sigue teniendo una ventana acotada.

## Asignación y perfiles medidos

Control físico exige asignación explícita de una unidad privada ESP8266 activa a la cuenta. El administrador conserva su rol. `/api/me`, el modo de control y WSS consultan la misma regla. El consentimiento presencial y la exclusión por unidad siguen vigentes.

En la exportación verificada, `admin_unidades.owner_id` admite cuentas de ambos roles y `admin_asignaciones` registra la asignación. El router de inventario y el panel de esa exportación no ofrecen una operación para cambiar el titular. Verifica la asignación por el canal autorizado de aprovisionamiento. El consentimiento de soporte permite monitoreo y no concede control.

Para repetir la prueba aislada de la fuente recuperada, usa `python -B tests/verify-recovered-backend.py RUTA_PRIVADA_EXPORTACION` con las dependencias del backend y HTTPX. La prueba prepara una copia temporal, importa el backend completo y usa SQLite en memoria y un dispositivo simulado.

El instalador genera los cambios de identidad y cola sobre el código activo. Si la forma de `identity`, `me` o `accept_order` difiere, se detiene antes de cambiar el servicio. En ese caso exporta únicamente los módulos necesarios, comparte una copia redactada y prueba la integración antes de instalarla.

## Dos aprobaciones explícitas

- En Windows, proporciona dos listas de ocho valores en orden Q0–Q7. Los límites de pulso van de 0 a 200 ms y los límites sostenidos son independientes. Usa 0 para excluir una modalidad en la salida. El script de carga comprueba las entradas, conserva `config_local.h`, escribe `config_operacion.h` local y usa el compilador BearSSL del repositorio. En luz, encendido activo bajo es 0 y alto es 1. En música solo se admite 1 después de confirmar el arranque y reposo bajo. Mantén -1 si el accesorio no ha sido comprobado, si usa alternancia o si el estado no puede verificarse.
- En EC2, especifica los códigos físicos aprobados y el subconjunto de motores aprobados para continuo. Indica además el subconjunto de motores autorizados para pulsos ordinarios. Cada pulso usa el límite que anuncia el ESP8266 y el propio ESP8266 lo vuelve a comprobar. La lista de pulso ordinario es independiente de la lista de continuo y el banco también exige un límite local positivo. El backend no usa listas implícitas. Para continuo requiere el código tanto en la autorización de EC2 como en la capacidad anunciada por el ESP8266. Encendido todavía necesita la prueba previa de parada y la confirmación presencial. Despliega con motores sin alimentación.

Para actualizar AWS desde la rama, ejecuta este bloque en la instancia existente. Sustituye `SHA_PUBLICADO` por el commit exacto. Usa listas vacías para conservar la liberación efectiva que ya existe. La confirmación escrita al final solo se pasa al script si proporcionaste una lista física y escribiste `SI`.

```bash
REV=SHA_PUBLICADO
work=$(mktemp -d)
git clone --branch correcciones/vehiculo-iot https://github.com/dianag114/VehiculoIoT-Plataforma.git "$work/repo" &&
git -C "$work/repo" switch --detach "$REV" &&
{
  read -rp 'Códigos físicos comprobados (CSV, vacío conserva el perfil): ' physical
  read -rp 'Códigos incluidos en continuo comprobados (CSV): ' continuous
  read -rp 'Códigos de pulsos ordinarios comprobados (CSV): ' pulses
  approval=
  if [[ -n $physical ]]; then
    read -rp 'Escribe SI si tú verificaste el perfil en banco: ' approval
  fi
  sudo env IOT_MEDICIONES_CONFIRMADAS="$approval" bash "$work/repo/deploy/ubuntu-operacion-v2.sh" "$REV" "$physical" "$continuous" "$pulses"
}
```

El script solo acepta la ruta de servicio prevista y el vhost con alias directo. Instala bajo `/var/www/vehiculoiot/releases/SHA`, reinicia Nginx y compara los archivos servidos por HTTPS con la revisión. Los archivos del perfil son separados de `backend.env` y del drop-in del banco. El script lee el entorno real para comprobar que el perfil autorizado quedó efectivo.

## Reversión

El despliegue intenta revertir automáticamente ante fallas. Para una reversión posterior, con motores sin alimentación, usa el respaldo privado `/var/backups/vehiculoiot-operacion.*` que imprimió la instalación. Ejecuta `sudo bash deploy/ubuntu-revertir-operacion-v2.sh "$RESPALDO"` desde el checkout publicado. Restaura el router, identidad, cola, módulo de permisos, alias y perfil si este cambió. Verifica el directorio del proceso antes de detener el servicio. Comprueba la configuración efectiva, la huella anterior y el ACK de DETENER antes de probar nuevamente.

## Carga por COM3

Con la copia de Windows en el mismo commit y con los motores sin alimentación, ejecuta:

```powershell
Set-Location "$HOME\VehiculoIoT-v2"
$limites = Read-Host 'Ocho límites continuos medidos en ms, Q0–Q7'
$pulsos = Read-Host 'Ocho límites de pulso medidos en ms, Q0–Q7'
$luz = [int](Read-Host 'Luz medida: -1 deshabilitada, 0 bajo, 1 alto')
$musica = [int](Read-Host 'Música medida: -1 deshabilitada, 1 alto')
.\firmware\Cargar-Operacion.ps1 -LimitesQ $limites -PulsosQ $pulsos -Luz $luz -Musica $musica -VerificadoEnBanco
```

En las primeras pruebas con el nuevo perfil, verifica reposo en cada salida, movimiento sostenido dentro del límite medido, corte al soltar y pérdida de enlace. Comprueba los ACK e historial desde ambas redes antes de usar los motores. Una comprobación de software o una conexión WSS estable no determina los límites eléctricos.
