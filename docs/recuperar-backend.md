# Recuperar el backend activo sin credenciales

Este procedimiento identifica el código que usa `vehiculo-iot-wss.service` en Ubuntu. Es de solo lectura respecto al servicio, MySQL y Nginx. El ZIP se prepara y se comprueba en el servidor antes de transferirlo por un canal privado.

1. En **Ubuntu**, identifica la unidad y el directorio de trabajo. No imprimas las variables del proceso ni la unidad completa en la conversación.

   ```bash
   sudo systemctl show vehiculo-iot-wss.service --property=MainPID,WorkingDirectory,FragmentPath
   ```

   Revisa localmente el punto de entrada y si la unidad utiliza un directorio de aplicación distinto. La propiedad `ExecStart` puede incluir argumentos privados. No la compartas íntegra. Comparte únicamente el módulo de inicio (por ejemplo, `app.main:app`), el puerto y la ruta de trabajo, si están presentes.

2. Desde el directorio real del servicio, selecciona y revisa **sólo archivos fuente** del backend ejecutado, dependencias y migraciones. Si es un clon Git, `git status --short` indica si hay cambios activos sin commit y `git ls-files` ayuda a identificar los archivos versionados. La selección se hace sobre los archivos activos para conservar también los cambios locales pertinentes. No incluyas `.env`, credenciales, claves, bases de datos, registros, archivos de sesiones, configuraciones privadas, el entorno virtual ni datos de usuarios.

3. El [exportador](../deploy/exportar-backend.py) detecta el directorio de trabajo mediante systemd y genera una lista de candidatos. Revisa los archivos que figuran en ella, elimina cualquier entrada que contenga credenciales o datos personales y guarda la lista. Si el código depende de archivos SQL, revisa y adjunta aparte únicamente las definiciones de tablas y procedimientos estrictamente necesarias, sin registros de producción. Puedes usar `--origen /ruta/de/la/copia-revisada` en lugar de modificar código de producción para redactar valores incrustados.

   ```bash
   python3 exportar-backend.py --listar lista-revisada.txt
   ${EDITOR:-nano} lista-revisada.txt
   python3 exportar-backend.py --empaquetar lista-revisada.txt
   ```

   El programa nunca imprime los valores detectados por su filtro ni sube el ZIP. La revisión humana sigue siendo necesaria para detectar secretos y datos que un patrón no puede reconocer. Usa un canal privado o un repositorio privado de sólo lectura. No adjuntes el contenido de `.env` ni el ZIP al repositorio público.

4. Para distinguir MySQL local de RDS, comprueba **localmente** el destino que usa la aplicación activa. Revisa si apunta a `localhost`/`127.0.0.1` o a un endpoint de RDS, sin copiar el DSN ni sus credenciales. Un proxy de MySQL puede presentar un destino local incluso si la base está en RDS. Comparte sólo la clasificación y, si existe, la presencia de dicho proxy.

Con el código activo se pueden revisar las dos cuentas permitidas y los controles de acceso de FastAPI y WSS sin reimplementar el backend por suposición. La caducidad, el watchdog, la pérdida de enlace y las DEMOS físicas también requieren el código del firmware y pruebas supervisadas.
