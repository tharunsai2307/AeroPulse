import { useAppStore } from '../stores/appStore';
import type {
  AlertsResponse,
  DroneState,
  FlightPathResponse,
  HealthResponse,
  OperationalAlert,
  SystemMetricsSnapshot,
} from '../types/telemetry';
import { parsePrometheusMetrics } from '../utils/prometheus';
import { devSimulator } from './devSimulator';

function getBaseUrl(): string {
  return useAppStore.getState().settings.apiBaseUrl.replace(/\/$/, '');
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchAllDrones(signal?: AbortSignal): Promise<DroneState[]> {
  try {
    const data = await fetchJson<{ count: number; drones: DroneState[] }>('/api/v1/drones', { signal });
    return data.drones ?? [];
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      return devSimulator.step();
    }
    throw err;
  }
}

export async function fetchActiveDrones(signal?: AbortSignal): Promise<DroneState[]> {
  try {
    const data = await fetchJson<{ count: number; drones: DroneState[] }>('/api/v1/drones/active', { signal });
    return data.drones ?? [];
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      return devSimulator.step().filter((d) => d.status === 'ACTIVE');
    }
    throw err;
  }
}

export async function fetchFlightPath(
  droneId: string,
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<FlightPathResponse> {
  const params = new URLSearchParams({ from, to });
  try {
    return await fetchJson<FlightPathResponse>(
      `/api/v1/drones/${encodeURIComponent(droneId)}/flight-path?${params.toString()}`,
      { signal },
    );
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      const points = devSimulator.generateFlightPath(droneId, from, to);
      return {
        drone_id: droneId,
        from,
        to,
        bucket_interval: '1s',
        count: points.length,
        points,
      };
    }
    throw err;
  }
}

export async function fetchAlerts(
  droneId?: string,
  limit = 100,
  offset = 0,
  signal?: AbortSignal,
): Promise<AlertsResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  if (droneId) params.set('drone_id', droneId);

  try {
    return await fetchJson<AlertsResponse>(`/api/v1/alerts?${params.toString()}`, { signal });
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      const all = devSimulator
        .getAlerts()
        .filter((a) => !droneId || a.drone_id.includes(droneId));
      return {
        total: all.length,
        limit,
        offset,
        alerts: all.slice(offset, offset + limit),
      };
    }
    throw err;
  }
}

export async function acknowledgeAlert(id: number): Promise<OperationalAlert> {
  try {
    return await fetchJson<OperationalAlert>(`/api/v1/alerts/${id}/ack`, {
      method: 'POST',
    });
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      const updated = devSimulator.acknowledgeAlert(id);
      if (updated) return updated;
    }
    throw err;
  }
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  try {
    return await fetchJson<HealthResponse>('/health', { signal });
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      return {
        status: 'degraded',
        dependencies: { nats: 'dev-simulator', timescaledb: 'dev-simulator' },
        timestamp: new Date().toISOString(),
      };
    }
    throw err;
  }
}

export async function fetchSystemMetrics(
  prev?: SystemMetricsSnapshot,
  signal?: AbortSignal,
): Promise<SystemMetricsSnapshot> {
  try {
    const res = await fetch(`${getBaseUrl()}/metrics`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    return parsePrometheusMetrics(text, prev);
  } catch (err) {
    if (useAppStore.getState().settings.allowDevFallback) {
      return devSimulator.getMetricsSnapshot();
    }
    throw err;
  }
}
