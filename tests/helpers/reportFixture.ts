import request from 'supertest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createBrand, createCategory, createLocation, createProduct, createSupplier } from './factories';
import { receive } from './procurement';
import { orderAction, pay } from './sales';
import { action, receiveLines, receiveStock } from './transfers';

/*
 * Deterministic reporting fixture (all numbers below are asserted by hand in reports.test.ts).
 *
 * Products (unit / cost / reorder):   PHONE 100.00/60.00/5 (Electronics, Acme)   CABLE 10.00/4.50/10 (Electronics, Zen)
 *   RICE 2.50/1.20/20 (Grocery, Acme)   GADGET 20.00/12.00/3 (Electronics, Zen, never stocked)
 *   OLD 1.00/0.50/5 (Electronics, Acme, deactivated after stocking)
 *
 * Purchasing (destination WH1):
 *   PO1 ALPHA 2026-01-10: PHONE 20 @60.00, CABLE 100 @4.50   -> received PHONE 20, CABLE 60
 *   PO2 ALPHA 2026-02-15: RICE 200 @1.20                      -> fully received
 *   PO3 BETA  2026-02-20: PHONE 10 @55.00                     -> submitted, nothing received
 *   PO4 BETA  2026-03-05: CABLE 50 @4.00                      -> cancelled
 * Transfers: WH1->STA (PHONE 8, CABLE 30, RICE 50, all received); WH1->STB (PHONE 5 [4 received, 1 damaged], CABLE 20, RICE 100)
 * Sales:  SO1 STA fulfilled 2026-03-10 PHONE 2 + CABLE 5 = 250.00   SO2 STA fulfilled 2026-03-20 RICE 10 = 25.00
 *         SO3 STB fulfilled 2026-03-10 PHONE 1 + RICE 20 = 150.00   SO4 STA cancelled 2026-03-15 PHONE 1
 *         SO5 STB pending CABLE 4 (reserved)
 * Ledger dates: goods receipts 2026-02-01, manual receipt 2026-02-02, transfers 2026-02-10, sales 2026-03-10.
 *
 * Resulting stock (onHand/reserved): WH1 PHONE 7, CABLE 10, RICE 50 | STA PHONE 6, CABLE 25, RICE 40, OLD 1
 *                                    STB PHONE 3, CABLE 20 (4 reserved), RICE 80
 */
