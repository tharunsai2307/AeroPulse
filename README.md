# AeroPulse — Autonomous Drone Fleet Intelligence & Storage Engine

**AeroPulse** is a concurrent, production-oriented autonomous drone fleet telemetry ingestion, live-state tracking, alerting, time-series storage, and operations control platform.

It combines a high-throughput **Go** ingestion & simulation engine, **NATS JetStream** durable messaging, **TimescaleDB** (PostgreSQL 16 with 1-hour time chunks + 4-way `drone_id` hash sharding), **Redis** distributed caching & multi-replica state sync, an **Nginx** `least_conn` load balancer across replicated Go servers, a supporting **Rust / Axum** analytics gateway, **Prometheus** observability, and a **React + TypeScript + MapLibre GL + Apache ECharts** aerospace command-center UI.

---

## Core Capabilities

- **100-Drone Scenario-Driven Simulator (`cmd/simulator`)**
  - Streams 10 Hz telemetry per drone (~1,000 msg/sec total) with deterministic per-drone PCG PRNGs.
  - Enforces an **11-state flight lifecycle state machine** (`GROUNDED`, `PREFLIGHT_CHECK`, `TAKING_OFF`, `CLIMBING`, `CRUISING`, `HOVERING`, `MISSION_EXECUTION`, `RETURNING_HOME`, `LANDING`, `CHARGING`, `EMERGENCY`).
  - Supports **4 mission scenarios** (`AGRICULTURAL_SURVEY`, `INFRASTRUCTURE_INSPECTION`, `SEARCH_AND_RESCUE`, `DELIVERY`) with ordered GPS waypoint navigation.
  - Models **environmental presets** (`NORMAL`, `CHALLENGING`, `ADVERSE` + custom wind, rain, temperature, GPS/RF interference) and **controllable fault/emergency injection** (`GPS_DEGRADATION`, `COMM_LOSS`, `BATTERY_DEGRADATION`, `MOTOR_FAILURE`, `SENSOR_MALFUNCTION`, `OVERHEATING`, `GEOFENCE_VIOLATION`).
- **Decoupled NATS JetStream Transport**
  - Durable pull consumer (`AckExplicitPolicy`, `MaxAckPending=4096`, 1 GiB file-backed stream) decouples high-frequency ingestion from database write latency.
  - Messages are acknowledged **only after** the TimescaleDB batch transaction commits.
- **Replicated Go Ingestion + Redis Sync (`cmd/server`)**
  - Two load-balanced Go instances (`telemetry-server`, `telemetry-server-2`) behind `nginx-lb` (`least_conn` on `:8080`).
  - Sharded in-memory live state (`16` `sync.RWMutex` shards) with stale-packet protection (`TimestampNS < LastEventNS`), 10-second offline expiration, and 250ms pipelined Redis hash sync (`aeropulse:livestate`) so all replicas maintain an identical 100-drone view.
  - Fleet intelligence monitor detects geofence breaches (`5500m`) and pairwise collision risks (`<25m` horizontal, `<10m` vertical).
- **Batched TimescaleDB Persistence & Sharding**
  - Bounded storage queue flushes every 500 rows or 250 ms via `pgx.CopyFrom` into `_telemetry_stage`, followed by an idempotent `INSERT ... SELECT DISTINCT ON (drone_id, ts) ... ON CONFLICT DO NOTHING`.
  - 2D hypertable partitioning: `1 hour` time chunks × `4` hash partitions on `drone_id`, backed by covering and partial indexes.
- **Authentication & Deduplicated Alerts**
  - `bcrypt` password hashing + HS256 JWT authentication with Redis-backed session revocation (`POST /api/v1/auth/login`, `/register`, `/logout`, `/me`).
  - Per-flight deduplicated `LOW_BATTERY` (`<15%`), `DRONE_OFFLINE`, and `CONNECTION_RESTORED` alerts enforced via PostgreSQL `UNIQUE (drone_id, flight_id, alert_type)`.
