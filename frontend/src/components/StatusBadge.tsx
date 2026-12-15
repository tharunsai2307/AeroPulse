import { clsx } from 'clsx';
import type { AlertSeverity, DroneStatus, FlightMode } from '../types/telemetry';

export function DroneStatusBadge({ status, critical = false }: { status: DroneStatus; critical?: boolean }) {
  if (status === 'OFFLINE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
        OFFLINE
      </span>
    );
  }
  if (critical) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-red-400">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
        CRITICAL
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-400">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      ACTIVE
    </span>
  );
}

export function FlightModeBadge({ mode }: { mode: FlightMode }) {
  const styles: Record<FlightMode, string> = {
    IDLE: 'border-slate-700 bg-slate-800/70 text-slate-300',
    TAKEOFF: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
    MISSION: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
    RTL: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  };
  return (
    <span className={clsx('inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium', styles[mode])}>
      {mode}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  const styles: Record<AlertSeverity, string> = {
    CRITICAL: 'border-red-500/40 bg-red-500/10 text-red-400',
    WARNING: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
    INFO: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  };
  return (
    <span className={clsx('inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium', styles[severity])}>
      {severity}
    </span>
  );
}
