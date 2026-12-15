import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Search } from 'lucide-react';
import { SeverityBadge } from '../components/StatusBadge';
import { acknowledgeAlert, fetchAlerts } from '../services/api';
import type { AlertSeverity, AlertType } from '../types/telemetry';
import { formatRelativeTime } from '../utils/format';

export function AlertsCenterPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [droneFilter, setDroneFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | AlertType>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AlertSeverity>('ALL');
  const [ackFilter, setAckFilter] = useState<'ALL' | 'UNACKED' | 'ACKED'>('ALL');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['alerts-center', droneFilter],
    queryFn: ({ signal }) => fetchAlerts(droneFilter || undefined, 200, 0, signal),
    refetchInterval: 4000,
  });

  const ackMutation = useMutation({
    mutationFn: (id: number) => acknowledgeAlert(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alerts-center'] });
      void queryClient.invalidateQueries({ queryKey: ['alerts-bell'] });
    },
  });

  const filtered = useMemo(() => {
    return (data?.alerts ?? []).filter((a) => {
      if (typeFilter !== 'ALL' && a.alert_type !== typeFilter) return false;
      if (severityFilter !== 'ALL' && a.severity !== severityFilter) return false;
      if (ackFilter === 'UNACKED' && a.acknowledged) return false;
      if (ackFilter === 'ACKED' && !a.acknowledged) return false;
      return true;
    });
  }, [data, typeFilter, severityFilter, ackFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={droneFilter}
              onChange={(e) => setDroneFilter(e.target.value)}
              placeholder="Filter by drone ID..."
              className="h-8 w-48 rounded border border-space-700 bg-space-950 pl-8 pr-3 font-mono text-xs text-slate-200"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | AlertType)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          >
            <option value="ALL">Type: All</option>
            <option value="LOW_BATTERY">LOW_BATTERY</option>
            <option value="DRONE_OFFLINE">DRONE_OFFLINE</option>
            <option value="CONNECTION_RESTORED">CONNECTION_RESTORED</option>
            <option value="TELEMETRY_ANOMALY">TELEMETRY_ANOMALY</option>
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | AlertSeverity)}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          >
            <option value="ALL">Severity: All</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="WARNING">WARNING</option>
            <option value="INFO">INFO</option>
          </select>

          <select
            value={ackFilter}
            onChange={(e) => setAckFilter(e.target.value as 'ALL' | 'UNACKED' | 'ACKED')}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
          >
            <option value="ALL">Ack: All</option>
            <option value="UNACKED">Unacknowledged</option>
            <option value="ACKED">Acknowledged</option>
          </select>
        </div>

        <span className="font-mono text-slate-400">{filtered.length} alerts</span>
      </div>

      {isError && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">
          Failed to fetch alerts: {(error as Error).message}
        </div>
      )}

      <div className="overflow-hidden rounded-md border border-space-700 bg-space-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-space-700 bg-space-850 font-mono text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5">Drone</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Message</th>
                <th className="px-4 py-2.5">Battery</th>
                <th className="px-4 py-2.5">Triggered</th>
                <th className="px-4 py-2.5 text-right">Status / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-space-700/60 font-mono">
              {filtered.map((a) => (
                <tr key={a.id} className="hover:bg-space-850">
                  <td className="px-4 py-2.5">
                    <SeverityBadge severity={a.severity} />
                  </td>
                  <td
                    onClick={() => navigate(`/drones/${encodeURIComponent(a.drone_id)}`)}
                    className="cursor-pointer px-4 py-2.5 font-semibold text-cyan-300 hover:underline"
                  >
                    {a.drone_id}
                  </td>
                  <td className="px-4 py-2.5 text-slate-200">{a.alert_type}</td>
                  <td className="px-4 py-2.5 font-sans text-slate-300">{a.message || '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums text-slate-200">
                    {a.battery_pct > 0 ? `${a.battery_pct.toFixed(1)}%` : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-400">{formatRelativeTime(a.triggered_at)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {a.acknowledged ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Acknowledged
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={ackMutation.isPending}
                        onClick={() => ackMutation.mutate(a.id)}
                        className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40"
                      >
                        Acknowledge
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!isLoading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    No operational alerts match the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
