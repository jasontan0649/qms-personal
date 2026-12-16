import { Hono } from "hono";
import { getAuthenticatedActor, hashPassword, type AuthBindings } from "./auth";
import { getApplicationTimeZone, getBusinessDate, isValidPublicAssetUrl, isValidTimeZone, publishQueueChange, requireSameOrigin } from "./shared";

type AdminEnv = { Bindings: AuthBindings };
type ActiveFlag = 0 | 1;
type GroupRow = {
  id: number;
  prefix: string;
  service_group_name: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
  is_active: number;
  created_at: string;
};
type ServiceRow = {
  id: number;
  service_name: string;
  display_name: string;
  service_group_id: number;
  service_group_name: string;
  service_group_display_name: string;
  is_active: number;
  created_at: string;
};
type CounterRow = {
  id: number;
  counter_name: string;
  display_name: string;
  is_active: number;
  created_at: string;
};
type StaffRow = {
  id: number;
  username: string;
  display_name: string;
  role: string;
  survey_url: string | null;
  is_active: number;
  created_at: string;
};

const routes = new Hono<AdminEnv>();
const MAX_BODY_BYTES = 16 * 1024;
const ACTIVE_QUEUE_STATUSES = "'waiting', 'called', 'serving', 'on_hold'";

const SETTING_DEFAULTS: Record<string, string> = {
  "app.timezone": "Asia/Kuala_Lumpur",
  "queue.registration_enabled": "true",
  "queue.number_padding": "3",
  "queue.operating_hours_enabled": "false",
  "queue.open_time": "08:00",
  "queue.close_time": "17:00",
  "queue.operating_days": "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]",
  "queue.closed_dates": "[]",
  "branding.organisation_name": "Queue Management System",
  "branding.logo_key": "",
  "branding.heading": "Welcome",
  "branding.description": "Select a service to get a queue number.",
  "branding.footer_text": "",
  "notifications.chime_key": "",
};

function error(message: string, status = 400): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function noStore(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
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
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function adminGuard(request: Request, db: D1Database, mutation = false): Promise<Response | null> {
  if (mutation && !requireSameOrigin(request)) return error("Invalid request origin.", 403);
  if (await getAuthenticatedActor(request, db, "super_admin")) return null;

  // Distinguish an authenticated Staff member from an unauthenticated caller.
  // Staff accounts are not authorised to use Super Admin management routes.
  if (await getAuthenticatedActor(request, db, "staff")) {
    return error("Super Admin privileges required.", 403);
  }

  return error("Authentication required.", 401);
}

function positiveInteger(value: string): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function textValue(value: unknown, maxLength: number, minLength = 1): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= minLength && text.length <= maxLength ? text : null;
}

function toSlug(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function toInternalName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
}

function parseBoolean(value: unknown): ActiveFlag | null {
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;
  return null;
}

function parsePositiveNumber(value: unknown, min: number, max: number): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

function parseIdArray(value: unknown, maxItems = 50): number[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const ids = value.map((item) => Number(item));
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return null;
  if (new Set(ids).size !== ids.length) return null;
  return ids;
}

function isConstraintConflict(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /UNIQUE constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed/i.test(message);
}

function conflictMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/UNIQUE constraint failed/i.test(message)) return "A record with the same unique name, username, slug or prefix already exists.";
  if (/FOREIGN KEY constraint failed/i.test(message)) return "This record is still referenced by other records.";
  if (/CHECK constraint failed/i.test(message)) return "One or more values do not satisfy the database constraints.";
  return "The requested change conflicts with existing data.";
}

async function getTodayBusinessDate(db: D1Database): Promise<string> {
  const timeZone = await getApplicationTimeZone(db);
  return getBusinessDate(new Date(), timeZone);
}

async function hasActiveQueues(
  db: D1Database,
  predicate: "service_group" | "service" | "counter",
  id: number,
): Promise<boolean> {
  const date = await getTodayBusinessDate(db);
  const column = predicate === "service_group"
    ? "current_service_group_id"
    : predicate === "service"
      ? "current_service_id"
      : "current_counter_id";
  const row = await db.prepare(`
    SELECT COUNT(*) AS total
    FROM Queue
    WHERE ${column} = ?
      AND queue_date = ?
      AND status IN (${ACTIVE_QUEUE_STATUSES})
  `).bind(id, date).first<{ total: number }>();
  return (row?.total ?? 0) > 0;
}

