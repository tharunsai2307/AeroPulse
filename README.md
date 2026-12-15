# Aeropulse — Drone Telemetry Ingestion & Storage Engine

A concurrent, production-oriented drone telemetry ingestion, live-state tracking, alerting, and time-series storage engine written in Go. Aeropulse simulates a fleet of 100 autonomous drones streaming flight telemetry at 10 Hz (1,000 messages/sec) over **NATS JetStream**, maintains sharded in-memory live state with automatic 10-second offline expiration, persists historical telemetry in **PostgreSQL / TimescaleDB** via batched `pgx.CopyFrom` bulk writes, and exposes a REST API with 1-second downsampled flight-path queries and Prometheus observability.

---

## 1. Core Features

- **100-Drone Concurrent Simulator (`cmd/simulator`)**: Spawns 100 independent virtual drone goroutines (10 Hz each, ~1,000 msg/s) with deterministic per-drone PRNGs, realistic `IDLE -> TAKEOFF -> MISSION -> RTL` flight cycles, transmission jitter, out-of-order timestamps, sudden battery drops (<15%), and mid-flight disconnects/reconnects.
- **Decoupled NATS JetStream Transport**: Durable pull consumer (`AckExplicitPolicy`) buffers bursts on disk and decouples high-frequency drone streams from database write latency.
- **Sharded In-Memory Live State (`internal/livestate`)**: 16-shard `sync.RWMutex` map tracks latest coordinates, battery, flight mode, event timestamp, and server `last_seen`. Rejects stale out-of-order overwrites and marks drones `OFFLINE` after 10 seconds of silence.
- **Batched TimescaleDB Persistence (`internal/storage`)**: Bounded queue flushes batches (default 500 rows or 250 ms) using `pgx.CopyFrom` into a session-local `TEMP TABLE` followed by an idempotent `INSERT ... SELECT DISTINCT ON ... ON CONFLICT (drone_id, ts) DO NOTHING` into the `drone_telemetry` hypertable. JetStream messages are acknowledged **only after** transaction commit.
- **Deduplicated Low-Battery Alerts (`internal/alerts`)**: Fires once per flight when `battery_pct < 15%`, enforced durably via PostgreSQL `UNIQUE (drone_id, flight_id, alert_type)` with an in-memory fast-path cache.
- **REST API & Observability (`internal/api`, `internal/metrics`)**: Active fleet state, 1-second `time_bucket` flight-path downsampling, paginated alert history, dependency health checks, and Prometheus `/metrics`.

---

## 2. Architecture Diagram

```mermaid
flowchart LR
    SIM["Drone Simulator<br/>(100 goroutines @ 10 Hz)"] -->|Async Publish<br/>telemetry.drones.{id}| NATS["NATS JetStream<br/>Stream: TELEMETRY<br/>(FileStorage, 1 GiB cap)"]

    subgraph SERVER["Go Telemetry Ingestion Service"]
        direction TB
        PULL["JetStream Pull Fetcher<br/>(Batch 256 / 250ms)"] --> IQ["Bounded Ingestion Queue<br/>(cap 4096)"]
        IQ --> WORKERS["Ingestion Worker Pool<br/>(8 goroutines)<br/>Validate + Parse"]
        WORKERS --> LS["Live State Manager<br/>(16 Shards, RWMutex)<br/>10s Offline Sweeper"]
        WORKERS --> ALERTS["Alert Evaluator<br/>(<15% per flight_id)"]
        WORKERS --> SQ["Bounded Storage Queue<br/>(cap 4096)"]
        SQ --> BW["Batch Storage Worker<br/>(500 rows or 250ms)<br/>pgx CopyFrom + Retry"]
        BW -->|Ack after Commit| NATS
        API["REST API + /health + /metrics<br/>(net/http ServeMux)"]
    end

    NATS -->|Durable Pull Consumer| PULL
    LS --> API
    ALERTS -->|INSERT ON CONFLICT DO NOTHING| DB[("PostgreSQL + TimescaleDB<br/>Hypertable: drone_telemetry<br/>Table: low_battery_alerts")]
    BW -->|Temp Table COPY + Merge| DB
    DB -->|time_bucket 1s / Alerts| API
    PROM["Prometheus<br/>(Scrape 5s)"] -->|GET /metrics| API
```

