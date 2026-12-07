#include <Arduino.h>
#include <ArduinoOTA.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DHT.h>
#include <esp_arduino_version.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <atomic>
#include <math.h>
#include <stdlib.h>

#include "secrets.h"

#ifndef SHARED_WIFI_SSID
#define SHARED_WIFI_SSID ""
#endif
#ifndef SHARED_WIFI_PASSWORD
#define SHARED_WIFI_PASSWORD ""
#endif

// ================= FRONT TB6612 =================
// Channel A = front right, channel B = front left.
const int FRONT_LEFT_IN1 = 5;
const int FRONT_LEFT_IN2 = 18;
const int FRONT_LEFT_PWM = 19;
const int FRONT_RIGHT_IN1 = 16;
const int FRONT_RIGHT_IN2 = 4;
const int FRONT_RIGHT_PWM = 2;
const int FRONT_STBY = 17;

// ================= REAR TB6612 ==================
// Channel A = rear left, channel B = rear right.
const int REAR_LEFT_IN1 = 25;
const int REAR_LEFT_IN2 = 33;
const int REAR_LEFT_PWM = 32;
const int REAR_RIGHT_IN1 = 27;
const int REAR_RIGHT_IN2 = 14;
const int REAR_RIGHT_PWM = 13;
const int REAR_STBY = 26;

const bool FRONT_LEFT_REVERSE = false;
const bool FRONT_RIGHT_REVERSE = false;
const bool REAR_LEFT_REVERSE = false;
const bool REAR_RIGHT_REVERSE = false;

// ================= SENSORS ======================
const int WATER_LEVEL_PIN = 34;
const int DHT_DATA_PIN = 23;
const int DHT_TYPE = DHT11;  // Change to DHT11 if needed.
const uint32_t SENSOR_INTERVAL_MS = 2500;
const int ULTRASONIC_TRIG_PIN = 21;
const int ULTRASONIC_ECHO_PIN = 22;
const uint32_t ULTRASONIC_INTERVAL_MS = 200;
const uint32_t ULTRASONIC_TIMEOUT_US = 26000;

// ================= WI-FI AND PWM =================
const IPAddress CAR_IP(192, 168, 4, 1);
const IPAddress SUBNET_MASK(255, 255, 255, 0);
const IPAddress NO_WIFI_IP(0, 0, 0, 0);
const bool USE_SHARED_WIFI = SHARED_WIFI_SSID[0] != '\0';
const int HTTP_PORT = 80;
const char FIRMWARE_VERSION[] = "v1";
const char OTA_HOSTNAME[] = "jonggorn-car";
static_assert(sizeof(OTA_PASSWORD) > 1, "Set OTA_PASSWORD in secrets.h");
static_assert(sizeof(SHARED_WIFI_SSID) - 1 <= 32, "SHARED_WIFI_SSID must be at most 32 bytes");

const int PWM_FREQUENCY = 1000;
const int PWM_BITS = 8;
const uint32_t DRIVE_TIMEOUT_MS = 350;
const UBaseType_t MOTOR_PRIORITY = 3;
const UBaseType_t NETWORK_PRIORITY = 2;
const UBaseType_t SENSOR_PRIORITY = 1;

struct Motor {
  int in1;
  int in2;
  int pwm;
  int channel;
  bool reverse;
};

const Motor motors[] = {
  {FRONT_LEFT_IN1,  FRONT_LEFT_IN2,  FRONT_LEFT_PWM,  0, FRONT_LEFT_REVERSE},
  {FRONT_RIGHT_IN1, FRONT_RIGHT_IN2, FRONT_RIGHT_PWM, 1, FRONT_RIGHT_REVERSE},
  {REAR_LEFT_IN1,   REAR_LEFT_IN2,   REAR_LEFT_PWM,   2, REAR_LEFT_REVERSE},
  {REAR_RIGHT_IN1,  REAR_RIGHT_IN2,  REAR_RIGHT_PWM,  3, REAR_RIGHT_REVERSE}
};

WebServer server(HTTP_PORT);
DHT dht(DHT_DATA_PIN, DHT_TYPE);

