import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Cpu, Database, HardDrive, Layers, Server } from 'lucide-react';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '../charts/EChartBox';
import { KpiCard } from '../components/KpiCard';
import { fetchHealth, fetchRustHealth } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatBytes, formatDurationMs } from '../utils/format';

export function SystemMonitoringPage() {
  const metricsHistory = useAppStore((s) => s.metricsHistory);
  const latest = metricsHistory[metricsHistory.length - 1];

  const { data: health } = useQuery({
    queryKey: ['system-health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
  });

  const { data: rustHealth } = useQuery({
    queryKey: ['rust-health'],
    queryFn: ({ signal }) => fetchRustHealth(signal),
    refetchInterval: 5000,
  });

  const latencyOption: EChartsOption = useMemo(
    () => ({
      grid: { left: 46, right: 16, top: 24, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      xAxis: {
        type: 'category',
        data: metricsHistory.map((m) => new Date(m.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })),
        axisLabel: { color: '#64748b', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        name: 'ms',
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#141e33' } },
      },
      series: [
        {
          name: 'p50',
          type: 'line',
          showSymbol: false,
          data: metricsHistory.map((m) => Number(m.p50IngestionMs.toFixed(3))),
          lineStyle: { color: '#10b981', width: 2 },
        },
        {
          name: 'p95',
          type: 'line',
          showSymbol: false,
          data: metricsHistory.map((m) => Number(m.p95IngestionMs.toFixed(3))),
          lineStyle: { color: '#f59e0b', width: 1.5 },
        },
        {
          name: 'p99',
          type: 'line',
          showSymbol: false,
          data: metricsHistory.map((m) => Number(m.p99IngestionMs.toFixed(3))),
          lineStyle: { color: '#ef4444', width: 1.5 },
        },
      ],
    }),
    [metricsHistory],
  );

  const backlogOption: EChartsOption = useMemo(
    () => ({
      grid: { left: 46, right: 16, top: 24, bottom: 26 },
      tooltip: { trigger: 'axis', backgroundColor: '#0f1729', borderColor: '#1e2b45', textStyle: { color: '#e2e8f0' } },
      legend: { top: 0, textStyle: { color: '#94a3b8', fontSize: 11 } },
      xAxis: {
        type: 'category',
        data: metricsHistory.map((m) => new Date(m.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })),
        axisLabel: { color: '#64748b', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#64748b', fontSize: 10 },
        splitLine: { lineStyle: { color: '#141e33' } },
      },
      series: [
        {
          name: 'Ingestion Queue',
          type: 'line',
          showSymbol: false,
          data: metricsHistory.map((m) => m.ingestionBacklog),
          lineStyle: { color: '#22d3ee', width: 2 },
        },
        {
          name: 'Storage Batch Queue',
          type: 'line',
          showSymbol: false,
          data: metricsHistory.map((m) => m.storageBacklog),
          lineStyle: { color: '#3b82f6', width: 2 },
        },
      ],
    }),
    [metricsHistory],
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiCard
          label="Received / sec"
          value={Math.round(latest?.receivedPerSec ?? 0)}
          icon={Activity}
          accent="cyan"
          subtext={`Total ${latest?.receivedTotal ?? 0}`}
        />
        <KpiCard
          label="Persisted / sec"
          value={Math.round(latest?.persistedPerSec ?? 0)}
          icon={Database}
          accent="green"
          subtext={`Total ${latest?.processedTotal ?? 0}`}
        />
        <KpiCard
          label="p50 / p95 / p99"
          value={formatDurationMs(latest?.p50IngestionMs ?? 0)}
          icon={Cpu}
          accent="amber"
          subtext={`${formatDurationMs(latest?.p95IngestionMs ?? 0)} / ${formatDurationMs(latest?.p99IngestionMs ?? 0)}`}
        />
        <KpiCard
          label="DB Batch Avg"
          value={formatDurationMs(latest?.dbBatchAvgMs ?? 0)}
          icon={HardDrive}
          accent="blue"
          subtext={`Errors: ${latest?.dbBatchErrors ?? 0}`}
        />
        <KpiCard
          label="Queue Backlog"
          value={(latest?.ingestionBacklog ?? 0) + (latest?.storageBacklog ?? 0)}
          icon={Layers}
          accent="slate"
          subtext={`Ingest ${latest?.ingestionBacklog ?? 0} · DB ${latest?.storageBacklog ?? 0}`}
        />
        <KpiCard
          label="Go Heap / Goroutines"
          value={formatBytes(latest?.goMemBytes ?? 0)}
          icon={Server}
          accent="cyan"
          subtext={`${latest?.goGoroutines ?? 0} goroutines`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Ingestion Processing Latency (p50 / p95 / p99)
          </h2>
          <EChartBox option={latencyOption} height={250} />
        </div>

        <div className="rounded-md border border-space-700 bg-space-900 p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            Bounded Queue Backlog (Backpressure)
          </h2>
          <EChartBox option={backlogOption} height={250} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">Go Ingestion</div>
          <div className="mt-1 text-sm font-semibold text-emerald-400">
            {health?.status ?? 'unknown'}
          </div>
        </div>
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">NATS JetStream</div>
          <div className="mt-1 text-sm font-semibold text-emerald-400">{health?.dependencies.nats ?? 'unknown'}</div>
        </div>
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">TimescaleDB</div>
          <div className="mt-1 text-sm font-semibold text-emerald-400">
            {health?.dependencies.timescaledb ?? 'unknown'}
          </div>
        </div>
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">Redis Cache</div>
          <div className="mt-1 text-sm font-semibold text-emerald-400">
            {health?.dependencies.redis ?? 'unknown'}
          </div>
        </div>
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">Rust Analytics</div>
          <div className={`mt-1 text-sm font-semibold ${rustHealth?.status === 'healthy' ? 'text-emerald-400' : 'text-amber-400'}`}>
            {rustHealth?.status ?? 'checking'}
          </div>
        </div>
        <div className="rounded-md border border-space-700 bg-space-900 p-3.5 font-mono text-xs">
          <div className="text-[10px] uppercase text-slate-400">Frontend UI</div>
          <div className="mt-1 text-sm font-semibold text-emerald-400">ok</div>
        </div>
      </div>
    </div>
  );
}
