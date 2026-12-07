import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { createProduct } from '../helpers/factories';
import { buildReportFixture, type ReportFixture } from '../helpers/reportFixture';
import { truncateAll } from '../setup';

const get = (path: string) => request(app).get(`/api/v1/reports${path}`);
const ghost = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';

const pick = <T extends object>(rows: T[], key: keyof T, fields: (keyof T)[]) =>
  Object.fromEntries(rows.map((r) => [String(r[key]), Object.fromEntries(fields.map((f) => [f, r[f]]))]));

describe('reports on an empty database', () => {
  beforeAll(truncateAll);

  it('returns zeros and empty lists, never errors', async () => {
    const stock = await get('/inventory-summary');
    expect(stock.status).toBe(200);
    expect(stock.body.data).toEqual({
      groupBy: 'location',
      groups: [],
      totals: { distinctProducts: 0, onHand: 0, reserved: 0, available: 0 },
    });
    expect(stock.body.meta).toEqual({ page: 1, limit: 20, total: 0 });

    expect((await get('/low-stock')).body).toMatchObject({ success: true, data: [], meta: { total: 0 } });

    const valuation = await get('/stock-valuation');
    expect(valuation.body.data).toEqual({
      method: 'current-cost',
      groups: [],
      totals: { onHandUnits: 0, costValue: '0.00', retailValue: '0.00', potentialMargin: '0.00' },
    });

    const sales = await get('/sales-summary');
    expect(sales.body.data).toEqual({
      groupBy: 'location',
      groups: [],
      totals: { orderCount: 0, itemsSold: 0, revenue: '0.00', averageOrderValue: '0.00' },
      cancelledCount: 0,
      topProducts: [],
    });

    const purchases = await get('/purchases');
    expect(purchases.body.data.totals).toEqual({
      poCount: 0,
      cancelledCount: 0,
      orderedQuantity: 0,
      receivedQuantity: 0,
      outstandingQuantity: 0,
      orderedValue: '0.00',
      receivedValue: '0.00',
    });
    expect(purchases.body.data.groups).toEqual([]);

    const product = await createProduct();
    const movement = await get(`/product-movement?productId=${product.id}`);
    expect(movement.status).toBe(200);
    expect(movement.body.data).toMatchObject({
      locations: [],
      totals: { openingBalance: 0, inbound: 0, outbound: 0, closingBalance: 0 },
      byType: [],
      transactions: [],
    });
    expect(movement.body.meta.total).toBe(0);
  });
});

