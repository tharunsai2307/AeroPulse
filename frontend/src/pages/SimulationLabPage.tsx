import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudRain, Pause, Play, RotateCcw, ShieldAlert, Zap } from 'lucide-react';
import { SeverityBadge } from '../components/StatusBadge';
import {
  controlSimulation,
  fetchEnvironment,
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

export function SimulationLabPage() {
  const queryClient = useQueryClient();
  const drones = useAppStore((s) => s.drones);
  const addToast = useAppStore((s) => s.addToast);

  const [selectedDrone, setSelectedDrone] = useState('drone-001');
  const [faultType, setFaultType] = useState(FAULT_TYPES[0]);
  const [speed, setSpeed] = useState(1.0);
  const [windSpeed, setWindSpeed] = useState(3.5);
  const [rainIntensity, setRainIntensity] = useState(0);
  const [gpsInterference, setGpsInterference] = useState(0.02);

  const { data: env } = useQuery({
    queryKey: ['lab-env'],
    queryFn: ({ signal }) => fetchEnvironment(signal),
    refetchInterval: 5000,
  });

  const { data: events } = useQuery({
    queryKey: ['lab-events'],
    queryFn: ({ signal }) => fetchSimulationEvents(undefined, signal),
    refetchInterval: 3000,
  });

  const ctrlMutation = useMutation({
    mutationFn: ({ action, spd }: { action: 'PAUSE' | 'RESUME' | 'RESET' | 'SPEED'; spd?: number }) =>
      controlSimulation(action, spd),
    onSuccess: (_, vars) => {
      addToast(`Simulation ${vars.action} dispatched`, 'info');
      void queryClient.invalidateQueries({ queryKey: ['lab-events'] });
    },
  });

  const envMutation = useMutation({
    mutationFn: (payload: string | Record<string, number | string>) => setEnvironmentPreset(payload),
    onSuccess: (updated) => {
      setWindSpeed(updated.wind_speed_mps);
      setRainIntensity(updated.rain_intensity);
      setGpsInterference(updated.gps_interference);
      void queryClient.invalidateQueries({ queryKey: ['lab-env'] });
      addToast(`Environment updated (${updated.preset})`, 'success');
    },
  });

  const faultMutation = useMutation({
    mutationFn: () => injectFault(selectedDrone, faultType),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['lab-events'] });
      addToast(`Injected ${faultType} on ${selectedDrone}`, 'warning');
    },
  });

  const droneIds = drones.length > 0 ? drones.map((d) => d.drone_id) : ['drone-001', 'drone-002'];

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2 font-mono text-[11px] text-amber-300">
        SIMULATION LAB — All telemetry, weather presets, and fault scenarios below operate on simulated virtual aircraft.
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Playback & Speed Controls */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Simulation Engine Control
          </h2>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <button
              type="button"
              onClick={() => ctrlMutation.mutate({ action: 'RESUME' })}
              className="inline-flex items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 py-2 font-medium text-emerald-300 hover:bg-emerald-500/25"
            >
              <Play className="h-3.5 w-3.5" /> Resume
            </button>
            <button
              type="button"
              onClick={() => ctrlMutation.mutate({ action: 'PAUSE' })}
              className="inline-flex items-center justify-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 py-2 font-medium text-amber-300 hover:bg-amber-500/25"
            >
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
            <button
              type="button"
              onClick={() => ctrlMutation.mutate({ action: 'RESET' })}
              className="inline-flex items-center justify-center gap-1 rounded border border-space-700 bg-space-850 py-2 font-medium text-slate-300 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          </div>

          <div className="space-y-1.5 pt-1 text-xs">
            <div className="flex justify-between font-mono text-slate-300">
              <span>Simulation Speed</span>
              <span className="text-cyan-300">{speed.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.25}
              max={4.0}
              step={0.25}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              onMouseUp={() => ctrlMutation.mutate({ action: 'SPEED', spd: speed })}
              onTouchEnd={() => ctrlMutation.mutate({ action: 'SPEED', spd: speed })}
              className="w-full accent-cyan-400"
            />
            <div className="font-mono text-[11px] text-slate-400">
              Active virtual fleet: {drones.length} drones @ 10 Hz
            </div>
          </div>
        </div>

        {/* Weather & RF Interference */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4 space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <CloudRain className="h-4 w-4 text-cyan-400" /> Environment & RF Controls
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {(['NORMAL', 'CHALLENGING', 'ADVERSE'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => envMutation.mutate(preset)}
                className={`rounded border py-1.5 font-mono text-[11px] ${
                  env?.preset === preset
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-space-700 bg-space-850 text-slate-400'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="space-y-2 text-[11px] font-mono">
            <div>
              <div className="flex justify-between text-slate-300">
                <span>Wind Speed</span>
                <span>{windSpeed.toFixed(1)} m/s</span>
              </div>
              <input
                type="range"
                min={0}
                max={25}
                step={0.5}
                value={windSpeed}
                onChange={(e) => setWindSpeed(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>
            <div>
              <div className="flex justify-between text-slate-300">
                <span>Rain Intensity</span>
                <span>{(rainIntensity * 100).toFixed(0)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={rainIntensity}
                onChange={(e) => setRainIntensity(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>
            <div>
              <div className="flex justify-between text-slate-300">
                <span>GPS Interference</span>
                <span>{(gpsInterference * 100).toFixed(0)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.02}
                value={gpsInterference}
                onChange={(e) => setGpsInterference(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                envMutation.mutate({
                  preset: 'CUSTOM',
                  wind_speed_mps: windSpeed,
                  rain_intensity: rainIntensity,
                  gps_interference: gpsInterference,
                })
              }
              className="w-full rounded border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-cyan-300 hover:bg-cyan-500/20"
            >
              Apply Custom Environment
            </button>
          </div>
        </div>

        {/* Fault Injection */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4 space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <ShieldAlert className="h-4 w-4 text-red-400" /> Hardware & Signal Fault Injection
          </h2>
          <div className="space-y-2.5 text-xs">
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
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded border border-red-500/40 bg-red-500/15 font-medium text-red-300 hover:bg-red-500/25"
            >
              <Zap className="h-3.5 w-3.5" /> Inject {faultType}
            </button>
          </div>
        </div>
      </div>

      {/* Simulation Event Timeline */}
      <div className="rounded-md border border-space-700 bg-space-900 p-4">
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          Simulation Event Timeline
        </h3>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {(events ?? []).map((e) => (
            <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-space-700 bg-space-850 px-3 py-2 text-xs">
              <div className="flex items-center gap-2 font-mono">
                <SeverityBadge severity={e.severity} />
                <span className="font-semibold text-cyan-300">{e.drone_id}</span>
                <span className="text-slate-200">{e.event_type}</span>
              </div>
              <span className="text-[11px] text-slate-400">
                {e.description} → <span className="font-mono text-slate-200">{e.action_taken}</span>
              </span>
              <span className="font-mono text-[10px] text-slate-500">{formatRelativeTime(e.occurred_at)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
