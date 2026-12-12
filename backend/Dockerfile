# Rust backend (backend-rs). Railway: služba s kořenem `backend`, nasazení `railway up backend --path-as-root`.
# Migrace, schéma a JSON číselníky jsou zakompilované v binárce; za běhu se čte jen assets/ (SHOP_ASSETS_DIR).
FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release --bin backend-rs

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libssl3 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/target/release/backend-rs /app/backend-rs
COPY assets /app/assets
ENV SHOP_ASSETS_DIR=/app/assets
CMD ["/app/backend-rs"]
