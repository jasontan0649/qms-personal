import { Outlet } from "react-router";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";

export function PublicLayout() {
  return (
    <div className="site-layout">
      <SiteHeader context="Queue services" />
      <main className="content-shell">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
