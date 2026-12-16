# QMS Personal — Super Admin Management API

**Version:** 1.0
**Scope:** Phase 1 management and application settings API
**Runtime:** Cloudflare Workers + Hono
**Database:** Cloudflare D1

All routes are under `/api` and require an authenticated Super Admin session. Read operations return `Cache-Control: no-store`. Every mutation requires a matching `Origin` header.

## 1. Management overview

### `GET /api/su/management`

Returns the management snapshot used by the Super Admin Management page:

- `service_groups`: all active and inactive groups, including prefix, slug, HEX colour and SLA.
- `services`: all services, including their parent Service Group.
- `counters`: all counters, including `service_group_ids` assignments.
- `staff`: all Staff accounts, including `counter_ids` assignments.

Password hashes, student information, session tokens and login-attempt data are never returned.

## 2. Service Groups

### `POST /api/su/service-groups`

Example request:

```json
{
  "prefix": "E",
  "display_name": "Admissions",
  "slug": "admissions",
  "color_hex": "#1546A0",
  "wait_sla_minutes": 10
}
```

`service_group_name` is an optional internal key. If omitted, it is derived from the slug/display name. Prefixes are 1–4 uppercase letters. Slugs are lowercase hyphenated identifiers. Colours must be six-digit HEX values.

### `PATCH /api/su/service-groups/:id`

Partial update. Supported fields: `prefix`, `service_group_name`, `display_name`, `slug`, `color_hex`, `wait_sla_minutes`, `is_active`.

A prefix cannot be changed after that group has issued a queue during the current business date. A group with active queues today cannot be deactivated.

### `DELETE /api/su/service-groups/:id`

Soft-deactivates the group (`is_active = 0`). It does not physically delete historical master data.

## 3. Services

### `POST /api/su/services`

Example request:

```json
{
  "display_name": "Application Status",
  "service_group_id": 5
}
```

`service_name` is an optional internal key derived from the display name when omitted.

### `PATCH /api/su/services/:id`

Partial update. Supported fields: `service_name`, `display_name`, `service_group_id`, `is_active`.

A Service cannot be moved to another Service Group after it has been referenced by a queue. Create a replacement Service instead. A Service with active queues today cannot be deactivated.

### `DELETE /api/su/services/:id`

Soft-deactivates the Service (`is_active = 0`).

## 4. Counters

### `POST /api/su/counters`

Example request:

```json
{
  "counter_name": "Counter 9",
  "display_name": "Counter 9",
  "service_group_ids": [1, 2]
}
```

At least one active Service Group is required. Counter creation and assignments are committed in one D1 batch.

### `PATCH /api/su/counters/:id`

Partial update. Supported fields: `counter_name`, `display_name`, `is_active`, `service_group_ids`.

When `service_group_ids` is supplied, it replaces the complete assignment list. At least one active group must remain. Assignments cannot be removed while the counter has active queues in the affected group. A counter with active queues today cannot be deactivated.

### `DELETE /api/su/counters/:id`

Soft-deactivates the Counter and preserves its assignment/history records. A counter with active queues today cannot be deactivated.

## 5. Staff accounts

Only the `staff` role is created in Phase 1. The database/authentication model retains the `qag` role value for a future extension, but these endpoints do not create or grant QAG permissions.

### `POST /api/su/staff`

Example request:

```json
{
  "username": "counter.staff",
  "display_name": "Counter Staff",
  "password": "a-unique-password-of-at-least-12-chars",
  "counter_ids": [1, 3],
  "survey_url": null
}
```

- Username: 3–50 lowercase letters, numbers, dots, underscores or hyphens.
- Password: 12–128 characters, maximum 512 UTF-8 bytes.
- At least one active Counter assignment is required at creation.
- Passwords are hashed using the same PBKDF2-SHA256 format as the login service.
- The response never includes the password or password hash.

### `PATCH /api/su/staff/:id`

Partial update. Supported fields: `username`, `display_name`, `password`, `counter_ids`, `survey_url`, `is_active`.