- **Aerospace Operations Web Platform (`frontend/`)**
  - Collapsible 9-section command center: **Command Center** (live MapLibre GL map with clustering, geofence/no-fly zones, flight trails, destinations), **Fleet Intelligence**, **Mission Control**, **Live Telemetry** (6 real-time ECharts), **Alert Center** (with bulk acknowledge & Safety/Sim Events tab), **Flight Analytics** (1s `time_bucket` playback & Haversine distance), **Simulation Lab** (Pause/Resume/Reset, speed `0.25x–4.0x`, weather & fault injection), **System Monitoring**, and **Settings**, with **One-Tap Operator Login**.
- **Supporting Rust Analytics Gateway (`rust-gateway/`)**
  - Axum + Tokio + SQLx + `async-nats` service on `:8081` providing `/health`, `/api/v1/analytics/summary`, `/api/v1/analytics/drones/:id/flight-path`, `/api/v1/analytics/alerts`, and `/ws/stream`.

---

## Architecture

```mermaid
flowchart LR
    SIM["Drone Simulator<br/>(100 goroutines @ 10 Hz<br/>11-State Lifecycle)"] -->|Async Publish<br/>telemetry.drones.{id}| NATS["NATS JetStream<br/>Stream: TELEMETRY<br/>(FileStorage, 8MB max_payload)"]

    NATS -->|Durable Pull Consumer<br/>telemetry-ingestor| S1["Go Server 1<br/>(telemetry-server)"]
    NATS -->|Durable Pull Consumer<br/>telemetry-ingestor| S2["Go Server 2<br/>(telemetry-server-2)"]

    S1 <-->|250ms Pipeline Sync<br/>Session & API Cache| REDIS[("Redis 7<br/>aeropulse:livestate<br/>sessions & cache")]
    S2 <-->|250ms Pipeline Sync<br/>Session & API Cache| REDIS

    S1 -->|pgx.CopyFrom + Merge| DB[("PostgreSQL 16 + TimescaleDB<br/>1h Chunks × 4 drone_id Shards<br/>Covering & Partial Indexes")]
    S2 -->|pgx.CopyFrom + Merge| DB

    NATS -->|Subscribe| RUST["Rust Axum Gateway<br/>(:8081)"]
    DB -->|SQLx| RUST

    LB["Nginx Load Balancer<br/>(least_conn :8080)"] --> S1
    LB --> S2

    FE["React + TypeScript UI<br/>(Nginx :3000)"] -->|/api, /ws, /health, /metrics| LB
    FE -->|/analytics-health| RUST
    PROM["Prometheus (:9090)"] -->|Scrape 5s| S1
    PROM -->|Scrape 5s| S2
```

---

## Service Topology & Ports

| Service | Container | Port | Role |
| :--- | :--- | :--- | :--- |
| **Frontend UI** | `aeropulse-frontend` | `3000` | React + Vite + MapLibre GL + ECharts UI (Nginx) |
| **Load Balancer** | `aeropulse-nginx-lb` | `8080` | `least_conn` HTTP & WebSocket balancer across Go replicas |
| **Go Server 1 & 2** | `aeropulse-telemetry-server`, `-2` | internal `8080` | Primary ingestion, live state, auth, REST, WebSocket, `/metrics` |
| **Rust Analytics** | `aeropulse-rust-analytics` | `8081` | Supporting Axum + SQLx analytics & NATS WebSocket stream |
| **Drone Simulator** | `aeropulse-drone-simulator` | — | 100 concurrent virtual drones @ 10 Hz |
| **NATS JetStream** | `aeropulse-nats` | `4222`, `8222` | Durable telemetry & control-plane broker |
| **TimescaleDB** | `aeropulse-timescaledb` | `5432` | Sharded time-series telemetry, missions, alerts, users |
| **Redis** | `aeropulse-redis` | `6379` | Distributed API cache, JWT sessions, live-state sync |
| **Prometheus** | `aeropulse-prometheus` | `9090` | Scrapes both Go server replicas every 5s |

---

## Quick Start

### Docker Compose (Recommended)

```bash
docker compose up -d --build
```

Verify all services are running and healthy:

```bash
docker compose ps
```

