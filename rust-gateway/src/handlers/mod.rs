use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{api::AppState, errors::AppError};

#[derive(Deserialize)]
pub struct FlightPathParams {
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct AlertsParams {
    pub limit: Option<i64>,
}

pub async fn health(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    state.analytics.health_check().await?;
    Ok(Json(json!({
        "status": "healthy",
        "service": "aeropulse-rust-analytics",
        "timestamp": Utc::now(),
    })))
}

pub async fn fleet_summary(State(state): State<AppState>) -> Result<Json<Value>, AppError> {
    let summary = state.analytics.fleet_summary().await?;
    Ok(Json(json!(summary)))
}

pub async fn flight_path(
    State(state): State<AppState>,
    Path(drone_id): Path<String>,
    Query(params): Query<FlightPathParams>,
) -> Result<Json<Value>, AppError> {
    let to = params.to.unwrap_or_else(Utc::now);
    let from = params.from.unwrap_or_else(|| to - Duration::minutes(15));
    if from >= to {
        return Err(AppError::BadRequest("'from' must be before 'to'".into()));
    }
    let points = state.analytics.flight_path(&drone_id, from, to).await?;
    Ok(Json(json!({
        "drone_id": drone_id,
        "from": from,
        "to": to,
        "count": points.len(),
        "points": points,
    })))
}

pub async fn list_alerts(
    State(state): State<AppState>,
    Query(params): Query<AlertsParams>,
) -> Result<Json<Value>, AppError> {
    let alerts = state.analytics.list_alerts(params.limit.unwrap_or(50)).await?;
    Ok(Json(json!({
        "count": alerts.len(),
        "alerts": alerts,
    })))
}
