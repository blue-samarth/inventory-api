# API endpoints

Generated from `src/docs/openapi.ts` by `npm run docs:api`. Do not edit by hand: a test fails when this file is out of date.
Interactive documentation is served at `/docs` and the OpenAPI document at `/docs.json`.

There is no authentication, so there are no per-endpoint permissions. Every endpoint is open to any caller that can reach the API; restrict access at the network or gateway layer.

## Health

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Liveness plus database status (legacy) |
| GET | `/health/live` | Liveness: the process is running |
| GET | `/health/ready` | Readiness: the database answers |

## Operations

| Method | Path | Description |
| --- | --- | --- |
| GET | `/metrics` | Prometheus metrics (restrict at the network layer: no authentication) |
| GET | `/api/v1/audit-logs` | Audit trail of state-changing calls (cursor pagination) |

## Categories

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/categories` | Create a category |
| GET | `/api/v1/categories` | List categorys (paginated) |
| GET | `/api/v1/categories/{id}` | Get a category |
| PATCH | `/api/v1/categories/{id}` | Update a category |
| DELETE | `/api/v1/categories/{id}` | Deactivate a category (soft delete) |

## Brands

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/brands` | Create a brand |
| GET | `/api/v1/brands` | List brands (paginated) |
| GET | `/api/v1/brands/{id}` | Get a brand |
| PATCH | `/api/v1/brands/{id}` | Update a brand |
| DELETE | `/api/v1/brands/{id}` | Deactivate a brand (soft delete) |

## Products

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/products` | Create a product |
| GET | `/api/v1/products` | List products (paginated) |
| GET | `/api/v1/products/{id}` | Get a product |
| PATCH | `/api/v1/products/{id}` | Update a product |
| DELETE | `/api/v1/products/{id}` | Deactivate a product (soft delete) |
| GET | `/api/v1/products/barcode/{code}` | Look up a product by barcode |
| GET | `/api/v1/products/{id}/uoms` | Units of measure and their factors |
| POST | `/api/v1/products/{id}/uoms` | Define an alternative unit (e.g. BOX = 12 PCS) |
| DELETE | `/api/v1/products/{id}/uoms/{unit}` | Remove an alternative unit |
| GET | `/api/v1/products/{id}/convert` | Convert a quantity between two units of a product |

## Locations

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/locations` | Create a location |
| GET | `/api/v1/locations` | List locations (paginated) |
| GET | `/api/v1/locations/{id}` | Get a location |
| PATCH | `/api/v1/locations/{id}` | Update a location |
| PATCH | `/api/v1/locations/{id}/activate` | Activate a location |
| PATCH | `/api/v1/locations/{id}/deactivate` | Deactivate a location (rejected while it holds stock) |
| GET | `/api/v1/locations/{id}/inventory` | Stock held at a location |

## Inventory

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/inventory/receive` | Receive stock into a location (manual receipt) |
| POST | `/api/v1/inventory/adjust` | Adjust stock up or down with a reason (cannot go below reserved) |
| GET | `/api/v1/inventory/reconciliation` | Compare stored balances and average cost with a replay of the ledger |
| GET | `/api/v1/inventory/availability` | On hand, reserved and available quantities |
| GET | `/api/v1/inventory/history` | Append-only stock ledger (paginated) |

## Suppliers

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/suppliers` | Create a supplier |
| GET | `/api/v1/suppliers` | List suppliers (paginated) |
| GET | `/api/v1/suppliers/{id}` | Get a supplier |
| PATCH | `/api/v1/suppliers/{id}` | Update a supplier |
| DELETE | `/api/v1/suppliers/{id}` | Deactivate a supplier (soft delete) |

## Purchase orders

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/purchase-orders` | Create a draft purchase order |
| GET | `/api/v1/purchase-orders` | List purchase orders (paginated) |
| GET | `/api/v1/purchase-orders/{id}` | Get a purchase order with items |
| PATCH | `/api/v1/purchase-orders/{id}` | Update a draft purchase order |
| POST | `/api/v1/purchase-orders/{id}/submit` | Submit a draft purchase order |
| POST | `/api/v1/purchase-orders/{id}/cancel` | Cancel a purchase order that has no receipts |
| POST | `/api/v1/purchase-orders/{id}/close` | Close a partially received purchase order |

## Goods receipts

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/purchase-orders/{id}/receipts` | Receive goods against a purchase order (partial receipts allowed) |
| GET | `/api/v1/purchase-orders/{id}/receipts` | List receipts of a purchase order |
| GET | `/api/v1/goods-receipts/{id}` | Get a goods receipt |

