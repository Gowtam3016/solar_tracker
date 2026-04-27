# 🌞 SolarTrack Pro — ESP32 Dual-Axis Solar Tracker Suite

A full-stack IoT monitoring and control system for a dual-axis solar tracker powered by an ESP32. Includes real-time dashboard, historical analytics, ML angle prediction, and complete firmware.

---

## 📁 Project Structure

```
solar-tracker/
├── frontend/           # React (Vite + Tailwind) dashboard
│   ├── src/
│   │   ├── App.jsx                    # Root: sidebar nav + router
│   │   ├── context/SocketContext.jsx  # Socket.io real-time context
│   │   └── pages/
│   │       ├── Dashboard.jsx          # Realtime view
│   │       ├── HistoricalView.jsx     # Analytics + date picker
│   │       └── MLOptimizer.jsx        # ML prediction interface
│   ├── tailwind.config.js
│   ├── vite.config.js
│   └── package.json
│
├── backend/            # Node.js Express + Socket.io + MongoDB
│   ├── server.js       # Main server: REST API + WebSocket hub
│   ├── schema.js       # Mongoose Telemetry model (time-series)
│   ├── .env            # Environment config
│   └── package.json
│
├── ml/                 # Python FastAPI ML microservice
│   ├── predictor.py    # Random Forest model + /predict endpoint
│   └── requirements.txt
│
└── firmware/
    └── SolarTracker_ESP32.ino   # Complete ESP32 firmware
```

---

## ⚡ Quick Start

### 1. Backend

```bash
cd backend
npm install
# Edit .env → set MONGO_URI and ML_URL
npm run dev
# Server starts on http://localhost:5000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
# Dashboard at http://localhost:5173
```

### 3. ML Microservice

```bash
cd ml
pip install -r requirements.txt
uvicorn predictor:app --host 0.0.0.0 --port 8000 --reload
# API docs at http://localhost:8000/docs
```

### 4. ESP32 Firmware

1. Install Arduino libraries: `ESP32Servo`, `ArduinoJson`, `WebSockets`
2. Open `firmware/SolarTracker_ESP32.ino` in Arduino IDE
3. Set `WIFI_SSID`, `WIFI_PASSWORD`, and your server IP (`WS_HOST`)
4. Flash to ESP32

---

## 🔌 Hardware Wiring

| Component          | ESP32 GPIO |
|--------------------|-----------|
| LDR Top-Left       | GPIO 34   |
| LDR Top-Right      | GPIO 35   |
| LDR Bottom-Left    | GPIO 32   |
| LDR Bottom-Right   | GPIO 33   |
| Servo Azimuth X    | GPIO 18   |
| Servo Elevation Y  | GPIO 19   |
| Voltage Divider    | GPIO 36   |
| Current Sensor     | GPIO 39   |

---

## 🌐 API Reference

| Method | Endpoint                  | Description                          |
|--------|---------------------------|--------------------------------------|
| `GET`  | `/api/v1/telemetry`       | Historical telemetry (with date range) |
| `GET`  | `/api/v1/stats`           | Aggregated energy & power stats      |
| `GET`  | `/api/v1/logs`            | System health event log              |
| `POST` | `/api/v1/control`         | Set mode & servo commands            |
| `POST` | `/api/v1/predict`         | ML prediction proxy → FastAPI        |
| `POST` | `/api/v1/esp32/data`      | ESP32 HTTP fallback telemetry push   |
| `GET`  | `/health`                 | Server health check                  |

### ML Microservice (port 8000)

| Method | Endpoint   | Description              |
|--------|------------|--------------------------|
| `POST` | `/predict` | Predict servo angles     |
| `POST` | `/train`   | Retrain model with data  |
| `GET`  | `/health`  | Service health & status  |

---

## 📡 Socket.IO Events

| Direction       | Event            | Payload                                    |
|-----------------|------------------|--------------------------------------------|
| Server → Client | `telemetry`      | `{ azimuth, elevation, ldr, voltage, ... }` |
| Server → Client | `mode_change`    | `{ mode: 'auto'|'manual'|'ai' }`           |
| Server → Client | `servo_command`  | `{ servoX, servoY }`                       |
| Client → Server | `set_mode`       | `{ mode }`                                 |
| Client → Server | `manual_control` | `{ servoX, servoY }`                       |
| ESP32 → Server  | `esp32_data`     | Full telemetry JSON                        |

---

## 🧠 ML Model

- **Algorithm:** Random Forest Regressor (Multi-Output) via scikit-learn
- **Input features:** `[LDR_avg, TimeOfDay, SeasonalAngle, Lat, Lon]`
- **Output:** `[ServoX°, ServoY°]` — optimal dual-axis positions
- **Bootstrap training:** Auto-trains on synthetic solar geometry data if no model file found
- **Fallback:** Solar position equations if ML service is offline

---

## 🔧 ESP32 Firmware Features

- **EMA Smoothing:** Exponential moving average on all 4 ADC channels
- **Deadzone Hysteresis:** Prevents servo hunting when LDR delta < 80 ADC units
- **Smooth Movement:** Incremental servo stepping (2°/cycle at 100ms)
- **Communication:** Socket.IO WebSocket (primary) + HTTP POST (fallback)
- **Offline Failsafe:** Reverts to local LDR tracking if server is unreachable
- **WiFi Watchdog:** Auto-reconnects every 30s on connection loss
- **MQTT Support:** Commented variant included — set `USE_MQTT=1`
- **TLS Support:** Set `USE_TLS=1` for WSS/HTTPS connections

---

## 📊 Dashboard Pages

| Page | Features |
|------|----------|
| **Realtime View** | SVG angle gauges, 4-quadrant LDR heatmap, power stats, mode toggle (Auto/Manual/AI), live power area chart |
| **Historical** | Date-range picker, energy summary cards, power/voltage area chart, LDR efficiency scatter plot, servo tracking lines, health log |
| **ML Optimizer** | LDR + location inputs, /predict call, confidence bar, servo preview bars, model architecture info |

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, Vite, Tailwind CSS, Recharts, Socket.io-client, Lucide React |
| Backend | Node.js, Express 4, Socket.IO 4, Mongoose 8 |
| Database | MongoDB (time-series optimized with compound + TTL indexes) |
| ML | Python, FastAPI, scikit-learn, NumPy |
| Firmware | C++/Arduino, ESP32Servo, ArduinoJson, arduinoWebSockets |