- **Web Platform**: http://localhost:3000 (click **One-Tap Login (Operator)** or sign in with `operator` / `aeropulse123`)
- **Load-Balanced Go API**: http://localhost:8080/health
- **Rust Analytics Gateway**: http://localhost:8081/health
- **Prometheus**: http://localhost:9090
- **NATS Monitoring**: http://localhost:8222

On Windows, you can also double-click [`start_aeropulse.bat`](start_aeropulse.bat).

---

## Database Schema & Indexing

Migrations in [`migrations/`](migrations/):
1. [`001_initial_schema.sql`](migrations/001_initial_schema.sql): `drone_telemetry` hypertable (`1 hour` chunk interval, PK `(drone_id, ts)`) and `low_battery_alerts` (`UNIQUE (drone_id, flight_id, alert_type)`).
2. [`002_auth_sharding_indexes.sql`](migrations/002_auth_sharding_indexes.sql): `users` table, `add_dimension('drone_telemetry', 'drone_id', number_partitions => 4)`, covering index `idx_telemetry_drone_ts_covering`, composite index `idx_telemetry_flight_mode_ts`, and partial indexes `idx_telemetry_low_battery_partial` & `idx_alerts_unacked_partial`.
3. [`003_simulation_missions_events.sql`](migrations/003_simulation_missions_events.sql): Extended telemetry columns (`heading_deg`, `remaining_flight_sec`, `gps_signal_pct`, `network_signal_pct`, `motor_health_pct`, `sensor_health_pct`, `internal_temp_c`, `flight_state`, `mission_id`), plus `missions`, `simulation_events`, and `environment_state`.

---

## API Reference

All `/api/v1/*` endpoints (except `/api/v1/auth/login` and `/api/v1/auth/register`) require `Authorization: Bearer <token>` (or `?token=<token>` for WebSocket `/ws/telemetry`).

| Method & Path | Description |
| :--- | :--- |
| `POST /api/v1/auth/login` | Authenticate operator and issue HS256 JWT |
| `POST /api/v1/auth/register` | Register new operator account (`bcrypt`) |
| `POST /api/v1/auth/logout` | Revoke active JWT session in Redis |
| `GET /api/v1/drones` | List all registered drones (active + offline) |
| `GET /api/v1/drones/active` | Active drones (Redis-cached 1s TTL) |
| `GET /api/v1/drones/{id}/flight-path?from=&to=` | 1s `time_bucket` downsampled path (Redis-cached 30s TTL) |
| `GET /api/v1/alerts` / `POST /api/v1/alerts/{id}/ack` | List operational alerts & persist acknowledgement |
| `GET /api/v1/missions` / `POST /api/v1/missions` | List or dispatch waypoint missions (with feasibility check) |
| `GET /api/v1/events` | List simulation & fleet intelligence events |
| `GET /api/v1/environment` / `POST /api/v1/environment` | Get or update weather/RF presets or custom sliders |
| `POST /api/v1/simulations/fault` | Inject hardware/signal/geofence fault on a drone |
| `POST /api/v1/simulations/control` | `PAUSE`, `RESUME`, `RESET`, or `SPEED` (`0.25–4.0`) |
| `GET /ws/telemetry` | 500ms real-time fleet snapshot WebSocket stream |
| `GET /health` / `GET /metrics` | Dependency health & Prometheus exposition |

---

## Reliability & Backpressure

- **Bounded Queues**: `INGESTION_QUEUE_SIZE=4096` and `STORAGE_QUEUE_SIZE=4096` apply backpressure upstream to JetStream (`MaxAckPending=4096`) instead of dropping telemetry or growing memory unboundedly.
- **Crash & Replay Safety**: Messages are `Ack()`ed only after `tx.Commit()` succeeds; unacknowledged batches are redelivered by JetStream and deduplicated via `_telemetry_stage` + `ON CONFLICT (drone_id, ts) DO NOTHING`.
- **Graceful Shutdown**: `cmd/server` drains HTTP -> ingestion workers -> `BatchWriter` final flush -> Redis/NATS/DB close.

---

## Benchmarking

Run the reproducible benchmark script against the live Compose stack:

```bash
./scripts/benchmark.sh 100 10 60s
```