---

## 3. Technology Stack

| Component | Choice | Rationale |
| :--- | :--- | :--- |
| **Language** | Go 1.23 | Lightweight goroutines for 100+ concurrent drones, predictable memory, strong `context` cancellation. |
| **Broker** | NATS JetStream (`nats:2.10-alpine`) | Low-latency pub/sub with durable file-backed pull consumers, explicit acks, and built-in backpressure (`MaxAckPending`). |
| **Database** | PostgreSQL 16 + TimescaleDB | Native `time_bucket()` downsampling, automatic 1-hour time partitioning (hypertables), and `COPY` bulk ingestion. |
| **DB Driver** | `github.com/jackc/pgx/v5` | High-performance native PostgreSQL protocol with `CopyFrom` support and `pgxpool`. |
| **HTTP / Metrics** | Go `net/http` + `prometheus/client_golang` | Zero-overhead Go 1.22+ method/path routing and standard Prometheus exposition. |
| **Logging** | Go `log/slog` (JSON) | Structured logging without external dependencies; avoids per-packet logging on the hot path. |

---

## 4. Data Flow & Concurrency Model

1. **Simulator (`internal/simulator`)**: Each virtual drone runs in its own goroutine with a dedicated `math/rand/v2` PCG source (zero lock contention) and a 100 ms ticker, publishing JSON packets via `js.PublishAsync`.
2. **Pull & Bounded Queue (`internal/ingestion`)**: A single fetcher goroutine pulls batches of up to 256 messages from the durable JetStream consumer and pushes them into `msgQueue` (`chan jetstream.Msg`, capacity 4096).
3. **Fixed Worker Pool**: 8 worker goroutines (configurable via `INGESTION_WORKERS`) read from `msgQueue`. No goroutine is ever spawned per message.
   - Malformed or out-of-bounds packets are `Term()`ed immediately so poison pills do not stall the consumer.
   - Valid packets update `LiveState` (sharded by FNV-1a hash of `drone_id`) and, if not stale and `battery_pct < 15%`, trigger `alerts.Evaluate`.
   - The packet and its `jetstream.Msg` handle are pushed into `BatchWriter`'s bounded queue (`STORAGE_QUEUE_SIZE=4096`).
4. **Batch Persistence (`internal/storage`)**: `BatchWriter` accumulates up to `BATCH_SIZE` (500) items or `BATCH_FLUSH_INTERVAL` (250 ms), writes them via `pgx.CopyFrom` inside a transaction, and calls `msg.Ack()` **only after** `tx.Commit` succeeds.

---

## 5. NATS JetStream Configuration

- **Stream**: `TELEMETRY`, subjects `telemetry.drones.>`, `FileStorage`, `LimitsPolicy`, `MaxBytes: 1 GiB`, `MaxAge: 1h`, `DiscardOld`.
- **Consumer**: Durable pull consumer `telemetry-ingestor`, `AckExplicitPolicy`, `AckWait: 30s`, `MaxAckPending: 4096`, `DeliverAllPolicy`, `MaxDeliver: -1`.

---

## 6. Database Schema & TimescaleDB Partitioning

Defined in [`migrations/001_initial_schema.sql`](migrations/001_initial_schema.sql):

- **`drone_telemetry` Hypertable**:
  - Columns: `drone_id`, `ts` (`TIMESTAMPTZ`), `timestamp_ns` (`BIGINT`), `lat`, `lon`, `altitude_m`, `velocity_mps`, `battery_pct`, `flight_mode`, `received_at`.
  - Primary Key: `(drone_id, ts)` — satisfies TimescaleDB's requirement that unique constraints include the partitioning column while enabling fast per-drone time-range scans and idempotent replay.
  - Chunk Interval: `INTERVAL '1 hour'`. At 1,000 msg/s (~3.6M rows/hour), each chunk stays compact enough for hot B-tree index caching in memory while allowing instant chunk-level retention drops.
- **`low_battery_alerts` Table**:
  - Columns: `id`, `drone_id`, `flight_id`, `alert_type`, `battery_pct`, `triggered_at`, `created_at`.
  - Constraint: `UNIQUE (drone_id, flight_id, alert_type)` for durable per-flight deduplication.

---

