#include "mapa_salidas.h"
#include <Arduino.h>
#include <ArduinoJson.h>
#include <ESP8266WiFi.h>
#include <WebSocketsClient.h>
#include <WiFiManager.h>
#include <sys/time.h>
#include <time.h>

#if __has_include("config_local.h")
#include "config_local.h"
#else
#include "config_local.example.h"
#endif

#if __has_include("config_operacion.h")
#include "config_operacion.h"
#endif

// El destino se cambia localmente solo tras validar el dominio y su CA.
#ifndef IOT_WS_HOST
#define IOT_WS_HOST "vehiculoo-iot.duckdns.org"
#endif
#ifndef IOT_WS_PATH
#define IOT_WS_PATH "/ws/dispositivo/1"
#endif
constexpr char WS_HOST[] = IOT_WS_HOST;
constexpr uint16_t WS_PORT = 443;
constexpr uint32_t VEHICLE_ID = 1;
constexpr char WS_PATH[] = IOT_WS_PATH;

constexpr uint8_t PIN_DS = D4;
constexpr uint8_t PIN_STCP = D2;
constexpr uint8_t PIN_SHCP = D1;
constexpr uint8_t PIN_LOCAL_CONFIRM = 0;  // Botón FLASH del NodeMCU; no se usa para salidas.
constexpr uint32_t LOCAL_CONFIRM_DEBOUNCE_MS = 45;
constexpr uint32_t DS_MASK = 1UL << PIN_DS;
constexpr uint32_t STCP_MASK = 1UL << PIN_STCP;
constexpr uint32_t SHCP_MASK = 1UL << PIN_SHCP;

constexpr uint32_t MAX_PULSE_MS = 200;
constexpr uint32_t TIMER_TICKS_PER_MS = 5000;  // 80 MHz / TIM_DIV16.
constexpr uint32_t WIFI_WAIT_MS = 15000;
constexpr uint32_t WIFI_PORTAL_RETRY_MS = 60000;
constexpr uint32_t NTP_RETRY_MS = 20000;
constexpr time_t MIN_TLS_TIME = 1700000000;
constexpr uint32_t HELLO_TIMEOUT_MS = 5000;
constexpr uint32_t POLL_RESPONSE_TIMEOUT_MS = 2500;
constexpr uint32_t ACK_RECEIPT_TIMEOUT_MS = 5000;
constexpr uint32_t ORDER_ACCEPT_WINDOW_MS = 1200;
constexpr uint32_t POLL_INTERVAL_MS = 500;
constexpr uint32_t ARM_WINDOW_MS = 15000;
constexpr uint32_t SESSION_WINDOW_MS = 15000;
constexpr uint32_t METRICS_INTERVAL_MS = 10000;
constexpr uint32_t HEARTBEAT_INTERVAL_MS = 4000;
constexpr uint32_t PONG_TIMEOUT_MS = 3000;
constexpr uint8_t MISSED_PONG_LIMIT = 2;
constexpr size_t MAX_MESSAGE_SIZE = 768;
constexpr size_t RECENT_ORDER_COUNT = 8;
constexpr int STOP_CODE = 9;

// Los accesorios de nivel mantenido se habilitan tras medir la entrada.
#ifndef IOT_LIGHT_ACTIVE_LEVEL
#define IOT_LIGHT_ACTIVE_LEVEL -1
#endif
#ifndef IOT_MUSIC_ACTIVE_LEVEL
#define IOT_MUSIC_ACTIVE_LEVEL -1
#endif
constexpr uint8_t PIN_LIGHT = D7;
constexpr uint8_t PIN_MUSIC = D8;
static_assert(IOT_LIGHT_ACTIVE_LEVEL >= -1 && IOT_LIGHT_ACTIVE_LEVEL <= 1,
              "Luz: -1 deshabilitado, 0 activo bajo, 1 activo alto.");
static_assert(IOT_MUSIC_ACTIVE_LEVEL == -1 || IOT_MUSIC_ACTIVE_LEVEL == 1,
              "GPIO15 arranca en bajo. Música requiere reposo bajo verificado.");

bool accessoryAvailable(int code) {
  return ((code == 12 || code == 13) && IOT_LIGHT_ACTIVE_LEVEL >= 0) ||
         ((code == 14 || code == 15) && IOT_MUSIC_ACTIVE_LEVEL == 1);
}

void accessoriesOff() {
  if (IOT_LIGHT_ACTIVE_LEVEL >= 0) digitalWrite(PIN_LIGHT, !IOT_LIGHT_ACTIVE_LEVEL);
  if (IOT_MUSIC_ACTIVE_LEVEL == 1) digitalWrite(PIN_MUSIC, LOW);
}

void configureAccessories() {
  accessoriesOff();
  if (IOT_LIGHT_ACTIVE_LEVEL >= 0) pinMode(PIN_LIGHT, OUTPUT);
  if (IOT_MUSIC_ACTIVE_LEVEL == 1) pinMode(PIN_MUSIC, OUTPUT);
}

void applyAccessory(int code) {
  const bool light = code == 12 || code == 13;
  const bool enable = code == 12 || code == 14;
  const int active = light ? IOT_LIGHT_ACTIVE_LEVEL : IOT_MUSIC_ACTIVE_LEVEL;
  digitalWrite(light ? PIN_LIGHT : PIN_MUSIC, enable ? active : !active);
}

enum class Phase {
  Offline,
  AwaitHello,
  Idle,
  AwaitOrder,
  OrderReady,
  Pulsing,
  AwaitReceipt,
  DrainIdlePoll,
};

struct Order {
  bool operationMode = false;
  char authorizationId[33] = {};
  char id[37];
  char nonce[33];
  int code;
  uint32_t duration;
};

// Deshabilitado mientras no exista un límite validado para cada mecanismo.
#ifndef IOT_CONTINUOUS_MOTOR_LIMITS_MS
#define IOT_CONTINUOUS_MOTOR_LIMITS_MS 0, 0, 0, 0, 0, 0, 0, 0
#endif
constexpr uint32_t continuousMotorLimits[] = { IOT_CONTINUOUS_MOTOR_LIMITS_MS };
static_assert(sizeof(continuousMotorLimits) / sizeof(continuousMotorLimits[0]) == 8,
              "Configura un límite independiente para cada salida.");
