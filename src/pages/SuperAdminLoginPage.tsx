import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button } from "../components/Button";
import { ApiError } from "../services/api";
import { getSuperAdminSession, superAdminLogin } from "../services/auth";

export function SuperAdminLoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void getSuperAdminSession()
      .then(() => {
        if (active) navigate("/su/management", { replace: true });
      })
      .catch((sessionError: unknown) => {
        if (!active || (sessionError instanceof ApiError && sessionError.status === 401)) return;
        setError(sessionError instanceof Error ? sessionError.message : "Unable to verify the Super Admin session.");
      });
    return () => { active = false; };
  }, [navigate]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await superAdminLogin({ username: username.trim(), password });
      navigate("/su/management", { replace: true });
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="su-login-page">
      <div className="su-page-heading">
        <p className="eyebrow">Administration</p>
        <h1>Super Admin sign in</h1>
        <p>Sign in to manage the queue system, its services, counters and staff accounts.</p>
      </div>

      <form className="form-panel su-login-panel" onSubmit={handleSubmit}>
        {error ? <p className="su-alert su-alert--error" role="alert">{error}</p> : null}
        <div className="form-field">
          <label htmlFor="su-username">Username</label>
          <input
            id="su-username"
            name="username"
            autoComplete="username"
            autoFocus
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={isSubmitting}
          />
        </div>
        <div className="form-field">
          <label htmlFor="su-password">Password</label>
          <input
            id="su-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={isSubmitting}
          />
        </div>
        <div className="form-actions">
          <Button type="submit" disabled={isSubmitting || !username.trim() || !password}>
            {isSubmitting ? "Signing in…" : "Sign in"}
          </Button>
        </div>
      </form>
    </section>
  );
}
