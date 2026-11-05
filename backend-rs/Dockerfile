# Backend Rust SIPUHH — satu-satunya backend produksi (Flask tidak lagi dibutuhkan).
# Build di mesin ini wajib --network host (lihat scripts/podman_dev.ps1).
#
# Folder data (templates/, assets/, fonts/, uploads/, scripts/) TIDAK disalin ke image:
# docker-compose memasang ./backend ke /app (WORKDIR), dibaca saat berjalan (src/lokasi.rs).

FROM docker.io/library/rust:1-slim-bookworm AS build
WORKDIR /src
# Lapisan dependensi terpisah: perubahan src/ tidak memicu kompilasi ulang semua crate.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src
COPY assets ./assets
COPY src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

# trixie: postgresql-client 17 (pg_dump untuk /api/admin/backup & backup terjadwal; harus
# >= versi server Supabase). python3 hanya untuk scripts/backup_db.py (pustaka standar).
FROM docker.io/library/debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl postgresql-client python3 python-is-python3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/sipuhh-backend-rs /usr/local/bin/sipuhh-backend-rs
WORKDIR /app
ENV RS_HOST=0.0.0.0 RS_PORT=5000
EXPOSE 5000
CMD ["sipuhh-backend-rs"]
