# TLS por IP pública para Ubuntu EC2 (sin DuckDNS)

Este procedimiento aplica a la instancia propia. El proxy de Vercel consume un origen HTTPS válido y conserva FastAPI y MySQL. Let's Encrypt emite certificados IP del perfil shortlived de unos seis días. Certbot 5.4+ soporta webroot para IP. No se usa el certificado de Julio.

## 1. Inspección y requisitos
En EC2, verifica en la consola AWS la IPv4 pública y que esté asociada como Elastic IP (costo de IPv4 pública aplicable). No reasociar una IP sin planificar la transición del servicio antiguo. Revisar reglas de entrada de 80/TCP para ACME, 443/TCP para HTTPS, y mantener 22 restringido; no abrir 8012 ni MySQL al público.
```bash
sudo nginx -t
sudo nginx -T 2>/dev/null | grep -E '^# configuration file |^[[:space:]]*(listen|server_name|ssl_certificate|proxy_pass)[[:space:]]'
sudo ss -lnt '( sport = :80 or sport = :443 or sport = :8012 )'
sudo systemctl is-active vehiculo-iot-wss.service nginx
curl -fsS http://127.0.0.1:8012/health
certbot --version
```
Si el puerto de FastAPI es otro, adaptar la plantilla. Si existen bloques con la IP o default_server explícitos de 443, revisar antes de instalar. No copiar certificados ni imprimir claves. Instalar Certbot actualizado siguiendo https://certbot.eff.org/; conservar las renovaciones existentes. Mantener motores sin alimentación y evitar cambios durante una operación.

## 2. ACME y emisión
Descargar el checkout de esta rama en un directorio nuevo. Definir IP con la IPv4 verificada de AWS (no IP privada). Revisar la plantilla deploy/nginx-ip-acme.conf.template. Crear una copia de /etc/nginx fuera de los directorios activos con permisos solo de root. Renderizar la plantilla, comprobar que no hay sitio con igual nombre/IP, instalar como sitio adicional y habilitarlo, nginx -t antes de reload. Si hay error, retirar únicamente el sitio nuevo y volver a probar; no reemplazar vehiculo. Crear /var/www/vehiculoiot-acme/.well-known/acme-challenge y probar desde otra red el acceso HTTP a un archivo de comprobación (sin redirección).
```bash
sudo bash deploy/ubuntu-certificado-ip.sh "$IP"
```
El script verifica IP de EC2 vía IMDSv2, versión de Certbot y prueba ACME antes de solicitar confirmación para emitir. Si IMDS está deshabilitado, no habilitarlo ni saltar la comprobación automáticamente; revisar la IP con el operador. Usa un nombre de certificado nuevo y no cambia Nginx. La clave queda en /etc/letsencrypt/live/vehiculoiot-ip-IP/privkey.pem. Nunca subirla a GitHub.

## 3. Instalar certificado
Revisar deploy/nginx-ip-tls.conf.template. Es un vhost de diagnóstico limitado a salud y catálogo. TLS por IP sin SNI requiere que el certificado IP sea el default del listener IPv4:443. Si otro default explícito está activo, no instalar hasta resolver el conflicto conservando el sitio existente y su certificado. No reemplazar el sitio anterior. Habilitar la plantilla renderizada como un sitio adicional, probar nginx -t y recargar. Desde Windows:
```powershell
curl.exe -f "https://IP_PUBLICA/health"
curl.exe -f "https://IP_PUBLICA/api/catalogo"
```
No usar -k. Confirmar también que el antiguo dominio funciona hasta completar la migración.

## 4. Renovación
```bash
sudo certbot certificates
sudo certbot renew --cert-name "vehiculoiot-ip-$IP" --dry-run
systemctl list-timers --all | grep -i certbot
```
Comprobar timer de la instalación (por ejemplo snap.certbot.renew.timer). El deploy-hook recarga Nginx tras una renovación exitosa; no programar una renovación semanal ni forzar cada día. Comprobar vencimiento y alertas. Si se cambia la IP, emitir certificado nuevo.

## 5. Integrar Vercel
Tras probar TLS por IP desde otra red, configurar en el entorno preview IOT_UPSTREAM_HTTPS=https://IP_PUBLICA e IOT_PUBLIC_ORIGIN=origen HTTPS exacto del preview. Dejar IOT_PROXY_ENABLE_PRIVATE e IOT_PROXY_ENABLE_WSS ausentes. Verificar salud y catálogo del proxy. Antes de habilitar acceso privado, preparar rutas adicionales Nginx y adaptar ALLOWED_ORIGINS en FastAPI sin ampliar a *, revisar cookies/CSRF y probar login y asignación con simulador. WSS tiene duración limitada en Vercel: probar cierres/reconexión segura sin reejecución. El firmware y producción no cambian hasta superar pruebas.

## Reversión
Retirar únicamente los enlaces de sitios IP añadidos, validar Nginx y recargar. Conservar sitio, certificados y backend previos. No borrar certificados ni desactivar DuckDNS durante la transición.

Referencias: https://letsencrypt.org/2026/03/11/shorter-certs-certbot ; https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html .
