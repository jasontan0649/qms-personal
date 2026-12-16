import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { queueStatusLabel } from "../app/queue";
import {
  formatStaffDate,
  formatStaffTime,
  type StaffCounter,
  type StaffLiveStatus,
  type StaffQueue,
  type StaffQueueSnapshot,
  type StaffTransferService,
} from "../app/staff";
import { Button } from "../components/Button";
import { useBranding } from "../app/branding";
import { ApiError } from "../services/api";
import { getStaffSession, staffLogout, type StaffSession } from "../services/auth";
import {
  callNextQueue,
  getStaffCounters,
  getStaffCounterQueues,
  getTransferServices,
  performStaffQueueAction,
  transferStaffQueue,
} from "../services/staff";
import { connectToQueueLive } from "../services/live";

const COUNTER_STORAGE_KEY = "qms_staff_counter_id";

type QueueAction = "recall" | "start" | "hold" | "resume" | "complete" | "no-show";

function terminalError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return "Your Staff session has expired. Please sign in again.";
  return error instanceof Error ? error.message : "The Staff Terminal could not complete the request.";
}

function liveText(status: StaffLiveStatus): string {
  return status === "connected" ? "Live" : "Disconnected";
}

function QueueIdentity({ queue, timeZone }: { queue: StaffQueue; timeZone: string }) {
  return (
    <div className="staff-queue-identity">
      <strong>{queue.queue_number}</strong>
      <span className={`status-badge status-badge--${queue.status}`}>{queueStatusLabel(queue.status)}</span>
      <dl>
        <div><dt>Student ID</dt><dd>{queue.student_id}</dd></div>
        <div><dt>Service</dt><dd>{queue.service_name || "—"}</dd></div>
        <div><dt>Service Group</dt><dd>{queue.service_group_name}</dd></div>
        <div><dt>Entered queue</dt><dd>{formatStaffTime(queue.current_queue_entered_at, timeZone)}</dd></div>
        {queue.called_at ? <div><dt>Called at</dt><dd>{formatStaffTime(queue.called_at, timeZone)}</dd></div> : null}
        {queue.started_at ? <div><dt>Service started</dt><dd>{formatStaffTime(queue.started_at, timeZone)}</dd></div> : null}
      </dl>
    </div>
  );
}

