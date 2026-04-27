/*
 * SolarTracker_HTTP_Only.ino
 * ============================================================
 * ESP32 → Solar Tracker Backend  (Method 1: HTTP POST only)
 *
 * What this does:
 *  1. Reads LDR sensors, servos, voltage & current
 *  2. POSTs telemetry to  POST /api/v1/esp32/data  every 2 s
 *  3. Parses the server's response to get the current command
 *     { mode, servoX, servoY } and moves servos accordingly
 *  4. Falls back to local LDR tracking when WiFi is unavailable
 *
 * ── Quick-start ─────────────────────────────────────────────
 *  1. Set WIFI_SSID / WIFI_PASSWORD below
 *  2. Set SERVER_IP to your PC's local IP  (run `ipconfig`)
 *  3. Install libraries via Arduino Library Manager:
 *       • ESP32Servo    by Kevin Harrington
 *       • ArduinoJson   by Benoit Blanchon
 *       (WiFi & HTTPClient are built-in for ESP32)
 *  4. Board: "ESP32 Dev Module"    Upload speed: 921600
 *
 * ── Wiring ──────────────────────────────────────────────────
 *  LDR Top-Left      → GPIO 34 (ADC1_CH6)  + 10 kΩ pull-down
 *  LDR Top-Right     → GPIO 35 (ADC1_CH7)  + 10 kΩ pull-down
 *  LDR Bottom-Left   → GPIO 32 (ADC1_CH4)  + 10 kΩ pull-down
 *  LDR Bottom-Right  → GPIO 33 (ADC1_CH5)  + 10 kΩ pull-down
 *  Servo Azimuth  X  → GPIO 18 (PWM)
 *  Servo Elevation Y → GPIO 19 (PWM)
 *  Voltage divider   → GPIO 36 (ADC1_CH0)  [optional]
 *  Current sensor    → GPIO 39 (ADC1_CH3)  [optional, ACS712]
 * ============================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>

// ════════════════════════════════════════════════════════════
//  ★  CHANGE THESE THREE LINES  ★
// ════════════════════════════════════════════════════════════
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
// Your PC's local IP — run `ipconfig` in cmd to find it
// Example: "192.168.1.105"   NOT "localhost"
const char* SERVER_IP     = "192.168.1.100";
// ════════════════════════════════════════════════════════════

// Derived URL — no need to change
String HTTP_URL;   // set in setup()

// ── Hardware Pins ─────────────────────────────────────────────
const int PIN_LDR_TL  = 34;
const int PIN_LDR_TR  = 35;
const int PIN_LDR_BL  = 32;
const int PIN_LDR_BR  = 33;
const int PIN_SERVO_X = 18;   // Azimuth
const int PIN_SERVO_Y = 19;   // Elevation
const int PIN_VOLTAGE = 36;
const int PIN_CURRENT = 39;

// ── Servo Parameters ──────────────────────────────────────────
const int SERVO_MIN   = 0;
const int SERVO_MAX   = 180;
int angleX            = 90;
int angleY            = 90;

// ── Tracking Parameters ───────────────────────────────────────
const int   DEADZONE      = 80;    // ADC units — prevents servo hunting
const int   SERVO_STEP    = 2;     // degrees per tracking tick
const float EMA_ALPHA     = 0.3f;  // smoothing factor for ADC reads

// ── Timings ───────────────────────────────────────────────────
const unsigned long SEND_INTERVAL_MS     = 2000;   // POST every 2 s
const unsigned long TRACKING_INTERVAL_MS = 100;    // LDR tick every 100 ms
const unsigned long WIFI_TIMEOUT_MS      = 15000;

// ── State ─────────────────────────────────────────────────────
Servo servoX, servoY;

float ldrTL = 0, ldrTR = 0, ldrBL = 0, ldrBR = 0;
float rawVoltage = 0, rawCurrent = 0;

String currentMode = "auto";   // "auto" | "manual" | "ai"
int    targetX     = 90;
int    targetY     = 90;

bool wifiOK = false;

unsigned long lastSendMs     = 0;
unsigned long lastTrackingMs = 0;

// ─────────────────────────────────────────────────────────────
//  ADC: Exponential Moving Average
// ─────────────────────────────────────────────────────────────
float emaRead(int pin, float prev) {
  return EMA_ALPHA * analogRead(pin) + (1.0f - EMA_ALPHA) * prev;
}

// ─────────────────────────────────────────────────────────────
//  Read all sensors
// ─────────────────────────────────────────────────────────────
void readSensors() {
  ldrTL = emaRead(PIN_LDR_TL, ldrTL);
  ldrTR = emaRead(PIN_LDR_TR, ldrTR);
  ldrBL = emaRead(PIN_LDR_BL, ldrBL);
  ldrBR = emaRead(PIN_LDR_BR, ldrBR);

  // Voltage divider (10 kΩ / 10 kΩ → max ~6.6 V; adjust multiplier for your ratio)
  rawVoltage = (analogRead(PIN_VOLTAGE) / 4095.0f) * 3.3f * 2.0f;

  // ACS712-5A: sensitivity = 0.185 V/A, mid-point = 1.65 V
  float vI   = (analogRead(PIN_CURRENT) / 4095.0f) * 3.3f;
  rawCurrent = max(0.0f, ((vI - 1.65f) / 0.185f) * 1000.0f);  // mA
}

// ─────────────────────────────────────────────────────────────
//  LDR-based quadrant tracking (deadzone prevents hunting)
// ─────────────────────────────────────────────────────────────
void trackLDR() {
  // Horizontal (azimuth): left brighter → move left
  float hDelta = (ldrTL + ldrBL) - (ldrTR + ldrBR);
  if (abs(hDelta) > DEADZONE) {
    angleX = constrain(angleX + (hDelta > 0 ? -SERVO_STEP : SERVO_STEP),
                       SERVO_MIN, SERVO_MAX);
    servoX.write(angleX);
  }

  // Vertical (elevation): top brighter → move up
  float vDelta = (ldrTL + ldrTR) - (ldrBL + ldrBR);
  if (abs(vDelta) > DEADZONE) {
    angleY = constrain(angleY + (vDelta > 0 ? SERVO_STEP : -SERVO_STEP),
                       SERVO_MIN, SERVO_MAX);
    servoY.write(angleY);
  }
}

// ─────────────────────────────────────────────────────────────
//  Build JSON payload for the server
// ─────────────────────────────────────────────────────────────
String buildPayload() {
  StaticJsonDocument<512> doc;
  doc["azimuth"]   = angleX;
  doc["elevation"] = angleY;
  doc["voltage"]   = round(rawVoltage * 100) / 100.0f;
  doc["current"]   = round(rawCurrent);
  doc["mode"]      = currentMode;
  doc["timestamp"] = millis();   // milliseconds since boot (no RTC)

  JsonObject ldr     = doc.createNestedObject("ldr");
  ldr["topLeft"]     = (int)ldrTL;
  ldr["topRight"]    = (int)ldrTR;
  ldr["bottomLeft"]  = (int)ldrBL;
  ldr["bottomRight"] = (int)ldrBR;

  String out;
  serializeJson(doc, out);
  return out;
}

// ─────────────────────────────────────────────────────────────
//  Parse command that server sends back in the HTTP response
//  Response shape: { "ok": true, "command": { "mode":"..", "servoX":90, "servoY":45 } }
// ─────────────────────────────────────────────────────────────
void handleCommand(const String& resp) {
  StaticJsonDocument<256> doc;
  if (deserializeJson(doc, resp)) return;

  JsonObject cmd = doc["command"];
  if (!cmd) return;

  if (cmd.containsKey("mode")) {
    currentMode = cmd["mode"].as<String>();
    Serial.printf("[CMD] Mode → %s\n", currentMode.c_str());
  }

  if (cmd.containsKey("servoX") && cmd.containsKey("servoY")) {
    targetX = constrain((int)cmd["servoX"], SERVO_MIN, SERVO_MAX);
    targetY = constrain((int)cmd["servoY"], SERVO_MIN, SERVO_MAX);
    Serial.printf("[CMD] Target → X:%d° Y:%d°\n", targetX, targetY);
  }
}

// ─────────────────────────────────────────────────────────────
//  POST telemetry → server, handle response
// ─────────────────────────────────────────────────────────────
void sendTelemetry() {
  if (!wifiOK) return;

  HTTPClient http;
  http.begin(HTTP_URL);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(4000);   // 4 s timeout

  String payload = buildPayload();
  Serial.printf("[HTTP] POST → %s\n", payload.c_str());

  int code = http.POST(payload);

  if (code == HTTP_CODE_OK) {
    String resp = http.getString();
    Serial.printf("[HTTP] 200 OK ← %s\n", resp.c_str());
    handleCommand(resp);
  } else {
    Serial.printf("[HTTP] Error: %d\n", code);
  }

  http.end();
}

// ─────────────────────────────────────────────────────────────
//  WiFi connection (blocking, up to WIFI_TIMEOUT_MS)
// ─────────────────────────────────────────────────────────────
void connectWiFi() {
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < WIFI_TIMEOUT_MS) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    wifiOK = true;
    Serial.printf("\n[WiFi] Connected! ESP32 IP: %s\n", WiFi.localIP().toString().c_str());
    Serial.printf("[WiFi] Server URL: %s\n", HTTP_URL.c_str());
  } else {
    wifiOK = false;
    Serial.println("\n[WiFi] FAILED — running in standalone LDR mode");
  }
}

// ─────────────────────────────────────────────────────────────
//  Setup
// ─────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(500);

  HTTP_URL = String("http://") + SERVER_IP + ":5000/api/v1/esp32/data";

  Serial.println("\n========================================");
  Serial.println("  Solar Tracker ESP32 — HTTP Only Mode");
  Serial.println("========================================");
  Serial.printf("  Server: %s\n\n", HTTP_URL.c_str());

  // ADC full-range (0–3.3 V)
  analogSetAttenuation(ADC_11db);

  // Servos
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  servoX.setPeriodHertz(50);
  servoY.setPeriodHertz(50);
  servoX.attach(PIN_SERVO_X, 500, 2500);
  servoY.attach(PIN_SERVO_Y, 500, 2500);
  servoX.write(angleX);
  servoY.write(angleY);
  Serial.printf("[Servo] Init at X:%d° Y:%d°\n", angleX, angleY);

  // Prime EMA buffer
  for (int i = 0; i < 20; i++) { readSensors(); delay(10); }

  connectWiFi();
}

// ─────────────────────────────────────────────────────────────
//  Loop
// ─────────────────────────────────────────────────────────────
void loop() {
  unsigned long now = millis();

  // WiFi watchdog — reconnect if dropped
  if (WiFi.status() != WL_CONNECTED) {
    if (wifiOK) {
      wifiOK = false;
      Serial.println("[WiFi] Lost. Standalone LDR mode active.");
    }
    static unsigned long lastRetry = 0;
    if (now - lastRetry > 30000) {
      lastRetry = now;
      connectWiFi();
    }
  } else {
    wifiOK = true;
  }

  // Sensor reads (every loop iteration for accurate EMA)
  readSensors();

  // ── Tracking tick ─────────────────────────────────────────
  if (now - lastTrackingMs >= TRACKING_INTERVAL_MS) {
    lastTrackingMs = now;

    if (currentMode == "auto" || !wifiOK) {
      // LDR-based sun tracking
      trackLDR();

    } else if (currentMode == "manual" || currentMode == "ai") {
      // Smoothly move toward server-commanded target (1°/tick)
      if (angleX != targetX) {
        angleX += (targetX > angleX) ? 1 : -1;
        servoX.write(angleX);
      }
      if (angleY != targetY) {
        angleY += (targetY > angleY) ? 1 : -1;
        servoY.write(angleY);
      }
    }
  }

  // ── HTTP POST tick ────────────────────────────────────────
  if (now - lastSendMs >= SEND_INTERVAL_MS) {
    lastSendMs = now;
    sendTelemetry();   // no-op when wifiOK == false
  }

  delay(1);   // yield to WiFi stack
}

// ── END OF FILE ───────────────────────────────────────────────