When `counter_ids` is supplied, it replaces the complete assignment list. An empty list is allowed to temporarily unassign a Staff account. Changing the password or deactivating the account revokes all its existing sessions in the same D1 batch.

### `DELETE /api/su/staff/:id`

Soft-deactivates the Staff account and revokes its sessions. Historical `Queue_Call.staff_id` references are preserved.

## 6. Application settings

### `GET /api/su/settings`

Returns the allowlisted settings below with defaults where no value is stored.

### `PATCH /api/su/settings`

Example request:

```json
{
  "settings": {
    "app.timezone": "Asia/Kuala_Lumpur",
    "queue.registration_enabled": true,
    "queue.number_padding": 3,
    "queue.operating_hours_enabled": true,
    "queue.open_time": "08:00",
    "queue.close_time": "17:00",
    "queue.operating_days": ["mon", "tue", "wed", "thu", "fri"],
    "queue.closed_dates": ["2026-12-25"],
    "branding.organisation_name": "Example Organisation",
    "branding.heading": "Welcome",
    "branding.description": "Select a service to get a queue number.",
    "branding.footer_text": "",
    "branding.logo_key": "",
    "notifications.chime_key": ""
  }
}
```

Allowlisted keys:

| Key | Type / validation |
|---|---|
| `app.timezone` | Valid IANA timezone identifier |
| `queue.registration_enabled` | Boolean |
| `queue.number_padding` | Integer, 1–6 |
| `queue.operating_hours_enabled` | Boolean; optional operating schedule enforcement |
| `queue.open_time` | Local 24-hour `HH:mm` time |
| `queue.close_time` | Local 24-hour `HH:mm` time, later than open time |
| `queue.operating_days` | Array of unique weekday codes: `mon` through `sun` |
| `queue.closed_dates` | Array of unique local business dates (`YYYY-MM-DD`), maximum 366 |
| `branding.organisation_name` | String, 1–120 characters |
| `branding.heading` | String, maximum 120 characters |
| `branding.description` | String, maximum 500 characters |
| `branding.footer_text` | String, maximum 500 characters |
| `branding.logo_key` | Optional public HTTPS URL, maximum 2,048 characters; path must end in `.svg`, `.png` or `.webp` |
| `notifications.chime_key` | Optional public HTTPS URL, maximum 2,048 characters; path must end in `.mp3` |

Unknown keys are rejected. Timezone changes affect future queue business-date calculations; existing queue dates and `timezone_at_issue` remain unchanged. When operating-hours enforcement is enabled, registration is allowed only on selected weekdays, between the configured opening time (inclusive) and closing time (exclusive), and not on a configured closed date. Times and closed dates are interpreted in `app.timezone`. Overnight schedules are not supported in this tranche. The schedule defaults to disabled, so it does not restrict registration until explicitly enabled.

Logo and chime upload endpoints are not included. The existing configuration keys store direct public HTTPS URLs, so assets can be hosted on the organisation's existing website or another static host without an R2 binding. The public bootstrap endpoint returns validated `logo_url` and `chime_url` values. SVG is displayed through an image element; the Staff Terminal requires a staff member to enable sound before automatic chime playback. The chime is played when the selected Counter receives a new call or a recalled call attempt.

## 7. Deletion and history policy

The DELETE endpoints above intentionally perform soft deactivation rather than physical deletion. Queue, call, transfer and audit-related history may reference these master records. This preserves historical reporting and avoids breaking foreign keys.

## 8. Error responses

- `401`: no valid authenticated session.
- `403`: an authenticated Staff account attempted to access a Super Admin route, or a mutation had an invalid/missing same-origin header.
- `404`: requested record does not exist.
- `409`: duplicate unique value, historical/active reference conflict, or attempted deactivation with active queues.
- `422`: invalid/inactive assignment target.
- `400`: invalid JSON or validation failure.

All errors use a JSON object with an `error` string. No password hashes or other secrets are returned.
