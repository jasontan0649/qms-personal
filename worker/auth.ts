import { Hono } from "hono";

export type AuthBindings = {
  DB: D1Database;
  LIVE_HUB: DurableObjectNamespace;
  AUTH_RATE_LIMITER: RateLimit;
  SUPER_ADMIN_SETUP_KEY?: string;
};

export type AuthEnv = { Bindings: AuthBindings };
type ActorType = "staff" | "super_admin";

type AccountRow = {
  id: number;
  username: string;
  password_hash: string | null;
  display_name: string;
  role?: string;
  is_active: number;
};

type SessionRow = {
  session_id: number;
  actor_id: number;
  username: string;
  display_name: string;
  role?: string;
  last_seen_at_ms: number;
  expires_at_ms: number;
};

const routes = new Hono<AuthEnv>();
const encoder = new TextEncoder();
const PASSWORD_SCHEME = "pbkdf2-sha256";
const PASSWORD_ITERATIONS = 600_000;
const PASSWORD_DERIVED_BITS = 256;
const SESSION_TOKEN_BYTES = 32;
const STAFF_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;
const SUPER_ADMIN_SESSION_MAX_AGE_MS = 4 * 60 * 60 * 1000;
const STAFF_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const SUPER_ADMIN_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_FAILURE_LIMIT = 5;
const MAX_AUTH_BODY_BYTES = 8 * 1024;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const LOGIN_ATTEMPT_RETENTION_MS = 24 * 60 * 60 * 1000;
const DUMMY_PASSWORD_HASH =
  "pbkdf2-sha256$600000$00112233445566778899aabbccddeeff$0000000000000000000000000000000000000000000000000000000000000000";

export type AuthenticatedActor = {
  actorType: ActorType;
  actorId: number;
  username: string;
  displayName: string;
  role: string;
  sessionId: number;
};

function jsonError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function noStoreJson(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return null;

  const declaredLength = request.headers.get("Content-Length");
  if (declaredLength && Number(declaredLength) > MAX_AUTH_BODY_BYTES) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_AUTH_BODY_BYTES) {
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

    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload));
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? body as Record<string, unknown>
      : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function requireSameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function normaliseUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const username = value.trim().toLowerCase();
  if (username.length < 3 || username.length > 50) return null;
  return /^[a-z0-9._-]+$/.test(username) ? username : null;
}

function normaliseDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const displayName = value.trim();
  return displayName.length >= 1 && displayName.length <= 100 ? displayName : null;
}

function validPasswordForSetup(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const characters = Array.from(value).length;
  return characters >= 12 && characters <= 128 && encoder.encode(value).byteLength <= 512;
}

function validPasswordForLogin(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && encoder.encode(value).byteLength <= 512;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function derivePasswordBits(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  // Web Crypto's current TypeScript definitions require an ArrayBuffer-backed
  // BufferSource. Copy the supplied bytes into an owned ArrayBuffer so this
  // remains compatible with newer TypeScript DOM library definitions.
  const saltBuffer: ArrayBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);

  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBuffer, iterations },
    passwordKey,
    PASSWORD_DERIVED_BITS,
  );

  return new Uint8Array(derived);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePasswordBits(password, salt, PASSWORD_ITERATIONS);
  return `${PASSWORD_SCHEME}$${PASSWORD_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

async function verifyPassword(password: string, encodedHash: string | null): Promise<boolean> {
  const candidate = encodedHash ?? DUMMY_PASSWORD_HASH;
  const parts = candidate.split("$");
  const iterations = Number(parts[1]);
  const salt = parts[2] ? hexToBytes(parts[2]) : null;
  const expected = parts[3] ? hexToBytes(parts[3]) : null;

  if (
    parts.length !== 4 ||
    parts[0] !== PASSWORD_SCHEME ||
    iterations !== PASSWORD_ITERATIONS ||
    !salt || salt.length !== 16 ||
    !expected || expected.length !== 32
  ) {
    // Unknown or legacy hashes receive the same expensive dummy verification.
    return verifyPassword(password, DUMMY_PASSWORD_HASH);
  }

  const actual = await derivePasswordBits(password, salt, iterations);
  return constantTimeEqual(actual, expected) && encodedHash !== null;
}

function randomSessionToken(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(SESSION_TOKEN_BYTES)));
}

function cookieName(actorType: ActorType, secure: boolean): string {
  const suffix = actorType === "staff" ? "staff" : "su";
  return secure ? `__Host-qms_${suffix}` : `qms_${suffix}`;
}

function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

function readCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key === name) return part.slice(separator + 1).trim();
  }
  return null;
}

function getSessionCookie(request: Request, actorType: ActorType): string | null {
  const secure = isSecureRequest(request);
  const name = cookieName(actorType, secure);
  const token = readCookie(request, name);
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null;
}

function setSessionCookie(responseHeaders: Headers, request: Request, actorType: ActorType, token: string, maxAgeMs: number): void {
  const secure = isSecureRequest(request);
  const name = cookieName(actorType, secure);
  const attributes = [
    `${name}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (secure) attributes.push("Secure");
  responseHeaders.append("Set-Cookie", attributes.join("; "));
}

