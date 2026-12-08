import { OpenApiGeneratorV31, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z, type ZodType } from 'zod';
import { listAuditLogsQuerySchema } from '../modules/audit-logs/audit-logs.schema';
import { createPurchaseReturnSchema, listPurchaseReturnsQuerySchema } from '../modules/purchase-returns/purchase-returns.schema';
import { createSalesReturnSchema, listSalesReturnsQuerySchema } from '../modules/sales-returns/sales-returns.schema';
import { createStockCountSchema, listStockCountsQuerySchema, recordCountsSchema } from '../modules/stock-counts/stock-counts.schema';
import { createBrandSchema, listBrandsQuerySchema, updateBrandSchema } from '../modules/brands/brands.schema';
import { createCategorySchema, listCategoriesQuerySchema, updateCategorySchema } from '../modules/categories/categories.schema';
import { createCustomerSchema, listCustomersQuerySchema, updateCustomerSchema } from '../modules/customers/customers.schema';
import { createReceiptSchema, listReceiptsQuerySchema } from '../modules/goods-receipts/goods-receipts.schema';
import { adjustSchema, availabilityQuerySchema, historyQuerySchema, receiveSchema, reconciliationQuerySchema } from '../modules/inventory/inventory.schema';
import {
  createLocationSchema,
  listLocationInventoryQuerySchema,
  listLocationsQuerySchema,
  updateLocationSchema,
} from '../modules/locations/locations.schema';
import {
  barcodeSchema,
  convertQuerySchema,
  createProductSchema,
  createUomSchema,
  listProductsQuerySchema,
  uomParamSchema,
  updateProductSchema,
} from '../modules/products/products.schema';
import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  listPurchaseOrdersQuerySchema,
  updatePurchaseOrderSchema,
} from '../modules/purchase-orders/purchase-orders.schema';
import {
  inTransitQuerySchema,
  inventorySummaryQuerySchema,
  lowStockQuerySchema,
  productMovementQuerySchema,
  purchasesQuerySchema,
  salesSummaryQuerySchema,
  stockValuationQuerySchema,
} from '../modules/reports/reports.schema';
import {
  cancelSalesOrderSchema,
  createSalesOrderSchema,
  listSalesOrdersQuerySchema,
  paySalesOrderSchema,
} from '../modules/sales-orders/sales-orders.schema';
import { createSupplierSchema, listSuppliersQuerySchema, updateSupplierSchema } from '../modules/suppliers/suppliers.schema';
import {
  cancelTransferSchema,
  createTransferSchema,
  listTransfersQuerySchema,
  receiveTransferSchema,
  rejectTransferSchema,
} from '../modules/transfers/transfers.schema';
import { idParamSchema } from '../shared/schemas/common';

type Method = 'get' | 'post' | 'patch' | 'delete';

export interface EndpointDoc {
  method: Method;
  /** Express-style path, e.g. /api/v1/products/:id */
  path: string;
  tag: string;
  summary: string;
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  example?: unknown;
  /** Success status; defaults to 201 for POSTs that create and 200 otherwise. */
  status?: 200 | 201;
  /** Adds the 404 response (the path has an id or references other records). */
  notFound?: boolean;
}

const id = '3f1c1f0e-8a52-4a55-9a53-0d1b1a1b1c1d';
const id2 = '8b2d3c4e-5f60-4718-92a3-b4c5d6e7f809';
const id3 = 'c1d2e3f4-0a1b-4c2d-8e3f-5a6b7c8d9e0f';

const crud = (
  tag: string,
  base: string,
  noun: string,
  s: { create: ZodType; update: ZodType; list: ZodType },
  extra: Partial<Record<'create', unknown>> = {},
): EndpointDoc[] => [
  { method: 'post', path: base, tag, summary: `Create a ${noun}`, body: s.create, example: extra.create },
  { method: 'get', path: base, tag, summary: `List ${noun}s (paginated)`, query: s.list },
  { method: 'get', path: `${base}/:id`, tag, summary: `Get a ${noun}`, params: idParamSchema, notFound: true },
  { method: 'patch', path: `${base}/:id`, tag, summary: `Update a ${noun}`, params: idParamSchema, body: s.update, notFound: true },
  { method: 'delete', path: `${base}/:id`, tag, summary: `Deactivate a ${noun} (soft delete)`, params: idParamSchema, notFound: true },
];

