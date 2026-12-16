import { Navigate, Route, Routes } from "react-router";
import { PublicLayout } from "./layouts/PublicLayout";
import { StaffLayout } from "./layouts/StaffLayout";
import { SuperAdminLayout } from "./layouts/SuperAdminLayout";
import { LandingPage } from "./pages/LandingPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { QueueRegistrationPage } from "./pages/QueueRegistrationPage";
import { QueueFindPage } from "./pages/QueueFindPage";
import { QueueTrackingPage } from "./pages/QueueTrackingPage";
import { PublicDashboardPage } from "./pages/PublicDashboardPage";
import { StaffLoginPage } from "./pages/StaffLoginPage";
import { StaffTerminalPage } from "./pages/StaffTerminalPage";
import { SuperAdminLoginPage } from "./pages/SuperAdminLoginPage";
import { SuperAdminManagementPage } from "./pages/SuperAdminManagementPage";
import { SuperAdminSettingsPage } from "./pages/SuperAdminSettingsPage";
import { SuperAdminAnalyticsPage } from "./pages/SuperAdminAnalyticsPage";

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<LandingPage />} />
        <Route path="dashboard" element={<PublicDashboardPage />} />
        <Route path="dashboard/:serviceGroupSlug" element={<PublicDashboardPage />} />
        <Route path="queue" element={<Navigate to="/queue/new" replace />} />
        <Route path="queue/new" element={<QueueRegistrationPage />} />
        <Route path="queue/find" element={<QueueFindPage />} />
        <Route path="queue/:publicRef" element={<QueueTrackingPage />} />
      </Route>

      <Route element={<StaffLayout />}>
        <Route path="staff/login" element={<StaffLoginPage />} />
        <Route path="staff" element={<StaffTerminalPage />} />
      </Route>

      <Route element={<SuperAdminLayout />}>
        <Route path="su" element={<Navigate to="/su/management" replace />} />
        <Route path="su/login" element={<SuperAdminLoginPage />} />
        <Route path="su/management" element={<SuperAdminManagementPage />} />
        <Route path="su/settings" element={<SuperAdminSettingsPage />} />
        <Route path="su/analytics" element={<SuperAdminAnalyticsPage />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
