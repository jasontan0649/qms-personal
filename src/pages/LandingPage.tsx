import { ButtonLink } from "../components/Button";
import { useBranding } from "../app/branding";

export function LandingPage() {
  const branding = useBranding();

  return (
    <section className="landing-page">
      <p className="eyebrow">QUEUE SERVICES</p>
      <h1>{branding.heading}</h1>
      <p className="landing-description">{branding.description}</p>
      <div className="landing-actions">
        <ButtonLink to="/dashboard" variant="secondary">Dashboard</ButtonLink>
        <ButtonLink to="/queue/new">Get a Number</ButtonLink>
      </div>
    </section>
  );
}
