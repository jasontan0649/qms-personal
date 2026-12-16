import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { SiteFooter } from "../components/SiteFooter";
import { SiteHeader } from "../components/SiteHeader";
import { ApiError } from "../services/api";
import { getSuperAdminSession, superAdminLogout } from "../services/auth";

export function SuperAdminLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isLogin = pathname === "/su/login";
  const [isChecking, setIsChecking] = useState(!isLogin);
  const [authError, setAuthError] = useState("");
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    if (isLogin) {
      setIsChecking(false);
      setAuthError("");
      return;
    }
    let active = true;
    setIsChecking(true);
    setAuthError("");
    void getSuperAdminSession()
      .then(() => { if (active) setIsChecking(false); })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          navigate("/su/login", { replace: true });
          return;
        }
        setAuthError(error instanceof Error ? error.message : "Unable to verify the Super Admin session.");
        setIsChecking(false);
      });
    return () => { active = false; };
  }, [isLogin, navigate]);

  async function handleLogout() {
    setIsSigningOut(true);
    try {
      await superAdminLogout();
    } catch {
      // The session may already have expired. Return to sign-in regardless.
    } finally {
      navigate("/su/login", { replace: true });
      setIsSigningOut(false);
    }
  }

  return (
    <div className="site-layout">
      <SiteHeader context="Super Admin" />
      <main className="content-shell content-shell--workspace content-shell--super-admin">
        {!isLogin && !isChecking && !authError ? (
          <div className="su-workspace-bar">
            <nav className="su-main-nav" aria-label="Super Admin navigation">
              <Link to="/su/management" className={pathname === "/su/management" ? "is-active" : ""}>Management</Link>
              <Link to="/su/settings" className={pathname === "/su/settings" ? "is-active" : ""}>Settings</Link>
              <Link to="/su/analytics" className={pathname === "/su/analytics" ? "is-active" : ""}>Analytics</Link>
            </nav>
            <button type="button" className="su-logout-button" onClick={() => void handleLogout()} disabled={isSigningOut}>{isSigningOut ? "Signing out…" : "Sign out"}</button>
          </div>
        ) : null}
        {isChecking ? <div className="su-loading">Verifying Super Admin session…</div> : null}
        {authError ? <div className="su-auth-error" role="alert"><p>{authError}</p><button type="button" onClick={() => navigate("/su/login", { replace: true })}>Return to sign in</button></div> : null}
        {(!isChecking && !authError) || isLogin ? <Outlet /> : null}
      </main>
      <SiteFooter />
    </div>
  );
}