const action = (tag: string, base: string, name: string, summary: string, body?: ZodType, example?: unknown): EndpointDoc => ({
  method: 'post',
  path: `${base}/:id/${name}`,
  tag,
  summary,
  params: idParamSchema,
  status: 200,
  notFound: true,
  ...(body ? { body } : {}),
  ...(example !== undefined ? { example } : {}),
});

const report = (path: string, summary: string, query: ZodType): EndpointDoc => ({
  method: 'get',
  path: `/api/v1/reports/${path}`,
  tag: 'Reports',
  summary,
  query,
});

/** The single list of documented endpoints. A test compares it with the routers actually mounted on the app. */
export const endpoints: EndpointDoc[] = [
  { method: 'get', path: '/health', tag: 'Health', summary: 'Liveness plus database status (legacy)' },
  { method: 'get', path: '/health/live', tag: 'Health', summary: 'Liveness: the process is running' },
  { method: 'get', path: '/health/ready', tag: 'Health', summary: 'Readiness: the database answers' },
  { method: 'get', path: '/metrics', tag: 'Operations', summary: 'Prometheus metrics (restrict at the network layer: no authentication)' },
  { method: 'get', path: '/api/v1/audit-logs', tag: 'Operations', summary: 'Audit trail of state-changing calls (cursor pagination)', query: listAuditLogsQuerySchema },

  ...crud('Categories', '/api/v1/categories', 'category', { create: createCategorySchema, update: updateCategorySchema, list: listCategoriesQuerySchema }),
  ...crud('Brands', '/api/v1/brands', 'brand', { create: createBrandSchema, update: updateBrandSchema, list: listBrandsQuerySchema }),
  ...crud('Products', '/api/v1/products', 'product', { create: createProductSchema, update: updateProductSchema, list: listProductsQuerySchema }, {
    create: { sku: 'TSHIRT-BLK-M', name: 'Black T-shirt (M)', categoryId: id, brandId: id2, unitPrice: '19.99', costPrice: '7.50', reorderLevel: 10 },
  }),

  { method: 'get', path: '/api/v1/products/barcode/:code', tag: 'Products', summary: 'Look up a product by barcode', params: z.object({ code: barcodeSchema }), notFound: true },
  { method: 'get', path: '/api/v1/products/:id/uoms', tag: 'Products', summary: 'Units of measure and their factors', params: idParamSchema, notFound: true },
  { method: 'post', path: '/api/v1/products/:id/uoms', tag: 'Products', summary: 'Define an alternative unit (e.g. BOX = 12 PCS)', params: idParamSchema, body: createUomSchema, example: { unit: 'BOX', factor: 12 }, notFound: true },
  { method: 'delete', path: '/api/v1/products/:id/uoms/:unit', tag: 'Products', summary: 'Remove an alternative unit', params: uomParamSchema, notFound: true },
  { method: 'get', path: '/api/v1/products/:id/convert', tag: 'Products', summary: 'Convert a quantity between two units of a product', params: idParamSchema, query: convertQuerySchema, notFound: true },

  { method: 'post', path: '/api/v1/locations', tag: 'Locations', summary: 'Create a location', body: createLocationSchema },
  { method: 'get', path: '/api/v1/locations', tag: 'Locations', summary: 'List locations (paginated)', query: listLocationsQuerySchema },
  { method: 'get', path: '/api/v1/locations/:id', tag: 'Locations', summary: 'Get a location', params: idParamSchema, notFound: true },
  { method: 'patch', path: '/api/v1/locations/:id', tag: 'Locations', summary: 'Update a location', params: idParamSchema, body: updateLocationSchema, notFound: true },
  { method: 'patch', path: '/api/v1/locations/:id/activate', tag: 'Locations', summary: 'Activate a location', params: idParamSchema, notFound: true },
  { method: 'patch', path: '/api/v1/locations/:id/deactivate', tag: 'Locations', summary: 'Deactivate a location (rejected while it holds stock)', params: idParamSchema, notFound: true },
  { method: 'get', path: '/api/v1/locations/:id/inventory', tag: 'Locations', summary: 'Stock held at a location', params: idParamSchema, query: listLocationInventoryQuerySchema, notFound: true },

  {
    method: 'post',
    path: '/api/v1/inventory/receive',
    tag: 'Inventory',
    summary: 'Receive stock into a location (manual receipt)',
    body: receiveSchema,
    example: { productId: id, locationId: id2, quantity: 25, unitCost: '7.50', reason: 'Opening stock' },
    notFound: true,
  },
  {
    method: 'post',
    path: '/api/v1/inventory/adjust',
    tag: 'Inventory',
    summary: 'Adjust stock up or down with a reason (cannot go below reserved)',
    body: adjustSchema,
    example: { productId: id, locationId: id2, quantityChange: -3, reason: 'Damaged in storage' },
    status: 201,
    notFound: true,
  },
  { method: 'get', path: '/api/v1/inventory/reconciliation', tag: 'Inventory', summary: 'Compare stored balances and average cost with a replay of the ledger', query: reconciliationQuerySchema },
  { method: 'get', path: '/api/v1/inventory/availability', tag: 'Inventory', summary: 'On hand, reserved and available quantities', query: availabilityQuerySchema },
  { method: 'get', path: '/api/v1/inventory/history', tag: 'Inventory', summary: 'Append-only stock ledger (paginated)', query: historyQuerySchema },

  ...crud('Suppliers', '/api/v1/suppliers', 'supplier', { create: createSupplierSchema, update: updateSupplierSchema, list: listSuppliersQuerySchema }),

  {
    method: 'post',
    path: '/api/v1/purchase-orders',
    tag: 'Purchase orders',
    summary: 'Create a draft purchase order',
    body: createPurchaseOrderSchema,
    example: {
      supplierId: id,
      destinationLocationId: id2,
      expectedDate: '2026-12-20',
      items: [{ productId: id3, quantityOrdered: 100, unitCost: '12.00' }],
    },
    notFound: true,
  },
  { method: 'get', path: '/api/v1/purchase-orders', tag: 'Purchase orders', summary: 'List purchase orders (paginated)', query: listPurchaseOrdersQuerySchema },
  { method: 'get', path: '/api/v1/purchase-orders/:id', tag: 'Purchase orders', summary: 'Get a purchase order with items', params: idParamSchema, notFound: true },
  { method: 'patch', path: '/api/v1/purchase-orders/:id', tag: 'Purchase orders', summary: 'Update a draft purchase order', params: idParamSchema, body: updatePurchaseOrderSchema, notFound: true },
  action('Purchase orders', '/api/v1/purchase-orders', 'submit', 'Submit a draft purchase order'),
  action('Purchase orders', '/api/v1/purchase-orders', 'cancel', 'Cancel a purchase order that has no receipts', cancelPurchaseOrderSchema, { reason: 'Supplier out of stock' }),
  action('Purchase orders', '/api/v1/purchase-orders', 'close', 'Close a partially received purchase order'),

  {
    method: 'post',
    path: '/api/v1/purchase-orders/:id/receipts',
    tag: 'Goods receipts',
    summary: 'Receive goods against a purchase order (partial receipts allowed)',
    params: idParamSchema,
    body: createReceiptSchema,
    example: { notes: 'First pallet', items: [{ purchaseOrderItemId: id3, quantity: 60 }] },
    notFound: true,
  },
  { method: 'get', path: '/api/v1/purchase-orders/:id/receipts', tag: 'Goods receipts', summary: 'List receipts of a purchase order', params: idParamSchema, query: listReceiptsQuerySchema, notFound: true },
  { method: 'get', path: '/api/v1/goods-receipts/:id', tag: 'Goods receipts', summary: 'Get a goods receipt', params: idParamSchema, notFound: true },

  {
    method: 'post',
    path: '/api/v1/transfers',
    tag: 'Transfers',
    summary: 'Create a draft stock transfer',
    body: createTransferSchema,
    example: { sourceLocationId: id, destinationLocationId: id2, items: [{ productId: id3, quantity: 30 }] },
    notFound: true,
  },
  { method: 'get', path: '/api/v1/transfers', tag: 'Transfers', summary: 'List transfers (paginated)', query: listTransfersQuerySchema },
  { method: 'get', path: '/api/v1/transfers/:id', tag: 'Transfers', summary: 'Get a transfer with items', params: idParamSchema, notFound: true },
  action('Transfers', '/api/v1/transfers', 'approve', 'Approve a transfer and reserve source stock'),
  action('Transfers', '/api/v1/transfers', 'reject', 'Reject a draft transfer', rejectTransferSchema, { reason: 'Not needed' }),
  action('Transfers', '/api/v1/transfers', 'cancel', 'Cancel a transfer and release its reservation', cancelTransferSchema),
  action('Transfers', '/api/v1/transfers', 'dispatch', 'Dispatch an approved transfer (stock leaves the source)'),
  action('Transfers', '/api/v1/transfers', 'receive', 'Receive a dispatched transfer, recording damaged and missing units', receiveTransferSchema, {
    items: [{ productId: id3, quantityReceived: 28, quantityDamaged: 1, quantityMissing: 1 }],
  }),

  { method: 'get', path: '/api/v1/purchase-orders/:id/returns', tag: 'Purchase returns', summary: 'List returns of a purchase order', params: idParamSchema, query: listPurchaseReturnsQuerySchema, notFound: true },
  { method: 'post', path: '/api/v1/purchase-orders/:id/returns', tag: 'Purchase returns', summary: 'Create a draft return of received goods to the supplier', params: idParamSchema, body: createPurchaseReturnSchema, example: { reason: 'Damaged on arrival', items: [{ productId: id3, quantity: 5 }] }, notFound: true },
  { method: 'get', path: '/api/v1/purchase-returns', tag: 'Purchase returns', summary: 'List purchase returns (paginated)', query: listPurchaseReturnsQuerySchema },
  { method: 'get', path: '/api/v1/purchase-returns/:id', tag: 'Purchase returns', summary: 'Get a purchase return', params: idParamSchema, notFound: true },
  action('Purchase returns', '/api/v1/purchase-returns', 'ship', 'Ship the return: stock leaves at the average cost'),
  action('Purchase returns', '/api/v1/purchase-returns', 'credit', 'Record the supplier credit for a shipped return'),
  action('Purchase returns', '/api/v1/purchase-returns', 'cancel', 'Cancel a draft return'),

  { method: 'post', path: '/api/v1/stock-counts', tag: 'Stock counts', summary: 'Open a physical count and snapshot system quantities', body: createStockCountSchema, example: { locationId: id, notes: 'Quarterly count' }, notFound: true },
  { method: 'get', path: '/api/v1/stock-counts', tag: 'Stock counts', summary: 'List stock counts (paginated)', query: listStockCountsQuerySchema },
  { method: 'get', path: '/api/v1/stock-counts/:id', tag: 'Stock counts', summary: 'Get a stock count with variances', params: idParamSchema, notFound: true },
  action('Stock counts', '/api/v1/stock-counts', 'counts', 'Record counted quantities', recordCountsSchema, { items: [{ productId: id3, countedQuantity: 47 }] }),
  action('Stock counts', '/api/v1/stock-counts', 'post', 'Post variances as stock adjustments (all lines must be counted)'),
  action('Stock counts', '/api/v1/stock-counts', 'cancel', 'Cancel an open count'),

  ...crud('Customers', '/api/v1/customers', 'customer', { create: createCustomerSchema, update: updateCustomerSchema, list: listCustomersQuerySchema }),

  {
    method: 'post',
    path: '/api/v1/sales-orders',
    tag: 'Sales orders',
    summary: 'Create a pending sales order (prices are taken from the catalogue)',
    body: createSalesOrderSchema,
    example: { customerId: id, locationId: id2, discountAmount: '5.00', taxRate: '8.25', items: [{ productId: id3, quantity: 2 }] },
    notFound: true,
  },
  { method: 'get', path: '/api/v1/sales-orders', tag: 'Sales orders', summary: 'List sales orders (paginated)', query: listSalesOrdersQuerySchema },
  { method: 'get', path: '/api/v1/sales-orders/:id', tag: 'Sales orders', summary: 'Get a sales order with items and payments', params: idParamSchema, notFound: true },
  action('Sales orders', '/api/v1/sales-orders', 'confirm', 'Confirm an order and reserve stock'),
  { ...action('Sales orders', '/api/v1/sales-orders', 'payments', 'Pay for a confirmed order (simulated gateway)', paySalesOrderSchema, { method: 'CARD' }), status: 201 },
  action('Sales orders', '/api/v1/sales-orders', 'fulfil', 'Fulfil a paid order (consumes reserved stock)'),
  { method: 'get', path: '/api/v1/sales-orders/:id/returns', tag: 'Sales returns', summary: 'List returns of a sales order', params: idParamSchema, query: listSalesReturnsQuerySchema, notFound: true },
  { method: 'post', path: '/api/v1/sales-orders/:id/returns', tag: 'Sales returns', summary: 'Return units of a fulfilled order, refund and optionally restock', params: idParamSchema, body: createSalesReturnSchema, example: { items: [{ productId: id3, quantity: 1, restock: true, reason: 'Wrong size' }] }, notFound: true },
  { method: 'get', path: '/api/v1/sales-returns/:id', tag: 'Sales returns', summary: 'Get a sales return', params: idParamSchema, notFound: true },
  action('Sales orders', '/api/v1/sales-orders', 'cancel', 'Cancel an order, refunding any payment and releasing stock', cancelSalesOrderSchema),

  report('inventory-summary', 'Stock totals grouped by location, product or category', inventorySummaryQuerySchema),
  report('low-stock', 'Products at or below their reorder level', lowStockQuerySchema),
  report('in-transit', 'Stock dispatched by transfers and not yet accounted for at the destination', inTransitQuerySchema),
  report('stock-valuation', 'Stock value at current cost and retail price', stockValuationQuerySchema),
  report('sales-summary', 'Fulfilled sales by location, day or month, with top products', salesSummaryQuerySchema),
  report('product-movement', 'Opening, inbound, outbound and closing balance of a product', productMovementQuerySchema),
  report('purchases', 'Purchase orders by supplier or month with ordered vs received', purchasesQuerySchema),
];

