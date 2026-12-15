import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { FleetMap } from '../map/FleetMap';
import { fetchFlightPath } from '../services/api';
import { useAppStore } from '../stores/appStore';

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function FlightHistoryPage() {
  const [searchParams] = useSearchParams();
  const drones = useAppStore((s) => s.drones);
  const initialDrone = searchParams.get('drone') || drones[0]?.drone_id || 'drone-001';

  const [droneId, setDroneId] = useState(initialDrone);
  const [fromLocal, setFromLocal] = useState(() => toLocalInput(new Date(Date.now() - 15 * 60_000)));
  const [toLocal, setToLocal] = useState(() => toLocalInput(new Date()));

  const [playing, setPlaying] = useState(false);
  const [cursorIdx, setCursorIdx] = useState(0);

  const fromIso = useMemo(() => new Date(fromLocal).toISOString(), [fromLocal]);
  const toIso = useMemo(() => new Date(toLocal).toISOString(), [toLocal]);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['flight-path', droneId, fromIso, toIso],
    queryFn: ({ signal }) => fetchFlightPath(droneId, fromIso, toIso, signal),
    enabled: Boolean(droneId) && new Date(fromLocal) < new Date(toLocal),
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
        {
          name: 'Altitude (m)',
          type: 'line',
          showSymbol: false,
          data: points.map((p) => p.altitude_m),
          lineStyle: { color: '#22d3ee', width: 2 },
        },
        {
          name: 'Velocity (m/s)',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          data: points.map((p) => p.velocity_mps),
          lineStyle: { color: '#10b981', width: 1.5 },
        },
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
      {/* Controls */}
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-space-700 bg-space-900 p-3.5 text-xs">
        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">Drone</label>
          <select
            value={droneId}
            onChange={(e) => setDroneId(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          >
            {droneOptions.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">From</label>
          <input
            type="datetime-local"
            value={fromLocal}
            onChange={(e) => setFromLocal(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] uppercase text-slate-400">To</label>
          <input
            type="datetime-local"
            value={toLocal}
            onChange={(e) => setToLocal(e.target.value)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          />
        </div>

        <div className="ml-auto flex items-center gap-2 font-mono text-slate-400">
          <span>Bucket: {data?.bucket_interval ?? '1s'}</span>
          <span>·</span>
          <span>{points.length} samples</span>
        </div>
      </div>

      {isLoading && (
        <div className="rounded-md border border-space-700 bg-space-900 p-6 text-center text-xs text-slate-400">
          Querying 1-second downsampled flight path...
        </div>
      )}

      {isError && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
          Failed to load flight path: {(error as Error).message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="h-[380px] lg:col-span-7">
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
              Altitude & Velocity Profile
            </h2>
            <EChartBox option={chartOption} height={240} />
          </div>

          {/* Playback Controls */}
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
                  {new Date(currentPoint.bucket).toLocaleTimeString()} · {currentPoint.altitude_m.toFixed(1)}m ·{' '}
                  {currentPoint.battery_pct.toFixed(1)}%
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
