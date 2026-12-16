import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import authRoutes, { type AuthBindings } from "./auth";
import staffRoutes from "./staff";
import adminRoutes from "./admin";
import { DEFAULT_TIME_ZONE, getApplicationTimeZone, getBusinessDate, getPublicAssetUrl, isValidTimeZone, nowIso, publishQueueChange } from "./shared";

type Bindings = AuthBindings;

type AppEnv = { Bindings: Bindings };

type ServiceGroupRow = {
  id: number;
  prefix: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
};

type ServiceRow = {
  id: number;
  display_name: string;
  service_group_id: number;
  prefix: string;
  service_group_name: string;
};

type QueueStatus = "waiting" | "called" | "serving" | "on_hold" | "completed" | "no_show" | "cancelled";

type DashboardQueueRow = {
  queue_number: string;
  status: "waiting" | "called" | "serving";
  priority_level: number;
  service_group_id: number;
  service_group_name: string;
  service_group_slug: string;
  prefix: string;
  color_hex: string;
  counter_name: string | null;
};

const app = new Hono<AppEnv>().basePath("/api");
const DEFAULT_QUEUE_PADDING = 3;

function getLocalOperatingTime(date: Date, timeZone: string): { weekday: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    weekday: String(values.weekday ?? "").slice(0, 3).toLowerCase(),
    time: `${values.hour}:${values.minute}`,
  };
}

function failure(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

function randomHex(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function normaliseStudentId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= 100 ? trimmed : null;
}

function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}


app.get("/health", async (c) => {
  try {
    const result = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({
      status: "ok",
      database: result?.ok === 1 ? "connected" : "unknown",
    });
  } catch (err) {
    console.error("Health check failed", err);
    return failure("Database connection failed.", 503);
  }
});

// The Durable Object only broadcasts generic change notifications.
// It never receives or broadcasts student details or public queue references.
app.get("/live", (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return failure("WebSocket upgrade required.", 426);
  }

  const id = c.env.LIVE_HUB.idFromName("qms-personal-global");
  return c.env.LIVE_HUB.get(id).fetch(c.req.raw);
});

// ---------------------------------------------------------------------------
// Public bootstrap and dashboard
// ---------------------------------------------------------------------------

app.get("/public/bootstrap", async (c) => {
  const [groups, services, brandingRows] = await Promise.all([
    c.env.DB.prepare(`
      SELECT id, prefix, display_name, slug, color_hex, wait_sla_minutes
      FROM Service_Group
      WHERE is_active = 1
      ORDER BY display_name
    `).all<ServiceGroupRow>(),
    c.env.DB.prepare(`
      SELECT
        s.id,
        s.display_name,
        s.service_group_id,
        sg.prefix,
        sg.display_name AS service_group_name
      FROM Service s
      JOIN Service_Group sg ON sg.id = s.service_group_id
      WHERE s.is_active = 1 AND sg.is_active = 1
      ORDER BY sg.display_name, s.display_name
    `).all<ServiceRow>(),
    c.env.DB.prepare(`
      SELECT config_key, config_value
      FROM Config_File
      WHERE config_key IN (
        'branding.organisation_name',
        'branding.logo_key',
        'branding.heading',
        'branding.description',
        'branding.footer_text',
        'notifications.chime_key'
      )
    `).all<{ config_key: string; config_value: string | null }>(),
  ]);

  const settings = new Map((brandingRows.results ?? []).map((row) => [row.config_key, row.config_value ?? ""]));
  return c.json({
    groups: groups.results,
    services: services.results,
    branding: {
      organization_name: settings.get("branding.organisation_name") || "Queue Management System",
      heading: settings.get("branding.heading") || "Welcome",
      description: settings.get("branding.description") || "Select a service to get a queue number.",
      footer_text: settings.get("branding.footer_text") || "",
      logo_url: getPublicAssetUrl(settings.get("branding.logo_key"), "logo"),
    },
    notifications: {
      chime_url: getPublicAssetUrl(settings.get("notifications.chime_key"), "chime"),
    },
  }, 200, { "Cache-Control": "no-store" });
});

