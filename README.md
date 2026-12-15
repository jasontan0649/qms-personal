# Queue Management System MVP

A small, open-source proof of concept for a web-based queue management system. It demonstrates visitor/student ticket registration, ticket tracking and cancellation, a counter console, inter-counter transfers, a public lobby display, Cloudflare D1, and global WebSocket notifications through a Durable Object.

## Scope and limitations

- This is a prototype, not a production-ready service desk system.
- Staff console and staff-operation API routes are intentionally unauthenticated. Do not enter real personal information or expose this version for live operations. Add authentication, server-side authorisation, rate limiting and audit controls before production use.
- The privacy-consent field and checkbox demonstrate a consent capture flow; they are not a legal compliance implementation.
- SMTP/email notifications, reports, survey integration and automated backups are not included in this MVP.
- Live updates use one global SQLite-backed Durable Object hub. Events contain no names, reference numbers, email addresses or handover notes; clients reload data through REST endpoints.
- Seed data is generic demonstration content. Replace the sample service groups, categories and counters for your own use case.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- Git (recommended)
- A Cloudflare account is needed for remote deployment; local development does not require Cloudflare login.

## 1. Install dependencies

```bash
npm install
```

## 2. Run locally

```bash
npm run db:local
npm run dev
```

Open the local URL printed by Vite. The Cloudflare Vite plugin runs the Worker locally and provides a local D1 database binding.

The default business timezone is UTC. To use another timezone for daily queue-number resets, change `BUSINESS_TIME_ZONE` in `wrangler.jsonc` to a valid IANA timezone, for example `Europe/London` or `America/New_York`.

## 3. Create a remote D1 database

```bash
npx wrangler login
npx wrangler d1 create queue-management-db --location apac
```

Copy the returned database ID into `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`. Keep the D1 binding name as `DB` and the database name as `queue-management-db`.

Apply the schema and generic seed data:

```bash
npm run db:remote
```

## 4. Deploy

```bash
npm run deploy
```

Wrangler deploys the Worker and static frontend assets. Cloudflare provides a `workers.dev` URL when Workers Dev is enabled for the account.

## 5. WebSocket live updates

Each browser tab opens one WebSocket connection to `/api/live`. Local development uses `ws://`; HTTPS deployments use `wss://`. The Worker forwards the connection to one `QmsLiveHub` Durable Object, which uses the WebSocket Hibernation API and globally broadcasts a small `queue.changed` event after successful queue mutations.

The browser reconnects with exponential backoff and refreshes its REST snapshot after reconnecting. To test, open the app in two browser windows, create or call a ticket in one window, and confirm the other window updates without periodic polling.

## 6. Main API routes

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Test Worker and D1 connectivity |
| GET (WebSocket upgrade) | `/api/live` | Establish WS/WSS connection |
| GET | `/api/bootstrap` | Load service groups, categories and counters |
| GET | `/api/overview` | Public waiting counts and called ticket numbers |
| POST | `/api/queues` | Register a ticket |
| GET | `/api/queues/:token` | Track a ticket using its private token |
| POST | `/api/queues/:token/cancel` | Cancel a waiting ticket |
| GET | `/api/counters/:id/queue` | Load a counter's waiting and active queue |
| POST | `/api/counters/:id/call-next` | Call the next ticket |
| POST | `/api/queues/:id/action` | Recall, hold, no-show or complete |
| POST | `/api/queues/:id/transfer` | Transfer to a destination counter |
| GET | `/api/queues/:id/history` | Load call and transfer history |

## 7. Queue ordering

- New tickets are assigned to a service group based on the selected service category.
- New tickets are not tied to a specific counter until called.
- Express transfers receive priority and sort by original arrival time before standard tickets.
- Standard transfers use the new `current_queue_entered_at` timestamp for FIFO ordering.
- Both transfer modes preserve the original `arrival_at` timestamp.

## 8. Known MVP limitations

1. Staff operations use demo staff ID `1` and are not authenticated.
2. Live updates use one global Durable Object; there are no service-group subscriptions or authenticated WebSocket sessions.
3. The current prototype's queue-call workflow can be strengthened with additional transaction and concurrency controls before production.
4. Ticket tracking uses a random public token. Treat the token as private.
5. Staff management, role administration, session locking, SMTP and reporting exports are not implemented.
6. Queue numbers are allocated atomically; a failed ticket insert can leave a skipped number, but should not issue a duplicate number.

## 9. Suggested smoke test

1. Open Visitor/Student Check-in and create tickets in different service groups.
2. Open Counter Staff and select a counter. Call the next waiting ticket.
3. Recall, hold and complete a ticket.
4. Create another ticket and transfer it to a counter in another service group using Express mode.
5. Select the destination counter and confirm the transferred ticket appears in its waiting list.
6. Open Lobby Display and verify waiting counts and active counter numbers update.
7. Check `/api/health` and confirm the header shows `WSS · connected`.
8. Open the application in two browser windows and confirm a queue operation in one window triggers an update in the other.

## 10. Useful documentation

- React + Vite on Workers: https://developers.cloudflare.com/workers/framework-guides/web-apps/react/
- D1 migrations: https://developers.cloudflare.com/d1/reference/migrations/
- D1 local development: https://developers.cloudflare.com/d1/best-practices/local-development/
- Durable Objects WebSockets: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
