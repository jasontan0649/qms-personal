import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";

type Bindings = {
  DB: D1Database;
  LIVE_HUB: DurableObjectNamespace;
  BUSINESS_TIME_ZONE?: string;
};
type Env = { Bindings: Bindings };
const app = new Hono<Env>().basePath("/api");

function nowIso() {
  return new Date().toISOString();
}

function businessDate(timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

type QueueAction = "recall" | "resume" | "hold" | "no_show" | "complete";

function isQueueAction(value: unknown): value is QueueAction {
  return value === "recall" || value === "resume" || value === "hold" ||
    value === "no_show" || value === "complete";
}

// Publish a small, non-sensitive event after a successful database mutation.
// The Durable Object broadcasts the event; clients then reload their own data via REST.
async function publishQueueChange(env: Bindings, action: string) {
  try {
    const id = env.LIVE_HUB.idFromName("queue-management-global");
    const hub = env.LIVE_HUB.get(id);
    const response = await hub.fetch("https://qms-live-hub/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "queue.changed",
        action,
        occurred_at: nowIso(),
      }),
    });

    if (!response.ok) {
      console.error("Queue event broadcast failed", response.status);
    }
  } catch (err) {
    // Queue operations should remain successful even if real-time notification fails.
    console.error("Queue event broadcast failed", err);
  }
}

app.get("/health", async (c) => {
  try {
    const result = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({ status: "ok", database: result?.ok === 1 ? "connected" : "unknown" });
  } catch (err) {
    console.error("Health check failed", err);
    return error("Database connection failed", 503);
  }
});

// WebSocket clients connect to one shared Durable Object for this MVP.
app.get("/live", (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return error("WebSocket upgrade required.", 426);
  }

  const id = c.env.LIVE_HUB.idFromName("queue-management-global");
  const hub = c.env.LIVE_HUB.get(id);
  return hub.fetch(c.req.raw);
});

app.get("/bootstrap", async (c) => {
  const [groups, services, counters] = await Promise.all([
    c.env.DB.prepare("SELECT id, prefix, display_name, wait_sla_minutes FROM Service_Group WHERE is_active = 1 ORDER BY prefix").all(),
    c.env.DB.prepare("SELECT id, service_name, display_name, service_group_id FROM Service WHERE is_active = 1 ORDER BY service_group_id, display_name").all(),
    c.env.DB.prepare("SELECT id, counter_name, display_name, service_group_id FROM Counter WHERE is_active = 1 ORDER BY id").all(),
  ]);
  return c.json({ groups: groups.results, services: services.results, counters: counters.results });
});

app.get("/overview", async (c) => {
  const [groups, counters] = await Promise.all([
    c.env.DB.prepare(`
      SELECT sg.id, sg.prefix, sg.display_name,
             COUNT(q.id) AS waiting_count
      FROM Service_Group sg
      LEFT JOIN Queue q
        ON q.current_service_group_id = sg.id AND q.status = 'waiting'
      WHERE sg.is_active = 1
      GROUP BY sg.id
      ORDER BY sg.prefix
    `).all(),
    c.env.DB.prepare(`
      SELECT c.id, c.counter_name, c.display_name, c.service_group_id,
        (SELECT q.queue_number FROM Queue q
         WHERE q.current_counter_id = c.id AND q.status = 'called'
         ORDER BY q.called_at DESC LIMIT 1) AS current_number
      FROM Counter c
      WHERE c.is_active = 1
      ORDER BY c.id
    `).all(),
  ]);
  return c.json({ groups: groups.results, counters: counters.results, generated_at: nowIso() });
});

