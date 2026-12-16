# QMS Personal

A minimalist Queue Management System built as an independent personal development project.

## Stack

- Frontend: React, TypeScript, Vite and React Router (route-based UI is the next frontend milestone)
- API: Hono on Cloudflare Workers
- Database: Cloudflare D1 (SQLite)
- Real-time: Durable Objects WebSockets using the Hibernation API
- Local development and deployment: Wrangler

## Current implementation status

### Database

- `0001_initial_schema.sql`: original baseline.
- `0002_seed_demo_data.sql`: generic demonstration master data.
- `0003_qms_schema_update.sql`: Service Group slugs/colours, many-to-many Counter and Staff assignments, service-aware queue records, daily numbering sequence and default configuration.

### Backend

The first public API tranche is implemented in `worker/index.ts`:

- `GET /api/health`
- `GET /api/live`
- `GET /api/public/bootstrap`
- `GET /api/public/dashboard`
- `GET /api/public/dashboard/:serviceGroupSlug`
- `POST /api/public/queues`
- `GET /api/public/queues/:publicRef`
- `POST /api/public/queues/find`

Staff authentication/operations and Super Admin management APIs are the next backend tranche. They are not exposed as unauthenticated routes.

### Frontend

The repository still contains the earlier tab-based prototype UI. It has not yet been replaced with the agreed route-based public, staff and Super Admin pages. Do not treat the existing prototype screens as the final UI.

## Requirements

- Node.js compatible with the installed Wrangler version (the current lockfile includes Wrangler 4.173.x).
- npm
- Git
- A Cloudflare account for remote D1 and deployment.

## Local development

Install dependencies:

```bash
npm install
```

Apply local D1 migrations:

```bash
npm run db:local
```

Start the application:

```bash
npm run dev
```

The Cloudflare Vite plugin runs the Worker locally and binds it to the local D1 database.

## Remote D1

The personal remote database is configured in `wrangler.jsonc`:

- Worker: `qms-personal`
- D1 database: `qms-personal-db`
- Binding: `DB`

Apply migrations:

```bash
npm run db:remote
```

Do not change the D1 database ID or the `DB` binding unless intentionally moving this project to another database.

## API contract

See [`docs/BACKEND_API_SPEC.md`](docs/BACKEND_API_SPEC.md) for request/response contracts, date/time rules, public data exposure and planned authenticated routes.

## Queue number rules

- The application timezone is stored in `Config_File` under `app.timezone`.
- Default timezone: `Asia/Kuala_Lumpur`.
- Event timestamps are stored as UTC ISO 8601 strings.
- `queue_date` is calculated using the configured application timezone at registration.
- The number sequence is maintained for each `(service_group_id, queue_date)`.
- The full displayed queue number is unique for the organisation on a business date through `UNIQUE(queue_date, queue_number)`.
- Sequence increment and queue insertion run in one D1 batch transaction.

## Privacy and security status

- The public dashboard API returns queue numbers and operational display fields only. It does not return Student IDs, names, email addresses, internal Queue IDs or public references.
- The individual tracking endpoint returns Student ID and queue details, but not email or name.
- `/api/public/queues/find` requires both Student ID and registered email address.
- The public reference is an unguessable bearer link; anyone possessing it can access the limited tracking response until the queue is completed.
- Login/session APIs and rate limiting have not yet been implemented. Do not use real personal information or expose this version for live operations until authentication, authorisation, rate limiting and operational safeguards are complete.

## Real-time updates

The Worker sends generic `queue.changed` events to one global Durable Object. The notification contains no queue reference or personal information. Clients use the event to refresh the relevant REST snapshot; no periodic JavaScript polling is used.

The Durable Object uses WebSocket Hibernation so idle connections do not keep the object pinned in memory.

## Deployment

Build and deploy after local verification:

```bash
npm run build
npm run deploy
```

Before the first deployment, confirm that `wrangler.jsonc` names the personal Worker `qms-personal` and points to the personal D1 database.

## Planned next work

1. Auth session migration and staff/Super Admin authentication.
2. Staff counter and queue-operation APIs.
3. Super Admin management and application settings APIs.
4. Route-based frontend and reusable dashboard.
5. End-to-end testing and production hardening.
6. Analytics and reporting after the core queue workflow is complete.
