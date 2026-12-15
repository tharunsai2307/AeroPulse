-- 002: Users table, 4-way hash sharding on drone_telemetry, and covering/partial indexes

CREATE TABLE IF NOT EXISTS users (
    id            BIGSERIAL PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'operator',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- Add 4-shard hash partitioning on drone_id alongside the 1-hour time dimension
SELECT add_dimension(
    'drone_telemetry',
    'drone_id',
    number_partitions => 4,
    if_not_exists => TRUE
);

-- Covering index for index-only scans on 1s flight-path queries
CREATE INDEX IF NOT EXISTS idx_telemetry_drone_ts_covering
    ON drone_telemetry (drone_id, ts DESC)
    INCLUDE (lat, lon, altitude_m, velocity_mps, battery_pct, flight_mode);

-- Composite index for flight-mode filtering over time
CREATE INDEX IF NOT EXISTS idx_telemetry_flight_mode_ts
    ON drone_telemetry (flight_mode, ts DESC);

-- Partial index for fast low-battery event lookups
CREATE INDEX IF NOT EXISTS idx_telemetry_low_battery_partial
    ON drone_telemetry (drone_id, ts DESC)
    WHERE battery_pct < 15.0;

-- Partial index for unacknowledged operational alerts
CREATE INDEX IF NOT EXISTS idx_alerts_unacked_partial
    ON low_battery_alerts (triggered_at DESC)
    WHERE acknowledged = FALSE;
