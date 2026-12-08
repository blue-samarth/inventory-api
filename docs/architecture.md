# Architecture and operations

## Shape

A modular monolith. One Express 5 process, one PostgreSQL database, Prisma 7 with the `pg` driver adapter. Each module under `src/modules/<name>` has `routes`, `controller`, `service`, `repository` and `schema` files. Controllers are thin, services hold business rules, and only repositories talk to Prisma (services may use Prisma types, error classes and the transaction helper). Modules call each other's services or repositories, never each other's Prisma calls.

```
request
  -> request id + structured log (pino-http)
  -> helmet, compression, CORS allowlist, rate limit
  -> HTTP metrics, request timeout, JSON body (100kb)
  -> audit log (POST/PATCH/DELETE) -> idempotency (POST with Idempotency-Key)
  -> router -> validate (Zod) -> controller -> service -> repository -> PostgreSQL
  -> not found / error handler (one JSON error shape)
```

## The stock ledger

`Inventory` holds the current balance per `(product, location)`. `InventoryTransaction` is the append-only ledger. The only code that changes `Inventory` is `inventoryService.applyMovement(tx, input)`, always inside `runInTransaction`, so the balance change and its ledger row commit or roll back together.

- Each of increase, decrease, reserve, release and consume-reserved is one conditional SQL statement (`UPDATE ... WHERE onHand - reserved >= qty RETURNING`). Concurrent requests cannot oversell: the row lock serializes them and the condition is evaluated on the locked row.
- CHECK constraints are the last line of defence: `onHand >= 0`, `reserved >= 0`, `reserved <= onHand`.
- Triggers reject UPDATE and DELETE on `InventoryTransaction` and `AuditLog`.
- `runInTransaction` retries the whole callback (up to 3 attempts, with jitter) when PostgreSQL reports a deadlock or serialization failure. Callbacks must therefore contain only database work.
- Multi-row operations process lines sorted by product id so concurrent transactions lock rows in the same order.

Movement types: `RECEIPT`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `TRANSFER_OUT`, `TRANSFER_IN`, `SALE`, `SALE_RETURN`, `PURCHASE_RETURN`, `RESERVE`, `RELEASE`. Increases are `RECEIPT`, `ADJUSTMENT_IN`, `TRANSFER_IN`, `SALE_RETURN`; decreases are `ADJUSTMENT_OUT`, `TRANSFER_OUT`, `SALE`, `PURCHASE_RETURN`.

### Reconciliation

`GET /api/v1/inventory/reconciliation` replays the ledger of each inventory row in `seq` order and compares the result with the stored row: `quantityOnHand`, `quantityReserved`, `averageCost`, the `balanceAfter`/`reservedAfter` chain, and that the running balance never went negative. A background job runs the same scan every 6 hours under an advisory lock, logs an error and increments `inventory_reconciliation_mismatches_total` when it finds anything.

## Valuation rules

The strategy is **weighted average cost** per `(product, location)`, stored in `Inventory.averageCost` (4 decimal places) and recorded on every ledger row that moves quantity as `unitCost`.

- Increase at cost `c` of `q` units onto `n` units at average `a`: `a' = round((n * a + q * c) / (n + q), 4)`, half up. When `n` is 0 the average becomes `c`.
- Decrease: the units leave at the current average, which is recorded as the row's `unitCost`; the average does not change.
- Cost sources: goods receipt uses the purchase order line's `unitCost`; manual receive and positive adjustments use the supplied `unitCost`, else the current average, else the product `costPrice`; transfer receipt uses the average captured at dispatch (stored on the transfer item), so cost follows the goods; sale returns that are restocked and stock count surpluses use the current average.
- Damaged and missing units on a transfer leave the source at cost and never reach the destination: the value disappears from the ledger, which is visible in `product-movement`.
- Written-off sales returns (`restock: false`) do not touch stock or the ledger.
- Reports: `GET /api/v1/reports/stock-valuation` defaults to `method=current-cost` (on hand x product cost price, unchanged behaviour). `method=weighted-average` values stock at `averageCost`. `GET /api/v1/reports/in-transit` values stock on the road at the dispatch cost.
- Consistency: the average is a pure function of the ledger, so reconciliation recomputes it and compares. Stock created before this feature was valued at the product's cost price at migration time.
- FIFO is not implemented (see Deferred).

## Workflows and state machines

