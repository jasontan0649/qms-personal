import { Navigate, Route, Routes } from "react-router";
import { PublicLayout } from "./layouts/PublicLayout";
import { StaffLayout } from "./layouts/StaffLayout";
import { SuperAdminLayout } from "./layouts/SuperAdminLayout";
import { LandingPage } from "./pages/LandingPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RoutePlaceholder } from "./pages/RoutePlaceholder";

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<LandingPage />} />
        <Route
          path="dashboard"
          element={
            <RoutePlaceholder
              section="Public dashboard"
              title="Dashboard"
              description="The overall queue dashboard will be implemented in Part 3."
            />
          }
        />
        <Route
          path="dashboard/:serviceGroupSlug"
          element={
            <RoutePlaceholder
              section="Public dashboard"
              title="Service Group dashboard"
              description="The Service Group queue view will be implemented in Part 3."
            />
          }
        />
        <Route path="queue" element={<Navigate to="/queue/new" replace />} />
        <Route
          path="queue/new"
          element={
            <RoutePlaceholder
              section="Student portal"
              title="Get a Number"
              description="Queue registration will be implemented in Part 2."
            />
          }
        />
        <Route
          path="queue/find"
          element={
            <RoutePlaceholder
              section="Student portal"
              title="Find My Queues"
              description="Queue lookup will be implemented in Part 2."
            />
          }
        />
        <Route
          path="queue/:publicRef"
          element={
            <RoutePlaceholder
              section="Student portal"
              title="Queue Tracking"
              description="Individual queue tracking will be implemented in Part 2."
            />
          }
        />
      </Route>

      <Route element={<StaffLayout />}>
        <Route
          path="staff/login"
          element={
            <RoutePlaceholder
              section="Staff"
              title="Staff Login"
              description="Staff authentication and counter selection will be implemented in Part 4."
            />
          }
        />
        <Route
          path="staff"
          element={
            <RoutePlaceholder
              section="Staff"
              title="Staff Workspace"
              description="The staff queue terminal will be implemented in Part 4."
            />
          }
        />
      </Route>

      <Route element={<SuperAdminLayout />}>
        <Route path="su" element={<Navigate to="/su/management" replace />} />
        <Route
          path="su/login"
          element={
            <RoutePlaceholder
              section="Super Admin"
              title="Super Admin Login"
              description="Super Admin authentication will be implemented in Part 5."
            />
          }
        />
        <Route
          path="su/management"
          element={
            <RoutePlaceholder
              section="Super Admin"
              title="Management"
              description="Service Groups, Services, Counters and Staff management will be implemented in Part 5."
            />
          }
        />
        <Route
          path="su/settings"
          element={
            <RoutePlaceholder
              section="Super Admin"
              title="Settings"
              description="Application settings will be implemented in Part 5."
            />
          }
        />
        <Route
          path="su/analytics"
          element={
            <RoutePlaceholder
              section="Super Admin"
              title="Analytics"
              description="Analytics is reserved for a later phase."
            />
          }
        />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