app.post("/queues", async (c) => {
  const body = await c.req.json<{
    student_id?: string;
    student_name?: string;
    student_email?: string;
    academic_programme?: string;
    service_id?: number;
    issue_description?: string;
    privacy_consent?: boolean;
  }>();

  const studentId = body.student_id?.trim();
  const studentName = body.student_name?.trim();
  const studentEmail = body.student_email?.trim();
  const serviceId = Number(body.service_id);
  if (!studentId || !studentName || !studentEmail || !Number.isInteger(serviceId)) {
    return error("Student ID, name, email and service are required.");
  }
  if (!/^\S+@\S+\.\S+$/.test(studentEmail)) return error("Enter a valid email address.");
  if (body.privacy_consent !== true) return error("Consent is required to create a ticket.");

  const service = await c.env.DB.prepare(
    "SELECT id, service_group_id, is_active FROM Service WHERE id = ?"
  ).bind(serviceId).first<{ id: number; service_group_id: number; is_active: number }>();
  if (!service || service.is_active !== 1) return error("Selected service is unavailable.", 404);

  const group = await c.env.DB.prepare(
    "SELECT id, prefix FROM Service_Group WHERE id = ? AND is_active = 1"
  ).bind(service.service_group_id).first<{ id: number; prefix: string }>();
  if (!group) return error("Service group is unavailable.", 404);

  const date = businessDate(c.env.BUSINESS_TIME_ZONE || "UTC");
  const timestamp = nowIso();
  const seq = await c.env.DB.prepare(`
    UPDATE Service_Group
    SET last_queue_number = CASE WHEN last_queue_date = ? THEN last_queue_number + 1 ELSE 1 END,
        last_queue_date = ?
    WHERE id = ? AND is_active = 1
    RETURNING last_queue_number
  `).bind(date, date, group.id).first<{ last_queue_number: number }>();
  if (!seq) return error("Unable to allocate a queue number.", 500);

  const queueNumber = `${group.prefix}-${String(seq.last_queue_number).padStart(3, "0")}`;
  const publicToken = token();
  const insert = await c.env.DB.prepare(`
    INSERT INTO Queue (
      public_token, student_id, student_name, student_email, academic_programme,
      privacy_consent, privacy_consent_at, issued_service_id, current_service_group_id,
      queue_date, queue_number, issue_description, status, priority_level,
      arrival_at, current_queue_entered_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'waiting', 0, ?, ?, ?, ?)
  `).bind(
    publicToken, studentId, studentName, studentEmail,
    body.academic_programme?.trim() || null, timestamp, serviceId, group.id,
    date, queueNumber, body.issue_description?.trim() || null,
    timestamp, timestamp, timestamp, timestamp,
  ).run();

  await publishQueueChange(c.env, "created");
  return c.json({ id: insert.meta.last_row_id, queue_number: queueNumber, public_token: publicToken, status: "waiting" }, 201);
});

app.get("/queues/:token", async (c) => {
  const publicToken = c.req.param("token");
  const queue = await c.env.DB.prepare(`
    SELECT q.id, q.queue_number, q.status, q.arrival_at, q.called_at,
           q.completed_at, sg.prefix, sg.display_name AS service_group,
           c.display_name AS counter_name,
           CASE WHEN q.status = 'waiting' THEN (
             SELECT COUNT(*) + 1 FROM Queue ahead
             WHERE ahead.current_service_group_id = q.current_service_group_id
               AND ahead.status = 'waiting'
               AND (
                 ahead.priority_level > q.priority_level OR
                 (ahead.priority_level = q.priority_level AND
                   (CASE WHEN ahead.priority_level = 1 THEN ahead.arrival_at ELSE ahead.current_queue_entered_at END)
                   < (CASE WHEN q.priority_level = 1 THEN q.arrival_at ELSE q.current_queue_entered_at END)) OR
                 (ahead.priority_level = q.priority_level AND
                   (CASE WHEN ahead.priority_level = 1 THEN ahead.arrival_at ELSE ahead.current_queue_entered_at END)
                   = (CASE WHEN q.priority_level = 1 THEN q.arrival_at ELSE q.current_queue_entered_at END)
                   AND ahead.id < q.id)
               )
           ) ELSE 0 END AS queue_position
    FROM Queue q
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Counter c ON c.id = q.current_counter_id
    WHERE q.public_token = ?
  `).bind(publicToken).first();
  if (!queue) return error("Ticket not found.", 404);
  return c.json(queue);
});

