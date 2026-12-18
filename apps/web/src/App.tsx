import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api/client";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { AppShell } from "./components/AppShell";
import { PwaUpdateToast } from "./components/PwaUpdateToast";
import { SkeletonList } from "./components/ui";
import { AuthPage } from "./features/auth/AuthPage";
import { CockpitPage } from "./features/cockpit/CockpitPage";
import { OnboardingFlow } from "./features/onboarding/OnboardingFlow";
import { FeedPage } from "./features/feed/FeedPage";
import { ShareCapturePage } from "./features/feed/ShareCapturePage";
import { PipelinePage } from "./features/pipeline/PipelinePage";
import { StudioPage } from "./features/studio/StudioPage";
import { OpsPage } from "./features/ops/OpsPage";
import { CrmPage } from "./features/crm/CrmPage";
import { AnalyticsPage } from "./features/analytics/AnalyticsPage";
import { EmployerPage } from "./features/employer/EmployerPage";
import { SettingsPage } from "./features/settings/SettingsPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15000, retry: 1 },
  },
});

function CockpitOrOnboarding() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [skipped, setSkipped] = React.useState(
    () => typeof window !== "undefined" && sessionStorage.getItem("hiredot_onboarding_skipped") === "1"
  );
  const [launchHold, setLaunchHold] = React.useState(false);

  const { data: state, isLoading } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
    enabled: Boolean(user),
    staleTime: 30000,
  });

  if (isLoading) return <SkeletonList count={4} />;
  if (state && (!state.onboarding_completed || launchHold) && !skipped && user?.role !== "guest") {
    return (
      <OnboardingFlow
        onBeforeComplete={() => setLaunchHold(true)}
        onLaunch={() => {
          setLaunchHold(false);
          qc.invalidateQueries({ queryKey: ["onboarding-state"] });
        }}
        onSkip={() => {
          try {
            sessionStorage.setItem("hiredot_onboarding_skipped", "1");
          } catch {
            // ignore
          }
          setSkipped(true);
        }}
      />
    );
  }
  return <CockpitPage />;
}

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
      <Route path="/login" element={<Navigate to="/cockpit" replace />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<CockpitOrOnboarding />} />
        <Route path="/cockpit" element={<CockpitOrOnboarding />} />
        <Route path="/onboarding" element={<OnboardingFlow />} />
        <Route path="/feed" element={<FeedPage />} />
        <Route path="/share-capture" element={<ShareCapturePage />} />
        <Route path="/pipeline" element={<PipelinePage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/ops" element={<OpsPage />} />
        <Route path="/crm" element={<CrmPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/employer" element={<EmployerPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/cockpit" replace />} />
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
