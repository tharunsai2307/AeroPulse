import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Battery, Clock, Compass, Pause, Play, RotateCcw, Route } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { KpiCard } from '../components/KpiCard';
import { FleetMap } from '../map/FleetMap';
import { fetchFlightPath, fetchMissions } from '../services/api';
import { useAppStore } from '../stores/appStore';

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function FlightAnalyticsPage() {
  const drones = useAppStore((s) => s.drones);
  const [droneId, setDroneId] = useState(drones[0]?.drone_id || 'drone-001');
  const [fromLocal, setFromLocal] = useState(() => toLocalInput(new Date(Date.now() - 15 * 60_000)));
  const [toLocal, setToLocal] = useState(() => toLocalInput(new Date()));
  const [playing, setPlaying] = useState(false);
  const [cursorIdx, setCursorIdx] = useState(0);

  const fromIso = useMemo(() => new Date(fromLocal).toISOString(), [fromLocal]);
  const toIso = useMemo(() => new Date(toLocal).toISOString(), [toLocal]);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['analytics-flight-path', droneId, fromIso, toIso],
    queryFn: ({ signal }) => fetchFlightPath(droneId, fromIso, toIso, signal),
    enabled: Boolean(droneId) && new Date(fromLocal) < new Date(toLocal),
  });

  const { data: missions } = useQuery({
    queryKey: ['analytics-missions'],
    queryFn: ({ signal }) => fetchMissions(undefined, signal),
    refetchInterval: 8000,
  });

  const points = data?.points ?? [];

  useEffect(() => {
    setCursorIdx(0);
    setPlaying(false);
  }, [droneId, fromIso, toIso]);

  useEffect(() => {
    if (!playing || points.length === 0) return;
    const id = window.setInterval(() => {
      setCursorIdx((i) => {
        if (i >= points.length - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 150);
    return () => clearInterval(id);
  }, [playing, points.length]);

  const analytics = useMemo(() => {
    let distM = 0;
    for (let i = 1; i < points.length; i++) {
      distM += haversineM(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon);
    }
    const durationSec =
      points.length >= 2
        ? Math.max(0, (new Date(points[points.length - 1].bucket).getTime() - new Date(points[0].bucket).getTime()) / 1000)
        : 0;
    const batteryDelta =
      points.length >= 2 ? Math.max(0, points[0].battery_pct - points[points.length - 1].battery_pct) : 0;

    const totalMissions = (missions ?? []).length;
    const completedMissions = (missions ?? []).filter((m) => m.status === 'COMPLETED').length;
    const activeCount = drones.filter((d) => d.status === 'ACTIVE').length;
    const utilPct = drones.length > 0 ? (activeCount / drones.length) * 100 : 0;

    return { distKm: distM / 1000, durationSec, batteryDelta, totalMissions, completedMissions, utilPct };
  }, [points, missions, drones]);

  const pathCoords = useMemo(() => points.map((p): [number, number] => [p.lon, p.lat]), [points]);
  const currentPoint = points[cursorIdx] ?? null;

  const chartOption: EChartsOption = useMemo(
    () => ({
      grid: { left: 42, right: 42, top: 20, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      xAxis: {
        type: 'category',
        data: points.map((p) => new Date(p.bucket).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })),
        axisLabel: { color: '#64748b', fontSize: 10 },
      },
      yAxis: [
        { type: 'value', name: 'Alt (m)', axisLabel: { color: '#64748b', fontSize: 10 }, splitLine: { lineStyle: { color: '#141e33' } } },
        { type: 'value', name: 'Vel (m/s)', axisLabel: { color: '#64748b', fontSize: 10 }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Altitude (m)', type: 'line', showSymbol: false, data: points.map((p) => p.altitude_m), lineStyle: { color: '#22d3ee', width: 2 } },
        { name: 'Velocity (m/s)', type: 'line', yAxisIndex: 1, showSymbol: false, data: points.map((p) => p.velocity_mps), lineStyle: { color: '#10b981', width: 1.5 } },
      ],
    }),
    [points],
  );

  const droneOptions = useMemo(() => {
    const ids = new Set(drones.map((d) => d.drone_id));
    ids.add(droneId);
    return Array.from(ids).sort();
  }, [drones, droneId]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Flight Duration" value={`${Math.round(analytics.durationSec)} s`} icon={Clock} accent="cyan" subtext={`${points.length} 1s buckets`} />
        <KpiCard label="Distance Travelled" value={`${analytics.distKm.toFixed(2)} km`} icon={Route} accent="blue" />
        <KpiCard label="Battery Consumed" value={`${analytics.batteryDelta.toFixed(1)}%`} icon={Battery} accent="amber" />
        <KpiCard
          label="Fleet Utilization"
          value={`${analytics.utilPct.toFixed(0)}%`}
          icon={Compass}
          accent="green"
          subtext={`Missions: ${analytics.completedMissions}/${analytics.totalMissions} completed`}
        />
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-md border border-space-700 bg-space-900 p-3.5 text-xs">
        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">Drone</label>
          <select
            value={droneId}
            onChange={(e) => setDroneId(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          >
            {droneOptions.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">From</label>
          <input
            type="datetime-local"
            value={fromLocal}
            onChange={(e) => setFromLocal(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          />
        </div>
        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">To</label>
          <input
            type="datetime-local"
            value={toLocal}
            onChange={(e) => setToLocal(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-slate-200"
          />
        </div>
      </div>

      {isLoading && (
        <div className="rounded-md border border-space-700 bg-space-900 p-6 text-center text-xs text-slate-400">
          Querying TimescaleDB 1-second downsampled telemetry...
        </div>
      )}
      {isError && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
          {(error as Error).message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="h-[370px] lg:col-span-7">
          <FleetMap
            drones={[]}
            selectedDroneId={null}
            pathCoordinates={pathCoords}
            playbackMarker={currentPoint ? { lat: currentPoint.lat, lon: currentPoint.lon } : null}
          />
        </div>

        <div className="flex flex-col justify-between rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-5">
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Historical Altitude & Velocity
            </h2>
            <EChartBox option={chartOption} height={230} />
          </div>

          <div className="mt-3 space-y-2 border-t border-space-700 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={points.length === 0}
                  onClick={() => setPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 disabled:opacity-40"
                >
                  {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {playing ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  disabled={points.length === 0}
                  onClick={() => {
                    setPlaying(false);
                    setCursorIdx(0);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-850 px-2.5 py-1.5 text-xs text-slate-300 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </button>
              </div>
              {currentPoint && (
                <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                  {new Date(currentPoint.bucket).toLocaleTimeString()} · {currentPoint.altitude_m.toFixed(1)}m
                </span>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, points.length - 1)}
              value={cursorIdx}
              onChange={(e) => {
                setPlaying(false);
                setCursorIdx(Number(e.target.value));
              }}
              className="w-full accent-cyan-400"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