static_assert(
    continuousMotorLimits[0] <= INT32_MAX && continuousMotorLimits[1] <= INT32_MAX &&
    continuousMotorLimits[2] <= INT32_MAX && continuousMotorLimits[3] <= INT32_MAX &&
    continuousMotorLimits[4] <= INT32_MAX && continuousMotorLimits[5] <= INT32_MAX &&
    continuousMotorLimits[6] <= INT32_MAX && continuousMotorLimits[7] <= INT32_MAX,
    "Los límites de motor deben caber en el intervalo seguro de millis().");
#ifndef IOT_PULSE_MOTOR_LIMITS_MS
#define IOT_PULSE_MOTOR_LIMITS_MS 0, 0, 0, 0, 0, 0, 0, 0
#endif
constexpr uint32_t pulseMotorLimits[] = { IOT_PULSE_MOTOR_LIMITS_MS };
static_assert(sizeof(pulseMotorLimits) / sizeof(pulseMotorLimits[0]) == 8,
              "Configura un límite de pulso por cada salida.");
static_assert(
    pulseMotorLimits[0] <= MAX_PULSE_MS && pulseMotorLimits[1] <= MAX_PULSE_MS &&
    pulseMotorLimits[2] <= MAX_PULSE_MS && pulseMotorLimits[3] <= MAX_PULSE_MS &&
    pulseMotorLimits[4] <= MAX_PULSE_MS && pulseMotorLimits[5] <= MAX_PULSE_MS &&
    pulseMotorLimits[6] <= MAX_PULSE_MS && pulseMotorLimits[7] <= MAX_PULSE_MS,
    "Los pulsos deben respetar el máximo del protocolo.");

constexpr uint32_t MAX_RENEWAL_MS = 1000;

struct ContinuousMotion {
  char id[37] = {};
  char nonce[33] = {};
  uint32_t started = 0;
  uint32_t sequence = 0;
  int code = 0;
  bool active() const { return code != 0; }
};

struct PollMetrics {
  uint32_t requests;
  uint32_t responses;
  uint32_t minMs;
  uint32_t maxMs;
  uint64_t totalMs;
  uint32_t maxSendMs;

  void recordResponse(uint32_t elapsed) {
    if (responses == 0 || elapsed < minMs) minMs = elapsed;
    if (elapsed > maxMs) maxMs = elapsed;
    ++responses;
    totalMs += elapsed;
  }
};

WebSocketsClient socketClient;
WiFiManager networks;
Phase phase = Phase::Offline;
Order order{};
ContinuousMotion continuous{};
ContinuousMotion completedContinuous{};
char recentOrders[RECENT_ORDER_COUNT][sizeof(order.id)]{};
size_t recentIndex = 0;
bool configured = false;
bool socketStarted = false;
bool motionEvents = false;
bool traceRequested = false;
uint32_t socketLoopAt = 0;
uint32_t socketLoopPeak = 0;
bool wifiOnline = false;
bool wifiPortalRequested = false;
bool ntpFallback = false;
uint32_t wifiPortalAt = 0;
uint32_t ntpRetryAt = 0;
bool disconnectRequested = false;
bool stopConfirmed = false;
bool armed = false;
bool sessionRequested = false;
uint32_t sessionDeadline = 0;
char operationId[33] = {};
char pendingChallenge[33] = {};
uint32_t challengeDeadline = 0;
uint32_t operationDeadline = 0;
bool sentRejection = false;
volatile bool pulseEnded = false;
uint32_t responseDeadline = 0;
uint32_t pollSentAt = 0;
uint32_t pollReference = 0;
uint32_t previousPollSentAt = 0;
uint32_t nextPoll = 0;
uint32_t armDeadline = 0;
uint32_t nextMetricsAt = 0;
uint32_t pollTimeouts = 0;
uint32_t recoveredIdlePolls = 0;
uint32_t helloTimeouts = 0;
uint32_t receiptTimeouts = 0;
uint32_t reconnects = 0;
bool hasConnected = false;
PollMetrics metrics{};

bool deadlineReached(uint32_t now, uint32_t deadline) {
  return static_cast<int32_t>(now - deadline) >= 0;
}

// Solo registros GPIO. El temporizador no depende del socket ni del bucle.
void IRAM_ATTR timerStop() {
  GPOC = STCP_MASK | DS_MASK | SHCP_MASK;
  for (uint8_t bit = 0; bit < 8; ++bit) {
    GPOS = SHCP_MASK;
    GPOC = SHCP_MASK;
  }
  GPOS = STCP_MASK;
  pulseEnded = true;
}

void writeOutputs(uint8_t mask) {
  digitalWrite(PIN_STCP, LOW);
  shiftOut(PIN_DS, PIN_SHCP, MSBFIRST, mask);
  digitalWrite(PIN_STCP, HIGH);
}

void allOff() {
  noInterrupts();
  timer1_disable();
  writeOutputs(0);
  pulseEnded = false;
  interrupts();
  continuous = {};
}

void revokeLocalSession() {
  pendingChallenge[0] = '\0';
  challengeDeadline = 0;
  sessionRequested = false;
  sessionDeadline = 0;
  operationId[0] = '\0';
  operationDeadline = 0;
}

void resetLink() {
  accessoriesOff();
  motionEvents = false;
  traceRequested = false;
  completedContinuous = {};
  revokeLocalSession();
  allOff();
  phase = Phase::Offline;
  order = {};
  armed = false;
  stopConfirmed = false;
  sentRejection = false;
}

void failLink(const char *motivo = "NO_IDENTIFICADO") {
  resetLink();
  disconnectRequested = true;
  Serial.print(F("[ERROR WSS] "));
  Serial.println(motivo);
}

bool responseExpired(uint32_t now) {
  if (!deadlineReached(now, responseDeadline)) return false;
  switch (phase) {
    case Phase::AwaitHello: ++helloTimeouts; break;
    case Phase::AwaitOrder:
      ++pollTimeouts;
      if (!armed && !sessionRequested && !continuous.active() &&
          !deadlineReached(now, pollSentAt + HEARTBEAT_INTERVAL_MS + PONG_TIMEOUT_MS)) {
        // Queda exactamente un sondeo pendiente. Solo se puede consumir sin_orden.
        revokeLocalSession();
        allOff();
        stopConfirmed = false;
        phase = Phase::DrainIdlePoll;
        responseDeadline = pollSentAt + HEARTBEAT_INTERVAL_MS + PONG_TIMEOUT_MS;
        return false;
      }
      break;
    case Phase::AwaitReceipt: ++receiptTimeouts; break;
    case Phase::DrainIdlePoll: break;
    default: return false;
  }
  Serial.print(F("Fase: "));
  Serial.println(static_cast<int>(phase));
  failLink("TIMEOUT_RESPUESTA");
  return true;
}

