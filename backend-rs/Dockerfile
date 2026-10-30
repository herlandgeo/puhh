# Backend Rust SIPUHH (pintu depan; yang belum diporting diteruskan ke FLASK_URL).
# Build di mesin ini wajib --network host (lihat scripts/podman_dev.ps1).

FROM docker.io/library/rust:1-slim-bookworm AS build
WORKDIR /src
# Lapisan dependensi terpisah: perubahan src/ tidak memicu kompilasi ulang semua crate.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
    && cargo build --release --locked \
    && rm -rf src
COPY src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

FROM docker.io/library/debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/sipuhh-backend-rs /usr/local/bin/sipuhh-backend-rs
ENV RS_PORT=5001
EXPOSE 5001
CMD ["sipuhh-backend-rs"]
