# Retail Inventory Management System (Backend)

A REST API backend for managing retail inventory: a product catalogue (categories, brands, products), physical locations (stores and warehouses), and stock levels per product per location, with a full append-only ledger of every stock movement.

It is built as a modular monolith with Node.js, TypeScript, Express, PostgreSQL and Prisma.

## Table of contents

1. [Project status](#project-status)
2. [Tech stack](#tech-stack)
3. [Architecture](#architecture)
4. [Project structure](#project-structure)
5. [Getting started](#getting-started)
6. [Configuration](#configuration)
7. [npm scripts](#npm-scripts)
8. [Database](#database)
9. [Conventions](#conventions)
10. [API reference](#api-reference)
11. [Inventory design](#inventory-design)
12. [Error handling](#error-handling)
13. [Validation](#validation)
14. [Logging](#logging)
15. [Testing](#testing)
16. [Known limitations and notes](#known-limitations-and-notes)
17. [Roadmap](#roadmap)

## Project status

| Milestone | Scope | State |
|-----------|-------|-------|
| 1 | Application foundation: project setup, TypeScript, Express, environment config, PostgreSQL, Prisma, global error handling, Zod validation, logging, health check | Done |
| 2 | Product and location management: categories, brands, products, locations, ER diagram, integration tests | Done |
| 3 | Inventory core: inventory balances, transaction ledger, receive, adjust, availability, history, location inventory view, concurrency tests | Done |
| 4 and later | Procurement, transfers, sales, authentication | Not started |

Procurement (goods receipt against purchase orders), transfers between locations, sales, reservations and authentication are intentionally not built yet. The schema and the stock movement function are designed so those milestones can reuse them.

## Tech stack

| Area | Choice |
|------|--------|
| Runtime | Node.js (developed on v26) |
| Language | TypeScript 7 (strict mode, CommonJS output, target ES2022) |
| Web framework | Express 5 |
| Database | PostgreSQL 16 |
| ORM | Prisma 7.10 with the `prisma-client` generator and the `@prisma/adapter-pg` driver adapter (`pg`) |
| Validation | Zod 4 |
| Logging | pino and pino-http (pino-pretty in development) |
| Config | dotenv, validated with Zod |
| Other | cors |
| Dev runner | tsx (`tsx watch`) |
| Testing | Vitest 5 and Supertest, against a real PostgreSQL test database (no mocks) |
| Local infrastructure | Docker Compose (PostgreSQL only) |

## Architecture

The code is a modular monolith. Each business area lives in its own folder under `src/modules`, and every module follows the same layered layout:

```
src/modules/<name>/
  <name>.routes.ts       Express router, wires validation middleware to controller methods
  <name>.controller.ts   Thin HTTP layer: reads the request, calls the service, shapes the response
  <name>.service.ts      Business logic and rules
  <name>.repository.ts   The only layer that talks to Prisma or the database
  <name>.schema.ts       Zod schemas and the TypeScript types inferred from them
```

Rules:

- Controllers are thin. They contain no business logic.
- Services hold business logic and throw typed errors.
- Only repositories touch Prisma. (Services may import the `Prisma` namespace for types and error classes.)
- There is no separate DTO layer. Zod schemas double as request contracts and inferred types.
- No `any`. Named exports only.
- Modules may use another module's repository when they need its data (for example, the products service checks categories and brands through their repositories).

## Project structure

```
inventory-management/
  CLAUDE.md                     Project conventions (also readable by humans)
  README.md
  docker-compose.yml            PostgreSQL 16 service
  package.json
  prisma.config.ts              Prisma 7 configuration (schema path, datasource URL)
  tsconfig.json
  vitest.config.ts
  .env / .env.example
  docs/
    er-diagram.md               Mermaid ER diagram of the catalogue and location tables
  prisma/
    schema.prisma
    migrations/
      20261207173833_catalogue_and_locations/
      20261207174736_inventory_core/
  src/
    app.ts                      Express app (no listen call)
    server.ts                   Entry point, graceful shutdown
    config/
      env.ts                    Zod-validated environment
      logger.ts                 pino logger
      prisma.ts                 Singleton PrismaClient
    middleware/
      errorHandler.ts
      notFound.ts
      validate.ts
    shared/
      errors/AppError.ts        AppError and subclasses
      schemas/common.ts         id param, pagination, boolean query, money schemas
      utils/asyncHandler.ts
      utils/pagination.ts
      utils/transaction.ts      runInTransaction helper
    modules/
      health/
      categories/
      brands/
      products/
      locations/
      inventory/
    generated/prisma/           Generated Prisma client (git-ignored)
  tests/
    setup.ts                    Test env, migrations, truncate helper
    categories.test.ts
    brands.test.ts
    products.test.ts
    locations.test.ts
    inventory.test.ts
```

## Getting started

### Prerequisites

- Node.js and npm
- Docker (for the local PostgreSQL), or any reachable PostgreSQL 16 instance

### Setup

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file
cp .env.example .env

# 3. Start PostgreSQL
docker-compose up -d

# 4. Create the test database (one time)
docker exec inventory-postgres psql -U inventory -d inventory -c "CREATE DATABASE inventory_test"

# 5. Generate the Prisma client and apply migrations
npx prisma generate
npx prisma migrate deploy

# 6. Run the API in watch mode
npm run dev
```

The API listens on `http://localhost:3000`. Check it with:

```bash
curl localhost:3000/health
```

Notes:

- On machines where the Compose plugin is not installed, use the standalone `docker-compose` command (as above) instead of `docker compose`.
- PostgreSQL is published on host port **5433**, not the default 5432, because 5432 was already in use by another container on the original development machine. Change the mapping in `docker-compose.yml` and the URLs in `.env` if you prefer 5432.
- Compose creates the `inventory` database. The `inventory_test` database must be created manually (step 4).

### Production build

```bash
npm run build
npm start
```

`build` compiles `src` into `dist` and `start` runs `dist/server.js`. Make sure migrations have been applied (`npx prisma migrate deploy`) and the environment variables are set.

## Configuration

Environment variables are loaded with dotenv and validated with Zod in `src/config/env.ts`. If validation fails, the process prints each problem and exits with code 1.

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | No | `development` | One of `development`, `test`, `production` |
| `PORT` | No | `3000` | HTTP port |
| `DATABASE_URL` | Yes | none | PostgreSQL connection string for the application |
| `DATABASE_URL_TEST` | No | none | PostgreSQL connection string for the test database (required to run tests) |
| `LOG_LEVEL` | No | `info` | One of `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |

`.env.example` ships with:

```
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://inventory:inventory@localhost:5433/inventory?schema=public
LOG_LEVEL=debug
DATABASE_URL_TEST=postgresql://inventory:inventory@localhost:5433/inventory_test?schema=public
```

The `.env` file is git-ignored.

### Docker Compose

`docker-compose.yml` defines a single `postgres:16` service:

- Container name `inventory-postgres`
- User, password and database all set to `inventory`
- Host port 5433 mapped to container port 5432
- Named volume `pgdata` for persistence
- A `pg_isready` healthcheck (5 second interval, 10 retries)

## npm scripts

| Script | Command | Purpose |
|--------|---------|---------|
| `dev` | `tsx watch src/server.ts` | Run with auto-reload |
| `build` | `tsc` | Compile to `dist` |
| `start` | `node dist/server.js` | Run the compiled build |
| `typecheck` | `tsc --noEmit` | Type check `src` |
| `test` | `vitest run` | Run all tests once |
| `test:watch` | `vitest` | Run tests in watch mode |

Typecheck covers `src` only. Test files are executed by Vitest and are not type checked.

## Database

### Prisma 7 specifics

- The generator is `prisma-client` with `moduleFormat = "cjs"` and output to `src/generated/prisma` (git-ignored). Run `npx prisma generate` after cloning and after schema changes.
- The datasource URL is supplied through `prisma.config.ts` (it reads `DATABASE_URL`), not in `schema.prisma`.
- Prisma 7 requires a driver adapter. The client is created with `@prisma/adapter-pg` in `src/config/prisma.ts`.
- Migrations: `npx prisma migrate dev` in development, `npx prisma migrate deploy` in CI and production.

### Entity relationship diagram

The catalogue and location tables are documented in [docs/er-diagram.md](docs/er-diagram.md) as a Mermaid `erDiagram` (full column lists). The condensed relationship view below also includes the Milestone 3 inventory tables:

```mermaid
erDiagram
    Category ||--o{ Product : "has"
    Brand ||--o{ Product : "has"
    Product ||--o{ Inventory : "stocked as"
    Location ||--o{ Inventory : "holds"
    Product ||--o{ InventoryTransaction : "recorded in"
    Location ||--o{ InventoryTransaction : "recorded in"
```

Inventory and InventoryTransaction were added in Milestone 3 and are described below. They reference Product and Location, all with `onDelete: Restrict`.

### Tables

All tables use UUID primary keys and have `createdAt` and `updatedAt` timestamps (the ledger table has only `createdAt`).

**Category** and **Brand** (identical shape)

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| name | text | Unique. Case-insensitive uniqueness is enforced in the service |
| description | text, nullable | |
| isActive | boolean | Default true |
| createdAt, updatedAt | timestamp | |

**Product**

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| sku | text | Unique, immutable after creation |
| name | text | Indexed |
| description | text, nullable | |
| categoryId | uuid | FK to Category, onDelete Restrict, indexed |
| brandId | uuid | FK to Brand, onDelete Restrict, indexed |
| unitPrice | Decimal(12,2) | CHECK >= 0 |
| costPrice | Decimal(12,2) | CHECK >= 0 |
| reorderLevel | int | Default 0, CHECK >= 0 |
| unit | text | Default `PCS` |
| isActive | boolean | Default true |
| createdAt, updatedAt | timestamp | |

**Location**

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| code | text | Unique, stored uppercase |
| name | text | |
| type | enum `LocationType` | `STORE` or `WAREHOUSE`, indexed, immutable after creation |
| address | text, nullable | |
| city | text, nullable | |
| isActive | boolean | Default true |
| createdAt, updatedAt | timestamp | |

**Inventory**

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| productId | uuid | FK to Product, onDelete Restrict |
| locationId | uuid | FK to Location, onDelete Restrict, indexed |
| quantityOnHand | int | Default 0, CHECK >= 0 |
| quantityReserved | int | Default 0, CHECK >= 0 and CHECK <= quantityOnHand |
| createdAt, updatedAt | timestamp | |

Unique constraint on `(productId, locationId)`. Available quantity is `quantityOnHand - quantityReserved`. It is computed, never stored.

**InventoryTransaction** (append-only ledger)

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | Primary key |
| productId | uuid | FK to Product, onDelete Restrict |
| locationId | uuid | FK to Location, onDelete Restrict |
| type | enum `InventoryTransactionType` | See below |
| quantityChange | int | Signed, CHECK <> 0 |
| balanceAfter | int | quantityOnHand after the movement |
| reservedAfter | int | quantityReserved after the movement |
| referenceType | text, nullable | |
| referenceId | text, nullable | |
| reason | text, nullable | |
| createdAt | timestamp | |

Indexes: `(productId, locationId, createdAt)` and `(referenceType, referenceId)`.

`InventoryTransactionType` values: `RECEIPT`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `TRANSFER_OUT`, `TRANSFER_IN`, `SALE`, `RESERVE`, `RELEASE`. The transfer, sale and reservation types exist in the enum for later milestones. `RESERVE` and `RELEASE` are currently rejected by the movement function as not supported yet.

### Database-level constraints

These are written as raw SQL in the migrations (Prisma cannot express CHECK constraints):

- `Product`: `unitPrice >= 0`, `costPrice >= 0`, `reorderLevel >= 0`
- `Inventory`: `quantityOnHand >= 0`, `quantityReserved >= 0`, `quantityReserved <= quantityOnHand`
- `InventoryTransaction`: `quantityChange <> 0`

Because these live in the database, negative stock cannot occur even if application code has a bug.

## Conventions

- **IDs:** UUID.
- **Timestamps:** `createdAt` and `updatedAt`.
- **Money:** Prisma `Decimal`, serialized in JSON as a string (for example `"19.99"`). Input accepts a number or a string, non-negative, up to 10 integer digits and 2 decimals.
- **Soft deletes:** catalogue and location entities are never physically removed. A "delete" sets `isActive = false`.
- **Pagination:** list endpoints accept `page` (default 1) and `limit` (default 20, maximum 100).
- **Response shapes:**
  - Success: `{ "success": true, "data": ... }`
  - Paginated success: `{ "success": true, "data": [...], "meta": { "page": 1, "limit": 20, "total": 42 } }`
  - Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": ... } }` (`details` is optional)
- **Health check exception:** `GET /health` returns a bare object, not the `{ success, data }` envelope.
- **Base path:** all business endpoints live under `/api/v1`.

## API reference

Base URL: `http://localhost:3000`. All request and response bodies are JSON. ID path parameters must be valid UUIDs, otherwise the API returns 400.

### Health

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Runs `SELECT 1` through Prisma |

200 response:

```json
{ "status": "ok", "uptime": 12.34, "timestamp": "2026-12-07T17:35:34.176Z", "database": "up" }
```

If the database is unreachable the response is 503 with `"status": "error"` and `"database": "down"`.

### Categories and brands

Both resources have the same endpoints. Replace `categories` with `brands` for brands.

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/v1/categories` | Create. Returns 201 |
| GET | `/api/v1/categories` | List. Query: `page`, `limit`, `search` (name, case-insensitive contains), `isActive` (`true` or `false`) |
| GET | `/api/v1/categories/:id` | Get one. 404 if missing |
| PATCH | `/api/v1/categories/:id` | Update. At least one field required |
| DELETE | `/api/v1/categories/:id` | Soft delete (sets `isActive` to false) |

Create body:

```json
{ "name": "Electronics", "description": "optional" }
```

Rules:

- `name`: trimmed, 1 to 100 characters. Duplicate names (case-insensitive) return 409 with code `DUPLICATE_NAME`.
- `description`: trimmed, up to 500 characters. May be set to `null` on update.
- PATCH accepts `name`, `description` and `isActive`. Unknown keys are rejected with 400.
- DELETE, or PATCH with `isActive: false`, returns 409 with code `CATEGORY_IN_USE` (or `BRAND_IN_USE` for brands) if any active product references it. The details contain `activeProducts` with the count.
- Deleting an already inactive entity is allowed and returns it unchanged.

### Products

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/v1/products` | Create. Returns 201 |
| GET | `/api/v1/products` | List. Query: `page`, `limit`, `search` (name or SKU, case-insensitive contains), `categoryId`, `brandId`, `isActive` |
| GET | `/api/v1/products/:id` | Get one, including `category` and `brand` |
| PATCH | `/api/v1/products/:id` | Update. At least one field required |
| DELETE | `/api/v1/products/:id` | Soft delete |

Create body:

```json
{
  "sku": "sku-001",
  "name": "Widget",
  "description": "optional",
  "categoryId": "uuid",
  "brandId": "uuid",
  "unitPrice": 19.99,
  "costPrice": "12.50",
  "reorderLevel": 5,
  "unit": "PCS"
}
```

Rules:

- `sku`: trimmed and uppercased, 3 to 50 characters, only `A-Z`, `0-9`, `-` and `_`. Required. The example above is stored as `SKU-001`.
- Duplicate SKU (any casing) returns 409 with code `DUPLICATE_SKU`. This is checked in the service, with a fallback that maps a database unique violation (Prisma `P2002`) to the same error to cover races.
- `sku` is immutable. Sending it in a PATCH returns 400 (update schemas reject unknown keys).
- `categoryId` and `brandId` must reference existing, active records, otherwise 400 with a field-level detail. They are re-checked on update only when changed.
- `unitPrice` and `costPrice`: non-negative, up to 2 decimals. There is deliberately no rule that cost must be less than or equal to price.
- `reorderLevel`: integer, 0 or more, default 0. `unit`: 1 to 20 characters, default `PCS`.
- `description` may be set to `null` on update.
- Responses include `category` and `brand` objects.

### Locations

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/v1/locations` | Create. Returns 201 |
| GET | `/api/v1/locations` | List. Query: `page`, `limit`, `search` (name, code or city), `type`, `isActive` |
| GET | `/api/v1/locations/:id` | Get one |
| PATCH | `/api/v1/locations/:id` | Update `code`, `name`, `address`, `city` |
| PATCH | `/api/v1/locations/:id/activate` | Idempotent. Returns the updated location |
| PATCH | `/api/v1/locations/:id/deactivate` | Idempotent. Returns the updated location |
| GET | `/api/v1/locations/:id/inventory` | Stock held at this location (see below) |

Create body:

```json
{ "code": "st-01", "name": "Main Store", "type": "STORE", "address": "optional", "city": "Pune" }
```

Rules:

- `code`: trimmed and uppercased, 2 to 20 characters, only `A-Z`, `0-9`, `-` and `_`. Duplicate returns 409 with code `DUPLICATE_CODE`.
- `type`: `STORE` or `WAREHOUSE`. Immutable. Sending `type` in a PATCH returns 400.
- There is no DELETE endpoint for locations. Use deactivate.

`GET /api/v1/locations/:id/inventory`:

- Query: `page`, `limit`, `search` (product name or SKU), `lowStockOnly` (`true` returns only rows where available quantity is less than or equal to the product's `reorderLevel`).
- Returns 404 if the location does not exist.
- Each row: `productId`, `sku`, `name`, `unit`, `reorderLevel`, `onHand`, `reserved`, `available`. Sorted by product name.

### Inventory

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/v1/inventory/receive` | Add stock (type `RECEIPT`). Returns 201 |
| POST | `/api/v1/inventory/adjust` | Manual correction up or down. Returns 201 |
| GET | `/api/v1/inventory/availability` | Current quantities |
| GET | `/api/v1/inventory/history` | Paginated ledger, newest first |

There are no update or delete endpoints for transactions. The ledger is append-only.

**POST /api/v1/inventory/receive**

```json
{ "productId": "uuid", "locationId": "uuid", "quantity": 10, "reason": "optional", "referenceId": "optional" }
```

`quantity` is an integer from 1 to 1,000,000. If `referenceId` is given, `referenceType` is stored as `EXTERNAL`.

**POST /api/v1/inventory/adjust**

```json
{ "productId": "uuid", "locationId": "uuid", "quantityChange": -3, "reason": "Damaged in storage" }
```

`quantityChange` is a non-zero integer (positive or negative, absolute value up to 1,000,000). `reason` is required. A positive value is recorded as `ADJUSTMENT_IN`, a negative one as `ADJUSTMENT_OUT`. An adjustment that would take available stock below zero, or below the reserved quantity, is rejected with 409.

Both write endpoints respond with:

```json
{
  "success": true,
  "data": {
    "balance": { "onHand": 8, "reserved": 0, "available": 8 },
    "transaction": {
      "id": "uuid", "productId": "uuid", "locationId": "uuid",
      "type": "ADJUSTMENT_OUT", "quantityChange": -3,
      "balanceAfter": 8, "reservedAfter": 0,
      "referenceType": null, "referenceId": null, "reason": "Damaged in storage",
      "createdAt": "2026-12-07T17:40:00.000Z"
    }
  }
}
```

Errors specific to movements:

| Situation | Status | Code |
|-----------|--------|------|
| Product or location does not exist | 404 | `NOT_FOUND` |
| Product is inactive | 409 | `PRODUCT_INACTIVE` |
| Location is inactive | 409 | `LOCATION_INACTIVE` |
| Not enough available stock | 409 | `INSUFFICIENT_STOCK` (details: `{ requested, available }`) |
| Movement type not supported yet (`RESERVE`, `RELEASE`) | 400 | `VALIDATION_ERROR` |

**GET /api/v1/inventory/availability**

Query: `productId` (optional), `locationId` (optional).

- Both given: returns `{ productId, locationId, onHand, reserved, available }`.
- Only `productId`: returns totals across all locations plus a `locations` array with `locationId`, `code`, `name`, `onHand`, `reserved`, `available` for each.
- Only `locationId`, or neither: returns totals only.
- A missing inventory row means all zeros, never 404.

**GET /api/v1/inventory/history**

Query: `productId`, `locationId`, `type`, `from`, `to` (ISO dates, inclusive), `page`, `limit`. Sorted by `createdAt` descending, then `id` descending.

## Inventory design

These are the non-negotiable principles behind the inventory module.

1. **One write path.** `Inventory.quantityOnHand` is never written directly by controllers or ad hoc code. Every change goes through `inventoryService.applyMovement(tx, input)`. Later milestones (goods receipt, transfers, sales) are meant to reuse it.
2. **Ledger in the same transaction.** Every balance change writes an `InventoryTransaction` row in the same database transaction. If either fails, both roll back.
3. **Negative stock is prevented in the database.** CHECK constraints reject negative quantities and reserved quantities above on-hand, regardless of application code.
4. **Concurrency safety comes from atomic SQL, not read-then-write in JavaScript.**

### applyMovement

```ts
applyMovement(tx, {
  productId, locationId, type, quantity,   // quantity: integer 1..1,000,000
  referenceType?, referenceId?, reason?
})
```

Steps:

1. Validate the quantity.
2. Check that the product and location exist and are active.
3. Apply the balance change with a single raw SQL statement (parameterized through `Prisma.sql`):
   - Increase types (`RECEIPT`, `ADJUSTMENT_IN`, `TRANSFER_IN`): `INSERT ... ON CONFLICT ("productId","locationId") DO UPDATE SET "quantityOnHand" = "Inventory"."quantityOnHand" + n ... RETURNING *`.
   - Decrease types (`ADJUSTMENT_OUT`, `TRANSFER_OUT`, `SALE`): `UPDATE "Inventory" SET "quantityOnHand" = "quantityOnHand" - n WHERE productId = p AND locationId = l AND "quantityOnHand" - "quantityReserved" >= n RETURNING *`. If no row comes back, throw `InsufficientStockError` (409).
4. Insert the `InventoryTransaction` using the balances from `RETURNING`.

`runInTransaction(fn)` in `src/shared/utils/transaction.ts` wraps `prisma.$transaction` with `ReadCommitted` isolation, a 15 second timeout and a 15 second max wait for a connection.

Because the decrease is a single conditional `UPDATE`, concurrent requests are serialized by the row lock and each one re-evaluates the condition. With 10 units in stock and 25 simultaneous requests to remove 1 unit, exactly 10 succeed and 15 receive 409.

## Error handling

All errors flow to a single `errorHandler` middleware, and unmatched routes go through `notFound`. Controller methods are wrapped with `asyncHandler` so rejected promises reach the handler.

Error classes in `src/shared/errors/AppError.ts`:

| Class | Status | Default code |
|-------|--------|--------------|
| `AppError` (base) | any | any |
| `NotFoundError` | 404 | `NOT_FOUND` |
| `ValidationError` | 400 | `VALIDATION_ERROR` |
| `ConflictError` | 409 | `CONFLICT` (a custom code can be passed) |
| `UnauthorizedError` | 401 | `UNAUTHORIZED` |
| `ForbiddenError` | 403 | `FORBIDDEN` |
| `InsufficientStockError` | 409 | `INSUFFICIENT_STOCK` |

The handler also normalizes:

- `ZodError`: 400 `VALIDATION_ERROR` with `details` listing `{ field, message }`.
- Prisma `P2002` (unique violation): 409 `CONFLICT`.
- Prisma `P2025` (record not found): 404 `NOT_FOUND`.
- Anything else: 500 `INTERNAL_ERROR`. The real message is shown outside production; in production it is replaced with "Internal server error" and no stack trace is leaked.

Error response example:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [{ "location": "body", "field": "sku", "message": "Only A-Z, 0-9, \"-\" and \"_\" are allowed" }]
  }
}
```

Error codes in use: `NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`, `INTERNAL_ERROR`, `DUPLICATE_NAME`, `DUPLICATE_SKU`, `DUPLICATE_CODE`, `CATEGORY_IN_USE`, `BRAND_IN_USE`, `PRODUCT_INACTIVE`, `LOCATION_INACTIVE`, `INSUFFICIENT_STOCK`. `UNAUTHORIZED` and `FORBIDDEN` classes exist but are unused until authentication is built.

## Validation

Request validation uses Zod through the `validate({ body?, query?, params? })` middleware (`src/middleware/validate.ts`):

- Each provided schema parses the matching part of the request.
- On success the parsed (coerced, trimmed, defaulted) value replaces the original on `req`. Because Express 5 makes `req.query` read-only, the middleware redefines the property.
- On failure, all issues from all parts are collected and forwarded as a `ValidationError` with `details` entries of `{ location, field, message }`.

Update (PATCH) schemas are strict: unknown keys, such as `sku` on products or `type` on locations, cause a 400.

Shared schemas in `src/shared/schemas/common.ts`: `idParamSchema` (UUID), `booleanQuerySchema` (`"true"` or `"false"` to boolean), `paginationQuerySchema` and `moneySchema`.

## Logging

- pino with the level taken from `LOG_LEVEL`.
- In development, output goes through `pino-pretty`. In other environments it is JSON.
- `pino-http` logs each request with a request id. The id is taken from an incoming `x-request-id` header if present, otherwise a UUID is generated. The id is also returned in the `x-request-id` response header.
- The error handler logs 5xx errors at `error` level and 4xx errors at `warn` level, using the request-scoped logger.
- Tests run with `LOG_LEVEL=silent`.

## Server lifecycle

`src/app.ts` builds and exports the Express app (request logger, CORS, JSON body parser, routes, 404 handler, error handler) and does not call `listen`. `src/server.ts` imports it and listens on `PORT`.

On `SIGINT` or `SIGTERM` the server stops accepting connections, waits for the HTTP server to close, disconnects Prisma, then exits. A 10 second timer forces exit if shutdown hangs.

## Testing

Tests are integration tests using Vitest and Supertest against a real PostgreSQL database (`inventory_test`). Nothing is mocked.

```bash
npm test
```

How it works:

- `tests/setup.ts` runs before every test file. It loads `.env`, sets `NODE_ENV=test` and `LOG_LEVEL=silent`, points `DATABASE_URL` at `DATABASE_URL_TEST`, and runs `prisma migrate deploy` once per process.
- It exports `truncateAll()`, which truncates every table (except `_prisma_migrations`) with `RESTART IDENTITY CASCADE`. Each test file calls it in `beforeEach`.
- Tests run serially in a single worker (`fileParallelism: false`, `maxWorkers: 1`) so test files do not clash on the shared database.
- `DATABASE_URL_TEST` must be set, or setup throws.

Current suite: 5 test files, 33 tests.

| File | Coverage |
|------|----------|
| `categories.test.ts`, `brands.test.ts` | One happy-path test (create, read, list with search and filter, update, soft delete) and one case-insensitive duplicate-name test each |
| `products.test.ts` | Create; duplicate SKU including different casing; invalid payload with field details; non-existent and inactive category; pagination and filters; get by id; update; SKU immutability; soft delete; deleting a category or brand with active products is blocked |
| `locations.test.ts` | Create STORE and WAREHOUSE; duplicate code; invalid type; idempotent activate and deactivate; type immutability; filters by type, status and search |
| `inventory.test.ts` | Receive creates row and ledger entry and accumulates; quantity bounds; adjust up and down; adjust below zero and below reserved; inactive and missing product or location; availability math and per-location breakdown; history filters and pagination; location inventory with `lowStockOnly`, search and 404; correct `balanceAfter` values |
| Concurrency (in `inventory.test.ts`) | 25 parallel `-1` adjustments against stock of 10 give exactly 10 successes and 15 conflicts, final balance 0, and the ledger sum equals the final balance. 20 parallel `+1` receives give a balance of 20 and 20 ledger rows |
| Atomicity (in `inventory.test.ts`) | A failure thrown after the balance update inside `runInTransaction` leaves both the balance and the ledger unchanged |
| Constraints (in `inventory.test.ts`) | Raw SQL that sets `quantityOnHand = -1` or `quantityReserved` above on-hand is rejected by the database |

## Known limitations and notes

- **No authentication or authorization yet.** All endpoints are open. The `UnauthorizedError` and `ForbiddenError` classes are placeholders for a later milestone.
- **No reservations yet.** `quantityReserved` exists in the schema and is respected by availability and decrease logic, but there is no API to reserve or release stock, and `RESERVE` and `RELEASE` movements are rejected. Tests set reserved quantities directly in the database to exercise the logic.
- **Category and brand name uniqueness is case-insensitive only at the service level.** The database unique index is case-sensitive, so two simultaneous requests with differently cased names could both pass the service check.
- **History ordering** relies on millisecond `createdAt` plus `id` as a tiebreaker. Two movements in the same millisecond are ordered by random id.
- **Wildcards in search.** Search terms are passed to `ILIKE` in the location inventory query, so `%` and `_` typed by a user act as wildcards.
- **Port 5433** is used for the local PostgreSQL, as explained under Getting started.
- **Test files are not type checked** by `npm run typecheck`.
- **Vitest config warning.** Vitest prints a harmless notice that the config is an ES module loaded as CommonJS.
- **Prisma version.** Prisma is pinned to the stable 7.10 line. The CLI's latest tag at setup time was an 8.0 release candidate, which was not used.
- **Generated and tooling files.** `src/generated`, `.env`, `node_modules` and `dist` are git-ignored, as are AI tooling folders (`.agents`, `.claude`, `.windsurf`) and `skills-lock.json`, which are not part of the application.
- **Stray file.** `prisma7.config.ts` is an unused leftover from `prisma init`. The real config is `prisma.config.ts`.

## Roadmap

Planned for later milestones, building on the existing movement function and schema:

- Procurement: purchase orders and goods receipt (reusing `RECEIPT` movements and `referenceType` and `referenceId`)
- Transfers between locations (using `TRANSFER_OUT` and `TRANSFER_IN`)
- Sales (using `SALE`)
- Stock reservation and release (`RESERVE`, `RELEASE`, and `quantityReserved`)
- Authentication and authorization

Project conventions for contributors and AI assistants are recorded in [CLAUDE.md](CLAUDE.md).
