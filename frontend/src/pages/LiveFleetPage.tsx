import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Crosshair, ExternalLink } from 'lucide-react';
import { DroneStatusBadge, FlightModeBadge } from '../components/StatusBadge';
import { FleetMap } from '../map/FleetMap';
import { useAppStore } from '../stores/appStore';
import type { DroneStatus, FlightMode } from '../types/telemetry';
import { formatCoords, formatRelativeTime, isCriticalBattery } from '../utils/format';

export function LiveFleetPage() {
  const navigate = useNavigate();
  const drones = useAppStore((s) => s.drones);
  const trails = useAppStore((s) => s.droneTrailHistory);
  const selectedDroneId = useAppStore((s) => s.selectedDroneId);
  const setSelectedDroneId = useAppStore((s) => s.setSelectedDroneId);
  const followSelected = useAppStore((s) => s.settings.followSelectedOnMap);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const [statusFilter, setStatusFilter] = useState<'ALL' | DroneStatus>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | FlightMode>('ALL');

  const filteredDrones = useMemo(
    () =>
      drones.filter((d) => {
        if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
        if (modeFilter !== 'ALL' && d.flight_mode !== modeFilter) return false;
        return true;
      }),
    [drones, statusFilter, modeFilter],
  );

  const selectedDrone = useMemo(
    () => drones.find((d) => d.drone_id === selectedDroneId) ?? null,
    [drones, selectedDroneId],
  );

  const selectedPath = useMemo(() => {
    if (!selectedDroneId) return undefined;
    const pts = trails[selectedDroneId];
    return pts?.map((p): [number, number] => [p.lon, p.lat]);
  }, [selectedDroneId, trails]);

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col gap-3">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Status:</span>
            {(['ALL', 'ACTIVE', 'OFFLINE'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded border px-2 py-1 font-mono text-[11px] ${
                  statusFilter === st
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                    : 'border-space-700 bg-space-850 text-slate-400 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Mode:</span>
            {(['ALL', 'IDLE', 'TAKEOFF', 'MISSION', 'RTL'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`rounded border px-2 py-1 font-mono text-[11px] ${
                  modeFilter === m
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                    : 'border-space-700 bg-space-850 text-slate-400 hover:text-slate-200'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => updateSettings({ followSelectedOnMap: !followSelected })}
            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs ${
              followSelected
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                : 'border-space-700 bg-space-850 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            Follow Selected
          </button>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            Showing {filteredDrones.length} / {drones.length}
          </span>
        </div>
      </div>

      {/* Map + Inspector Split */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="min-h-[420px] lg:col-span-9">
          <FleetMap
            drones={filteredDrones}
            selectedDroneId={selectedDroneId}
            onSelectDrone={setSelectedDroneId}
            followSelected={followSelected}
            pathCoordinates={selectedPath}
            lowBatteryThreshold={threshold}
          />
        </div>

        <div className="flex min-h-0 flex-col rounded-md border border-space-700 bg-space-900 lg:col-span-3">
          {selectedDrone ? (
            <div className="border-b border-space-700 p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm font-semibold text-cyan-300">{selectedDrone.drone_id}</span>
                <button
                  type="button"
                  onClick={() => navigate(`/drones/${encodeURIComponent(selectedDrone.drone_id)}`)}
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline"
                >
                  Details <ExternalLink className="h-3 w-3" />
                </button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <DroneStatusBadge
                  status={selectedDrone.status}
                  critical={isCriticalBattery(selectedDrone, threshold)}
                />
                <FlightModeBadge mode={selectedDrone.flight_mode} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs">
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">BATTERY</dt>
                  <dd className={selectedDrone.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                    {selectedDrone.battery_pct.toFixed(1)}%
                  </dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">ALTITUDE</dt>
                  <dd className="text-slate-100">{selectedDrone.altitude_m.toFixed(1)} m</dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">VELOCITY</dt>
                  <dd className="text-slate-100">{selectedDrone.velocity_mps.toFixed(1)} m/s</dd>
                </div>
                <div className="rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">LAST SEEN</dt>
                  <dd className="text-slate-300">{formatRelativeTime(selectedDrone.last_seen)}</dd>
                </div>
                <div className="col-span-2 rounded border border-space-700 bg-space-850 p-2">
                  <dt className="text-[10px] text-slate-400">COORDINATES</dt>
                  <dd className="text-slate-200">{formatCoords(selectedDrone.lat, selectedDrone.lon)}</dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="border-b border-space-700 p-3.5 text-xs text-slate-400">
              Click any drone on the map or below to inspect live telemetry and flight trail.
            </div>
          )}

          <div className="flex-1 divide-y divide-space-700/60 overflow-y-auto">
            {filteredDrones.map((d) => (
              <button
                key={d.drone_id}
                type="button"
                onClick={() => setSelectedDroneId(d.drone_id)}
                className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-space-850 ${
                  d.drone_id === selectedDroneId ? 'bg-cyan-500/10' : ''
                }`}
              >
                <div>
                  <div className="font-mono font-medium text-slate-200">{d.drone_id}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {d.flight_mode} · {d.altitude_m.toFixed(0)}m
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className={d.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                    {d.battery_pct.toFixed(0)}%
                  </div>
                  <div className="text-[10px] text-slate-500">{d.status}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
