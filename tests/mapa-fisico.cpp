#include "../firmware/DianaOperacion/mapa_salidas.h"

static_assert(movementMask(1) == 0x01 && movementMask(2) == 0x02, "Q0/Q1");
static_assert(movementMask(10) == 0x04 && movementMask(11) == 0x08, "Q2/Q3");
static_assert(movementMask(5) == 0x10 && movementMask(6) == 0x20, "Q4/Q5");
static_assert(movementMask(3) == 0x40 && movementMask(4) == 0x80, "Q6/Q7");
static_assert(movementMask(7) == 0 && movementMask(8) == 0, "Pala sin salida");
static_assert(movementMask(9) == 0, "DETENER");
static_assert(accessoryCommand(12) && accessoryCommand(13) &&
              accessoryCommand(14) && accessoryCommand(15), "Accesorios");
static_assert(movementMask(12) == 0 && movementMask(13) == 0 &&
              movementMask(14) == 0 && movementMask(15) == 0, "Accesorios fuera del registro");
static_assert(movementMask(-1) == 0 && movementMask(16) == 0, "Fuera de catálogo");

static_assert(boundedMotorDuration(80, 0) == 0, "Salida sin medición bloqueada");
static_assert(boundedMotorDuration(60, 47) == 47, "Pulso limitado por la salida");
static_assert(boundedMotorDuration(850, 600, 580) == 20, "Renovación no extiende el límite total");
static_assert(boundedMotorDuration(850, 600, 600) == 0, "Renovación al vencer rechazada");
static_assert(boundedMotorDuration(850, 600, 700) == 0, "Renovación vencida no desborda");
