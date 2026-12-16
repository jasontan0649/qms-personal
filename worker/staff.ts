import { Hono } from "hono";
import { getAuthenticatedActor, type AuthBindings } from "./auth";
import { getApplicationTimeZone, getBusinessDate, nowIso, publishQueueChange, requireSameOrigin } from "./shared";

type StaffEnv = { Bindings: AuthBindings };
type QueueStatus = "waiting" | "called" | "serving" | "on_hold" | "completed" | "no_show" | "cancelled";
type CounterRow = { id: number; counter_name: string; display_name: string };
type StaffQueueRow = {
  id: number;
  student_id: string;
  queue_number: string;
  queue_date: string;
  status: QueueStatus;
  priority_level: number;
  arrival_at: string;
  current_queue_entered_at: string;
  called_at: string | null;
  started_at: string | null;
  on_hold_from_status: "called" | "serving" | null;
  current_service_id: number | null;
  service_name: string | null;
  service_group_id: number;
  service_group_name: string;
  service_group_slug: string;
  service_group_color: string;
  current_counter_id: number | null;
  counter_name: string | null;
};
type QueueActionContext = StaffQueueRow & {
  issued_service_id: number;
};

const routes = new Hono<StaffEnv>();
const MAX_BODY_BYTES = 4 * 1024;

