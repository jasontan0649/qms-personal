# QMS Personal — Backend API Specification

**Version:** 1.2
**Scope:** Phase 1 public, authentication and Staff operations APIs
**Runtime:** Cloudflare Workers + Hono
**Database:** Cloudflare D1
**Real-time:** Durable Objects WebSocket notifications

This document describes the implemented public, Staff authentication, Super Admin authentication and Staff queue-operation APIs. Super Admin management CRUD and application settings remain the next implementation tranche.

## 1. Conventions

- API base path: `/api`
- Request and response bodies use JSON.
- Timestamps are ISO 8601 UTC strings.
- `queue_date` is a date (`YYYY-MM-DD`) calculated using the configured IANA application timezone.
- Public queue references are 64-character lowercase hexadecimal values generated with `crypto.getRandomValues`.
- Student email addresses are trimmed and stored in lowercase.
- Queue numbers are unique across the organisation for one business date. Prefixes are unique per Service Group, and the numeric sequence is maintained per Service Group and business date.
- Completed queues are not available through the tracking API.
- Public dashboard and WebSocket payloads never include student IDs, email addresses, names, internal queue IDs, or `public_ref` values.

## 2. Implemented endpoints

### `GET /api/health`

Checks Worker execution and D1 connectivity.

**Response `200`:**
```json
{
  "status": "ok",
  "database": "connected"
}
```

### `GET /api/live`

WebSocket endpoint. Clients connect using `ws://` locally and `wss://` over HTTPS.

The Durable Object broadcasts only generic notifications, for example:

```json
{
  "type": "queue.changed",
  "action": "created",
  "occurred_at": "2026-12-16T02:00:00.000Z"
}
```

The event is a signal to refresh the relevant REST snapshot. It contains no queue or student identifier. The existing global hub is intentionally retained for Phase 1.

### `GET /api/public/bootstrap`

Returns active Service Groups and Services needed by the registration form, together with public organisation branding and optional asset URLs.

**Response `200`:**
```json
{
  "groups": [
    {
      "id": 1,
      "prefix": "A",
      "display_name": "General Enquiries",
      "slug": "general-enquiries",
      "color_hex": "#1546A0",
      "wait_sla_minutes": 10
    }
  ],
  "services": [
    {
      "id": 1,
      "display_name": "General Questions",
      "service_group_id": 1,
      "prefix": "A",
      "service_group_name": "General Enquiries"
    }
  ],
  "branding": {
    "organization_name": "Example Organisation",
    "heading": "Welcome",
    "description": "Select a service to get a queue number.",
    "footer_text": "",
    "logo_url": "https://example.edu.my/assets/logo.svg"
  },
  "notifications": {
    "chime_url": "https://example.edu.my/assets/queue-chime.mp3"
  }
}
```

`logo_url` and `chime_url` are `null` when their configured values are blank or invalid. The logo accepts public HTTPS URLs ending in `.svg`, `.png` or `.webp`; the notification chime accepts public HTTPS URLs ending in `.mp3`. URLs containing embedded credentials or fragments are rejected. Active Service Groups and active Services whose parent Service Group is active are returned.

### `GET /api/public/dashboard`

Returns the current business day's global public dashboard snapshot.

**Response `200`:**
```json
{
  "business_date": "2026-12-16",
  "timezone": "Asia/Kuala_Lumpur",
  "groups": [
    {
      "id": 1,
      "prefix": "A",
      "display_name": "General Enquiries",
      "slug": "general-enquiries",
      "color_hex": "#1546A0",
      "waiting_count": 8
    }
  ],
  "called": [
    {
      "queue_number": "A012",
      "status": "called",
      "priority_level": 0,
      "service_group_id": 1,
      "service_group_name": "General Enquiries",
      "service_group_slug": "general-enquiries",
      "prefix": "A",
      "color_hex": "#1546A0",
      "counter_name": "Counter 1"
    }
  ],
  "waiting": [],
  "generated_at": "2026-12-16T02:00:00.000Z"
}
```

`called` contains both `called` and `serving` queues. `waiting` contains `waiting` queues only. Both are scoped to the current business date. `groups[].waiting_count` counts only waiting queues.

The frontend is responsible for rendering the Service Group summary responsively (up to eight columns on desktop/tablet and four on mobile, with centred wrapping).

### `GET /api/public/dashboard/:serviceGroupSlug`