async function loadDashboard(
  db: D1Database,
  timeZone: string,
  selectedSlug?: string,
): Promise<Response> {
  const now = new Date();
  const date = getBusinessDate(now, timeZone);

  let selectedGroupId: number | null = null;
  if (selectedSlug) {
    const selectedGroup = await db.prepare(`
      SELECT id
      FROM Service_Group
      WHERE slug = ? AND is_active = 1
    `).bind(selectedSlug).first<{ id: number }>();

    if (!selectedGroup) return failure("Service Group not found.", 404);
    selectedGroupId = selectedGroup.id;
  }

  const groupsPromise = selectedGroupId === null
    ? db.prepare(`
        SELECT
          sg.id,
          sg.prefix,
          sg.display_name,
          sg.slug,
          sg.color_hex,
          COUNT(q.id) AS waiting_count
        FROM Service_Group sg
        LEFT JOIN Queue q
          ON q.current_service_group_id = sg.id
          AND q.queue_date = ?
          AND q.status = 'waiting'
        WHERE sg.is_active = 1
        GROUP BY sg.id
        ORDER BY sg.display_name
      `).bind(date).all()
    : db.prepare(`
        SELECT
          sg.id,
          sg.prefix,
          sg.display_name,
          sg.slug,
          sg.color_hex,
          COUNT(q.id) AS waiting_count
        FROM Service_Group sg
        LEFT JOIN Queue q
          ON q.current_service_group_id = sg.id
          AND q.queue_date = ?
          AND q.status = 'waiting'
        WHERE sg.is_active = 1 AND sg.id = ?
        GROUP BY sg.id
      `).bind(date, selectedGroupId).all();

  const queuesPromise = db.prepare(`
    SELECT
      q.queue_number,
      q.status,
      q.priority_level,
      sg.id AS service_group_id,
      sg.display_name AS service_group_name,
      sg.slug AS service_group_slug,
      sg.prefix,
      sg.color_hex,
      c.display_name AS counter_name
    FROM Queue q
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Counter c ON c.id = q.current_counter_id
    WHERE q.queue_date = ?
      AND q.status IN ('waiting', 'called', 'serving')
      AND sg.is_active = 1
      AND (? IS NULL OR sg.id = ?)
    ORDER BY
      CASE WHEN q.status = 'waiting' THEN 1 ELSE 0 END ASC,
      CASE WHEN q.status = 'waiting' THEN q.priority_level ELSE 0 END DESC,
      CASE
        WHEN q.status = 'waiting' THEN q.current_queue_entered_at
        ELSE q.called_at
      END ASC,
      q.id ASC
  `).bind(date, selectedGroupId, selectedGroupId).all<DashboardQueueRow>();

  const [groups, queues] = await Promise.all([groupsPromise, queuesPromise]);
  const called = queues.results.filter((queue) => queue.status === "called" || queue.status === "serving");
  const waiting = queues.results.filter((queue) => queue.status === "waiting");

  return Response.json({
    business_date: date,
    timezone: timeZone,
    groups: groups.results,
    called,
    waiting,
    generated_at: nowIso(),
  });
}

app.get("/public/dashboard", async (c) => {
  const timeZone = await getApplicationTimeZone(c.env.DB);
  return loadDashboard(c.env.DB, timeZone);
});

app.get("/public/dashboard/:serviceGroupSlug", async (c) => {
  const timeZone = await getApplicationTimeZone(c.env.DB);
  return loadDashboard(c.env.DB, timeZone, c.req.param("serviceGroupSlug"));
});

// ---------------------------------------------------------------------------
// Public queue registration, tracking and lookup
// ---------------------------------------------------------------------------

