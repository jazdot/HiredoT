import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { AppShell } from "./components/AppShell";
import { PwaUpdateToast } from "./components/PwaUpdateToast";
import { AuthPage } from "./features/auth/AuthPage";
import { FeedPage } from "./features/feed/FeedPage";
import { ShareCapturePage } from "./features/feed/ShareCapturePage";
import { PipelinePage } from "./features/pipeline/PipelinePage";
import { StudioPage } from "./features/studio/StudioPage";
import { CrmPage } from "./features/crm/CrmPage";
import { AnalyticsPage } from "./features/analytics/AnalyticsPage";
import { EmployerPage } from "./features/employer/EmployerPage";
import { SettingsPage } from "./features/settings/SettingsPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15000, retry: 1 },
  },
});

function AppRoutes() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <img src="/brand/svg/hiredot-mark-color.svg" alt="Loading HiredoT" className="w-10 h-10 animate-pulse" />
      </div>
    );
  }
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage />} />
        <Route path="*" element={<AuthPage />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/feed" replace />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<FeedPage />} />
        <Route path="/feed" element={<FeedPage />} />
        <Route path="/share-capture" element={<ShareCapturePage />} />
        <Route path="/pipeline" element={<PipelinePage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/crm" element={<CrmPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/employer" element={<EmployerPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/feed" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppRoutes />
            <PwaUpdateToast />
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