void reportMetrics(uint32_t now) {
  if (!deadlineReached(now, nextMetricsAt)) return;
  nextMetricsAt = now + METRICS_INTERVAL_MS;
  Serial.printf("[WSS 10s] siguiente_env=%u siguiente_rx=%u ",
                static_cast<unsigned>(metrics.requests),
                static_cast<unsigned>(metrics.responses));
  if (metrics.responses) {
    Serial.printf("rtt_ms min=%u max=%u prom=%u ",
                  static_cast<unsigned>(metrics.minMs),
                  static_cast<unsigned>(metrics.maxMs),
                  static_cast<unsigned>(metrics.totalMs / metrics.responses));
  } else {
    Serial.print(F("rtt_ms sin_muestras "));
  }
  Serial.printf("timeouts_total hello=%u poll=%u ack=%u reconexiones_total=%u heap=%u ",
                static_cast<unsigned>(helloTimeouts), static_cast<unsigned>(pollTimeouts),
                static_cast<unsigned>(receiptTimeouts), static_cast<unsigned>(reconnects),
                static_cast<unsigned>(ESP.getFreeHeap()));
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("rssi_dbm=%ld env_max_ms=%u reposo_recuperado=%u\n",
                  static_cast<long>(WiFi.RSSI()),
                  static_cast<unsigned>(metrics.maxSendMs),
                  static_cast<unsigned>(recoveredIdlePolls));
  } else {
    Serial.println(F("rssi_dbm=sin_wifi"));
  }
  metrics = {};
}

bool isHex(char c) {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') ||
         (c >= 'A' && c <= 'F');
}

bool validOrderId(JsonString value) {
  if (value.isNull() || value.size() != sizeof(order.id) - 1) return false;
  for (size_t i = 0; i < value.size(); ++i) {
    const bool separator = i == 8 || i == 13 || i == 18 || i == 23;
    if (separator ? value.c_str()[i] != '-' : !isHex(value.c_str()[i])) return false;
  }
  return true;
}

bool validNonce(JsonString value) {
  if (value.isNull() || value.size() != sizeof(order.nonce) - 1) return false;
  for (size_t i = 0; i < value.size(); ++i) {
    if (!isHex(value.c_str()[i])) return false;
  }
  return true;
}

bool receiveChallenge(JsonObjectConst reply, bool &announce) {
  announce = false;
  const JsonString challenge = reply["challenge"].as<JsonString>();
  const uint32_t duration = reply["caducidad_ms"] | 0;
  const uint32_t now = millis();

  if (!stopConfirmed || armed || !validNonce(challenge) ||
      !reply["caducidad_ms"].is<uint32_t>() || !duration || duration > 15000) return false;

  if (pendingChallenge[0] && strcmp(pendingChallenge, challenge.c_str()) == 0) {
    // Una respuesta a un sondeo anterior puede llegar justo después del consentimiento local.
    // Conservar la decisión y mantener la caducidad original.
    return !deadlineReached(now, challengeDeadline);
  }
  if (sessionRequested || operationId[0]) return false;

  memcpy(pendingChallenge, challenge.c_str(), 32);
  pendingChallenge[32] = '\0';
  challengeDeadline = now + duration;
  announce = true;
  return true;
}

bool receiveOperation(JsonObjectConst reply) {
  const JsonString id = reply["operation_id"].as<JsonString>();
  const uint32_t receivedAt = millis();

  if (!sessionRequested ||
      armed ||
      deadlineReached(receivedAt, sessionDeadline) ||
      !validNonce(id) ||
      !reply["caducidad_ms"].is<uint32_t>()) {
    revokeLocalSession();
    return false;
  }

  const uint32_t duration =
      reply["caducidad_ms"].as<uint32_t>();

  const uint32_t transit = receivedAt - pollSentAt;
  if (duration > 5000 || transit >= duration) {
    revokeLocalSession();
    return false;
  }

  if (operationId[0] != '\0') {
    if (deadlineReached(receivedAt, operationDeadline) ||
        strcmp(operationId, id.c_str()) != 0) {
      revokeLocalSession();
      return false;
    }
  }

  if (operationId[0] == '\0') {
    if (pendingChallenge[0] == '\0' ||
        deadlineReached(receivedAt, challengeDeadline) ||
        strcmp(pendingChallenge, id.c_str()) != 0) {
      allOff();
      revokeLocalSession();
      return false;
    }
  }

  memcpy(operationId, id.c_str(), 32);
  operationId[32] = '\0';
  // Una sesión ya consentida vive únicamente mientras se renueva su concesión.
  operationDeadline = receivedAt + duration - transit;
  sessionDeadline = operationDeadline;

  return true;
}

bool validateOperationOrder(JsonObjectConst reply) {
  const char* mode = reply["modo"] | "";
  const int code = reply["codigo"] | 0;

  if (code == STOP_CODE) {
    return true;
  }

  if (!movementMask(code) && !accessoryAvailable(code)) {
    return false;
  }

  if (strcmp(mode, "banco") == 0 ||
      mode[0] == '\0') {
    return !accessoryCommand(code);
  }

  if (strcmp(mode, "operacion") != 0) {
    return false;
  }

  const char* receivedId =
      reply["operation_id"] | "";

  if (!sessionRequested ||
      operationId[0] == '\0' ||
      strlen(receivedId) != 32 ||
      deadlineReached(millis(), sessionDeadline) ||
      deadlineReached(millis(), operationDeadline) ||
      strcmp(operationId, receivedId) != 0) {
    return false;
  }

  return true;
}

