mod api;
mod config;
mod database;
mod errors;
mod handlers;
mod messaging;
mod models;
mod services;
mod websocket;

use tokio::{net::TcpListener, sync::broadcast};
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::{
    api::{build_router, AppState},
    config::AppConfig,
    services::AnalyticsService,
};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::from_default_env())
        .with(tracing_subscriber::fmt::layer().json())
        .init();

    let cfg = AppConfig::from_env();
    let pool = database::connect_pool(&cfg.database_url).await?;
    let analytics = AnalyticsService::new(pool);

    let (tx, _rx) = broadcast::channel(2048);
    tokio::spawn(messaging::spawn_nats_relay(
        cfg.nats_url.clone(),
        cfg.nats_subject.clone(),
        tx.clone(),
    ));

    let app = build_router(AppState { analytics, tx });
    let listener = TcpListener::bind(&cfg.http_addr).await?;
    info!("aeropulse rust analytics gateway listening on {}", cfg.http_addr);
    axum::serve(listener, app).await?;
    Ok(())
}
