import { useEffect, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router";
import { queueStatusClass, queueStatusLabel, type QueueStatus } from "../app/queue";
import { ButtonLink } from "../components/Button";
import { ApiError, apiRequest } from "../services/api";
import { connectToQueueLive, type QueueLiveStatus } from "../services/live";

type QueueTrackingData = {
  student_id: string;
  queue_number: string;
  queue_date: string;
  status: QueueStatus;
  display_status: QueueStatus | "previous_day";
  service_name: string | null;
  service_group: {
    name: string;
    slug: string;
    prefix: string;
    color_hex: string;
  };
  counter_name: string | null;
  queue_position: number;
  people_ahead: number;
  currently_called_number: string | null;
  arrival_at: string;
  called_at: string | null;
  started_at: string | null;
  is_current_business_day: boolean;
  tracking_available: boolean;
};

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "This queue is no longer available for tracking. It may have been completed, or the tracking link may be invalid.";
  }
  return error instanceof Error ? error.message : "Unable to load this queue. Please try again.";
}

function QueueStatusMessage({ queue }: { queue: QueueTrackingData }) {
  if (!queue.is_current_business_day) {
    return (
      <p className="tracking-notice" aria-live="polite">
        This queue was issued on a previous business day. It is no longer part of today's active queue, but this tracking page remains available while the queue is not completed.
      </p>
    );
  }

  switch (queue.status) {
    case "waiting":
      return <p className="tracking-notice" aria-live="polite">Please wait until your queue number is called.</p>;
    case "called":
      return (
        <p className="tracking-notice tracking-notice--important" aria-live="polite">
          Your number has been called. Please proceed to {queue.counter_name || "the assigned counter"}.
        </p>
      );
    case "serving":
      return (
        <p className="tracking-notice tracking-notice--important" aria-live="polite">
          You are being served{queue.counter_name ? ` at ${queue.counter_name}` : ""}.
        </p>
      );
    case "on_hold":
      return <p className="tracking-notice" aria-live="polite">Your queue is currently on hold.</p>;
    case "no_show":
      return <p className="tracking-notice" aria-live="polite">This queue was marked as no-show. The tracking page remains available for reference.</p>;
    case "cancelled":
      return <p className="tracking-notice" aria-live="polite">This queue has been cancelled.</p>;
    case "completed":
      return <p className="tracking-notice" aria-live="polite">This queue has been completed.</p>;
    default:
      return <p className="tracking-notice" aria-live="polite">Queue status: {queueStatusLabel(queue.status)}.</p>;
  }
}

export function QueueTrackingPage() {
  const { publicRef = "" } = useParams();
  const [queue, setQueue] = useState<QueueTrackingData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [liveStatus, setLiveStatus] = useState<QueueLiveStatus | "offline">("offline");

  useEffect(() => {
    let active = true;
    let initialLoad = true;
    let stopLive: (() => void) | null = null;
    let hasQueueSnapshot = false;

    const loadQueue = async () => {
      try {
        const response = await apiRequest<QueueTrackingData>(
          `/public/queues/${encodeURIComponent(publicRef)}`,
        );
        if (!active) return;

        hasQueueSnapshot = true;
        setQueue(response);
        setLoadError("");
        setRefreshError("");

        const canReceiveLiveUpdates = response.is_current_business_day
          && ["waiting", "called", "serving", "on_hold"].includes(response.status);

        if (canReceiveLiveUpdates && !stopLive) {
          stopLive = connectToQueueLive({
            onQueueChange: () => { void loadQueue(); },
            onStatusChange: setLiveStatus,
          });
        } else if (!canReceiveLiveUpdates && stopLive) {
          stopLive();
          stopLive = null;
          setLiveStatus("offline");
        }
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          setQueue(null);
          setLoadError(errorMessage(error));
          setRefreshError("");
          stopLive?.();
          stopLive = null;
          setLiveStatus("offline");
        } else if (hasQueueSnapshot) {
          setRefreshError("The latest queue status could not be refreshed. Live updates will retry automatically.");
        } else {
          setLoadError(errorMessage(error));
        }
      } finally {
        if (initialLoad) {
          initialLoad = false;
          if (active) setIsLoading(false);
        }
      }
    };

    if (!/^[0-9a-f]{64}$/.test(publicRef)) {
      setQueue(null);
      setLoadError("This tracking link is invalid.");
      setIsLoading(false);
    } else {
      setIsLoading(true);
      setLoadError("");
      setRefreshError("");
      setQueue(null);
      void loadQueue();
    }

    return () => {
      active = false;
      stopLive?.();
    };
  }, [publicRef]);

  if (isLoading) {
    return (
      <section className="tracking-page">
        <p className="eyebrow">QUEUE TRACKING</p>
        <h1>Loading your queue…</h1>
      </section>
    );
  }

  if (!queue) {
    return (
      <section className="tracking-page">
        <p className="eyebrow">QUEUE TRACKING</p>
        <h1>Queue unavailable</h1>
        <p className="page-intro" role="alert">{loadError || "This queue could not be found."}</p>
        <div className="tracking-actions">
          <ButtonLink to="/queue/find">Find My Queues</ButtonLink>
          <ButtonLink to="/queue/new" variant="secondary">Get a Number</ButtonLink>
        </div>
      </section>
    );
  }

  return (
    <section className="tracking-page">
      <p className="eyebrow">QUEUE TRACKING</p>
      <div className="tracking-heading">
        <div>
          <h1>Your queue number</h1>
          <p className="tracking-number">{queue.queue_number}</p>
        </div>
        <span className={queueStatusClass(queue.is_current_business_day ? queue.status : "previous_day")}>
          {queue.is_current_business_day ? queueStatusLabel(queue.status) : "Previous business day"}
        </span>
      </div>

      <div
        className="tracking-group"
        style={{ "--service-group-color": queue.service_group.color_hex } as CSSProperties}
      >
        <span>{queue.service_group.name}</span>
        <strong>{queue.service_name || "Service"}</strong>
      </div>

      <QueueStatusMessage queue={queue} />

      {queue.is_current_business_day && queue.status === "waiting" ? (
        <div className="people-ahead-panel">
          <strong>{queue.people_ahead}</strong>
          <span>{queue.people_ahead === 1 ? "person ahead of you" : "people ahead of you"}</span>
          {queue.currently_called_number ? (
            <small>Currently called: {queue.currently_called_number}</small>
          ) : null}
        </div>
      ) : null}

      <dl className="tracking-details">
        <div>
          <dt>Student ID</dt>
          <dd>{queue.student_id}</dd>
        </div>
        <div>
          <dt>Queue date</dt>
          <dd>{queue.queue_date}</dd>
        </div>
        <div>
          <dt>Counter</dt>
          <dd>{queue.counter_name || "Not assigned"}</dd>
        </div>
      </dl>

      {refreshError ? <p className="form-message form-message--warning" role="status">{refreshError}</p> : null}
      {liveStatus !== "offline" && queue.is_current_business_day && ["waiting", "called", "serving", "on_hold"].includes(queue.status) ? (
        <p className="live-status" aria-live="polite">
          {liveStatus === "connected" ? "Live updates connected" : liveStatus === "connecting" ? "Connecting to live updates…" : "Reconnecting to live updates…"}
        </p>
      ) : null}

      <div className="tracking-actions">
        <ButtonLink to="/queue/find" variant="secondary">Find My Queues</ButtonLink>
        <ButtonLink to="/queue/new">Get Another Number</ButtonLink>
      </div>
      <p className="tracking-back-link"><Link to="/">Back to home</Link></p>
    </section>
  );
}
