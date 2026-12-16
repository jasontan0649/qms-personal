import { Outlet, useLocation } from "react-router";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";

export function PublicLayout() {
  const { pathname } = useLocation();
  const isDashboard = pathname === "/dashboard" || pathname.startsWith("/dashboard/");

  return (
    <div className="site-layout">
      <SiteHeader context={isDashboard ? "Queue Dashboard" : "Queue services"} />
      <main className={`content-shell${isDashboard ? " content-shell--dashboard" : ""}`}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
