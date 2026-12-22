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

## Design decisions

### PostgreSQL as the source of truth and CHECK constraints

Capacity accounting lives in PostgreSQL on the `allotments` table (one row per `(unit_id, date)`). Two database `CHECK` constraints enforce invariants at the storage layer:

- `held >= 0 AND booked >= 0`
- `held + booked <= capacity`

Even if an application bug bypassed service-level checks, PostgreSQL refuses any transaction that would oversell a date or drive a counter negative.

### Row locks in date order

Every transaction that mutates allotment counters locks its target rows with `SELECT ... FROM allotments ... ORDER BY date FOR UPDATE`. Because hold creation, confirmation, release, cancellation, and expiry all lock allotment rows in ascending date order, overlapping multi-date requests serialize cleanly instead of deadlocking.

### Redis TTL as a signal, PostgreSQL `expires_at` as truth

When a hold is created, the API writes `expires_at` in PostgreSQL and sets a `hold:<id>` key in Redis with `HOLD_TTL_SECONDS`. If Redis keyspace notifications (`notify-keyspace-events Ex`) fire, `RedisExpiryListener` asks `ExpiryService` to expire that hold immediately. However, Redis is never trusted on its own:

- If a Redis key expires early or is evicted, `ExpiryService` still checks `expires_at <= now()` in PostgreSQL and leaves live holds untouched.
- If Redis restarts or drops a pub/sub event, the periodic sweeper still finds and expires every past-due hold from PostgreSQL.

### Idempotency-Key storage and replay

The `idempotency_keys` table has a `UNIQUE (scope, key)` constraint and stores a SHA-256 hash of the request method, path, and body. On the first request, a row is inserted with `status = 'in_progress'` before the work runs. Once the operation finishes (or returns a deterministic 4xx), the row is updated to `status = 'completed'` with the stored status code and JSON body.

- A retry with the same key and matching hash replays the stored status and body with `Idempotent-Replayed: true`.
- A retry with the same key while the first request is still running returns `409 Conflict`.
- Reusing the same key for a different payload or endpoint returns `422 Unprocessable Entity`.
- Unexpected 5xx failures remove the `in_progress` row so the client can safely retry.

### Confirm checks expiry itself

`POST /holds/:id/confirm` does not wait for the background sweeper. Inside the transaction, it locks the reservation row and evaluates `expires_at <= now()` against the PostgreSQL clock. If the hold is already past due, confirm expires it on the spot, returns its held capacity, and responds with `409 Conflict`.

### Sweeper batches with `FOR UPDATE SKIP LOCKED`

`ExpiryService` selects past-due holds in batches of 100 and expires each hold in its own short transaction using `SELECT ... FROM reservations WHERE id = $1 AND status = 'held' AND expires_at <= now() FOR UPDATE SKIP LOCKED`. Short per-hold transactions avoid holding locks across unrelated dates, and `SKIP LOCKED` lets multiple sweeper instances or the Redis listener run concurrently without blocking each other or double-returning capacity.

## Testing

The Jest test suite runs against real PostgreSQL and Redis instances (no mocked repositories). Point `TEST_DATABASE_URL` at a throwaway database because each test truncates all tables:

```bash
TEST_DATABASE_URL=postgres://allotment:allotment@localhost:5432/allotment_test \
REDIS_URL=redis://localhost:6379 \
npm test
```

### Concurrency tests

`test/concurrency.spec.ts` runs each race condition across multiple rounds and verifies after every round that allotment counters match the sum of active reservations and obey the `CHECK` constraints:

- **Parallel holds on a single date**: 50 concurrent holds of quantity 1 against capacity 5 produce exactly 5 `201` responses and 45 `409` responses.
- **Quantity holds**: 20 concurrent holds of quantity 3 against capacity 10 produce exactly 3 `201` responses (`held = 9`) and never oversell.
- **Parallel idempotent retries**: 10 concurrent `POST /holds` requests sharing one `Idempotency-Key` create exactly 1 reservation and hold 1 slot.
- **Overlapping multi-date holds**: 36 concurrent multi-date holds across 3 dates (capacity 3 each) never exceed capacity on any date and leave zero partial holds.
- **Confirm and release racing expiry**: concurrent confirm or release requests racing the sweeper and Redis expiry listener either confirm once or expire/release once, always leaving allotment counters consistent.
- **Redis expiry listener**: verifies that past-due holds expire, live holds with early Redis key expiry are left untouched, confirmed reservations are never expired, and non-hold keys are ignored.

### Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request with PostgreSQL 16 and Redis 7 service containers on Node.js 24, executing `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run migration:run`, and `npm test`.

## What I would add next

- **Waitlists**: queue interested guests when a date range is full and notify or auto-hold when a release or expiry frees capacity.
- **Per-venue hold limits**: cap how many active holds a single `customerRef` can hold at once to prevent inventory hoarding.
- **Expiry webhooks**: emit signed webhook events when a hold expires or a reservation changes state, backed by a transactional outbox table.
- **Admin UI**: a lightweight calendar view for inspecting allotments, adjusting capacity, and reviewing reservations.

## Stack and license

- **Runtime and framework**: Node.js 24, TypeScript, NestJS
- **Data stores**: PostgreSQL 16 (TypeORM migrations and raw SQL locking), Redis 7 (`ioredis`)
- **Validation, logging, and docs**: `class-validator`, `class-transformer`, `nestjs-pino`, `@nestjs/swagger`
- **Testing**: Jest, Supertest
- **License**: [MIT](LICENSE)