async function validateActiveIds(
  db: D1Database,
  table: "Service_Group" | "Counter",
  ids: number[],
): Promise<boolean> {
  if (ids.length === 0) return true;
  const placeholders = ids.map(() => "?").join(",");
  const row = await db.prepare(`
    SELECT COUNT(*) AS total FROM ${table}
    WHERE is_active = 1 AND id IN (${placeholders})
  `).bind(...ids).first<{ total: number }>();
  return (row?.total ?? 0) === ids.length;
}

async function replaceCounterGroups(db: D1Database, counterId: number, groupIds: number[]): Promise<void> {
  const statements = [db.prepare("DELETE FROM Counter_Service_Group WHERE counter_id = ?").bind(counterId)];
  for (const groupId of groupIds) {
    statements.push(db.prepare(
      "INSERT INTO Counter_Service_Group (counter_id, service_group_id) VALUES (?, ?)",
    ).bind(counterId, groupId));
  }
  await db.batch(statements);
}

async function replaceStaffCounters(db: D1Database, staffId: number, counterIds: number[]): Promise<void> {
  const statements = [db.prepare("DELETE FROM Staff_Counter WHERE staff_id = ?").bind(staffId)];
  for (const counterId of counterIds) {
    statements.push(db.prepare(
      "INSERT INTO Staff_Counter (staff_id, counter_id) VALUES (?, ?)",
    ).bind(staffId, counterId));
  }
  await db.batch(statements);
}

async function loadManagement(db: D1Database) {
  const [groups, services, counters, counterGroups, staff, staffCounters] = await Promise.all([
    db.prepare(`
      SELECT id, prefix, service_group_name, display_name, slug, color_hex,
             wait_sla_minutes, is_active, created_at
      FROM Service_Group ORDER BY display_name, id
    `).all<GroupRow>(),
    db.prepare(`
      SELECT s.id, s.service_name, s.display_name, s.service_group_id,
             sg.service_group_name, sg.display_name AS service_group_display_name,
             s.is_active, s.created_at
      FROM Service s
      JOIN Service_Group sg ON sg.id = s.service_group_id
      ORDER BY sg.display_name, s.display_name, s.id
    `).all<ServiceRow>(),
    db.prepare(`
      SELECT id, counter_name, display_name, is_active, created_at
      FROM Counter ORDER BY display_name, id
    `).all<CounterRow>(),
    db.prepare("SELECT counter_id, service_group_id FROM Counter_Service_Group ORDER BY counter_id, service_group_id")
      .all<{ counter_id: number; service_group_id: number }>(),
    db.prepare(`
      SELECT id, username, display_name, role, survey_url, is_active, created_at
      FROM Staff ORDER BY display_name, id
    `).all<StaffRow>(),
    db.prepare("SELECT staff_id, counter_id FROM Staff_Counter ORDER BY staff_id, counter_id")
      .all<{ staff_id: number; counter_id: number }>(),
  ]);

  const groupIdsByCounter = new Map<number, number[]>();
  for (const assignment of counterGroups.results ?? []) {
    const ids = groupIdsByCounter.get(assignment.counter_id) ?? [];
    ids.push(assignment.service_group_id);
    groupIdsByCounter.set(assignment.counter_id, ids);
  }
  const counterIdsByStaff = new Map<number, number[]>();
  for (const assignment of staffCounters.results ?? []) {
    const ids = counterIdsByStaff.get(assignment.staff_id) ?? [];
    ids.push(assignment.counter_id);
    counterIdsByStaff.set(assignment.staff_id, ids);
  }

  return {
    service_groups: (groups.results ?? []).map((row) => ({ ...row, is_active: row.is_active === 1 })),
    services: (services.results ?? []).map((row) => ({ ...row, is_active: row.is_active === 1 })),
    counters: (counters.results ?? []).map((row) => ({
      ...row,
      is_active: row.is_active === 1,
      service_group_ids: groupIdsByCounter.get(row.id) ?? [],
    })),
    staff: (staff.results ?? []).map((row) => ({
      ...row,
      is_active: row.is_active === 1,
      counter_ids: counterIdsByStaff.get(row.id) ?? [],
    })),
  };
}

routes.get("/su/management", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB);
  if (denied) return denied;
  return noStore(await loadManagement(c.env.DB));
});

// ---------------------------------------------------------------------------
// Service Group management
// ---------------------------------------------------------------------------