function clearSessionCookie(responseHeaders: Headers, request: Request, actorType: ActorType): void {
  const secure = isSecureRequest(request);
  const name = cookieName(actorType, secure);
  const attributes = [
    `${name}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (secure) attributes.push("Secure");
  responseHeaders.append("Set-Cookie", attributes.join("; "));
}

async function createSession(
  db: D1Database,
  actorType: ActorType,
  actorId: number,
): Promise<{ token: string; maxAgeMs: number }> {
  const token = randomSessionToken();
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const maxAgeMs = actorType === "staff" ? STAFF_SESSION_MAX_AGE_MS : SUPER_ADMIN_SESSION_MAX_AGE_MS;

  await db.batch([
    db.prepare(`
      DELETE FROM Auth_Session
      WHERE expires_at_ms <= ?
         OR (revoked_at_ms IS NOT NULL AND revoked_at_ms <= ?)
    `).bind(now, now - LOGIN_ATTEMPT_RETENTION_MS),
    db.prepare(`
      INSERT INTO Auth_Session (
        token_hash, actor_type, staff_id, super_admin_id,
        created_at_ms, last_seen_at_ms, expires_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      tokenHash,
      actorType,
      actorType === "staff" ? actorId : null,
      actorType === "super_admin" ? actorId : null,
      now,
      now,
      now + maxAgeMs,
    ),
  ]);

  return { token, maxAgeMs };
}

async function isLoginBlocked(
  db: D1Database,
  usernameHash: string,
  now: number,
): Promise<boolean> {
  const result = await db.prepare(`
    SELECT 1 AS blocked
    FROM Auth_Login_Attempt
    WHERE username_hash = ?
      AND locked_until_ms IS NOT NULL
      AND locked_until_ms > ?
    LIMIT 1
  `).bind(usernameHash, now).first<{ blocked: number }>();

  return result?.blocked === 1;
}

async function recordFailedLogin(
  db: D1Database,
  usernameHash: string,
  now: number,
): Promise<void> {
  const upsert = `
    INSERT INTO Auth_Login_Attempt (
      username_hash, failed_attempts,
      window_started_at_ms, locked_until_ms, updated_at_ms
    ) VALUES (?, 1, ?, NULL, ?)
    ON CONFLICT(username_hash) DO UPDATE SET
      failed_attempts = CASE
        WHEN excluded.updated_at_ms - Auth_Login_Attempt.window_started_at_ms >= ? THEN 1
        ELSE Auth_Login_Attempt.failed_attempts + 1
      END,
      window_started_at_ms = CASE
        WHEN excluded.updated_at_ms - Auth_Login_Attempt.window_started_at_ms >= ? THEN excluded.updated_at_ms
        ELSE Auth_Login_Attempt.window_started_at_ms
      END,
      locked_until_ms = CASE
        WHEN (
          CASE
            WHEN excluded.updated_at_ms - Auth_Login_Attempt.window_started_at_ms >= ? THEN 1
            ELSE Auth_Login_Attempt.failed_attempts + 1
          END
        ) >= ? THEN excluded.updated_at_ms + ?
        ELSE NULL
      END,
      updated_at_ms = excluded.updated_at_ms
  `;

  await db.batch([
    db.prepare(upsert).bind(usernameHash, now, now, LOGIN_WINDOW_MS, LOGIN_WINDOW_MS, LOGIN_WINDOW_MS, ACCOUNT_FAILURE_LIMIT, LOGIN_LOCK_MS),
    db.prepare("DELETE FROM Auth_Login_Attempt WHERE updated_at_ms < ?").bind(now - LOGIN_ATTEMPT_RETENTION_MS),
  ]);
}