Returns the same dashboard structure filtered to one active Service Group. Only that group's summary and queue entries are returned.

Unknown or inactive slugs return `404`.

### `POST /api/public/queues`

Creates a queue.

**Request:**
```json
{
  "student_id": "123456789",
  "student_email": "student@example.com",
  "service_id": 1,
  "privacy_consent": true
}
```

Validation:
- Student ID is required (1–100 characters after trimming).
- A valid email address is required (maximum 254 characters).
- `service_id` must refer to an active Service under an active Service Group.
- `privacy_consent` must be `true`.
- Registration can be disabled through `Config_File` key `queue.registration_enabled`.

The Worker:
1. Reads `app.timezone` from `Config_File` (fallback: `Asia/Kuala_Lumpur`).
2. Calculates the business date in that timezone.
3. Atomically increments `Queue_Number_Sequence` for `(service_group_id, queue_date)` using one SQLite UPSERT with `RETURNING`.
4. Generates a random `public_ref`.
5. Inserts the queue and returns the tracking path.
6. Publishes a generic WSS notification.

**Response `201`:**
```json
{
  "public_ref": "64-character-lowercase-hex-reference",
  "tracking_path": "/queue/64-character-lowercase-hex-reference",
  "student_id": "123456789",
  "queue_number": "A001",
  "queue_date": "2026-12-16",
  "timezone": "Asia/Kuala_Lumpur",
  "status": "waiting",
  "created_at": "2026-12-16T02:00:00.000Z"
}
```

The sequence increment and queue insert execute in one D1 batch transaction. If the queue insert fails, the sequence increment rolls back with it. `UNIQUE(queue_date, queue_number)` remains the final database safeguard.

### `GET /api/public/queues/:publicRef`

Returns an individual student's queue page data.

**Response `200`:**
```json
{
  "student_id": "123456789",
  "queue_number": "A001",
  "queue_date": "2026-12-16",
  "status": "waiting",
  "display_status": "waiting",
  "service_name": "General Questions",
  "service_group": {
    "name": "General Enquiries",
    "slug": "general-enquiries",
    "prefix": "A",
    "color_hex": "#1546A0"
  },
  "counter_name": null,
  "queue_position": 3,
  "people_ahead": 2,
  "currently_called_number": "A009",
  "arrival_at": "2026-12-16T02:00:00.000Z",
  "called_at": null,
  "started_at": null,
  "is_current_business_day": true,
  "tracking_available": true
}
```

- Student ID is returned because it is displayed on the student's own tracking page.
- Email, name, internal queue ID and `public_ref` are not repeated in the JSON response. This response is marked `Cache-Control: no-store`.
- Completed queues return `404` and no queue information.
- Cancelled and no-show queues remain viewable with their final status.
- A non-completed previous-day queue can still be opened through its original link, but its `display_status` is `previous_day`, its queue position is zero, and it is excluded from active dashboards and `/find` results.

### `POST /api/public/queues/find`

Finds all non-completed queues for the current business date matching both Student ID and registered email address.

**Request:**
```json
{
  "student_id": "123456789",
  "student_email": "student@example.com"
}
```

**Response `200` (one or more results):**
```json
{
  "business_date": "2026-12-16",
  "queues": [
    {
      "public_ref": "64-character-lowercase-hex-reference",
      "queue_number": "A001",
      "queue_date": "2026-12-16",
      "status": "waiting",
      "service_name": "General Questions",
      "service_group_name": "General Enquiries",
      "counter_name": null,
      "tracking_path": "/queue/64-character-lowercase-hex-reference"
    }
  ]
}
```

No matches return `200` with `"queues": []`. The frontend displays its own "not found" message. Multiple queues per student are supported.

The lookup response includes the opaque public reference only to construct the matching tracking link. It never returns student email or other personal details and is marked `Cache-Control: no-store`.

## 3. Business date and timezone rules

- `Config_File` key: `app.timezone`
- Default: `Asia/Kuala_Lumpur`
- Store event timestamps in UTC.
- Calculate `queue_date` using the configured timezone at registration.
- Store that timezone in `Queue.timezone_at_issue`.
- Dashboard and queue lookup include only the current business date.
- Previous-day queue records remain in D1 and are not automatically deleted or completed.
- Queue numbering resets by using a new `(service_group_id, queue_date)` sequence row.
- Changing the application timezone affects future business-date calculations; existing queue dates are not rewritten.

