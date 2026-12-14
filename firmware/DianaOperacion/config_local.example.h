#pragma once

// Copiar a config_local.h para configurar exclusivamente el equipo autorizado.
constexpr char DEVICE_TOKEN[] = "";
constexpr char PORTAL_PASSWORD[] = "";

// Para migrar al dominio final una vez publicado y validado (no usar el preview protegido):
// #define IOT_WS_HOST "vehiculoiot-plataforma.vercel.app"
// #define IOT_WS_PATH "/api/ws?channel=dispositivo&vehicle=1"

// Certificado(s) público(s) de CA en formato PEM para el dominio de producción.
constexpr char CA_PEM[] = "";

// -1 mantiene el pin sin configurar. Activar solo tras medir nivel y reposo.
// Para música, el circuito debe mantener GPIO15 bajo en el arranque.
#define IOT_LIGHT_ACTIVE_LEVEL -1
#define IOT_MUSIC_ACTIVE_LEVEL -1
