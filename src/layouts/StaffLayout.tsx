import { Outlet } from "react-router";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";

export function StaffLayout() {
  return (
    <div className="site-layout">
      <SiteHeader context="Staff Terminal" />
      <main className="content-shell content-shell--workspace content-shell--staff">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
