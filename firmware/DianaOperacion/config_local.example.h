#pragma once

// Copiar a config_local.h para configurar exclusivamente el equipo autorizado.
constexpr char DEVICE_TOKEN[] = "";
constexpr char PORTAL_PASSWORD[] = "";

// Certificado(s) público(s) de CA en formato PEM para el dominio de producción.
constexpr char CA_PEM[] = "";

// -1 mantiene el pin sin configurar. Activar solo tras medir nivel y reposo.
// Para música, el circuito debe mantener GPIO15 bajo en el arranque.
#define IOT_LIGHT_ACTIVE_LEVEL -1
#define IOT_MUSIC_ACTIVE_LEVEL -1
