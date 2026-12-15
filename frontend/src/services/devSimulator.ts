import type {
  DroneState,
  FlightMode,
  FlightPathPoint,
  OperationalAlert,
  SystemMetricsSnapshot,
} from '../types/telemetry';

/**
 * Clearly separated development fallback simulator.
 * Used ONLY when the live Go/Rust backend is unreachable and "Allow Dev Fallback" is enabled in Settings.
 */
interface SimDrone extends DroneState {
  heading: number;
  offlineUntil: number;
  alertedThisFlight: boolean;
}

const MODES: FlightMode[] = ['IDLE', 'TAKEOFF', 'MISSION', 'RTL'];

class DevFleetSimulator {
  private fleet: SimDrone[] = [];
  private alerts: OperationalAlert[] = [];
  private nextAlertId = 1;
  private lastTick = Date.now();
  private totalReceived = 0;

  constructor() {
    for (let i = 0; i < 100; i++) {
      const id = `drone-${String(i + 1).padStart(3, '0')}`;
      const angle = (i / 100) * Math.PI * 2;
      const mode: FlightMode = i % 15 === 0 ? 'IDLE' : i % 10 === 0 ? 'RTL' : i % 8 === 0 ? 'TAKEOFF' : 'MISSION';
      const battery = i < 4 ? 11 + (i % 3) : 32 + ((i * 7) % 66);
      this.fleet.push({
        drone_id: id,
        lat: 37.7749 + Math.sin(angle) * (0.015 + (i % 7) * 0.004),
        lon: -122.4194 + Math.cos(angle) * (0.02 + (i % 5) * 0.005),
        altitude_m: mode === 'IDLE' ? 0 : 65 + (i % 60),
        velocity_mps: mode === 'IDLE' ? 0 : 9 + (i % 8),
        battery_pct: battery,
        flight_mode: mode,
        last_event_ns: Date.now() * 1_000_000,
        last_seen: new Date().toISOString(),
        status: i === 98 || i === 99 ? 'OFFLINE' : 'ACTIVE',
        flight_id: `${id}-flight-1`,
        heading: angle + 0.5,
        offlineUntil: i === 98 || i === 99 ? Date.now() + 25_000 : 0,
        alertedThisFlight: false,
      });

      if (battery < 15) {
        this.pushAlert(id, `${id}-flight-1`, 'LOW_BATTERY', 'CRITICAL', `Battery dropped to ${battery.toFixed(1)}% during ${mode}`, battery);
        this.fleet[i].alertedThisFlight = true;
      }
    }
    this.pushAlert('drone-099', 'drone-099-flight-1', 'DRONE_OFFLINE', 'WARNING', 'No telemetry received for >10s', 64.2);
  }

  private pushAlert(
    drone_id: string,
    flight_id: string,
    alert_type: OperationalAlert['alert_type'],
    severity: OperationalAlert['severity'],
    message: string,
    battery_pct: number,
  ) {
    this.alerts.unshift({
      id: this.nextAlertId++,
      drone_id,
      flight_id,
      alert_type,
      severity,
      message,
      battery_pct,
      triggered_at: new Date().toISOString(),
      acknowledged: false,
    });
    if (this.alerts.length > 200) this.alerts.pop();
  }

