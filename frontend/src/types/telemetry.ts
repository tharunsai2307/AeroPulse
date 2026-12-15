export type FlightMode = 'IDLE' | 'TAKEOFF' | 'MISSION' | 'RTL';
export type DroneStatus = 'ACTIVE' | 'OFFLINE';

export interface DroneState {
  drone_id: string;
  model?: string;
  lat: number;
  lon: number;
  altitude_m: number;
  velocity_mps: number;
  heading_deg?: number;
  battery_pct: number;
  remaining_flight_sec?: number;
  gps_signal_pct?: number;
  network_signal_pct?: number;
  motor_health_pct?: number;
  sensor_health_pct?: number;
  internal_temp_c?: number;
  flight_mode: FlightMode;
  flight_state?: string;
  mission_id?: string;
  mission_type?: string;
  last_event_ns: number;
  last_seen: string;
  status: DroneStatus;
  flight_id?: string;
}

export interface MissionRecord {
  mission_id: string;
  drone_id: string;
  mission_type: string;
  status: string;
  priority: string;
  start_lat: number;
  start_lon: number;
  dest_lat: number;
  dest_lon: number;
  min_altitude_m: number;
  max_altitude_m: number;
  started_at: string;
  completed_at?: string;
}

export interface SimulationEvent {
  id: number;
  drone_id: string;
  event_type: string;
  severity: AlertSeverity;
  description: string;
  action_taken: string;
  occurred_at: string;
}

export interface EnvironmentState {
  preset: 'NORMAL' | 'CHALLENGING' | 'ADVERSE' | string;
  wind_speed_mps: number;
  wind_dir_deg: number;
  rain_intensity: number;
  visibility_m: number;
  ambient_temp_c: number;
  gps_interference: number;
  network_interference: number;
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
    redis?: string;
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