## 7. Batch Insertion Strategy

Individual `INSERT` statements cannot sustain 1,000+ rows/sec cleanly under network/WAL overhead. Instead, `BatchWriter.copyBatch` executes:
1. `CREATE TEMP TABLE _telemetry_stage (...) ON COMMIT DROP`
2. `tx.CopyFrom(ctx, pgx.Identifier{"_telemetry_stage"}, ...)` (binary PostgreSQL `COPY` protocol)
3. `INSERT INTO drone_telemetry SELECT DISTINCT ON (drone_id, ts) ... FROM _telemetry_stage ORDER BY drone_id, ts, received_at DESC ON CONFLICT (drone_id, ts) DO NOTHING`
4. `tx.Commit(ctx)`

This preserves `COPY` bulk throughput while remaining 100% idempotent when JetStream replays unacknowledged batches after a crash or retry.

---

## 8. Live-State Expiration & Low-Battery Alert Deduplication

- **Stale-Packet Protection**: `LiveState.Update` compares `pkt.TimestampNS < existing.LastEventNS`. Stale out-of-order packets never overwrite newer position, velocity, altitude, battery, or flight mode, though `LastSeen` (server reception time) is refreshed.
- **Offline Expiration**: A background sweeper (`OFFLINE_SWEEP_INTERVAL=1s`) marks any `ACTIVE` drone whose `now.Sub(LastSeen) > 10s` as `OFFLINE`. Valid telemetry transitions it back to `ACTIVE`.
- **New Flight Identification**: `LiveState` assigns a monotonic `flight_id` (`drone-001-flight-N`). A new flight begins when:
  1. The drone reconnects after being marked `OFFLINE` (>10s silence), OR
  2. The drone transitions from `IDLE` to `TAKEOFF` or `MISSION`, OR
  3. Battery recharges from `<20%` to `>=50%`.
- **Deduplication**: `alerts.Manager` checks a fast-path in-memory map (`drone_id:flight_id`) and persists via `INSERT ... ON CONFLICT (drone_id, flight_id, alert_type) DO NOTHING RETURNING id`. Even across server restarts, PostgreSQL guarantees at most one alert per flight.

---

## 9. REST API Documentation

### `GET /api/v1/drones/active`
Returns all drones currently in `ACTIVE` status.

```bash
curl -s http://localhost:8080/api/v1/drones/active | jq
```
```json
{
  "count": 100,
  "drones": [
    {
      "drone_id": "drone-001",
      "lat": 37.7812,
      "lon": -122.4153,
      "altitude_m": 104.2,
      "velocity_mps": 13.8,
      "battery_pct": 84.5,
      "flight_mode": "MISSION",
      "last_event_ns": 1797311612000000000,
      "last_seen": "2026-12-15T05:13:32.012Z",
      "status": "ACTIVE",
      "flight_id": "drone-001-flight-2"
    }
  ]
}
```

### `GET /api/v1/drones/{id}/flight-path?from=&to=`
Queries historical telemetry and downsamples coordinates into 1-second buckets using TimescaleDB `time_bucket('1 second', ts)`. Defaults to the last 15 minutes if `from`/`to` are omitted; maximum allowed range is 24 hours.

```bash
curl -s "http://localhost:8080/api/v1/drones/drone-001/flight-path?from=2026-12-15T05:00:00Z&to=2026-12-15T05:15:00Z" | jq
```
```json
{
  "drone_id": "drone-001",
  "from": "2026-12-15T05:00:00Z",
  "to": "2026-12-15T05:15:00Z",
  "bucket_interval": "1s",
  "count": 2,
  "points": [
    {
      "bucket": "2026-12-15T05:10:00Z",
      "lat": 37.7801,
      "lon": -122.4162,
      "altitude_m": 98.4,
      "velocity_mps": 13.2,
      "battery_pct": 85.1,
      "flight_mode": "MISSION"
    }
  ]
}
```

### `GET /api/v1/alerts?drone_id=&limit=50&offset=0`
Returns persisted low-battery alerts ordered by `triggered_at DESC`.

