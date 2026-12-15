import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  Compass,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Radar,
  Radio,
  Search,
  Server,
  Settings,
  Target,
  User,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { fetchAlerts, fetchHealth, logoutUser } from '../services/api';
import { useAppStore } from '../stores/appStore';
import { formatRelativeTime } from '../utils/format';

const NAV_ITEMS = [
  { to: '/', label: 'Command Center', icon: LayoutDashboard, end: true },
  { to: '/fleet-intelligence', label: 'Fleet Intelligence', icon: Radar },
  { to: '/missions', label: 'Mission Control', icon: Target },
  { to: '/telemetry', label: 'Live Telemetry', icon: Activity },
  { to: '/alerts', label: 'Alert Center', icon: AlertTriangle },
  { to: '/analytics', label: 'Flight Analytics', icon: BarChart3 },
  { to: '/sim-lab', label: 'Simulation Lab', icon: FlaskConical },
  { to: '/monitoring', label: 'System Monitoring', icon: Server },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const PAGE_TITLES: Array<{ match: string; title: string }> = [
  { match: '/fleet-intelligence', title: 'Fleet Intelligence' },
  { match: '/missions', title: 'Mission Control' },
  { match: '/telemetry', title: 'Live Telemetry' },
  { match: '/alerts', title: 'Alert Center' },
  { match: '/analytics', title: 'Flight Analytics' },
  { match: '/sim-lab', title: 'Simulation Lab' },
  { match: '/monitoring', title: 'System Monitoring' },
  { match: '/settings', title: 'Platform Settings' },
  { match: '/drones/', title: 'Aircraft Telemetry Inspector' },
  { match: '/', title: 'Command Center' },
];

export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);

  const connectionMode = useAppStore((s) => s.connectionMode);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const drones = useAppStore((s) => s.drones);
  const user = useAppStore((s) => s.user);
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const { data: alertsData } = useQuery({
    queryKey: ['alerts-bell'],
    queryFn: ({ signal }) => fetchAlerts(undefined, 15, 0, signal),
    refetchInterval: 4000,
  });

  const { data: health } = useQuery({
    queryKey: ['topbar-health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 8000,
  });

  const unackedCount = (alertsData?.alerts ?? []).filter((a) => !a.acknowledged).length;

  const pageTitle =
    PAGE_TITLES.find((p) => (p.match === '/' ? location.pathname === '/' : location.pathname.startsWith(p.match)))
      ?.title ?? 'AeroPulse Operations';

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    if (!q) return;
    const exact = drones.find((d) => d.drone_id.toLowerCase() === q.toLowerCase());
    if (exact) {
      navigate(`/drones/${encodeURIComponent(exact.drone_id)}`);
    } else {
      navigate('/fleet-intelligence');
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-space-950 text-slate-100">
      {/* Persistent Collapsible Sidebar */}
      <aside
        className={clsx(
          'flex shrink-0 flex-col border-r border-space-700 bg-space-900 transition-[width] duration-200',
          collapsed ? 'w-16' : 'w-56',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-space-700 px-3.5">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-400">
              <Compass className="h-4 w-4" />
            </div>
            {!collapsed && (
              <div className="truncate">
                <div className="text-sm font-semibold tracking-tight text-slate-100">AeroPulse</div>
                <div className="font-mono text-[10px] uppercase tracking-widest text-slate-400">Aerospace Ops</div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Toggle sidebar"
            className="rounded border border-space-700 bg-space-850 p-1 text-slate-400 hover:text-slate-200"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center justify-between rounded px-2.5 py-2 text-xs font-medium transition-colors',
                    isActive
                      ? 'border border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                      : 'border border-transparent text-slate-400 hover:bg-space-800 hover:text-slate-200',
                  )
                }
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.to === '/alerts' && unackedCount > 0 && (
                  <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] text-red-400">
                    {unackedCount}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="border-t border-space-700 p-3">
            <div className="rounded border border-space-700 bg-space-850 px-2.5 py-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Active Fleet</span>
                <span className="font-mono text-cyan-400 tabular-nums">{drones.length} units</span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-slate-500">Go + NATS + TimescaleDB</div>
            </div>
          </div>
        )}
      </aside>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-space-700 bg-space-900 px-5">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">{pageTitle}</h1>
            <span className="hidden rounded border border-space-700 bg-space-850 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-400 sm:inline">
              Sim Telemetry
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <form onSubmit={handleSearchSubmit} className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search drone ID..."
                className="h-8 w-56 rounded border border-space-700 bg-space-950 pl-8 pr-3 font-mono text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
            </form>

            {/* System Connectivity */}
            <div
              className={clsx(
                'hidden items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] lg:flex',
                health?.status === 'healthy'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300',
              )}
              title="Backend NATS / TimescaleDB / Redis health"
            >
              <span>SYS: {health?.status === 'healthy' ? 'NOMINAL' : 'DEGRADED'}</span>
            </div>

            {/* Live Stream Indicator */}
            <div
              className={clsx(
                'flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px]',
                connectionMode === 'live-ws' && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
                connectionMode === 'polling' && 'border-blue-500/30 bg-blue-500/10 text-blue-300',
                connectionMode === 'dev-simulator' && 'border-amber-500/30 bg-amber-500/10 text-amber-300',
                connectionMode === 'disconnected' && 'border-red-500/30 bg-red-500/10 text-red-400',
              )}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>
                {connectionMode === 'live-ws' && 'LIVE WS'}
                {connectionMode === 'polling' && 'API POLL'}
                {connectionMode === 'dev-simulator' && 'DEV SIM'}
                {connectionMode === 'disconnected' && 'OFFLINE'}
              </span>
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative flex h-8 w-8 items-center justify-center rounded border border-space-700 bg-space-850 text-slate-300 hover:text-white"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unackedCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold text-white">
                    {unackedCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-10 z-50 w-80 rounded-md border border-space-700 bg-space-900 shadow-2xl">
                  <div className="flex items-center justify-between border-b border-space-700 px-3 py-2">
                    <span className="text-xs font-semibold text-slate-200">Operational Alerts</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        navigate('/alerts');
                      }}
                      className="text-[11px] text-cyan-400 hover:underline"
                    >
                      Open Alert Center
                    </button>
                  </div>
                  <div className="max-h-72 divide-y divide-space-700/70 overflow-y-auto">
                    {(alertsData?.alerts ?? []).slice(0, 6).map((a) => (
                      <div
                        key={a.id}
                        onClick={() => {
                          setNotifOpen(false);
                          navigate(`/drones/${encodeURIComponent(a.drone_id)}`);
                        }}
                        className="cursor-pointer px-3 py-2 hover:bg-space-800"
                      >
                        <div className="flex items-center justify-between font-mono text-xs">
                          <span className="font-semibold text-slate-200">{a.drone_id}</span>
                          <span className="text-[10px] text-slate-400">{formatRelativeTime(a.triggered_at)}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{a.message || a.alert_type}</div>
                      </div>
                    ))}
                    {(alertsData?.alerts ?? []).length === 0 && (
                      <div className="px-3 py-6 text-center text-xs text-slate-500">No recent alerts</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile + Logout */}
            <div className="flex items-center gap-2 rounded border border-space-700 bg-space-850 px-2.5 py-1">
              <User className="h-3.5 w-3.5 text-cyan-400" />
              <span className="hidden font-mono text-xs font-medium text-slate-300 sm:inline">
                {user?.username ?? 'operator'}
              </span>
              <button
                type="button"
                onClick={() => void logoutUser().then(() => navigate('/login', { replace: true }))}
                title="Sign out"
                className="ml-1 rounded p-0.5 text-slate-400 hover:text-red-400"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 lg:p-5">
          <Outlet />
        </main>
      </div>

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={clsx(
                'flex items-center justify-between gap-3 rounded border px-3.5 py-2.5 font-mono text-xs shadow-xl',
                t.kind === 'success' && 'border-emerald-500/40 bg-space-900 text-emerald-300',
                t.kind === 'error' && 'border-red-500/40 bg-space-900 text-red-300',
                t.kind === 'warning' && 'border-amber-500/40 bg-space-900 text-amber-300',
                t.kind === 'info' && 'border-cyan-500/40 bg-space-900 text-cyan-300',
              )}
            >
              <span>{t.title}</span>
              <button type="button" onClick={() => dismissToast(t.id)} className="text-slate-400 hover:text-white">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
