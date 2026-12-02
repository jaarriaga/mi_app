FROM debian:bookworm-slim AS flutter-build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git xz-utils unzip libglu1-mesa && rm -rf /var/lib/apt/lists/*
ARG FLUTTER_VERSION=3.47.3
RUN curl -fsSL "https://storage.googleapis.com/flutter_infra_release/releases/stable/linux/flutter_linux_${FLUTTER_VERSION}-stable.tar.xz" | tar -xJ -C /opt
ENV PATH="/opt/flutter/bin:${PATH}" CI=true FLUTTER_SUPPRESS_ANALYTICS=true
RUN git config --global --add safe.directory /opt/flutter && flutter config --enable-web --no-analytics
WORKDIR /src
COPY pubspec.yaml pubspec.lock ./
RUN flutter pub get
COPY lib ./lib
COPY web ./web
# No local JSON configuration, secrets, credentials or Android database are copied.
RUN flutter build web --release --no-pub --no-wasm-dry-run --no-web-resources-cdn

FROM node:22-bookworm-slim
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/server.js backend/paypal.js backend/start.js ./
COPY backend/src ./src
COPY --from=flutter-build /src/build/web /app/public
ENV NODE_ENV=production WEB_DIST=/app/public DATA_DIR=/tmp/mi-app-cache PORT=10000 APP_STORAGE=postgres
ENV GESTOPAGO_TX_MODE=simulated DIGITAL_ORDERS_ENABLED=true DIGITAL_SIMULATION_CATALOG_FORMS=true GESTOPAGO_CATALOG_UPDATER_ENABLED=false
ENV GESTOPAGO_CATALOG_SEED_FILE=/app/backend/src/db/gestopago-catalog.seed.json
ENV GESTOPAGO_LOGO_SEED_DIR=/app/backend/src/db/service-logos
EXPOSE 10000
CMD ["node", "server.js"]