app.post("/queues/:token/cancel", async (c) => {
  const publicToken = c.req.param("token");
  const timestamp = nowIso();
  const result = await c.env.DB.prepare(`
    UPDATE Queue SET status = 'cancelled', cancelled_at = ?, updated_at = ?
    WHERE public_token = ? AND status = 'waiting'
  `).bind(timestamp, timestamp, publicToken).run();
  if (!result.meta.changes) return error("Ticket cannot be cancelled. It may already be called or closed.", 409);
  await publishQueueChange(c.env, "cancelled");
  return c.json({ success: true });
});

app.get("/counters/:counterId/queue", async (c) => {
  const counterId = Number(c.req.param("counterId"));
  if (!Number.isInteger(counterId)) return error("Invalid counter.");
  const counter = await c.env.DB.prepare("SELECT id, service_group_id FROM Counter WHERE id = ? AND is_active = 1")
    .bind(counterId).first<{ id: number; service_group_id: number }>();
  if (!counter) return error("Counter not found.", 404);
  const [waiting, active, held] = await Promise.all([
    c.env.DB.prepare(`
      SELECT id, queue_number, student_name, student_id, issue_description,
             arrival_at, current_queue_entered_at, priority_level
      FROM Queue
      WHERE current_service_group_id = ? AND status = 'waiting'
        AND (current_counter_id IS NULL OR current_counter_id = ?)
      ORDER BY priority_level DESC,
        CASE WHEN priority_level = 1 THEN arrival_at ELSE current_queue_entered_at END ASC,
        id ASC
    `).bind(counter.service_group_id, counterId).all(),
    c.env.DB.prepare(`
      SELECT id, queue_number, student_name, student_id, issue_description, status
      FROM Queue WHERE current_counter_id = ? AND status = 'called'
      ORDER BY called_at DESC LIMIT 1
    `).bind(counterId).first(),
    c.env.DB.prepare(`
      SELECT id, queue_number, student_name, student_id
      FROM Queue WHERE current_counter_id = ? AND status = 'on_hold'
      ORDER BY updated_at
    `).bind(counterId).all(),
  ]);
  return c.json({ waiting: waiting.results, active: active ?? null, held: held.results });
});

app.post("/counters/:counterId/call-next", async (c) => {
  const counterId = Number(c.req.param("counterId"));
  const counter = await c.env.DB.prepare("SELECT id, service_group_id FROM Counter WHERE id = ? AND is_active = 1")
    .bind(counterId).first<{ id: number; service_group_id: number }>();
  if (!counter) return error("Counter not found.", 404);

  const timestamp = nowIso();
  const queue = await c.env.DB.prepare(`
    UPDATE Queue
    SET status = 'called', current_counter_id = ?,
        called_at = COALESCE(called_at, ?), updated_at = ?
    WHERE id = (
      SELECT id FROM Queue
      WHERE current_service_group_id = ? AND status = 'waiting'
        AND (current_counter_id IS NULL OR current_counter_id = ?)
        AND NOT EXISTS (
          SELECT 1 FROM Queue active
          WHERE active.current_counter_id = ? AND active.status = 'called'
        )
      ORDER BY priority_level DESC,
        CASE WHEN priority_level = 1 THEN arrival_at ELSE current_queue_entered_at END ASC,
        id ASC LIMIT 1
    ) AND status = 'waiting'
    RETURNING id, queue_number, student_name, student_id, issue_description
  `).bind(counterId, timestamp, timestamp, counter.service_group_id, counterId, counterId)
    .first<{ id: number; queue_number: string; student_name: string; student_id: string; issue_description: string | null }>();
  if (!queue) return error("There are no waiting students for this counter.", 404);

  const attempt = await c.env.DB.prepare("SELECT COALESCE(MAX(call_attempt), 0) + 1 AS next_attempt FROM Queue_Call WHERE queue_id = ?")
    .bind(queue.id).first<{ next_attempt: number }>();
  await c.env.DB.prepare(`
    INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome)
    VALUES (?, ?, 1, ?, ?, 'pending')
  `).bind(queue.id, counterId, attempt?.next_attempt ?? 1, timestamp).run();
  await publishQueueChange(c.env, "called");
  return c.json({ queue, call_attempt: attempt?.next_attempt ?? 1 });
});