enum class MotorAction { Drive, Stop, RequireStop, LockForOta };
enum class MotorReply { Ok, NeedsStop, OtaLocked };
enum class MotorState { Stopped, Driving, OtaLocked };

struct MotorCommand {
  MotorAction action;
  int16_t power[4];
  uint32_t submittedAtMs;
};

struct SensorReadings {
  int waterRaw = -1;
  float temperatureC = NAN;
  float humidityPercent = NAN;
  float distanceCm = NAN;
};

QueueHandle_t motorCommands = nullptr;
QueueHandle_t motorReplies = nullptr;
QueueHandle_t sensorSnapshots = nullptr;
std::atomic<MotorState> motorState{MotorState::Stopped};
uint32_t lastSensorMs = 0;
uint32_t lastUltrasonicMs = 0;

enum class EchoState { Idle, WaitingForRise, WaitingForFall, Complete };

portMUX_TYPE echoMux = portMUX_INITIALIZER_UNLOCKED;
volatile EchoState echoState = EchoState::Idle;
volatile uint32_t echoRiseUs = 0;
volatile uint32_t echoFallUs = 0;
uint32_t ultrasonicStartedUs = 0;

uint32_t sampleBootIdHigh = 0;
uint32_t sampleBootIdLow = 0;
uint32_t sampleSequence = 0;
char pendingSampleId[26] = "";
String pendingSample;
String lastAcknowledgedSampleId;

MotorReply requestMotor(MotorAction action, const int8_t *wheel = nullptr, int speed = 0);

bool setupMotor(const Motor &motor) {
  pinMode(motor.in1, OUTPUT);
  pinMode(motor.in2, OUTPUT);
  digitalWrite(motor.in1, LOW);
  digitalWrite(motor.in2, LOW);

#if ESP_ARDUINO_VERSION_MAJOR >= 3
  return ledcAttach(motor.pwm, PWM_FREQUENCY, PWM_BITS);
#else
  if (ledcSetup(motor.channel, PWM_FREQUENCY, PWM_BITS) <= 0) {
    return false;
  }
  ledcAttachPin(motor.pwm, motor.channel);
  return true;
#endif
}

void writePWM(const Motor &motor, int duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(motor.pwm, duty);
#else
  ledcWrite(motor.channel, duty);
#endif
}

void setMotor(const Motor &motor, int power) {
  if (motor.reverse) {
    power = -power;
  }

  digitalWrite(motor.in1, power > 0 ? HIGH : LOW);
  digitalWrite(motor.in2, power < 0 ? HIGH : LOW);
  writePWM(motor, abs(power));
}

void stopCar() {
  for (const Motor &motor : motors) {
    setMotor(motor, 0);
  }
}

void motorTask(void *) {
  bool needsStop = true;
  uint32_t lastDriveMs = 0;
  MotorState state = MotorState::Stopped;

  for (;;) {
    MotorCommand command;
    const TickType_t wait = state == MotorState::Driving ? 1 : portMAX_DELAY;
    const bool received = xQueueReceive(motorCommands, &command, wait) == pdTRUE;
    const uint32_t now = millis();

    if (state == MotorState::Driving && now - lastDriveMs >= DRIVE_TIMEOUT_MS) {
      stopCar();
      state = MotorState::Stopped;
      needsStop = true;
      motorState.store(state);
    }
    if (!received) continue;

    MotorReply reply = MotorReply::Ok;
    if (command.action == MotorAction::LockForOta) {
      digitalWrite(FRONT_STBY, LOW);
      digitalWrite(REAR_STBY, LOW);
      stopCar();
      state = MotorState::OtaLocked;
    } else if (state == MotorState::OtaLocked) {
      if (command.action != MotorAction::Stop) reply = MotorReply::OtaLocked;
    } else if (command.action == MotorAction::Drive) {
      if (needsStop || now - command.submittedAtMs >= DRIVE_TIMEOUT_MS) {
        stopCar();
        state = MotorState::Stopped;
        needsStop = true;
        reply = MotorReply::NeedsStop;
      } else {
        for (size_t i = 0; i < sizeof(motors) / sizeof(motors[0]); ++i) {
          setMotor(motors[i], command.power[i]);
        }
        digitalWrite(FRONT_STBY, HIGH);
        digitalWrite(REAR_STBY, HIGH);
        lastDriveMs = command.submittedAtMs;
        state = MotorState::Driving;
      }
    } else {
      stopCar();
      state = MotorState::Stopped;
      needsStop = command.action == MotorAction::RequireStop;
    }

    motorState.store(state);
    xQueueSend(motorReplies, &reply, portMAX_DELAY);
  }
}

