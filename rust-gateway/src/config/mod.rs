use std::env;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub http_addr: String,
    pub database_url: String,
    pub nats_url: String,
    pub nats_subject: String,
}

impl AppConfig {
    pub fn from_env() -> Self {
        Self {
            http_addr: env::var("RUST_HTTP_ADDR").unwrap_or_else(|_| "0.0.0.0:8081".into()),
            database_url: env::var("DATABASE_URL").unwrap_or_else(|_| {
                "postgres://aeropulse:aeropulse@timescaledb:5432/aeropulse".into()
            }),
            nats_url: env::var("NATS_URL").unwrap_or_else(|_| "nats://nats:4222".into()),
            nats_subject: env::var("NATS_SUBJECT").unwrap_or_else(|_| "telemetry.drones.>".into()),
        }
    }
}
