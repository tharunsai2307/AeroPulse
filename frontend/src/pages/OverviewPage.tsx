import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BatteryWarning,
  Cpu,
  Plane,
  Radio,
  WifiOff,
} from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { KpiCard } from '../components/KpiCard';
import { DroneStatusBadge, FlightModeBadge, SeverityBadge } from '../components/StatusBadge';
import { fetchAlerts, fetchHealth } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatDurationMs, formatRelativeTime, isCriticalBattery } from '../utils/format';

export function OverviewPage() {
  const navigate = useNavigate();
  const drones = useAppStore((s) => s.drones);
  const metricsHistory = useAppStore((s) => s.metricsHistory);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const { data: health } = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 5000,
  });

  const { data: alertsData } = useQuery({
    queryKey: ['alerts-overview'],
    queryFn: ({ signal }) => fetchAlerts(undefined, 8, 0, signal),
    refetchInterval: 4000,
  });

  const latestMetric = metricsHistory[metricsHistory.length - 1];

  const stats = useMemo(() => {
    const active = drones.filter((d) => d.status === 'ACTIVE').length;
    const offline = drones.filter((d) => d.status === 'OFFLINE').length;
    const critical = drones.filter((d) => isCriticalBattery(d, threshold)).length;
    return { total: drones.length, active, offline, critical };
  }, [drones, threshold]);

  const statusOption: EChartsOption = useMemo(
    () => ({
      tooltip: { trigger: 'item', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      legend: { bottom: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '44%'],
          label: { show: false },
          data: [
            { value: Math.max(0, stats.active - stats.critical), name: 'Nominal Active', itemStyle: { color: '#10b981' } },
            { value: stats.critical, name: 'Critical Battery', itemStyle: { color: '#ef4444' } },
            { value: stats.offline, name: 'Offline', itemStyle: { color: '#64748b' } },
          ],
        },
      ],
    }),
    [stats],
  );

  const throughputOption: EChartsOption = useMemo(
    () => ({
      grid: { left: 42, right: 16, top: 18, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      xAxis: {
        type: 'category',
        data: metricsHistory.map((m) => new Date(m.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })),
        axisLabel: { color: '#64748b', fontSize: 10 },
        axisLine: { lineStyle: { color: '#1e2b45' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#141e33' } },
      },
      series: [
        {
          name: 'Received/s',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: metricsHistory.map((m) => Math.round(m.receivedPerSec)),
          lineStyle: { color: '#22d3ee', width: 2 },
          areaStyle: { color: 'rgba(34, 211, 238, 0.08)' },
        },
        {
          name: 'Persisted/s',
          type: 'line',
          smooth: true,
          showSymbol: false,
          data: metricsHistory.map((m) => Math.round(m.persistedPerSec)),
          lineStyle: { color: '#10b981', width: 1.5 },
        },
      ],
    }),
    [metricsHistory],
  );

  const batteryOption: EChartsOption = useMemo(() => {
    const buckets = [0, 0, 0, 0, 0];
    for (const d of drones) {
      if (d.battery_pct < 15) buckets[0]++;
      else if (d.battery_pct < 35) buckets[1]++;
      else if (d.battery_pct < 60) buckets[2]++;
      else if (d.battery_pct < 85) buckets[3]++;
      else buckets[4]++;
    }
    return {
      grid: { left: 36, right: 12, top: 16, bottom: 28 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      xAxis: {
        type: 'category',
        data: ['<15%', '15-35%', '35-60%', '60-85%', '85-100%'],
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        axisLine: { lineStyle: { color: '#1e2b45' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#141e33' } },
      },
      series: [
        {
          type: 'bar',
          barWidth: '52%',
          data: [
            { value: buckets[0], itemStyle: { color: '#ef4444' } },
            { value: buckets[1], itemStyle: { color: '#f59e0b' } },
            { value: buckets[2], itemStyle: { color: '#3b82f6' } },
            { value: buckets[3], itemStyle: { color: '#22d3ee' } },
            { value: buckets[4], itemStyle: { color: '#10b981' } },
          ],
        },
      ],
    };
  }, [drones]);

  const recentDrones = useMemo(
    () =>
      [...drones]
        .sort((a, b) => b.last_event_ns - a.last_event_ns)
        .slice(0, 8),
    [drones],
  );

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiCard label="Registered Drones" value={stats.total} icon={Plane} accent="blue" subtext="Fleet capacity" />
        <KpiCard label="Active Drones" value={stats.active} icon={Radio} accent="green" subtext="Streaming @ 10 Hz" />
        <KpiCard label="Offline Drones" value={stats.offline} icon={WifiOff} accent="slate" subtext=">10s silence" />
        <KpiCard label="Critical Battery" value={stats.critical} icon={BatteryWarning} accent="red" subtext={`< ${threshold}% threshold`} />
        <KpiCard
          label="Throughput"
          value={`${Math.round(latestMetric?.receivedPerSec ?? 0)} /s`}
          icon={Activity}
          accent="cyan"
          subtext={`Persisted ${Math.round(latestMetric?.persistedPerSec ?? 0)} /s`}
        />
        <KpiCard
          label="Ingestion p50"
          value={formatDurationMs(latestMetric?.p50IngestionMs ?? 0)}
          icon={Cpu}
          accent="amber"
          subtext={`p99 ${formatDurationMs(latestMetric?.p99IngestionMs ?? 0)}`}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Telemetry Ingestion Throughput
            </h2>
            <span className="font-mono text-[11px] text-cyan-400">msg/sec</span>
          </div>
          <EChartBox option={throughputOption} height={220} />
        </div>

        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Fleet Status Distribution
          </h2>
          <EChartBox option={statusOption} height={220} />
        </div>

        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Battery Health Distribution
          </h2>
          <EChartBox option={batteryOption} height={220} />
        </div>
      </div>

      {/* Bottom Operational Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Recent Flight Activity */}
        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Recent Flight Activity
            </h2>
            <button
              type="button"
              onClick={() => navigate('/registry')}
              className="text-xs text-cyan-400 hover:underline"
            >
              View full registry
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-space-700 font-mono text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Drone</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Alt / Vel</th>
                  <th className="py-2 pr-3">Battery</th>
                  <th className="py-2">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-space-700/60 font-mono">
                {recentDrones.map((d) => (
                  <tr
                    key={d.drone_id}
                    onClick={() => navigate(`/drones/${encodeURIComponent(d.drone_id)}`)}
                    className="cursor-pointer hover:bg-space-850"
                  >
                    <td className="py-2 pr-3 font-medium text-cyan-300">{d.drone_id}</td>
                    <td className="py-2 pr-3">
                      <DroneStatusBadge status={d.status} critical={isCriticalBattery(d, threshold)} />
                    </td>
                    <td className="py-2 pr-3">
                      <FlightModeBadge mode={d.flight_mode} />
                    </td>
                    <td className="py-2 pr-3 text-slate-300 tabular-nums">
                      {d.altitude_m.toFixed(1)}m · {d.velocity_mps.toFixed(1)}m/s
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      <span className={d.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                        {d.battery_pct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2 text-slate-400">{formatRelativeTime(d.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Latest Operational Alerts & System Health */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-md border border-space-700 bg-space-900 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                Latest Operational Alerts
              </h2>
              <button
                type="button"
                onClick={() => navigate('/alerts')}
                className="text-xs text-cyan-400 hover:underline"
              >
                Alerts center
              </button>
            </div>
            <div className="space-y-2">
              {(alertsData?.alerts ?? []).slice(0, 4).map((a) => (
                <div
                  key={a.id}
                  onClick={() => navigate(`/drones/${encodeURIComponent(a.drone_id)}`)}
                  className="flex cursor-pointer items-center justify-between rounded border border-space-700 bg-space-850 px-3 py-2 hover:border-slate-600"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-200">{a.drone_id}</span>
                      <SeverityBadge severity={a.severity} />
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">{a.message || a.alert_type}</p>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatRelativeTime(a.triggered_at)}
                  </span>
                </div>
              ))}
              {(alertsData?.alerts ?? []).length === 0 && (
                <p className="py-4 text-center text-xs text-slate-500">No active alerts recorded</p>
              )}
            </div>
          </div>

          <div className="rounded-md border border-space-700 bg-space-900 p-4">
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              System Health Summary
            </h2>
            <div className="grid grid-cols-2 gap-2 font-mono text-xs">
              <div className="rounded border border-space-700 bg-space-850 p-2.5">
                <div className="text-[10px] uppercase text-slate-400">NATS JetStream</div>
                <div className="mt-1 text-emerald-400">{health?.dependencies.nats ?? 'checking...'}</div>
              </div>
              <div className="rounded border border-space-700 bg-space-850 p-2.5">
                <div className="text-[10px] uppercase text-slate-400">TimescaleDB</div>
                <div className="mt-1 text-emerald-400">{health?.dependencies.timescaledb ?? 'checking...'}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
