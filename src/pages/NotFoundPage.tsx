import { Link } from "react-router";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";

export function NotFoundPage() {
  return (
    <div className="site-layout">
      <SiteHeader context="Queue services" />
      <main className="content-shell">
        <section className="page-placeholder">
          <p className="eyebrow">PAGE NOT FOUND</p>
          <h1>We could not find that page.</h1>
          <p>The address may be incorrect or the page may have moved.</p>
          <Link className="text-link" to="/">Return to the home page</Link>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
