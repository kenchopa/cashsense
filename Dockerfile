# syntax=docker/dockerfile:1.6
#
# Cashsense — Docker build for the standalone browser deployment.
#
# Two source crates / stacks are involved:
#   1. The React + TypeScript frontend (Vite build) — produces static
#      assets under /app/dist.
#   2. The Rust backend — builds the `cashsense-server` binary (HTTP
#      server wrapping the same DB + commands the Tauri desktop app
#      uses). The Tauri shell itself is NOT built here; this image is
#      purely the web deployment path.
#
# The final image runs the server, which serves the static frontend +
# the JSON API on the same port. State (SQLite DB, attachments,
# secrets) lives under /data — mount a Docker volume there to persist
# across restarts.

# ---------- Stage 1: build the frontend ----------
FROM node:22-bookworm-slim AS frontend
WORKDIR /app

# pnpm via corepack — no global install needed.
RUN corepack enable

# Install JS deps first (cached when only source files change).
# `--ignore-scripts` skips package post-install hooks (e.g. esbuild's
# native-binary downloader). Modern esbuild (0.18+) ships per-platform
# binaries as optional dependencies, so its postinstall is a no-op and
# safe to skip — and the skip avoids pnpm's `ERR_PNPM_IGNORED_BUILDS`
# strict mode which would otherwise fail the build in CI / Docker.
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

# Source files needed for `pnpm build` (tsc + vite).
COPY index.html postcss.config.js tailwind.config.ts tsconfig.json tsconfig.node.json vite.config.ts eslint.config.js ./
COPY src ./src
RUN pnpm build

# ---------- Stage 2: build the Rust server binary ----------
FROM rust:1.88-bookworm AS backend
WORKDIR /build

# Native build dependencies. `tauri` itself transitively depends on
# `wry` / GTK / WebKit on Linux even with all features disabled — the
# server binary doesn't use them at runtime (we never call
# `tauri::Builder`), but the crate compiles against them, so we need
# the headers + .pc files present during `cargo build`.
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libssl-dev libsqlite3-dev \
    libwebkit2gtk-4.1-dev \
    libgtk-3-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    libsoup-3.0-dev \
    libjavascriptcoregtk-4.1-dev \
    libxdo-dev \
    && rm -rf /var/lib/apt/lists/*

# Copy the Rust workspace + migrations and build only the server bin.
COPY src-tauri ./src-tauri
# Tauri's `generate_context!` (invoked by `cashsense_lib::run`) checks
# `frontendDist = "../dist"` exists at compile time, even though the
# server binary never uses that path at runtime. Drop a placeholder
# index.html so the macro is satisfied. The real frontend bundle is
# copied into the final stage from the `frontend` stage.
RUN mkdir -p /build/dist && echo '<!doctype html><title>cashsense</title>' > /build/dist/index.html
WORKDIR /build/src-tauri

# Build the server bin only, with the desktop feature OFF so
# tauri-plugin-dialog (Linux GTK) isn't pulled in.
RUN cargo build --release --no-default-features --features server --bin cashsense-server

# ---------- Stage 3: small runtime image ----------
FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libssl3 sqlite3 wget \
    # Runtime shared libraries the Tauri crate links against on Linux.
    # The server never opens a window — these libs just need to be
    # present so the dynamic loader can resolve the binary's NEEDED
    # entries.
    libgtk-3-0 libwebkit2gtk-4.1-0 libayatana-appindicator3-1 librsvg2-2 \
    libsoup-3.0-0 libjavascriptcoregtk-4.1-0 libxdo3 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 cashsense \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin cashsense

WORKDIR /app

# Compiled binary + bundled migrations + the built frontend.
COPY --from=backend /build/src-tauri/target/release/cashsense-server /usr/local/bin/cashsense-server
COPY --from=frontend /app/dist /app/dist

# Where SQLite + attachments + secrets live. Mount a named volume here.
ENV CASHSENSE_DATA_DIR=/data \
    CASHSENSE_DIST_DIR=/app/dist \
    CASHSENSE_PORT=1420 \
    CASHSENSE_HOST=0.0.0.0 \
    RUST_LOG=cashsense_server=info,tower_http=info

RUN mkdir -p /data && chown -R cashsense:cashsense /data /app
USER cashsense
EXPOSE 1420
VOLUME ["/data"]

CMD ["/usr/local/bin/cashsense-server"]
