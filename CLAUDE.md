# CLAUDE.md
Stack: Node, TypeScript, Express, PostgreSQL, Prisma, Zod, pino, Vitest + Supertest. Modular monolith.
Module layout: src/modules/<name>/{routes,controller,service,repository,schema}.ts
Rules: controllers thin; services hold business logic; only repositories touch Prisma; no `any`; named exports.
Errors: throw AppError subclasses; response shape { success, data } or { success:false, error:{code,message,details?} }.
Validation: Zod via validate({body,query,params}) middleware.
Lists: paginated (page, limit<=100, default 20) returning { data, meta:{page,limit,total} }.
Money: Prisma Decimal, serialized as string. IDs: UUID. Timestamps: createdAt/updatedAt.
Deletes: soft (isActive=false) for catalogue/location entities.
Agent behavior: batch commands, write many files per call, no narration, no extra docs, verify once at end, final reply max 10 lines.

## Repo specifics
- Prisma 7: client is generated to src/generated/prisma (import from there); pg driver adapter in src/config/prisma.ts; datasource URL in prisma.config.ts. After schema edits: `npx prisma migrate dev --name <name>` then `npx prisma generate`. Never edit an applied migration; add a new one. CHECK constraints and functional/partial indexes go in the migration SQL.
- validate() replaces req.body/req.params with parsed values and redefines req.query. Controllers read them from req normally.
- All stock changes go through inventoryService.applyMovement(tx, input) inside runInTransaction. Never write the Inventory table elsewhere.
- Modules call other modules' services or repositories, never their Prisma calls.
- Status changes use compare-and-set: UPDATE ... WHERE id=? AND status=<expected> RETURNING. Zero rows => 409 INVALID_STATE.
- Money: Prisma.Decimal arithmetic only, never JS floats. Raw SQL aggregates must be cast (::int, ::text) so no BigInt or Decimal objects reach JSON.
- Lock ordering: when one transaction touches several Inventory rows, process them sorted by (locationId, productId) to avoid deadlocks.
- Tests: Vitest + Supertest, real DB inventory_test (port 5433), truncateAll() in beforeEach, shared factories in tests/helpers/factories.ts. Every milestone ends with typecheck and the full suite green.
- Reference types for ledger rows live in src/shared/constants/references.ts.
- The ledger (InventoryTransaction) and AuditLog are append-only: DB triggers reject UPDATE/DELETE. Tests that must backdate rows use `SET LOCAL session_replication_role = replica` inside one transaction (see tests/helpers/reportFixture.ts).
- Every ledger row that moves quantity carries unitCost; Inventory.averageCost is the weighted average (formula in docs/architecture.md). Pass unitCost to applyMovement for increases when the cost is known.
- Services that must tell the outside world call `outboxService.emit(tx, type, payload, dedupeKey)` inside the business transaction; never fire HTTP from a service.
- runInTransaction retries deadlocks: callbacks must contain only database work.
- New endpoints must be added to `endpoints` in src/docs/openapi.ts and `npm run docs:api` re-run (tests compare the OpenAPI document and docs/api-endpoints.md with the mounted routers).
- State-changing POSTs support `Idempotency-Key`; the middleware is global under /api/v1, nothing per route is needed.
