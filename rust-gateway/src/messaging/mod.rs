use async_nats::Client;
use futures_util::StreamExt;
use tokio::sync::broadcast;
use tracing::warn;

use crate::models::TelemetryPacket;

pub async fn spawn_nats_relay(
    nats_url: String,
    subject: String,
    tx: broadcast::Sender<TelemetryPacket>,
) {
    loop {
        match async_nats::connect(&nats_url).await {
            Ok(client) => {
                if let Err(err) = relay_loop(client, &subject, &tx).await {
                    warn!("NATS relay loop ended: {err}");
                }
            }
            Err(err) => {
                warn!("failed to connect to NATS at {nats_url}: {err}");
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    }
}

async fn relay_loop(
    client: Client,
    subject: &str,
    tx: &broadcast::Sender<TelemetryPacket>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut sub = client.subscribe(subject.to_string()).await?;
    while let Some(msg) = sub.next().await {
        if let Ok(pkt) = serde_json::from_slice::<TelemetryPacket>(&msg.payload) {
            let _ = tx.send(pkt);
        }
    }
    Ok(())
}