function WaitingQueueTable({ queues, timeZone }: { queues: StaffQueue[]; timeZone: string }) {
  if (queues.length === 0) {
    return <p className="staff-empty-state">No students are waiting for this Counter.</p>;
  }

  return (
    <div className="staff-table-wrap">
      <table className="staff-queue-table">
        <thead>
          <tr>
            <th scope="col">Queue</th>
            <th scope="col">Student ID</th>
            <th scope="col">Service</th>
            <th scope="col">Service Group</th>
            <th scope="col">Entered</th>
          </tr>
        </thead>
        <tbody>
          {queues.map((queue) => (
            <tr key={queue.id}>
              <td><strong className="staff-table-queue-number">{queue.queue_number}</strong>{queue.priority_level > 0 ? <span className="staff-priority-label">Priority</span> : null}</td>
              <td>{queue.student_id}</td>
              <td>{queue.service_name || "—"}</td>
              <td>
                <span className="staff-group-label" style={{ "--staff-group-color": queue.service_group_color } as CSSProperties}>
                  {queue.service_group_name}
                </span>
              </td>
              <td>{formatStaffTime(queue.current_queue_entered_at, timeZone)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StaffTerminalPage() {
  const navigate = useNavigate();
  const branding = useBranding();
  const [session, setSession] = useState<StaffSession | null>(null);
  const [counters, setCounters] = useState<StaffCounter[]>([]);
  const [selectedCounterId, setSelectedCounterId] = useState<number | null>(null);
  const [snapshot, setSnapshot] = useState<StaffQueueSnapshot | null>(null);
  const [serviceGroupFilter, setServiceGroupFilter] = useState("all");
  const [liveStatus, setLiveStatus] = useState<StaffLiveStatus>("offline");
  const [isInitialising, setIsInitialising] = useState(true);
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState(false);
  const [isCallingNext, setIsCallingNext] = useState(false);
  const [busyQueueAction, setBusyQueueAction] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [transferQueue, setTransferQueue] = useState<StaffQueue | null>(null);
  const [transferServices, setTransferServices] = useState<StaffTransferService[]>([]);
  const [isLoadingTransferServices, setIsLoadingTransferServices] = useState(false);
  const [transferServiceId, setTransferServiceId] = useState("");
  const [transferMode, setTransferMode] = useState<"standard" | "express">("standard");
  const [transferReason, setTransferReason] = useState("");
  const [handoverNote, setHandoverNote] = useState("");
  const [isTransferring, setIsTransferring] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const soundEnabledRef = useRef(false);
  const chimeAudioRef = useRef<HTMLAudioElement | null>(null);
  const previousCalledQueuesRef = useRef<Map<number, string | null> | null>(null);

  const selectedCounter = useMemo(
    () => counters.find((counter) => counter.id === selectedCounterId) ?? null,
    [counters, selectedCounterId],
  );
  const activeQueue = snapshot?.serving[0] ?? snapshot?.called[0] ?? null;
  const filteredWaitingCount = snapshot
    ? serviceGroupFilter === "all"
      ? snapshot.waiting.length
      : snapshot.waiting.filter((queue) => queue.service_group_id === Number(serviceGroupFilter)).length
    : 0;

  useEffect(() => {
    if (!transferQueue) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isTransferring) setTransferQueue(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isTransferring, transferQueue]);

  useEffect(() => {
    soundEnabledRef.current = false;
    setSoundEnabled(false);
    previousCalledQueuesRef.current = null;
    if (!branding.chimeUrl) {
      chimeAudioRef.current = null;
      return;
    }
    const audio = new Audio(branding.chimeUrl);
    audio.setAttribute("referrerpolicy", "no-referrer");
    audio.preload = "auto";
    audio.volume = 0.8;
    chimeAudioRef.current = audio;
    return () => {
      audio.pause();
      if (chimeAudioRef.current === audio) chimeAudioRef.current = null;
    };
  }, [branding.chimeUrl]);

  const playQueueChime = useCallback(() => {
    const audio = chimeAudioRef.current;
    if (!soundEnabledRef.current || !audio) return;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      setError("Chime playback was blocked. Enable sound again or check the MP3 URL.");
    });
  }, []);

  const applySnapshot = useCallback((response: StaffQueueSnapshot) => {
    const activeQueues = [...response.called, ...response.serving];
    const nextCalledQueues = new Map<number, string | null>(activeQueues.map((queue) => [queue.id, queue.called_at]));
    const previous = previousCalledQueuesRef.current;
    const hasNewCall = previous !== null && activeQueues.some((queue) =>
      !previous.has(queue.id) || previous.get(queue.id) !== queue.called_at,
    );
    if (hasNewCall) playQueueChime();
    previousCalledQueuesRef.current = nextCalledQueues;
    setSnapshot(response);
  }, [playQueueChime]);

  const refreshSnapshot = useCallback(async (counterId: number) => {
    const response = await getStaffCounterQueues(counterId);
    applySnapshot(response);
  }, [applySnapshot]);

  useEffect(() => {
    let active = true;
    async function initialise() {
      setIsInitialising(true);
      try {
        const [staffSession, counterResponse] = await Promise.all([getStaffSession(), getStaffCounters()]);
        if (!active) return;
        setSession(staffSession);
        setCounters(counterResponse.counters);
        const savedId = Number(window.localStorage.getItem(COUNTER_STORAGE_KEY));
        const preferred = counterResponse.counters.find((counter) => counter.id === savedId);
        const nextCounter = preferred ?? counterResponse.counters[0] ?? null;
        setSelectedCounterId(nextCounter?.id ?? null);
        if (nextCounter) window.localStorage.setItem(COUNTER_STORAGE_KEY, String(nextCounter.id));
      } catch (loadError) {
        if (!active) return;
        if (loadError instanceof ApiError && loadError.status === 401) {
          navigate("/staff/login", { replace: true });
          return;
        }
        setError(terminalError(loadError));
      } finally {
        if (active) setIsInitialising(false);
      }
    }
    void initialise();
    return () => { active = false; };
  }, [navigate]);

  useEffect(() => {
    if (!selectedCounterId) {
      setSnapshot(null);
      return;
    }
    let active = true;
    let stopLive: (() => void) | null = null;
    previousCalledQueuesRef.current = null;
    const load = async () => {
      try {
        const response = await getStaffCounterQueues(selectedCounterId);
        if (!active) return;
        applySnapshot(response);
        setError("");
        setIsLoadingSnapshot(false);
        if (!stopLive) {
          stopLive = connectToQueueLive({
            onQueueChange: () => { void load(); },
            onStatusChange: setLiveStatus,
          });
        }
      } catch (loadError) {
        if (!active) return;
        setIsLoadingSnapshot(false);
        if (loadError instanceof ApiError && loadError.status === 401) {
          navigate("/staff/login", { replace: true });
          return;
        }
        setError(terminalError(loadError));
      }
    };
    setSnapshot(null);
    setIsLoadingSnapshot(true);
    setError("");
    setLiveStatus("offline");
    void load();
    return () => {
      active = false;
      stopLive?.();
    };
  }, [applySnapshot, navigate, selectedCounterId]);

  function handleCounterChange(value: string) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) return;
    setSelectedCounterId(id);
    window.localStorage.setItem(COUNTER_STORAGE_KEY, String(id));
    setServiceGroupFilter("all");
    setMessage("");
  }

  async function toggleSound() {
    const audio = chimeAudioRef.current;
    if (!audio) {
      setError("No valid MP3 chime URL is configured. Ask your Super Admin to configure it in Settings.");
      return;
    }
    if (soundEnabledRef.current) {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      setMessage("Queue sound notifications are off.");
      return;
    }
    try {
      audio.currentTime = 0;
      await audio.play();
      soundEnabledRef.current = true;
      setSoundEnabled(true);
      setMessage("Queue sound notifications are on.");
    } catch {
      setError("The browser could not play the configured MP3. Check the URL and browser audio permissions.");
    }
  }

  async function testQueueChime() {
    const audio = chimeAudioRef.current;
    if (!audio) {
      setError("No valid MP3 chime URL is configured. Ask your Super Admin to configure it in Settings.");
      return;
    }
    try {
      audio.currentTime = 0;
      await audio.play();
    } catch {
      setError("The browser could not play the configured MP3. Check the URL and browser audio permissions.");
    }
  }

  async function handleManualRefresh() {
    if (!selectedCounterId) return;
    setError("");
    try {
      await refreshSnapshot(selectedCounterId);
    } catch (refreshError) {
      if (refreshError instanceof ApiError && refreshError.status === 401) {
        navigate("/staff/login", { replace: true });
      } else {
        setError(terminalError(refreshError));
      }
    }
  }

  async function handleLogout() {
    setError("");
    try {
      await staffLogout();
    } catch (logoutError) {
      setError(terminalError(logoutError));
      return;
    }
    window.localStorage.removeItem(COUNTER_STORAGE_KEY);
    navigate("/staff/login", { replace: true });
  }

  async function handleCallNext() {
    if (!selectedCounterId) return;
    setIsCallingNext(true);
    setMessage("");
    setError("");
    try {
      await callNextQueue(selectedCounterId, serviceGroupFilter === "all" ? null : Number(serviceGroupFilter));
      await refreshSnapshot(selectedCounterId);
      setMessage("The next queue has been called.");
    } catch (actionError) {
      if (actionError instanceof ApiError && actionError.status === 401) {
        navigate("/staff/login", { replace: true });
      } else {
        setError(terminalError(actionError));
      }
      try { await refreshSnapshot(selectedCounterId); } catch { /* Keep the original action error visible. */ }
    } finally {
      setIsCallingNext(false);
    }
  }

  async function handleQueueAction(queue: StaffQueue, action: QueueAction) {
    const key = `${queue.id}:${action}`;
    if (action === "complete" && !window.confirm(`Complete queue ${queue.queue_number}?`)) return;
    if (action === "no-show" && !window.confirm(`Mark ${queue.queue_number} as no-show?`)) return;
    setBusyQueueAction(key);
    setMessage("");
    setError("");
    try {
      await performStaffQueueAction(queue.id, action);
      if (selectedCounterId) await refreshSnapshot(selectedCounterId);
      setMessage(`${queue.queue_number}: ${action === "no-show" ? "marked as no-show" : action === "start" ? "service started" : action === "hold" ? "placed on hold" : action === "resume" ? "resumed" : action === "complete" ? "completed" : "recalled"}.`);
    } catch (actionError) {
      if (actionError instanceof ApiError && actionError.status === 401) {
        navigate("/staff/login", { replace: true });
      } else {
        setError(terminalError(actionError));
      }
      if (selectedCounterId) {
        try { await refreshSnapshot(selectedCounterId); } catch { /* Keep the original action error visible. */ }
      }
    } finally {
      setBusyQueueAction(null);
    }
  }

  async function openTransfer(queue: StaffQueue) {
    setTransferQueue(queue);
    setTransferServiceId("");
    setTransferMode("standard");
    setTransferReason("");
    setHandoverNote("");
    if (transferServices.length > 0) return;
    setIsLoadingTransferServices(true);
    try {
      const result = await getTransferServices();
      setTransferServices(result.services);
    } catch (loadError) {
      setError(terminalError(loadError));
      setTransferQueue(null);
    } finally {
      setIsLoadingTransferServices(false);
    }
  }

  async function handleTransferSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transferQueue || !selectedCounterId || !transferServiceId) return;
    setIsTransferring(true);
    setError("");
    setMessage("");
    try {
      await transferStaffQueue(transferQueue.id, {
        destination_service_id: Number(transferServiceId),
        transfer_mode: transferMode,
        transfer_reason: transferReason.trim(),
        handover_note: handoverNote.trim(),
      });
      const transferredQueueNumber = transferQueue.queue_number;
      setTransferQueue(null);
      await refreshSnapshot(selectedCounterId);
      setMessage(`${transferredQueueNumber} has been transferred to the selected Service.`);
    } catch (transferError) {
      if (transferError instanceof ApiError && transferError.status === 401) {
        navigate("/staff/login", { replace: true });
      } else {
        setError(terminalError(transferError));
      }
    } finally {
      setIsTransferring(false);
    }
  }

  if (isInitialising) {
    return <section className="staff-loading-state">Loading Staff Terminal…</section>;
  }

  if (!session) {
    return (
      <section className="staff-loading-state">
        <h1>Staff Terminal unavailable</h1>
        <p role="alert">{error || "Your Staff session could not be loaded."}</p>
        <Button onClick={() => navigate("/staff/login", { replace: true })}>Return to sign in</Button>
      </section>
    );
  }

  return (
    <section className="staff-terminal-page">
      <header className="staff-terminal-header">
        <div>
          <p className="eyebrow">Staff workspace</p>
          <h1>Counter Terminal</h1>
          <p className="staff-user-line">Signed in as <strong>{session.user.display_name}</strong> ({session.user.username})</p>
        </div>
        <div className="staff-terminal-header__actions">
          <span className={`staff-live-status staff-live-status--${liveStatus === "connected" ? "connected" : "disconnected"}`} role="status"><span />{liveText(liveStatus)}</span>
          {branding.chimeUrl ? (
            <div className="staff-sound-controls" aria-label="Queue sound notifications">
              <Button variant="secondary" onClick={() => void toggleSound()}>{soundEnabled ? "Sound on" : "Enable sound"}</Button>
              <Button variant="secondary" onClick={() => void testQueueChime()}>Test Chime</Button>
            </div>
          ) : <span className="staff-sound-unavailable">Chime not configured</span>}
          {selectedCounterId ? <Button variant="secondary" onClick={() => void handleManualRefresh()} disabled={isLoadingSnapshot}>Refresh</Button> : null}
          <Button variant="secondary" onClick={() => void handleLogout()}>Sign out</Button>
        </div>
      </header>

      {error ? <p className="staff-alert staff-alert--error" role="alert">{error}</p> : null}
      {message ? <p className="staff-alert staff-alert--success" role="status">{message}</p> : null}

      <section className="staff-counter-toolbar" aria-label="Counter selection and call controls">
        <div className="staff-counter-select">
          <label htmlFor="staff-counter">Working Counter</label>
          <select id="staff-counter" value={selectedCounterId ?? ""} onChange={(event) => void handleCounterChange(event.target.value)} disabled={counters.length === 0}>
            {counters.map((counter) => <option key={counter.id} value={counter.id}>{counter.display_name}</option>)}
          </select>
        </div>
        <div className="staff-counter-context">
          <span>{snapshot ? `Business date: ${formatStaffDate(snapshot.business_date)} (${snapshot.timezone})` : "Choose an assigned Counter to begin."}</span>
          {selectedCounter ? <span>{selectedCounter.service_group_count} Service Groups assigned</span> : null}
        </div>
        <div className="staff-call-controls">
          <label htmlFor="staff-call-group">Call from</label>
          <select
            id="staff-call-group"
            value={serviceGroupFilter}
            onChange={(event) => setServiceGroupFilter(event.target.value)}
            disabled={!snapshot || snapshot.service_groups.length === 0}
          >
            <option value="all">All assigned Service Groups</option>
            {snapshot?.service_groups.map((group) => <option key={group.id} value={group.id}>{group.display_name} ({group.waiting_count})</option>)}
          </select>
          <Button onClick={() => void handleCallNext()} disabled={!selectedCounterId || isCallingNext || Boolean(activeQueue) || !snapshot || filteredWaitingCount === 0}>
            {isCallingNext ? "Calling…" : "Call Next"}
          </Button>
        </div>
      </section>

      {counters.length === 0 ? (
        <div className="staff-no-counters" role="status">
          <h2>No Counter assigned</h2>
          <p>Your Staff account does not currently have an active Counter assignment. Contact your Super Admin.</p>
        </div>
      ) : isLoadingSnapshot && !snapshot ? (
        <div className="staff-loading-state">Loading queue information…</div>
      ) : snapshot ? (
        <div className="staff-workspace-grid">
          <section className="staff-workspace-panel staff-waiting-panel">
            <header className="staff-panel-header">
              <div><h2>Waiting Queue</h2><span>{snapshot.waiting.length} waiting</span></div>
              <span className="staff-panel-subtitle">Priority first, then queue order</span>
            </header>
            <WaitingQueueTable queues={snapshot.waiting} timeZone={snapshot.timezone} />
          </section>

          <section className="staff-workspace-panel staff-current-panel">
            <header className="staff-panel-header">
              <div><h2>Current Queue</h2><span>{snapshot.called.length + snapshot.serving.length} active</span></div>
            </header>
            {activeQueue ? (
              <>
                <QueueIdentity queue={activeQueue} timeZone={snapshot.timezone} />
                <div className="staff-action-grid">
                  {activeQueue.status === "called" ? <Button variant="secondary" onClick={() => void handleQueueAction(activeQueue, "recall")} disabled={busyQueueAction !== null}>Recall</Button> : null}
                  {activeQueue.status === "called" ? <Button onClick={() => void handleQueueAction(activeQueue, "start")} disabled={busyQueueAction !== null}>Start Service</Button> : null}
                  {(activeQueue.status === "called" || activeQueue.status === "serving") ? <Button variant="secondary" onClick={() => void handleQueueAction(activeQueue, "hold")} disabled={busyQueueAction !== null}>Hold</Button> : null}
                  {(activeQueue.status === "called" || activeQueue.status === "serving") ? <Button onClick={() => void handleQueueAction(activeQueue, "complete")} disabled={busyQueueAction !== null}>Complete</Button> : null}
                  {activeQueue.status === "called" ? <Button variant="secondary" onClick={() => void handleQueueAction(activeQueue, "no-show")} disabled={busyQueueAction !== null}>No-show</Button> : null}
                  <Button variant="secondary" onClick={() => void openTransfer(activeQueue)} disabled={busyQueueAction !== null || isTransferring}>Transfer</Button>
                </div>
              </>
            ) : (
              <div className="staff-empty-active">
                <strong>Counter is available</strong>
                <p>Call the next waiting student when ready.</p>
                <Button onClick={() => void handleCallNext()} disabled={isCallingNext || snapshot.waiting.length === 0}>
                  {isCallingNext ? "Calling…" : "Call Next"}
                </Button>
              </div>
            )}
          </section>

          <section className="staff-workspace-panel staff-hold-panel">
            <header className="staff-panel-header">
              <div><h2>On Hold</h2><span>{snapshot.on_hold.length} on hold</span></div>
            </header>
            {snapshot.on_hold.length > 0 ? (
              <div className="staff-hold-list">
                {snapshot.on_hold.map((queue) => (
                  <article className="staff-hold-item" key={queue.id}>
                    <div className="staff-hold-item__heading">
                      <strong>{queue.queue_number}</strong>
                      <span className="status-badge status-badge--on_hold">On hold</span>
                    </div>
                    <p>{queue.student_id} · {queue.service_name || queue.service_group_name}</p>
                    <small>Was {queue.on_hold_from_status === "serving" ? "being served" : "called"}</small>
                    <div className="staff-hold-actions">
                      <Button onClick={() => void handleQueueAction(queue, "resume")} disabled={busyQueueAction !== null || Boolean(activeQueue)}>Resume</Button>
                      <Button variant="secondary" onClick={() => void openTransfer(queue)} disabled={busyQueueAction !== null || isTransferring}>Transfer</Button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="staff-empty-state">No queues are on hold.</p>}
          </section>
        </div>
      ) : (
        <div className="staff-loading-state">Queue information is unavailable.</div>
      )}

      {transferQueue ? (
        <div className="staff-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTransferQueue(null); }}>
          <section className="staff-transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="staff-transfer-heading">
            <header><div><p className="eyebrow">Queue {transferQueue.queue_number}</p><h2 id="staff-transfer-heading">Transfer Queue</h2></div><button type="button" className="staff-dialog-close" aria-label="Close transfer" onClick={() => setTransferQueue(null)}>×</button></header>
            {isLoadingTransferServices ? <p>Loading available Services…</p> : (
              <form onSubmit={(event) => void handleTransferSubmit(event)}>
                <div className="form-field">
                  <label htmlFor="transfer-service">Destination Service</label>
                  <select id="transfer-service" autoFocus required value={transferServiceId} onChange={(event) => setTransferServiceId(event.target.value)}>
                    <option value="">Select a Service</option>
                    {transferServices.filter((service) => service.id !== transferQueue.current_service_id).map((service) => (
                      <option key={service.id} value={service.id}>{service.display_name} — {service.service_group_name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="transfer-mode">Queue order</label>
                  <select id="transfer-mode" value={transferMode} onChange={(event) => setTransferMode(event.target.value as "standard" | "express")}>
                    <option value="standard">Standard — join the end of the destination queue</option>
                    <option value="express">Express — retain original arrival priority</option>
                  </select>
                  <p className="field-help">The queue will enter the destination Service Group's unassigned waiting pool.</p>
                </div>
                <div className="form-field">
                  <label htmlFor="transfer-reason">Transfer reason</label>
                  <input id="transfer-reason" minLength={2} maxLength={120} required value={transferReason} onChange={(event) => setTransferReason(event.target.value)} />
                </div>
                <div className="form-field">
                  <label htmlFor="transfer-note">Handover note <span className="staff-optional-label">Optional</span></label>
                  <textarea id="transfer-note" rows={3} maxLength={500} value={handoverNote} onChange={(event) => setHandoverNote(event.target.value)} />
                </div>
                <div className="staff-transfer-actions">
                  <Button type="submit" disabled={isTransferring || !transferServiceId || transferReason.trim().length < 2}>
                    {isTransferring ? "Transferring…" : "Confirm Transfer"}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setTransferQueue(null)} disabled={isTransferring}>Cancel</Button>
                </div>
              </form>
            )}
          </section>
        </div>
      ) : null}
    </section>
  );
}