async function clearAccountFailures(db: D1Database, accountKeyHash: string): Promise<void> {
  await db.prepare("DELETE FROM Auth_Login_Attempt WHERE username_hash = ?")
    .bind(accountKeyHash)
    .run();
}

function getClientIpKey(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || "local-development";
  return ip.slice(0, 128);
}

export async function getAuthenticatedActor(
  request: Request,
  db: D1Database,
  actorType: ActorType,
): Promise<AuthenticatedActor | null> {
  const token = getSessionCookie(request, actorType);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const idleTimeout = actorType === "staff" ? STAFF_IDLE_TIMEOUT_MS : SUPER_ADMIN_IDLE_TIMEOUT_MS;
  const idleCutoff = now - idleTimeout;

  let row: SessionRow | null;
  if (actorType === "staff") {
    row = await db.prepare(`
      SELECT
        session.id AS session_id,
        staff.id AS actor_id,
        staff.username,
        staff.display_name,
        staff.role,
        session.last_seen_at_ms,
        session.expires_at_ms
      FROM Auth_Session session
      JOIN Staff staff ON staff.id = session.staff_id
      WHERE session.token_hash = ?
        AND session.actor_type = 'staff'
        AND session.revoked_at_ms IS NULL
        AND session.expires_at_ms > ?
        AND session.last_seen_at_ms > ?
        AND staff.is_active = 1
    `).bind(tokenHash, now, idleCutoff).first<SessionRow>();
  } else {
    row = await db.prepare(`
      SELECT
        session.id AS session_id,
        admin.id AS actor_id,
        admin.username,
        admin.display_name,
        'super_admin' AS role,
        session.last_seen_at_ms,
        session.expires_at_ms
      FROM Auth_Session session
      JOIN Super_Admin admin ON admin.id = session.super_admin_id
      WHERE session.token_hash = ?
        AND session.actor_type = 'super_admin'
        AND session.revoked_at_ms IS NULL
        AND session.expires_at_ms > ?
        AND session.last_seen_at_ms > ?
        AND admin.is_active = 1
    `).bind(tokenHash, now, idleCutoff).first<SessionRow>();
  }

  if (!row) return null;

  if (now - row.last_seen_at_ms >= SESSION_TOUCH_INTERVAL_MS) {
    await db.prepare(`
      UPDATE Auth_Session
      SET last_seen_at_ms = ?
      WHERE id = ? AND revoked_at_ms IS NULL AND expires_at_ms > ?
    `).bind(now, row.session_id, now).run();
  }

  return {
    actorType,
    actorId: row.actor_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role ?? actorType,
    sessionId: row.session_id,
  };
}

async function revokeCurrentSession(request: Request, db: D1Database, actorType: ActorType): Promise<void> {
  const token = getSessionCookie(request, actorType);
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  await db.prepare(`
    UPDATE Auth_Session
    SET revoked_at_ms = ?
    WHERE token_hash = ? AND actor_type = ? AND revoked_at_ms IS NULL
  `).bind(now, tokenHash, actorType).run();
}

async function loadStaffCounters(db: D1Database, staffId: number): Promise<Array<{ id: number; display_name: string }>> {
  const result = await db.prepare(`
    SELECT counter.id, counter.display_name
    FROM Staff_Counter assignment
    JOIN Counter counter ON counter.id = assignment.counter_id
    WHERE assignment.staff_id = ? AND counter.is_active = 1
    ORDER BY counter.display_name
  `).bind(staffId).all<{ id: number; display_name: string }>();
  return result.results ?? [];
}

