```mermaid
erDiagram
    Category ||--o{ Product : "has"
    Brand ||--o{ Product : "has"
    Product ||--o{ Inventory : "stocked as"
    Location ||--o{ Inventory : "holds"
    Product ||--o{ InventoryTransaction : "recorded in"
    Location ||--o{ InventoryTransaction : "recorded in"

    Category {
        uuid id PK
        string name UK
        string description
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Brand {
        uuid id PK
        string name UK
        string description
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Product {
        uuid id PK
        string sku UK
        string name
        string description
        uuid categoryId FK
        uuid brandId FK
        decimal unitPrice
        decimal costPrice
        int reorderLevel
        string unit
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Location {
        uuid id PK
        string code UK
        string name
        enum type "STORE | WAREHOUSE"
        string address
        string city
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    Inventory {
        uuid id PK
        uuid productId FK
        uuid locationId FK
        int quantityOnHand
        int quantityReserved
        datetime createdAt
        datetime updatedAt
    }
    InventoryTransaction {
        uuid id PK
        bigint seq UK
        uuid productId FK
        uuid locationId FK
        enum type "RECEIPT | ADJUSTMENT_IN | ADJUSTMENT_OUT | TRANSFER_OUT | TRANSFER_IN | SALE | RESERVE | RELEASE"
        int quantityChange
        int balanceAfter
        int reservedAfter
        string referenceType
        string referenceId
        string reason
        datetime createdAt
    }
```