Every status change is lock-then-compare-and-set: `SELECT ... FOR UPDATE`, check the transition map, then `UPDATE ... WHERE id = ? AND status = <expected>`. A zero-row result is a 409 `INVALID_STATE`. The transition maps are pure modules covered by unit tests.

| Aggregate | States | Notes |
| --- | --- | --- |
| Purchase order | DRAFT, SUBMITTED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED, CLOSED | Receipts increase stock at the line cost; over-receipt is refused. |
| Purchase return | DRAFT, SHIPPED, CREDITED, CANCELLED | Quantity capped at received minus other live returns. Shipping removes stock at the average cost and fails whole on shortage. Credit amount = quantity x PO line cost. |
| Stock transfer | DRAFT, APPROVED, REJECTED, DISPATCHED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED | Approve reserves at the source; dispatch consumes the reservation; receive accounts for received, damaged and missing. Stock between dispatch and receipt is "in transit". |
| Sales order | PENDING, CONFIRMED, FULFILLED, CANCELLED | Create reserves stock. Fulfil requires payment. Cancel releases stock and refunds a payment. |
| Payment status | UNPAID, PAID, FAILED, REFUNDED, PARTIALLY_REFUNDED | Payments are simulated (no provider). |
| Sales return | single step (created complete) | Only FULFILLED orders. Refund = line share of what was paid (after discount, including tax), never more than the order total. Restock or write off per line. |
| Stock count | OPEN, POSTED, CANCELLED | Snapshot on open; post applies `counted - snapshot` as adjustments so movements since the snapshot are preserved. A shortfall that would cut into reserved stock fails the whole post. |

Sales order pricing: `subtotal = sum(line prices)`, `tax = round((subtotal - discount) * taxRate / 100, 2)` half up, `total = subtotal - discount + tax`. Discount is an order-level amount; tax is an order-level percentage. The database enforces the identity.

Document numbers (`PO`, `GR`, `TR`, `SO`, `CNT`, `SR`, `PR`) come from one atomic upsert per prefix and year, so they are gapless.

## Reliability features

- **Idempotency.** Send `Idempotency-Key` (1-255 characters of `A-Za-z0-9_.:-`) on any POST. The first request with a key runs and its 2xx response is stored (24 hours). A retry with the same key and body returns that response with `Idempotent-Replayed: true`. The same key with a different body is 422 `IDEMPOTENCY_KEY_REUSED`. A retry while the first is still running is 409 `IDEMPOTENCY_IN_PROGRESS`. Keys are scoped to method and URL. Failed requests release the key; requests that hit the request timeout keep it so the retry cannot duplicate the work that is still running. An abandoned claim older than 2 minutes can be taken over. The header is optional: without it requests are not deduplicated.
- **Request timeout.** `REQUEST_TIMEOUT_MS` (default 30000). The client gets 503 `REQUEST_TIMEOUT`; Node cannot cancel the handler, so the transaction still finishes or rolls back on its own. Combined with `DB_STATEMENT_TIMEOUT_MS` this bounds runaway queries.
- **Outbox.** Set `OUTBOX_WEBHOOK_URL` and `OUTBOX_WEBHOOK_SECRET` to enable it. Services call `outboxService.emit(tx, type, payload, dedupeKey)` inside the business transaction, so an event exists if and only if the change committed; `dedupeKey` makes re-emitting a no-op. A worker claims due events with `FOR UPDATE SKIP LOCKED`, POSTs them signed (`X-Signature: sha256=<hmac of the raw body>`, `X-Event-Id`, `X-Event-Type`), and retries with exponential backoff (5 s doubling to 15 min, 8 attempts, then `FAILED`). Delivery is at-least-once: receivers must deduplicate on `X-Event-Id`. Events: `goods_receipt.created`, `transfer.received`, `sales_order.fulfilled`, `sales_return.created`, `purchase_return.shipped`, `stock_count.posted`. With no webhook configured, nothing is recorded.
- **Background jobs.** Run in the API process (disable with `JOBS_ENABLED=false` to run workers elsewhere): outbox delivery (every 2 s), idempotency key purge (hourly), inventory reconciliation (every 6 h, advisory lock so only one instance scans).
- **Cursor pagination.** `GET /api/v1/audit-logs` always; `GET /api/v1/inventory/history` with `mode=cursor` or `cursor=`. Keyset on the ledger sequence, newest first, no total, stable under concurrent inserts. Other lists keep page/limit/total.

