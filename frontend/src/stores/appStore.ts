import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthUser, DroneState, SystemMetricsSnapshot } from '../types/telemetry';

export type ConnectionMode = 'live-ws' | 'polling' | 'dev-simulator' | 'disconnected';

export interface ToastItem {
  id: string;
  title: string;
  kind: 'info' | 'success' | 'warning' | 'error';
}

interface AppSettings {
  apiBaseUrl: string;
  wsBaseUrl: string;
  allowDevFallback: boolean;
  lowBatteryThreshold: number;
  units: 'metric' | 'imperial';
  followSelectedOnMap: boolean;
}

interface AppStoreState {
  token: string | null;
  user: AuthUser | null;
  drones: DroneState[];
  droneTrailHistory: Record<string, Array<{ lat: number; lon: number; ts: number }>>;
  connectionMode: ConnectionMode;
  lastWsUpdate: string | null;
  globalSearch: string;
  selectedDroneId: string | null;
  metricsHistory: SystemMetricsSnapshot[];
  sidebarCollapsed: boolean;
  toasts: ToastItem[];
  settings: AppSettings;

  setAuth: (token: string, user: AuthUser) => void;
  clearAuth: () => void;
  setDrones: (drones: DroneState[]) => void;
  setConnectionMode: (mode: ConnectionMode) => void;
  setGlobalSearch: (q: string) => void;
  setSelectedDroneId: (id: string | null) => void;
  pushMetricsSnapshot: (snap: SystemMetricsSnapshot) => void;
  toggleSidebar: () => void;
  addToast: (title: string, kind?: ToastItem['kind']) => void;
  dismissToast: (id: string) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
}

const defaultWsUrl =
  typeof window !== 'undefined'
    ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`
    : 'ws://localhost:8080';

export const useAppStore = create<AppStoreState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      drones: [],
      droneTrailHistory: {},
      connectionMode: 'disconnected',
      lastWsUpdate: null,
      globalSearch: '',
      selectedDroneId: null,
      metricsHistory: [],
      sidebarCollapsed: false,
      toasts: [],
      settings: {
        apiBaseUrl: '',
        wsBaseUrl: defaultWsUrl,
        allowDevFallback: true,
        lowBatteryThreshold: 15,
        units: 'metric',
        followSelectedOnMap: false,
      },

      setAuth: (token, user) => set({ token, user }),
      clearAuth: () => set({ token: null, user: null, connectionMode: 'disconnected' }),

      setDrones: (drones) =>
        set((state) => {
          const nextTrails = { ...state.droneTrailHistory };
          const now = Date.now();
          for (const d of drones) {
            if (d.status !== 'ACTIVE') continue;
            const prev = nextTrails[d.drone_id] ?? [];
            const last = prev[prev.length - 1];
            if (!last || Math.abs(last.lat - d.lat) > 1e-6 || Math.abs(last.lon - d.lon) > 1e-6) {
              const updated = [...prev, { lat: d.lat, lon: d.lon, ts: now }];
              nextTrails[d.drone_id] = updated.length > 40 ? updated.slice(updated.length - 40) : updated;
            }
          }
          return {
            drones,
            droneTrailHistory: nextTrails,
            lastWsUpdate: new Date().toISOString(),
          };
        }),

      setConnectionMode: (connectionMode) => set({ connectionMode }),
      setGlobalSearch: (globalSearch) => set({ globalSearch }),
      setSelectedDroneId: (selectedDroneId) => set({ selectedDroneId }),

      pushMetricsSnapshot: (snap) =>
        set((state) => {
          const next = [...state.metricsHistory, snap];
          return {
            metricsHistory: next.length > 60 ? next.slice(next.length - 60) : next,
          };
        }),

      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),

      addToast: (title, kind = 'info') => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        set((state) => ({ toasts: [...state.toasts.slice(-4), { id, title, kind }] }));
        window.setTimeout(() => {
          set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
        }, 4000);
      },

      dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

      updateSettings: (partial) =>
        set((state) => ({
          settings: { ...state.settings, ...partial },
        })),
    }),
    {
      name: 'aeropulse-settings-v1',
      partialize: (state) => ({
        settings: state.settings,
        token: state.token,
        user: state.user,
      }),
    },
  ),
);
