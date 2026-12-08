# Entity relationship diagram

Source of truth is `prisma/schema.prisma` plus the raw SQL in `prisma/migrations` (CHECK constraints, functional and partial indexes, triggers). The diagram shows tables and relationships; constraints that are not relationships are listed below it.

```mermaid
erDiagram
    Category ||--o{ Product : has
    Brand ||--o{ Product : has
    Product ||--o{ Product : "variants (parentId)"
    Product ||--o{ ProductUom : "alternative units"
    Product ||--o{ Inventory : "stocked as"
    Location ||--o{ Inventory : holds
    Product ||--o{ InventoryTransaction : "ledger"
    Location ||--o{ InventoryTransaction : "ledger"

    Supplier ||--o{ PurchaseOrder : receives
    Location ||--o{ PurchaseOrder : "destination"
    PurchaseOrder ||--|{ PurchaseOrderItem : contains
    Product ||--o{ PurchaseOrderItem : ordered
    PurchaseOrder ||--o{ GoodsReceipt : "received by"
    GoodsReceipt ||--|{ GoodsReceiptItem : contains
    PurchaseOrderItem ||--o{ GoodsReceiptItem : fulfils
    PurchaseOrder ||--o{ PurchaseReturn : "returned by"
    Supplier ||--o{ PurchaseReturn : "credits"
    PurchaseReturn ||--|{ PurchaseReturnItem : contains

    Location ||--o{ StockTransfer : "source"
    Location ||--o{ StockTransfer : "destination"
    StockTransfer ||--|{ StockTransferItem : contains
    Product ||--o{ StockTransferItem : moved

    Customer ||--o{ SalesOrder : places
    Location ||--o{ SalesOrder : "sold at"
    SalesOrder ||--|{ SalesOrderItem : contains
    SalesOrder ||--o{ Payment : "paid by"
    SalesOrder ||--o{ SalesReturn : "returned by"
    SalesReturn ||--|{ SalesReturnItem : contains

    Location ||--o{ StockCount : counted
    StockCount ||--|{ StockCountItem : contains
    Product ||--o{ StockCountItem : counted

    Product {
        uuid id PK
        string sku UK
        string barcode UK
        uuid parentId FK
        json variantAttributes
        string name
        uuid categoryId FK
        uuid brandId FK
        decimal unitPrice
        decimal costPrice
        int reorderLevel
        string unit "base unit"
        boolean isActive
    }
    ProductUom {
        uuid id PK
        uuid productId FK
        string unit
        int factor "base units per 1 of this unit"
    }
    Inventory {
        uuid id PK
        uuid productId FK
        uuid locationId FK
        int quantityOnHand
        int quantityReserved
        decimal averageCost "weighted average, 4 places"
    }
    InventoryTransaction {
        uuid id PK
        bigint seq UK "append-only, UPDATE and DELETE blocked by trigger"
        uuid productId FK
        uuid locationId FK
        enum type
        int quantityChange
        int reservedChange
        int balanceAfter
        int reservedAfter
        decimal unitCost "null for reserve and release"
        string referenceType
        string referenceId
        string reason
        datetime createdAt
    }
    SalesOrder {
        uuid id PK
        string orderNumber UK
        uuid customerId FK
        uuid locationId FK
        enum status
        enum paymentStatus
        decimal subtotalAmount
        decimal discountAmount
        decimal taxRate
        decimal taxAmount
        decimal totalAmount "= subtotal - discount + tax"
    }
    Payment {
        uuid id PK
        uuid salesOrderId FK
        decimal amount
        enum method
        enum status "SUCCESS, FAILED, REFUNDED"
        string reference
    }
    SalesReturn {
        uuid id PK
        string returnNumber UK
        uuid salesOrderId FK
        uuid locationId FK
        decimal refundAmount
    }
    SalesReturnItem {
        uuid id PK
        uuid salesReturnId FK
        uuid productId FK
        int quantity
        boolean restock
        decimal refundAmount
    }
    PurchaseReturn {
        uuid id PK
        string returnNumber UK
        uuid purchaseOrderId FK
        uuid supplierId FK
        uuid locationId FK
        enum status "DRAFT, SHIPPED, CREDITED, CANCELLED"
        decimal creditAmount
    }
    PurchaseReturnItem {
        uuid id PK
        uuid purchaseReturnId FK
        uuid productId FK
        int quantity
        decimal unitCost
    }
    StockTransferItem {
        uuid id PK
        uuid transferId FK
        uuid productId FK
        int quantityRequested
        int quantityDispatched
        int quantityReceived
        int quantityDamaged
        int quantityMissing
        decimal unitCost "average cost at dispatch"
    }
    StockCount {
        uuid id PK
        string countNumber UK
        uuid locationId FK
        enum status "OPEN, POSTED, CANCELLED"
    }
    StockCountItem {
        uuid id PK
        uuid stockCountId FK
        uuid productId FK
        int systemQuantity "snapshot when opened"
        int countedQuantity
    }
```

Tables that stand alone (no foreign keys):

```mermaid
erDiagram
    DocumentSequence {
        string key PK "PREFIX:year, e.g. PO:2026"
        int lastValue
    }
    IdempotencyKey {
        uuid id PK
        string key
        string scope "METHOD + path"
        string requestHash
        enum state "IN_PROGRESS, COMPLETED"
        int responseStatus
        json responseBody
    }
    AuditLog {
        uuid id PK
        bigint seq UK "append-only, UPDATE and DELETE blocked by trigger"
        string actor
        string action
        string resourceType
        string resourceId
        string requestId
        int statusCode
        json changes
    }
    OutboxEvent {
        uuid id PK
        bigint seq UK
        string type
        json payload
        string dedupeKey UK
        enum status "PENDING, DELIVERED, FAILED"
        int attempts
        datetime nextAttemptAt
    }
```

Unchanged from earlier milestones and omitted above for brevity: `Category`, `Brand`, `Location`, `Supplier`, `Customer`, `PurchaseOrder`, `PurchaseOrderItem`, `GoodsReceipt`, `GoodsReceiptItem`, `StockTransfer`, `SalesOrderItem` (see `prisma/schema.prisma` for their columns).

## Constraints enforced by the database

- `Inventory`: `quantityOnHand >= 0`, `quantityReserved >= 0`, `quantityReserved <= quantityOnHand`, `averageCost >= 0`; unique `(productId, locationId)`.
- `InventoryTransaction`: `quantityChange <> 0 OR reservedChange <> 0`; `unitCost >= 0`; a row that moves quantity must carry a `unitCost`; trigger `forbid_row_mutation` rejects every UPDATE and DELETE.
- `AuditLog`: same append-only trigger.
- `SalesOrder`: `0 <= discountAmount <= subtotalAmount`; `0 <= taxRate <= 100`; `totalAmount = subtotalAmount - discountAmount + taxAmount`.
- `Product`: `parentId <> id`; `barcode` matches `^[A-Za-z0-9._-]{4,64}$`.
- Case-insensitive uniqueness: `lower(name)` on `Category`, `Brand` and `Supplier`; `lower(email)` on `Customer` where an email is present.
- `ProductUom`: `factor >= 1`; unique `(productId, unit)`.
- Returns, counts, outbox and idempotency tables carry non-negative and positive-quantity CHECKs (see migration `20261209000000_production_readiness`).
- Status columns change only through compare-and-set updates in the service layer.

TRUNCATE is not blocked by the append-only triggers (the test suite relies on it). In production, do not grant the application role the TRUNCATE privilege on these tables.