### `GET /health` & `GET /metrics`
- `/health`: Returns `200 OK` (`healthy`) when both NATS and TimescaleDB are reachable, or `503 Service Unavailable` (`degraded`).
- `/metrics`: Exposes Prometheus collectors (`aeropulse_telemetry_received_total`, `aeropulse_ingestion_processing_duration_seconds`, `aeropulse_db_batch_write_duration_seconds`, `aeropulse_active_drones`, `aeropulse_offline_drones`, `aeropulse_low_battery_alerts_total`, etc.).

---

## 10. Setup & Running with Docker Compose

Start the entire stack (NATS JetStream, TimescaleDB, Telemetry Server, 100-Drone Simulator, and Prometheus):

```bash
docker compose up --build
```

Stop and clean up:

```bash
docker compose down -v
```

See [`.env.example`](.env.example) for all configurable environment variables (`BATCH_SIZE`, `BATCH_FLUSH_INTERVAL`, `SIM_DRONE_COUNT`, `SIM_FREQUENCY_HZ`, `OFFLINE_TIMEOUT`, `LOW_BATTERY_THRESHOLD`, etc.).

---

## 11. Benchmarks

A reproducible benchmark script is provided in [`scripts/benchmark.sh`](scripts/benchmark.sh):

```bash
# 100 drones @ 10 Hz (1,000 msg/s) for 60s
./scripts/benchmark.sh 100 10 60s

# 200 drones @ 10 Hz (2,000 msg/s) for 60s
./scripts/benchmark.sh 200 10 60s
```

### Measured Results

> **Note:** Benchmark execution is **not yet measured** in this workspace because `go` and `docker` runtimes are not installed on the build host. Run `./scripts/benchmark.sh` on a Docker-enabled host to populate the table below with live Prometheus and `docker stats` measurements:

| Metric | 100 Drones (1,000 msg/s) | 200 Drones (2,000 msg/s) |
| :--- | :--- | :--- |
| Messages Generated | Pending execution | Pending execution |
| Messages Persisted | Pending execution | Pending execution |
| Throughput (msg/s) | Pending execution | Pending execution |
| Ingestion Latency (p50 / p95 / p99) | Pending execution | Pending execution |
| DB Batch Write Duration | Pending execution | Pending execution |
| Peak Memory / CPU | Pending execution | Pending execution |

---

## 12. Failure Mode Analysis & Backpressure

- **Database Outage**: `BatchWriter` retries failed batches with exponential backoff (`BATCH_MAX_RETRIES=5`). If retries are exhausted, messages are `Nak()`ed so JetStream retains them on disk and redelivers them once TimescaleDB recovers.
- **Server / Mid-Batch Crash**: Because `msg.Ack()` is called only after `tx.Commit(ctx)`, any in-flight or mid-batch messages remain unacknowledged in JetStream and are redelivered after `AckWait` (30s) or on restart. The `_telemetry_stage` + `ON CONFLICT (drone_id, ts) DO NOTHING` merge prevents duplicate rows from redelivered batches.
- **Backpressure**: Both `msgQueue` (`INGESTION_QUEUE_SIZE=4096`) and `BatchWriter.queue` (`STORAGE_QUEUE_SIZE=4096`) are bounded channels. When the database slows down, `BatchWriter` blocks `Enqueue`, which pauses ingestion workers, which halts `consumer.Fetch`, while NATS `MaxAckPending=4096` bounds in-flight broker deliveries and `MaxBytes=1 GiB` caps disk usage.
- **Graceful Shutdown**: On `SIGINT`/`SIGTERM`, `cmd/server` shuts down HTTP first, cancels ingestion and waits for workers to finish enqueuing, then signals `BatchWriter` to flush the final partial batch and acknowledge committed messages before exiting.

---

## 13. Design Trade-offs & Future Improvements

- **Temp-Table COPY + Merge vs. Direct COPY**: Staging into a temp table adds one extra server-side `INSERT ... SELECT` per batch, trading a small amount of CPU for exact idempotency on JetStream at-least-once redeliveries.
- **In-Memory Live State**: Fast and lock-sharded, but rebuilds on server restart as drones continue streaming (or from JetStream replay). Adding a periodic Redis or DB snapshot would preserve `OFFLINE` state across restarts.
- **Future Improvements**: TimescaleDB compression & retention policies (`add_compression_policy`, `add_retention_policy`), WebSocket/SSE live-stream push for dashboards, and integration testcontainers in CI.
