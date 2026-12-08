# Retail Inventory Management System (Backend)

A REST API for retail inventory: catalogue, locations, stock with an append-only ledger, procurement, transfers between locations, sales, returns, physical counts, valuation and reporting.

It is a modular monolith written in TypeScript on Express 5, PostgreSQL 16 and Prisma 7. There is no authentication (see [Deferred](#deferred)).

Further reading:

- [docs/architecture.md](docs/architecture.md): ledger, valuation rules, workflows, reliability features, observability, operational requirements
- [docs/er-diagram.md](docs/er-diagram.md): entity relationship diagram and database constraints
- [docs/api-endpoints.md](docs/api-endpoints.md): every endpoint (generated), also served as Swagger UI at `/docs` and as OpenAPI at `/docs.json`
- [.env.production.example](.env.production.example): every environment variable

## What is implemented

| Area | Capabilities |
| --- | --- |
| Catalogue | Categories, brands, products with SKU, optional unique barcode, variants (a product can point at a parent product, with free-form attributes), base unit plus alternative units with conversion factors. Soft delete. |
| Locations | Stores and warehouses, activate and deactivate (blocked while stock is held). |
| Stock | Balance per product and location, append-only ledger, receive, adjust, reservations, availability, history (offset and cursor pagination), location inventory view. |
| Integrity | Atomic conditional SQL for every stock change, CHECK constraints, database triggers that make the ledger and audit log append-only, deadlock retry, idempotency keys, reconciliation of balances and cost against the ledger. |
| Procurement | Suppliers, purchase orders (draft, submit, cancel, close), goods receipts with partial receipts, purchase returns to suppliers (draft, ship, credit, cancel). |
| Transfers | Draft, approve (reserves), dispatch, receive with received, damaged and missing quantities, cancel and reject. Stock in transit is reported. |
| Sales | Customers, sales orders with order-level discount and tax, reservation on create, simulated payments, fulfil, cancel with refund, sales returns with refund and optional restock. |
| Counts | Physical stock counts that post variances as adjustments. |
| Valuation | Weighted average cost tracked through receipts, transfers, adjustments, sales and returns; valuation report by weighted average or current cost. |
| Reports | Inventory summary, low stock, stock valuation, in transit, sales summary, product movement, purchases. |
| Reliability | Request timeout, idempotent retries, transactional outbox with signed webhook delivery, background jobs (outbox, key purge, reconciliation), graceful shutdown. |
| Auditability | Audit log of state-changing calls, request correlation ids, redacted structured logs, health and readiness checks, Prometheus metrics. |
| Operations | Multi-stage Docker image, compose profile for the app, migrations as a separate step, production configuration validation, Swagger UI. |

## Tech stack

| Area | Choice |
| --- | --- |
| Runtime | Node.js 26 (see `.nvmrc`, `engines`) |
| Language | TypeScript 7, strict, CommonJS output |
| Web | Express 5, helmet, compression, cors, express-rate-limit |
| Database | PostgreSQL 16, Prisma 7 with `@prisma/adapter-pg` |
| Validation and docs | Zod 4, `@asteasolutions/zod-to-openapi`, swagger-ui-express |
| Logging | pino, pino-http |
| Tests | Vitest 5, Supertest, real PostgreSQL (no database mocks) |

## Project structure

```
src/
  app.ts, server.ts        app factory (buildApp), mounts, process lifecycle
  config/                  env schema and validation, logger, prisma client
  middleware/              validate, idempotency, auditLog, requestTimeout, metrics, errors
  observability/           metrics registry
  jobs/                    in-process scheduler
  docs/                    OpenAPI generation from the Zod schemas
  shared/                  errors, pagination, cursor, document numbers, transactions
  modules/<name>/          routes, controller, service, repository, schema (+ pure rule files)
prisma/                    schema and migrations (CHECK constraints, indexes, triggers live in the SQL)
tests/                     unit (no database), integration, e2e (real database)
docs/                      architecture, ER diagram, generated endpoint list
```

Modules: categories, brands, products, locations, inventory, suppliers, purchase-orders, goods-receipts, purchase-returns, transfers, customers, sales-orders, sales-returns, stock-counts, reports, audit-logs, outbox, metrics, health.

## Getting started

Prerequisites: Node.js 26, npm, Docker (or any PostgreSQL 16).

```bash
npm install
cp .env.example .env
docker-compose up -d                 # PostgreSQL only, host port 5433
docker exec inventory-postgres psql -U inventory -d inventory -c "CREATE DATABASE inventory_test"   # once
npx prisma generate
npm run db:migrate
npm run dev                          # http://localhost:3000, docs at /docs
```

Run the whole stack in containers (API plus a one-shot migration job):

```bash
cp .env.docker.example .env.docker
docker-compose --profile app up --build
```

`docker-compose up -d` without the profile still starts PostgreSQL only. The API never runs migrations on startup.

## Configuration

Variables are validated with Zod at startup; invalid configuration prints every problem and exits. Defaults are shown; see `.env.production.example` for commentary.

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | development | development, test or production |
| `PORT` | 3000 | HTTP port |
| `DATABASE_URL` | required | PostgreSQL connection string |
| `DATABASE_URL_TEST` | none | Test database, used only by the test suite |
| `LOG_LEVEL` | info | fatal, error, warn, info, debug, trace, silent |
| `CORS_ORIGINS` | none | Comma-separated origins. Required in production, no wildcard. Unset outside production allows any origin. |
| `TRUST_PROXY` | off | Number of proxies, true, or subnet list |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | 300 / 60000 | Requests per client per window. 0 disables. Health and metrics are exempt. |
| `REQUEST_TIMEOUT_MS` | 30000 | Slower requests are answered with 503 |
| `DB_POOL_MAX` | 10 | Connection pool size |
| `DB_STATEMENT_TIMEOUT_MS` | 30000 | Per-statement timeout. 0 disables. |
| `ENABLE_DOCS` | false | Expose `/docs` and `/docs.json` in production (always on elsewhere) |
| `OUTBOX_WEBHOOK_URL` / `OUTBOX_WEBHOOK_SECRET` | none | Enables the outbox. The secret (16+ characters) signs every delivery. |
| `JOBS_ENABLED` | true | Run background jobs inside the API process |

## npm scripts

| Script | Purpose |
| --- | --- |
| `dev` | Run with auto-reload (`tsx watch`) |
| `build`, `start` | Compile to `dist`, run it |
| `typecheck`, `typecheck:test` | Type check `src`, or `src` plus tests |
| `test` | All tests (unit, integration, e2e) |
| `test:unit`, `test:integration`, `test:e2e` | One project |
| `test:coverage` | Tests with v8 coverage and a per-module line summary |
| `db:migrate`, `db:migrate:dev`, `db:status` | `prisma migrate deploy`, `migrate dev`, `migrate status` |
| `docs:api` | Regenerate `docs/api-endpoints.md` |

No formatter or linter is configured (see [Deferred](#deferred)).

## API conventions

- Success: `{ "success": true, "data": ... }`. Offset lists add `meta: { page, limit, total }` (limit at most 100, default 20). Cursor lists (`/audit-logs`, `/inventory/history?mode=cursor`) add `meta: { limit, nextCursor }`.
- Errors: `{ "success": false, "error": { "code", "message", "details"? } }`. Validation failures are 400 `VALIDATION_ERROR` with `{ location, field, message }` details; unknown ids are 404; state and stock conflicts are 409 (`INVALID_STATE`, `INSUFFICIENT_STOCK`, `INSUFFICIENT_RESERVATION`, `OVER_RECEIPT`, `OVER_RETURN`, `PAYMENT_REQUIRED`, `COUNT_INCOMPLETE`, `DUPLICATE_*`, ...); oversized bodies are 413; rate limiting is 429; timeouts are 503.
- Money is a decimal string. All arithmetic uses decimals, never floats.
- `Idempotency-Key: <value>` on any POST makes retries safe (see architecture doc). `X-Actor: <name>` labels audit entries and is self-reported.
- Every response carries `x-request-id` (an incoming value is honoured).
- Permissions: none. Every endpoint is open to any caller that can reach the API.

The full endpoint list is in [docs/api-endpoints.md](docs/api-endpoints.md).

## Inventory workflows in short

1. **Receive.** Purchase order lines are received by goods receipt (partial receipts allowed, over-receipt refused). Manual receive is for opening stock. Each receipt raises the weighted average cost.
2. **Move.** A transfer reserves stock at the source on approval, takes it out on dispatch, and adds only the received quantity at the destination; damaged and missing units are recorded. In-transit stock is visible in `/reports/in-transit`.
3. **Sell.** Creating a sales order reserves stock (all-or-nothing). Confirm, pay, fulfil consumes the reservation. Cancelling releases it and refunds a payment. A fulfilled order can be returned, with a refund and optional restock.
4. **Return to supplier.** A purchase return is drafted against received goods, shipped (stock leaves at average cost) and credited.
5. **Count.** Open a count, record physical quantities, post: variances become adjustments.
6. **Verify.** `GET /api/v1/inventory/reconciliation` replays the ledger and compares balances and average cost.

Valuation rules, state machines and the idempotency, outbox and job semantics are specified in [docs/architecture.md](docs/architecture.md).

## Testing

```bash
npm run typecheck && npm run typecheck:test && npm test
```

- `tests/unit`: pure logic with no database (state machines, totals and rounding, refunds, units, reconciliation replay, cursors, schemas, error mapping, env validation, production middleware, OpenAPI route coverage).
- `tests/integration`: every module against a real PostgreSQL test database (`inventory_test`), including concurrency, rollback, idempotency, ledger immutability, the outbox with a real local webhook receiver, jobs and cost tracking.
- `tests/e2e`: multi-module workflows (full retail cycle with report reconciliation, cancellations, contention).

Projects run serially against one database; each test starts from truncated tables. Test data is created through factories and the API, with fixed values.

## Deployment notes

- Build the image with `docker build --target runtime .` and the migration image with `--target migrate`. The runtime image runs as a non-root user and has a health check on `/health/live`.
- Order of operations for a release: run migrations, then roll the API. New migrations are additive.
- Production checklist and alerting guidance: [docs/architecture.md](docs/architecture.md#operational-requirements).

## Deferred

Not implemented, with reasons and remaining work in [docs/architecture.md](docs/architecture.md#deferred-with-reasons): authentication and tenant isolation, warehouse bins, lot and serial tracking, FIFO valuation, a real payment provider with webhooks, lint and format tooling, and ledger entries for written-off returns.
