import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Compass, Target } from 'lucide-react';
import { FleetMap } from '../map/FleetMap';
import { createMission, fetchMissions } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatCoords, formatRelativeTime } from '../utils/format';

const MISSION_TYPES = [
  'AGRICULTURAL_SURVEY',
  'INFRASTRUCTURE_INSPECTION',
  'SEARCH_AND_RESCUE',
  'DELIVERY',
];

export function MissionControlPage() {
  const queryClient = useQueryClient();
  const drones = useAppStore((s) => s.drones);
  const addToast = useAppStore((s) => s.addToast);

  const [droneId, setDroneId] = useState('drone-001');
  const [missionType, setMissionType] = useState(MISSION_TYPES[0]);
  const [priority, setPriority] = useState('NORMAL');
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);

  const { data: missions, isLoading } = useQuery({
    queryKey: ['mission-control-list'],
    queryFn: ({ signal }) => fetchMissions(undefined, signal),
    refetchInterval: 4000,
  });

  const assignMutation = useMutation({
    mutationFn: () => createMission(droneId, missionType, priority),
    onSuccess: (m) => {
      void queryClient.invalidateQueries({ queryKey: ['mission-control-list'] });
      setSelectedMissionId(m.mission_id);
      addToast(`Dispatched ${m.mission_id} to ${m.drone_id}`, 'success');
    },
    onError: (err) => addToast(`Mission rejected: ${(err as Error).message}`, 'error'),
  });

  const selectedMission = useMemo(
    () => (missions ?? []).find((m) => m.mission_id === selectedMissionId) ?? (missions ?? [])[0] ?? null,
    [missions, selectedMissionId],
  );

  const routeCoords = useMemo(() => {
    if (!selectedMission) return undefined;
    return [
      [selectedMission.start_lon, selectedMission.start_lat] as [number, number],
      [selectedMission.dest_lon, selectedMission.dest_lat] as [number, number],
    ];
  }, [selectedMission]);

  const destinations = useMemo(
    () =>
      selectedMission
        ? [{ lat: selectedMission.dest_lat, lon: selectedMission.dest_lon, label: selectedMission.mission_id }]
        : [],
    [selectedMission],
  );

  const assignedDrone = useMemo(
    () => (selectedMission ? drones.filter((d) => d.drone_id === selectedMission.drone_id) : []),
    [drones, selectedMission],
  );

  const droneIds = drones.length > 0 ? drones.map((d) => d.drone_id) : ['drone-001', 'drone-002'];

  return (
    <div className="space-y-4">
      {/* Mission Creation & Assignment */}
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-space-700 bg-space-900 p-4 text-xs">
        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">Assign Drone</label>
          <select
            value={droneId}
            onChange={(e) => setDroneId(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          >
            {droneIds.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">Scenario</label>
          <select
            value={missionType}
            onChange={(e) => setMissionType(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          >
            {MISSION_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">Priority</label>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          >
            <option value="NORMAL">NORMAL</option>
            <option value="HIGH">HIGH</option>
            <option value="CRITICAL">CRITICAL</option>
          </select>
        </div>

        <button
          type="button"
          disabled={assignMutation.isPending}
          onClick={() => assignMutation.mutate()}
          className="inline-flex h-8 items-center gap-1.5 rounded border border-cyan-500/40 bg-cyan-500/15 px-3.5 font-medium text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50"
        >
          <Target className="h-3.5 w-3.5" /> Create & Dispatch Mission
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Mission List */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-6">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Compass className="h-3.5 w-3.5 text-cyan-400" /> Mission Registry
            </h2>
            <span className="font-mono text-[11px] text-slate-400">{(missions ?? []).length} missions</span>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-space-700 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-2">Mission ID</th>
                  <th className="py-2">Drone</th>
                  <th className="py-2">Scenario</th>
                  <th className="py-2">Priority</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-space-700/60">
                {(missions ?? []).map((m) => (
                  <tr
                    key={m.mission_id}
                    onClick={() => setSelectedMissionId(m.mission_id)}
                    className={`cursor-pointer hover:bg-space-850 ${
                      selectedMission?.mission_id === m.mission_id ? 'bg-cyan-500/10' : ''
                    }`}
                  >
                    <td className="py-2 text-cyan-300">{m.mission_id}</td>
                    <td className="py-2 text-slate-200">{m.drone_id}</td>
                    <td className="py-2 text-[11px] text-slate-300">{m.mission_type}</td>
                    <td className="py-2 text-slate-300">{m.priority}</td>
                    <td className="py-2 text-emerald-400">{m.status}</td>
                    <td className="py-2 text-slate-400">{formatRelativeTime(m.started_at)}</td>
                  </tr>
                ))}
                {!isLoading && (missions ?? []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No missions dispatched yet. Use the controls above to assign a mission.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Route Visualization */}
        <div className="flex flex-col gap-3 rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-6">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-slate-300">Route Visualization</span>
            {selectedMission && (
              <span className="font-mono text-[11px] text-cyan-300">
                {selectedMission.mission_id} · Alt {selectedMission.min_altitude_m}–{selectedMission.max_altitude_m}m
              </span>
            )}
          </div>
          <div className="h-[340px]">
            <FleetMap
              drones={assignedDrone}
              selectedDroneId={selectedMission?.drone_id ?? null}
              pathCoordinates={routeCoords}
              destinations={destinations}
              showGeofence
            />
          </div>
          {selectedMission && (
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px] text-slate-400">
              <div>Start: {formatCoords(selectedMission.start_lat, selectedMission.start_lon)}</div>
              <div>Dest: {formatCoords(selectedMission.dest_lat, selectedMission.dest_lon)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
