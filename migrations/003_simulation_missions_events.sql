-- 003: Rich simulation telemetry columns, missions, simulation events, and environment state

ALTER TABLE drone_telemetry
    ADD COLUMN IF NOT EXISTS heading_deg          DOUBLE PRECISION NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS remaining_flight_sec INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS gps_signal_pct       DOUBLE PRECISION NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS network_signal_pct   DOUBLE PRECISION NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS motor_health_pct     DOUBLE PRECISION NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS sensor_health_pct    DOUBLE PRECISION NOT NULL DEFAULT 100,
    ADD COLUMN IF NOT EXISTS internal_temp_c      DOUBLE PRECISION NOT NULL DEFAULT 32,
    ADD COLUMN IF NOT EXISTS flight_state         TEXT NOT NULL DEFAULT 'GROUNDED',
    ADD COLUMN IF NOT EXISTS mission_id           TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS missions (
    mission_id     TEXT PRIMARY KEY,
    drone_id       TEXT NOT NULL,
    mission_type   TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'ACTIVE',
    priority       TEXT NOT NULL DEFAULT 'NORMAL',
    start_lat      DOUBLE PRECISION NOT NULL,
    start_lon      DOUBLE PRECISION NOT NULL,
    dest_lat       DOUBLE PRECISION NOT NULL,
    dest_lon       DOUBLE PRECISION NOT NULL,
    waypoints_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    min_altitude_m DOUBLE PRECISION NOT NULL DEFAULT 30,
    max_altitude_m DOUBLE PRECISION NOT NULL DEFAULT 140,
    started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_missions_drone_status ON missions (drone_id, status);
CREATE INDEX IF NOT EXISTS idx_missions_created_desc ON missions (created_at DESC);

CREATE TABLE IF NOT EXISTS simulation_events (
    id            BIGSERIAL PRIMARY KEY,
    drone_id      TEXT NOT NULL,
    event_type    TEXT NOT NULL,
    severity      TEXT NOT NULL DEFAULT 'WARNING',
    description   TEXT NOT NULL,
    action_taken  TEXT NOT NULL DEFAULT '',
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sim_events_drone_time ON simulation_events (drone_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_sim_events_type_time ON simulation_events (event_type, occurred_at DESC);

CREATE TABLE IF NOT EXISTS environment_state (
    id                   INTEGER PRIMARY KEY DEFAULT 1,
    preset               TEXT NOT NULL DEFAULT 'NORMAL',
    wind_speed_mps       DOUBLE PRECISION NOT NULL DEFAULT 3.5,
    wind_dir_deg         DOUBLE PRECISION NOT NULL DEFAULT 225,
    rain_intensity       DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    visibility_m         DOUBLE PRECISION NOT NULL DEFAULT 10000,
    ambient_temp_c       DOUBLE PRECISION NOT NULL DEFAULT 21.0,
    gps_interference     DOUBLE PRECISION NOT NULL DEFAULT 0.02,
    network_interference DOUBLE PRECISION NOT NULL DEFAULT 0.01,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO environment_state (id, preset)
VALUES (1, 'NORMAL')
ON CONFLICT (id) DO NOTHING;