## Transfers

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/transfers` | Create a draft stock transfer |
| GET | `/api/v1/transfers` | List transfers (paginated) |
| GET | `/api/v1/transfers/{id}` | Get a transfer with items |
| POST | `/api/v1/transfers/{id}/approve` | Approve a transfer and reserve source stock |
| POST | `/api/v1/transfers/{id}/reject` | Reject a draft transfer |
| POST | `/api/v1/transfers/{id}/cancel` | Cancel a transfer and release its reservation |
| POST | `/api/v1/transfers/{id}/dispatch` | Dispatch an approved transfer (stock leaves the source) |
| POST | `/api/v1/transfers/{id}/receive` | Receive a dispatched transfer, recording damaged and missing units |

## Purchase returns

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/purchase-orders/{id}/returns` | List returns of a purchase order |
| POST | `/api/v1/purchase-orders/{id}/returns` | Create a draft return of received goods to the supplier |
| GET | `/api/v1/purchase-returns` | List purchase returns (paginated) |
| GET | `/api/v1/purchase-returns/{id}` | Get a purchase return |
| POST | `/api/v1/purchase-returns/{id}/ship` | Ship the return: stock leaves at the average cost |
| POST | `/api/v1/purchase-returns/{id}/credit` | Record the supplier credit for a shipped return |
| POST | `/api/v1/purchase-returns/{id}/cancel` | Cancel a draft return |

## Stock counts

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/stock-counts` | Open a physical count and snapshot system quantities |
| GET | `/api/v1/stock-counts` | List stock counts (paginated) |
| GET | `/api/v1/stock-counts/{id}` | Get a stock count with variances |
| POST | `/api/v1/stock-counts/{id}/counts` | Record counted quantities |
| POST | `/api/v1/stock-counts/{id}/post` | Post variances as stock adjustments (all lines must be counted) |
| POST | `/api/v1/stock-counts/{id}/cancel` | Cancel an open count |

## Customers

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/customers` | Create a customer |
| GET | `/api/v1/customers` | List customers (paginated) |
| GET | `/api/v1/customers/{id}` | Get a customer |
| PATCH | `/api/v1/customers/{id}` | Update a customer |
| DELETE | `/api/v1/customers/{id}` | Deactivate a customer (soft delete) |

## Sales orders

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/sales-orders` | Create a pending sales order (prices are taken from the catalogue) |
| GET | `/api/v1/sales-orders` | List sales orders (paginated) |
| GET | `/api/v1/sales-orders/{id}` | Get a sales order with items and payments |
| POST | `/api/v1/sales-orders/{id}/confirm` | Confirm an order and reserve stock |
| POST | `/api/v1/sales-orders/{id}/payments` | Pay for a confirmed order (simulated gateway) |
| POST | `/api/v1/sales-orders/{id}/fulfil` | Fulfil a paid order (consumes reserved stock) |
| POST | `/api/v1/sales-orders/{id}/cancel` | Cancel an order, refunding any payment and releasing stock |

## Sales returns

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/sales-orders/{id}/returns` | List returns of a sales order |
| POST | `/api/v1/sales-orders/{id}/returns` | Return units of a fulfilled order, refund and optionally restock |
| GET | `/api/v1/sales-returns/{id}` | Get a sales return |

## Reports

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/reports/inventory-summary` | Stock totals grouped by location, product or category |
| GET | `/api/v1/reports/low-stock` | Products at or below their reorder level |
| GET | `/api/v1/reports/in-transit` | Stock dispatched by transfers and not yet accounted for at the destination |
| GET | `/api/v1/reports/stock-valuation` | Stock value at current cost and retail price |
| GET | `/api/v1/reports/sales-summary` | Fulfilled sales by location, day or month, with top products |
| GET | `/api/v1/reports/product-movement` | Opening, inbound, outbound and closing balance of a product |
| GET | `/api/v1/reports/purchases` | Purchase orders by supplier or month with ordered vs received |

