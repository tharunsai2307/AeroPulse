import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudRain, Compass, ShieldAlert, Target, Zap } from 'lucide-react';
import { SeverityBadge } from '../components/StatusBadge';
import {
  createMission,
  fetchEnvironment,
  fetchMissions,
  fetchSimulationEvents,
  injectFault,
  setEnvironmentPreset,
} from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatRelativeTime } from '../utils/format';

const FAULT_TYPES = [
  'GPS_DEGRADATION',
  'COMM_LOSS',
  'BATTERY_DEGRADATION',
  'MOTOR_FAILURE',
  'SENSOR_MALFUNCTION',
  'OVERHEATING',
  'GEOFENCE_VIOLATION',
];

const MISSION_TYPES = [
  'AGRICULTURAL_SURVEY',
  'INFRASTRUCTURE_INSPECTION',
  'SEARCH_AND_RESCUE',
  'DELIVERY',
];

export function MissionsSimPage() {
  const queryClient = useQueryClient();
  const drones = useAppStore((s) => s.drones);
  const [selectedDrone, setSelectedDrone] = useState('drone-001');
  const [missionType, setMissionType] = useState(MISSION_TYPES[0]);
  const [priority, setPriority] = useState('NORMAL');
  const [faultType, setFaultType] = useState(FAULT_TYPES[0]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: env } = useQuery({
    queryKey: ['sim-env'],
    queryFn: ({ signal }) => fetchEnvironment(signal),
    refetchInterval: 5000,
  });

  const { data: missions } = useQuery({
    queryKey: ['missions'],
    queryFn: ({ signal }) => fetchMissions(undefined, signal),
    refetchInterval: 4000,
  });

  const { data: events } = useQuery({
    queryKey: ['sim-events'],
    queryFn: ({ signal }) => fetchSimulationEvents(undefined, signal),
    refetchInterval: 3000,
  });

  const envMutation = useMutation({
    mutationFn: (preset: string) => setEnvironmentPreset(preset),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['sim-env'] });
      setFeedback(`Environment preset switched to ${updated.preset}`);
    },
  });

  const missionMutation = useMutation({
    mutationFn: () => createMission(selectedDrone, missionType, priority),
    onSuccess: (m) => {
      void queryClient.invalidateQueries({ queryKey: ['missions'] });
      setFeedback(`Assigned ${m.mission_id} (${m.mission_type}) to ${m.drone_id}`);
    },
    onError: (err) => setFeedback(`Mission rejected: ${(err as Error).message}`),
  });

  const faultMutation = useMutation({
    mutationFn: () => injectFault(selectedDrone, faultType),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sim-events'] });
      setFeedback(`Injected ${faultType} on ${selectedDrone}`);
    },
  });

  const droneIds = drones.length > 0 ? drones.map((d) => d.drone_id) : ['drone-001', 'drone-002'];

  return (
    <div className="space-y-4">
      {feedback && (
        <div className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 font-mono text-xs text-cyan-300">
          {feedback}
        </div>
      )}

      {/* Top Control Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Environment Presets */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <CloudRain className="h-4 w-4 text-cyan-400" />
            Simulated Environment
          </h2>
          <p className="mt-1 text-[11px] text-slate-500">
            Simulated conditions for testing; not real-world weather.
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {(['NORMAL', 'CHALLENGING', 'ADVERSE'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={envMutation.isPending}
                onClick={() => envMutation.mutate(preset)}
                className={`rounded border py-1.5 font-mono text-[11px] font-medium ${
                  env?.preset === preset
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-space-700 bg-space-850 text-slate-400 hover:text-slate-200'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          {env && (
            <dl className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] text-slate-300">
              <div>Wind: {env.wind_speed_mps.toFixed(1)} m/s @ {env.wind_dir_deg}°</div>
              <div>Rain: {(env.rain_intensity * 100).toFixed(0)}%</div>
              <div>Temp: {env.ambient_temp_c.toFixed(1)}°C</div>
              <div>GPS/RF Noise: {(env.gps_interference * 100).toFixed(0)}%</div>
            </dl>
          )}
        </div>

        {/* Mission Assignment */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Target className="h-4 w-4 text-emerald-400" />
            Assign Mission Scenario
          </h2>
          <div className="mt-3 space-y-2.5 text-xs">
            <select
              value={selectedDrone}
              onChange={(e) => setSelectedDrone(e.target.value)}
              className="h-8 w-full rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
            >
              {droneIds.map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={missionType}
                onChange={(e) => setMissionType(e.target.value)}
                className="h-8 rounded border border-space-700 bg-space-950 px-2 font-mono text-[11px] text-slate-200"
              >
                {MISSION_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="h-8 rounded border border-space-700 bg-space-950 px-2 font-mono text-[11px] text-slate-200"
              >
                <option value="NORMAL">NORMAL</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <button
              type="button"
              disabled={missionMutation.isPending}
              onClick={() => missionMutation.mutate()}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/15 font-medium text-emerald-300 hover:bg-emerald-500/25"
            >
              <Compass className="h-3.5 w-3.5" /> Dispatch Waypoint Mission
            </button>
          </div>
        </div>

        {/* Fault & Emergency Injection */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <ShieldAlert className="h-4 w-4 text-red-400" />
            Inject Failure / Emergency
          </h2>
          <div className="mt-3 space-y-2.5 text-xs">
            <select
              value={selectedDrone}
              onChange={(e) => setSelectedDrone(e.target.value)}
              className="h-8 w-full rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
            >
              {droneIds.map((id) => (
                <option key={id} value={id}>{id}</option>
              ))}
            </select>
            <select
              value={faultType}
              onChange={(e) => setFaultType(e.target.value)}
              className="h-8 w-full rounded border border-space-700 bg-space-950 px-2.5 font-mono text-[11px] text-slate-200"
            >
              {FAULT_TYPES.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={faultMutation.isPending}
              onClick={() => faultMutation.mutate()}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded border border-red-500/40 bg-red-500/15 font-medium text-red-300 hover:bg-red-500/25"
            >
              <Zap className="h-3.5 w-3.5" /> Trigger Scenario on {selectedDrone}
            </button>
          </div>
        </div>
      </div>

      {/* Tables: Simulation Events & Active Missions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Simulation & Fleet Intelligence Events
          </h3>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {(events ?? []).map((e) => (
              <div key={e.id} className="rounded border border-space-700 bg-space-850 px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-mono">
                    <SeverityBadge severity={e.severity} />
                    <span className="font-semibold text-cyan-300">{e.drone_id}</span>
                    <span className="text-slate-300">{e.event_type}</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">{formatRelativeTime(e.occurred_at)}</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {e.description} · <span className="font-mono text-slate-300">{e.action_taken}</span>
                </p>
              </div>
            ))}
            {(events ?? []).length === 0 && (
              <p className="py-8 text-center text-xs text-slate-500">No simulation events recorded yet.</p>
            )}
          </div>
        </div>

        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Assigned Missions
          </h3>
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-space-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-1.5">Mission</th>
                  <th className="py-1.5">Drone</th>
                  <th className="py-1.5">Type</th>
                  <th className="py-1.5">Priority</th>
                  <th className="py-1.5">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-space-700/60">
                {(missions ?? []).map((m) => (
                  <tr key={m.mission_id}>
                    <td className="py-2 text-cyan-300">{m.mission_id}</td>
                    <td className="py-2 text-slate-200">{m.drone_id}</td>
                    <td className="py-2 text-[11px] text-slate-300">{m.mission_type}</td>
                    <td className="py-2 text-slate-300">{m.priority}</td>
                    <td className="py-2 text-slate-400">{formatRelativeTime(m.started_at)}</td>
                  </tr>
                ))}
                {(missions ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No custom missions assigned yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
