import { useEffect, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router";
import type { PublicDashboardGroup, PublicDashboardSnapshot } from "../app/dashboard";
import { formatDashboardDateTime } from "../app/dashboard";
import { QueueBoard } from "../components/QueueBoard";
import { ApiError, apiRequest } from "../services/api";
import { connectToQueueLive, type QueueLiveStatus } from "../services/live";

function dashboardError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "This Service Group is unavailable. It may have been removed or deactivated.";
  }
  return error instanceof Error ? error.message : "Unable to load the queue dashboard. Please try again.";
}

function ServiceGroupCard({ group }: { group: PublicDashboardGroup }) {
  const waitingLabel = group.waiting_count === 1 ? "1 student waiting" : `${group.waiting_count} students waiting`;

  return (
    <Link
      className="service-group-card"
      to={`/dashboard/${encodeURIComponent(group.slug)}`}
      style={{ "--service-group-color": group.color_hex } as CSSProperties}
      aria-label={`${group.display_name}: ${waitingLabel}`}
    >
      <span className="service-group-card__name">{group.display_name}</span>
      <strong className="service-group-card__count">{group.waiting_count}</strong>
    </Link>
  );
}

function LiveIndicator({ status }: { status: QueueLiveStatus | "offline" }) {
  const connected = status === "connected";

  return (
    <span
      className={`dashboard-live-status dashboard-live-status--${connected ? "connected" : "disconnected"}`}
      role="status"
      aria-label={connected ? "Live updates connected" : "Live updates disconnected"}
    >
      <span className="dashboard-live-status__dot" aria-hidden="true" />
      {connected ? "Live" : "Disconnected"}
    </span>
  );
}

export function PublicDashboardPage() {
  const { serviceGroupSlug } = useParams();
  const [snapshot, setSnapshot] = useState<PublicDashboardSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [liveStatus, setLiveStatus] = useState<QueueLiveStatus | "offline">("offline");
  const [clockNow, setClockNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    let hasSnapshot = false;
    let stopLive: (() => void) | null = null;
    const endpoint = serviceGroupSlug
      ? `/public/dashboard/${encodeURIComponent(serviceGroupSlug)}`
      : "/public/dashboard";

    const loadDashboard = async () => {
      try {
        const response = await apiRequest<PublicDashboardSnapshot>(endpoint);
        if (!active) return;

        hasSnapshot = true;
        setSnapshot(response);
        setLoadError("");
        setRefreshError("");

        if (!stopLive) {
          stopLive = connectToQueueLive({
            onQueueChange: () => { void loadDashboard(); },
            onStatusChange: setLiveStatus,
          });
        }
      } catch (error) {
        if (!active) return;
        if (hasSnapshot) {
          setRefreshError("The latest queue information could not be refreshed. Live updates will retry automatically.");
        } else {
          setLoadError(dashboardError(error));
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    setSnapshot(null);
    setIsLoading(true);
    setLoadError("");
    setRefreshError("");
    setLiveStatus("offline");
    void loadDashboard();

    return () => {
      active = false;
      stopLive?.();
    };
  }, [serviceGroupSlug]);

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClockNow(new Date()), 30_000);
    return () => window.clearInterval(clockTimer);
  }, []);

  if (isLoading && !snapshot) {
    return (
      <section className="dashboard-page">
        <h1>Loading queue information…</h1>
      </section>
    );
  }

  if (!snapshot) {
    return (
      <section className="dashboard-page">
        <h1>Dashboard unavailable</h1>
        <p className="page-intro" role="alert">{loadError || "Queue information could not be loaded."}</p>
        <Link className="text-link" to="/dashboard">Return to the queue dashboard</Link>
      </section>
    );
  }

  const selectedGroup = serviceGroupSlug ? snapshot.groups[0] : null;
  const displayedDateTime = formatDashboardDateTime(clockNow, snapshot.timezone);

  return (
    <section className="dashboard-page">
      {refreshError ? <p className="dashboard-refresh-message" role="status">{refreshError}</p> : null}

      <section className="dashboard-groups" aria-labelledby="dashboard-groups-heading">
        <div className="dashboard-section-heading dashboard-section-heading--with-meta">
          <div className="dashboard-section-title">
            <h2 id="dashboard-groups-heading">
              {selectedGroup ? selectedGroup.display_name : "Service Groups"}
            </h2>
            <span>Waiting</span>
            {selectedGroup ? <Link to="/dashboard">All Service Groups</Link> : null}
          </div>
          <div className="dashboard-meta">
            <time className="dashboard-date-time" dateTime={clockNow.toISOString()}>
              {displayedDateTime}
            </time>
            <LiveIndicator status={liveStatus} />
          </div>
        </div>
        {snapshot.groups.length > 0 ? (
          <div className="service-group-grid">
            {snapshot.groups.map((group) => <ServiceGroupCard group={group} key={group.id} />)}
          </div>
        ) : (
          <p className="dashboard-empty-groups">No active Service Groups are configured.</p>
        )}
      </section>

      <QueueBoard called={snapshot.called} waiting={snapshot.waiting} />
    </section>
  );
}
