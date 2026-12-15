import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpDown, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react';
import { DroneStatusBadge, FlightModeBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/appStore';
import type { DroneStatus, FlightMode } from '../types/telemetry';
import { formatRelativeTime, isCriticalBattery } from '../utils/format';

type SortKey = 'drone_id' | 'status' | 'flight_mode' | 'battery_pct' | 'altitude_m' | 'velocity_mps' | 'last_seen';

const PAGE_SIZE = 20;

export function DroneRegistryPage() {
  const navigate = useNavigate();
  const drones = useAppStore((s) => s.drones);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DroneStatus>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | FlightMode>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('drone_id');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(0);

  const query = (localSearch || globalSearch).trim().toLowerCase();

  const filtered = useMemo(() => {
    const list = drones.filter((d) => {
      if (query && !d.drone_id.toLowerCase().includes(query)) return false;
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (modeFilter !== 'ALL' && d.flight_mode !== modeFilter) return false;
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'drone_id':
          cmp = a.drone_id.localeCompare(b.drone_id);
          break;
        case 'status':
          cmp = a.status.localeCompare(b.status);
          break;
        case 'flight_mode':
          cmp = a.flight_mode.localeCompare(b.flight_mode);
          break;
        case 'battery_pct':
          cmp = a.battery_pct - b.battery_pct;
          break;
        case 'altitude_m':
          cmp = a.altitude_m - b.altitude_m;
          break;
        case 'velocity_mps':
          cmp = a.velocity_mps - b.velocity_mps;
          break;
        case 'last_seen':
          cmp = new Date(a.last_seen).getTime() - new Date(b.last_seen).getTime();
          break;
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [drones, query, statusFilter, modeFilter, sortKey, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => {
                setLocalSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Filter by drone ID..."
              className="h-8 w-56 rounded border border-space-700 bg-space-950 pl-8 pr-3 font-mono text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | DroneStatus);
              setPage(0);
            }}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
          >
            <option value="ALL">Status: All</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="OFFLINE">OFFLINE</option>
          </select>

          <select
            value={modeFilter}
            onChange={(e) => {
              setModeFilter(e.target.value as 'ALL' | FlightMode);
              setPage(0);
            }}
            className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
          >
            <option value="ALL">Mode: All</option>
            <option value="IDLE">IDLE</option>
            <option value="TAKEOFF">TAKEOFF</option>
            <option value="MISSION">MISSION</option>
            <option value="RTL">RTL</option>
          </select>
        </div>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          {filtered.length} drones matched
        </span>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-md border border-space-700 bg-space-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-space-700 bg-space-850 font-mono text-[11px] uppercase text-slate-400">
              <tr>
                {(
                  [
                    ['drone_id', 'Drone ID'],
                    ['status', 'Status'],
                    ['flight_mode', 'Flight Mode'],
                    ['battery_pct', 'Battery'],
                    ['altitude_m', 'Altitude'],
                    ['velocity_mps', 'Velocity'],
                    ['last_seen', 'Last Telemetry'],
                  ] as Array<[SortKey, string]>
                ).map(([key, label]) => (
                  <th key={key} className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className="inline-flex items-center gap-1 hover:text-slate-200"
                    >
                      {label}
                      <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-space-700/60 font-mono">
              {pageRows.map((d) => (
                <tr key={d.drone_id} className="hover:bg-space-850">
                  <td className="px-4 py-2.5 font-semibold text-cyan-300">{d.drone_id}</td>
                  <td className="px-4 py-2.5">
                    <DroneStatusBadge status={d.status} critical={isCriticalBattery(d, threshold)} />
                  </td>
                  <td className="px-4 py-2.5">
                    <FlightModeBadge mode={d.flight_mode} />
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">
                    <span className={d.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                      {d.battery_pct.toFixed(1)}%
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-200 tabular-nums">{d.altitude_m.toFixed(1)} m</td>
                  <td className="px-4 py-2.5 text-slate-200 tabular-nums">{d.velocity_mps.toFixed(1)} m/s</td>
                  <td className="px-4 py-2.5 text-slate-400">{formatRelativeTime(d.last_seen)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => navigate(`/drones/${encodeURIComponent(d.drone_id)}`)}
                      className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-850 px-2 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40"
                    >
                      Inspect <ExternalLink className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              ))}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No drones match the active filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-space-700 bg-space-850 px-4 py-2.5 font-mono text-xs text-slate-400">
          <span>
            Page {safePage + 1} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-900 px-2.5 py-1 text-slate-300 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-900 px-2.5 py-1 text-slate-300 disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
