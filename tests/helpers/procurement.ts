import request from 'supertest';
import { app } from '../../src/app';
import { createLocation, createProduct, createSupplier } from './factories';

export interface SeedOptions {
  quantities: number[];
  costPrice?: string;
  submit?: boolean;
}

/** Creates supplier, location, products and a purchase order through the real API. */
export async function seedPurchaseOrder({ quantities, costPrice = '10.00', submit = false }: SeedOptions) {
  const supplier = await createSupplier();
  const location = await createLocation();
  const products = [];
  for (const _ of quantities) products.push(await createProduct({ costPrice }));

  const res = await request(app)
    .post('/api/v1/purchase-orders')
    .send({
      supplierId: supplier.id,
      destinationLocationId: location.id,
      items: products.map((p, i) => ({ productId: p.id, quantityOrdered: quantities[i] })),
    });
  if (res.status !== 201) throw new Error(`PO creation failed: ${JSON.stringify(res.body)}`);
  const po = res.body.data as { id: string; poNumber: string; items: { id: string; productId: string }[] };
  if (submit) await request(app).post(`/api/v1/purchase-orders/${po.id}/submit`).expect(200);

  const itemFor = (productId: string) => po.items.find((i) => i.productId === productId)!.id;
  return { supplier, location, products, po, itemIds: products.map((p) => itemFor(p.id)) };
}

export const receive = (poId: string, items: { purchaseOrderItemId: string; quantity: number }[], notes?: string) =>
  request(app).post(`/api/v1/purchase-orders/${poId}/receipts`).send({ items, ...(notes ? { notes } : {}) });