function error(message: string, status = 400): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return null;
  const declaredLength = request.headers.get("Content-Length");
  if (declaredLength && Number(declaredLength) > MAX_BODY_BYTES) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const payload = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      payload.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload));
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function positiveInteger(value: string): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function optionalPositiveInteger(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

async function getStaffActor(request: Request, db: D1Database) {
  return getAuthenticatedActor(request, db, "staff");
}

async function getAssignedCounter(
  db: D1Database,
  staffId: number,
  counterId: number,
): Promise<CounterRow | null> {
  return db.prepare(`
    SELECT c.id, c.counter_name, c.display_name
    FROM Counter c
    JOIN Staff_Counter sc ON sc.counter_id = c.id
    WHERE sc.staff_id = ? AND c.id = ? AND c.is_active = 1
  `).bind(staffId, counterId).first<CounterRow>();
}

async function getQueueForStaff(
  db: D1Database,
  staffId: number,
  queueId: number,
  businessDate: string,
): Promise<QueueActionContext | null> {
  return db.prepare(`
    SELECT
      q.id,
      q.student_id,
      q.queue_number,
      q.queue_date,
      q.status,
      q.priority_level,
      q.arrival_at,
      q.current_queue_entered_at,
      q.called_at,
      q.started_at,
      q.on_hold_from_status,
      q.issued_service_id,
      q.current_service_id,
      s.display_name AS service_name,
      q.current_service_group_id AS service_group_id,
      sg.display_name AS service_group_name,
      sg.slug AS service_group_slug,
      sg.color_hex AS service_group_color,
      q.current_counter_id,
      c.display_name AS counter_name
    FROM Queue q
    JOIN Counter c ON c.id = q.current_counter_id AND c.is_active = 1
    JOIN Staff_Counter sc ON sc.counter_id = c.id AND sc.staff_id = ?
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Service s ON s.id = q.current_service_id
    WHERE q.id = ? AND q.queue_date = ?
  `).bind(staffId, queueId, businessDate).first<QueueActionContext>();
}

async function getQueueView(db: D1Database, queueId: number): Promise<StaffQueueRow | null> {
  return db.prepare(`
    SELECT
      q.id,
      q.student_id,
      q.queue_number,
      q.queue_date,
      q.status,
      q.priority_level,
      q.arrival_at,
      q.current_queue_entered_at,
      q.called_at,
      q.started_at,
      q.on_hold_from_status,
      q.current_service_id,
      s.display_name AS service_name,
      q.current_service_group_id AS service_group_id,
      sg.display_name AS service_group_name,
      sg.slug AS service_group_slug,
      sg.color_hex AS service_group_color,
      q.current_counter_id,
      c.display_name AS counter_name
    FROM Queue q
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Service s ON s.id = q.current_service_id
    LEFT JOIN Counter c ON c.id = q.current_counter_id
    WHERE q.id = ?
  `).bind(queueId).first<StaffQueueRow>();
}

async function getCurrentDate(db: D1Database): Promise<{ timeZone: string; businessDate: string }> {
  const timeZone = await getApplicationTimeZone(db);
  return { timeZone, businessDate: getBusinessDate(new Date(), timeZone) };
}

async function requireQueueContext(
  request: Request,
  db: D1Database,
  queueId: number,
): Promise<{ actorId: number; queue: QueueActionContext; businessDate: string } | Response> {
  const actor = await getStaffActor(request, db);
  if (!actor) return error("Authentication required.", 401);
  const { businessDate } = await getCurrentDate(db);
  const queue = await getQueueForStaff(db, actor.actorId, queueId, businessDate);
  if (!queue) return error("Queue not found or not assigned to one of your active counters.", 404);
  if (!queue.current_counter_id) return error("Queue is not assigned to a counter.", 409);
  return { actorId: actor.actorId, queue, businessDate };
}

async function sendActionResult(
  db: D1Database,
  queueId: number,
  action: string,
): Promise<Response> {
  const queue = await getQueueView(db, queueId);
  if (!queue) return error("Queue operation completed, but the queue could not be reloaded.", 500);
  return Response.json({ action, queue }, { headers: { "Cache-Control": "no-store" } });
}

function hasOneChange(result: D1Result): boolean {
  return (result.meta.changes ?? 0) === 1;
}

routes.get("/staff/counters", async (c) => {
  const actor = await getStaffActor(c.req.raw, c.env.DB);
  if (!actor) return error("Authentication required.", 401);

  const result = await c.env.DB.prepare(`
    SELECT
      c.id,
      c.counter_name,
      c.display_name,
      COUNT(sg.id) AS service_group_count
    FROM Staff_Counter sc
    JOIN Counter c ON c.id = sc.counter_id AND c.is_active = 1
    LEFT JOIN Counter_Service_Group csg ON csg.counter_id = c.id
    LEFT JOIN Service_Group sg ON sg.id = csg.service_group_id AND sg.is_active = 1
    WHERE sc.staff_id = ?
    GROUP BY c.id
    ORDER BY c.display_name
  `).bind(actor.actorId).all<{ id: number; counter_name: string; display_name: string; service_group_count: number }>();

  return c.json({ counters: result.results ?? [] }, 200, { "Cache-Control": "no-store" });
});

routes.get("/staff/counters/:counterId/queues", async (c) => {
  const actor = await getStaffActor(c.req.raw, c.env.DB);
  if (!actor) return error("Authentication required.", 401);

  const counterId = positiveInteger(c.req.param("counterId"));
  if (!counterId) return error("Invalid counter ID.");
  const counter = await getAssignedCounter(c.env.DB, actor.actorId, counterId);
  if (!counter) return error("Counter not found or not assigned to this Staff account.", 404);

  const { timeZone, businessDate } = await getCurrentDate(c.env.DB);
  const [groupsResult, queuesResult] = await Promise.all([
    c.env.DB.prepare(`
      SELECT
        sg.id,
        sg.display_name,
        sg.slug,
        sg.prefix,
        sg.color_hex,
        sg.is_active,
        COUNT(q.id) AS waiting_count
      FROM Counter_Service_Group csg
      JOIN Service_Group sg ON sg.id = csg.service_group_id
      LEFT JOIN Queue q
        ON q.current_service_group_id = sg.id
        AND q.queue_date = ?
        AND q.status = 'waiting'
        AND (q.current_counter_id IS NULL OR q.current_counter_id = ?)
      WHERE csg.counter_id = ?
      GROUP BY sg.id
      ORDER BY sg.display_name
    `).bind(businessDate, counterId, counterId).all(),
    c.env.DB.prepare(`
      SELECT
        q.id,
        q.student_id,
        q.queue_number,
        q.queue_date,
        q.status,
        q.priority_level,
        q.arrival_at,
        q.current_queue_entered_at,
        q.called_at,
        q.started_at,
        q.on_hold_from_status,
        q.current_service_id,
        s.display_name AS service_name,
        sg.id AS service_group_id,
        sg.display_name AS service_group_name,
        sg.slug AS service_group_slug,
        sg.color_hex AS service_group_color,
        q.current_counter_id,
        assigned_counter.display_name AS counter_name
      FROM Queue q
      JOIN Service_Group sg ON sg.id = q.current_service_group_id
      LEFT JOIN Service s ON s.id = q.current_service_id
      LEFT JOIN Counter assigned_counter ON assigned_counter.id = q.current_counter_id
      WHERE q.queue_date = ?
        AND q.status IN ('waiting', 'called', 'serving', 'on_hold')
        AND EXISTS (
          SELECT 1 FROM Counter_Service_Group csg
          WHERE csg.counter_id = ? AND csg.service_group_id = q.current_service_group_id
        )
        AND (
          (q.status = 'waiting' AND (q.current_counter_id IS NULL OR q.current_counter_id = ?))
          OR
          (q.status IN ('called', 'serving', 'on_hold') AND q.current_counter_id = ?)
        )
      ORDER BY
        CASE q.status WHEN 'waiting' THEN 0 WHEN 'called' THEN 1 WHEN 'serving' THEN 2 ELSE 3 END,
        CASE WHEN q.status = 'waiting' THEN q.priority_level ELSE 0 END DESC,
        q.current_queue_entered_at,
        q.id
    `).bind(businessDate, counterId, counterId, counterId).all<StaffQueueRow>(),
  ]);

  const queues = queuesResult.results ?? [];
  return c.json({
    counter,
    business_date: businessDate,
    timezone: timeZone,
    service_groups: groupsResult.results ?? [],
    waiting: queues.filter((queue) => queue.status === "waiting"),
    called: queues.filter((queue) => queue.status === "called"),
    serving: queues.filter((queue) => queue.status === "serving"),
    on_hold: queues.filter((queue) => queue.status === "on_hold"),
  }, 200, { "Cache-Control": "no-store" });
});

routes.post("/staff/counters/:counterId/call-next", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const actor = await getStaffActor(c.req.raw, c.env.DB);
  if (!actor) return error("Authentication required.", 401);

  const counterId = positiveInteger(c.req.param("counterId"));
  if (!counterId) return error("Invalid counter ID.");
  const counter = await getAssignedCounter(c.env.DB, actor.actorId, counterId);
  if (!counter) return error("Counter not found or not assigned to this Staff account.", 404);

  let selectedGroupId: number | null = null;
  if (c.req.header("Content-Length") || c.req.header("Content-Type")) {
    const body = await readJson(c.req.raw);
    if (!body) return error("A valid JSON request body is required.");
    const parsed = optionalPositiveInteger(body.service_group_id);
    if (parsed === undefined) return error("Invalid Service Group ID.");
    selectedGroupId = parsed;
  }

  const { businessDate } = await getCurrentDate(c.env.DB);
  const activeQueue = await c.env.DB.prepare(`
    SELECT queue_number
    FROM Queue
    WHERE current_counter_id = ?
      AND queue_date = ?
      AND status IN ('called', 'serving')
    LIMIT 1
  `).bind(counterId, businessDate).first<{ queue_number: string }>();
  if (activeQueue) {
    return error(`Counter already has active queue ${activeQueue.queue_number}. Complete or hold it before calling another student.`, 409);
  }

  if (selectedGroupId !== null) {
    const groupAccess = await c.env.DB.prepare(`
      SELECT 1 AS allowed
      FROM Counter_Service_Group
      WHERE counter_id = ? AND service_group_id = ?
    `).bind(counterId, selectedGroupId).first<{ allowed: number }>();
    if (!groupAccess) return error("This Counter is not assigned to the selected Service Group.", 403);
  }

  const candidate = await c.env.DB.prepare(`
    SELECT q.id
    FROM Queue q
    JOIN Service s ON s.id = q.current_service_id
      AND s.service_group_id = q.current_service_group_id
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    WHERE q.queue_date = ?
      AND q.status = 'waiting'
      AND (q.current_counter_id IS NULL OR q.current_counter_id = ?)
      AND EXISTS (
        SELECT 1 FROM Counter_Service_Group csg
        WHERE csg.counter_id = ? AND csg.service_group_id = q.current_service_group_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM Queue_Call qc
        WHERE qc.queue_id = q.id AND qc.outcome = 'pending' AND qc.ended_at IS NULL
      )
      AND (? IS NULL OR q.current_service_group_id = ?)
    ORDER BY
      q.priority_level DESC,
      q.current_queue_entered_at,
      q.id
    LIMIT 1
  `).bind(businessDate, counterId, counterId, selectedGroupId, selectedGroupId).first<{ id: number }>();

  if (!candidate) return error("No waiting queue is available for this Counter.", 404);

  const timestamp = nowIso();
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue
      SET status = 'called',
          current_counter_id = ?,
          called_at = ?,
          on_hold_from_status = NULL,
          updated_at = ?
      WHERE id = ?
        AND queue_date = ?
        AND status = 'waiting'
        AND (current_counter_id IS NULL OR current_counter_id = ?)
        AND EXISTS (
          SELECT 1 FROM Counter_Service_Group csg
          WHERE csg.counter_id = ? AND csg.service_group_id = Queue.current_service_group_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM Queue_Call qc
          WHERE qc.queue_id = Queue.id AND qc.outcome = 'pending' AND qc.ended_at IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM Queue active
          WHERE active.current_counter_id = ?
            AND active.queue_date = ?
            AND active.status IN ('called', 'serving')
        )
    `).bind(counterId, timestamp, timestamp, candidate.id, businessDate, counterId, counterId, counterId, businessDate),
    c.env.DB.prepare(`
      INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome)
      SELECT ?, ?, ?, COALESCE((SELECT MAX(call_attempt) FROM Queue_Call WHERE queue_id = ?), 0) + 1, ?, 'pending'
      WHERE EXISTS (
        SELECT 1 FROM Queue
        WHERE id = ? AND queue_date = ? AND status = 'called'
          AND current_counter_id = ? AND called_at = ? AND updated_at = ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM Queue_Call
        WHERE queue_id = ? AND outcome = 'pending' AND ended_at IS NULL
      )
    `).bind(candidate.id, counterId, actor.actorId, candidate.id, timestamp,
      candidate.id, businessDate, counterId, timestamp, timestamp, candidate.id),
  ]);

  if (!hasOneChange(batch[0]) || !hasOneChange(batch[1])) {
    return error("The queue was claimed by another Counter or is no longer available. Refresh and try again.", 409);
  }

  await publishQueueChange(c.env, "called");
  return sendActionResult(c.env.DB, candidate.id, "called");
});

routes.post("/staff/queues/:queueId/recall", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "called") return error("Only a called queue can be recalled.", 409);

  const timestamp = nowIso();
  const counterId = context.queue.current_counter_id;
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue SET called_at = ?, updated_at = ?
      WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status = 'called'
        AND EXISTS (
          SELECT 1 FROM Queue_Call
          WHERE queue_id = Queue.id AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
        )
    `).bind(timestamp, timestamp, queueId, counterId, context.businessDate, counterId),
    c.env.DB.prepare(`
      UPDATE Queue_Call SET outcome = 'recalled', ended_at = ?
      WHERE queue_id = ? AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
        AND EXISTS (SELECT 1 FROM Queue WHERE id = ? AND status = 'called' AND called_at = ? AND updated_at = ?)
    `).bind(timestamp, queueId, counterId, queueId, timestamp, timestamp),
    c.env.DB.prepare(`
      INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome)
      SELECT ?, ?, ?, COALESCE((SELECT MAX(call_attempt) FROM Queue_Call WHERE queue_id = ?), 0) + 1, ?, 'pending'
      WHERE EXISTS (
        SELECT 1 FROM Queue WHERE id = ? AND status = 'called'
          AND current_counter_id = ? AND called_at = ? AND updated_at = ?
      )
      AND NOT EXISTS (SELECT 1 FROM Queue_Call WHERE queue_id = ? AND outcome = 'pending' AND ended_at IS NULL)
    `).bind(queueId, counterId, context.actorId, queueId, timestamp,
      queueId, counterId, timestamp, timestamp, queueId),
  ]);
  if (!hasOneChange(batch[0]) || !hasOneChange(batch[2])) return error("Queue changed before recall could be completed. Refresh and try again.", 409);

  await publishQueueChange(c.env, "recalled");
  return sendActionResult(c.env.DB, queueId, "recalled");
});

