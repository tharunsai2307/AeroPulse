import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Battery,
  Crosshair,
  ExternalLink,
  Layers,
  PauseCircle,
  Plane,
  Radio,
  Target,
  WifiOff,
} from 'lucide-react';
import { KpiCard } from '../components/KpiCard';
import { DroneStatusBadge, FlightModeBadge } from '../components/StatusBadge';
import { FleetMap } from '../map/FleetMap';
import { fetchAlerts, fetchMissions } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatCoords, formatRelativeTime, isCriticalBattery } from '../utils/format';

export function CommandCenterPage() {
  const navigate = useNavigate();
  const drones = useAppStore((s) => s.drones);
  const trails = useAppStore((s) => s.droneTrailHistory);
  const metricsHistory = useAppStore((s) => s.metricsHistory);
  const selectedDroneId = useAppStore((s) => s.selectedDroneId);
  const setSelectedDroneId = useAppStore((s) => s.setSelectedDroneId);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const [followSelected, setFollowSelected] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [showGeofence, setShowGeofence] = useState(true);
  const [showWaypoints, setShowWaypoints] = useState(true);
  const [showPaths, setShowPaths] = useState(true);

  const { data: missions } = useQuery({
    queryKey: ['cmd-missions'],
    queryFn: ({ signal }) => fetchMissions(undefined, signal),
    refetchInterval: 6000,
  });

  const { data: alertsData } = useQuery({
    queryKey: ['cmd-alerts'],
    queryFn: ({ signal }) => fetchAlerts(undefined, 50, 0, signal),
    refetchInterval: 5000,
  });

  const latestMetric = metricsHistory[metricsHistory.length - 1];

  const kpis = useMemo(() => {
    const total = drones.length;
    const standby = drones.filter(
      (d) =>
        d.status === 'ACTIVE' &&
        (d.flight_state === 'GROUNDED' ||
          d.flight_state === 'CHARGING' ||
          d.flight_state === 'PREFLIGHT_CHECK' ||
          d.flight_mode === 'IDLE'),
    ).length;
    const active = drones.filter((d) => d.status === 'ACTIVE').length;
    const offline = drones.filter((d) => d.status === 'OFFLINE').length;
    const avgBattery =
      total > 0 ? drones.reduce((acc, d) => acc + d.battery_pct, 0) / total : 0;
    const criticalAlerts = (alertsData?.alerts ?? []).filter(
      (a) => a.severity === 'CRITICAL' && !a.acknowledged,
    ).length;
    const activeMissions = (missions ?? []).filter((m) => m.status === 'ACTIVE').length;
    return { total, active, standby, offline, avgBattery, criticalAlerts, activeMissions };
  }, [drones, alertsData, missions]);

  const selectedDrone = useMemo(
    () => drones.find((d) => d.drone_id === selectedDroneId) ?? null,
    [drones, selectedDroneId],
  );

  const selectedPath = useMemo(() => {
    if (!selectedDroneId) return undefined;
    return trails[selectedDroneId]?.map((p): [number, number] => [p.lon, p.lat]);
  }, [selectedDroneId, trails]);

  const destinations = useMemo(
    () =>
      (missions ?? [])
        .filter((m) => m.status === 'ACTIVE')
        .slice(0, 20)
        .map((m) => ({ lat: m.dest_lat, lon: m.dest_lon, label: m.mission_id })),
    [missions],
  );

  return (
    <div className="flex h-full flex-col gap-3">
      {/* 8-KPI Command Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
        <KpiCard label="Total Drones" value={kpis.total} icon={Plane} accent="blue" />
        <KpiCard label="Active" value={kpis.active} icon={Radio} accent="green" />
        <KpiCard label="Standby" value={kpis.standby} icon={PauseCircle} accent="slate" />
        <KpiCard label="Offline" value={kpis.offline} icon={WifiOff} accent="amber" />
        <KpiCard label="Active Missions" value={kpis.activeMissions} icon={Target} accent="cyan" />
        <KpiCard label="Critical Alerts" value={kpis.criticalAlerts} icon={AlertTriangle} accent="red" />
        <KpiCard label="Avg Battery" value={`${kpis.avgBattery.toFixed(1)}%`} icon={Battery} accent="green" />
        <KpiCard
          label="Throughput"
          value={`${Math.round(latestMetric?.receivedPerSec ?? 0)} /s`}
          icon={Activity}
          accent="cyan"
        />
      </div>

      {/* Central Geospatial Map + Inspector */}
      <div className="grid min-h-[500px] flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="relative flex flex-col lg:col-span-9">
          {/* Map Layer Toolbar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-space-700 bg-space-900 px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-mono uppercase text-slate-400">
                <Layers className="h-3.5 w-3.5 text-cyan-400" /> Layers:
              </span>
              {[
                ['Labels', showLabels, setShowLabels],
                ['Geofence & No-Fly', showGeofence, setShowGeofence],
                ['Flight Paths', showPaths, setShowPaths],
                ['Destinations', showWaypoints, setShowWaypoints],
              ].map(([label, val, setter]) => (
                <button
                  key={label as string}
                  type="button"
                  onClick={() => (setter as (v: boolean) => void)(!(val as boolean))}
                  className={`rounded border px-2 py-0.5 font-mono ${
                    val
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                      : 'border-space-700 bg-space-850 text-slate-400'
                  }`}
                >
                  {label as string}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setFollowSelected((v) => !v)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono ${
                followSelected
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-space-700 bg-space-850 text-slate-400'
              }`}
            >
              <Crosshair className="h-3 w-3" /> Follow Selected
            </button>
          </div>

          <div className="min-h-[440px] flex-1">
            <FleetMap
              drones={drones}
              selectedDroneId={selectedDroneId}
              onSelectDrone={setSelectedDroneId}
              followSelected={followSelected}
              pathCoordinates={selectedPath}
              destinations={destinations}
              lowBatteryThreshold={threshold}
              showLabels={showLabels}
              showGeofence={showGeofence}
              showWaypoints={showWaypoints}
              showPaths={showPaths}
            />
          </div>
        </div>

        {/* Right Tactical Inspector */}
        <div className="flex flex-col rounded-md border border-space-700 bg-space-900 lg:col-span-3">
          <div className="border-b border-space-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Aircraft Tactical Inspector
          </div>
          {selectedDrone ? (
            <div className="space-y-3 p-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-mono text-sm font-semibold text-cyan-300">{selectedDrone.drone_id}</div>
                  <div className="font-mono text-[10px] text-slate-400">{selectedDrone.model ?? 'AeroPulse-X4'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/drones/${encodeURIComponent(selectedDrone.drone_id)}`)}
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline"
                >
                  Full View <ExternalLink className="h-3 w-3" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <DroneStatusBadge
                  status={selectedDrone.status}
                  critical={isCriticalBattery(selectedDrone, threshold)}
                />
                <FlightModeBadge mode={selectedDrone.flight_mode} />
                {selectedDrone.flight_state && (
                  <span className="rounded border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 font-mono text-[10px] text-blue-300">
                    {selectedDrone.flight_state}
                  </span>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-2 font-mono text-xs">
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">BATTERY</dt>
                  <dd className={selectedDrone.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                    {selectedDrone.battery_pct.toFixed(1)}%
                  </dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">ALT / VEL</dt>
                  <dd className="text-slate-100">
                    {selectedDrone.altitude_m.toFixed(0)}m · {selectedDrone.velocity_mps.toFixed(1)}m/s
                  </dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">GPS / NET</dt>
                  <dd className="text-slate-200">
                    {(selectedDrone.gps_signal_pct ?? 100).toFixed(0)}% / {(selectedDrone.network_signal_pct ?? 100).toFixed(0)}%
                  </dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">TEMP</dt>
                  <dd className="text-slate-200">{(selectedDrone.internal_temp_c ?? 28).toFixed(1)}°C</dd>
                </div>
                <div className="col-span-2 rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">LOCATION</dt>
                  <dd className="text-slate-200">{formatCoords(selectedDrone.lat, selectedDrone.lon)}</dd>
                </div>
                <div className="col-span-2 rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">MISSION / SEEN</dt>
                  <dd className="truncate text-slate-300">
                    {selectedDrone.mission_id || 'Standby'} · {formatRelativeTime(selectedDrone.last_seen)}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="p-4 text-xs text-slate-400">
              Select any aircraft on the map or choose from the quick list below.
            </div>
          )}

          <div className="flex-1 divide-y divide-space-700/60 overflow-y-auto border-t border-space-700">
            {drones.slice(0, 30).map((d) => (
              <button
                key={d.drone_id}
                type="button"
                onClick={() => setSelectedDroneId(d.drone_id)}
                className={`flex w-full items-center justify-between px-3.5 py-2 text-left font-mono text-xs hover:bg-space-850 ${
                  d.drone_id === selectedDroneId ? 'bg-cyan-500/10' : ''
                }`}
              >
                <span className="text-slate-200">{d.drone_id}</span>
                <span className={d.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                  {d.battery_pct.toFixed(0)}%
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
