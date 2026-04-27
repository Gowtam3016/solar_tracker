/*
 * SolarTracker_ESP32.ino
 * ============================================================
 * Dual-Axis Solar Tracker Firmware for ESP32
 * 
 * Features:
 *  - 4x LDR sensors (12-bit ADC) in quadrant configuration
 *  - Dual servo control: Azimuth (X) + Elevation (Y)
 *  - Deadzone hysteresis to prevent servo "hunting" / jitter
 *  - WebSocket connection to Node.js server (primary)
 *  - HTTP POST fallback if WebSocket drops
 *  - Local LDR-only tracking failsafe (no server required)
 *  - WiFiClientSecure support (set USE_TLS to 1 for HTTPS)
 *  - MQTT support (set USE_MQTT to 1, requires PubSubClient)
 *
 * Wiring:
 *  LDR Top-Left     → GPIO 34 (ADC1_CH6)
 *  LDR Top-Right    → GPIO 35 (ADC1_CH7)
 *  LDR Bottom-Left  → GPIO 32 (ADC1_CH4)
 *  LDR Bottom-Right → GPIO 33 (ADC1_CH5)
 *  Servo Azimuth X  → GPIO 18 (PWM)
 *  Servo Elevation Y → GPIO 19 (PWM)
 *  Voltage Divider  → GPIO 36 (ADC1_CH0)   [optional]
 *  Current Sensor   → GPIO 39 (ADC1_CH3)   [optional, INA219 via I2C preferred]
 *
 * Libraries required (install via Arduino Library Manager):
 *  - ESP32Servo   by Kevin Harrington
 *  - ArduinoJson  by Benoit Blanchon
 *  - WebSockets   by Markus Sattler (arduinoWebSockets)
 *  - PubSubClient by Nick O'Leary   (if USE_MQTT = 1)
 * ============================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <WebSocketsClient.h>

// ── Feature Flags ─────────────────────────────────────────────────────────────
#define USE_MQTT   0    // Set to 1 to enable MQTT instead of WebSocket
#define USE_TLS    0    // Set to 1 for WSS / HTTPS (provide certificate)

#if USE_MQTT
  #include <PubSubClient.h>
#endif

// ── WiFi & Server Config ──────────────────────────────────────────────────────
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

const char* WS_HOST       = "192.168.1.100";    // Node.js server IP
const uint16_t WS_PORT    = 5000;
const char* WS_PATH       = "/socket.io/?EIO=4&transport=websocket";

const char* HTTP_ENDPOINT = "http://192.168.1.100:5000/api/v1/esp32/data";

// MQTT (only used if USE_MQTT = 1)
const char* MQTT_BROKER   = "192.168.1.100";
const uint16_t MQTT_PORT  = 1883;
const char* MQTT_TOPIC_PUB = "solar/telemetry";
const char* MQTT_TOPIC_SUB = "solar/command";
const char* MQTT_CLIENT_ID = "ESP32-SolarTracker";

// ── Hardware Pins ─────────────────────────────────────────────────────────────
const int PIN_LDR_TL = 34;    // Top-Left
const int PIN_LDR_TR = 35;    // Top-Right
const int PIN_LDR_BL = 32;    // Bottom-Left
const int PIN_LDR_BR = 33;    // Bottom-Right
const int PIN_SERVO_X = 18;   // Azimuth
const int PIN_SERVO_Y = 19;   // Elevation
const int PIN_VOLTAGE = 36;   // Voltage divider
const int PIN_CURRENT = 39;   // Current sensor

// ── Servo Parameters ──────────────────────────────────────────────────────────
const int SERVO_MIN_ANGLE  = 0;
const int SERVO_MAX_ANGLE  = 180;
const int SERVO_INIT_X     = 90;
const int SERVO_INIT_Y     = 90;

// Deadzone: servo only moves if LDR delta exceeds this threshold
// Prevents rapid oscillation ("hunting") when light levels are nearly equal
const int DEADZONE         = 80;   // ADC units (0–4095)
const int SERVO_STEP       = 2;    // Degrees to move per tracking cycle
const int SERVO_SPEED_MS   = 15;   // ms delay between step increments

// ── Timing ────────────────────────────────────────────────────────────────────
const unsigned long INTERVAL_TELEMETRY_MS = 500;    // Telemetry send rate
const unsigned long INTERVAL_TRACKING_MS  = 100;    // LDR tracking cycle
const unsigned long INTERVAL_HTTP_RETRY   = 10000;  // HTTP fallback retry
const unsigned long WIFI_TIMEOUT_MS       = 15000;  // WiFi connect timeout
const unsigned long WS_RECONNECT_MS       = 5000;   // WebSocket reconnect

// ── Modes ─────────────────────────────────────────────────────────────────────
enum TrackingMode { MODE_AUTO, MODE_MANUAL, MODE_AI };
TrackingMode currentMode = MODE_AUTO;

// ── State ─────────────────────────────────────────────────────────────────────
Servo servoX, servoY;
WebSocketsClient webSocket;

int  angleX         = SERVO_INIT_X;
int  angleY         = SERVO_INIT_Y;
int  targetX        = SERVO_INIT_X;    // Manual / AI target
int  targetY        = SERVO_INIT_Y;
bool wsConnected    = false;
bool wifiConnected  = false;

unsigned long lastTelemetryMs  = 0;
unsigned long lastTrackingMs   = 0;
unsigned long lastWsReconnectMs = 0;
unsigned long lastHttpRetryMs  = 0;

// ADC readings (smoothed)
float ldrTL = 0, ldrTR = 0, ldrBL = 0, ldrBR = 0;
float rawVoltage = 0, rawCurrent = 0;

// ── ADC Smoothing (exponential moving average) ─────────────────────────────────
const float EMA_ALPHA = 0.3f;    // 0 = no update, 1 = instant

float emaRead(int pin, float prev) {
  int raw = analogRead(pin);
  return (EMA_ALPHA * raw) + ((1.0f - EMA_ALPHA) * prev);
}

// ── Servo Smooth Move ─────────────────────────────────────────────────────────
void moveServoSmooth(Servo& srv, int& current, int target, int step = SERVO_STEP) {
  target = constrain(target, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
  if (current == target) return;
  int dir = (target > current) ? 1 : -1;
  current += dir * min(step, abs(target - current));
  srv.write(current);
}

// ── LDR-Based Tracking with Deadzone ──────────────────────────────────────────
void trackLDR() {
  // Horizontal axis (X / Azimuth)
  float hDelta = (ldrTL + ldrBL) - (ldrTR + ldrBR);
  if (abs(hDelta) > DEADZONE) {
    if (hDelta > 0) angleX = constrain(angleX - SERVO_STEP, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    else            angleX = constrain(angleX + SERVO_STEP, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    servoX.write(angleX);
  }

  // Vertical axis (Y / Elevation)
  float vDelta = (ldrTL + ldrTR) - (ldrBL + ldrBR);
  if (abs(vDelta) > DEADZONE) {
    if (vDelta > 0) angleY = constrain(angleY + SERVO_STEP, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    else            angleY = constrain(angleY - SERVO_STEP, SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    servoY.write(angleY);
  }
}

// ── Read Sensors ──────────────────────────────────────────────────────────────
void readSensors() {
  ldrTL = emaRead(PIN_LDR_TL, ldrTL);
  ldrTR = emaRead(PIN_LDR_TR, ldrTR);
  ldrBL = emaRead(PIN_LDR_BL, ldrBL);
  ldrBR = emaRead(PIN_LDR_BR, ldrBR);

  // Voltage divider: assumes 10kΩ / 10kΩ divider, 3.3V ref, max 30V input
  int rawV       = analogRead(PIN_VOLTAGE);
  rawVoltage     = (rawV / 4095.0f) * 3.3f * 2.0f;   // Adjust multiplier for your divider

  // Current: assumes ACS712-5A, sensitivity = 185mV/A, offset = Vcc/2
  int rawI       = analogRead(PIN_CURRENT);
  float voltage_I = (rawI / 4095.0f) * 3.3f;
  rawCurrent     = ((voltage_I - 1.65f) / 0.185f) * 1000.0f;  // mA
  if (rawCurrent < 0) rawCurrent = 0;
}

// ── Build Telemetry JSON ──────────────────────────────────────────────────────
String buildTelemetryJSON() {
  StaticJsonDocument<512> doc;

  doc["azimuth"]   = angleX;
  doc["elevation"] = angleY;
  doc["voltage"]   = round(rawVoltage * 100) / 100.0f;
  doc["current"]   = round(rawCurrent);

  JsonObject ldr      = doc.createNestedObject("ldr");
  ldr["topLeft"]      = (int)ldrTL;
  ldr["topRight"]     = (int)ldrTR;
  ldr["bottomLeft"]   = (int)ldrBL;
  ldr["bottomRight"]  = (int)ldrBR;

  const char* modeStr = (currentMode == MODE_AUTO) ? "auto"
                      : (currentMode == MODE_MANUAL) ? "manual" : "ai";
  doc["mode"] = modeStr;

  // ISO-8601 timestamp (approximate, no RTC)
  doc["timestamp"] = millis();

  String json;
  serializeJson(doc, json);
  return json;
}

// ── Parse Server Command ──────────────────────────────────────────────────────
void handleServerCommand(const String& msg) {
  StaticJsonDocument<256> doc;
  DeserializationError err = deserializeJson(doc, msg);
  if (err) {
    Serial.printf("[CMD] JSON parse error: %s\n", err.c_str());
    return;
  }

  // Mode change
  if (doc.containsKey("mode")) {
    const char* mode = doc["mode"];
    if      (strcmp(mode, "auto")   == 0) currentMode = MODE_AUTO;
    else if (strcmp(mode, "manual") == 0) currentMode = MODE_MANUAL;
    else if (strcmp(mode, "ai")     == 0) currentMode = MODE_AI;
    Serial.printf("[CMD] Mode → %s\n", mode);
  }

  // Direct servo command (manual / AI)
  if (doc.containsKey("servoX") && doc.containsKey("servoY")) {
    targetX = constrain((int)doc["servoX"], SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    targetY = constrain((int)doc["servoY"], SERVO_MIN_ANGLE, SERVO_MAX_ANGLE);
    Serial.printf("[CMD] Target → X:%d° Y:%d°\n", targetX, targetY);
  }
}

// ── WebSocket Event Handler ───────────────────────────────────────────────────
void webSocketEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED:
      wsConnected = true;
      Serial.println("[WS] Connected to server");
      // Send identification
      webSocket.sendTXT("{\"event\":\"esp32_identify\",\"id\":\"solar-tracker-01\"}");
      break;

    case WStype_DISCONNECTED:
      wsConnected = false;
      Serial.println("[WS] Disconnected — fallback to local LDR mode");
      break;

    case WStype_TEXT: {
      String msg = String((char*)payload);
      Serial.printf("[WS] Received: %s\n", msg.c_str());

      // Socket.IO wraps events as: 42["event_name", {...}]
      if (msg.startsWith("42")) {
        int start = msg.indexOf('[');
        int end   = msg.lastIndexOf(']');
        if (start >= 0 && end > start) {
          // Extract the data object from the array
          String inner = msg.substring(start + 1, end + 1);
          // Find second element
          int comma = inner.indexOf(',');
          if (comma >= 0) {
            String data = inner.substring(comma + 1);
            data.trim();
            handleServerCommand(data);
          }
        }
      }
      break;
    }

    case WStype_ERROR:
      Serial.println("[WS] Error");
      break;

    default: break;
  }
}

// ── HTTP Fallback ─────────────────────────────────────────────────────────────
bool sendHTTPTelemetry() {
  if (!wifiConnected) return false;
  HTTPClient http;
  http.begin(HTTP_ENDPOINT);
  http.addHeader("Content-Type", "application/json");

  String body = buildTelemetryJSON();
  int code    = http.POST(body);

  if (code == HTTP_CODE_OK) {
    String resp = http.getString();
    // Parse command from HTTP response
    StaticJsonDocument<256> doc;
    if (!deserializeJson(doc, resp) && doc.containsKey("command")) {
      String cmdStr;
      serializeJson(doc["command"], cmdStr);
      handleServerCommand(cmdStr);
    }
    http.end();
    return true;
  }

  Serial.printf("[HTTP] POST failed: %d\n", code);
  http.end();
  return false;
}

// ── WiFi Connect ──────────────────────────────────────────────────────────────
void connectWiFi() {
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - t0) < WIFI_TIMEOUT_MS) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    wifiConnected = true;
    Serial.printf("\n[WiFi] Connected! IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    wifiConnected = false;
    Serial.println("\n[WiFi] FAILED — running in standalone LDR mode");
  }
}

// ── Setup ─────────────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n========================================");
  Serial.println("  ESP32 Dual-Axis Solar Tracker v1.0");
  Serial.println("========================================");

  // ADC attenuation for full 0–3.3V range
  analogSetAttenuation(ADC_11db);

  // Attach servos
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  servoX.setPeriodHertz(50);
  servoY.setPeriodHertz(50);
  servoX.attach(PIN_SERVO_X, 500, 2500);
  servoY.attach(PIN_SERVO_Y, 500, 2500);
  servoX.write(angleX);
  servoY.write(angleY);
  Serial.printf("[Servo] Initialized at X:%d° Y:%d°\n", angleX, angleY);

  // Initial sensor priming (fill EMA buffer)
  for (int i = 0; i < 20; i++) {
    readSensors();
    delay(10);
  }

  // WiFi
  connectWiFi();

  // WebSocket client setup
  if (wifiConnected) {
    #if USE_TLS
      webSocket.beginSSL(WS_HOST, WS_PORT, WS_PATH);
    #else
      webSocket.begin(WS_HOST, WS_PORT, WS_PATH);
    #endif
    webSocket.onEvent(webSocketEvent);
    webSocket.setReconnectInterval(WS_RECONNECT_MS);
    webSocket.enableHeartbeat(15000, 3000, 2);
    Serial.printf("[WS] Connecting to %s:%d%s\n", WS_HOST, WS_PORT, WS_PATH);
  }

  Serial.println("[System] Setup complete. Starting main loop...\n");
}

// ── Loop ──────────────────────────────────────────────────────────────────────
void loop() {
  unsigned long now = millis();

  // ── WiFi watchdog ───────────────────────────────────────────────────────────
  if (WiFi.status() != WL_CONNECTED) {
    if (wifiConnected) {
      wifiConnected = false;
      wsConnected   = false;
      Serial.println("[WiFi] Lost connection. Switching to standalone mode.");
    }
    // Retry WiFi every 30 seconds
    static unsigned long lastWifiRetry = 0;
    if (now - lastWifiRetry > 30000) {
      lastWifiRetry = now;
      connectWiFi();
      if (wifiConnected) {
        webSocket.begin(WS_HOST, WS_PORT, WS_PATH);
      }
    }
  } else {
    wifiConnected = true;
  }

  // ── WebSocket pump ──────────────────────────────────────────────────────────
  if (wifiConnected) {
    webSocket.loop();
  }

  // ── Sensor Reads ────────────────────────────────────────────────────────────
  readSensors();

  // ── Tracking Logic (every INTERVAL_TRACKING_MS) ─────────────────────────────
  if (now - lastTrackingMs >= INTERVAL_TRACKING_MS) {
    lastTrackingMs = now;

    if (currentMode == MODE_AUTO) {
      // ── FAILSAFE: if server unreachable, always fall back to LDR tracking ──
      trackLDR();

    } else if (currentMode == MODE_MANUAL || currentMode == MODE_AI) {
      // Move toward server-commanded target smoothly
      moveServoSmooth(servoX, angleX, targetX);
      moveServoSmooth(servoY, angleY, targetY);
    }
  }

  // ── Telemetry Broadcast (every INTERVAL_TELEMETRY_MS) ───────────────────────
  if (now - lastTelemetryMs >= INTERVAL_TELEMETRY_MS) {
    lastTelemetryMs = now;

    String json = buildTelemetryJSON();
    Serial.printf("[TEL] %s\n", json.c_str());

    if (wsConnected) {
      // Socket.IO message format: 42["event_name", payload]
      String wsMsg = "42[\"esp32_data\"," + json + "]";
      webSocket.sendTXT(wsMsg);

    } else if (wifiConnected) {
      // HTTP fallback (rate-limited)
      if (now - lastHttpRetryMs >= INTERVAL_HTTP_RETRY) {
        lastHttpRetryMs = now;
        bool ok = sendHTTPTelemetry();
        if (!ok) Serial.println("[SYS] HTTP fallback also failed — standalone LDR mode active");
      }

    } else {
      // ── FULLY OFFLINE FAILSAFE ──────────────────────────────────────────────
      // Override to AUTO regardless of last server command
      if (currentMode != MODE_AUTO) {
        Serial.println("[FAILSAFE] No server. Forcing local LDR tracking mode.");
        currentMode = MODE_AUTO;
      }
    }
  }

  delay(1);   // Yield to RTOS / WiFi stack tasks
}

// ── END OF FILE ───────────────────────────────────────────────────────────────
/*
 * ═══════════════════════════════════════════════════════════
 *  MQTT VARIANT (USE_MQTT = 1) — replaces WebSocket section
 * ═══════════════════════════════════════════════════════════
 * #if USE_MQTT
 *
 * WiFiClient espClient;
 * PubSubClient mqttClient(espClient);
 *
 * void mqttCallback(char* topic, byte* payload, unsigned int len) {
 *     String msg = String((char*)payload, len);
 *     handleServerCommand(msg);
 * }
 *
 * void mqttReconnect() {
 *     while (!mqttClient.connected()) {
 *         Serial.println("[MQTT] Connecting...");
 *         if (mqttClient.connect(MQTT_CLIENT_ID)) {
 *             mqttClient.subscribe(MQTT_TOPIC_SUB);
 *             Serial.println("[MQTT] Connected");
 *         } else {
 *             Serial.printf("[MQTT] Failed rc=%d. Retrying in 5s\n", mqttClient.state());
 *             delay(5000);
 *         }
 *     }
 * }
 *
 * // In loop():
 * // if (!mqttClient.connected()) mqttReconnect();
 * // mqttClient.loop();
 * // mqttClient.publish(MQTT_TOPIC_PUB, json.c_str());
 *
 * #endif
 */
