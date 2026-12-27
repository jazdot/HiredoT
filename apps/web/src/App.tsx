import React from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { api } from "./api/client";
import { AppShell } from "./components/AppShell";
import { HiredoTLogo } from "./components/HiredoTLogo";
import { SkeletonList } from "./components/ui";
import { PwaUpdateToast } from "./components/PwaUpdateToast";
import { AuthPage } from "./features/auth/AuthPage";
import { CockpitPage } from "./features/cockpit/CockpitPage";
import { FeedPage } from "./features/feed/FeedPage";
import { ShareCapturePage } from "./features/feed/ShareCapturePage";
import { PipelinePage } from "./features/pipeline/PipelinePage";
import { StudioPage } from "./features/studio/StudioPage";
import { CrmPage } from "./features/crm/CrmPage";
import { AnalyticsPage } from "./features/analytics/AnalyticsPage";
import { SettingsPage } from "./features/settings/SettingsPage";
import { OnboardingFlow } from "./features/onboarding/OnboardingFlow";
import { AdminPage } from "./features/admin/AdminPage";
import { EmployerCockpitPage } from "./features/employer/EmployerCockpitPage";
import { EmployerRolesPage } from "./features/employer/EmployerRolesPage";
import { EmployerApplicantsPage } from "./features/employer/EmployerApplicantsPage";
import { EmployerCompanyPage } from "./features/employer/EmployerCompanyPage";
import { DoTongueStudioPage } from "./features/dotongue/DoTongueStudioPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15000, retry: 1 },
  },
});

function ProtectedWorkspace() {
  const { user, workspaceRole } = useAuth();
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
  const isDefaultCockpitRoute =
    location.pathname === "/" ||
    (workspaceRole === "employer"
      ? location.pathname === "/employer/cockpit"
      : location.pathname === "/cockpit");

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
    user?.role !== "guest" &&
    !(user?.role === "admin" && workspaceRole === "employer");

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

function AdminRouteGuard() {
  const { user, workspaceRole } = useAuth();
  if (user?.role !== "admin") {
    return <Navigate to={workspaceRole === "employer" ? "/employer/cockpit" : "/cockpit"} replace />;
  }
  return <AdminPage />;
}

function AppRoutes() {
  const { user, loading, workspaceRole } = useAuth();
  const { workspaceReadySplash } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <HiredoTLogo variant="mark" animation="loading" className="w-12 h-12" />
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
        <HiredoTLogo variant="stacked" animation="landing" className="h-24 w-auto" />
      </div>
    );
  }

  const isEmployer = workspaceRole === "employer";
  const defaultHome = isEmployer ? "/employer/cockpit" : "/cockpit";

  return (
    <Routes>
      <Route path="/login" element={<Navigate to={defaultHome} replace />} />
      <Route path="/dotongue" element={<DoTongueStudioPage />} />
      <Route element={<ProtectedWorkspace />}>
        <Route path="/" element={<Navigate to={defaultHome} replace />} />
        <Route path="/onboarding" element={<Outlet />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin" element={<AdminRouteGuard />} />
        <Route
          path="/ops"
          element={<Navigate to={user.role === "admin" ? "/admin" : defaultHome} replace />}
        />

        {isEmployer ? (
          <>
            <Route path="/employer" element={<Navigate to="/employer/cockpit" replace />} />
            <Route path="/employer/cockpit" element={<EmployerCockpitPage />} />
            <Route path="/employer/roles" element={<EmployerRolesPage />} />
            <Route path="/employer/applicants" element={<EmployerApplicantsPage />} />
            <Route path="/employer/company" element={<EmployerCompanyPage />} />
            <Route path="*" element={<Navigate to="/employer/cockpit" replace />} />
          </>
        ) : (
          <>
            <Route path="/cockpit" element={<CockpitPage />} />
            <Route path="/feed" element={<FeedPage />} />
            <Route path="/share-capture" element={<ShareCapturePage />} />
            <Route path="/pipeline" element={<PipelinePage />} />
            <Route path="/studio" element={<StudioPage />} />
            <Route path="/profile" element={<StudioPage />} />
            <Route path="/crm" element={<CrmPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="*" element={<Navigate to="/cockpit" replace />} />
          </>
        )}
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
