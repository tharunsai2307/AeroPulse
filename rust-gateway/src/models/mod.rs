use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetryPacket {
    pub drone_id: String,
    pub timestamp_ns: i64,
    pub lat: f64,
    pub lon: f64,
    pub altitude_m: f64,
    pub velocity_mps: f64,
    pub battery_pct: f64,
    pub flight_mode: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct FleetSummary {
    pub total_rows: i64,
    pub distinct_drones: i64,
    pub avg_battery_pct: Option<f64>,
    pub max_altitude_m: Option<f64>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct FlightPathPoint {
    pub bucket: DateTime<Utc>,
    pub lat: f64,
    pub lon: f64,
    pub altitude_m: f64,
    pub velocity_mps: f64,
    pub battery_pct: f64,
    pub flight_mode: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct AlertRecord {
    pub id: i64,
    pub drone_id: String,
    pub flight_id: String,
    pub alert_type: String,
    pub severity: String,
    pub message: String,
    pub battery_pct: f64,
    pub triggered_at: DateTime<Utc>,
    pub acknowledged: bool,
    pub acknowledged_at: Option<DateTime<Utc>>,
}