routes.post("/su/service-groups", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");

  const displayName = textValue(body.display_name, 100);
  const prefix = typeof body.prefix === "string" ? body.prefix.trim().toUpperCase() : "";
  const slug = typeof body.slug === "string" ? toSlug(body.slug) : displayName ? toSlug(displayName) : "";
  const serviceGroupName = typeof body.service_group_name === "string"
    ? toInternalName(body.service_group_name)
    : toInternalName(slug.replace(/-/g, " "));
  const colorHex = typeof body.color_hex === "string" ? body.color_hex.trim().toUpperCase() : "#2563EB";
  const waitSla = body.wait_sla_minutes === undefined ? 10 : parsePositiveNumber(body.wait_sla_minutes, 1, 1440);

  if (!displayName) return error("A valid Service Group display name is required.");
  if (!/^[A-Z]{1,4}$/.test(prefix)) return error("Prefix must contain 1–4 uppercase letters.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) return error("A valid URL slug is required.");
  if (!/^[a-z0-9_]{1,80}$/.test(serviceGroupName)) return error("A valid internal Service Group name is required.");
  if (!/^#[0-9A-F]{6}$/.test(colorHex)) return error("Colour must be a six-digit HEX value, e.g. #2563EB.");
  if (waitSla === null) return error("wait_sla_minutes must be between 1 and 1440.");

  try {
    const result = await c.env.DB.prepare(`
      INSERT INTO Service_Group
        (prefix, service_group_name, display_name, slug, color_hex, wait_sla_minutes)
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id
    `).bind(prefix, serviceGroupName, displayName, slug, colorHex, waitSla).first<{ id: number }>();
    await publishQueueChange(c.env, "service_group.created");
    return noStore({ created: true, id: result?.id ?? null }, 201);
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.patch("/su/service-groups/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Service Group ID.");
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const current = await c.env.DB.prepare("SELECT * FROM Service_Group WHERE id = ?").bind(id).first<GroupRow>();
  if (!current) return error("Service Group not found.", 404);

  const displayName = body.display_name === undefined ? current.display_name : textValue(body.display_name, 100);
  const prefix = body.prefix === undefined ? current.prefix : typeof body.prefix === "string" ? body.prefix.trim().toUpperCase() : "";
  const slug = body.slug === undefined ? current.slug : typeof body.slug === "string" ? toSlug(body.slug) : "";
  const groupName = body.service_group_name === undefined ? current.service_group_name : typeof body.service_group_name === "string" ? toInternalName(body.service_group_name) : "";
  const colorHex = body.color_hex === undefined ? current.color_hex : typeof body.color_hex === "string" ? body.color_hex.trim().toUpperCase() : "";
  const waitSla = body.wait_sla_minutes === undefined ? current.wait_sla_minutes : parsePositiveNumber(body.wait_sla_minutes, 1, 1440);
  const active = body.is_active === undefined ? current.is_active as ActiveFlag : parseBoolean(body.is_active);

  if (!displayName) return error("A valid Service Group display name is required.");
  if (!/^[A-Z]{1,4}$/.test(prefix)) return error("Prefix must contain 1–4 uppercase letters.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) return error("A valid URL slug is required.");
  if (!/^[a-z0-9_]{1,80}$/.test(groupName)) return error("A valid internal Service Group name is required.");
  if (!/^#[0-9A-F]{6}$/.test(colorHex)) return error("Colour must be a six-digit HEX value.");
  if (waitSla === null) return error("wait_sla_minutes must be between 1 and 1440.");
  if (active === null) return error("is_active must be a boolean.");

  if (active === 0 && current.is_active === 1 && await hasActiveQueues(c.env.DB, "service_group", id)) {
    return error("Cannot deactivate a Service Group while it has active queues today.", 409);
  }
  if (prefix !== current.prefix) {
    const date = await getTodayBusinessDate(c.env.DB);
    const usedToday = await c.env.DB.prepare(`
      SELECT 1 AS found
      FROM Queue q
      JOIN Service issued_service ON issued_service.id = q.issued_service_id
      WHERE issued_service.service_group_id = ?
        AND q.queue_date = ?
      LIMIT 1
    `).bind(id, date).first<{ found: number }>();
    if (usedToday) return error("Cannot change the prefix after this Service Group has issued queues today.", 409);
  }

  try {
    await c.env.DB.prepare(`
      UPDATE Service_Group
      SET prefix = ?, service_group_name = ?, display_name = ?, slug = ?,
          color_hex = ?, wait_sla_minutes = ?, is_active = ?
      WHERE id = ?
    `).bind(prefix, groupName, displayName, slug, colorHex, waitSla, active, id).run();
    await publishQueueChange(c.env, "service_group.updated");
    return noStore({ updated: true, id });
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.delete("/su/service-groups/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Service Group ID.");
  const exists = await c.env.DB.prepare("SELECT id, is_active FROM Service_Group WHERE id = ?").bind(id).first<{ id: number; is_active: number }>();
  if (!exists) return error("Service Group not found.", 404);
  if (await hasActiveQueues(c.env.DB, "service_group", id)) return error("Cannot deactivate a Service Group while it has active queues today.", 409);
  await c.env.DB.prepare("UPDATE Service_Group SET is_active = 0 WHERE id = ?").bind(id).run();
  await publishQueueChange(c.env, "service_group.deactivated");
  return noStore({ deactivated: true, id });
});

// ---------------------------------------------------------------------------
// Service management
// ---------------------------------------------------------------------------

routes.post("/su/services", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const displayName = textValue(body.display_name, 100);
  const serviceGroupId = parsePositiveNumber(body.service_group_id, 1, Number.MAX_SAFE_INTEGER);
  const serviceName = typeof body.service_name === "string" ? toInternalName(body.service_name) : displayName ? toInternalName(displayName) : "";
  if (!displayName) return error("A valid Service display name is required.");
  if (!/^[a-z0-9_]{1,80}$/.test(serviceName)) return error("A valid internal Service name is required.");
  if (!serviceGroupId) return error("A valid Service Group must be selected.");
  const group = await c.env.DB.prepare("SELECT id FROM Service_Group WHERE id = ? AND is_active = 1")
    .bind(serviceGroupId).first<{ id: number }>();
  if (!group) return error("The selected Service Group is unavailable.", 404);
  try {
    const result = await c.env.DB.prepare(`
      INSERT INTO Service (service_name, display_name, service_group_id)
      VALUES (?, ?, ?) RETURNING id
    `).bind(serviceName, displayName, serviceGroupId).first<{ id: number }>();
    await publishQueueChange(c.env, "service.created");
    return noStore({ created: true, id: result?.id ?? null }, 201);
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.patch("/su/services/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Service ID.");
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const current = await c.env.DB.prepare("SELECT * FROM Service WHERE id = ?").bind(id)
    .first<{ id: number; service_name: string; display_name: string; service_group_id: number; is_active: number }>();
  if (!current) return error("Service not found.", 404);

  const displayName = body.display_name === undefined ? current.display_name : textValue(body.display_name, 100);
  const serviceName = body.service_name === undefined
    ? current.service_name
    : typeof body.service_name === "string" ? toInternalName(body.service_name) : "";
  const serviceGroupId = body.service_group_id === undefined
    ? current.service_group_id
    : parsePositiveNumber(body.service_group_id, 1, Number.MAX_SAFE_INTEGER);
  const active = body.is_active === undefined ? current.is_active as ActiveFlag : parseBoolean(body.is_active);

  if (!displayName) return error("A valid Service display name is required.");
  if (!/^[a-z0-9_]{1,80}$/.test(serviceName)) return error("A valid internal Service name is required.");
  if (!serviceGroupId) return error("A valid Service Group must be selected.");
  if (active === null) return error("is_active must be a boolean.");
  const group = await c.env.DB.prepare("SELECT id FROM Service_Group WHERE id = ? AND is_active = 1")
    .bind(serviceGroupId).first<{ id: number }>();
  if (!group) return error("The selected Service Group is unavailable.", 404);
  if (serviceGroupId !== current.service_group_id) {
    const references = await c.env.DB.prepare(`
      SELECT 1 AS found FROM Queue
      WHERE issued_service_id = ? OR current_service_id = ? LIMIT 1
    `).bind(id, id).first<{ found: number }>();
    if (references) return error("Cannot move a Service to another Service Group after it has been used by a queue. Deactivate it and create a new Service instead.", 409);
  }
  if (active === 0 && current.is_active === 1 && await hasActiveQueues(c.env.DB, "service", id)) {
    return error("Cannot deactivate a Service while it has active queues today.", 409);
  }

  try {
    await c.env.DB.prepare(`
      UPDATE Service SET service_name = ?, display_name = ?, service_group_id = ?, is_active = ?
      WHERE id = ?
    `).bind(serviceName, displayName, serviceGroupId, active, id).run();
    await publishQueueChange(c.env, "service.updated");
    return noStore({ updated: true, id });
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.delete("/su/services/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Service ID.");
  const exists = await c.env.DB.prepare("SELECT id FROM Service WHERE id = ?").bind(id).first<{ id: number }>();
  if (!exists) return error("Service not found.", 404);
  if (await hasActiveQueues(c.env.DB, "service", id)) return error("Cannot deactivate a Service while it has active queues today.", 409);
  await c.env.DB.prepare("UPDATE Service SET is_active = 0 WHERE id = ?").bind(id).run();
  await publishQueueChange(c.env, "service.deactivated");
  return noStore({ deactivated: true, id });
});

// ---------------------------------------------------------------------------
// Counter management and Service Group assignments
// ---------------------------------------------------------------------------

routes.post("/su/counters", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const counterName = textValue(body.counter_name, 80);
  const displayName = textValue(body.display_name, 80);
  const groupIds = parseIdArray(body.service_group_ids, 50);
  if (!counterName || !displayName) return error("Counter name and display name are required.");
  if (!groupIds || groupIds.length === 0) return error("Assign at least one Service Group to the Counter.");
  if (!(await validateActiveIds(c.env.DB, "Service_Group", groupIds))) return error("One or more Service Groups are invalid or inactive.", 422);

  const statements = [c.env.DB.prepare(
    "INSERT INTO Counter (counter_name, display_name) VALUES (?, ?)",
  ).bind(counterName, displayName)];
  for (const groupId of groupIds) {
    statements.push(c.env.DB.prepare(`
      INSERT INTO Counter_Service_Group (counter_id, service_group_id)
      SELECT id, ? FROM Counter WHERE counter_name = ?
    `).bind(groupId, counterName));
  }
  try {
    const results = await c.env.DB.batch(statements);
    const id = Number(results[0]?.meta.last_row_id ?? 0);
    await publishQueueChange(c.env, "counter.created");
    return noStore({ created: true, id, service_group_ids: groupIds }, 201);
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.patch("/su/counters/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Counter ID.");
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const current = await c.env.DB.prepare("SELECT * FROM Counter WHERE id = ?").bind(id)
    .first<CounterRow>();
  if (!current) return error("Counter not found.", 404);

  const counterName = body.counter_name === undefined ? current.counter_name : textValue(body.counter_name, 80);
  const displayName = body.display_name === undefined ? current.display_name : textValue(body.display_name, 80);
  const active = body.is_active === undefined ? current.is_active as ActiveFlag : parseBoolean(body.is_active);
  const groupIds = body.service_group_ids === undefined ? null : parseIdArray(body.service_group_ids, 50);
  if (!counterName || !displayName) return error("Counter name and display name are required.");
  if (active === null) return error("is_active must be a boolean.");
  if (body.service_group_ids !== undefined && groupIds === null) return error("service_group_ids must be an array of unique positive IDs.");
  if (groupIds && groupIds.length === 0) return error("Assign at least one Service Group to the Counter.");
  if (groupIds && !(await validateActiveIds(c.env.DB, "Service_Group", groupIds))) return error("One or more Service Groups are invalid or inactive.", 422);
  if (active === 0 && current.is_active === 1 && await hasActiveQueues(c.env.DB, "counter", id)) {
    return error("Cannot deactivate a Counter while it has active queues assigned today.", 409);
  }

  if (groupIds) {
    const existingAssignments = await c.env.DB.prepare(
      "SELECT service_group_id FROM Counter_Service_Group WHERE counter_id = ?",
    ).bind(id).all<{ service_group_id: number }>();
    const nextSet = new Set(groupIds);
    const removed = (existingAssignments.results ?? []).map((row) => row.service_group_id).filter((groupId) => !nextSet.has(groupId));
    for (const groupId of removed) {
      const date = await getTodayBusinessDate(c.env.DB);
      const busy = await c.env.DB.prepare(`
        SELECT 1 AS found FROM Queue
        WHERE current_counter_id = ? AND current_service_group_id = ?
          AND queue_date = ? AND status IN (${ACTIVE_QUEUE_STATUSES}) LIMIT 1
      `).bind(id, groupId, date).first<{ found: number }>();
      if (busy) return error("Cannot remove a Service Group assignment while this Counter has active queues for that group.", 409);
    }
  }

  try {
    const statements = [c.env.DB.prepare(`
      UPDATE Counter SET counter_name = ?, display_name = ?, is_active = ? WHERE id = ?
    `).bind(counterName, displayName, active, id)];
    if (groupIds) {
      statements.push(c.env.DB.prepare("DELETE FROM Counter_Service_Group WHERE counter_id = ?").bind(id));
      for (const groupId of groupIds) {
        statements.push(c.env.DB.prepare(
          "INSERT INTO Counter_Service_Group (counter_id, service_group_id) VALUES (?, ?)",
        ).bind(id, groupId));
      }
    }
    await c.env.DB.batch(statements);
    await publishQueueChange(c.env, "counter.updated");
    return noStore({ updated: true, id, service_group_ids: groupIds ?? undefined });
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.delete("/su/counters/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Counter ID.");
  const exists = await c.env.DB.prepare("SELECT id FROM Counter WHERE id = ?").bind(id).first<{ id: number }>();
  if (!exists) return error("Counter not found.", 404);
  if (await hasActiveQueues(c.env.DB, "counter", id)) return error("Cannot deactivate a Counter while it has active queues assigned today.", 409);
  await c.env.DB.prepare("UPDATE Counter SET is_active = 0 WHERE id = ?").bind(id).run();
  await publishQueueChange(c.env, "counter.deactivated");
  return noStore({ deactivated: true, id });
});

// ---------------------------------------------------------------------------
// Staff account management and counter assignments
// ---------------------------------------------------------------------------

function parseSurveyUrl(value: unknown): { valid: true; value: string | null } | { valid: false } {
  if (value === undefined || value === null || value === "") return { valid: true, value: null };
  if (typeof value !== "string" || value.length > 2048) return { valid: false };
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? { valid: true, value: url.toString() } : { valid: false };
  } catch {
    return { valid: false };
  }
}

routes.post("/su/staff", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const displayName = textValue(body.display_name, 100);
  const password = body.password;
  const counterIds = parseIdArray(body.counter_ids, 50);
  const parsedSurveyUrl = parseSurveyUrl(body.survey_url);
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) return error("Username must be 3–50 characters using letters, numbers, dots, underscores or hyphens.");
  if (!displayName) return error("A valid Staff display name is required.");
  if (typeof password !== "string" || Array.from(password).length < 12 || Array.from(password).length > 128 || new TextEncoder().encode(password).length > 512) {
    return error("Password must be 12–128 characters.");
  }
  if (!counterIds || counterIds.length === 0) return error("Assign at least one Counter to the Staff account.");
  if (!parsedSurveyUrl.valid) return error("survey_url must be a valid HTTPS URL or null.");
  if (!(await validateActiveIds(c.env.DB, "Counter", counterIds))) return error("One or more Counters are invalid or inactive.", 422);

  const passwordHash = await hashPassword(password);
  const statements = [c.env.DB.prepare(`
    INSERT INTO Staff (username, password_hash, display_name, role, survey_url, is_active)
    VALUES (?, ?, ?, 'staff', ?, 1)
  `).bind(username, passwordHash, displayName, parsedSurveyUrl.value)];
  for (const counterId of counterIds) {
    statements.push(c.env.DB.prepare(`
      INSERT INTO Staff_Counter (staff_id, counter_id)
      SELECT id, ? FROM Staff WHERE username = ?
    `).bind(counterId, username));
  }
  try {
    const results = await c.env.DB.batch(statements);
    const id = Number(results[0]?.meta.last_row_id ?? 0);
    return noStore({ created: true, id, username, counter_ids: counterIds }, 201);
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.patch("/su/staff/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Staff ID.");
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const current = await c.env.DB.prepare("SELECT * FROM Staff WHERE id = ?").bind(id)
    .first<{ id: number; username: string; password_hash: string | null; display_name: string; role: string; survey_url: string | null; is_active: number }>();
  if (!current) return error("Staff account not found.", 404);

  const username = body.username === undefined ? current.username : typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const displayName = body.display_name === undefined ? current.display_name : textValue(body.display_name, 100);
  const active = body.is_active === undefined ? current.is_active as ActiveFlag : parseBoolean(body.is_active);
  const parsedSurveyUrl = body.survey_url === undefined ? null : parseSurveyUrl(body.survey_url);
  const counterIds = body.counter_ids === undefined ? null : parseIdArray(body.counter_ids, 50);
  const passwordSupplied = body.password !== undefined;
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) return error("Username must be 3–50 characters using letters, numbers, dots, underscores or hyphens.");
  if (!displayName) return error("A valid Staff display name is required.");
  if (active === null) return error("is_active must be a boolean.");
  if (parsedSurveyUrl && !parsedSurveyUrl.valid) return error("survey_url must be a valid HTTPS URL or null.");
  if (body.counter_ids !== undefined && counterIds === null) return error("counter_ids must be an array of unique positive IDs.");
  if (counterIds && !(await validateActiveIds(c.env.DB, "Counter", counterIds))) return error("One or more Counters are invalid or inactive.", 422);

  let passwordHash = current.password_hash;
  if (passwordSupplied) {
    const password = body.password;
    if (typeof password !== "string" || Array.from(password).length < 12 || Array.from(password).length > 128 || new TextEncoder().encode(password).length > 512) {
      return error("Password must be 12–128 characters.");
    }
    passwordHash = await hashPassword(password);
  }

  const statements = [c.env.DB.prepare(`
    UPDATE Staff
    SET username = ?, display_name = ?, password_hash = ?, survey_url = ?, is_active = ?
    WHERE id = ?
  `).bind(username, displayName, passwordHash, parsedSurveyUrl === null ? current.survey_url : parsedSurveyUrl.value, active, id)];
  if (counterIds) {
    statements.push(c.env.DB.prepare("DELETE FROM Staff_Counter WHERE staff_id = ?").bind(id));
    for (const counterId of counterIds) {
      statements.push(c.env.DB.prepare(
        "INSERT INTO Staff_Counter (staff_id, counter_id) VALUES (?, ?)",
      ).bind(id, counterId));
    }
  }
  if (active === 0 || passwordSupplied) {
    statements.push(c.env.DB.prepare(`
      UPDATE Auth_Session SET revoked_at_ms = ?
      WHERE actor_type = 'staff' AND staff_id = ? AND revoked_at_ms IS NULL
    `).bind(Date.now(), id));
  }

  try {
    await c.env.DB.batch(statements);
    return noStore({ updated: true, id, username, is_active: active === 1, counter_ids: counterIds ?? undefined });
  } catch (cause) {
    if (isConstraintConflict(cause)) return error(conflictMessage(cause), 409);
    throw cause;
  }
});

routes.delete("/su/staff/:id", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const id = positiveInteger(c.req.param("id"));
  if (!id) return error("Invalid Staff ID.");
  const exists = await c.env.DB.prepare("SELECT id FROM Staff WHERE id = ?").bind(id).first<{ id: number }>();
  if (!exists) return error("Staff account not found.", 404);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE Staff SET is_active = 0 WHERE id = ?").bind(id),
    c.env.DB.prepare(`
      UPDATE Auth_Session SET revoked_at_ms = ?
      WHERE actor_type = 'staff' AND staff_id = ? AND revoked_at_ms IS NULL
    `).bind(now, id),
  ]);
  return noStore({ deactivated: true, id });
});

// ---------------------------------------------------------------------------
// Application settings
// ---------------------------------------------------------------------------

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseSettingArray(value: string, fallback: string[]): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function validateSetting(key: string, value: unknown): string | undefined {
  if (key === "app.timezone") {
    if (typeof value !== "string" || value.length > 100 || !isValidTimeZone(value)) return undefined;
    return value;
  }
  if (key === "queue.registration_enabled") {
    return typeof value === "boolean" ? String(value) : undefined;
  }
  if (key === "queue.number_padding") {
    const parsed = parsePositiveNumber(value, 1, 6);
    return parsed === null ? undefined : String(parsed);
  }
  if (key === "queue.operating_hours_enabled") {
    return typeof value === "boolean" ? String(value) : undefined;
  }
  if (key === "queue.open_time" || key === "queue.close_time") {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;
  }
  if (key === "queue.operating_days") {
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    if (!Array.isArray(value) || value.length > 7 || value.some((day) => typeof day !== "string" || !days.includes(day))) return undefined;
    if (new Set(value).size !== value.length) return undefined;
    return JSON.stringify(value);
  }
  if (key === "queue.closed_dates") {
    if (!Array.isArray(value) || value.length > 366 || value.some((date) => typeof date !== "string" || !isCalendarDate(date))) return undefined;
    if (new Set(value).size !== value.length) return undefined;
    return JSON.stringify(value);
  }
  if (key === "branding.logo_key" || key === "notifications.chime_key") {
    if (value === null) return "";
    if (typeof value !== "string") return undefined;
    const url = value.trim();
    if (url.length === 0) return "";
    const kind = key === "branding.logo_key" ? "logo" : "chime";
    return isValidPublicAssetUrl(url, kind) ? url : undefined;
  }
  const maxLength = key === "branding.description" || key === "branding.footer_text" ? 500 : 120;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text.length > maxLength) return undefined;
  if (key === "branding.organisation_name" && text.length === 0) return undefined;
  return text;
}

