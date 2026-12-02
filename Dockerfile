# QTHClock in Docker. Build: docker compose up -d --build
# The web front end (web/dist) is prebuilt and committed; the Go server has
# no third-party dependencies, so the build needs nothing from the network.
FROM golang:1.22-alpine AS build
WORKDIR /src/server
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/qthclock .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata \
 && adduser -D -H -u 10001 qthclock \
 && install -d -m 0750 -o 10001 -g 10001 /data
WORKDIR /app
COPY --from=build /out/qthclock /app/qthclock
COPY web/index.html web/styles.css /app/web/
COPY web/dist /app/web/dist
ENV QTHCLOCK_DATA_DIR=/data QTHCLOCK_WEB_DIR=/app/web QTHCLOCK_LISTEN=:8073
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8073
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8073/api/config || exit 1
CMD ["/app/qthclock", "-config", "/data/config.json"]
# Which commit this image was built from (set by the updater).
ARG APP_REVISION=""
LABEL org.opencontainers.image.revision=$APP_REVISION
