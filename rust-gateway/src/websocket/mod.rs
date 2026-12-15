use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
};

use crate::api::AppState;

pub async fn ws_stream(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(mut socket: WebSocket, state: AppState) {
    let mut rx = state.tx.subscribe();
    while let Ok(pkt) = rx.recv().await {
        if let Ok(payload) = serde_json::to_string(&pkt) {
            if socket.send(Message::Text(payload)).await.is_err() {
                break;
            }
        }
    }
}
