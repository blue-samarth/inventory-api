
-- AlterTable
ALTER TABLE "InventoryTransaction" ADD COLUMN     "reservedChange" INTEGER NOT NULL DEFAULT 0;


-- Ledger rows may now change only the reserved quantity (RESERVE / RELEASE)
ALTER TABLE "InventoryTransaction" DROP CONSTRAINT "InventoryTransaction_quantityChange_nonzero_check";
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_change_nonzero_check" CHECK ("quantityChange" <> 0 OR "reservedChange" <> 0);