app.post("/public/queues", async (c) => {
  const body = await readJson<{
    student_id?: unknown;
    student_email?: unknown;
    service_id?: unknown;
    privacy_consent?: unknown;
  }>(c.req.raw);

  if (!body) return failure("A valid JSON request body is required.");

  const studentId = normaliseStudentId(body.student_id);
  const studentEmail = normaliseEmail(body.student_email);
  const serviceId = Number(body.service_id);

  if (!studentId) return failure("A valid Student ID is required.");
  if (!studentEmail) return failure("A valid email address is required.");
  if (!Number.isSafeInteger(serviceId) || serviceId <= 0) return failure("A valid Service must be selected.");
  if (body.privacy_consent !== true) return failure("Privacy consent is required.");

  const [settingsResult, service] = await Promise.all([
    c.env.DB.prepare(`
      SELECT config_key, config_value
      FROM Config_File
      WHERE config_key IN ('app.timezone', 'queue.registration_enabled', 'queue.number_padding', 'queue.operating_hours_enabled', 'queue.open_time', 'queue.close_time', 'queue.operating_days', 'queue.closed_dates')
    `).all<{ config_key: string; config_value: string | null }>(),
    c.env.DB.prepare(`
      SELECT
        s.id,
        s.service_group_id,
        sg.prefix
      FROM Service s
      JOIN Service_Group sg ON sg.id = s.service_group_id
      WHERE s.id = ?
        AND s.is_active = 1
        AND sg.is_active = 1
    `).bind(serviceId).first<{ id: number; service_group_id: number; prefix: string }>(),
  ]);

  if (!service) return failure("The selected Service is unavailable.", 404);

  const settings = new Map(
    settingsResult.results.map((row) => [row.config_key, row.config_value ?? ""]),
  );
  if ((settings.get("queue.registration_enabled") ?? "true").toLowerCase() !== "true") {
    return failure("Queue registration is currently unavailable.", 503);
  }

  const configuredTimeZone = settings.get("app.timezone") || DEFAULT_TIME_ZONE;
  const timeZone = isValidTimeZone(configuredTimeZone) ? configuredTimeZone : DEFAULT_TIME_ZONE;
  const timestamp = nowIso();
  const now = new Date(timestamp);
  const queueDate = getBusinessDate(now, timeZone);

  if ((settings.get("queue.operating_hours_enabled") ?? "false").toLowerCase() === "true") {
    const local = getLocalOperatingTime(now, timeZone);
    const openTime = settings.get("queue.open_time") || "08:00";
    const closeTime = settings.get("queue.close_time") || "17:00";
    let operatingDays: unknown = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    let closedDates: unknown = [];
    try {
      operatingDays = JSON.parse(settings.get("queue.operating_days") || '["mon","tue","wed","thu","fri","sat","sun"]');
    } catch { operatingDays = []; }
    try { closedDates = JSON.parse(settings.get("queue.closed_dates") || "[]"); } catch { closedDates = []; }
    const dayIsOpen = Array.isArray(operatingDays) && operatingDays.includes(local.weekday);
    const dateIsClosed = Array.isArray(closedDates) && closedDates.includes(queueDate);
    const timeIsOpen = local.time >= openTime && local.time < closeTime;
    if (!dayIsOpen || dateIsClosed || !timeIsOpen) {
      return failure("Queue registration is currently outside operating hours.", 503);
    }
  }

  const configuredPadding = Number(settings.get("queue.number_padding") || DEFAULT_QUEUE_PADDING);
  const numberPadding = Number.isInteger(configuredPadding)
    ? Math.min(6, Math.max(1, configuredPadding))
    : DEFAULT_QUEUE_PADDING;
  const publicRef = randomHex(32);

  // The sequence increment and queue insert commit or roll back together.
  // D1 batch executes statements in order in one SQLite transaction.
  const [sequenceResult, insertResult] = await c.env.DB.batch([
    c.env.DB.prepare(`
      INSERT INTO Queue_Number_Sequence (
        service_group_id, queue_date, last_queue_number, updated_at
      )
      VALUES (?, ?, 1, ?)
      ON CONFLICT (service_group_id, queue_date)
      DO UPDATE SET
        last_queue_number = Queue_Number_Sequence.last_queue_number + 1,
        updated_at = excluded.updated_at
      RETURNING last_queue_number
    `).bind(service.service_group_id, queueDate, timestamp),
    c.env.DB.prepare(`
      INSERT INTO Queue (
        public_ref,
        student_id,
        student_email,
        privacy_consent,
        privacy_consent_at,
        issued_service_id,
        current_service_id,
        current_service_group_id,
        current_counter_id,
        queue_date,
        timezone_at_issue,
        queue_number,
        status,
        priority_level,
        arrival_at,
        current_queue_entered_at,
        created_at,
        updated_at
      )
      SELECT
        ?, ?, ?, 1, ?, ?, ?, ?, NULL, ?, ?,
        sg.prefix || printf('%0*d', ?, seq.last_queue_number),
        'waiting', 0, ?, ?, ?, ?
      FROM Queue_Number_Sequence seq
      JOIN Service_Group sg ON sg.id = seq.service_group_id
      WHERE seq.service_group_id = ? AND seq.queue_date = ?
      RETURNING id, queue_number
    `).bind(
      publicRef,
      studentId,
      studentEmail,
      timestamp,
      service.id,
      service.id,
      service.service_group_id,
      queueDate,
      timeZone,
      numberPadding,
      timestamp,
      timestamp,
      timestamp,
      timestamp,
      service.service_group_id,
      queueDate,
    ),
  ]);

  const createdQueue = insertResult.results?.[0] as { id: number; queue_number: string } | undefined;
  if (!sequenceResult.success || !createdQueue) {
    return failure("Unable to create a queue number.", 500);
  }

  await publishQueueChange(c.env, "created");

  c.header("Cache-Control", "no-store");
  return c.json({
    public_ref: publicRef,
    tracking_path: `/queue/${publicRef}`,
    student_id: studentId,
    queue_number: createdQueue.queue_number,
    queue_date: queueDate,
    timezone: timeZone,
    status: "waiting",
    created_at: timestamp,
  }, 201);
});