routes.post("/staff/queues/:queueId/start", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "called") return error("Only a called queue can be started.", 409);

  const timestamp = nowIso();
  const result = await c.env.DB.prepare(`
    UPDATE Queue
    SET status = 'serving', started_at = COALESCE(started_at, ?), updated_at = ?
    WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status = 'called'
  `).bind(timestamp, timestamp, queueId, context.queue.current_counter_id, context.businessDate).run();
  if (!hasOneChange(result)) return error("Queue changed before service could start. Refresh and try again.", 409);

  await publishQueueChange(c.env, "serving");
  return sendActionResult(c.env.DB, queueId, "serving");
});

routes.post("/staff/queues/:queueId/hold", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "called" && context.queue.status !== "serving") {
    return error("Only a called or serving queue can be placed on hold.", 409);
  }

  const timestamp = nowIso();
  const counterId = context.queue.current_counter_id;
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue
      SET on_hold_from_status = status, status = 'on_hold', updated_at = ?
      WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status IN ('called', 'serving')
    `).bind(timestamp, queueId, counterId, context.businessDate),
    c.env.DB.prepare(`
      UPDATE Queue_Call SET outcome = 'held', ended_at = ?
      WHERE queue_id = ? AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
    `).bind(timestamp, queueId, counterId),
  ]);
  if (!hasOneChange(batch[0])) return error("Queue changed before it could be placed on hold.", 409);

  await publishQueueChange(c.env, "held");
  return sendActionResult(c.env.DB, queueId, "held");
});

routes.post("/staff/queues/:queueId/resume", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "on_hold") return error("Only an on-hold queue can be resumed.", 409);

  const resumeStatus = context.queue.on_hold_from_status === "serving" ? "serving" : "called";
  const timestamp = nowIso();
  const counterId = context.queue.current_counter_id;
  const statements = [c.env.DB.prepare(`
    UPDATE Queue
    SET status = ?,
        on_hold_from_status = NULL,
        called_at = CASE WHEN ? = 'called' THEN ? ELSE called_at END,
        updated_at = ?
    WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status = 'on_hold'
      AND NOT EXISTS (
        SELECT 1 FROM Queue active
        WHERE active.current_counter_id = ?
          AND active.queue_date = ?
          AND active.id <> Queue.id
          AND active.status IN ('called', 'serving')
      )
  `).bind(resumeStatus, resumeStatus, timestamp, timestamp, queueId, counterId,
    context.businessDate, counterId, context.businessDate)];
  if (resumeStatus === "called") {
    statements.push(c.env.DB.prepare(`
      INSERT INTO Queue_Call (queue_id, counter_id, staff_id, call_attempt, called_at, outcome)
      SELECT ?, ?, ?, COALESCE((SELECT MAX(call_attempt) FROM Queue_Call WHERE queue_id = ?), 0) + 1, ?, 'pending'
      WHERE EXISTS (SELECT 1 FROM Queue WHERE id = ? AND status = 'called' AND current_counter_id = ? AND called_at = ? AND updated_at = ?)
        AND NOT EXISTS (SELECT 1 FROM Queue_Call WHERE queue_id = ? AND outcome = 'pending' AND ended_at IS NULL)
    `).bind(queueId, counterId, context.actorId, queueId, timestamp,
      queueId, counterId, timestamp, timestamp, queueId));
  }
  const batch = await c.env.DB.batch(statements);
  if (!hasOneChange(batch[0])) return error("Queue changed before it could be resumed.", 409);
  if (resumeStatus === "called" && !hasOneChange(batch[1])) return error("Queue resumed but the new call attempt could not be recorded.", 500);

  await publishQueueChange(c.env, "resumed");
  return sendActionResult(c.env.DB, queueId, "resumed");
});

routes.post("/staff/queues/:queueId/complete", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "called" && context.queue.status !== "serving") {
    return error("Only a called or serving queue can be completed. Resume an on-hold queue first.", 409);
  }

  const timestamp = nowIso();
  const counterId = context.queue.current_counter_id;
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue
      SET status = 'completed', completed_at = ?, on_hold_from_status = NULL, updated_at = ?
      WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status IN ('called', 'serving')
    `).bind(timestamp, timestamp, queueId, counterId, context.businessDate),
    c.env.DB.prepare(`
      UPDATE Queue_Call SET outcome = 'completed', ended_at = ?
      WHERE queue_id = ? AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
    `).bind(timestamp, queueId, counterId),
  ]);
  if (!hasOneChange(batch[0])) return error("Queue changed before completion.", 409);

  await publishQueueChange(c.env, "completed");
  return c.json({ action: "completed", queue_id: queueId, status: "completed" }, 200, { "Cache-Control": "no-store" });
});