  step(): DroneState[] {
    const now = Date.now();
    const dt = Math.min(2, Math.max(0.1, (now - this.lastTick) / 1000));
    this.lastTick = now;

    for (const d of this.fleet) {
      if (d.offlineUntil > now) {
        d.status = 'OFFLINE';
        continue;
      }
      if (d.status === 'OFFLINE') {
        d.status = 'ACTIVE';
        this.pushAlert(d.drone_id, d.flight_id ?? `${d.drone_id}-flight-2`, 'CONNECTION_RESTORED', 'INFO', 'Telemetry stream resumed', d.battery_pct);
      }

      if (Math.random() < 0.0006) {
        d.offlineUntil = now + 12_000;
        d.status = 'OFFLINE';
        this.pushAlert(d.drone_id, d.flight_id ?? `${d.drone_id}-flight-1`, 'DRONE_OFFLINE', 'WARNING', 'No telemetry received for >10s', d.battery_pct);
        continue;
      }

      if (d.flight_mode === 'IDLE') {
        d.velocity_mps = 0;
        d.altitude_m = 0;
        d.battery_pct = Math.min(100, d.battery_pct + 2.5 * dt);
        if (d.battery_pct > 85 && Math.random() < 0.05) {
          d.flight_mode = 'TAKEOFF';
          d.alertedThisFlight = false;
        }
      } else {
        d.heading += (Math.random() - 0.5) * 0.2;
        const speed = d.flight_mode === 'TAKEOFF' ? 5 : d.flight_mode === 'RTL' ? 10 : 13;
        d.velocity_mps = Number((speed + Math.random() * 2).toFixed(1));
        d.altitude_m = Number(
          Math.max(10, Math.min(140, d.altitude_m + (d.flight_mode === 'TAKEOFF' ? 6 : d.flight_mode === 'RTL' ? -4 : (Math.random() - 0.5) * 2) * dt)).toFixed(1),
        );
        d.battery_pct = Number(Math.max(5, d.battery_pct - 0.08 * dt).toFixed(1));

        const dist = d.velocity_mps * dt;
        d.lat += (dist * Math.cos(d.heading)) / 111320;
        d.lon += (dist * Math.sin(d.heading)) / (111320 * Math.cos((d.lat * Math.PI) / 180));

        if (d.battery_pct < 15 && !d.alertedThisFlight) {
          d.alertedThisFlight = true;
          d.flight_mode = 'RTL';
          this.pushAlert(d.drone_id, d.flight_id ?? `${d.drone_id}-flight-1`, 'LOW_BATTERY', 'CRITICAL', `Battery dropped to ${d.battery_pct.toFixed(1)}% during ${d.flight_mode}`, d.battery_pct);
        } else if (Math.random() < 0.005) {
          d.flight_mode = MODES[(MODES.indexOf(d.flight_mode) + 1) % MODES.length];
        }
      }

      d.last_event_ns = now * 1_000_000;
      d.last_seen = new Date(now).toISOString();
    }

    this.totalReceived += Math.round(980 * dt);
    return this.fleet.map(({ heading: _h, offlineUntil: _o, alertedThisFlight: _a, ...rest }) => ({ ...rest }));
  }

  getAlerts(): OperationalAlert[] {
    return [...this.alerts];
  }

  acknowledgeAlert(id: number): OperationalAlert | null {
    const found = this.alerts.find((a) => a.id === id);
    if (!found) return null;
    found.acknowledged = true;
    found.acknowledged_at = new Date().toISOString();
    return { ...found };
  }

  generateFlightPath(droneId: string, fromIso: string, toIso: string): FlightPathPoint[] {
    const d = this.fleet.find((x) => x.drone_id === droneId) ?? this.fleet[0];
    const start = new Date(fromIso).getTime();
    const end = new Date(toIso).getTime();
    const count = Math.min(300, Math.max(20, Math.floor((end - start) / 1000)));
    const pts: FlightPathPoint[] = [];
    for (let i = 0; i < count; i++) {
      const t = start + i * ((end - start) / count);
      const frac = i / count;
      pts.push({
        bucket: new Date(t).toISOString(),
        lat: d.lat - (1 - frac) * 0.008 + Math.sin(frac * 6) * 0.001,
        lon: d.lon - (1 - frac) * 0.008 + Math.cos(frac * 6) * 0.001,
        altitude_m: Number((40 + Math.sin(frac * Math.PI) * 80).toFixed(1)),
        velocity_mps: Number((10 + Math.sin(frac * 4) * 3).toFixed(1)),
        battery_pct: Number(Math.max(12, 92 - frac * 35).toFixed(1)),
        flight_mode: frac < 0.15 ? 'TAKEOFF' : frac > 0.85 ? 'RTL' : 'MISSION',
      });
    }
    return pts;
  }

  getMetricsSnapshot(): SystemMetricsSnapshot {
    const active = this.fleet.filter((d) => d.status === 'ACTIVE').length;
    return {
      timestamp: Date.now(),
      receivedTotal: this.totalReceived,
      validTotal: this.totalReceived,
      invalidTotal: 0,
      processedTotal: this.totalReceived,
      receivedPerSec: 985 + Math.round(Math.random() * 30),
      persistedPerSec: 980 + Math.round(Math.random() * 30),
      p50IngestionMs: 0.42 + Math.random() * 0.15,
      p95IngestionMs: 1.35 + Math.random() * 0.35,
      p99IngestionMs: 2.8 + Math.random() * 0.8,
      dbBatchAvgMs: 8.4 + Math.random() * 3.0,
      ingestionBacklog: Math.round(Math.random() * 12),
      storageBacklog: Math.round(Math.random() * 180),
      activeDrones: active,
      offlineDrones: this.fleet.length - active,
      lowBatteryAlerts: this.alerts.filter((a) => a.alert_type === 'LOW_BATTERY').length,
      consumerErrors: 0,
      dbBatchErrors: 0,
      goMemBytes: 48 * 1024 * 1024,
      goGoroutines: 118,
      processCpuSeconds: 14.2,
    };
  }
}

export const devSimulator = new DevFleetSimulator();
