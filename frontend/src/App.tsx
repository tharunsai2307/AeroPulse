import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFleetStream } from './hooks/useFleetStream';
import { AppLayout } from './layouts/AppLayout';
import { AlertsCenterPage } from './pages/AlertsCenterPage';
import { DroneDetailsPage } from './pages/DroneDetailsPage';
import { DroneRegistryPage } from './pages/DroneRegistryPage';
import { FlightHistoryPage } from './pages/FlightHistoryPage';
import { LiveFleetPage } from './pages/LiveFleetPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemMonitoringPage } from './pages/SystemMonitoringPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 2000,
    },
  },
});

function AppShell() {
  useFleetStream();

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/fleet" element={<LiveFleetPage />} />
        <Route path="/registry" element={<DroneRegistryPage />} />
        <Route path="/drones/:id" element={<DroneDetailsPage />} />
        <Route path="/history" element={<FlightHistoryPage />} />
        <Route path="/alerts" element={<AlertsCenterPage />} />
        <Route path="/monitoring" element={<SystemMonitoringPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
