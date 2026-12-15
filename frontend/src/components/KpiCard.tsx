import type { LucideIcon } from 'lucide-react';
import { clsx } from 'clsx';

interface KpiCardProps {
  label: string;
  value: string | number;
  subtext?: string;
  icon: LucideIcon;
  accent?: 'cyan' | 'green' | 'amber' | 'red' | 'blue' | 'slate';
}

const ACCENT_CLASSES: Record<NonNullable<KpiCardProps['accent']>, string> = {
  cyan: 'text-cyan-400 border-cyan-500/20 bg-cyan-500/5',
  green: 'text-emerald-400 border-emerald-500/20 bg-emerald-500/5',
  amber: 'text-amber-400 border-amber-500/20 bg-amber-500/5',
  red: 'text-red-400 border-red-500/20 bg-red-500/5',
  blue: 'text-blue-400 border-blue-500/20 bg-blue-500/5',
  slate: 'text-slate-400 border-slate-700 bg-slate-800/40',
};

export function KpiCard({ label, value, subtext, icon: Icon, accent = 'cyan' }: KpiCardProps) {
  return (
    <div className="rounded-md border border-space-700 bg-space-900 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-slate-100 tabular-nums">
            {value}
          </p>
        </div>
        <div className={clsx('rounded border p-2', ACCENT_CLASSES[accent])}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      {subtext && <p className="mt-2 font-mono text-[11px] text-slate-400">{subtext}</p>}
    </div>
  );
}