bool decodeOrder(JsonObjectConst reply) {
  order.operationMode = false;
  order.authorizationId[0] = '\0';
  if (!validateOperationOrder(reply)) {
    allOff();
    revokeLocalSession();
    return false;
  }
  const JsonString id = reply["id"].as<JsonString>();
  const JsonString nonce = reply["nonce"].as<JsonString>();

  const char* receivedMode = reply["modo"] | "";

  if (strcmp(receivedMode, "operacion") == 0 &&
      (reply["codigo"] | 0) != STOP_CODE) {
    order.operationMode = true;

    const char* authorization =
        reply["operation_id"] | "";

    if (strlen(authorization) != 32) {
      return false;
    }

    memcpy(order.authorizationId, authorization, 32);
    order.authorizationId[32] = '\0';
  }
  if (!validOrderId(id) || !validNonce(nonce) || !reply["codigo"].is<int>() ||
      !reply["duracion_ms"].is<uint32_t>()) {
    return false;
  }

  memcpy(order.id, id.c_str(), sizeof(order.id) - 1);
  memcpy(order.nonce, nonce.c_str(), sizeof(order.nonce) - 1);
  order.code = reply["codigo"].as<int>();
  order.duration = reply["duracion_ms"].as<uint32_t>();
  return true;
}

bool receiveContinuousMotion(JsonObjectConst reply, uint32_t receivedAt, bool pushed = false) {
  const auto code = reply["codigo"];
  const auto sequence = reply["secuencia"];
  const auto lease = reply["vigencia_ms"];
  const auto authorization = reply["operacion_ms"];
  const auto id = reply["id"].as<JsonString>();
  const auto nonce = reply["nonce"].as<JsonString>();
  const char* auth = reply["operation_id"] | "";
  if (!code.is<int>() || !sequence.is<uint32_t>() || !lease.is<uint32_t>() ||
      !authorization.is<uint32_t>() || !authorization.as<uint32_t>() || authorization.as<uint32_t>() > 5000 ||
      !validOrderId(id) || !validNonce(nonce) || !sessionRequested ||
      !operationId[0] || strcmp(auth, operationId) ||
      deadlineReached(receivedAt, sessionDeadline) ||
      deadlineReached(receivedAt, operationDeadline) ||
      (!pushed && receivedAt - pollSentAt >= ORDER_ACCEPT_WINDOW_MS)) return false;

  const int command = code.as<int>();
  const uint32_t revision = sequence.as<uint32_t>();
  uint32_t transit = receivedAt - pollSentAt;
  uint32_t duration = lease.as<uint32_t>();
  if (pushed) {
    if (!reply["referencia"].is<uint32_t>() || !reply["plazo_ms"].is<uint32_t>()) return false;
    const uint32_t reference = reply["referencia"].as<uint32_t>();
    const uint32_t budget = reply["plazo_ms"].as<uint32_t>();
    if (!reference || !pollReference || (reference != pollReference && reference != pollReference - 1) ||
        budget < duration || budget - duration >= ORDER_ACCEPT_WINDOW_MS) return false;
    const uint32_t sent = reference == pollReference ? pollSentAt : previousPollSentAt;
    const uint32_t elapsed = receivedAt - sent;
    if (elapsed >= budget) return false;
    transit = duration - min(duration, budget - elapsed);
  }
  if (!movementMask(command) || duration > MAX_RENEWAL_MS ||
      transit >= duration || transit >= authorization.as<uint32_t>()) return false;
  // El tiempo consumido por la red no prolonga el permiso de movimiento.
  duration -= transit;
  const uint32_t limit = continuousMotorLimits[movementOutput(command)];
  if (!limit) return false;

  const bool updating = continuous.active();
  if (updating) {
    if (pulseEnded || command != continuous.code ||
        strcmp(continuous.id, id.c_str()) || strcmp(continuous.nonce, nonce.c_str()) ||
        revision <= continuous.sequence) return false;
    const uint32_t elapsed = receivedAt - continuous.started;
    duration = boundedMotorDuration(duration, limit, elapsed);
    if (!duration) return false;
  } else {
    if (!stopConfirmed || revision != 1) return false;
    for (const auto &recent : recentOrders) {
      if (!strcmp(recent, id.c_str())) return false;
    }
    strlcpy(recentOrders[recentIndex], id.c_str(), sizeof(recentOrders[recentIndex]));
    recentIndex = (recentIndex + 1) % RECENT_ORDER_COUNT;
    strlcpy(continuous.id, id.c_str(), sizeof(continuous.id));
    strlcpy(continuous.nonce, nonce.c_str(), sizeof(continuous.nonce));
    completedContinuous = {};
    continuous.started = receivedAt;
    continuous.code = command;
    stopConfirmed = false;
    duration = boundedMotorDuration(duration, limit);
  }

  operationDeadline = receivedAt + authorization.as<uint32_t>() - transit;
  duration = min(duration, sessionDeadline - receivedAt);
  duration = min(duration, operationDeadline - receivedAt);
  continuous.sequence = revision;
  noInterrupts();
  // Si Timer1 venció durante el procesamiento, jamás se vuelve a energizar.
  if (updating && pulseEnded) {
    interrupts();
    return false;
  }
  pulseEnded = false;
  timer1_enable(TIM_DIV16, TIM_EDGE, TIM_SINGLE);
  timer1_write(duration * TIMER_TICKS_PER_MS);
  if (!updating) writeOutputs(movementMask(command));
  interrupts();
  return true;
}

bool sendMessage(JsonDocument &document, Phase nextPhase, bool tracked);

uint64_t traceUnixMs() {
  timeval clock{};
  if (gettimeofday(&clock, nullptr) != 0) return 0;
  return uint64_t(clock.tv_sec) * 1000 + clock.tv_usec / 1000;
}

bool sendMotionEventAck(const ContinuousMotion &motion, bool finished, bool cutoff = false) {
  JsonDocument ack;
  ack["tipo"] = finished ? "movimiento_fin_ack" : "movimiento_ack";
  ack["id"] = motion.id;
  ack["nonce"] = motion.nonce;
  ack["secuencia"] = motion.sequence;
  if (cutoff) ack["corte_local"] = true;
  return sendMessage(ack, phase, false);
}