routes.post("/staff/queues/:queueId/no-show", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (context.queue.status !== "called") return error("Only a called queue can be marked as no-show.", 409);

  const timestamp = nowIso();
  const counterId = context.queue.current_counter_id;
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue
      SET status = 'no_show', no_show_at = ?, updated_at = ?
      WHERE id = ? AND current_counter_id = ? AND queue_date = ? AND status = 'called'
    `).bind(timestamp, timestamp, queueId, counterId, context.businessDate),
    c.env.DB.prepare(`
      UPDATE Queue_Call SET outcome = 'no_show', ended_at = ?
      WHERE queue_id = ? AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
    `).bind(timestamp, queueId, counterId),
  ]);
  if (!hasOneChange(batch[0])) return error("Queue changed before it could be marked as no-show.", 409);

  await publishQueueChange(c.env, "no_show");
  return c.json({ action: "no_show", queue_id: queueId, status: "no_show" }, 200, { "Cache-Control": "no-store" });
});

routes.post("/staff/queues/:queueId/transfer", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return error("Invalid request origin.", 403);
  const queueId = positiveInteger(c.req.param("queueId"));
  if (!queueId) return error("Invalid queue ID.");
  const context = await requireQueueContext(c.req.raw, c.env.DB, queueId);
  if (context instanceof Response) return context;
  if (!(["called", "serving", "on_hold"] as QueueStatus[]).includes(context.queue.status)) {
    return error("Only a called, serving or on-hold queue can be transferred.", 409);
  }
  if (!context.queue.current_service_id) {
    return error("This legacy queue has no current Service recorded and cannot be transferred.", 409);
  }

  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const destinationServiceId = optionalPositiveInteger(body.destination_service_id);
  const destinationCounterId = optionalPositiveInteger(body.destination_counter_id);
  const transferMode = body.transfer_mode;
  const transferReason = typeof body.transfer_reason === "string" ? body.transfer_reason.trim() : "";
  const handoverNote = typeof body.handover_note === "string" ? body.handover_note.trim() : "";

  if (destinationServiceId === undefined || destinationServiceId === null) return error("A destination Service is required.");
  if (destinationCounterId === undefined) return error("Invalid destination Counter ID.");
  if (transferMode !== "express" && transferMode !== "standard") return error("Transfer mode must be express or standard.");
  if (transferReason.length < 2 || transferReason.length > 120) return error("Transfer reason must be 2-120 characters.");
  if (handoverNote.length > 500) return error("Handover note must not exceed 500 characters.");
  if (destinationServiceId === context.queue.current_service_id) return error("The destination Service must be different from the current Service.");

  const destinationService = await c.env.DB.prepare(`
    SELECT s.id, s.display_name, s.service_group_id,
           sg.display_name AS service_group_name, sg.slug AS service_group_slug,
           sg.prefix, sg.color_hex
    FROM Service s
    JOIN Service_Group sg ON sg.id = s.service_group_id
    WHERE s.id = ? AND s.is_active = 1 AND sg.is_active = 1
  `).bind(destinationServiceId).first<{
    id: number;
    display_name: string;
    service_group_id: number;
    service_group_name: string;
    service_group_slug: string;
    prefix: string;
    color_hex: string;
  }>();
  if (!destinationService) return error("Destination Service is not available.", 404);

  if (destinationCounterId !== null) {
    const counterSupportsService = await c.env.DB.prepare(`
      SELECT 1 AS allowed
      FROM Counter c
      JOIN Counter_Service_Group csg ON csg.counter_id = c.id
      WHERE c.id = ? AND c.is_active = 1 AND csg.service_group_id = ?
    `).bind(destinationCounterId, destinationService.service_group_id).first<{ allowed: number }>();
    if (!counterSupportsService) return error("Destination Counter does not serve the selected Service Group.", 400);
  }

  const timestamp = nowIso();
  const previousEnteredAt = context.queue.current_queue_entered_at;
  const nextEnteredAt = transferMode === "express" ? context.queue.arrival_at : timestamp;
  const sourceCounterId = context.queue.current_counter_id;
  const batch = await c.env.DB.batch([
    c.env.DB.prepare(`
      UPDATE Queue
      SET current_service_id = ?,
          current_service_group_id = ?,
          current_counter_id = ?,
          status = 'waiting',
          on_hold_from_status = NULL,
          called_at = NULL,
          started_at = NULL,
          current_queue_entered_at = ?,
          updated_at = ?
      WHERE id = ?
        AND current_counter_id = ?
        AND current_service_id = ?
        AND queue_date = ?
        AND status IN ('called', 'serving', 'on_hold')
    `).bind(destinationService.id, destinationService.service_group_id, destinationCounterId,
      nextEnteredAt, timestamp, queueId, sourceCounterId, context.queue.current_service_id, context.businessDate),
    c.env.DB.prepare(`
      UPDATE Queue_Call SET outcome = 'transferred', ended_at = ?
      WHERE queue_id = ? AND counter_id = ? AND outcome = 'pending' AND ended_at IS NULL
        AND EXISTS (SELECT 1 FROM Queue WHERE id = ? AND status = 'waiting' AND current_service_id = ? AND updated_at = ?)
    `).bind(timestamp, queueId, sourceCounterId, queueId, destinationService.id, timestamp),
    c.env.DB.prepare(`
      INSERT INTO Queue_Transfer (
        queue_id, from_service_id, to_service_id,
        from_counter_id, to_counter_id,
        from_service_group_id, to_service_group_id,
        transfer_mode, transfer_reason, handover_note,
        transferred_by, transferred_at,
        previous_queue_entered_at, new_queue_entered_at
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM Queue
        WHERE id = ? AND status = 'waiting' AND current_service_id = ?
          AND current_service_group_id = ? AND current_counter_id IS ? AND updated_at = ?
      )
    `).bind(queueId, context.queue.current_service_id, destinationService.id,
      sourceCounterId, destinationCounterId, context.queue.service_group_id,
      destinationService.service_group_id, transferMode, transferReason, handoverNote,
      context.actorId, timestamp, previousEnteredAt, nextEnteredAt,
      queueId, destinationService.id, destinationService.service_group_id, destinationCounterId, timestamp),
  ]);

  if (!hasOneChange(batch[0]) || !hasOneChange(batch[2])) {
    return error("Queue changed during transfer. Refresh and try again.", 409);
  }

  await publishQueueChange(c.env, "transferred");
  const queue = await getQueueView(c.env.DB, queueId);
  return c.json({
    action: "transferred",
    transfer: {
      transfer_mode: transferMode,
      previous_service_id: context.queue.current_service_id,
      destination_service_id: destinationService.id,
      destination_service: destinationService.display_name,
      destination_service_group: destinationService.service_group_name,
      destination_counter_id: destinationCounterId,
    },
    queue,
  }, 200, { "Cache-Control": "no-store" });
});

export default routes;