describe('reports on the deterministic fixture', () => {
  let fx: ReportFixture;

  beforeAll(async () => {
    await truncateAll();
    fx = await buildReportFixture();
  }, 120_000);

  describe('validation', () => {
    it('rejects bad parameters with 400', async () => {
      expect((await get('/inventory-summary?groupBy=colour')).status).toBe(400);
      expect((await get('/inventory-summary?limit=101')).status).toBe(400);
      expect((await get('/inventory-summary?locationId=not-a-uuid')).status).toBe(400);
      expect((await get('/sales-summary?from=yesterday')).status).toBe(400);
      expect((await get('/sales-summary?from=2026-03-31&to=2026-03-01')).status).toBe(400);
      expect((await get('/sales-summary?groupBy=day')).status).toBe(400);
      expect((await get('/sales-summary?groupBy=day&from=2026-03-01')).status).toBe(400);
      expect((await get('/purchases?groupBy=week')).status).toBe(400);
      expect((await get('/product-movement')).status).toBe(400);
      expect((await get('/product-movement?productId=abc')).status).toBe(400);
    });

    it('enforces the 366-day maximum range on every dated report', async () => {
      const tooWide = 'from=2026-01-01&to=2027-12-31';
      expect((await get(`/sales-summary?${tooWide}`)).status).toBe(400);
      expect((await get(`/purchases?${tooWide}`)).status).toBe(400);
      expect((await get(`/product-movement?productId=${fx.phone.id}&${tooWide}`)).status).toBe(400);
      expect((await get('/sales-summary?from=2026-01-01&to=2026-12-31')).status).toBe(200);
      expect((await get('/sales-summary?from=2025-01-01&to=2026-01-01')).status).toBe(200); // 366 inclusive days
      expect((await get('/sales-summary?from=2025-01-01&to=2026-01-02')).status).toBe(400); // 367 inclusive days
    });

    it('returns 404 for unknown filter ids', async () => {
      for (const path of [
        `/inventory-summary?locationId=${ghost}`,
        `/inventory-summary?categoryId=${ghost}`,
        `/inventory-summary?brandId=${ghost}`,
        `/low-stock?locationId=${ghost}`,
        `/low-stock?categoryId=${ghost}`,
        `/low-stock?brandId=${ghost}`,
        `/stock-valuation?locationId=${ghost}`,
        `/stock-valuation?categoryId=${ghost}`,
        `/sales-summary?locationId=${ghost}`,
        `/purchases?supplierId=${ghost}`,
        `/product-movement?productId=${ghost}`,
        `/product-movement?productId=${fx.phone.id}&locationId=${ghost}`,
      ]) {
        const res = await get(path);
        expect(res.status, path).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    });
  });

  describe('inventory summary (75)', () => {
    const fields = ['distinctProducts', 'onHand', 'reserved', 'available'] as const;

    it('groups by location (default) with grand totals', async () => {
      const res = await get('/inventory-summary');
      expect(res.body.data.groups.map((g: { code: string }) => g.code)).toEqual(['STA', 'STB', 'WH1']);
      expect(pick(res.body.data.groups, 'code', [...fields])).toEqual({
        STA: { distinctProducts: 4, onHand: 72, reserved: 0, available: 72 },
        STB: { distinctProducts: 3, onHand: 103, reserved: 4, available: 99 },
        WH1: { distinctProducts: 3, onHand: 67, reserved: 0, available: 67 },
      });
      expect(res.body.data.totals).toEqual({ distinctProducts: 4, onHand: 242, reserved: 4, available: 238 });
      expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3 });
    });

    it('groups by product', async () => {
      const res = await get('/inventory-summary?groupBy=product');
      expect(res.body.data.groups.map((g: { code: string }) => g.code)).toEqual(['CABLE', 'OLD', 'PHONE', 'RICE']);
      expect(pick(res.body.data.groups, 'code', [...fields])).toEqual({
        CABLE: { distinctProducts: 1, onHand: 55, reserved: 4, available: 51 },
        OLD: { distinctProducts: 1, onHand: 1, reserved: 0, available: 1 },
        PHONE: { distinctProducts: 1, onHand: 16, reserved: 0, available: 16 },
        RICE: { distinctProducts: 1, onHand: 170, reserved: 0, available: 170 },
      });
      expect(res.body.data.totals).toEqual({ distinctProducts: 4, onHand: 242, reserved: 4, available: 238 });
    });

    it('groups by category', async () => {
      const res = await get('/inventory-summary?groupBy=category');
      expect(pick(res.body.data.groups, 'name', [...fields])).toEqual({
        Electronics: { distinctProducts: 3, onHand: 72, reserved: 4, available: 68 },
        Grocery: { distinctProducts: 1, onHand: 170, reserved: 0, available: 170 },
      });
    });

    it('applies location, category and brand filters', async () => {
      const byLocation = await get(`/inventory-summary?groupBy=product&locationId=${fx.stb.id}`);
      expect(pick(byLocation.body.data.groups, 'code', ['onHand', 'reserved', 'available'])).toEqual({
        CABLE: { onHand: 20, reserved: 4, available: 16 },
        PHONE: { onHand: 3, reserved: 0, available: 3 },
        RICE: { onHand: 80, reserved: 0, available: 80 },
      });
      expect(byLocation.body.data.totals).toEqual({ distinctProducts: 3, onHand: 103, reserved: 4, available: 99 });

      const grocery = await get(`/inventory-summary?categoryId=${fx.grocery.id}`);
      expect(pick(grocery.body.data.groups, 'code', ['onHand'])).toEqual({ STA: { onHand: 40 }, STB: { onHand: 80 }, WH1: { onHand: 50 } });
      expect(grocery.body.data.totals).toEqual({ distinctProducts: 1, onHand: 170, reserved: 0, available: 170 });

      const zen = await get(`/inventory-summary?brandId=${fx.zen.id}`);
      expect(zen.body.data.totals).toEqual({ distinctProducts: 1, onHand: 55, reserved: 4, available: 51 });
    });

    it('paginates groups', async () => {
      const res = await get('/inventory-summary?groupBy=product&limit=2&page=2');
      expect(res.body.data.groups.map((g: { code: string }) => g.code)).toEqual(['PHONE', 'RICE']);
      expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 4 });
      expect(res.body.data.totals.onHand).toBe(242); // totals always cover the whole filter
    });
  });

  describe('low stock (76)', () => {
    it('lists active products at or below their reorder level, biggest shortfall first', async () => {
      const res = await get('/low-stock');
      expect(res.body.data).toEqual([
        { locationId: fx.stb.id, locationCode: 'STB', productId: fx.phone.id, sku: 'PHONE', name: 'Phone', onHand: 3, reserved: 0, available: 3, reorderLevel: 5, shortfall: 2 },
        { locationId: fx.wh.id, locationCode: 'WH1', productId: fx.cable.id, sku: 'CABLE', name: 'Cable', onHand: 10, reserved: 0, available: 10, reorderLevel: 10, shortfall: 0 },
      ]);
      expect(res.body.meta.total).toBe(2);
      expect(res.body.data.some((r: { sku: string }) => r.sku === 'OLD')).toBe(false); // inactive product excluded
    });

    it('with a location filter, includes active products that have no stock row there', async () => {
      const sta = await get(`/low-stock?locationId=${fx.sta.id}`);
      expect(sta.body.data).toEqual([
        { locationId: fx.sta.id, locationCode: 'STA', productId: fx.gadget.id, sku: 'GADGET', name: 'Gadget', onHand: 0, reserved: 0, available: 0, reorderLevel: 3, shortfall: 3 },
      ]);
      const stb = await get(`/low-stock?locationId=${fx.stb.id}`);
      expect(stb.body.data.map((r: { sku: string; shortfall: number }) => [r.sku, r.shortfall])).toEqual([
        ['GADGET', 3],
        ['PHONE', 2],
      ]);
      const wh = await get(`/low-stock?locationId=${fx.wh.id}`);
      expect(wh.body.data.map((r: { sku: string; shortfall: number }) => [r.sku, r.shortfall])).toEqual([
        ['GADGET', 3],
        ['CABLE', 0],
      ]);
    });

    it('applies category and brand filters and returns an empty list when nothing matches', async () => {
      const grocery = await get(`/low-stock?categoryId=${fx.grocery.id}`);
      expect(grocery.status).toBe(200);
      expect(grocery.body.data).toEqual([]);
      const zen = await get(`/low-stock?brandId=${fx.zen.id}`);
      expect(zen.body.data.map((r: { sku: string }) => r.sku)).toEqual(['CABLE']);
      expect((await get(`/low-stock?limit=1&page=2`)).body.data.map((r: { sku: string }) => r.sku)).toEqual(['CABLE']);
    });
  });

  describe('stock valuation (77)', () => {
    const fields = ['onHandUnits', 'costValue', 'retailValue', 'potentialMargin'] as const;

    it('values stock per location at current cost, as 2-decimal strings', async () => {
      const res = await get('/stock-valuation');
      expect(res.body.data.method).toBe('current-cost');
      expect(pick(res.body.data.groups, 'code', [...fields])).toEqual({
        STA: { onHandUnits: 72, costValue: '521.00', retailValue: '951.00', potentialMargin: '430.00' },
        STB: { onHandUnits: 103, costValue: '366.00', retailValue: '700.00', potentialMargin: '334.00' },
        WH1: { onHandUnits: 67, costValue: '525.00', retailValue: '925.00', potentialMargin: '400.00' },
      });
      expect(res.body.data.totals).toEqual({
        onHandUnits: 242,
        costValue: '1412.00',
        retailValue: '2576.00',
        potentialMargin: '1164.00',
      });
    });

    it('filters by category and location', async () => {
      const grocery = await get(`/stock-valuation?categoryId=${fx.grocery.id}`);
      expect(pick(grocery.body.data.groups, 'code', [...fields])).toEqual({
        STA: { onHandUnits: 40, costValue: '48.00', retailValue: '100.00', potentialMargin: '52.00' },
        STB: { onHandUnits: 80, costValue: '96.00', retailValue: '200.00', potentialMargin: '104.00' },
        WH1: { onHandUnits: 50, costValue: '60.00', retailValue: '125.00', potentialMargin: '65.00' },
      });
      expect(grocery.body.data.totals).toEqual({ onHandUnits: 170, costValue: '204.00', retailValue: '425.00', potentialMargin: '221.00' });

      const stb = await get(`/stock-valuation?locationId=${fx.stb.id}`);
      expect(stb.body.data.groups).toHaveLength(1);
      expect(stb.body.data.totals.costValue).toBe('366.00');
    });
  });

  describe('sales summary (78)', () => {
    const march = 'from=2026-03-01&to=2026-03-31';

    it('groups fulfilled orders by location; pending and cancelled orders add no revenue', async () => {
      const res = await get(`/sales-summary?${march}`);
      expect(pick(res.body.data.groups, 'code', ['orderCount', 'itemsSold', 'revenue', 'averageOrderValue'])).toEqual({
        STA: { orderCount: 2, itemsSold: 17, revenue: '275.00', averageOrderValue: '137.50' },
        STB: { orderCount: 1, itemsSold: 21, revenue: '150.00', averageOrderValue: '150.00' },
      });
      expect(res.body.data.totals).toEqual({ orderCount: 3, itemsSold: 38, revenue: '425.00', averageOrderValue: '141.67' });
      expect(res.body.data.cancelledCount).toBe(1);
      expect(res.body.data.topProducts).toEqual([
        { productId: fx.rice.id, sku: 'RICE', name: 'Rice', quantity: 30, revenue: '75.00' },
        { productId: fx.cable.id, sku: 'CABLE', name: 'Cable', quantity: 5, revenue: '50.00' },
        { productId: fx.phone.id, sku: 'PHONE', name: 'Phone', quantity: 3, revenue: '300.00' },
      ]);
    });

    it('groups by day', async () => {
      const res = await get(`/sales-summary?${march}&groupBy=day`);
      expect(res.body.data.groups).toEqual([
        { day: '2026-03-10', orderCount: 2, itemsSold: 28, revenue: '400.00', averageOrderValue: '200.00' },
        { day: '2026-03-20', orderCount: 1, itemsSold: 10, revenue: '25.00', averageOrderValue: '25.00' },
      ]);
    });

    it('treats date-only bounds as inclusive and filters by location', async () => {
      const oneDay = await get('/sales-summary?from=2026-03-10&to=2026-03-10');
      expect(oneDay.body.data.totals).toMatchObject({ orderCount: 2, revenue: '400.00' });

      const late = await get('/sales-summary?from=2026-03-11&to=2026-03-31');
      expect(late.body.data.totals).toMatchObject({ orderCount: 1, itemsSold: 10, revenue: '25.00' });
      expect(late.body.data.cancelledCount).toBe(1);

      const sta = await get(`/sales-summary?${march}&locationId=${fx.sta.id}`);
      expect(sta.body.data.totals).toEqual({ orderCount: 2, itemsSold: 17, revenue: '275.00', averageOrderValue: '137.50' });
      expect(sta.body.data.cancelledCount).toBe(1);
      const stb = await get(`/sales-summary?${march}&locationId=${fx.stb.id}`);
      expect(stb.body.data.cancelledCount).toBe(0);
    });

    it('returns zeros for a period without sales', async () => {
      const res = await get('/sales-summary?from=2026-04-01&to=2026-04-30&groupBy=day');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        groupBy: 'day',
        groups: [],
        totals: { orderCount: 0, itemsSold: 0, revenue: '0.00', averageOrderValue: '0.00' },
        cancelledCount: 0,
        topProducts: [],
      });
    });
  });

  describe('product movement (79)', () => {
    const fields = ['openingBalance', 'inbound', 'outbound', 'closingBalance'] as const;

    it('reports opening, inbound, outbound and closing per location for a period', async () => {
      const res = await get(`/product-movement?productId=${fx.phone.id}&from=2026-02-05&to=2026-02-28`);
      expect(res.status).toBe(200);
      expect(res.body.data.product).toEqual({ id: fx.phone.id, sku: 'PHONE', name: 'Phone' });
      expect(pick(res.body.data.locations, 'code', [...fields])).toEqual({
        STA: { openingBalance: 0, inbound: 8, outbound: 0, closingBalance: 8 },
        STB: { openingBalance: 0, inbound: 4, outbound: 0, closingBalance: 4 },
        WH1: { openingBalance: 20, inbound: 0, outbound: 13, closingBalance: 7 },
      });
      expect(res.body.data.totals).toEqual({ openingBalance: 20, inbound: 12, outbound: 13, closingBalance: 19 });
      expect(res.body.data.byType).toEqual([
        { type: 'RESERVE', count: 2, quantityChange: 0, reservedChange: 13 },
        { type: 'TRANSFER_IN', count: 2, quantityChange: 12, reservedChange: 0 },
        { type: 'TRANSFER_OUT', count: 2, quantityChange: -13, reservedChange: -13 },
      ]);
      expect(res.body.meta.total).toBe(6);
    });

    it('opens from the previous balance when the period starts later', async () => {
      const res = await get(`/product-movement?productId=${fx.phone.id}&from=2026-03-01`);
      expect(pick(res.body.data.locations, 'code', [...fields])).toEqual({
        STA: { openingBalance: 8, inbound: 0, outbound: 2, closingBalance: 6 },
        STB: { openingBalance: 4, inbound: 0, outbound: 1, closingBalance: 3 },
        WH1: { openingBalance: 7, inbound: 0, outbound: 0, closingBalance: 7 },
      });
    });

    it('covers the whole history without date filters and totals every transaction type', async () => {
      const res = await get(`/product-movement?productId=${fx.phone.id}`);
      expect(pick(res.body.data.locations, 'code', [...fields])).toEqual({
        STA: { openingBalance: 0, inbound: 8, outbound: 2, closingBalance: 6 },
        STB: { openingBalance: 0, inbound: 4, outbound: 1, closingBalance: 3 },
        WH1: { openingBalance: 0, inbound: 20, outbound: 13, closingBalance: 7 },
      });
      expect(res.body.data.byType).toEqual([
        { type: 'RECEIPT', count: 1, quantityChange: 20, reservedChange: 0 },
        { type: 'RELEASE', count: 1, quantityChange: 0, reservedChange: -1 },
        { type: 'RESERVE', count: 5, quantityChange: 0, reservedChange: 17 },
        { type: 'SALE', count: 2, quantityChange: -3, reservedChange: -3 },
        { type: 'TRANSFER_IN', count: 2, quantityChange: 12, reservedChange: 0 },
        { type: 'TRANSFER_OUT', count: 2, quantityChange: -13, reservedChange: -13 },
      ]);
      expect(res.body.meta.total).toBe(13);
      expect(res.body.data.transactions[0]).toMatchObject({ type: 'RELEASE', locationCode: 'STA', reservedChange: -1 });
    });

    it('reconciles opening + inbound - outbound == closing for any period', async () => {
      const periods = ['', '&from=2026-02-05&to=2026-02-28', '&from=2026-03-01', '&from=2026-02-10&to=2026-03-10', '&to=2026-02-15', '&from=2026-01-01&to=2026-12-31'];
      for (const product of [fx.phone, fx.cable, fx.rice]) {
        for (const period of periods) {
          const res = await get(`/product-movement?productId=${product.id}${period}`);
          expect(res.status).toBe(200);
          for (const l of res.body.data.locations as Record<(typeof fields)[number], number>[]) {
            expect(l.openingBalance + l.inbound - l.outbound, `${product.id}${period}`).toBe(l.closingBalance);
          }
        }
      }
    });

    it('filters by location and type, paginates transactions newest first, and keeps balances independent of type', async () => {
      const stb = await get(`/product-movement?productId=${fx.phone.id}&locationId=${fx.stb.id}`);
      expect(stb.body.data.locations).toHaveLength(1);
      expect(stb.body.data.transactions.map((t: { type: string }) => t.type)).toEqual(['SALE', 'RESERVE', 'TRANSFER_IN']);

      const sales = await get(`/product-movement?productId=${fx.phone.id}&type=SALE`);
      expect(sales.body.meta.total).toBe(2);
      expect(sales.body.data.byType).toEqual([{ type: 'SALE', count: 2, quantityChange: -3, reservedChange: -3 }]);
      expect(pick(sales.body.data.locations, 'code', [...fields]).STA).toEqual({ openingBalance: 0, inbound: 8, outbound: 2, closingBalance: 6 });

      const page3 = await get(`/product-movement?productId=${fx.phone.id}&limit=5&page=3`);
      expect(page3.body.data.transactions).toHaveLength(3);
      expect(page3.body.meta).toEqual({ page: 3, limit: 5, total: 13 });
      expect(page3.body.data.transactions.at(-1)).toMatchObject({ type: 'RECEIPT', locationCode: 'WH1', quantityChange: 20, balanceAfter: 20, referenceType: 'GOODS_RECEIPT' });
    });

    it('returns empty movement for a product that never moved', async () => {
      const res = await get(`/product-movement?productId=${fx.gadget.id}`);
      expect(res.body.data).toMatchObject({ locations: [], byType: [], transactions: [] });
      expect(res.body.data.totals).toEqual({ openingBalance: 0, inbound: 0, outbound: 0, closingBalance: 0 });
    });
  });

  describe('purchases (80)', () => {
    const fields = ['poCount', 'cancelledCount', 'orderedQuantity', 'receivedQuantity', 'outstandingQuantity', 'orderedValue', 'receivedValue'] as const;

    it('groups by supplier and excludes cancelled POs from quantities and values', async () => {
      const res = await get('/purchases');
      expect(res.body.data.groups.map((g: { name: string }) => g.name)).toEqual(['Alpha Supply', 'Beta Traders']);
      expect(pick(res.body.data.groups, 'code', [...fields])).toEqual({
        ALPHA: { poCount: 2, cancelledCount: 0, orderedQuantity: 320, receivedQuantity: 280, outstandingQuantity: 40, orderedValue: '1890.00', receivedValue: '1710.00' },
        BETA: { poCount: 1, cancelledCount: 1, orderedQuantity: 10, receivedQuantity: 0, outstandingQuantity: 10, orderedValue: '550.00', receivedValue: '0.00' },
      });
      expect(res.body.data.totals).toEqual({
        poCount: 3,
        cancelledCount: 1,
        orderedQuantity: 330,
        receivedQuantity: 280,
        outstandingQuantity: 50,
        orderedValue: '2440.00',
        receivedValue: '1710.00',
      });
    });

    it('groups by month', async () => {
      const res = await get('/purchases?groupBy=month');
      expect(pick(res.body.data.groups, 'month', [...fields])).toEqual({
        '2026-01': { poCount: 1, cancelledCount: 0, orderedQuantity: 120, receivedQuantity: 80, outstandingQuantity: 40, orderedValue: '1650.00', receivedValue: '1470.00' },
        '2026-02': { poCount: 2, cancelledCount: 0, orderedQuantity: 210, receivedQuantity: 200, outstandingQuantity: 10, orderedValue: '790.00', receivedValue: '240.00' },
        '2026-03': { poCount: 0, cancelledCount: 1, orderedQuantity: 0, receivedQuantity: 0, outstandingQuantity: 0, orderedValue: '0.00', receivedValue: '0.00' },
      });
      expect(res.body.data.groups.map((g: { month: string }) => g.month)).toEqual(['2026-01', '2026-02', '2026-03']);
    });

    it('filters by date range, supplier and status', async () => {
      const feb = await get('/purchases?from=2026-02-01&to=2026-02-28');
      expect(pick(feb.body.data.groups, 'code', ['poCount', 'orderedQuantity', 'orderedValue', 'receivedValue'])).toEqual({
        ALPHA: { poCount: 1, orderedQuantity: 200, orderedValue: '240.00', receivedValue: '240.00' },
        BETA: { poCount: 1, orderedQuantity: 10, orderedValue: '550.00', receivedValue: '0.00' },
      });
      expect(feb.body.data.totals).toMatchObject({ poCount: 2, orderedQuantity: 210, receivedQuantity: 200, outstandingQuantity: 10, orderedValue: '790.00', receivedValue: '240.00' });

      const alpha = await get(`/purchases?supplierId=${fx.alpha.id}&groupBy=month`);
      expect(alpha.body.data.groups.map((g: { month: string; poCount: number }) => [g.month, g.poCount])).toEqual([['2026-01', 1], ['2026-02', 1]]);

      const partial = await get('/purchases?status=PARTIALLY_RECEIVED');
      expect(partial.body.data.totals).toMatchObject({ poCount: 1, orderedQuantity: 120, receivedQuantity: 80, outstandingQuantity: 40, orderedValue: '1650.00', receivedValue: '1470.00' });

      const cancelled = await get('/purchases?status=CANCELLED');
      expect(cancelled.body.data.totals).toMatchObject({ poCount: 0, cancelledCount: 1, orderedQuantity: 0, orderedValue: '0.00' });
    });

    it('returns zeros for an empty period and paginates groups', async () => {
      const empty = await get('/purchases?from=2027-01-01&to=2027-01-31');
      expect(empty.status).toBe(200);
      expect(empty.body.data.groups).toEqual([]);
      expect(empty.body.data.totals).toMatchObject({ poCount: 0, orderedValue: '0.00', receivedValue: '0.00' });
      const page = await get('/purchases?limit=1&page=2');
      expect(page.body.data.groups.map((g: { code: string }) => g.code)).toEqual(['BETA']);
      expect(page.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
    });
  });
});
