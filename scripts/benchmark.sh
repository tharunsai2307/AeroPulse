#!/usr/bin/env bash
set -euo pipefail

# Reproducible benchmark script for Aeropulse Drone Telemetry Ingestion & Storage Engine.
# Usage: ./scripts/benchmark.sh [drones] [hz] [duration]
# Example: ./scripts/benchmark.sh 100 10 60s

DRONES="${1:-100}"
HZ="${2:-10}"
DURATION="${3:-60s}"

echo "=== Aeropulse Benchmark: ${DRONES} drones @ ${HZ} Hz for ${DURATION} ==="

echo "[1/4] Starting infrastructure and telemetry-server..."
docker compose up -d --build nats timescaledb telemetry-server prometheus

echo "[2/4] Waiting for telemetry-server health..."
until curl -sf http://localhost:8080/health >/dev/null; do
  sleep 2
done

echo "[3/4] Running simulator workload (${DRONES} drones, ${HZ} Hz, ${DURATION})..."
docker compose run --rm --no-deps \
  -e SIM_DRONE_COUNT="${DRONES}" \
  -e SIM_FREQUENCY_HZ="${HZ}" \
  -e SIM_DURATION="${DURATION}" \
  drone-simulator

echo "[4/4] Capturing metrics & resource footprint..."
echo "--- Container Resource Usage ---"
docker stats --no-stream aeropulse-telemetry-server aeropulse-nats aeropulse-timescaledb

echo "--- Prometheus Metrics Snapshot ---"
curl -s http://localhost:8080/metrics | grep -E "^aeropulse_(telemetry_|db_batch_|low_battery_|consumer_)"

echo "--- Database Row Count ---"
docker compose exec -T timescaledb psql -U "${POSTGRES_USER:-aeropulse}" -d "${POSTGRES_DB:-aeropulse}" \
  -c "SELECT COUNT(*) AS persisted_rows FROM drone_telemetry;" \
  -c "SELECT COUNT(*) AS low_battery_alerts FROM low_battery_alerts;"
