# allotment-api

Idempotent booking and allotment API with TTL holds, atomic multi-date reservations, rollback, and concurrency tests that prove no overselling.

Built by [Wasiq Anwar](https://wasiq-anwar.vercel.app). [LinkedIn](https://www.linkedin.com/in/wasiq-anwar).

## Disclaimer

This is a personal demo, written from scratch, with fictional venues and data. It is not client work.

## Quick start

With Docker Compose:

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec api npm run seed
npm run demo
```

Without Docker (requires local PostgreSQL 16 and Redis 7):

```bash
cp .env.example .env
npm ci
npm run build
npm run migration:run
npm run seed
npm run start:prod
```

In another terminal, run the walkthrough:

```bash
npm run demo
```

Swagger docs are served at `http://localhost:3000/docs` and health checks at `http://localhost:3000/health`.

## Status

Full architecture notes, API reference, and design decisions are next.