## 4. Queue statuses and public visibility

| Status | Tracking API | Active dashboard |
|---|---|---|
| `waiting` | Available | Waiting |
| `called` | Available | Called |
| `serving` | Available | Called |
| `on_hold` | Available | Not shown in Called/Waiting |
| `no_show` | Available | Not shown |
| `cancelled` | Available | Not shown |
| `completed` | `404` | Not shown |

The staff API will own status transitions in the next backend tranche.

## 5. Authentication endpoints implemented in the second backend tranche

Migration `0004_authentication.sql` creates `Auth_Session` and `Auth_Login_Attempt`.

| Method | Route | Access | Purpose |
|---|---|---|---|
| GET | `/api/su/setup-status` | Public | Indicates whether initial Super Admin setup is required |
| POST | `/api/su/setup` | One-time setup key | Creates the first Super Admin only while the table is empty |
| POST | `/api/su/login` | Public | Super Admin username/password login |
| GET | `/api/su/me` | Super Admin session | Returns current Super Admin profile |
| POST | `/api/su/logout` | Super Admin session | Revokes the current session |
| POST | `/api/staff/login` | Public | Staff username/password login |
| GET | `/api/staff/me` | Staff session | Returns Staff profile and active Counter assignments |
| POST | `/api/staff/logout` | Staff session | Revokes the current session |

### First Super Admin setup

`GET /api/su/setup-status` returns:

```json
{ "setup_required": true }
```

`POST /api/su/setup` requires a same-origin request and an `X-Setup-Key` header matching the `SUPER_ADMIN_SETUP_KEY` secret configured for that environment.

**Request:**

```json
{
  "username": "qmsadmin",
  "display_name": "QMS Administrator",
  "password": "a-long-unique-passphrase"
}
```

- Username is normalised to lowercase and must be 3–50 characters using letters, numbers, dots, underscores or hyphens.
- Initial password must be 12–128 characters.
- The first account is created by one conditional SQL `INSERT ... SELECT ... WHERE NOT EXISTS` statement to prevent two concurrent setup requests creating two initial administrators.
- Once any Super Admin exists, setup returns `409` and cannot be used again.
- Setup creates the account but does not automatically log it in; use `/api/su/login` afterward.

### Login

Staff and Super Admin login use separate endpoints and separate cookies. Both accept:

```json
{
  "username": "qmsadmin",
  "password": "the-account-password"
}
```

Successful login returns the authenticated profile and sets an HttpOnly session cookie. It does not return the session token in JSON.

Invalid username, password, disabled account and unprovisioned password all return the same generic credential error. Repeated attempts are throttled.

### Session controls

- Session IDs contain 256 bits of cryptographically random data. Only SHA-256 hashes are stored in D1.
- HTTPS production cookies use `__Host-qms_staff` or `__Host-qms_su`, with `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`. Local HTTP uses `qms_staff` or `qms_su` without the `Secure` flag.
- Staff sessions: 8-hour absolute lifetime and 30-minute idle timeout.
- Super Admin sessions: 4-hour absolute lifetime and 15-minute idle timeout.
- `last_seen_at_ms` is updated no more than once every five minutes per active session.
- Logout revokes the D1 session and clears the corresponding cookie.
- State-changing authentication endpoints require a matching same-origin `Origin` header.
- Active-account state is rechecked against D1 on authenticated requests, so disabling an account invalidates its sessions immediately.

### Password storage and abuse controls

- Passwords use PBKDF2-HMAC-SHA256 with a unique 16-byte salt, 600,000 iterations and a 256-bit derived value.
- D1 stores only the encoded password hash, never plaintext passwords.
- D1 account lockout: five failed attempts in a 15-minute window, followed by a 15-minute lockout. The login-attempt table stores a hash of the normalised account identifier, not the username itself.
- Cloudflare's `AUTH_RATE_LIMITER` binding adds an IP-based edge limit of 10 login requests per minute. Raw IP addresses are not stored in D1. Cloudflare documents this binding as approximate and per Cloudflare location, so the D1 account lockout remains a separate control.
- Cloudflare Workers Free has a 10 ms CPU limit per request. Password derivation may exceed this limit; measure setup/login on a deployed Worker before relying on Free-tier execution. Do not silently weaken the password-hashing work factor to work around a CPU-limit error.