void onSocket(WStype_t type, uint8_t *payload, size_t length) {
  if (disconnectRequested) return;
  if (type == WStype_CONNECTED) {
    resetLink();
    if (hasConnected) ++reconnects;
    hasConnected = true;
    phase = Phase::AwaitHello;
    responseDeadline = millis() + HELLO_TIMEOUT_MS;
    return;
  }
  if (type == WStype_ERROR || type == WStype_DISCONNECTED) {
    const bool hadLink = phase != Phase::Offline;
    resetLink();
    if (hadLink) Serial.println(F("WSS desconectado. Salidas apagadas."));
    return;
  }
  if (type == WStype_PING || type == WStype_PONG) return;
  const uint32_t receivedAt = millis();
  const uint64_t receivedUnix = traceUnixMs();
  if (type != WStype_TEXT || length == 0 || length > MAX_MESSAGE_SIZE) {
    failLink("TRAMA_INVALIDA");
    return;
  }

  JsonDocument document;
  if (deserializeJson(document, payload, length, DeserializationOption::NestingLimit(3))) {
    failLink("JSON_INVALIDO");
    return;
  }
  const JsonObjectConst reply = document.as<JsonObjectConst>();
  const JsonString kind = reply["tipo"].as<JsonString>();

  if (motionEvents && kind == "latido_evento" && validNonce(reply["id"].as<JsonString>())) {
    JsonDocument ack;
    ack["tipo"] = "latido_evento_ack";
    ack["id"] = reply["id"].as<JsonString>();
    const bool trace = reply["traza"] == true && reply["aws_ms"].is<uint64_t>();
    if (trace) {
      ack["aws_ms"] = reply["aws_ms"].as<uint64_t>();
      ack["rx_ms"] = receivedUnix;
      ack["ack_ms"] = traceUnixMs();
      ack["loop_ms"] = receivedAt - socketLoopAt;
      ack["rssi"] = WiFi.RSSI();
    }
    const uint32_t sendAt = millis();
    if (!sendMessage(ack, phase, false)) failLink("ERROR_ACK_EVENTOS");
    else if (trace) {
      Serial.printf("WSS traza id=%.8s parse_ms=%lu sendTXT_ms=%lu loop_max_ms=%lu fase=%d RSSI=%ld\n",
                    reply["id"].as<const char*>(), static_cast<unsigned long>(sendAt - receivedAt),
                    static_cast<unsigned long>(millis() - sendAt), static_cast<unsigned long>(socketLoopPeak),
                    static_cast<int>(phase), static_cast<long>(WiFi.RSSI()));
      socketLoopPeak = 0;
    } else Serial.println(F("Canal de eventos WSS verificado."));
    return;
  }
  if (motionEvents && kind == "parada_evento") {
    const ContinuousMotion stopped = continuous;
    if (phase == Phase::Pulsing || (phase == Phase::OrderReady && order.code != STOP_CODE)) {
      failLink("PARADA_EVENTO_DURANTE_PULSO");
      return;
    }
    allOff();
    revokeLocalSession();
    armed = stopConfirmed = false;
    if (stopped.active() && !sendMotionEventAck(stopped, true)) failLink("ERROR_ACK_DE_PARADA");
    if (!disconnectRequested && validOrderId(reply["id"].as<JsonString>()) &&
        validNonce(reply["nonce"].as<JsonString>())) {
      JsonDocument ack;
      ack["tipo"] = "parada_evento_ack";
      ack["id"] = reply["id"].as<JsonString>();
      ack["nonce"] = reply["nonce"].as<JsonString>();
      if (!sendMessage(ack, phase, false)) failLink("ERROR_ACK_DE_PARADA");
      else stopConfirmed = true;
    }
    return;
  }
  if (motionEvents && kind == "fin_movimiento_evento") {
    if (!continuous.active() && completedContinuous.active() &&
        strcmp(reply["id"] | "", completedContinuous.id) == 0 &&
        strcmp(reply["nonce"] | "", completedContinuous.nonce) == 0) return;
    if (!continuous.active() || strcmp(reply["id"] | "", continuous.id) ||
        strcmp(reply["nonce"] | "", continuous.nonce) ||
        !reply["secuencia"].is<uint32_t>() || reply["secuencia"].as<uint32_t>() != continuous.sequence) {
      failLink("FIN_DE_MOVIMIENTO_INVALIDO");
      return;
    }
    const ContinuousMotion stopped = continuous;
    allOff();
    completedContinuous = stopped;
    stopConfirmed = true;
    if (!sendMotionEventAck(stopped, true)) failLink("ERROR_ACK_DE_PARADA");
    return;
  }
  if (responseExpired(receivedAt)) return;
  if (motionEvents && kind == "movimiento_evento") {
    if (!continuous.active() && completedContinuous.active() &&
        strcmp(reply["id"] | "", completedContinuous.id) == 0 &&
        strcmp(reply["nonce"] | "", completedContinuous.nonce) == 0) return;
    if ((phase != Phase::Idle && phase != Phase::AwaitOrder) ||
        !receiveContinuousMotion(reply, receivedAt, true) ||
        !sendMotionEventAck(continuous, false)) failLink("MOVIMIENTO_EVENTO_INVALIDO");
    return;
  }

  if (phase == Phase::DrainIdlePoll) {
    if (kind != "sin_orden") {
      failLink("TRAMA_TARDIA_DESCARTADA");
      return;
    }
    ++recoveredIdlePolls;
    metrics.recordResponse(receivedAt - pollSentAt);
    nextPoll = receivedAt + POLL_INTERVAL_MS;
    phase = Phase::Idle;
    return;
  }

  if (phase == Phase::AwaitHello && kind == "conexion" &&
      reply["id_vehiculo"].is<uint32_t>() && reply["id_vehiculo"].as<uint32_t>() == VEHICLE_ID) {
    if (strcmp(reply["mapa_fisico"] | "", PHYSICAL_MAP)) {
      failLink("MAPA_FISICO_INCOMPATIBLE");
      return;
    }
    motionEvents = reply["eventos_movimiento"] == true;
    nextPoll = millis();
    phase = Phase::Idle;
    Serial.println(F("WSS autenticado. Esperando orden de parada."));
  } else if (phase == Phase::AwaitOrder && kind == "operacion_desafio") {
    metrics.recordResponse(receivedAt - pollSentAt);

    bool announce = false;
    if (!receiveChallenge(reply, announce)) {
      revokeLocalSession();
      Serial.println(F("Solicitud de operacion rechazada."));
    } else if (announce) {
      Serial.println(F("Solicitud recibida. Pulsa FLASH en el equipo encendido."));
    }

    phase = Phase::Idle;

  } else if (phase == Phase::AwaitOrder && kind == "operacion_autorizada") {
    metrics.recordResponse(receivedAt - pollSentAt);

    if (!receiveOperation(reply)) {
      allOff();
      revokeLocalSession();
      Serial.println(F("Autorizacion de operacion rechazada."));
    } else {
      Serial.println(F("Identificador de operacion recibido."));
    }

    phase = Phase::Idle;

  } else if (phase == Phase::AwaitOrder && kind == "operacion_revocada") {
    metrics.recordResponse(receivedAt - pollSentAt);
    allOff();
    revokeLocalSession();
    armed = false;
    stopConfirmed = false;
    phase = Phase::Idle;

    Serial.println(F("Operacion revocada. Salidas apagadas."));

  } else if (phase == Phase::AwaitOrder && kind == "movimiento_continuo") {
    metrics.recordResponse(receivedAt - pollSentAt);
    if (!receiveContinuousMotion(reply, receivedAt)) {
      failLink("RENOVACION_DE_MOVIMIENTO_INVALIDA");
      return;
    }
    phase = Phase::Idle;
  } else if (phase == Phase::AwaitOrder && kind == "fin_movimiento") {
    metrics.recordResponse(receivedAt - pollSentAt);
    const char* id = reply["id"] | "";
    const char* nonce = reply["nonce"] | "";
    if (!continuous.active() || strcmp(id, continuous.id) != 0 ||
        strcmp(nonce, continuous.nonce) != 0) {
      failLink("FIN_DE_MOVIMIENTO_INVALIDO");
      return;
    }
    const ContinuousMotion completed = continuous;
    allOff();
    completedContinuous = completed;
    stopConfirmed = true;
    phase = Phase::Idle;
  } else if (phase == Phase::AwaitOrder && kind == "sin_orden") {
    metrics.recordResponse(receivedAt - pollSentAt);
    phase = Phase::Idle;
  } else if (phase == Phase::AwaitOrder && kind == "orden" && decodeOrder(reply)) {
    if (continuous.active() && order.code != STOP_CODE) {
      failLink("ORDEN_INCOMPATIBLE_CON_MOVIMIENTO_ACTIVO");
      return;
    }
    metrics.recordResponse(receivedAt - pollSentAt);
    phase = Phase::OrderReady;
  } else if (phase == Phase::AwaitReceipt && kind == "ack_recibido" &&
             validOrderId(reply["id"].as<JsonString>()) &&
             reply["id"].as<JsonString>() == order.id) {
    if (!sentRejection && order.code == STOP_CODE) {
      stopConfirmed = true;
      Serial.println(F("Parada confirmada. ARM ONE habilita un pulso local."));
    } else if (sentRejection) {
      Serial.println(F("Rechazo recibido por el servidor."));
    } else {
      Serial.println(F("ACK recibido por el servidor."));
    }
    order = {};
    phase = Phase::Idle;
  } else {
    failLink();
  }
}

