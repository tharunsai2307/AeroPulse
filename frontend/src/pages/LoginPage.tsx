import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass, Lock, Mail, ShieldCheck, User, Zap } from 'lucide-react';
import { loginUser, registerUser } from '../services/api';
import { useAppStore } from '../stores/appStore';

export function LoginPage() {
  const navigate = useNavigate();
  const setAuth = useAppStore((s) => s.setAuth);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('operator');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('aeropulse123');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await loginUser(username, password)
          : await registerUser(username, email, password);
      setAuth(res.token, res.user);
      navigate('/', { replace: true });
    } catch (err) {
      setError((err as Error).message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOneTapLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await loginUser('operator', 'aeropulse123');
      setAuth(res.token, res.user);
      navigate('/', { replace: true });
    } catch (err) {
      setError((err as Error).message || 'One-tap login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-space-950 px-4 text-slate-100">
      <div className="w-full max-w-md rounded-md border border-space-700 bg-space-900 p-6 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-space-700 pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-400">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-slate-100">AeroPulse Control</h1>
            <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Autonomous Fleet Operations
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded border border-space-700 bg-space-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded py-1.5 font-medium ${
              mode === 'login' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`rounded py-1.5 font-medium ${
              mode === 'register' ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Operator
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              {mode === 'login' ? 'Username or Email' : 'Username'}
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="operator"
                className="h-9 w-full rounded border border-space-700 bg-space-950 pl-9 pr-3 font-mono text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          </div>

          {mode === 'register' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Email</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@aeropulse.local"
                  className="h-9 w-full rounded border border-space-700 bg-space-950 pl-9 pr-3 font-mono text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-9 w-full rounded border border-space-700 bg-space-950 pl-9 pr-3 font-mono text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex h-9 w-full items-center justify-center gap-2 rounded border border-cyan-500/40 bg-cyan-500/15 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {loading ? 'Authenticating...' : mode === 'login' ? 'Sign In to Mission Control' : 'Register & Sign In'}
          </button>
        </form>

        <div className="mt-4 space-y-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleOneTapLogin()}
            className="flex h-10 w-full items-center justify-center gap-2 rounded border border-emerald-500/40 bg-emerald-500/15 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            <Zap className="h-4 w-4" />
            {loading ? 'Signing in...' : 'One-Tap Login (Operator)'}
          </button>
          <p className="text-center font-mono text-[10px] text-slate-500">
            Instant JWT sign-in as <span className="text-slate-300">operator</span>
          </p>
        </div>
      </div>
    </div>
  );
}