app.get("/public/queues/:publicRef", async (c) => {
  const publicRef = c.req.param("publicRef");
  if (!/^[0-9a-f]{64}$/.test(publicRef)) return failure("Queue not found.", 404);

  const timeZone = await getApplicationTimeZone(c.env.DB);
  const today = getBusinessDate(new Date(), timeZone);

  const queue = await c.env.DB.prepare(`
    SELECT
      q.id,
      q.public_ref,
      q.student_id,
      q.queue_number,
      q.queue_date,
      q.timezone_at_issue,
      q.status,
      q.arrival_at,
      q.called_at,
      q.started_at,
      q.completed_at,
      s.display_name AS service_name,
      sg.display_name AS service_group_name,
      sg.slug AS service_group_slug,
      sg.prefix AS service_group_prefix,
      sg.color_hex AS service_group_color,
      c.display_name AS counter_name,
      CASE
        WHEN q.status = 'waiting' AND q.queue_date = ? THEN (
          SELECT COUNT(*) + 1
          FROM Queue ahead
          WHERE ahead.queue_date = q.queue_date
            AND ahead.current_service_group_id = q.current_service_group_id
            AND ahead.status = 'waiting'
            AND (
              ahead.priority_level > q.priority_level
              OR (
                ahead.priority_level = q.priority_level
                AND (
                  ahead.current_queue_entered_at < q.current_queue_entered_at
                  OR (
                    ahead.current_queue_entered_at = q.current_queue_entered_at
                    AND ahead.id < q.id
                  )
                )
              )
            )
        )
        ELSE 0
      END AS queue_position,
      (
        SELECT active.queue_number
        FROM Queue active
        WHERE q.queue_date = ?
          AND active.queue_date = q.queue_date
          AND active.current_service_group_id = q.current_service_group_id
          AND active.status IN ('called', 'serving')
        ORDER BY active.called_at DESC, active.id DESC
        LIMIT 1
      ) AS currently_called_number
    FROM Queue q
    LEFT JOIN Service s ON s.id = q.current_service_id
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Counter c ON c.id = q.current_counter_id
    WHERE q.public_ref = ?
      AND q.status <> 'completed'
  `).bind(today, today, publicRef).first<{
    id: number;
    public_ref: string;
    student_id: string;
    queue_number: string;
    queue_date: string;
    timezone_at_issue: string;
    status: QueueStatus;
    arrival_at: string;
    called_at: string | null;
    started_at: string | null;
    completed_at: string | null;
    service_name: string | null;
    service_group_name: string;
    service_group_slug: string;
    service_group_prefix: string;
    service_group_color: string;
    counter_name: string | null;
    queue_position: number;
    currently_called_number: string | null;
  }>();

  if (!queue) return failure("Queue not found or no longer available.", 404);

  c.header("Cache-Control", "no-store");
  const isCurrentBusinessDay = queue.queue_date === today;

  return c.json({
    student_id: queue.student_id,
    queue_number: queue.queue_number,
    queue_date: queue.queue_date,
    status: queue.status,
    display_status: isCurrentBusinessDay ? queue.status : "previous_day",
    service_name: queue.service_name,
    service_group: {
      name: queue.service_group_name,
      slug: queue.service_group_slug,
      prefix: queue.service_group_prefix,
      color_hex: queue.service_group_color,
    },
    counter_name: queue.counter_name,
    queue_position: isCurrentBusinessDay ? queue.queue_position : 0,
    people_ahead: isCurrentBusinessDay ? Math.max(0, queue.queue_position - 1) : 0,
    currently_called_number: isCurrentBusinessDay ? queue.currently_called_number : null,
    arrival_at: queue.arrival_at,
    called_at: queue.called_at,
    started_at: queue.started_at,
    is_current_business_day: isCurrentBusinessDay,
    tracking_available: true,
  });
});