bool sendMessage(JsonDocument &document, Phase nextPhase, bool tracked) {
  constexpr size_t payloadCapacity = 320;
  char message[WEBSOCKETS_MAX_HEADER_SIZE + payloadCapacity];
  const size_t length = measureJson(document);
  if (length >= payloadCapacity) return false;
  serializeJson(document, message + WEBSOCKETS_MAX_HEADER_SIZE, payloadCapacity);
  if (!tracked) return socketClient.sendTXT(message, length, true);
  phase = nextPhase;
  const uint32_t started = millis();
  const bool poll = nextPhase == Phase::AwaitOrder;
  responseDeadline = started + (poll ? POLL_RESPONSE_TIMEOUT_MS : ACK_RECEIPT_TIMEOUT_MS);
  if (poll) {
    previousPollSentAt = pollSentAt;
    pollSentAt = started;
  }
  if (!socketClient.sendTXT(message, length, true)) return false;
  if (poll) {
    ++metrics.requests;
    const uint32_t sendMs = millis() - started;
    if (sendMs > metrics.maxSendMs) metrics.maxSendMs = sendMs;
  }
  return true;
}

void sendCompletion(bool rejected) {
  allOff();
  if (rejected && armed) {
    armed = false;
    stopConfirmed = false;
  }
  sentRejection = rejected;
  JsonDocument message;
  message["tipo"] = rejected ? "rechazo" : "ack";
  message["id"] = order.id;
  message["nonce"] = order.nonce;
  message["codigo"] = order.code;
  message["reposo"] = true;
  if (!sendMessage(message, Phase::AwaitReceipt, true)) failLink("ERROR_ENVIO_CONFIRMACION");
}

bool hasValidOperationAuthorization() {
  if (!order.operationMode ||
      !sessionRequested ||
      operationId[0] == '\0' ||
      order.authorizationId[0] == '\0') {
    return false;
  }

  const uint32_t now = millis();

  return !deadlineReached(now, sessionDeadline) &&
         !deadlineReached(now, operationDeadline) &&
         strcmp(operationId, order.authorizationId) == 0;
}

void handleOrder() {
  if (order.code != STOP_CODE &&
      order.operationMode &&
      !hasValidOperationAuthorization()) {
    allOff();
    revokeLocalSession();
    sendCompletion(true);
    return;
  }
  if (sessionRequested &&
      (deadlineReached(millis(), sessionDeadline) ||
       (operationId[0] != '\0' &&
        deadlineReached(millis(), operationDeadline)))) {
    allOff();
    revokeLocalSession();

    if (order.code != STOP_CODE) {
      sendCompletion(true);
      return;
    }
  }
  if (order.code == STOP_CODE) {
    revokeLocalSession();
    allOff();
    armed = false;
    stopConfirmed = false;
  }
  for (const auto &recent : recentOrders) {
    if (strcmp(recent, order.id) == 0) {
      sendCompletion(true);
      return;
    }
  }
  memcpy(recentOrders[recentIndex], order.id, sizeof(order.id));
  recentIndex = (recentIndex + 1) % RECENT_ORDER_COUNT;

  if (order.code != STOP_CODE &&
      millis() - pollSentAt >= ORDER_ACCEPT_WINDOW_MS) {
    sendCompletion(true);
    Serial.println(F("ORDEN_TARDIA_RECHAZADA"));
    return;
  }
  if (order.code == STOP_CODE) {
    sendCompletion(order.duration != 0);
    return;
  }

  if (accessoryCommand(order.code)) {
    if (!accessoryAvailable(order.code) || !order.operationMode ||
        !hasValidOperationAuthorization() || order.duration != 0) {
      sendCompletion(true);
      return;
    }
    applyAccessory(order.code);
    sendCompletion(false);
    return;
  }

  const int output = movementOutput(order.code);
  if (output < 0 || order.duration == 0 || order.duration != boundedMotorDuration(order.duration, pulseMotorLimits[output]) ||
      (order.operationMode
        ? !hasValidOperationAuthorization()
        : (!armed || deadlineReached(millis(), armDeadline)))) {
    sendCompletion(true);
    return;
  }

  armed = false;
  stopConfirmed = false;
  phase = Phase::Pulsing;
  // Se arma antes de cambiar las salidas y fuera de la llamada de red.
  noInterrupts();
  pulseEnded = false;
  timer1_enable(TIM_DIV16, TIM_EDGE, TIM_SINGLE);
  timer1_write(order.duration * TIMER_TICKS_PER_MS);
  writeOutputs(movementMask(order.code));
  interrupts();
}