## Auditability and observability

- **Audit log.** Successful POST, PATCH and DELETE calls are recorded with actor, action (`METHOD /path/:id`), resource type and id, request id, status and the request body (keys matching password, token, secret, authorization or signature are redacted). The actor comes from the `X-Actor` header. **There is no authentication, so the actor is self-reported and must be treated as informational.** The row is written after the response, so it can be lost if the process dies at that instant; the ledger is the transactional record of stock changes. Read it with `GET /api/v1/audit-logs`.
- **Correlation.** Every request gets `x-request-id` (the incoming header is honoured) which appears on every log line and in the audit log.
- **Logging.** pino JSON; `req.headers.authorization`, cookies and any field named `password` or `token` (up to four levels deep) are redacted. Level defaults to info.
- **Health.** `/health/live` (process), `/health/ready` and `/health` (database).
- **Metrics.** `GET /metrics`, Prometheus text format, hand-written registry (no dependency): `http_requests_total`, `http_request_duration_seconds`, `http_request_timeouts_total`, `inventory_movements_total{type}`, `inventory_movement_rejections_total{reason}`, `idempotent_replays_total`, `outbox_deliveries_total{result}`, `outbox_events_pending`, `outbox_events_failed`, `background_job_runs_total`, `inventory_reconciliation_mismatches_total`, `database_up`, process memory and uptime. Movement counters count ledger rows written inside a transaction, so a later rollback can over-count slightly. Per-process counters reset on restart.

## Operational requirements

- PostgreSQL 16. Run `npm run db:migrate` (or the compose `migrate` service) before starting a new version; the API never migrates on startup.
- The application role must not have TRUNCATE (or table ownership) on `InventoryTransaction` and `AuditLog`; the triggers do not fire for TRUNCATE.
- Production requires `DATABASE_URL` and `CORS_ORIGINS` (no wildcard). See `.env.production.example` for every variable.
- Protect `/metrics` and `/docs` at the gateway (there is no authentication). `/docs` is off in production unless `ENABLE_DOCS=true`.
- Set `TRUST_PROXY` to the number of reverse proxies in front of the API, otherwise rate limiting keys on the proxy address.
- Run more than one instance if needed: idempotency, the outbox claim and the reconciliation lock are all database-coordinated. Rate limit counters are per instance.
- Back up PostgreSQL; the ledger and audit tables are the system of record.
- Alert on: `database_up == 0`, `outbox_events_failed > 0`, growth of `outbox_events_pending`, any increase of `inventory_reconciliation_mismatches_total`, and 5xx or timeout rates.

## Deferred, with reasons

| Item | Why it is not built | What remains |
| --- | --- | --- |
| Authentication, authorization, tenant isolation | The project is intentionally open and single-tenant. Adding roles or tenancy is a product decision that touches every query. | Choose identity provider and tenancy model; add `tenantId` to every table and repository filter; replace `X-Actor` with the authenticated subject. |
| Warehouse bins and storage locations | Stock is keyed by `(product, location)`. Bins make the key `(product, location, bin)` and change every movement, reservation, transfer, count and report. This needs a design decision (are bins separate locations, or a sub-dimension with its own reservations). | Decide the model, then extend `Inventory`, `applyMovement`, the raw SQL and the reports. |
| Lot, batch and serial tracking | Same cause: it adds a dimension to the stock key, plus expiry and FEFO rules and per-serial state. | Decide lot vs serial semantics, then add `Lot`/`SerialNumber` tables and extend movements and valuation (per-lot cost). |
| FIFO valuation | Weighted average was chosen as the single strategy. FIFO needs cost layers that are consumed in order, which interacts with the lot decision above. | Add cost layers per receipt, consume them in `applyMovement`, extend reconciliation. |
| Payment provider integration and webhooks | The architecture has simulated payments only. A real provider needs account credentials, a chosen provider and its signature scheme, so signature validation and webhook idempotency could not be tested against the real thing. | Pick a provider, store credentials, add a payment intent flow and a webhook endpoint that verifies the provider signature and dedupes on the provider event id (the idempotency table can be reused). |
| Lint and format tooling | No ESLint or Prettier is configured in this repository and adding them reformats unrelated code. | Add the tools and a baseline format commit as a separate change. |
| Written-off return ledger entries | Write-offs are refund-only. A write-off movement type would put the loss in the ledger. | Add a `WRITE_OFF` movement type if loss accounting is needed. |
