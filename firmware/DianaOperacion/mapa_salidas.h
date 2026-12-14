#pragma once

#include <stdint.h>

constexpr char PHYSICAL_MAP[] = "diana-74hc595-v2";

constexpr int8_t movementOutput(int code) {
  switch (code) {
    case 1: return 0;
    case 2: return 1;
    case 3: return 6;
    case 4: return 7;
    case 5: return 4;
    case 6: return 5;
    case 10: return 2;
    case 11: return 3;
    default: return -1;
  }
}

constexpr uint8_t movementMask(int code) {
  return movementOutput(code) < 0 ? 0 : 1U << movementOutput(code);
}

constexpr bool accessoryCommand(int code) {
  return code == 12 || code == 13 || code == 14 || code == 15;
}
