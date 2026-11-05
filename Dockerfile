# Image tunggal (HuggingFace Spaces / Render): backend Rust melayani API + frontend React.
# Flask tidak lagi dipakai.

# ── Stage 1: Build React frontend ────────────────────────
# npm 11: package-lock.json ditulis npm 11 (Node 25 di mesin pengembang); npm 10 (Node 20) menolaknya
FROM node:24-slim AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci --silent
COPY frontend/ ./
RUN npm run build

# ── Stage 2: Build backend Rust ──────────────────────────
FROM rust:1-slim-bookworm AS rust-builder
WORKDIR /src
COPY backend-rs/Cargo.toml backend-rs/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src
COPY backend-rs/assets ./assets
COPY backend-rs/src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

# ── Stage 3: Runtime ─────────────────────────────────────
# trixie: postgresql-client 17 (pg_dump untuk /api/admin/backup)
FROM debian:trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates postgresql-client \
    && rm -rf /var/lib/apt/lists/*

COPY --from=rust-builder /src/target/release/sipuhh-backend-rs /usr/local/bin/sipuhh-backend-rs
# Folder data yang dibaca saat berjalan (src/lokasi.rs): /app = folder sumber daya & data,
# frontend di /frontend/dist (= /app/../frontend/dist).
WORKDIR /app
COPY backend/templates ./templates
COPY backend/assets ./assets
COPY --from=frontend-builder /frontend/dist /frontend/dist
RUN mkdir -p /app/uploads

# 7860 = default HuggingFace Spaces; PORT env override untuk platform lain (Render)
ENV RS_HOST=0.0.0.0 FLASK_URL=""
EXPOSE 7860
CMD ["sh", "-c", "RS_PORT=${PORT:-7860} exec sipuhh-backend-rs"]
