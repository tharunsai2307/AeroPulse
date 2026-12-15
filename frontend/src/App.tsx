import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFleetStream } from './hooks/useFleetStream';
import { AppLayout } from './layouts/AppLayout';
import { AlertsCenterPage } from './pages/AlertsCenterPage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { DroneDetailsPage } from './pages/DroneDetailsPage';
import { FleetIntelligencePage } from './pages/FleetIntelligencePage';
import { FlightAnalyticsPage } from './pages/FlightAnalyticsPage';
import { LiveTelemetryPage } from './pages/LiveTelemetryPage';
import { LoginPage } from './pages/LoginPage';
import { MissionControlPage } from './pages/MissionControlPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SettingsPage } from './pages/SettingsPage';
import { SimulationLabPage } from './pages/SimulationLabPage';
import { SystemMonitoringPage } from './pages/SystemMonitoringPage';
import { useAppStore } from './stores/appStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 2000,
    },
  },
});

function ProtectedAppShell() {
  const token = useAppStore((s) => s.token);
  useFleetStream();

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  return <AppLayout />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<ProtectedAppShell />}>
            <Route path="/" element={<CommandCenterPage />} />
            <Route path="/fleet-intelligence" element={<FleetIntelligencePage />} />
            <Route path="/missions" element={<MissionControlPage />} />
            <Route path="/telemetry" element={<LiveTelemetryPage />} />
            <Route path="/alerts" element={<AlertsCenterPage />} />
            <Route path="/analytics" element={<FlightAnalyticsPage />} />
            <Route path="/sim-lab" element={<SimulationLabPage />} />
            <Route path="/monitoring" element={<SystemMonitoringPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/drones/:id" element={<DroneDetailsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