Staff login remains unavailable for the disabled seed account because migration `0003` intentionally disabled it when no password hash existed. A Super Admin Staff-creation/password-management endpoint is part of the next tranche.

## 6. Planned Super Admin management APIs

The next implementation tranche will add:

- Management CRUD for Service Groups, Services, Counters and Staff.
- Staff password provisioning and session revocation when an account is disabled or its password changes.
- Application settings read/update, including branding, operating hours, timezone and notification settings.

All Super Admin management routes will require a valid Super Admin session and enforce the relevant constraints on the server.

## 7. Security and operational follow-up before public launch

- Add rate limiting to queue registration and `/queues/find` before public launch.
- Use HTTPS in production.
- Keep HttpOnly, Secure, SameSite cookies for Staff and Super Admin sessions.
- Never send student email or `public_ref` in dashboard/WSS payloads.
- Keep public dashboard SQL projections restricted to display fields.
- Ensure all staff operations verify the authenticated staff member's Counter assignment.
- Configure `SUPER_ADMIN_SETUP_KEY` before initial Super Admin creation, then delete the setup secret after the one-time setup is complete.

### Detailed authentication endpoint reference

Authentication uses separate Staff and Super Admin account types. Sessions are opaque random tokens in HttpOnly cookies; only SHA-256 token hashes are stored in `Auth_Session`.

### `GET /api/su/setup-status`

Returns whether the first Super Admin still needs to be provisioned.

**Response `200`:**
```json
{ "setup_required": true }
```

### `POST /api/su/setup`

Creates the first Super Admin only. Requires a same-origin `Origin` header and the one-time `X-Setup-Key` secret configured in the Worker environment. Setup is permanently closed once any Super Admin row exists.

**Request:**
```json
{
  "username": "system.admin",
  "display_name": "System Administrator",
  "password": "a-unique-password-with-at-least-12-characters"
}
```

**Response `201`:**
```json
{
  "created": true,
  "message": "Super Admin account created. You can now sign in."
}
```

After successful setup, remove `SUPER_ADMIN_SETUP_KEY` from the local `.dev.vars` file or delete the production Worker secret.

### `POST /api/su/login`

Authenticates a Super Admin and sets the `qms_su` local-development cookie or `__Host-qms_su` production cookie.

### `GET /api/su/me`

Returns the current Super Admin profile. Requires a valid Super Admin session.

### `POST /api/su/logout`

Revokes the current server-side Super Admin session and clears its cookie. Requires a same-origin `Origin` header.

### `POST /api/staff/login`

Authenticates an active Staff account with a provisioned password. Returns the account profile and active Counter assignments. It sets the `qms_staff` local-development cookie or `__Host-qms_staff` production cookie.

The initial demo Staff row has no password hash and was disabled during migration `0003`; it cannot log in until a Super Admin provisions an active password-bearing Staff account.

### `GET /api/staff/me`

Returns the current Staff profile and active Counter assignments. Requires a valid Staff session.

### `POST /api/staff/logout`

Revokes the current server-side Staff session and clears its cookie. Requires a same-origin `Origin` header.

### Authentication controls

- Staff sessions: 8-hour absolute lifetime, 30-minute idle timeout.
- Super Admin sessions: 4-hour absolute lifetime, 15-minute idle timeout.
- Session token: 256-bit random value; only its SHA-256 hash is stored in D1.
- Production cookie: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, and the `__Host-` prefix.
- Mutating authentication endpoints require a same-origin `Origin` header.
- Login request bodies are JSON and capped at 8 KiB.
- Account lockout: five failed attempts in a 15-minute window, followed by a 15-minute lock.
- Cloudflare Rate Limiting binding: 10 requests per minute per client IP key for each login type and first-admin setup. The binding is approximate and location-local; the D1 account lockout is a separate control.
- Passwords use PBKDF2-HMAC-SHA256, a unique 16-byte salt, 600,000 iterations, and a 256-bit output. This is a deliberate Web Crypto-compatible choice, not a statement that PBKDF2 is the preferred OWASP default for every system. OWASP prefers Argon2id for general password storage and lists PBKDF2-HMAC-SHA256 at 600,000 iterations where PBKDF2 is required.
- Cloudflare Workers Free has a 10 ms CPU-time limit per request. Measure first-admin setup and login on the deployed Worker before relying on the Free plan. Do not silently reduce the password work factor to fit a limit; use an execution plan with sufficient CPU or a managed identity provider if necessary.