void readLocalConfirmation() {
  static bool rawHigh = false;
  static bool stableHigh = false;
  static bool releasedForChallenge = false;
  static uint32_t changedAt = 0;
  const uint32_t now = millis();
  const bool high = digitalRead(PIN_LOCAL_CONFIRM) == HIGH;
  if (high != rawHigh) {
    rawHigh = high;
    changedAt = now;
  }
  const bool pending = stopConfirmed && !armed && !sessionRequested && !continuous.active() &&
    pendingChallenge[0] && !deadlineReached(now, challengeDeadline) && !operationId[0] &&
    (phase == Phase::Idle || phase == Phase::AwaitOrder);
  if (!pending) releasedForChallenge = false;
  if (now - changedAt < LOCAL_CONFIRM_DEBOUNCE_MS) return;
  const bool pressed = stableHigh && !rawHigh;
  stableHigh = rawHigh;
  if (!pending) return;
  if (stableHigh) releasedForChallenge = true;
  if (pressed && releasedForChallenge) {
    releasedForChallenge = false;
    sessionRequested = true;
    sessionDeadline = now + SESSION_WINDOW_MS;
    Serial.println(F("Confirmacion presencial recibida."));
  }
}

void readConsole() {
  static char line[24];
  static size_t length = 0;
  static bool overflow = false;
  for (uint8_t count = 0; count < sizeof(line) && Serial.available(); ++count) {
    const char c = static_cast<char>(Serial.read());
    if (c != '\r' && c != '\n') {
      if (length + 1 < sizeof(line)) line[length++] = c;
      else overflow = true;
      continue;
    }
    if (!length && !overflow) continue;  // La segunda mitad de CRLF queda vacía.
    line[length] = '\0';
    if (!overflow && strcmp(line, "STOP") == 0) {
      const bool wasPulsing = phase == Phase::Pulsing;
      revokeLocalSession();
      armed = false;
      stopConfirmed = false;
      allOff();
      // Un cierre interrumpe el protocolo sin acreditar un pulso abortado.
      if (wasPulsing || phase == Phase::AwaitReceipt) failLink();
      Serial.println(F("Parada local. Salidas apagadas."));
    } else if (!overflow && strcmp(line, "WIFI") == 0) {
      if (configured && phase != Phase::Pulsing && phase != Phase::AwaitReceipt) {
        resetLink();
        if (socketStarted) disconnectRequested = true;
        wifiPortalRequested = true;
      }
    } else if (!overflow && strcmp(line, "ARM ONE") == 0 && phase != Phase::Pulsing) {
      revokeLocalSession();
      if (stopConfirmed && (phase == Phase::Idle || phase == Phase::AwaitOrder)) {
        armed = true;
        armDeadline = millis() + ARM_WINDOW_MS;
        Serial.println(F("Armado local durante 15 s para un solo pulso."));
      } else {
        Serial.println(F("Se requiere parada confirmada antes de armar."));
      }
    }
    length = 0;
    overflow = false;
  }
}

bool validConfiguration() {
  const size_t tokenLength = strlen(DEVICE_TOKEN);
  const size_t portalLength = strlen(PORTAL_PASSWORD);
  if (tokenLength < 32 || tokenLength > 128 || portalLength < 8 || portalLength > 63 ||
      !strstr(CA_PEM, "-----BEGIN CERTIFICATE-----") ||
      !strstr(CA_PEM, "-----END CERTIFICATE-----")) {
    return false;
  }
  for (size_t i = 0; i < tokenLength; ++i) {
    const auto c = static_cast<unsigned char>(DEVICE_TOKEN[i]);
    if (c <= 32 || c >= 127) return false;
  }
  return true;
}

void startTimeSync(uint32_t now) {
  if (ntpFallback) configTime(0, 0, "time.cloudflare.com", "time.nist.gov", "pool.ntp.org");
  else configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  ntpFallback = !ntpFallback;
  ntpRetryAt = now + NTP_RETRY_MS;
}

bool networkReady(uint32_t now) {
  if (networks.getConfigPortalActive()) {
    networks.process();
    return false;
  }
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (!connected && wifiOnline) {
    wifiOnline = false;
    wifiPortalAt = now + WIFI_WAIT_MS;
    if (socketStarted) socketClient.disconnect();
    socketStarted = false;
    resetLink();
    Serial.println(F("Wi-Fi perdido. Recuperando la red guardada."));
  }
  if (wifiPortalRequested || (!connected && deadlineReached(now, wifiPortalAt))) {
    wifiPortalRequested = false;
    wifiOnline = false;
    if (socketStarted) socketClient.disconnect();
    socketStarted = false;
    resetLink();
    networks.startConfigPortal("Diana-WSS", PORTAL_PASSWORD);
    wifiPortalAt = now + WIFI_PORTAL_RETRY_MS;
    Serial.println(F("Portal Diana-WSS disponible."));
    return false;
  }
  if (!connected) return false;
  if (!wifiOnline) {
    wifiOnline = true;
    ntpFallback = false;
    startTimeSync(now);
    Serial.println(F("Wi-Fi listo. Esperando hora para validar TLS."));
  }
  if (time(nullptr) >= MIN_TLS_TIME) return true;
  if (deadlineReached(now, ntpRetryAt)) {
    startTimeSync(now);
    Serial.println(F("Hora pendiente. Reintentando NTP; verifica Internet o usa un punto de acceso de 2.4 GHz."));
  }
  return false;
}

