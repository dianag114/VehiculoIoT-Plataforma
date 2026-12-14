#pragma once

// Copiar a config_local.h para configurar exclusivamente el equipo autorizado.
constexpr char DEVICE_TOKEN[] = "";
constexpr char PORTAL_PASSWORD[] = "";

// Certificado(s) público(s) de CA en formato PEM para el dominio de producción.
constexpr char CA_PEM[] = "";

// Habilitar solo después de verificar Q2/Q3 en banco.
#define IOT_VERIFIED_TURN_OUTPUTS 0
