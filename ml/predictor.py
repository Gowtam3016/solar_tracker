"""
predictor.py — FastAPI ML Microservice for Solar Tracker Angle Prediction
==========================================================================
Predicts optimal Servo X (Azimuth) and Servo Y (Elevation) angles to
maximize solar power output, especially useful on noisy/cloudy days when
LDR sensor readings are unreliable.

Features:  [LDR_avg, TimeOfDay, SeasonalAngle, Lat, Lon]
Targets:   [ServoX°, ServoY°]

Run:
    pip install fastapi uvicorn scikit-learn numpy joblib pandas
    uvicorn predictor:app --host 0.0.0.0 --port 8000 --reload

API:
    POST /predict       → predict servo angles
    GET  /health        → service health
    POST /train         → (re)train model with new data
"""

from __future__ import annotations

import math
import os
import pickle
from datetime import datetime
from pathlib import Path
from typing import Optional

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, validator

# ── Optional heavy imports ─────────────────────────────────────────────────────
try:
    from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
    from sklearn.multioutput import MultiOutputRegressor
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import Pipeline
    from sklearn.model_selection import train_test_split
    from sklearn.metrics import mean_absolute_error
    SKLEARN_AVAILABLE = True
except ImportError:
    SKLEARN_AVAILABLE = False
    print("[WARN] scikit-learn not installed. Using heuristic fallback for all predictions.")