routes.get("/su/settings", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB);
  if (denied) return denied;
  const keys = Object.keys(SETTING_DEFAULTS);
  const placeholders = keys.map(() => "?").join(",");
  const result = await c.env.DB.prepare(`
    SELECT config_key, config_value FROM Config_File WHERE config_key IN (${placeholders})
  `).bind(...keys).all<{ config_key: string; config_value: string | null }>();
  const values = { ...SETTING_DEFAULTS };
  for (const row of result.results ?? []) values[row.config_key] = row.config_value ?? "";
  return noStore({
    settings: {
      "app.timezone": values["app.timezone"],
      "queue.registration_enabled": values["queue.registration_enabled"].toLowerCase() === "true",
      "queue.number_padding": Number(values["queue.number_padding"]),
      "queue.operating_hours_enabled": values["queue.operating_hours_enabled"].toLowerCase() === "true",
      "queue.open_time": values["queue.open_time"],
      "queue.close_time": values["queue.close_time"],
      "queue.operating_days": parseSettingArray(values["queue.operating_days"], ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
      "queue.closed_dates": parseSettingArray(values["queue.closed_dates"], []),
      "branding.organisation_name": values["branding.organisation_name"],
      "branding.logo_key": values["branding.logo_key"],
      "branding.heading": values["branding.heading"],
      "branding.description": values["branding.description"],
      "branding.footer_text": values["branding.footer_text"],
      "notifications.chime_key": values["notifications.chime_key"],
    },
  });
});

