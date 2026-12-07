import request from 'supertest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { createLocation, createProduct } from './factories';

export interface SeedTransferOptions {
  /** Stock received at the source, per product (0 = none). */
  stock: number[];
  /** Quantity requested, per product. */
  quantities: number[];
}

export async function receiveStock(productId: string, locationId: string, quantity: number) {
  await request(app).post('/api/v1/inventory/receive').send({ productId, locationId, quantity }).expect(201);
}

/** Creates two locations, products with stock at the source, and a DRAFT transfer through the real API. */
export async function seedTransfer({ stock, quantities }: SeedTransferOptions) {
  const source = await createLocation();
  const destination = await createLocation();
  const products = [];
  for (const [i] of quantities.entries()) {
    const product = await createProduct();
    if ((stock[i] ?? 0) > 0) await receiveStock(product.id, source.id, stock[i]!);
    products.push(product);
  }
  const res = await request(app)
    .post('/api/v1/transfers')
    .send({
      sourceLocationId: source.id,
      destinationLocationId: destination.id,
      items: products.map((p, i) => ({ productId: p.id, quantity: quantities[i] })),
    });
  if (res.status !== 201) throw new Error(`Transfer creation failed: ${JSON.stringify(res.body)}`);
  return { source, destination, products, transfer: res.body.data as { id: string; transferNumber: string } };
}

export async function stockOf(productId: string, locationId: string) {
  const row = await prisma.inventory.findUnique({ where: { productId_locationId: { productId, locationId } } });
  return { onHand: row?.quantityOnHand ?? 0, reserved: row?.quantityReserved ?? 0 };
}

export const action = (transferId: string, name: 'approve' | 'dispatch' | 'cancel' | 'reject' | 'receive', body: object = {}) =>
  request(app).post(`/api/v1/transfers/${transferId}/${name}`).send(body);

export const receiveLines = (
  transferId: string,
  lines: { productId: string; quantityReceived: number; quantityDamaged?: number; quantityMissing?: number }[],
) => action(transferId, 'receive', { items: lines });