MotorReply requestMotor(MotorAction action, const int8_t *wheel, int speed) {
  MotorCommand command{action, {}, millis()};
  if (wheel) {
    for (size_t i = 0; i < sizeof(command.power) / sizeof(command.power[0]); ++i) {
      command.power[i] = wheel[i] * speed;
    }
  }
  // Network Task is the sole caller. Wait for this command before accepting another.
  xQueueSend(motorCommands, &command, portMAX_DELAY);
  MotorReply reply;
  xQueueReceive(motorReplies, &reply, portMAX_DELAY);
  return reply;
}

bool readSpeed(int &speed) {
  if (!server.hasArg("s")) {
    return false;
  }

  String text = server.arg("s");
  const char *start = text.c_str();
  char *end = nullptr;
  long value = strtol(start, &end, 10);

  if (end == start || *end != '\0' || value < 0 || value > 255) {
    return false;
  }

  speed = static_cast<int>(value);
  return true;
}

void handleStop() {
  requestMotor(MotorAction::Stop);
  server.send(200, "text/plain", "OK");
}

void handleDrive() {
  if (motorState.load() == MotorState::OtaLocked) {
    server.send(503, "text/plain", "Drive locked until reboot after OTA");
    return;
  }

  const String direction = server.arg("direction");
  // Wheel order: front left, front right, rear left, rear right.
  const struct {
    const char *name;
    int8_t wheel[4];
  } movements[] = {
    {"forward",   { 1,  1,  1,  1}},
    {"backward",  {-1, -1, -1, -1}},
    {"left",      {-1,  1,  1, -1}},
    {"right",     { 1, -1, -1,  1}},
    {"turn-left", {-1,  1, -1,  1}},
    {"turn-right",{ 1, -1,  1, -1}}
  };

  const int8_t *wheel = nullptr;
  for (const auto &movement : movements) {
    if (direction == movement.name) {
      wheel = movement.wheel;
      break;
    }
  }

  int speed;
  if (wheel == nullptr || !readSpeed(speed)) {
    requestMotor(MotorAction::RequireStop);
    server.send(400, "text/plain", "Invalid drive command");
    return;
  }

  if (speed == 0) {
    handleStop();
    return;
  }

  const MotorReply reply = requestMotor(MotorAction::Drive, wheel, speed);
  if (reply == MotorReply::NeedsStop) {
    server.send(409, "text/plain", "Send /stop first");
    return;
  }
  if (reply == MotorReply::OtaLocked) {
    server.send(503, "text/plain", "Drive locked until reboot after OTA");
    return;
  }

  server.send(200, "text/plain", "OK");
}

String sensorJson() {
  SensorReadings readings;
  xQueuePeek(sensorSnapshots, &readings, 0);
  String json = "{\"water_raw\":";
  json += readings.waterRaw >= 0 ? String(readings.waterRaw) : String("null");
  json += ",\"temperature_c\":";
  json += isfinite(readings.temperatureC) ? String(readings.temperatureC, 1) : String("null");
  json += ",\"humidity_percent\":";
  json += isfinite(readings.humidityPercent) ? String(readings.humidityPercent, 1) : String("null");
  json += ",\"distance_cm\":";
  json += isfinite(readings.distanceCm) ? String(readings.distanceCm, 1) : String("null");
  json += "}";
  return json;
}

void handleSensors() {
  // Serve the cached readings without waiting for the DHT sensor.
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", sensorJson());
}

