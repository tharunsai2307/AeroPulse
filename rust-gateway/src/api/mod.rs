use axum::{routing::get, Router};
use tokio::sync::broadcast;
use tower_http::cors::{Any, CorsLayer};

use crate::{handlers, models::TelemetryPacket, services::AnalyticsService, websocket};

#[derive(Clone)]
pub struct AppState {
    pub analytics: AnalyticsService,
    pub tx: broadcast::Sender<TelemetryPacket>,
}

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/health", get(handlers::health))
        .route("/api/v1/analytics/summary", get(handlers::fleet_summary))
        .route("/api/v1/analytics/drones/:id/flight-path", get(handlers::flight_path))
        .route("/api/v1/analytics/alerts", get(handlers::list_alerts))
        .route("/ws/stream", get(websocket::ws_stream))
        .with_state(state)
        .layer(cors)
}
