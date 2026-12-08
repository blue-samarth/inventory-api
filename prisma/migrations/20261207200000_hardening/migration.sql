
-- AlterTable
ALTER TABLE "InventoryTransaction" ADD COLUMN     "seq" BIGSERIAL NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "InventoryTransaction_seq_key" ON "InventoryTransaction"("seq");


-- Case-insensitive uniqueness for catalogue names
CREATE UNIQUE INDEX "Category_name_lower_key" ON "Category" (lower("name"));
CREATE UNIQUE INDEX "Brand_name_lower_key" ON "Brand" (lower("name"));
