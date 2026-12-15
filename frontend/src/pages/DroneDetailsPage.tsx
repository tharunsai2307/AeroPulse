import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Battery, Gauge, Mountain, Navigation } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { KpiCard } from '../components/KpiCard';
import { DroneStatusBadge, FlightModeBadge, SeverityBadge } from '../components/StatusBadge';
import { FleetMap } from '../map/FleetMap';
import { fetchAlerts } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatCoords, formatRelativeTime, isCriticalBattery } from '../utils/format';

interface HistorySample {
  time: string;
  battery: number;
  altitude: number;
  velocity: number;
  mode: string;
}

export function DroneDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const droneId = id ? decodeURIComponent(id) : '';

  const drones = useAppStore((s) => s.drones);
  const trails = useAppStore((s) => s.droneTrailHistory);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const drone = useMemo(() => drones.find((d) => d.drone_id === droneId) ?? null, [drones, droneId]);
  const [samples, setSamples] = useState<HistorySample[]>([]);

  useEffect(() => {
    setSamples([]);
  }, [droneId]);

  useEffect(() => {
    if (!drone) return;
    setSamples((prev) => {
      const next: HistorySample[] = [
        ...prev,
        {
          time: new Date().toLocaleTimeString([], { minute: '2-digit', second: '2-digit' }),
          battery: drone.battery_pct,
          altitude: drone.altitude_m,
          velocity: drone.velocity_mps,
          mode: drone.flight_mode,
        },
      ];
      return next.length > 40 ? next.slice(next.length - 40) : next;
    });
  }, [drone]);

  const { data: alertsData } = useQuery({
    queryKey: ['drone-alerts', droneId],
    queryFn: ({ signal }) => fetchAlerts(droneId, 20, 0, signal),
    enabled: Boolean(droneId),
    refetchInterval: 4000,
  });

  const batteryChart: EChartsOption = useMemo(
    () => ({
      grid: { left: 40, right: 14, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      xAxis: { type: 'category', data: samples.map((s) => s.time), axisLabel: { color: '#64748b', fontSize: 10 } },
      yAxis: { type: 'value', min: 0, max: 100, axisLabel: { color: '#64748b', fontSize: 10 }, splitLine: { lineStyle: { color: '#141e33' } } },
      series: [
        {
          name: 'Battery %',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: samples.map((s) => s.battery),
          lineStyle: { color: '#10b981', width: 2 },
          areaStyle: { color: 'rgba(16, 185, 129, 0.08)' },
        },
      ],
    }),
    [samples],
  );

  const altitudeChart: EChartsOption = useMemo(
    () => ({
      grid: { left: 40, right: 14, top: 14, bottom: 24 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      xAxis: { type: 'category', data: samples.map((s) => s.time), axisLabel: { color: '#64748b', fontSize: 10 } },
      yAxis: { type: 'value', axisLabel: { color: '#64748b', fontSize: 10 }, splitLine: { lineStyle: { color: '#141e33' } } },
      series: [
        {
          name: 'Altitude (m)',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: samples.map((s) => s.altitude),
          lineStyle: { color: '#22d3ee', width: 2 },
          areaStyle: { color: 'rgba(34, 211, 238, 0.08)' },
        },
      ],
    }),
    [samples],
  );

  if (!drone) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => navigate('/registry')}
          className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Registry
        </button>
        <div className="rounded-md border border-space-700 bg-space-900 p-8 text-center text-sm text-slate-400">
          Drone <span className="font-mono text-slate-200">{droneId}</span> is not currently in live state.
        </div>
      </div>
    );
  }

  const trailCoords = (trails[drone.drone_id] ?? []).map((p): [number, number] => [p.lon, p.lat]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="rounded border border-space-700 bg-space-850 p-1.5 text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-base font-semibold text-cyan-300">{drone.drone_id}</span>
              {drone.model && (
                <span className="rounded border border-space-700 bg-space-850 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  {drone.model}
                </span>
              )}
              <DroneStatusBadge status={drone.status} critical={isCriticalBattery(drone, threshold)} />
              <FlightModeBadge mode={drone.flight_mode} />
              {drone.flight_state && (
                <span className="rounded border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 font-mono text-[10px] text-blue-300">
                  {drone.flight_state}
                </span>
              )}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {formatCoords(drone.lat, drone.lon)} · Last telemetry {formatRelativeTime(drone.last_seen)}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate(`/history?drone=${encodeURIComponent(drone.drone_id)}`)}
          className="rounded border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
        >
          Open Flight History
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Battery / Remaining"
          value={`${drone.battery_pct.toFixed(1)}%`}
          subtext={
            drone.remaining_flight_sec
              ? `~${Math.floor(drone.remaining_flight_sec / 60)}m ${drone.remaining_flight_sec % 60}s est.`
              : undefined
          }
          icon={Battery}
          accent={drone.battery_pct < threshold ? 'red' : 'green'}
        />
        <KpiCard
          label="Altitude / Heading"
          value={`${drone.altitude_m.toFixed(1)} m`}
          subtext={`Heading ${(drone.heading_deg ?? 0).toFixed(0)}°`}
          icon={Mountain}
          accent="cyan"
        />
        <KpiCard
          label="Velocity / Temp"
          value={`${drone.velocity_mps.toFixed(1)} m/s`}
          subtext={`Internal ${(drone.internal_temp_c ?? 25).toFixed(1)}°C`}
          icon={Gauge}
          accent="blue"
        />
        <KpiCard
          label="Link & Health"
          value={`GPS ${(drone.gps_signal_pct ?? 100).toFixed(0)}% · Net ${(drone.network_signal_pct ?? 100).toFixed(0)}%`}
          subtext={`Motor ${(drone.motor_health_pct ?? 100).toFixed(0)}% · Sensor ${(drone.sensor_health_pct ?? 100).toFixed(0)}%`}
          icon={Navigation}
          accent="slate"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="h-[340px] lg:col-span-6">
          <FleetMap
            drones={[drone]}
            selectedDroneId={drone.drone_id}
            followSelected
            pathCoordinates={trailCoords}
            lowBatteryThreshold={threshold}
          />
        </div>

        <div className="space-y-4 lg:col-span-6">
          <div className="rounded-md border border-space-700 bg-space-900 p-3.5">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Live Battery Telemetry (%)
            </h3>
            <EChartBox option={batteryChart} height={135} />
          </div>
          <div className="rounded-md border border-space-700 bg-space-900 p-3.5">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Live Altitude Telemetry (m)
            </h3>
            <EChartBox option={altitudeChart} height={135} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Recent Telemetry Frames
          </h3>
          <div className="max-h-56 overflow-y-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-space-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5">Time</th>
                  <th className="py-1.5">Mode</th>
                  <th className="py-1.5">Alt (m)</th>
                  <th className="py-1.5">Vel (m/s)</th>
                  <th className="py-1.5">Bat (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-space-700/60">
                {[...samples].reverse().slice(0, 12).map((s, idx) => (
                  <tr key={`${s.time}-${idx}`}>
                    <td className="py-1.5 text-slate-400">{s.time}</td>
                    <td className="py-1.5 text-slate-200">{s.mode}</td>
                    <td className="py-1.5 text-slate-200">{s.altitude.toFixed(1)}</td>
                    <td className="py-1.5 text-slate-200">{s.velocity.toFixed(1)}</td>
                    <td className="py-1.5 text-emerald-400">{s.battery.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Drone Alert History
          </h3>
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {(alertsData?.alerts ?? []).map((a) => (
              <div key={a.id} className="flex items-center justify-between rounded border border-space-700 bg-space-850 px-3 py-2">
                <div>
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={a.severity} />
                    <span className="font-mono text-xs text-slate-200">{a.alert_type}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">{a.message}</p>
                </div>
                <span className="font-mono text-[10px] text-slate-500">{formatRelativeTime(a.triggered_at)}</span>
              </div>
            ))}
            {(alertsData?.alerts ?? []).length === 0 && (
              <p className="py-6 text-center text-xs text-slate-500">No alerts recorded for {drone.drone_id}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
