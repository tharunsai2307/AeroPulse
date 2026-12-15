import { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { useAppStore } from '../stores/appStore';

interface TelemetrySample {
  t: string;
  alt: number;
  vel: number;
  bat: number;
  temp: number;
  gps: number;
  net: number;
}

function makeLineOption(title: string, labels: string[], data: number[], color: string, unit: string): EChartsOption {
  return {
    grid: { left: 42, right: 14, top: 18, bottom: 24 },
    tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
    xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748b', fontSize: 10 } },
    yAxis: {
      type: 'value',
      name: unit,
      axisLabel: { color: '#64748b', fontSize: 10 },
      splitLine: { lineStyle: { color: '#141e33' } },
    },
    series: [
      {
        name: title,
        type: 'line',
        smooth: true,
        showSymbol: false,
        data,
        lineStyle: { color, width: 2 },
        areaStyle: { color: `${color}18` },
      },
    ],
  };
}

export function LiveTelemetryPage() {
  const drones = useAppStore((s) => s.drones);
  const [droneId, setDroneId] = useState('drone-001');
  const [samples, setSamples] = useState<TelemetrySample[]>([]);

  const selected = useMemo(() => drones.find((d) => d.drone_id === droneId) ?? drones[0] ?? null, [drones, droneId]);

  useEffect(() => {
    setSamples([]);
  }, [droneId]);

  useEffect(() => {
    if (!selected) return;
    setSamples((prev) => {
      const next: TelemetrySample[] = [
        ...prev,
        {
          t: new Date().toLocaleTimeString([], { minute: '2-digit', second: '2-digit' }),
          alt: selected.altitude_m,
          vel: selected.velocity_mps,
          bat: selected.battery_pct,
          temp: selected.internal_temp_c ?? 28,
          gps: selected.gps_signal_pct ?? 100,
          net: selected.network_signal_pct ?? 100,
        },
      ];
      return next.length > 50 ? next.slice(next.length - 50) : next;
    });
  }, [selected]);

  const labels = samples.map((s) => s.t);
  const droneIds = drones.length > 0 ? drones.map((d) => d.drone_id) : ['drone-001'];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 px-4 py-3 text-xs">
        <div className="flex items-center gap-3">
          <span className="font-mono uppercase text-slate-400">Target Aircraft:</span>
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
        {selected && (
          <div className="font-mono text-slate-300">
            {selected.model ?? 'AeroPulse-X4'} · State:{' '}
            <span className="text-cyan-300">{selected.flight_state ?? selected.flight_mode}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[
          ['Altitude', samples.map((s) => s.alt), '#22d3ee', 'm'],
          ['Ground Velocity', samples.map((s) => s.vel), '#3b82f6', 'm/s'],
          ['Battery Level', samples.map((s) => s.bat), '#10b981', '%'],
          ['Internal Temperature', samples.map((s) => s.temp), '#f59e0b', '°C'],
          ['GPS Signal Quality', samples.map((s) => s.gps), '#06b6d4', '%'],
          ['Network Quality', samples.map((s) => s.net), '#8b5cf6', '%'],
        ].map(([title, data, color, unit]) => (
          <div key={title as string} className="rounded-md border border-space-700 bg-space-900 p-3.5">
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
              {title as string}
            </h2>
            <EChartBox
              option={makeLineOption(title as string, labels, data as number[], color as string, unit as string)}
              height={200}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
