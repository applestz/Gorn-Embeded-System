#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <esp_arduino_version.h>
#include <math.h>
#include <stdlib.h>

// ================= FRONT TB6612 =================
// Channel A = front right, channel B = front left.
const int FRONT_LEFT_IN1  = 5;   // BIN1
const int FRONT_LEFT_IN2  = 18;  // BIN2
const int FRONT_LEFT_PWM  = 19;  // PWMB

const int FRONT_RIGHT_IN1 = 16;  // AIN1
const int FRONT_RIGHT_IN2 = 4;   // AIN2
const int FRONT_RIGHT_PWM = 2;   // PWMA

const int FRONT_STBY = 17;

// ================= REAR TB6612 ==================
// Channel A = rear left, channel B = rear right.
const int REAR_LEFT_IN1  = 25;   // AIN1
const int REAR_LEFT_IN2  = 33;   // AIN2
const int REAR_LEFT_PWM  = 32;   // PWMA

const int REAR_RIGHT_IN1 = 27;   // BIN1
const int REAR_RIGHT_IN2 = 14;   // BIN2
const int REAR_RIGHT_PWM = 13;   // PWMB

const int REAR_STBY = 26;

// Set a wheel's flag to true if it spins backward on a forward command.
const bool FRONT_LEFT_REVERSE  = false;
const bool FRONT_RIGHT_REVERSE = false;
const bool REAR_LEFT_REVERSE   = false;
const bool REAR_RIGHT_REVERSE  = false;

// ================= WI-FI AND PWM =================
const char *CAR_SSID = "MecanumCar";
const char *CAR_PASSWORD = "wheel1234";
const IPAddress CAR_IP(192, 168, 4, 1);
const IPAddress SUBNET_MASK(255, 255, 255, 0);
const int HTTP_PORT = 80;

const int PWM_FREQUENCY = 1000;
const int PWM_BITS = 8;
const uint32_t DRIVE_TIMEOUT_MS = 350;

struct Motor {
  int in1;
  int in2;
  int pwm;
  int channel;
  bool reverse;
};

// Keep this order for the mecanum calculations.
const Motor motors[] = {
  {FRONT_LEFT_IN1,  FRONT_LEFT_IN2,  FRONT_LEFT_PWM,  0, FRONT_LEFT_REVERSE},
  {FRONT_RIGHT_IN1, FRONT_RIGHT_IN2, FRONT_RIGHT_PWM, 1, FRONT_RIGHT_REVERSE},
  {REAR_LEFT_IN1,   REAR_LEFT_IN2,   REAR_LEFT_PWM,   2, REAR_LEFT_REVERSE},
  {REAR_RIGHT_IN1,  REAR_RIGHT_IN2,  REAR_RIGHT_PWM,  3, REAR_RIGHT_REVERSE}
};

WebServer server(HTTP_PORT);
bool ready = false;
bool driving = false;
bool needsStop = true;
uint32_t lastDriveMs = 0;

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
  driving = false;
}

void checkDriveTimeout() {
  if (driving && millis() - lastDriveMs >= DRIVE_TIMEOUT_MS) {
    stopCar();
    needsStop = true;
    Serial.println("Joystick command timed out");
  }
}

bool readAxis(const char *name, float &value) {
  if (!server.hasArg(name)) {
    return false;
  }

  String text = server.arg(name);
  const char *start = text.c_str();
  char *end = nullptr;
  value = strtof(start, &end);

  return end != start && *end == '\0' && isfinite(value) &&
         value >= -1.0f && value <= 1.0f;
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
  stopCar();
  needsStop = false;
  server.send(200, "text/plain", "OK");
}

void handleDrive() {
  checkDriveTimeout();

  float x, y, rotation;
  int speed;

  if (!readAxis("x", x) || !readAxis("y", y) ||
      !readAxis("r", rotation) || !readSpeed(speed)) {
    stopCar();
    needsStop = true;
    server.send(400, "text/plain", "Invalid joystick command");
    return;
  }

  if (speed == 0 || (x == 0.0f && y == 0.0f && rotation == 0.0f)) {
    handleStop();
    return;
  }

  if (needsStop) {
    server.send(409, "text/plain", "Send /stop first");
    return;
  }

  // X-pattern mecanum layout: positive x = right, positive y = forward.
  const float wheelPower[] = {
    y + x + rotation,  // Front left
    y - x - rotation,  // Front right
    y - x + rotation,  // Rear left
    y + x - rotation   // Rear right
  };

  float scale = 1.0f;
  for (float power : wheelPower) {
    scale = fmaxf(scale, fabsf(power));
  }

  for (size_t i = 0; i < sizeof(motors) / sizeof(motors[0]); ++i) {
    int duty = static_cast<int>(lroundf(wheelPower[i] * speed / scale));
    setMotor(motors[i], duty);
  }

  lastDriveMs = millis();
  driving = true;
  server.send(200, "text/plain", "OK");
}

void setup() {
  Serial.begin(115200);

  // Keep both motor drivers disabled during initialization.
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

  WiFi.mode(WIFI_AP);
  if (!WiFi.softAPConfig(CAR_IP, CAR_IP, SUBNET_MASK) ||
      !WiFi.softAP(CAR_SSID, CAR_PASSWORD)) {
    Serial.println("Car Wi-Fi initialization failed");
    return;
  }

  server.on("/stop", HTTP_GET, handleStop);
  server.on("/joy", HTTP_GET, handleDrive);
  server.begin();

  digitalWrite(FRONT_STBY, HIGH);
  digitalWrite(REAR_STBY, HIGH);
  ready = true;

  Serial.print("Car ready at ");
  Serial.println(WiFi.softAPIP());
}

void loop() {
  if (ready) {
    checkDriveTimeout();
    server.handleClient();
    checkDriveTimeout();
  }
  delay(1);
}