void setup() {
  digitalWrite(PIN_DS, LOW);
  digitalWrite(PIN_STCP, LOW);
  digitalWrite(PIN_SHCP, LOW);
  pinMode(PIN_DS, OUTPUT);
  pinMode(PIN_STCP, OUTPUT);
  pinMode(PIN_SHCP, OUTPUT);
  pinMode(PIN_LOCAL_CONFIRM, INPUT_PULLUP);
  writeOutputs(0);
  timer1_attachInterrupt(timerStop);
  Serial.begin(115200);
  configureAccessories();
  nextMetricsAt = millis() + METRICS_INTERVAL_MS;
  Serial.printf("DianaWSS. Chip: %06x\n", ESP.getChipId());

  if (!validConfiguration()) {
    Serial.println(F("Configura token, clave del portal y CA en config_local.h. Salidas apagadas."));
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  networks.setDebugOutput(false);
  networks.setConfigPortalBlocking(false);
  networks.setConfigPortalTimeout(180);
  networks.setConnectTimeout(12);
  configured = true;
  wifiPortalAt = millis() + WIFI_WAIT_MS;
  WiFi.begin();
}

void loop() {
  readConsole();
  readLocalConfirmation();
  if (motionEvents && continuous.active() && pulseEnded && WiFi.status() == WL_CONNECTED) {
    const ContinuousMotion stopped = continuous;
    allOff();
    completedContinuous = stopped;
    revokeLocalSession();
    armed = stopConfirmed = false;
    Serial.printf("Traccion: corte Timer1, canal=%d secuencia=%lu.\n",
                  stopped.code, static_cast<unsigned long>(stopped.sequence));
    if (!sendMotionEventAck(stopped, true, true)) failLink("ERROR_ACK_CORTE_LOCAL");
    return;
  }
  if (continuous.active() &&
      (pulseEnded || WiFi.status() != WL_CONNECTED ||
       deadlineReached(millis(), sessionDeadline) ||
       deadlineReached(millis(), operationDeadline))) {
    failLink("CADUCIDAD_DE_MOVIMIENTO_CONTINUO");
    return;
  }
  if (phase == Phase::Pulsing) {
    if (WiFi.status() != WL_CONNECTED) failLink("WIFI_PERDIDA_DURANTE_PULSO");
    else if (pulseEnded) sendCompletion(false);
    else yield();
    return;
  }
  reportMetrics(millis());
  if (disconnectRequested) {
    disconnectRequested = false;
    socketClient.disconnect();
    Serial.println(F("WSS cerrado por seguridad. Salidas apagadas."));
    return;
  }
  if (!configured || !networkReady(millis())) {
    if (phase != Phase::Offline) failLink("WIFI_O_HORA_NO_DISPONIBLE");
    delay(10);
    return;
  }
  if (!socketStarted) {
    char authorization[sizeof("Bearer ") + 128];
    snprintf(authorization, sizeof(authorization), "Bearer %s", DEVICE_TOKEN);
    socketClient.beginSslWithCA(WS_HOST, WS_PORT, WS_PATH, CA_PEM, "");
    socketClient.setExtraHeaders("");
    socketClient.setAuthorization(authorization);
    socketClient.onEvent(onSocket);
    socketClient.setReconnectInterval(2500);
    socketClient.enableHeartbeat(HEARTBEAT_INTERVAL_MS, PONG_TIMEOUT_MS, MISSED_PONG_LIMIT);
    socketStarted = true;
  }

  socketLoopAt = millis();
  socketClient.loop();
  const uint32_t loopElapsed = millis() - socketLoopAt;
  if (loopElapsed > socketLoopPeak) socketLoopPeak = loopElapsed;
  if (disconnectRequested) return;
  if (phase == Phase::OrderReady) {
    handleOrder();
    return;
  }
  const auto now = millis();
  if (responseExpired(now)) return;
  if (phase == Phase::Idle && deadlineReached(now, nextPoll)) {
    nextPoll = now + POLL_INTERVAL_MS;
    JsonDocument request;
    request["tipo"] = "siguiente";
    request["protocolo"] = motionEvents ? 3 : 2;
    request["consentimiento_local"] = "flash";
    request["mapa_fisico"] = PHYSICAL_MAP;
    if (IOT_LIGHT_ACTIVE_LEVEL >= 0 || IOT_MUSIC_ACTIVE_LEVEL == 1) {
      JsonArray accessories = request["accesorios"].to<JsonArray>();
      for (int code : {12, 13, 14, 15}) {
        if (accessoryAvailable(code)) accessories.add(code);
      }
    }
    if (motionEvents) {
      if (++pollReference == 0) ++pollReference;
      request["referencia"] = pollReference;
      if (!traceRequested) {
        request["trazar_wss"] = true;
        traceRequested = true;
      }
    }
    JsonArray capabilities;
    JsonObject pulses;
    for (int code : {1, 2, 3, 4, 5, 6, 10, 11}) {
      const int output = movementOutput(code);
      if (pulseMotorLimits[output]) {
        if (pulses.isNull()) pulses = request["pulsos_ms"].to<JsonObject>();
        pulses[String(code)] = pulseMotorLimits[output];
      }
      if (continuousMotorLimits[output]) {
        if (capabilities.isNull()) capabilities = request["continuo"].to<JsonArray>();
        capabilities.add(code);
      }
    }
    if (!motionEvents && !capabilities.isNull() && sessionRequested) nextPoll = now + 150;

    if (sessionRequested &&
        deadlineReached(millis(), sessionDeadline)) {
      revokeLocalSession();
    }

    if (operationId[0] != '\0' &&
        deadlineReached(millis(), operationDeadline)) {
      revokeLocalSession();
    }

    request["sesion_local"] = sessionRequested;
    if (continuous.active()) {
      request["movimiento_id"] = continuous.id;
      request["movimiento_secuencia"] = continuous.sequence;
      request["movimiento_nonce"] = continuous.nonce;
    } else if (completedContinuous.active()) {
      request["fin_id"] = completedContinuous.id;
      request["fin_nonce"] = completedContinuous.nonce;
      request["fin_secuencia"] = completedContinuous.sequence;
    }

    if (sessionRequested &&
        pendingChallenge[0] != '\0' &&
        !deadlineReached(millis(), challengeDeadline)) {
      request["challenge"] = pendingChallenge;
    }

    if (sessionRequested && operationId[0] != '\0') {
      request["operation_id"] = operationId;
    }
    if (!sendMessage(request, Phase::AwaitOrder, true)) failLink("ERROR_ENVIO_SIGUIENTE");
  }
}
