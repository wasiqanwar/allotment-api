# allotment-api

Idempotent booking and allotment API with TTL holds, atomic multi-date reservations, rollback, and concurrency tests that prove no overselling.

Built by [Wasiq Anwar](https://wasiq-anwar.vercel.app) ([LinkedIn](https://www.linkedin.com/in/wasiq-anwar)).

## Disclaimer

This is a personal demo written from scratch with fictional venues, units, and dates. It is not client work and contains no proprietary code or data.

## The problem

Dated inventory such as rooms, cabins, or event slots breaks in predictable ways under real traffic:

- **Limited capacity per date**: a unit has a fixed number of slots on each calendar date, and total held plus booked slots must never exceed capacity.
- **Concurrent requests**: two clients asking for the last available slot at the same moment must not both succeed.
- **All-or-nothing multi-date ranges**: a three-night booking must hold every night or none of them, leaving no partial holds behind when one date is full.
- **Client retries**: timeouts and mobile reconnects resend the same confirm, release, cancel, or hold request; retries must replay the original result instead of double-booking or throwing confusing errors.
- **Abandoned holds**: users who start a booking and walk away must not lock capacity forever; holds must expire automatically and return their slots.

## Architecture

```mermaid
flowchart LR
  Client[HTTP Client] --> API[NestJS API]
  API --> PG[(PostgreSQL 16)]
  API --> Redis[(Redis 7)]
  Sweeper[Expiry Sweeper] --> PG
  Redis -. keyspace expiry signal .-> Listener[Redis Expiry Listener]
  Listener --> PG
```

PostgreSQL is the system of record for venues, units, per-date allotments, reservations, and idempotency keys. Redis holds short-lived `hold:<id>` TTL keys so keyspace expiry events can wake the listener promptly, while a periodic sweeper scans PostgreSQL for any past-due holds so expiry never depends on Redis alone.

### Hold, confirm, and expiry flow

```mermaid
sequenceDiagram
  participant C as Client
  participant A as NestJS API
  participant P as PostgreSQL
  participant R as Redis
  participant S as Sweeper / Listener

  C->>A: POST /holds (optional Idempotency-Key)
  A->>P: Lock allotment rows in date order, check capacity, insert held reservation
  P-->>A: Reservation (status=held, expiresAt)
  A->>R: SET hold:<id> EX <HOLD_TTL_SECONDS>
  A-->>C: 201 Created

  alt Client confirms before expiry
    C->>A: POST /holds/:id/confirm (Idempotency-Key)
    A->>P: Lock reservation, verify expires_at > now(), move held -> booked
    A->>R: DEL hold:<id>
    A-->>C: 200 OK (status=confirmed)
  else Hold expires before confirm
    R-->>S: Key expired (or periodic sweep runs)
    S->>P: SELECT ... FOR UPDATE SKIP LOCKED where status='held' and expires_at <= now()
    S->>P: Return held capacity, set status='expired'
  end
```

## How to run

### With Docker Compose

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec api npm run seed
npm run demo
```

Migrations run automatically on API startup inside Docker Compose. To check the API and interactive docs:

- Health check: `http://localhost:3000/health`
- Swagger UI: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`

### Locally without Docker

Requires Node.js 24, PostgreSQL 16, and Redis 7.

```bash
cp .env.example .env
npm ci
npm run build
npm run migration:run
npm run seed
npm run start:prod
```

In a second terminal, run the curl walkthrough:

```bash
npm run demo
```

`scripts/demo.sh` checks `/health`, lists seeded venues, checks availability, creates a hold, confirms it, replays the same confirm with the same `Idempotency-Key` (verifying `Idempotent-Replayed: true`), creates and releases a second hold, and attempts an oversell hold to verify `409 Conflict`.

## API reference

All date ranges use half-open `[startDate, endDate)` intervals in `YYYY-MM-DD` format (for example, `2027-01-10` to `2027-01-12` covers the nights of Jan 10 and Jan 11).

| Method | Path | Idempotency-Key | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | No | Checks PostgreSQL and Redis connectivity |
| `GET` | `/venues` | No | Lists all venues with their units |
| `GET` | `/venues/:venueId` | No | Returns a single venue and its units |
| `GET` | `/units/:unitId/availability?from=YYYY-MM-DD&to=YYYY-MM-DD` | No | Returns per-date `capacity`, `held`, `booked`, and `available` counts |
| `POST` | `/holds` | Optional | Atomically holds `quantity` across every date in `[startDate, endDate)` |
| `GET` | `/reservations/:id` | No | Returns a single reservation and its per-date breakdown |
| `GET` | `/venues/:venueId/reservations` | No | Lists reservations for a venue, newest first, at most 200 (optional `status`) |
| `POST` | `/holds/:id/confirm` | Required | Moves a live hold from `held` to `confirmed` (`held` to `booked`) |
| `POST` | `/holds/:id/release` | Required | Releases a live hold and returns its `held` capacity |
| `POST` | `/reservations/:id/cancel` | Required | Cancels a `confirmed` reservation and returns its `booked` capacity |

When a request replays a stored idempotent response, the API includes the `Idempotent-Replayed: true` response header.

### Reservation states

```mermaid
stateDiagram-v2
  [*] --> held: POST /holds
  held --> confirmed: POST /holds/:id/confirm
  held --> released: POST /holds/:id/release
  held --> expired: TTL elapsed (sweeper, listener, or late confirm)
  confirmed --> cancelled: POST /reservations/:id/cancel
```

### Error responses

Every error returns a uniform JSON envelope:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "Not enough capacity for 3 on 2027-01-10, 2027-01-11. Nothing was held.",
  "requestId": "c8b2f3d8-2f7b-4f8b-9f1a-8d7c6b5a4e3f"
}
```

| Status | Meaning |
| --- | --- |
| `400 Bad Request` | Invalid UUID, malformed date, invalid range (`endDate <= startDate` or exceeds `MAX_RANGE_DAYS`), quantity out of bounds, or missing/overlong `Idempotency-Key` |
| `404 Not Found` | Venue, unit, or reservation does not exist |
| `409 Conflict` | Insufficient capacity or missing allotment on one or more dates, invalid reservation state transition, expired hold on confirm, or another request with the same `Idempotency-Key` is still in progress |
| `422 Unprocessable Entity` | An `Idempotency-Key` was reused with a different method, path, or request body |
| `500 Internal Server Error` | Unexpected server failure (logged with `requestId`) |
| `503 Service Unavailable` | `GET /health` when PostgreSQL or Redis is unreachable |
