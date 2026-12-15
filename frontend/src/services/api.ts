import { useAppStore } from '../stores/appStore';
import type {
  AlertsResponse,
  AuthResponse,
  DroneState,
  EnvironmentState,
  FlightPathResponse,
  HealthResponse,
  MissionRecord,
  OperationalAlert,
  SimulationEvent,
  SystemMetricsSnapshot,
} from '../types/telemetry';
import { parsePrometheusMetrics } from '../utils/prometheus';
import { devSimulator } from './devSimulator';

function getBaseUrl(): string {
  return useAppStore.getState().settings.apiBaseUrl.replace(/\/$/, '');
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = useAppStore.getState().token;
  const res = await fetch(`${getBaseUrl()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    useAppStore.getState().clearAuth();
    throw new Error('Session expired. Please sign in again.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}: ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  try {
    return await fetchJson<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  } catch (err) {
    if (
      useAppStore.getState().settings.allowDevFallback &&
      username === 'operator' &&
      password === 'aeropulse123'
    ) {
      return {
        token: 'dev-simulator-token',
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        user: { id: 1, username: 'operator', email: 'operator@aeropulse.local', role: 'admin' },
      };
    }
    throw err;
  }
}

export async function registerUser(
  username: string,
  email: string,
  password: string,
): Promise<AuthResponse> {
  return fetchJson<AuthResponse>('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, email, password }),
  });
}

export async function logoutUser(): Promise<void> {
  try {
    await fetchJson('/api/v1/auth/logout', { method: 'POST' });
  } catch {
    // clear local session regardless
  } finally {
    useAppStore.getState().clearAuth();
  }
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
        dependencies: { nats: 'dev-simulator', timescaledb: 'dev-simulator', redis: 'dev-simulator' },
        timestamp: new Date().toISOString(),
      };
    }
    throw err;
  }
}

export async function fetchRustHealth(signal?: AbortSignal): Promise<{ status: string }> {
  try {
    return await fetchJson<{ status: string }>('/analytics-health', { signal });
  } catch {
    return { status: 'unavailable' };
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

export async function fetchMissions(droneId?: string, signal?: AbortSignal): Promise<MissionRecord[]> {
  const q = droneId ? `?drone_id=${encodeURIComponent(droneId)}` : '';
  const data = await fetchJson<{ missions: MissionRecord[] }>(`/api/v1/missions${q}`, { signal });
  return data.missions ?? [];
}

export async function createMission(
  drone_id: string,
  mission_type: string,
  priority = 'NORMAL',
): Promise<MissionRecord> {
  return fetchJson<MissionRecord>('/api/v1/missions', {
    method: 'POST',
    body: JSON.stringify({ drone_id, mission_type, priority }),
  });
}

export async function fetchSimulationEvents(
  droneId?: string,
  signal?: AbortSignal,
): Promise<SimulationEvent[]> {
  const q = droneId ? `?drone_id=${encodeURIComponent(droneId)}` : '';
  const data = await fetchJson<{ events: SimulationEvent[] }>(`/api/v1/events${q}`, { signal });
  return data.events ?? [];
}

export async function fetchEnvironment(signal?: AbortSignal): Promise<EnvironmentState> {
  return fetchJson<EnvironmentState>('/api/v1/environment', { signal });
}

export async function setEnvironmentPreset(
  payload: string | Partial<EnvironmentState>,
): Promise<EnvironmentState> {
  const body = typeof payload === 'string' ? { preset: payload } : payload;
  return fetchJson<EnvironmentState>('/api/v1/environment', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function injectFault(drone_id: string, fault_type: string): Promise<void> {
  await fetchJson('/api/v1/simulations/fault', {
    method: 'POST',
    body: JSON.stringify({ drone_id, fault_type }),
  });
}

export async function controlSimulation(
  action: 'PAUSE' | 'RESUME' | 'RESET' | 'SPEED',
  speed?: number,
): Promise<void> {
  await fetchJson('/api/v1/simulations/control', {
    method: 'POST',
    body: JSON.stringify({ action, speed }),
  });
}
