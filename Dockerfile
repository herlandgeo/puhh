# ── Stage 1: Build React frontend ────────────────────────
FROM node:20-slim AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci --silent
COPY frontend/ ./
RUN npm run build

# ── Stage 2: Flask backend ────────────────────────────────
FROM python:3.12-slim
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ .

# Salin hasil build frontend — Flask serve via ../frontend/dist
COPY --from=frontend-builder /frontend/dist /frontend/dist

RUN mkdir -p /app/uploads

# 7860 = default HuggingFace Spaces; PORT env override untuk platform lain
EXPOSE 7860

CMD gunicorn --bind 0.0.0.0:${PORT:-7860} --workers 1 --timeout 300 app:app
