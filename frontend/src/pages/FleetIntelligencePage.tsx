import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpDown, ChevronLeft, ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { DroneStatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/appStore';
import type { DroneStatus } from '../types/telemetry';
import { formatCoords, formatRelativeTime, isCriticalBattery } from '../utils/format';

type SortKey = 'drone_id' | 'flight_state' | 'battery_pct' | 'gps_signal_pct' | 'motor_health_pct' | 'last_seen';
const PAGE_SIZE = 20;

export function FleetIntelligencePage() {
  const navigate = useNavigate();
  const drones = useAppStore((s) => s.drones);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const threshold = useAppStore((s) => s.settings.lowBatteryThreshold);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DroneStatus>('ALL');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('drone_id');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(0);
  const [inspectedId, setInspectedId] = useState<string | null>(null);

  const query = (search || globalSearch).trim().toLowerCase();

  const filtered = useMemo(() => {
    const list = drones.filter((d) => {
      if (query && !d.drone_id.toLowerCase().includes(query) && !(d.model ?? '').toLowerCase().includes(query)) {
        return false;
      }
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (stateFilter !== 'ALL' && (d.flight_state ?? d.flight_mode) !== stateFilter) return false;
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'drone_id':
          cmp = a.drone_id.localeCompare(b.drone_id);
          break;
        case 'flight_state':
          cmp = (a.flight_state ?? '').localeCompare(b.flight_state ?? '');
          break;
        case 'battery_pct':
          cmp = a.battery_pct - b.battery_pct;
          break;
        case 'gps_signal_pct':
          cmp = (a.gps_signal_pct ?? 100) - (b.gps_signal_pct ?? 100);
          break;
        case 'motor_health_pct':
          cmp = (a.motor_health_pct ?? 100) - (b.motor_health_pct ?? 100);
          break;
        case 'last_seen':
          cmp = new Date(a.last_seen).getTime() - new Date(b.last_seen).getTime();
          break;
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [drones, query, statusFilter, stateFilter, sortKey, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const inspected = drones.find((d) => d.drone_id === inspectedId) ?? null;

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v);
    else {
      setSortKey(k);
      setSortAsc(true);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className={`space-y-3 ${inspected ? 'lg:col-span-8' : 'lg:col-span-12'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-space-700 bg-space-900 p-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search ID or model..."
                className="h-8 w-52 rounded border border-space-700 bg-space-950 pl-8 pr-3 font-mono text-xs text-slate-200"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'ALL' | DroneStatus);
                setPage(0);
              }}
              className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
            >
              <option value="ALL">Connectivity: All</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="OFFLINE">OFFLINE</option>
            </select>

            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setPage(0);
              }}
              className="h-8 rounded border border-space-700 bg-space-950 px-2.5 font-mono text-xs text-slate-200"
            >
              <option value="ALL">Flight State: All</option>
              <option value="GROUNDED">GROUNDED</option>
              <option value="PREFLIGHT_CHECK">PREFLIGHT_CHECK</option>
              <option value="TAKING_OFF">TAKING_OFF</option>
              <option value="CLIMBING">CLIMBING</option>
              <option value="CRUISING">CRUISING</option>
              <option value="HOVERING">HOVERING</option>
              <option value="MISSION_EXECUTION">MISSION_EXECUTION</option>
              <option value="RETURNING_HOME">RETURNING_HOME</option>
              <option value="LANDING">LANDING</option>
              <option value="CHARGING">CHARGING</option>
              <option value="EMERGENCY">EMERGENCY</option>
            </select>
          </div>
          <span className="font-mono text-xs text-slate-400">{filtered.length} aircraft</span>
        </div>

        <div className="overflow-hidden rounded-md border border-space-700 bg-space-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-space-700 bg-space-850 font-mono text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('drone_id')} className="inline-flex items-center gap-1">
                      Drone ID <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">Model</th>
                  <th className="px-3 py-2.5">Mission</th>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('flight_state')} className="inline-flex items-center gap-1">
                      Flight State <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('battery_pct')} className="inline-flex items-center gap-1">
                      Battery <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('gps_signal_pct')} className="inline-flex items-center gap-1">
                      GPS <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">Connectivity</th>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('motor_health_pct')} className="inline-flex items-center gap-1">
                      Hardware <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">
                    <button type="button" onClick={() => toggleSort('last_seen')} className="inline-flex items-center gap-1">
                      Last Telemetry <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-space-700/60 font-mono text-[11px]">
                {pageRows.map((d) => {
                  const hw = Math.min(d.motor_health_pct ?? 100, d.sensor_health_pct ?? 100);
                  return (
                    <tr
                      key={d.drone_id}
                      onClick={() => setInspectedId(d.drone_id)}
                      className={`cursor-pointer hover:bg-space-850 ${
                        inspectedId === d.drone_id ? 'bg-cyan-500/10' : ''
                      }`}
                    >
                      <td className="px-3 py-2 font-semibold text-cyan-300">{d.drone_id}</td>
                      <td className="px-3 py-2 text-slate-300">{d.model ?? 'AeroPulse-X4'}</td>
                      <td className="px-3 py-2 text-slate-400">{d.mission_type ?? d.mission_id ?? '—'}</td>
                      <td className="px-3 py-2 text-blue-300">{d.flight_state ?? d.flight_mode}</td>
                      <td className="px-3 py-2 tabular-nums">
                        <span className={d.battery_pct < threshold ? 'text-red-400' : 'text-emerald-400'}>
                          {d.battery_pct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-200 tabular-nums">{(d.gps_signal_pct ?? 100).toFixed(0)}%</td>
                      <td className="px-3 py-2">
                        <DroneStatusBadge status={d.status} critical={isCriticalBattery(d, threshold)} />
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        <span className={hw < 70 ? 'text-amber-400' : 'text-emerald-400'}>{hw.toFixed(0)}%</span>
                      </td>
                      <td className="px-3 py-2 text-slate-400">{formatRelativeTime(d.last_seen)}</td>
                      <td className="px-3 py-2 text-slate-400">{formatCoords(d.lat, d.lon)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-space-700 bg-space-850 px-4 py-2 font-mono text-xs text-slate-400">
            <span>Page {safePage + 1} / {totalPages}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-900 px-2 py-1 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="inline-flex items-center gap-1 rounded border border-space-700 bg-space-900 px-2 py-1 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {inspected && (
        <div className="rounded-md border border-space-700 bg-space-900 p-4 lg:col-span-4">
          <div className="flex items-center justify-between border-b border-space-700 pb-3">
            <div>
              <div className="font-mono text-sm font-semibold text-cyan-300">{inspected.drone_id}</div>
              <div className="font-mono text-[11px] text-slate-400">{inspected.model ?? 'AeroPulse-X4'}</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate(`/drones/${encodeURIComponent(inspected.drone_id)}`)}
                className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs text-cyan-300"
              >
                Full Telemetry <ExternalLink className="h-3 w-3" />
              </button>
              <button type="button" onClick={() => setInspectedId(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs">
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">FLIGHT STATE</dt>
              <dd className="mt-0.5 text-blue-300">{inspected.flight_state ?? inspected.flight_mode}</dd>
            </div>
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">BATTERY / EST</dt>
              <dd className="mt-0.5 text-emerald-400">
                {inspected.battery_pct.toFixed(1)}% ({Math.floor((inspected.remaining_flight_sec ?? 0) / 60)}m)
              </dd>
            </div>
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">GPS / NETWORK</dt>
              <dd className="mt-0.5 text-slate-200">
                {(inspected.gps_signal_pct ?? 100).toFixed(0)}% / {(inspected.network_signal_pct ?? 100).toFixed(0)}%
              </dd>
            </div>
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">MOTOR / SENSOR</dt>
              <dd className="mt-0.5 text-slate-200">
                {(inspected.motor_health_pct ?? 100).toFixed(0)}% / {(inspected.sensor_health_pct ?? 100).toFixed(0)}%
              </dd>
            </div>
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">ALTITUDE / VEL</dt>
              <dd className="mt-0.5 text-slate-200">
                {inspected.altitude_m.toFixed(1)}m · {inspected.velocity_mps.toFixed(1)}m/s
              </dd>
            </div>
            <div className="rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">INTERNAL TEMP</dt>
              <dd className="mt-0.5 text-slate-200">{(inspected.internal_temp_c ?? 28).toFixed(1)}°C</dd>
            </div>
            <div className="col-span-2 rounded border border-space-700 bg-space-850 p-2.5">
              <dt className="text-[10px] text-slate-400">ACTIVE MISSION</dt>
              <dd className="mt-0.5 text-slate-300">
                {inspected.mission_id || 'None'} ({inspected.mission_type || 'Standby'})
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