void handlePendingSample() {
  if (pendingSampleId[0] == '\0') {
    snprintf(pendingSampleId, sizeof(pendingSampleId), "%08lx%08lx-%08lx",
             static_cast<unsigned long>(sampleBootIdHigh),
             static_cast<unsigned long>(sampleBootIdLow),
             static_cast<unsigned long>(++sampleSequence));
    pendingSample = "{\"sample_id\":\"";
    pendingSample += pendingSampleId;
    pendingSample += "\",\"readings\":";
    pendingSample += sensorJson();
    pendingSample += "}";
  }
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", pendingSample);
}

void handleSampleAck() {
  const String id = server.arg("id");
  if (id.length() == 0) {
    server.send(400, "text/plain", "Missing sample ID");
    return;
  }
  if (id == pendingSampleId) {
    lastAcknowledgedSampleId = id;
    pendingSampleId[0] = '\0';
    pendingSample = "";
  } else if (id != lastAcknowledgedSampleId) {
    server.send(409, "text/plain", "Sample ID does not match");
    return;
  }
  server.send(204);
}

void ARDUINO_ISR_ATTR handleEchoChange() {
  portENTER_CRITICAL_ISR(&echoMux);
  if (digitalRead(ULTRASONIC_ECHO_PIN) == HIGH) {
    if (echoState == EchoState::WaitingForRise) {
      echoRiseUs = micros();
      echoState = EchoState::WaitingForFall;
    }
  } else if (echoState == EchoState::WaitingForFall) {
    echoFallUs = micros();
    echoState = EchoState::Complete;
  }
  portEXIT_CRITICAL_ISR(&echoMux);
}

bool updateDistance(SensorReadings &readings) {
  const uint32_t nowMs = millis();
  bool startMeasurement = false;
  bool measurementFinished = false;
  uint32_t pulseUs = 0;

  portENTER_CRITICAL(&echoMux);
  if (echoState == EchoState::Complete) {
    // Use the captured edge time even if the loop was delayed.
    if (echoFallUs - ultrasonicStartedUs <= ULTRASONIC_TIMEOUT_US) {
      pulseUs = echoFallUs - echoRiseUs;
    }
    measurementFinished = true;
    echoState = EchoState::Idle;
  } else if (echoState != EchoState::Idle &&
             micros() - ultrasonicStartedUs >= ULTRASONIC_TIMEOUT_US) {
    measurementFinished = true;
    echoState = EchoState::Idle;
  }

  if (echoState == EchoState::Idle && nowMs - lastUltrasonicMs >= ULTRASONIC_INTERVAL_MS) {
    lastUltrasonicMs = nowMs;
    ultrasonicStartedUs = micros();
    echoState = EchoState::WaitingForRise;
    startMeasurement = true;
  }
  portEXIT_CRITICAL(&echoMux);

  if (startMeasurement) {
    digitalWrite(ULTRASONIC_TRIG_PIN, HIGH);
    delayMicroseconds(10);
    digitalWrite(ULTRASONIC_TRIG_PIN, LOW);
  }

  if (!measurementFinished) return false;

  const float measuredCm = pulseUs / 58.0f;
  readings.distanceCm = measuredCm >= 2.0f && measuredCm <= 400.0f ? measuredCm : NAN;
  return true;
}

bool updateSensors(SensorReadings &readings) {
  const uint32_t now = millis();
  if (motorState.load() != MotorState::Stopped || now - lastSensorMs < SENSOR_INTERVAL_MS) {
    return false;
  }

  lastSensorMs = now;

  int waterSum = 0;
  for (int i = 0; i < 8; ++i) {
    waterSum += analogRead(WATER_LEVEL_PIN);
  }
  readings.waterRaw = waterSum / 8;

  readings.humidityPercent = dht.readHumidity();
  readings.temperatureC = dht.readTemperature();
  return true;
}

void sensorTask(void *) {
  SensorReadings readings;
  for (;;) {
    if (motorState.load() != MotorState::OtaLocked) {
      const bool distanceChanged = updateDistance(readings);
      if (distanceChanged) xQueueOverwrite(sensorSnapshots, &readings);
      if (updateSensors(readings)) {
        xQueueOverwrite(sensorSnapshots, &readings);
        Serial.println(sensorJson());
      }
    }
    vTaskDelay(1);
  }
}