async function handleLogin(
  body: Record<string, unknown>,
  db: D1Database,
  actorType: ActorType,
): Promise<{ account: AccountRow | null; token: string; maxAgeMs: number } | null> {
  const username = normaliseUsername(body.username);
  const password = body.password;
  if (!username || !validPasswordForLogin(password)) return null;

  const accountKeyHash = await sha256Hex(`${actorType}:account:${username}`);
  const now = Date.now();

  if (await isLoginBlocked(db, accountKeyHash, now)) {
    return { account: null, token: "", maxAgeMs: 0 };
  }

  const account = actorType === "staff"
    ? await db.prepare(`
        SELECT id, username, password_hash, display_name, role, is_active
        FROM Staff WHERE username = ?
      `).bind(username).first<AccountRow>()
    : await db.prepare(`
        SELECT id, username, password_hash, display_name, is_active
        FROM Super_Admin WHERE username = ?
      `).bind(username).first<AccountRow>();

  const active = account?.is_active === 1 && (actorType !== "staff" || account.role === "staff" || account.role === "qag");
  const passwordValid = await verifyPassword(password, active ? account?.password_hash ?? null : null);

  if (!account || !active || !passwordValid) {
    await recordFailedLogin(db, accountKeyHash, now);
    return { account: null, token: "", maxAgeMs: 0 };
  }

  await clearAccountFailures(db, accountKeyHash);
  const session = await createSession(db, actorType, account.id);
  return { account, token: session.token, maxAgeMs: session.maxAgeMs };
}

routes.post("/staff/login", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return jsonError("Invalid request origin.", 403);

  const ipLimit = await c.env.AUTH_RATE_LIMITER.limit({ key: `staff:${getClientIpKey(c.req.raw)}` });
  if (!ipLimit.success) return jsonError("Too many login attempts. Try again later.", 429);

  const body = await readBody(c.req.raw);
  if (!body) return jsonError("A valid JSON request body is required.");

  const result = await handleLogin(body, c.env.DB, "staff");
  if (!result) return jsonError("Username and password are required.");
  if (!result.account) {
    const accountKeyHash = await sha256Hex(`staff:account:${normaliseUsername(body.username) ?? "invalid"}`);
    const locked = await isLoginBlocked(c.env.DB, accountKeyHash, Date.now());
    return jsonError(locked ? "Too many login attempts. Try again later." : "Invalid username or password.", locked ? 429 : 401);
  }

  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json" });
  setSessionCookie(headers, c.req.raw, "staff", result.token, result.maxAgeMs);
  const counters = await loadStaffCounters(c.env.DB, result.account.id);
  return new Response(JSON.stringify({
    authenticated: true,
    user: {
      id: result.account.id,
      username: result.account.username,
      display_name: result.account.display_name,
      role: result.account.role ?? "staff",
      counters,
    },
  }), { status: 200, headers });
});

routes.post("/staff/logout", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return jsonError("Invalid request origin.", 403);
  await revokeCurrentSession(c.req.raw, c.env.DB, "staff");
  const headers = new Headers({ "Cache-Control": "no-store" });
  clearSessionCookie(headers, c.req.raw, "staff");
  return new Response(null, { status: 204, headers });
});

routes.get("/staff/me", async (c) => {
  const actor = await getAuthenticatedActor(c.req.raw, c.env.DB, "staff");
  if (!actor) return jsonError("Authentication required.", 401);
  const counters = await loadStaffCounters(c.env.DB, actor.actorId);
  return noStoreJson({
    authenticated: true,
    user: {
      id: actor.actorId,
      username: actor.username,
      display_name: actor.displayName,
      role: actor.role,
      counters,
    },
  });
});

routes.get("/su/setup-status", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS total FROM Super_Admin")
    .first<{ total: number }>();
  return noStoreJson({ setup_required: (row?.total ?? 0) === 0 });
});

