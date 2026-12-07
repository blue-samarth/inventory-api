```mermaid
erDiagram
    Category ||--o{ Product : "has"
    Brand ||--o{ Product : "has"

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
```
