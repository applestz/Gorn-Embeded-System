#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <math.h>

// ================= HANDHELD WIRING =================
// Connect the joystick and speed knob to 3.3 V and GND.
const int JOY_X_PIN = 32;   // Joystick VRX
const int JOY_Y_PIN = 33;   // Joystick VRY
const int JOY_SW_PIN = 21;  // Joystick SW
const int SPEED_PIN = 34;   // Speed knob middle pin

// ================= CALIBRATION =====================
const int CENTER_X = 1822;
const int CENTER_Y = 1846;
const int POT_LOW = 320;
const int POT_HIGH = 4015;
const float DEADZONE = 0.12f;

const bool INVERT_X = false;
const bool INVERT_Y = true;
const bool INVERT_SPEED = false;
const bool X_CONTROLS_ROTATION = false;  // false = sideways
const int SPEED_LIMIT = 120;

// ================= CONNECTION ======================
const char *CAR_SSID = "MecanumCar";
const char *CAR_PASSWORD = "wheel1234";
const char *CAR_URL = "http://192.168.4.1";

const uint32_t SEND_MS = 80;
const uint32_t RETRY_MS = 1000;
const uint32_t ARM_MS = 500;
const uint32_t HTTP_TIMEOUT_MS = 800;
const uint32_t LOG_MS = 500;

bool wasConnected = false;
bool httpConfirmed = false;
bool armed = false;
bool neutralTiming = false;
bool sentDrive = false;

uint32_t neutralSince = 0;
uint32_t lastRequestFinished = 0;
uint32_t lastLog = 0;

int lastHttpCode = 0;
String lastHttpBody;
String lastHttpError;

int readAverage(int pin) {
  int sum = 0;
  for (int i = 0; i < 8; ++i) {
    sum += analogRead(pin);
  }
  return sum / 8;
}

float axisValue(int raw, int center, bool invert) {
  float value = raw >= center
      ? float(raw - center) / (4095 - center)
      : float(raw - center) / center;

  float magnitude = fabsf(value);
  if (magnitude <= DEADZONE) {
    return 0.0f;
  }

  float scaled = (magnitude - DEADZONE) / (1.0f - DEADZONE);
  if (value < 0.0f) {
    scaled = -scaled;
  }
  return invert ? -scaled : scaled;
}

void disarm() {
  armed = false;
  neutralTiming = false;
}

bool sendCarRequest(const char *path) {
  WiFiClient client;
  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.useHTTP10(true);
  http.setReuse(false);

  lastHttpBody = "";
  lastHttpError = "";

  if (!http.begin(client, String(CAR_URL) + path)) {
    lastHttpCode = 0;
    lastHttpError = "Could not initialize HTTP request";
    return false;
  }

  lastHttpCode = http.GET();

  if (lastHttpCode > 0) {
    lastHttpBody = http.getString();
    lastHttpBody.trim();
  } else {
    lastHttpError = HTTPClient::errorToString(lastHttpCode);
  }

  http.end();
  return lastHttpCode == HTTP_CODE_OK && lastHttpBody == "OK";
}

void setup() {
  Serial.begin(115200);
  pinMode(JOY_SW_PIN, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetPinAttenuation(JOY_X_PIN, ADC_11db);
  analogSetPinAttenuation(JOY_Y_PIN, ADC_11db);
  analogSetPinAttenuation(SPEED_PIN, ADC_11db);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(CAR_SSID, CAR_PASSWORD);

  Serial.println("Joystick remote started");
}

void loop() {
  uint32_t now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    disarm();
    httpConfirmed = false;
    sentDrive = false;
    wasConnected = false;

    if (now - lastLog >= LOG_MS) {
      lastLog = now;
      Serial.println("WAITING FOR CAR WI-FI");
    }

    delay(10);
    return;
  }

  if (!wasConnected) {
    wasConnected = true;
    lastRequestFinished = now - RETRY_MS;

    Serial.print("Connected to car Wi-Fi. Remote IP: ");
    Serial.println(WiFi.localIP());
    Serial.print("Gateway: ");
    Serial.println(WiFi.gatewayIP());
  }

  bool stopPressed = digitalRead(JOY_SW_PIN) == LOW;
  int rawX = readAverage(JOY_X_PIN);
  int rawY = readAverage(JOY_Y_PIN);
  int rawPot = readAverage(SPEED_PIN);
  int pot = INVERT_SPEED ? 4095 - rawPot : rawPot;

  float x = axisValue(rawX, CENTER_X, INVERT_X);
  float y = axisValue(rawY, CENTER_Y, INVERT_Y);
  bool centered = x == 0.0f && y == 0.0f;
  bool speedDown = pot <= POT_LOW;
  int speed = constrain(pot - POT_LOW, 0, POT_HIGH - POT_LOW)
              * SPEED_LIMIT / (POT_HIGH - POT_LOW);

  if (stopPressed || !httpConfirmed) {
    disarm();
  } else if (!armed) {
    if (!centered || !speedDown) {
      neutralTiming = false;
    } else {
      if (!neutralTiming) {
        neutralSince = now;
        neutralTiming = true;
      }
      if (now - neutralSince >= ARM_MS) {
        armed = true;
      }
    }
  }

  bool drive = armed && !stopPressed && !centered && speed > 0;
  const uint32_t requestInterval = httpConfirmed ? SEND_MS : RETRY_MS;

  if ((sentDrive && !drive) ||
      now - lastRequestFinished >= requestInterval) {
    if (drive) {
      char path[100];
      float strafe = X_CONTROLS_ROTATION ? 0.0f : x;
      float rotation = X_CONTROLS_ROTATION ? x : 0.0f;

      snprintf(path, sizeof(path), "/joy?x=%.3f&y=%.3f&r=%.3f&s=%d",
               double(strafe), double(y), double(rotation), speed);
      httpConfirmed = sendCarRequest(path);
    } else {
      httpConfirmed = sendCarRequest("/stop");
    }

    // Start the interval after the request finishes, including timeouts.
    lastRequestFinished = millis();
    sentDrive = drive && httpConfirmed;
    if (!httpConfirmed) {
      disarm();
    }
  }

  now = millis();
  if (now - lastLog >= LOG_MS) {
    lastLog = now;

    const char *state = stopPressed ? "STOP BUTTON" :
                        !httpConfirmed ? "CAR HTTP OFFLINE" :
                        armed ? "ARMED" : "CENTER JOY + SPEED ZERO";

    Serial.printf(
        "%s | X=%d Y=%d POT=%d PWM=%d | HTTP %d | body=[%s]\n",
        state, rawX, rawY, rawPot, speed, lastHttpCode,
        lastHttpBody.c_str());

    if (lastHttpError.length() > 0) {
      Serial.println(lastHttpError);
    }
  }

  delay(5);
}