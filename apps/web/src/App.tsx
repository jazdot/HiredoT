import React from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api/client";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { AppShell } from "./components/AppShell";
import { HiredoTLogo } from "./components/HiredoTLogo";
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

function ProtectedWorkspace() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const location = useLocation();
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

  const isExplicitOnboarding = location.pathname === "/onboarding";
  const isDefaultCockpitRoute = location.pathname === "/" || location.pathname === "/cockpit";

  if (isDefaultCockpitRoute && isLoading) {
    return (
      <div className="min-h-screen bg-canvas p-6 flex items-center justify-center">
        <div className="w-full max-w-3xl">
          <SkeletonList count={3} />
        </div>
      </div>
    );
  }

  const autoTrigger =
    isDefaultCockpitRoute &&
    Boolean(state) &&
    (!state!.onboarding_completed || launchHold) &&
    !skipped &&
    user?.role !== "guest";

  // Render distraction-free OnboardingFlow completely OUTSIDE AppShell
  if (isExplicitOnboarding || autoTrigger) {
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

  return <AppShell />;
}

function AppRoutes() {
  const { user, loading, workspaceReadySplash } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <HiredoTLogo variant="mark" className="w-10 h-10 animate-pulse" />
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

  if (workspaceReadySplash) {
    return (
      <div
        data-testid="workspace-ready-splash"
        className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-3 p-6 transition-opacity duration-200"
      >
        <HiredoTLogo variant="stacked" className="h-24 w-auto" />
        <p className="text-[11px] font-mono uppercase tracking-[0.25em] text-gold font-semibold">
          WORKSPACE READY
        </p>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/cockpit" replace />} />
      <Route element={<ProtectedWorkspace />}>
        <Route path="/" element={<CockpitPage />} />
        <Route path="/cockpit" element={<CockpitPage />} />
        <Route path="/onboarding" element={<Outlet />} />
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