routes.patch("/su/settings", async (c) => {
  const denied = await adminGuard(c.req.raw, c.env.DB, true);
  if (denied) return denied;
  const body = await readJson(c.req.raw);
  if (!body) return error("A valid JSON request body is required.");
  const input = body.settings;
  if (input === null || typeof input !== "object" || Array.isArray(input)) return error("settings must be a JSON object.");
  const settings = input as Record<string, unknown>;
  const allowed = new Set(Object.keys(SETTING_DEFAULTS));
  const entries = Object.entries(settings);
  if (entries.length === 0) return error("At least one setting must be supplied.");
  if (entries.some(([key]) => !allowed.has(key))) return error("One or more settings are not editable through this endpoint.");

  const scheduleKeys = new Set(["queue.open_time", "queue.close_time"]);
  if (entries.some(([key]) => scheduleKeys.has(key))) {
    const currentSchedule = await c.env.DB.prepare(`
      SELECT config_key, config_value FROM Config_File
      WHERE config_key IN ('queue.open_time', 'queue.close_time')
    `).all<{ config_key: string; config_value: string | null }>();
    const schedule = new Map<string, string>([
      ["queue.open_time", SETTING_DEFAULTS["queue.open_time"]],
      ["queue.close_time", SETTING_DEFAULTS["queue.close_time"]],
    ]);
    for (const row of currentSchedule.results ?? []) schedule.set(row.config_key, row.config_value ?? "");
    for (const [key, value] of entries) if (scheduleKeys.has(key) && typeof value === "string") schedule.set(key, value);
    if ((schedule.get("queue.close_time") ?? "") <= (schedule.get("queue.open_time") ?? "")) {
      return error("queue.close_time must be later than queue.open_time. Overnight schedules are not supported yet.");
    }
  }

  const values: Array<[string, string]> = [];
  for (const [key, rawValue] of entries) {
    const value = validateSetting(key, rawValue);
    if (value === undefined) return error(`Invalid value for setting '${key}'.`);
    values.push([key, value]);
  }
  const now = new Date().toISOString();
  const statements = values.map(([key, value]) => c.env.DB.prepare(`
    INSERT INTO Config_File (config_key, config_value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(config_key) DO UPDATE SET
      config_value = excluded.config_value,
      updated_at = excluded.updated_at
  `).bind(key, value, now));
  await c.env.DB.batch(statements);
  await publishQueueChange(c.env, "settings.updated");
  return noStore({ updated: true, keys: values.map(([key]) => key) });
});

export default routes;