const char CONTROL_PAGE[] PROGMEM = R"WEBPAGE(<!doctype html>
<html lang="th">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>ควบคุมรถ ESP32</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px system-ui, sans-serif; background: #101820; color: #eef5fa; }
  main { max-width: 34rem; margin: auto; padding: 1rem; }
  h1 { font-size: 1.55rem; margin: .25rem 0; }
  p { color: #b9cbd7; margin: .4rem 0 1rem; }
  .panel { background: #182631; border: 1px solid #334859; padding: 1rem; border-radius: .8rem; }
  .buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .45rem; margin-top: 1rem; }
  button { min-height: 3.35rem; border: 1px solid #56758a; border-radius: .55rem; font: inherit; font-weight: 650; background: #284354; color: inherit; touch-action: none; user-select: none; }
  button.pressed { background: #346c82; }
  button:focus-visible { outline: 3px solid #8ce9e9; outline-offset: 2px; }
  #stop { background: #a61935; border-color: #f96f89; }
  #speed { width: 100%; margin: .6rem 0 0; accent-color: #63d9db; }
  #status { min-height: 1.5em; margin: .75rem 0 0; }
  dl { display: grid; grid-template-columns: 1fr auto; gap: .4rem 1rem; margin: 1rem 0 0; }
  dd { margin: 0; font-variant-numeric: tabular-nums; }
</style>
<main>
  <h1>ควบคุมรถ ESP32</h1>
  <p>กดปุ่มค้างเพื่อขับ ปล่อยเพื่อหยุด</p>
  <section class="panel" aria-label="ควบคุมรถ">
    <label for="speed">ความเร็ว <output id="speed-label">35%</output></label>
    <input id="speed" type="range" min="1" max="100" value="35">
    <div class="buttons">
      <button data-direction="turn-left">หมุนซ้าย</button>
      <button data-direction="forward">เดินหน้า</button>
      <button data-direction="turn-right">หมุนขวา</button>
      <button data-direction="left">เลื่อนซ้าย</button>
      <button id="stop">หยุด</button>
      <button data-direction="right">เลื่อนขวา</button>
      <button data-direction="backward" style="grid-column: 2">ถอยหลัง</button>
    </div>
    <p id="status" role="status">พร้อมรับคำสั่ง</p>
  </section>
  <dl aria-label="ค่าเซ็นเซอร์">
    <dt>ระยะจากเซ็นเซอร์</dt><dd id="distance">–</dd>
    <dt>ระดับน้ำ (ค่าดิบ)</dt><dd id="water">–</dd>
    <dt>อุณหภูมิ</dt><dd id="temperature">–</dd>
    <dt>ความชื้น</dt><dd id="humidity">–</dd>
  </dl>
  <p id="sensor-status" role="status">กำลังอ่านค่าเซ็นเซอร์</p>
</main>
<script>
  const speed = document.querySelector('#speed');
  const status = document.querySelector('#status');
  const sensorStatus = document.querySelector('#sensor-status');
  const commandTimeoutMs = 500;
  const sensorTimeoutMs = 6000;
  const sensorPollMs = 1000;
  let active = null;
  let timer;
  let pending = Promise.resolve();
  let sensorRequest = null;
  let stopsPending = 0;

  async function request(path, method, timeoutMs, controller = new AbortController()) {
    const route = `${method} ${path.split('?')[0]}`;
    const timeout = setTimeout(() => {
      controller.abort(new Error(`${route} รอเกิน ${timeoutMs} ms`));
    }, timeoutMs);
    try {
      const response = await fetch(path, {method, signal: controller.signal, cache: 'no-store'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return method === 'GET' ? await response.json() : await response.text();
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw new Error(`${route}: ${error.message}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  function stop(force = false, message = 'หยุดแล้ว') {
    if (!active && !force) return;
    active?.button.classList.remove('pressed');
    active = null;
    clearTimeout(timer);
    sensorRequest?.abort();
    stopsPending++;
    status.textContent = 'กำลังส่งคำสั่งหยุด';
    pending = pending.then(async () => {
      try {
        await request('/stop', 'POST', commandTimeoutMs);
        if (!active) status.textContent = message;
      } catch (error) {
        if (!active) status.textContent = `ยืนยันคำสั่งหยุดไม่ได้ (${error.message})`;
      } finally {
        stopsPending--;
      }
    });
  }

  function sendDrive(press, first = false) {
    pending = pending.then(async () => {
      if (active !== press) return;
      if (first) await request('/stop', 'POST', commandTimeoutMs);
      if (active !== press) return;
      const query = new URLSearchParams({direction: press.button.dataset.direction,
        s: String(Math.max(1, Math.round(Number(speed.value) * 255 / 100)))});
      await request(`/drive?${query}`, 'POST', commandTimeoutMs);
      if (active !== press) return;
      status.textContent = press.button.textContent;
      timer = setTimeout(() => sendDrive(press), 90);
    }).catch(error => {
      if (active === press) stop(true, `ส่งคำสั่งขับไม่สำเร็จ (${error.message}) กดใหม่เพื่อลองอีกครั้ง`);
    });
  }

  function start(button, input) {
    if (active) return;
    sensorRequest?.abort();
    active = {button, input};
    button.classList.add('pressed');
    sendDrive(active, true);
  }

  function release(button, input) {
    if (active?.button === button && active.input === input) stop();
  }

  for (const button of document.querySelectorAll('[data-direction]')) {
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || active) return;
      button.setPointerCapture(event.pointerId);
      start(button, event.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, event => release(button, event.pointerId));
    }
    button.addEventListener('contextmenu', event => event.preventDefault());
    button.addEventListener('keydown', event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) start(button, event.key);
    });
    button.addEventListener('keyup', event => release(button, event.key));
    button.addEventListener('blur', () => { if (active?.button === button) stop(); });
  }

  document.querySelector('#stop').addEventListener('click', () => stop(true));
  speed.addEventListener('input', () => {
    document.querySelector('#speed-label').textContent = `${speed.value}%`;
  });
  window.addEventListener('blur', () => stop());
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => {
    if (active) {
      stop();
      navigator.sendBeacon('/stop');
    }
  });

  async function updateSensors() {
    if (!document.hidden && !active && !stopsPending) {
      const controller = new AbortController();
      sensorRequest = controller;
      try {
        const data = await request('/sensors', 'GET', sensorTimeoutMs, controller);
        document.querySelector('#distance').textContent = data.distance_cm == null ? '–' : `${data.distance_cm} ซม.`;
        document.querySelector('#water').textContent = data.water_raw ?? '–';
        document.querySelector('#temperature').textContent = data.temperature_c == null ? '–' : `${data.temperature_c} °C`;
        document.querySelector('#humidity').textContent = data.humidity_percent == null ? '–' : `${data.humidity_percent}%`;
        sensorStatus.textContent = '';
      } catch (error) {
        if (error.name !== 'AbortError') sensorStatus.textContent = `อ่านค่าเซ็นเซอร์ไม่ได้ (${error.message})`;
      } finally {
        sensorRequest = null;
      }
    }
    setTimeout(updateSensors, sensorPollMs);
  }
  updateSensors();
</script>
</html>)WEBPAGE";

void handleControlPage() {
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "text/html; charset=utf-8", CONTROL_PAGE);
}

void handleVersion() {
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "text/plain", FIRMWARE_VERSION);
}

void setupOta() {
  ArduinoOTA.setHostname(OTA_HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.onStart([]() {
    requestMotor(MotorAction::LockForOta);
    Serial.println("OTA update started");
  });
  ArduinoOTA.onEnd([]() {
    Serial.println("OTA update complete; rebooting");
  });
  ArduinoOTA.onError([](ota_error_t error) {
    if (error != OTA_AUTH_ERROR) {
      requestMotor(MotorAction::LockForOta);
    }
    Serial.printf("OTA error %u\n", static_cast<unsigned int>(error));
  });
  ArduinoOTA.begin();
}

bool startWifi() {
  if (USE_SHARED_WIFI) {
    if (!WiFi.mode(WIFI_STA)) return false;
    WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
      Serial.printf("Shared Wi-Fi disconnected (reason %u)\n",
                    static_cast<unsigned int>(info.wifi_sta_disconnected.reason));
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    // Let the Wi-Fi core reconnect after a disconnect. A second retry loop can
    // call connect while association or DHCP is already in progress.
    WiFi.setAutoReconnect(true);
    Serial.print("Connecting to shared Wi-Fi: ");
    Serial.println(SHARED_WIFI_SSID);
    WiFi.begin(SHARED_WIFI_SSID, SHARED_WIFI_PASSWORD);
    return true;
  }

  return WiFi.mode(WIFI_AP) &&
         WiFi.softAPConfig(CAR_IP, CAR_IP, SUBNET_MASK) &&
         WiFi.softAP(CAR_SSID, CAR_PASSWORD);
}

IPAddress carWifiIp() {
  if (!USE_SHARED_WIFI) return WiFi.softAPIP();
  if (WiFi.status() != WL_CONNECTED) return NO_WIFI_IP;
  return WiFi.localIP();
}

void networkTask(void *) {
  bool servicesStarted = false;
  IPAddress lastIp = NO_WIFI_IP;

  for (;;) {
    const IPAddress ip = carWifiIp();
    if (ip == NO_WIFI_IP) {
      if (lastIp != NO_WIFI_IP) {
        requestMotor(MotorAction::RequireStop);
        lastIp = NO_WIFI_IP;
        Serial.println("Wi-Fi disconnected; car stopped");
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }

    if (!servicesStarted) {
      server.begin();
      setupOta();
      servicesStarted = true;
    }
    if (ip != lastIp) {
      Serial.print("Car ready at http://");
      Serial.println(ip);
      lastIp = ip;
    }
    ArduinoOTA.handle();
    server.handleClient();
    vTaskDelay(1);
  }
}

void setup() {
  Serial.begin(115200);

  pinMode(FRONT_STBY, OUTPUT);
  pinMode(REAR_STBY, OUTPUT);
  digitalWrite(FRONT_STBY, LOW);
  digitalWrite(REAR_STBY, LOW);

  for (const Motor &motor : motors) {
    if (!setupMotor(motor)) {
      Serial.printf("PWM initialization failed on GPIO %d\n", motor.pwm);
      return;
    }
    writePWM(motor, 0);
  }

  pinMode(ULTRASONIC_TRIG_PIN, OUTPUT);
  digitalWrite(ULTRASONIC_TRIG_PIN, LOW);
  pinMode(ULTRASONIC_ECHO_PIN, INPUT);
  attachInterrupt(ULTRASONIC_ECHO_PIN, handleEchoChange, CHANGE);

  pinMode(WATER_LEVEL_PIN, INPUT);
  analogReadResolution(12);
  analogSetPinAttenuation(WATER_LEVEL_PIN, ADC_11db);
  dht.begin();
  lastSensorMs = millis();

  if (!startWifi()) {
    Serial.println("Car Wi-Fi initialization failed");
    return;
  }

  sampleBootIdHigh = random(0x7fffffffL);
  sampleBootIdLow = random(0x7fffffffL);
  server.on("/", HTTP_GET, handleControlPage);
  server.on("/stop", HTTP_POST, handleStop);
  server.on("/drive", HTTP_POST, handleDrive);
  server.on("/sensors", HTTP_GET, handleSensors);
  server.on("/telemetry/pending", HTTP_GET, handlePendingSample);
  server.on("/telemetry/ack", HTTP_POST, handleSampleAck);
  server.on("/version", HTTP_GET, handleVersion);

  motorCommands = xQueueCreate(1, sizeof(MotorCommand));
  motorReplies = xQueueCreate(1, sizeof(MotorReply));
  sensorSnapshots = xQueueCreate(1, sizeof(SensorReadings));
  if (!motorCommands || !motorReplies || !sensorSnapshots ||
      xTaskCreate(motorTask, "motor", 3072, nullptr, MOTOR_PRIORITY, nullptr) != pdPASS ||
      xTaskCreate(sensorTask, "sensors", 4096, nullptr, SENSOR_PRIORITY, nullptr) != pdPASS ||
      xTaskCreate(networkTask, "network", 8192, nullptr, NETWORK_PRIORITY, nullptr) != pdPASS) {
    Serial.println("Car tasks failed to start; motor drivers remain in standby");
  }
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));
}
