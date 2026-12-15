import { useState } from 'react';
import { Save } from 'lucide-react';
import { useAppStore } from '../stores/appStore';

export function SettingsPage() {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl);
  const [wsBaseUrl, setWsBaseUrl] = useState(settings.wsBaseUrl);
  const [threshold, setThreshold] = useState(String(settings.lowBatteryThreshold));
  const [allowDevFallback, setAllowDevFallback] = useState(settings.allowDevFallback);
  const [saved, setSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      apiBaseUrl: apiBaseUrl.trim(),
      wsBaseUrl: wsBaseUrl.trim(),
      lowBatteryThreshold: Math.max(1, Math.min(50, Number(threshold) || 15)),
      allowDevFallback,
    });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="max-w-2xl space-y-4">
      <form onSubmit={handleSave} className="space-y-4 rounded-md border border-space-700 bg-space-900 p-5">
        <h2 className="text-sm font-semibold text-slate-100">Connection & Operations Settings</h2>

        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-300">API Base URL (leave empty for same-origin proxy)</label>
          <input
            type="text"
            value={apiBaseUrl}
            onChange={(e) => setApiBaseUrl(e.target.value)}
            placeholder="http://localhost:8080"
            className="h-9 w-full rounded border border-space-700 bg-space-950 px-3 font-mono text-xs text-slate-200"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-300">WebSocket Base URL</label>
          <input
            type="text"
            value={wsBaseUrl}
            onChange={(e) => setWsBaseUrl(e.target.value)}
            className="h-9 w-full rounded border border-space-700 bg-space-950 px-3 font-mono text-xs text-slate-200"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-300">Critical Battery Threshold (%)</label>
          <input
            type="number"
            min={1}
            max={50}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            className="h-9 w-36 rounded border border-space-700 bg-space-950 px-3 font-mono text-xs text-slate-200"
          />
        </div>

        <label className="flex items-center gap-2.5 pt-1 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={allowDevFallback}
            onChange={(e) => setAllowDevFallback(e.target.checked)}
            className="h-4 w-4 accent-cyan-400"
          />
          Enable local Dev Simulator fallback when backend API/WebSocket is unreachable
        </label>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/25"
          >
            <Save className="h-3.5 w-3.5" /> Save Settings
          </button>
          {saved && <span className="font-mono text-xs text-emerald-400">Settings saved to localStorage</span>}
        </div>
      </form>
    </div>
  );
}
