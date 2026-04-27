# ── ML Microservice Dockerfile ────────────────────────────────────────────────
FROM python:3.11-slim AS base

# System deps for numpy/scikit-learn
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python deps first (layer cache)
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy source
COPY predictor.py ./

# Non-root user
RUN useradd -m -r mluser && chown -R mluser /app
USER mluser

ENV MODEL_PATH=/app/solar_model.pkl
ENV PORT=8000

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1

CMD ["uvicorn", "predictor:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
