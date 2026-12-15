use chrono::{DateTime, Utc};
use sqlx::PgPool;

use crate::{
    errors::AppError,
    models::{AlertRecord, FleetSummary, FlightPathPoint},
};

#[derive(Clone)]
pub struct AnalyticsService {
    pool: PgPool,
}

impl AnalyticsService {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    pub async fn health_check(&self) -> Result<(), AppError> {
        sqlx::query("SELECT 1").execute(&self.pool).await?;
        Ok(())
    }

    pub async fn fleet_summary(&self) -> Result<FleetSummary, AppError> {
        let summary = sqlx::query_as::<_, FleetSummary>(
            r#"
            SELECT
                COUNT(*)::BIGINT AS total_rows,
                COUNT(DISTINCT drone_id)::BIGINT AS distinct_drones,
                AVG(battery_pct) AS avg_battery_pct,
                MAX(altitude_m) AS max_altitude_m
            FROM drone_telemetry
            WHERE ts >= NOW() - INTERVAL '15 minutes'
            "#,
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(summary)
    }

    pub async fn flight_path(
        &self,
        drone_id: &str,
        from: DateTime<Utc>,
        to: DateTime<Utc>,
    ) -> Result<Vec<FlightPathPoint>, AppError> {
        let points = sqlx::query_as::<_, FlightPathPoint>(
            r#"
            SELECT
                time_bucket('1 second', ts) AS bucket,
                AVG(lat) AS lat,
                AVG(lon) AS lon,
                AVG(altitude_m) AS altitude_m,
                AVG(velocity_mps) AS velocity_mps,
                LAST(battery_pct, ts) AS battery_pct,
                LAST(flight_mode, ts) AS flight_mode
            FROM drone_telemetry
            WHERE drone_id = $1 AND ts >= $2 AND ts <= $3
            GROUP BY bucket
            ORDER BY bucket ASC
            "#,
        )
        .bind(drone_id)
        .bind(from)
        .bind(to)
        .fetch_all(&self.pool)
        .await?;
        Ok(points)
    }

    pub async fn list_alerts(&self, limit: i64) -> Result<Vec<AlertRecord>, AppError> {
        let alerts = sqlx::query_as::<_, AlertRecord>(
            r#"
            SELECT id, drone_id, flight_id, alert_type, severity, message, battery_pct,
                   triggered_at, acknowledged, acknowledged_at
            FROM low_battery_alerts
            ORDER BY triggered_at DESC
            LIMIT $1
            "#,
        )
        .bind(limit.clamp(1, 500))
        .fetch_all(&self.pool)
        .await?;
        Ok(alerts)
    }
}