app.post("/queues/:id/action", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ action?: string }>();
  const action = body.action;
  if (!Number.isInteger(id) || !isQueueAction(action)) return error("Invalid queue action.");
  const timestamp = nowIso();
  const queue = await c.env.DB.prepare("SELECT id, status FROM Queue WHERE id = ?").bind(id)
    .first<{ id: number; status: string }>();
  if (!queue) return error("Queue not found.", 404);

  if (action === "resume") {
    if (queue.status !== "on_hold") return error("Only a held ticket can be resumed.", 409);
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS attempts FROM Queue_Call WHERE queue_id = ?")
      .bind(id).first<{ attempts: number }>();
    const previousCall = await c.env.DB.prepare("SELECT counter_id FROM Queue_Call WHERE queue_id = ? ORDER BY call_attempt DESC LIMIT 1")
      .bind(id).first<{ counter_id: number }>();
    const nextAttempt = (count?.attempts ?? 0) + 1;
    const result = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE Queue SET status = 'called', called_at = ?, updated_at = ? WHERE id = ? AND status = 'on_hold'")
        .bind(timestamp, timestamp, id),
      c.env.DB.prepare("INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome) VALUES (?, ?, 1, ?, ?, 'pending')")
        .bind(id, previousCall?.counter_id ?? 1, nextAttempt, timestamp),
    ]);
    if (!result[0].meta.changes) return error("Queue status changed; refresh and try again.", 409);
    await publishQueueChange(c.env, action);
    return c.json({ success: true, action });
  }

  if (action === "recall") {
    if (queue.status !== "called") return error("Only a currently called ticket can be recalled.", 409);
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS attempts FROM Queue_Call WHERE queue_id = ?")
      .bind(id).first<{ attempts: number }>();
    if ((count?.attempts ?? 0) >= 3) return error("Maximum of two recalls has been reached.", 409);
    const previous = await c.env.DB.prepare("UPDATE Queue_Call SET outcome = 'recalled', ended_at = ? WHERE queue_id = ? AND outcome = 'pending'")
      .bind(timestamp, id).run();
    const activeCall = await c.env.DB.prepare("SELECT counter_id FROM Queue_Call WHERE queue_id = ? ORDER BY call_attempt DESC LIMIT 1")
      .bind(id).first<{ counter_id: number }>();
    const nextAttempt = (count?.attempts ?? 0) + 1;
    await c.env.DB.prepare("INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome) VALUES (?, ?, 1, ?, ?, 'pending')")
      .bind(id, activeCall?.counter_id ?? 1, nextAttempt, timestamp).run();
    await c.env.DB.prepare("UPDATE Queue SET updated_at = ? WHERE id = ?").bind(timestamp, id).run();
    await publishQueueChange(c.env, action);
    return c.json({ success: true, action });
  }

  if (!["called", "on_hold"].includes(queue.status)) return error("This ticket is not active at a counter.", 409);
  const status = action === "hold" ? "on_hold" : action === "no_show" ? "no_show" : "completed";
  const outcome = action === "hold" ? "held" : action === "no_show" ? "no_show" : "completed";
  const result = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE Queue SET status = ?, completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END, updated_at = ? WHERE id = ? AND status IN ('called', 'on_hold')")
      .bind(status, status, timestamp, timestamp, id),
    c.env.DB.prepare("UPDATE Queue_Call SET outcome = ?, ended_at = ? WHERE queue_id = ? AND outcome = 'pending'")
      .bind(outcome, timestamp, id),
  ]);
  if (!result[0].meta.changes) return error("Queue status changed; refresh and try again.", 409);
  await publishQueueChange(c.env, action);
  return c.json({ success: true, action });
});