routes.post("/su/setup", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return jsonError("Invalid request origin.", 403);

  const ipLimit = await c.env.AUTH_RATE_LIMITER.limit({ key: `setup:${getClientIpKey(c.req.raw)}` });
  if (!ipLimit.success) return jsonError("Too many setup attempts. Try again later.", 429);

  const body = await readBody(c.req.raw);
  if (!body) return jsonError("A valid JSON request body is required.");

  const existing = await c.env.DB.prepare("SELECT COUNT(*) AS total FROM Super_Admin")
    .first<{ total: number }>();
  if ((existing?.total ?? 0) > 0) return jsonError("Initial setup has already been completed.", 409);

  const setupKey = c.req.header("X-Setup-Key") ?? "";
  const configuredKey = c.env.SUPER_ADMIN_SETUP_KEY ?? "";
  if (!configuredKey) return jsonError("Super Admin setup is not enabled on this environment.", 503);
  if (!constantTimeEqual(encoder.encode(setupKey), encoder.encode(configuredKey))) {
    return jsonError("Invalid setup credentials.", 403);
  }

  const username = normaliseUsername(body.username);
  const displayName = normaliseDisplayName(body.display_name);
  const password = body.password;
  if (!username) return jsonError("Username must be 3-50 characters using letters, numbers, dots, underscores or hyphens.");
  if (!displayName) return jsonError("A valid display name is required.");
  if (!validPasswordForSetup(password)) return jsonError("Password must be 12-128 characters.");

  const passwordHash = await hashPassword(password);
  const created = await c.env.DB.prepare(`
    INSERT INTO Super_Admin (username, password_hash, display_name)
    SELECT ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM Super_Admin)
  `).bind(username, passwordHash, displayName).run();

  if ((created.meta.changes ?? 0) !== 1) {
    return jsonError("Initial setup has already been completed.", 409);
  }

  return noStoreJson({
    created: true,
    message: "Super Admin account created. You can now sign in.",
  }, 201);
});

routes.post("/su/login", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return jsonError("Invalid request origin.", 403);

  const ipLimit = await c.env.AUTH_RATE_LIMITER.limit({ key: `super_admin:${getClientIpKey(c.req.raw)}` });
  if (!ipLimit.success) return jsonError("Too many login attempts. Try again later.", 429);

  const body = await readBody(c.req.raw);
  if (!body) return jsonError("A valid JSON request body is required.");

  const result = await handleLogin(body, c.env.DB, "super_admin");
  if (!result) return jsonError("Username and password are required.");
  if (!result.account) {
    const accountKeyHash = await sha256Hex(`super_admin:account:${normaliseUsername(body.username) ?? "invalid"}`);
    const locked = await isLoginBlocked(c.env.DB, accountKeyHash, Date.now());
    return jsonError(locked ? "Too many login attempts. Try again later." : "Invalid username or password.", locked ? 429 : 401);
  }

  const headers = new Headers({ "Cache-Control": "no-store" });
  setSessionCookie(headers, c.req.raw, "super_admin", result.token, result.maxAgeMs);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify({
    authenticated: true,
    user: {
      id: result.account.id,
      username: result.account.username,
      display_name: result.account.display_name,
      role: "super_admin",
    },
  }), { status: 200, headers });
});

routes.post("/su/logout", async (c) => {
  if (!requireSameOrigin(c.req.raw)) return jsonError("Invalid request origin.", 403);
  await revokeCurrentSession(c.req.raw, c.env.DB, "super_admin");
  const headers = new Headers({ "Cache-Control": "no-store" });
  clearSessionCookie(headers, c.req.raw, "super_admin");
  return new Response(null, { status: 204, headers });
});

routes.get("/su/me", async (c) => {
  const actor = await getAuthenticatedActor(c.req.raw, c.env.DB, "super_admin");
  if (!actor) return jsonError("Authentication required.", 401);
  return noStoreJson({
    authenticated: true,
    user: {
      id: actor.actorId,
      username: actor.username,
      display_name: actor.displayName,
      role: "super_admin",
    },
  });
});

export default routes;
