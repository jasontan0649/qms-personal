import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "../components/Button";
import { apiRequest } from "../services/api";

type PublicBootstrap = {
  groups: Array<{
    id: number;
    prefix: string;
    display_name: string;
    slug: string;
    color_hex: string;
    wait_sla_minutes: number;
  }>;
  services: Array<{
    id: number;
    display_name: string;
    service_group_id: number;
    prefix: string;
    service_group_name: string;
  }>;
};

type RegistrationResponse = {
  public_ref: string;
  tracking_path: string;
  student_id: string;
  queue_number: string;
  queue_date: string;
  timezone: string;
  status: "waiting";
  created_at: string;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred. Please try again.";
}

export function QueueRegistrationPage() {
  const navigate = useNavigate();
  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [isLoadingServices, setIsLoadingServices] = useState(true);
  const [serviceLoadError, setServiceLoadError] = useState("");
  const [studentId, setStudentId] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const loadServices = useCallback(async () => {
    setIsLoadingServices(true);
    setServiceLoadError("");
    try {
      const response = await apiRequest<PublicBootstrap>("/public/bootstrap");
      setBootstrap(response);
    } catch (error) {
      setServiceLoadError(errorMessage(error));
    } finally {
      setIsLoadingServices(false);
    }
  }, []);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError("");
    setIsSubmitting(true);

    try {
      const response = await apiRequest<RegistrationResponse>("/public/queues", {
        method: "POST",
        body: JSON.stringify({
          student_id: studentId.trim(),
          student_email: studentEmail.trim(),
          service_id: Number(serviceId),
          privacy_consent: privacyConsent,
        }),
      });

      if (!/^[0-9a-f]{64}$/.test(response.public_ref)) {
        throw new Error("The server returned an invalid tracking reference. Please contact the office.");
      }

      navigate(`/queue/${response.public_ref}`, { replace: true });
    } catch (error) {
      setSubmitError(errorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  const services = bootstrap?.services ?? [];
  const canRegister = !isLoadingServices && !serviceLoadError && services.length > 0;

  return (
    <section className="form-page">
      <p className="eyebrow">STUDENT PORTAL</p>
      <h1>Get a Number</h1>
      <p className="page-intro">
        Enter your details and choose the service you need. Your queue number will be shown after registration.
      </p>

      {serviceLoadError ? (
        <div className="form-message form-message--error" role="alert">
          <p>Unable to load the available services. {serviceLoadError}</p>
          <Button type="button" variant="secondary" onClick={() => void loadServices()}>
            Try again
          </Button>
        </div>
      ) : null}

      {!serviceLoadError ? (
        <form className="form-panel" onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor="student-id">Student ID</label>
            <input
              id="student-id"
              name="student_id"
              type="text"
              autoComplete="username"
              maxLength={100}
              required
              value={studentId}
              onChange={(event) => setStudentId(event.target.value)}
              placeholder="Enter your Student ID"
            />
          </div>

          <div className="form-field">
            <label htmlFor="student-email">Email address</label>
            <input
              id="student-email"
              name="student_email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              value={studentEmail}
              onChange={(event) => setStudentEmail(event.target.value)}
              placeholder="name@example.com"
            />
          </div>

          <div className="form-field">
            <label htmlFor="service-id">Service</label>
            <select
              id="service-id"
              name="service_id"
              required
              value={serviceId}
              onChange={(event) => setServiceId(event.target.value)}
              disabled={!canRegister}
            >
              <option value="">
                {isLoadingServices ? "Loading services…" : "Select a service"}
              </option>
              {(bootstrap?.groups ?? []).map((group) => {
                const groupServices = services.filter((service) => service.service_group_id === group.id);
                if (groupServices.length === 0) return null;
                return (
                  <optgroup key={group.id} label={group.display_name}>
                    {groupServices.map((service) => (
                      <option key={service.id} value={service.id}>
                        {service.display_name}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
            {!isLoadingServices && services.length === 0 ? (
              <p className="field-help">No services are currently available. Please contact the office.</p>
            ) : null}
          </div>

          <label className="consent-row" htmlFor="privacy-consent">
            <input
              id="privacy-consent"
              name="privacy_consent"
              type="checkbox"
              required
              checked={privacyConsent}
              onChange={(event) => setPrivacyConsent(event.target.checked)}
            />
            <span>
              I agree that my Student ID and email address may be collected and used to manage this queue registration.
            </span>
          </label>

          {submitError ? <p className="form-message form-message--error" role="alert">{submitError}</p> : null}

          <div className="form-actions">
            <Button type="submit" disabled={!canRegister || isSubmitting}>
              {isSubmitting ? "Registering…" : "Get a Number"}
            </Button>
          </div>
        </form>
      ) : null}

      <p className="form-footnote">
        Already registered today? <Link to="/queue/find">Find your queues</Link>.
      </p>
    </section>
  );
}