const idempotencyHeaders = z.object({
  'Idempotency-Key': z
    .string()
    .optional()
    .meta({ description: 'Makes the POST safe to retry: same key and body returns the first response (header Idempotent-Replayed: true). 1-255 chars of A-Z a-z 0-9 _ . : -' }),
  'X-Actor': z.string().optional().meta({ description: 'Who is calling, recorded in the audit log. Informational only: the API has no authentication.' }),
});

const errorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string().meta({ example: 'VALIDATION_ERROR' }),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

const dataSchema = z.object({ success: z.literal(true), data: z.unknown() });
const pagedSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
  meta: z.object({ page: z.number().int(), limit: z.number().int(), total: z.number().int() }),
});

/** Endpoints that accept `page` return `meta` next to `data`. */
const isPaged = (e: EndpointDoc): boolean => e.query instanceof z.ZodObject && 'page' in e.query.shape;

const toOpenApiPath = (p: string): string => p.replace(/:(\w+)/g, '{$1}');

export function buildOpenApiDocument(): Record<string, unknown> {
  const registry = new OpenAPIRegistry();
  const errorResponse = (description: string) => ({
    description,
    content: { 'application/json': { schema: errorSchema } },
  });

  for (const e of endpoints) {
    const write = e.method !== 'get';
    const hasInput = !!(e.params || e.query || e.body);
    const status = e.status ?? (e.method === 'post' ? 201 : 200);
    const success = isPaged(e) ? pagedSchema : dataSchema;

    registry.registerPath({
      method: e.method,
      path: toOpenApiPath(e.path),
      tags: [e.tag],
      summary: e.summary,
      request: {
        ...(e.params ? { params: e.params as never } : {}),
        ...(e.method === 'post' ? { headers: idempotencyHeaders as never } : {}),
        ...(e.query ? { query: e.query as never } : {}),
        ...(e.body
          ? {
              body: {
                required: true,
                content: { 'application/json': { schema: e.body as never, ...(e.example !== undefined ? { example: e.example } : {}) } },
              },
            }
          : {}),
      },
      responses: {
        [status]: { description: 'Success', content: { 'application/json': { schema: success } } },
        ...(hasInput ? { 400: errorResponse('Validation failed') } : {}),
        ...(e.notFound ? { 404: errorResponse('Not found') } : {}),
        ...(write ? { 409: errorResponse('Conflict, invalid state or insufficient stock') } : {}),
        ...(e.tag === 'Health' ? {} : { 429: errorResponse('Rate limit exceeded') }),
        500: errorResponse('Unexpected server error'),
      },
    });
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Retail Inventory Management API',
      version: '1.0.0',
      description:
        'Inventory, procurement, transfers, sales and reporting. Successful responses are `{ success: true, data }`; lists add `meta: { page, limit, total }`; errors are `{ success: false, error: { code, message, details? } }`. Money is a decimal string. There is no authentication; send X-Actor to label audit entries. State-changing POSTs accept an Idempotency-Key header.',
    },
    servers: [{ url: '/' }],
    tags: [...new Set(endpoints.map((e) => e.tag))].map((name) => ({ name })),
  }) as unknown as Record<string, unknown>;
}
