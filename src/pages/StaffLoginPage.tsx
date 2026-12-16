import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button } from "../components/Button";
import { ApiError } from "../services/api";
import { getStaffSession, staffLogin } from "../services/auth";

export function StaffLoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void getStaffSession()
      .then(() => {
        if (active) navigate("/staff", { replace: true });
      })
      .catch((sessionError: unknown) => {
        if (!active || (sessionError instanceof ApiError && sessionError.status === 401)) return;
        setError(sessionError instanceof Error ? sessionError.message : "Unable to verify the Staff session.");
      });
    return () => { active = false; };
  }, [navigate]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await staffLogin({ username: username.trim(), password });
      navigate("/staff", { replace: true });
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="staff-login-page">
      <div className="staff-login-heading">
        <p className="eyebrow">Staff access</p>
        <h1>Sign in to the Staff Terminal</h1>
        <p>Use your staff account to access your assigned counters and manage queues.</p>
      </div>

      <form className="form-panel staff-login-panel" onSubmit={handleSubmit}>
        {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
        <div className="form-field">
          <label htmlFor="staff-username">Username</label>
          <input
            id="staff-username"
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
          <label htmlFor="staff-password">Password</label>
          <input
            id="staff-password"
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