app.post("/queues/:id/transfer", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    to_counter_id?: number;
    transfer_mode?: "express" | "standard";
    transfer_reason?: string;
    handover_note?: string;
  }>();
  const targetCounterId = Number(body.to_counter_id);
  const mode = body.transfer_mode;
  const reason = body.transfer_reason?.trim();
  const note = body.handover_note?.trim();
  if (!Number.isInteger(id) || !Number.isInteger(targetCounterId)) return error("Select a destination counter.");
  if (mode !== "express" && mode !== "standard") return error("Select a valid transfer mode.");
  if (!reason || !note) return error("Transfer reason and handover note are required.");

  const [queue, target] = await Promise.all([
    c.env.DB.prepare("SELECT id, current_counter_id, current_service_group_id, current_queue_entered_at, arrival_at, status FROM Queue WHERE id = ?")
      .bind(id).first<{ id: number; current_counter_id: number | null; current_service_group_id: number; current_queue_entered_at: string; arrival_at: string; status: string }>(),
    c.env.DB.prepare("SELECT id, service_group_id FROM Counter WHERE id = ? AND is_active = 1")
      .bind(targetCounterId).first<{ id: number; service_group_id: number }>(),
  ]);
  if (!queue) return error("Queue not found.", 404);
  if (!target) return error("Destination counter not found.", 404);
  if (!["called", "on_hold"].includes(queue.status)) return error("Only an active or held ticket can be transferred.", 409);
  if (queue.current_counter_id === targetCounterId) return error("Choose a different counter.");

  const timestamp = nowIso();
  const newPriority = mode === "express" ? 1 : 0;
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO Queue_Transfer (
      queue_id, from_counter_id, to_counter_id, from_service_group_id, to_service_group_id,
      transfer_mode, transfer_reason, handover_note, transferred_at,
      previous_queue_entered_at, new_queue_entered_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, queue.current_counter_id, targetCounterId, queue.current_service_group_id,
        target.service_group_id, mode, reason, note, timestamp,
        queue.current_queue_entered_at, timestamp),
    c.env.DB.prepare(`UPDATE Queue SET current_counter_id = ?, current_service_group_id = ?,
      status = 'waiting', priority_level = ?, current_queue_entered_at = ?, updated_at = ?
      WHERE id = ? AND status IN ('called', 'on_hold')`)
      .bind(targetCounterId, target.service_group_id, newPriority, timestamp, timestamp, id),
    c.env.DB.prepare("UPDATE Queue_Call SET outcome = 'transferred', ended_at = ? WHERE queue_id = ? AND outcome = 'pending'")
      .bind(timestamp, id),
  ]);
  if (!result[1].meta.changes) return error("Queue status changed; refresh and try again.", 409);
  await publishQueueChange(c.env, "transferred");
  return c.json({ success: true, transfer_mode: mode });
});

app.get("/queues/:id/history", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return error("Invalid queue ID.");
  const [calls, transfers] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM Queue_Call WHERE queue_id = ? ORDER BY call_attempt")
      .bind(id).all(),
    c.env.DB.prepare("SELECT * FROM Queue_Transfer WHERE queue_id = ? ORDER BY transferred_at")
      .bind(id).all(),
  ]);
  return c.json({ calls: calls.results, transfers: transfers.results });
});

app.notFound((c) => c.json({ error: "API route not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

/**
 * One shared WebSocket hub for the MVP.
 * acceptWebSocket() uses Cloudflare's Hibernation API so idle connections
 * can remain connected without keeping this Durable Object in memory.
 */
export class QmsLiveHub extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/broadcast") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      const message = await request.text();
      let delivered = 0;
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(message);
          delivered += 1;
        } catch (err) {
          console.warn("Unable to send WebSocket event", err);
        }
      }

      return Response.json({ delivered });
    }

    if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  // Clients only receive events in this MVP; client-to-server messages are ignored.
  webSocketMessage(_socket: WebSocket, _message: string | ArrayBuffer) {
    // No client-originated messages are needed for queue notifications.
  }
}

export default app;