export async function buildReportFixture() {
  const [electronics, grocery] = [await createCategory({ name: 'Electronics' }), await createCategory({ name: 'Grocery' })];
  const [acme, zen] = [await createBrand({ name: 'Acme' }), await createBrand({ name: 'Zen' })];
  const sta = await createLocation({ code: 'STA', name: 'Store A', type: 'STORE' });
  const stb = await createLocation({ code: 'STB', name: 'Store B', type: 'STORE' });
  const wh = await createLocation({ code: 'WH1', name: 'Warehouse 1', type: 'WAREHOUSE' });

  const product = (sku: string, name: string, unitPrice: string, costPrice: string, reorderLevel: number, categoryId: string, brandId: string) =>
    createProduct({ sku, name, unitPrice, costPrice, reorderLevel, categoryId, brandId });
  const phone = await product('PHONE', 'Phone', '100.00', '60.00', 5, electronics.id, acme.id);
  const cable = await product('CABLE', 'Cable', '10.00', '4.50', 10, electronics.id, zen.id);
  const rice = await product('RICE', 'Rice', '2.50', '1.20', 20, grocery.id, acme.id);
  const gadget = await product('GADGET', 'Gadget', '20.00', '12.00', 3, electronics.id, zen.id);
  const old = await product('OLD', 'Old', '1.00', '0.50', 5, electronics.id, acme.id);

  const alpha = await createSupplier({ code: 'ALPHA', name: 'Alpha Supply' });
  const beta = await createSupplier({ code: 'BETA', name: 'Beta Traders' });

  // ---- purchasing
  const purchaseOrder = async (supplierId: string, items: { productId: string; qty: number; cost: string }[]) => {
    const res = await request(app)
      .post('/api/v1/purchase-orders')
      .send({
        supplierId,
        destinationLocationId: wh.id,
        items: items.map((i) => ({ productId: i.productId, quantityOrdered: i.qty, unitCost: i.cost })),
      })
      .expect(201);
    return res.body.data as { id: string; items: { id: string; productId: string }[] };
  };
  const itemId = (po: { items: { id: string; productId: string }[] }, productId: string) =>
    po.items.find((i) => i.productId === productId)!.id;
  const submit = (id: string) => request(app).post(`/api/v1/purchase-orders/${id}/submit`).expect(200);

  const po1 = await purchaseOrder(alpha.id, [
    { productId: phone.id, qty: 20, cost: '60.00' },
    { productId: cable.id, qty: 100, cost: '4.50' },
  ]);
  await submit(po1.id);
  await receive(po1.id, [
    { purchaseOrderItemId: itemId(po1, phone.id), quantity: 20 },
    { purchaseOrderItemId: itemId(po1, cable.id), quantity: 60 },
  ]).expect(201);
  const po2 = await purchaseOrder(alpha.id, [{ productId: rice.id, qty: 200, cost: '1.20' }]);
  await submit(po2.id);
  await receive(po2.id, [{ purchaseOrderItemId: itemId(po2, rice.id), quantity: 200 }]).expect(201);
  const po3 = await purchaseOrder(beta.id, [{ productId: phone.id, qty: 10, cost: '55.00' }]);
  await submit(po3.id);
  const po4 = await purchaseOrder(beta.id, [{ productId: cable.id, qty: 50, cost: '4.00' }]);
  await request(app).post(`/api/v1/purchase-orders/${po4.id}/cancel`).send({}).expect(200);

  // ---- a manual receipt of a product that is deactivated afterwards
  await receiveStock(old.id, sta.id, 1);
  await prisma.product.update({ where: { id: old.id }, data: { isActive: false } });

  // ---- transfers
  const transfer = async (
    destinationId: string,
    items: { productId: string; quantity: number }[],
    lines: { productId: string; quantityReceived: number; quantityDamaged?: number }[],
  ) => {
    const created = await request(app)
      .post('/api/v1/transfers')
      .send({ sourceLocationId: wh.id, destinationLocationId: destinationId, items })
      .expect(201);
    const id = created.body.data.id as string;
    await action(id, 'approve').expect(200);
    await action(id, 'dispatch').expect(200);
    await receiveLines(id, lines).expect(200);
  };
  await transfer(
    sta.id,
    [
      { productId: phone.id, quantity: 8 },
      { productId: cable.id, quantity: 30 },
      { productId: rice.id, quantity: 50 },
    ],
    [
      { productId: phone.id, quantityReceived: 8 },
      { productId: cable.id, quantityReceived: 30 },
      { productId: rice.id, quantityReceived: 50 },
    ],
  );
  await transfer(
    stb.id,
    [
      { productId: phone.id, quantity: 5 },
      { productId: cable.id, quantity: 20 },
      { productId: rice.id, quantity: 100 },
    ],
    [
      { productId: phone.id, quantityReceived: 4, quantityDamaged: 1 },
      { productId: cable.id, quantityReceived: 20 },
      { productId: rice.id, quantityReceived: 100 },
    ],
  );

  // ---- sales
  const sale = async (locationId: string, items: { productId: string; quantity: number }[], outcome: 'fulfil' | 'cancel' | 'pending') => {
    const res = await request(app).post('/api/v1/sales-orders').send({ locationId, items }).expect(201);
    const id = res.body.data.id as string;
    if (outcome === 'fulfil') {
      await orderAction(id, 'confirm').expect(200);
      await pay(id).expect(201);
      await orderAction(id, 'fulfil').expect(200);
    } else if (outcome === 'cancel') {
      await orderAction(id, 'cancel').expect(200);
    }
    return id;
  };
  const so1 = await sale(sta.id, [{ productId: phone.id, quantity: 2 }, { productId: cable.id, quantity: 5 }], 'fulfil');
  const so2 = await sale(sta.id, [{ productId: rice.id, quantity: 10 }], 'fulfil');
  const so3 = await sale(stb.id, [{ productId: phone.id, quantity: 1 }, { productId: rice.id, quantity: 20 }], 'fulfil');
  const so4 = await sale(sta.id, [{ productId: phone.id, quantity: 1 }], 'cancel');
  await sale(stb.id, [{ productId: cable.id, quantity: 4 }], 'pending');

  // ---- pin every date that a report filters on
  const at = (iso: string) => new Date(iso);
  await prisma.purchaseOrder.update({ where: { id: po1.id }, data: { orderDate: at('2026-01-10T09:00:00Z') } });
  await prisma.purchaseOrder.update({ where: { id: po2.id }, data: { orderDate: at('2026-02-15T09:00:00Z') } });
  await prisma.purchaseOrder.update({ where: { id: po3.id }, data: { orderDate: at('2026-02-20T09:00:00Z') } });
  await prisma.purchaseOrder.update({ where: { id: po4.id }, data: { orderDate: at('2026-03-05T09:00:00Z') } });
  await prisma.salesOrder.update({ where: { id: so1 }, data: { fulfilledAt: at('2026-03-10T10:00:00Z') } });
  await prisma.salesOrder.update({ where: { id: so2 }, data: { fulfilledAt: at('2026-03-20T10:00:00Z') } });
  await prisma.salesOrder.update({ where: { id: so3 }, data: { fulfilledAt: at('2026-03-10T15:00:00Z') } });
  await prisma.salesOrder.update({ where: { id: so4 }, data: { cancelledAt: at('2026-03-15T10:00:00Z') } });
  // Ledger rows keep their seq order; only the timestamps move (seconds apart so the order stays strict).
  // The ledger is append-only (a trigger forbids UPDATE), so this fixture-only backdating disables triggers for one transaction.
  await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
    prisma.$executeRaw`UPDATE "InventoryTransaction" SET "createdAt" = '2026-02-01'::timestamp + "seq" * interval '1 second' WHERE "referenceType" = 'GOODS_RECEIPT'`,
    prisma.$executeRaw`UPDATE "InventoryTransaction" SET "createdAt" = '2026-02-02'::timestamp + "seq" * interval '1 second' WHERE "referenceType" IS NULL`,
    prisma.$executeRaw`UPDATE "InventoryTransaction" SET "createdAt" = '2026-02-10'::timestamp + "seq" * interval '1 second' WHERE "referenceType" = 'STOCK_TRANSFER'`,
    prisma.$executeRaw`UPDATE "InventoryTransaction" SET "createdAt" = '2026-03-10'::timestamp + "seq" * interval '1 second' WHERE "referenceType" = 'SALES_ORDER'`,
  ]);

  return { electronics, grocery, acme, zen, sta, stb, wh, phone, cable, rice, gadget, old, alpha, beta };
}

export type ReportFixture = Awaited<ReturnType<typeof buildReportFixture>>;