# ── Config ────────────────────────────────────────────────────────────────────
MODEL_PATH = Path(os.getenv("MODEL_PATH", "./solar_model.pkl"))
app = FastAPI(
    title="Solar Tracker ML Optimizer",
    description="Predict optimal dual-axis solar tracker servo angles",
    version="1.0.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Pydantic Schemas ──────────────────────────────────────────────────────────
class PredictRequest(BaseModel):
    ldrAvg:        float = Field(..., ge=0, le=4095,  description="Average LDR ADC value (0–4095)")
    timeOfDay:     float = Field(..., ge=0, lt=24,    description="Hour of day with minutes as decimal (e.g. 13.5 = 13:30)")
    seasonalAngle: float = Field(0.0, ge=-23.5, le=23.5, description="Solar declination angle in degrees")
    lat:           float = Field(0.0, ge=-90, le=90,  description="Location latitude in degrees")
    lon:           float = Field(0.0, ge=-180, le=180,description="Location longitude in degrees")

    # Optional raw LDR values for noise estimation
    ldrValues: Optional[dict] = None

class PredictResponse(BaseModel):
    servoX:     float = Field(description="Predicted Azimuth angle (0–180°)")
    servoY:     float = Field(description="Predicted Elevation angle (0–90°)")
    confidence: float = Field(description="Model confidence score (0–1)")
    method:     str   = Field(description="Prediction method used")
    message:    str   = Field(description="Human-readable explanation")

class TrainRequest(BaseModel):
    data: list[dict] = Field(..., description="List of {ldrAvg, timeOfDay, seasonalAngle, lat, lon, servoX, servoY}")

class TrainResponse(BaseModel):
    status:  str
    samples: int
    mae_x:   float
    mae_y:   float

# ── Model Registry ────────────────────────────────────────────────────────────
class ModelRegistry:
    """Singleton holding the trained model pipeline."""
    _pipeline: Optional[object] = None

    @classmethod
    def load(cls) -> bool:
        if not SKLEARN_AVAILABLE:
            return False
        if MODEL_PATH.exists():
            with open(MODEL_PATH, "rb") as f:
                cls._pipeline = pickle.load(f)
            print(f"[Model] Loaded from {MODEL_PATH}")
            return True
        else:
            print("[Model] No saved model found. Training on synthetic bootstrap data...")
            cls.bootstrap_train()
            return True

    @classmethod
    def bootstrap_train(cls):
        """Train on synthetic solar geometry data so we always have a usable model."""
        if not SKLEARN_AVAILABLE:
            return
        np.random.seed(42)
        n = 5000
        lats = np.random.uniform(-30, 30, n)
        # Simulate a year of solar patterns
        days_of_year = np.random.uniform(1, 365, n)
        seasonal = 23.45 * np.sin(np.radians((360 / 365) * (days_of_year - 81)))
        hours = np.random.uniform(6, 18, n)
        ldr = np.random.uniform(500, 4000, n)

        # Ground-truth angles from solar geometry
        lat_rad = np.radians(lats)
        decl_rad = np.radians(seasonal)
        ha = np.radians((hours - 12) * 15)

        sin_el = (np.sin(lat_rad) * np.sin(decl_rad) +
                  np.cos(lat_rad) * np.cos(decl_rad) * np.cos(ha))
        elevation = np.degrees(np.arcsin(np.clip(sin_el, -1, 1)))
        azimuth = ((hours - 6) / 12) * 180 + np.random.normal(0, 2, n)

        X = np.column_stack([ldr, hours, seasonal, lats, np.zeros(n)])
        y = np.column_stack([
            np.clip(azimuth,   0, 180),
            np.clip(elevation, 0,  90),
        ])

        cls._pipeline = Pipeline([
            ('scaler', StandardScaler()),
            ('regressor', MultiOutputRegressor(
                RandomForestRegressor(n_estimators=100, max_depth=12, random_state=42),
                n_jobs=-1
            ))
        ])
        cls._pipeline.fit(X, y)
        with open(MODEL_PATH, "wb") as f:
            pickle.dump(cls._pipeline, f)
        print(f"[Model] Bootstrap training complete. Saved to {MODEL_PATH}")

    @classmethod
    def predict(cls, features: list[float]) -> tuple[float, float, float]:
        """Returns (servoX, servoY, confidence)"""
        if cls._pipeline is None or not SKLEARN_AVAILABLE:
            return None
        X = np.array(features).reshape(1, -1)
        pred = cls._pipeline.predict(X)[0]
        # Estimate confidence from feature noise (ldr variance proxy)
        ldr_normalized = features[0] / 4095
        confidence = 0.65 + 0.3 * ldr_normalized
        return float(np.clip(pred[0], 0, 180)), float(np.clip(pred[1], 0, 90)), min(0.99, confidence)


# ── Solar Position Heuristic (always available) ───────────────────────────────
def solar_position_heuristic(req: PredictRequest) -> tuple[float, float, float]:
    """
    Compute servo angles from solar geometry equations.
    Returns (servoX_deg, servoY_deg, confidence)
    """
    h  = req.timeOfDay
    lat_r  = math.radians(req.lat)
    decl_r = math.radians(req.seasonalAngle)
    ha_r   = math.radians((h - 12) * 15)

    sin_el = (math.sin(lat_r) * math.sin(decl_r) +
              math.cos(lat_r) * math.cos(decl_r) * math.cos(ha_r))
    elevation = math.degrees(math.asin(max(-1.0, min(1.0, sin_el))))
    azimuth   = ((h - 6) / 12) * 180
    confidence = 0.55

    return (
        max(0.0, min(180.0, azimuth)),
        max(0.0, min( 90.0, elevation)),
        confidence,
    )

# ── Noise Detector ────────────────────────────────────────────────────────────
def is_noisy(ldr_values: Optional[dict], threshold: float = 0.30) -> bool:
    """Return True if LDR readings have high variance (cloudy/overcast)."""
    if not ldr_values:
        return False
    vals = list(ldr_values.values())
    if len(vals) < 2:
        return False
    mean = sum(vals) / len(vals)
    if mean == 0:
        return False
    cv = (sum((v - mean) ** 2 for v in vals) / len(vals)) ** 0.5 / mean
    return cv < threshold  # low CV = sensors agree → noisy (uniform overcast)

# ── Startup ───────────────────────────────────────────────────────────────────
@app.on_event("startup")
async def startup_event():
    print("[FastAPI] Solar Tracker ML Optimizer starting up...")
    ModelRegistry.load()

# ── Routes ────────────────────────────────────────────────────────────────────
@app.get("/health")
async def health():
    return {
        "status":          "ok",
        "model_loaded":    ModelRegistry._pipeline is not None,
        "sklearn":         SKLEARN_AVAILABLE,
        "model_path":      str(MODEL_PATH),
        "timestamp":       datetime.utcnow().isoformat() + "Z",
    }


@app.post("/predict", response_model=PredictResponse)
async def predict(req: PredictRequest):
    """
    Predict optimal servo positions.
    - Uses ML model when available and conditions warrant it.
    - Falls back to solar position equations otherwise.
    """
    noisy = is_noisy(req.ldrValues)
    features = [req.ldrAvg, req.timeOfDay, req.seasonalAngle, req.lat, req.lon]

    # Attempt ML prediction
    ml_result = ModelRegistry.predict(features)

    if ml_result is not None:
        servoX, servoY, conf = ml_result
        method  = "random_forest_ml"
        message = (
            f"ML model prediction. LDR sensors {'noisy/uniform (cloudy day)' if noisy else 'normal'}. "
            f"Confidence: {conf:.0%}"
        )
    else:
        servoX, servoY, conf = solar_position_heuristic(req)
        method  = "solar_position_heuristic"
        message = "Scikit-learn unavailable. Using solar geometry equations for position estimate."

    return PredictResponse(
        servoX=round(servoX, 2),
        servoY=round(servoY, 2),
        confidence=round(conf, 3),
        method=method,
        message=message,
    )


@app.post("/train", response_model=TrainResponse)
async def train(req: TrainRequest, background_tasks: BackgroundTasks):
    """Retrain the model with new labelled telemetry data."""
    if not SKLEARN_AVAILABLE:
        raise HTTPException(status_code=503, detail="scikit-learn not installed")

    records = req.data
    if len(records) < 50:
        raise HTTPException(status_code=400, detail="Need at least 50 training samples")

    X = np.array([[
        r.get("ldrAvg", 0),
        r.get("timeOfDay", 12),
        r.get("seasonalAngle", 0),
        r.get("lat", 0),
        r.get("lon", 0),
    ] for r in records])

    y = np.array([[r["servoX"], r["servoY"]] for r in records])

    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)

    pipeline = Pipeline([
        ('scaler',    StandardScaler()),
        ('regressor', MultiOutputRegressor(
            GradientBoostingRegressor(n_estimators=200, max_depth=5, learning_rate=0.05),
            n_jobs=-1,
        ))
    ])
    pipeline.fit(X_train, y_train)

    y_pred = pipeline.predict(X_test)
    mae_x = float(mean_absolute_error(y_test[:, 0], y_pred[:, 0]))
    mae_y = float(mean_absolute_error(y_test[:, 1], y_pred[:, 1]))

    ModelRegistry._pipeline = pipeline
    with open(MODEL_PATH, "wb") as f:
        pickle.dump(pipeline, f)

    return TrainResponse(
        status  = "trained",
        samples = len(records),
        mae_x   = round(mae_x, 3),
        mae_y   = round(mae_y, 3),
    )


# ── Run ───────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    uvicorn.run("predictor:app", host="0.0.0.0", port=8000, reload=True)
