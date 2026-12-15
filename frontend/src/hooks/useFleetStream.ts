import { useEffect } from 'react';
import { fetchAllDrones, fetchSystemMetrics } from '../services/api';
import { devSimulator } from '../services/devSimulator';
import { useAppStore } from '../stores/appStore';

/**
 * Maintains a real-time WebSocket stream to /ws/telemetry with automatic reconnect.
 * Falls back cleanly to the clearly-labeled Dev Simulator only when backend is unreachable
 * and settings.allowDevFallback is enabled.
 */
export function useFleetStream() {
  const token = useAppStore((s) => s.token);
  const wsBaseUrl = useAppStore((s) => s.settings.wsBaseUrl);
  const allowDevFallback = useAppStore((s) => s.settings.allowDevFallback);
  const setDrones = useAppStore((s) => s.setDrones);
  const setConnectionMode = useAppStore((s) => s.setConnectionMode);
  const pushMetricsSnapshot = useAppStore((s) => s.pushMetricsSnapshot);

  useEffect(() => {
    if (!token) return;
    let ws: WebSocket | null = null;
    let fallbackTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const startFallbackLoop = () => {
      if (fallbackTimer !== null) return;
      const runTick = async () => {
        if (disposed) return;
        try {
          const drones = await fetchAllDrones();
          setDrones(drones);
          setConnectionMode(allowDevFallback ? 'dev-simulator' : 'polling');
        } catch {
          if (allowDevFallback) {
            setDrones(devSimulator.step());
            setConnectionMode('dev-simulator');
          } else {
            setConnectionMode('disconnected');
          }
        }
      };
      void runTick();
      fallbackTimer = window.setInterval(runTick, 1000);
    };

    const stopFallbackLoop = () => {
      if (fallbackTimer !== null) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const connectWs = () => {
      if (disposed) return;
      const cleanBase = wsBaseUrl.replace(/\/$/, '');
      try {
        ws = new WebSocket(`${cleanBase}/ws/telemetry?token=${encodeURIComponent(token)}`);
      } catch {
        startFallbackLoop();
        return;
      }

      ws.onopen = () => {
        stopFallbackLoop();
        setConnectionMode('live-ws');
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'fleet_snapshot' && Array.isArray(msg.drones)) {
            setDrones(msg.drones);
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        ws?.close();
      };

      ws.onclose = () => {
        if (disposed) return;
        startFallbackLoop();
        reconnectTimer = window.setTimeout(connectWs, 5000);
      };
    };

    connectWs();

    // Poll Prometheus metrics every 2s for Overview & System Monitoring charts.
    const metricsTimer = window.setInterval(async () => {
      if (disposed) return;
      try {
        const hist = useAppStore.getState().metricsHistory;
        const prev = hist[hist.length - 1];
        const snap = await fetchSystemMetrics(prev);
        pushMetricsSnapshot(snap);
      } catch {
        // ignore transient metrics fetch errors
      }
    }, 2000);

    return () => {
      disposed = true;
      stopFallbackLoop();
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      clearInterval(metricsTimer);
      ws?.close();
    };
  }, [token, wsBaseUrl, allowDevFallback, setDrones, setConnectionMode, pushMetricsSnapshot]);
}