See [`AUTHENTICATION_SETUP.md`](./AUTHENTICATION_SETUP.md) for local setup and curl testing instructions.

## 8. Staff counter and queue operations

Staff operations use the Staff session cookie. Every queue action verifies that the queue is assigned to an active Counter assigned to the authenticated Staff member. Queue operations are limited to the current application business date; previous-day queues remain stored but do not appear in the active Staff workspace.

### `GET /api/staff/counters`

Returns the authenticated Staff member's active Counter assignments and the number of active Service Groups assigned to each Counter.
The frontend may remember a preferred Counter ID in browser-local storage as a convenience. This preference is not an access-control mechanism; the Worker validates every selected Counter against `Staff_Counter`.

### `GET /api/staff/counters/:counterId/queues`

Returns the selected Counter's current business-day queue snapshot:

- `service_groups`: groups the Counter is configured to handle, including each group's waiting count.
- `waiting`: unassigned queues for those groups, plus queues specifically routed to this Counter.
- `called`: queues called by this Counter.
- `serving`: queues currently being served by this Counter.
- `on_hold`: queues held at this Counter.

Staff responses include Student ID for in-person verification, but do not include student email, public reference or any student name. A queue routed to a specific destination Counter is not offered to other Counters.

### `POST /api/staff/counters/:counterId/call-next`

Optionally accepts `service_group_id` to restrict the call to one of the Counter's assigned Service Groups. Without it, the next eligible queue is selected across all assigned groups. Selection follows priority and queue-entry ordering. A Counter can have only one `called` or `serving` queue at a time; placing that queue on hold frees the Counter to call another student. The queue claim and `Queue_Call` attempt are recorded in a D1 batch, with a conditional active-queue guard so concurrent requests cannot claim a second queue for the same Counter.

### Queue actions

All action endpoints below use the queue's internal numeric ID. The ID is returned only to authenticated Staff APIs.

| Method | Endpoint | Allowed source status | Result |
|---|---|---|---|
| POST | `/api/staff/queues/:queueId/recall` | `called` | Records another call attempt |
| POST | `/api/staff/queues/:queueId/start` | `called` | Moves queue to `serving` |
| POST | `/api/staff/queues/:queueId/hold` | `called`, `serving` | Moves queue to `on_hold`, remembering prior state |
| POST | `/api/staff/queues/:queueId/resume` | `on_hold` | Restores prior `called` or `serving` state |
| POST | `/api/staff/queues/:queueId/complete` | `called`, `serving` | Marks queue `completed`; tracking returns `404` |
| POST | `/api/staff/queues/:queueId/no-show` | `called` | Marks queue `no_show` |
| POST | `/api/staff/queues/:queueId/transfer` | `called`, `serving`, `on_hold` | Routes queue to a destination Service |

All state-changing Staff requests require a same-origin `Origin` header. The database update and related call/transfer history writes are executed using D1 batch operations where applicable. Successful operations publish a generic `queue.changed` WSS event; the event contains no queue or student identifiers.

### `POST /api/staff/queues/:queueId/transfer`

Request:

```json
{
  "destination_service_id": 3,
  "destination_counter_id": 5,
  "transfer_mode": "express",
  "transfer_reason": "Service handled by another department",
  "handover_note": "Student has provided the supporting documents."
}
```

`destination_counter_id` is optional. When supplied, it must be an active Counter configured to serve the destination Service Group. When omitted, the queue enters the destination Service Group's unassigned waiting pool.

- `express`: preserves the original arrival timestamp for destination ordering.
- `standard`: re-sequences the queue at the end of the destination waiting order using the transfer timestamp.
- The queue number and public reference are preserved.
- The current Service and Service Group are updated; the original issued Service remains unchanged.
- A `Queue_Transfer` history row records source/destination Service, Service Group, Counters, transfer mode, reason, handover note and acting Staff member.
- The source call attempt is closed with outcome `transferred` when one is still open.

### Queue visibility and privacy

- The Staff API returns only Student ID for identity verification; student email is not returned.
- Staff cannot operate queues from another Staff member's Counter.
- Previous-business-day queues are excluded from the active Staff workspace and cannot be changed through these operational routes.
- A queue transferred without a destination Counter assignment becomes available to any active Counter assigned to the destination Service Group.
- Queue number and `public_ref` remain unchanged during transfer.
