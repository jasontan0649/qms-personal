import { useState, type FormEvent } from "react";
import { Button, ButtonLink } from "../components/Button";
import { queueStatusClass, queueStatusLabel, type QueueStatus } from "../app/queue";
import { apiRequest } from "../services/api";

type QueueMatch = {
  public_ref: string;
  queue_number: string;
  queue_date: string;
  status: QueueStatus;
  service_name: string | null;
  service_group_name: string;
  counter_name: string | null;
  tracking_path: string;
};

type QueueFindResponse = {
  business_date: string;
  queues: QueueMatch[];
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred. Please try again.";
}

export function QueueFindPage() {
  const [studentId, setStudentId] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<QueueFindResponse | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setResult(null);
    setIsSubmitting(true);

    try {
      const response = await apiRequest<QueueFindResponse>("/public/queues/find", {
        method: "POST",
        body: JSON.stringify({
          student_id: studentId.trim(),
          student_email: studentEmail.trim(),
        }),
      });
      setResult(response);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="form-page">
      <p className="eyebrow">STUDENT PORTAL</p>
      <h1>Find My Queues</h1>
      <p className="page-intro">
        Enter the Student ID and email address used during registration. Your queues for the current business day will appear below.
      </p>

      <form className="form-panel" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="find-student-id">Student ID</label>
          <input
            id="find-student-id"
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
          <label htmlFor="find-student-email">Email address</label>
          <input
            id="find-student-email"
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

        {error ? <p className="form-message form-message--error" role="alert">{error}</p> : null}

        <div className="form-actions">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Searching…" : "Find My Queues"}
          </Button>
        </div>
      </form>

      {result ? (
        <section className="lookup-results" aria-live="polite">
          <div className="lookup-results__heading">
            <h2>Today's queues</h2>
            <span>{result.business_date}</span>
          </div>

          {result.queues.length === 0 ? (
            <p className="empty-state">
              No active or uncompleted queues were found for these details today. Check the Student ID and email address, or register a new queue.
            </p>
          ) : (
            <>
              <p className="results-count">
                {result.queues.length} {result.queues.length === 1 ? "queue" : "queues"} found.
              </p>
              <ul className="queue-result-list">
                {result.queues.map((queue) => (
                  <li className="queue-result" key={queue.public_ref}>
                    <div className="queue-result__main">
                      <strong className="queue-result__number">{queue.queue_number}</strong>
                      <span className={queueStatusClass(queue.status)}>{queueStatusLabel(queue.status)}</span>
                    </div>
                    <p className="queue-result__service">{queue.service_name || "Service"}</p>
                    <p className="queue-result__meta">
                      {queue.service_group_name}
                      {queue.counter_name ? ` · ${queue.counter_name}` : ""}
                    </p>
                    { /^[0-9a-f]{64}$/.test(queue.public_ref) ? (
                      <ButtonLink to={`/queue/${queue.public_ref}`} variant="secondary">
                        View queue
                      </ButtonLink>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ) : null}

      <p className="form-footnote">
        Need a new queue number? <ButtonLink to="/queue/new" variant="secondary">Get a Number</ButtonLink>
      </p>
    </section>
  );
}
