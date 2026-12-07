import request from 'supertest';
import { app } from '../../src/app';
import { createLocation, createProduct } from './factories';
import { receiveStock } from './transfers';

export interface SeedSaleOptions {
  /** Stock received at the location, per product. */
  stock: number[];
  /** Quantity ordered, per product. */
  quantities: number[];
  unitPrice?: string;
  customerId?: string;
}

export const orderAction = (
  orderId: string,
  name: 'confirm' | 'payments' | 'fulfil' | 'cancel',
  body: object = {},
) => request(app).post(`/api/v1/sales-orders/${orderId}/${name}`).send(body);

export const pay = (orderId: string, method: 'CASH' | 'CARD' | 'UPI' = 'CASH', extra: object = {}) =>
  orderAction(orderId, 'payments', { method, ...extra });

/** Creates a location, products with stock, and a PENDING sales order through the real API. */
export async function seedSale({ stock, quantities, unitPrice = '10.00', customerId }: SeedSaleOptions) {
  const location = await createLocation();
  const products = [];
  for (const [i] of quantities.entries()) {
    const product = await createProduct({ unitPrice });
    if ((stock[i] ?? 0) > 0) await receiveStock(product.id, location.id, stock[i]!);
    products.push(product);
  }
  const res = await request(app)
    .post('/api/v1/sales-orders')
    .send({
      locationId: location.id,
      ...(customerId ? { customerId } : {}),
      items: products.map((p, i) => ({ productId: p.id, quantity: quantities[i] })),
    });
  if (res.status !== 201) throw new Error(`Sales order creation failed: ${JSON.stringify(res.body)}`);
  return { location, products, order: res.body.data as { id: string; orderNumber: string } };
}

/** A confirmed and paid order, ready to fulfil. */
export async function seedPaidOrder(options: SeedSaleOptions) {
  const seeded = await seedSale(options);
  await orderAction(seeded.order.id, 'confirm').expect(200);
  await pay(seeded.order.id).expect(201);
  return seeded;
}