app.post("/public/queues/find", async (c) => {
  const body = await readJson<{
    student_id?: unknown;
    student_email?: unknown;
  }>(c.req.raw);

  if (!body) return failure("A valid JSON request body is required.");

  const studentId = normaliseStudentId(body.student_id);
  const studentEmail = normaliseEmail(body.student_email);

  if (!studentId || !studentEmail) {
    return failure("Student ID and registered email address are required.");
  }

  const timeZone = await getApplicationTimeZone(c.env.DB);
  const today = getBusinessDate(new Date(), timeZone);

  const matches = await c.env.DB.prepare(`
    SELECT
      q.public_ref,
      q.queue_number,
      q.queue_date,
      q.status,
      s.display_name AS service_name,
      sg.display_name AS service_group_name,
      c.display_name AS counter_name
    FROM Queue q
    LEFT JOIN Service s ON s.id = q.current_service_id
    JOIN Service_Group sg ON sg.id = q.current_service_group_id
    LEFT JOIN Counter c ON c.id = q.current_counter_id
    WHERE q.student_id = ?
      AND q.student_email = ?
      AND q.queue_date = ?
      AND q.status <> 'completed'
    ORDER BY q.created_at DESC, q.id DESC
  `).bind(studentId, studentEmail, today).all<Record<string, unknown>>();

  c.header("Cache-Control", "no-store");
  return c.json({
    business_date: today,
    queues: matches.results.map((row: Record<string, unknown>) => ({
      ...row,
      tracking_path: `/queue/${String(row.public_ref)}`,
    })),
  });
});

// Staff operations and authentication are mounted as separate route groups.
app.route("/", adminRoutes);
app.route("/", staffRoutes);
app.route("/", authRoutes);

app.notFound((c) => c.json({ error: "API route not found." }, 404));

app.onError((err, c) => {
  // Do not log request bodies or student personal information.
  console.error("Unhandled API error", err instanceof Error ? err.message : "Unknown error");
  return c.json({ error: "Internal server error." }, 500);
});

/**
 * One global WebSocket hub for queue-change notifications.
 * WebSocket Hibernation keeps idle connections from pinning the DO in memory.
 */
export class QmsLiveHub extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/broadcast") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }

      const message = await request.text();
      if (message.length > 1024) {
        return new Response("Event too large", { status: 413 });
      }

      let delivered = 0;
      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(message);
          delivered += 1;
        } catch (err) {
          console.warn("Unable to send queue notification", err);
        }
      }

      return Response.json({ delivered });
    }

    if (
      request.method !== "GET" ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(_socket: WebSocket, _message: string | ArrayBuffer): void {
    // Clients only receive notifications; they cannot publish queue changes.
  }
}

export default app;
