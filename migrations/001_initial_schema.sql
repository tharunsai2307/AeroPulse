CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS drone_telemetry (
    drone_id     TEXT NOT NULL,
    ts           TIMESTAMPTZ NOT NULL,
    timestamp_ns BIGINT NOT NULL,
    lat          DOUBLE PRECISION NOT NULL,
    lon          DOUBLE PRECISION NOT NULL,
    altitude_m   DOUBLE PRECISION NOT NULL,
    velocity_mps DOUBLE PRECISION NOT NULL,
    battery_pct  DOUBLE PRECISION NOT NULL,
    flight_mode  TEXT NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (drone_id, ts)
);

SELECT create_hypertable(
    'drone_telemetry',
    'ts',
    chunk_time_interval => INTERVAL '1 hour',
    if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS idx_drone_telemetry_ts_desc
    ON drone_telemetry (ts DESC);

CREATE TABLE IF NOT EXISTS low_battery_alerts (
    id              BIGSERIAL PRIMARY KEY,
    drone_id        TEXT NOT NULL,
    flight_id       TEXT NOT NULL,
    alert_type      TEXT NOT NULL,
    severity        TEXT NOT NULL DEFAULT 'CRITICAL',
    message         TEXT NOT NULL DEFAULT '',
    battery_pct     DOUBLE PRECISION NOT NULL,
    triggered_at    TIMESTAMPTZ NOT NULL,
    acknowledged    BOOLEAN NOT NULL DEFAULT FALSE,
    acknowledged_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_low_battery_alert_per_flight UNIQUE (drone_id, flight_id, alert_type)
);

CREATE INDEX IF NOT EXISTS idx_low_battery_alerts_drone_triggered
    ON low_battery_alerts (drone_id, triggered_at DESC);
