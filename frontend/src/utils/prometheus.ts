import type { SystemMetricsSnapshot } from '../types/telemetry';

interface Bucket {
  le: number;
  count: number;
}

function parseScalar(lines: string[], metric: string): number {
  for (const line of lines) {
    if (line.startsWith('#') || !line.startsWith(metric)) continue;
    const rest = line.slice(metric.length).trim();
    if (rest.startsWith('{') || rest === '') continue;
    const val = Number(rest);
    if (!Number.isNaN(val)) return val;
  }
  return 0;
}

function parseLabeledScalar(lines: string[], metric: string, labelMatch: string): number {
  for (const line of lines) {
    if (line.startsWith('#') || !line.startsWith(`${metric}{`)) continue;
    if (!line.includes(labelMatch)) continue;
    const idx = line.lastIndexOf('}');
    if (idx === -1) continue;
    const val = Number(line.slice(idx + 1).trim());
    if (!Number.isNaN(val)) return val;
  }
  return 0;
}

function estimateQuantile(lines: string[], metric: string, q: number): number {
  const buckets: Bucket[] = [];
  const prefix = `${metric}_bucket{`;
  for (const line of lines) {
    if (!line.startsWith(prefix)) continue;
    const leMatch = line.match(/le="([^"]+)"/);
    const idx = line.lastIndexOf('}');
    if (!leMatch || idx === -1) continue;
    const le = leMatch[1] === '+Inf' ? Infinity : Number(leMatch[1]);
    const count = Number(line.slice(idx + 1).trim());
    if (!Number.isNaN(count)) {
      buckets.push({ le, count });
    }
  }
  if (buckets.length === 0) return 0;
  buckets.sort((a, b) => a.le - b.le);
  const total = buckets[buckets.length - 1].count;
  if (total === 0) return 0;

  const target = q * total;
  let prevCount = 0;
  let prevLe = 0;
  for (const b of buckets) {
    if (b.count >= target) {
      if (!Number.isFinite(b.le)) return prevLe * 1000;
      const span = b.count - prevCount;
      const frac = span > 0 ? (target - prevCount) / span : 0;
      return (prevLe + frac * (b.le - prevLe)) * 1000;
    }
    prevCount = b.count;
    prevLe = b.le;
  }
  return 0;
}

export function parsePrometheusMetrics(
  text: string,
  prev?: SystemMetricsSnapshot,
): SystemMetricsSnapshot {
  const lines = text.split('\n');
  const now = Date.now();

  const receivedTotal = parseScalar(lines, 'aeropulse_telemetry_received_total');
  const validTotal = parseScalar(lines, 'aeropulse_telemetry_valid_total');
  const invalidTotal = parseScalar(lines, 'aeropulse_telemetry_invalid_total');
  const processedTotal = parseScalar(lines, 'aeropulse_telemetry_processed_total');

  let receivedPerSec = 0;
  let persistedPerSec = 0;
  if (prev && now > prev.timestamp) {
    const dt = (now - prev.timestamp) / 1000;
    receivedPerSec = Math.max(0, (receivedTotal - prev.receivedTotal) / dt);
    persistedPerSec = Math.max(0, (processedTotal - prev.processedTotal) / dt);
  }

  const batchSum = parseScalar(lines, 'aeropulse_db_batch_write_duration_seconds_sum');
  const batchCount = parseScalar(lines, 'aeropulse_db_batch_write_duration_seconds_count');
  const dbBatchAvgMs = batchCount > 0 ? (batchSum / batchCount) * 1000 : 0;

  return {
    timestamp: now,
    receivedTotal,
    validTotal,
    invalidTotal,
    processedTotal,
    receivedPerSec,
    persistedPerSec,
    p50IngestionMs: estimateQuantile(lines, 'aeropulse_ingestion_processing_duration_seconds', 0.5),
    p95IngestionMs: estimateQuantile(lines, 'aeropulse_ingestion_processing_duration_seconds', 0.95),
    p99IngestionMs: estimateQuantile(lines, 'aeropulse_ingestion_processing_duration_seconds', 0.99),
    dbBatchAvgMs,
    ingestionBacklog: parseLabeledScalar(lines, 'aeropulse_queue_backlog', 'queue="ingestion"'),
    storageBacklog: parseLabeledScalar(lines, 'aeropulse_queue_backlog', 'queue="storage"'),
    activeDrones: parseScalar(lines, 'aeropulse_active_drones'),
    offlineDrones: parseScalar(lines, 'aeropulse_offline_drones'),
    lowBatteryAlerts: parseScalar(lines, 'aeropulse_low_battery_alerts_total'),
    consumerErrors: parseScalar(lines, 'aeropulse_consumer_errors_total'),
    dbBatchErrors: parseScalar(lines, 'aeropulse_db_batch_errors_total'),
    goMemBytes: parseScalar(lines, 'go_memstats_alloc_bytes'),
    goGoroutines: parseScalar(lines, 'go_goroutines'),
    processCpuSeconds: parseScalar(lines, 'process_cpu_seconds_total'),
  };
}
