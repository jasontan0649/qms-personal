import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

type ServiceGroup = { id: number; prefix: string; display_name: string; wait_sla_minutes: number };
type Service = { id: number; service_name: string; display_name: string; service_group_id: number };
type Counter = { id: number; counter_name: string; display_name: string; service_group_id: number };
type OverviewGroup = ServiceGroup & { waiting_count: number };
type OverviewCounter = Counter & { current_number: string | null };
type Ticket = {
  id: number; queue_number: string; status: string; arrival_at: string;
  called_at: string | null; completed_at: string | null; prefix: string;
  service_group: string; counter_name: string | null; queue_position: number;
};
type WaitingTicket = {
  id: number; queue_number: string; student_name: string; student_id: string;
  issue_description: string | null; arrival_at: string; priority_level: number;
};
type ActiveTicket = {
  id: number; queue_number: string; student_name: string; student_id: string;
  issue_description: string | null; status: string;
};
type HeldTicket = { id: number; queue_number: string; student_name: string; student_id: string };

const api = async <T,>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data !== null && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return data as T;
};

function formatTime(value?: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function App() {
  const [tab, setTab] = useState<"student" | "staff" | "display">("student");
  const [groups, setGroups] = useState<ServiceGroup[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [overview, setOverview] = useState<{ groups: OverviewGroup[]; counters: OverviewCounter[] } | null>(null);
  const [health, setHealth] = useState("Checking D1…");
  const [liveStatus, setLiveStatus] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [liveVersion, setLiveVersion] = useState(0);
  const liveProtocol: "WS" | "WSS" = window.location.protocol === "https:" ? "WSS" : "WS";
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadBootstrap = useCallback(async () => {
    const data = await api<{ groups: ServiceGroup[]; services: Service[]; counters: Counter[] }>("/bootstrap");
    setGroups(data.groups);
    setServices(data.services);
    setCounters(data.counters);
  }, []);

  const loadOverview = useCallback(async () => {
    const data = await api<{ groups: OverviewGroup[]; counters: OverviewCounter[] }>("/overview");
    setOverview(data);
  }, []);

  useEffect(() => {
    Promise.all([loadBootstrap(), loadOverview(), api<{ status: string; database: string }>("/health")])
      .then(([, , result]) => setHealth(`${result.status} · ${result.database}`))
      .catch((err: Error) => { setError(err.message); setHealth("Connection error"); });
  }, [loadBootstrap, loadOverview]);

  // One shared WSS connection per open application tab.
  // Queue data continues to be read through the existing REST endpoints.
  useEffect(() => {
    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;
    let retryDelay = 1000;
    let hasConnected = false;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      setLiveStatus(hasConnected ? "reconnecting" : "connecting");

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const currentSocket = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      socket = currentSocket;

      currentSocket.addEventListener("open", () => {
        hasConnected = true;
        retryDelay = 1000;
        setLiveStatus("connected");
        // Refresh the current snapshot after initial connection or reconnection.
        setLiveVersion(version => version + 1);
      });

      currentSocket.addEventListener("message", event => {
        try {
          const message = JSON.parse(String(event.data)) as { type?: string };
          if (message.type === "queue.changed") {
            setLiveVersion(version => version + 1);
          }
        } catch (err) {
          console.warn("Ignored invalid live event", err);
        }
      });

      currentSocket.addEventListener("close", () => {
        if (stopped) return;
        setLiveStatus("reconnecting");
        const delay = retryDelay;
        retryDelay = Math.min(retryDelay * 2, 30000);
        retryTimer = window.setTimeout(connect, delay);
      });

      currentSocket.addEventListener("error", () => {
        currentSocket.close();
      });
    };

    connect();
    return () => {
      stopped = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      socket?.close(1000, "Application closed");
    };
  }, []);

  // Refresh public overview only when a live event arrives or WSS reconnects.
  useEffect(() => {
    if (liveVersion === 0) return;
    loadOverview().catch((err: Error) => setError(err.message));
  }, [liveVersion, loadOverview]);

  const clearMessages = () => { setError(""); setNotice(""); };
  const groupForService = useMemo(() => new Map(services.map(s => [s.id, groups.find(g => g.id === s.service_group_id)])), [services, groups]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-mark">Q</div>
        <div className="brand-copy"><strong>Queue Management System</strong><span>Open-source demonstration</span></div>
        <div className={`connection ${health.includes("connected") ? "online" : "offline"}`}><span className="dot" />D1 · {health}</div>
        <div className={`connection ${liveStatus === "connected" ? "online" : "offline"}`}><span className="dot" />{liveProtocol} · {liveStatus}</div>
      </header>

      <section className="hero">
        <div>
          <div className="eyebrow">SERVICE DESK DEMONSTRATION</div>
          <h1>Queue operations, simplified.</h1>
          <p>Register a ticket, manage a counter or view the live lobby board.</p>
        </div>
        <div className="hero-chip">{counters.length} counters <span>·</span> {groups.length} service groups</div>
      </section>

      <nav className="tabs" aria-label="Application sections">
        <button className={tab === "student" ? "active" : ""} onClick={() => { clearMessages(); setTab("student"); }}>Student check-in</button>
        <button className={tab === "staff" ? "active" : ""} onClick={() => { clearMessages(); setTab("staff"); }}>Counter staff</button>
        <button className={tab === "display" ? "active" : ""} onClick={() => { clearMessages(); setTab("display"); }}>Lobby display</button>
      </nav>

      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      {tab === "student" && <StudentPanel services={services} groupForService={groupForService} liveVersion={liveVersion} onNotice={setNotice} onError={setError} onRefresh={loadOverview} />}
      {tab === "staff" && <StaffPanel counters={counters} liveVersion={liveVersion} liveStatus={liveStatus} liveProtocol={liveProtocol} onNotice={setNotice} onError={setError} onRefresh={loadOverview} />}
      {tab === "display" && <DisplayPanel overview={overview} liveStatus={liveStatus} liveProtocol={liveProtocol} />}

      <footer><span>Queue Management · MVP</span><span>Queue changes are pushed through {liveProtocol}</span></footer>
    </main>
  );
}

function StudentPanel({ services, groupForService, liveVersion, onNotice, onError, onRefresh }: {
  services: Service[]; groupForService: Map<number, ServiceGroup | undefined>; liveVersion: number;
  onNotice: (s: string) => void; onError: (s: string) => void; onRefresh: () => Promise<void>;
}) {
  const [form, setForm] = useState({ student_id: "", student_name: "", student_email: "", academic_programme: "", service_id: "", issue_description: "", privacy_consent: false });
  const [busy, setBusy] = useState(false);
  const [ticketToken, setTicketToken] = useState("");
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [trackingToken, setTrackingToken] = useState(() => new URLSearchParams(window.location.search).get("ticket") ?? "");

  const selectedGroup = form.service_id ? groupForService.get(Number(form.service_id)) : undefined;

  const register = async (event: FormEvent) => {
    event.preventDefault(); onError(""); onNotice(""); setBusy(true);
    try {
      const result = await api<{ queue_number: string; public_token: string }>("/queues", {
        method: "POST", body: JSON.stringify({ ...form, service_id: Number(form.service_id) }),
      });
      setTicketToken(result.public_token);
      setTrackingToken(result.public_token);
      onNotice(`Ticket ${result.queue_number} created successfully.`);
      setForm({ student_id: "", student_name: "", student_email: "", academic_programme: "", service_id: "", issue_description: "", privacy_consent: false });
      await refreshTicket(result.public_token);
      await onRefresh();
    } catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  };

  const refreshTicket = useCallback(async (value: string) => {
    try { setTicket(await api<Ticket>(`/queues/${encodeURIComponent(value)}`)); }
    catch (err) { onError((err as Error).message); }
  }, [onError]);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("ticket");
    if (initial) {
      setTicketToken(initial);
      refreshTicket(initial);
    }
  }, [refreshTicket]);

  useEffect(() => {
    if (ticketToken && liveVersion > 0) refreshTicket(ticketToken);
  }, [ticketToken, liveVersion, refreshTicket]);

  const cancelTicket = async () => {
    if (!ticketToken || !window.confirm("Cancel this ticket?")) return;
    try {
      await api(`/queues/${encodeURIComponent(ticketToken)}/cancel`, { method: "POST", body: "{}" });
      await refreshTicket(ticketToken); await onRefresh(); onNotice("Ticket cancelled.");
    } catch (err) { onError((err as Error).message); }
  };

  const lookup = async (event: FormEvent) => {
    event.preventDefault();
    const value = trackingToken.trim();
    if (value) { setTicketToken(value); await refreshTicket(value); }
  };

  return (
    <div className="two-col">
      <section className="panel">
        <div className="panel-heading"><div><div className="eyebrow">NEW VISITOR</div><h2>Join the queue</h2></div><span className="step-badge">01</span></div>
        <form onSubmit={register} className="form-grid">
          <label>Student / reference ID<input required value={form.student_id} onChange={e => setForm({ ...form, student_id: e.target.value })} placeholder="e.g. REF-12345" /></label>
          <label>Full name<input required value={form.student_name} onChange={e => setForm({ ...form, student_name: e.target.value })} placeholder="Your name" /></label>
          <label>Email address<input type="email" required value={form.student_email} onChange={e => setForm({ ...form, student_email: e.target.value })} placeholder="name@example.com" /></label>
          <label>Programme / department<input value={form.academic_programme} onChange={e => setForm({ ...form, academic_programme: e.target.value })} placeholder="e.g. Bachelor of Computer Science" /></label>
          <label className="full">Service category<select required value={form.service_id} onChange={e => setForm({ ...form, service_id: e.target.value })}><option value="">Select a service</option>{services.map(s => <option key={s.id} value={s.id}>{groupForService.get(s.id)?.prefix} · {s.display_name}</option>)}</select></label>
          {selectedGroup && <div className="selected-service full">Queue prefix <strong>{selectedGroup.prefix}</strong><span>{selectedGroup.display_name}</span></div>}
          <label className="full">Issue description <span className="muted">(optional)</span><textarea rows={3} value={form.issue_description} onChange={e => setForm({ ...form, issue_description: e.target.value })} placeholder="Briefly describe what you need help with" /></label>
          <label className="consent full"><input type="checkbox" checked={form.privacy_consent} onChange={e => setForm({ ...form, privacy_consent: e.target.checked })} /><span>I acknowledge the privacy notice and consent to the use of my information for this service.</span></label>
          <button className="primary full" disabled={busy || services.length === 0}>{busy ? "Generating ticket…" : "Generate e-ticket"}</button>
        </form>
      </section>

      <aside className="panel ticket-panel">
        <div className="eyebrow">YOUR TICKET</div>
        {ticket ? <>
          <div className="ticket-number">{ticket.queue_number}</div>
          <div className="ticket-status"><span className={`status-dot ${ticket.status}`} />{ticket.status.replace("_", " ").toUpperCase()}</div>
          <div className="ticket-meta"><div><span>Service</span><strong>{ticket.service_group}</strong></div><div><span>Counter</span><strong>{ticket.counter_name ?? "Not assigned yet"}</strong></div><div><span>Position</span><strong>{ticket.status === "waiting" ? `#${ticket.queue_position}` : "—"}</strong></div><div><span>Arrival</span><strong>{formatTime(ticket.arrival_at)}</strong></div></div>
          <div className="token-note">Keep this private tracking link to check your ticket later.</div>
          <button className="secondary full" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/?ticket=${ticketToken}`)}>Copy tracking link</button>
          {ticket.status === "waiting" && <button className="danger full" onClick={cancelTicket}>Cancel number</button>}
        </> : <div className="empty-state"><div className="empty-icon">#</div><strong>No active ticket selected</strong><p>Your ticket will appear here after registration.</p></div>}
        <form className="lookup" onSubmit={lookup}><label>Already have a ticket token?<input value={trackingToken} onChange={e => setTrackingToken(e.target.value)} placeholder="Paste your private token" /></label><button className="secondary">Track ticket</button></form>
      </aside>
    </div>
  );
}

function StaffPanel({ counters, liveVersion, liveStatus, liveProtocol, onNotice, onError, onRefresh }: {
  counters: Counter[]; liveVersion: number; liveStatus: "connecting" | "connected" | "reconnecting";
  liveProtocol: "WS" | "WSS";
  onNotice: (s: string) => void; onError: (s: string) => void; onRefresh: () => Promise<void>;
}) {
  const [counterId, setCounterId] = useState(1);
  const [waiting, setWaiting] = useState<WaitingTicket[]>([]);
  const [held, setHeld] = useState<HeldTicket[]>([]);
  const [active, setActive] = useState<ActiveTicket | null>(null);
  const [mode, setMode] = useState<"express" | "standard">("express");
  const [targetCounter, setTargetCounter] = useState(2);
  const [reason, setReason] = useState("Requires another service");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const selectedCounter = counters.find(c => c.id === counterId);
  const destinations = counters.filter(c => c.id !== counterId);

  const loadQueue = useCallback(async () => {
    if (!counterId) return;
    const result = await api<{ waiting: WaitingTicket[]; held: HeldTicket[]; active: ActiveTicket | null }>(`/counters/${counterId}/queue`);
    setWaiting(result.waiting); setHeld(result.held); setActive(result.active);
  }, [counterId]);

  useEffect(() => { loadQueue().catch((err: Error) => onError(err.message)); }, [loadQueue, onError, liveVersion]);
  useEffect(() => { if (destinations.length && !destinations.some(c => c.id === targetCounter)) setTargetCounter(destinations[0].id); }, [counterId, counters]);

  const action = async (id: number, name: string) => {
    onError(""); onNotice(""); setBusy(true);
    try {
      await api(`/queues/${id}/action`, { method: "POST", body: JSON.stringify({ action: name }) });
      onNotice(`Queue action completed: ${name.replace("_", " ")}.`);
      await loadQueue(); await onRefresh();
    } catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  };

  const callNext = async () => {
    onError(""); onNotice(""); setBusy(true);
    try {
      const result = await api<{ queue: ActiveTicket }>(`/counters/${counterId}/call-next`, { method: "POST", body: "{}" });
      setActive({ ...result.queue, status: "called" });
      onNotice(`${result.queue.queue_number} called at ${selectedCounter?.counter_name}.`);
      await loadQueue(); await onRefresh();
    } catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  };

  const transfer = async (event: FormEvent) => {
    event.preventDefault(); if (!active) return;
    onError(""); onNotice(""); setBusy(true);
    try {
      await api(`/queues/${active.id}/transfer`, { method: "POST", body: JSON.stringify({ to_counter_id: targetCounter, transfer_mode: mode, transfer_reason: reason, handover_note: note }) });
      onNotice(`${active.queue_number} transferred to ${counters.find(c => c.id === targetCounter)?.counter_name}.`);
      setNote(""); await loadQueue(); await onRefresh();
    } catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="staff-layout">
      <section className="panel staff-queue">
        <div className="panel-heading"><div><div className="eyebrow">COUNTER TERMINAL</div><h2>Staff console</h2></div><span className="live-pill"><span className="dot"/>{liveStatus === "connected" ? `${liveProtocol} connected` : liveStatus}</span></div>
        <label className="counter-select">Operating counter<select value={counterId} onChange={e => setCounterId(Number(e.target.value))}>{counters.map(c => <option key={c.id} value={c.id}>{c.counter_name} · {c.display_name}</option>)}</select></label>
        <button className="primary call-button" onClick={callNext} disabled={busy || !!active}>Call next student</button>
        <div className="queue-list-heading"><strong>Waiting queue</strong><span>{waiting.length} waiting</span></div>
        {waiting.length ? <div className="waiting-list">{waiting.map(item => <div className="waiting-row" key={item.id}><div className="queue-pill">{item.queue_number}</div><div className="waiting-person"><strong>{item.student_name}</strong><span>{item.student_id} {item.issue_description ? `· ${item.issue_description}` : ""}</span></div>{item.priority_level ? <span className="priority">EXPRESS</span> : null}</div>)}</div> : <div className="empty-line">No students waiting for this service group.</div>}
        {held.length > 0 && <><div className="queue-list-heading"><strong>On hold</strong><span>{held.length} held</span></div><div className="waiting-list">{held.map(item => <div className="waiting-row" key={item.id}><div className="queue-pill">{item.queue_number}</div><div className="waiting-person"><strong>{item.student_name}</strong><span>{item.student_id}</span></div><button className="secondary" disabled={busy} onClick={() => action(item.id, "resume")}>Resume</button></div>)}</div></>}
      </section>

      <section className="panel active-panel">
        <div className="eyebrow">CURRENT SERVICE</div><h2>Active ticket</h2>
        {active ? <>
          <div className="active-number">{active.queue_number}</div>
          <strong>{active.student_name}</strong><span className="muted">{active.student_id}</span>
          <div className="action-grid">
            <button className="secondary" disabled={busy} onClick={() => action(active.id, "recall")}>Recall</button>
            <button className="secondary" disabled={busy} onClick={() => action(active.id, "hold")}>Hold</button>
            <button className="secondary" disabled={busy} onClick={() => action(active.id, "no_show")}>No show</button>
            <button className="primary" disabled={busy} onClick={() => action(active.id, "complete")}>Complete</button>
          </div>
          <form className="transfer-form" onSubmit={transfer}>
            <div className="eyebrow">INTER-COUNTER TRANSFER</div>
            <label>Destination counter<select value={targetCounter} onChange={e => setTargetCounter(Number(e.target.value))}>{destinations.map(c => <option key={c.id} value={c.id}>{c.counter_name} · {c.display_name}</option>)}</select></label>
            <label>Transfer priority<select value={mode} onChange={e => setMode(e.target.value as "express" | "standard")}><option value="express">Express Next-Up</option><option value="standard">Standard FIFO</option></select></label>
            <label>Transfer reason<input required value={reason} onChange={e => setReason(e.target.value)} /></label>
            <label>Handover note<textarea required rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Provide context for the receiving officer" /></label>
            <button className="secondary full" disabled={busy}>Transfer ticket</button>
          </form>
        </> : <div className="empty-state"><div className="empty-icon">✓</div><strong>No active ticket</strong><p>Call the next student to begin service.</p></div>}
      </section>
    </div>
  );
}

function DisplayPanel({ overview, liveStatus, liveProtocol }: {
  overview: { groups: OverviewGroup[]; counters: OverviewCounter[] } | null;
  liveStatus: "connecting" | "connected" | "reconnecting";
  liveProtocol: "WS" | "WSS";
}) {
  return (
    <section className="panel display-panel">
      <div className="panel-heading"><div><div className="eyebrow">PUBLIC LOBBY SCREEN</div><h2>Now serving</h2></div><span className="live-pill"><span className="dot"/>{liveStatus === "connected" ? `Live · ${liveProtocol}` : `${liveProtocol} · ${liveStatus}`}</span></div>
      <div className="group-tiles">{overview?.groups.map(g => <div className="group-tile" key={g.id}><span className="prefix-mark">{g.prefix}</span><div><strong>{g.display_name}</strong><span>{g.waiting_count} waiting</span></div></div>)}</div>
      <div className="counter-grid">{overview?.counters.map(c => <div className="counter-card" key={c.id}><span>{c.counter_name}</span><strong>{c.current_number ?? "—"}</strong><small>{c.current_number ? "NOW SERVING" : "AVAILABLE"}</small></div>)}</div>
      {!overview && <div className="empty-line">Loading queue overview…</div>}
    </section>
  );
}
