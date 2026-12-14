# Migración a Vercel sin DuckDNS — candidato no operativo

Base: `0582a191871e28a5bacd7882cdaf34d577fada05`. Esta rama prepara el frontend de mismo origen; **no sustituye todavía el servicio existente de producción**. No usar el instalador de Ubuntu ni cargar el ESP8266 desde esta rama.

## Implementado
- Se eliminan los rewrites externos de la configuración de Vercel y se usa el origen del propio navegador.
- El estado, catálogo y comprobación de acceso devuelven 503 mientras no exista backend integrado; no se inventan datos.
- El acceso con cuenta y los canales de control y monitoreo están bloqueados explícitamente. Se mantienen los archivos de interfaz y los controles originales.
- Verificación independiente: `node tests/vercel-migration.cjs`. Las pruebas de integración originales siguen siendo requisitos de liberación, pero suponen el backend anterior. No se modifican para simular una migración exitosa.

## Bloqueos antes de producción
1. Incorporar la exportación revisada del backend completo (no está versionada en este repositorio). Revisarla antes de publicar; no incluir contraseñas, tokens, .env ni copias de datos. Preparar la integración con el overlay ya validado.
2. Alojar FastAPI en Vercel Functions y elegir almacenamiento persistente conectado desde Vercel. Migrar los datos y el esquema con respaldo verificable; no guardar datos ni hashes privados en GitHub. Usar variables de entorno solo en servidor.
3. La implementación WSS actual coordina sesiones y exclusividad en memoria del proceso. Vercel limita la duración de cada conexión y puede asignar clientes a distintas instancias. Trasladar el estado de autorización, concesiones, exclusividad, deduplicación y comandos/ACK a almacenamiento compartido transaccional, con revocación y expiración. Ensayar conexiones a instancias distintas, reinicio y caída de almacenamiento; nunca reanudar automáticamente movimiento.
4. Mantener el acceso con sesión segura, CSRF y asignación explícita; probar roles y revocación con dispositivo simulado. No cambiar los límites físicos. No habilitar banco ni operación en preview.
5. Solo tras verificar el backend, sustituir el estado 503 y publicar las rutas reales de mismo origen. Ajustar CSP para WSS al origen aprobado, comprobar las cookies y ejecutar las regresiones completas. Cambiar `backendIntegrated` solo después de aprobar las pruebas.
6. El firmware conserva el destino anterior intencionalmente. Después de probar el endpoint WSS de Vercel, adaptar el host, ruta y CA de confianza, verificar la autenticación y la reconexión con motores sin alimentación, y conservar binario previo. No reutilizar credenciales expuestas.
7. Validar y promover la revisión de Vercel; solo después retirar DuckDNS/EC2 y su base de datos si ya no se requieren. Mantener respaldo hasta confirmar el sistema.

Documentación: https://vercel.com/changelog/websocket-support-is-now-generally-available y https://vercel.com/docs/frameworks/backend/fastapi .
