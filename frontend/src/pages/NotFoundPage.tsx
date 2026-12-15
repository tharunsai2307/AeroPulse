import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-md border border-space-700 bg-space-900 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
        <Compass className="h-6 w-6" />
      </div>
      <p className="mt-4 font-mono text-xs uppercase tracking-widest text-cyan-400">Error 404</p>
      <h2 className="mt-1 text-lg font-semibold text-slate-100">Telemetry Sector Not Found</h2>
      <p className="mt-1 max-w-md text-xs text-slate-400">
        The requested route does not exist in AeroPulse Operations Control.
      </p>
      <button
        type="button"
        onClick={() => navigate('/')}
        className="mt-5 inline-flex items-center gap-1.5 rounded border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/25"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Return to Command Center
      </button>
    </div>
  );
}
