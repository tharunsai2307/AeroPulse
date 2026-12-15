export type FlightMode = 'IDLE' | 'TAKEOFF' | 'MISSION' | 'RTL';
export type DroneStatus = 'ACTIVE' | 'OFFLINE';

export interface DroneState {
  drone_id: string;
  lat: number;
  lon: number;
  altitude_m: number;
  velocity_mps: number;
  battery_pct: number;
  flight_mode: FlightMode;
  last_event_ns: number;
  last_seen: string;
  status: DroneStatus;
  flight_id?: string;
}

export interface FlightPathPoint {
  bucket: string;
  lat: number;
  lon: number;
  altitude_m: number;
  velocity_mps: number;
  battery_pct: number;
  flight_mode: FlightMode;
}

export interface FlightPathResponse {
  drone_id: string;
  from: string;
  to: string;
  bucket_interval: string;
  count: number;
  points: FlightPathPoint[];
}

export type AlertType =
  | 'LOW_BATTERY'
  | 'DRONE_OFFLINE'
  | 'CONNECTION_RESTORED'
  | 'TELEMETRY_ANOMALY';

export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export interface OperationalAlert {
  id: number;
  drone_id: string;
  flight_id: string;
  alert_type: AlertType;
  severity: AlertSeverity;
  message: string;
  battery_pct: number;
  triggered_at: string;
  acknowledged: boolean;
  acknowledged_at?: string;
}

export interface AlertsResponse {
  total: number;
  limit: number;
  offset: number;
  alerts: OperationalAlert[];
}

export interface HealthResponse {
  status: 'healthy' | 'degraded';
  dependencies: {
    nats: string;
    timescaledb: string;
  };
  timestamp: string;
}

export interface SystemMetricsSnapshot {
  timestamp: number;
  receivedTotal: number;
  validTotal: number;
  invalidTotal: number;
  processedTotal: number;
  receivedPerSec: number;
  persistedPerSec: number;
  p50IngestionMs: number;
  p95IngestionMs: number;
  p99IngestionMs: number;
  dbBatchAvgMs: number;
  ingestionBacklog: number;
  storageBacklog: number;
  activeDrones: number;
  offlineDrones: number;
  lowBatteryAlerts: number;
  consumerErrors: number;
  dbBatchErrors: number;
  goMemBytes: number;
  goGoroutines: number;
  processCpuSeconds: number;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  role: string;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  user: AuthUser;
}
