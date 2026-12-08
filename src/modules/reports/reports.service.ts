import { NotFoundError } from '../../shared/errors/AppError';
import { toSkipTake } from '../../shared/utils/pagination';
import { brandRepository } from '../brands/brands.repository';
import { categoryRepository } from '../categories/categories.repository';
import { locationRepository } from '../locations/locations.repository';
import { productRepository } from '../products/products.repository';
import { supplierRepository } from '../suppliers/suppliers.repository';
import { reportsRepository } from './reports.repository';
import type {
  InTransitQuery,
  InventorySummaryQuery,
  LowStockQuery,
  ProductMovementQuery,
  PurchasesQuery,
  SalesSummaryQuery,
  StockValuationQuery,
} from './reports.schema';

interface Page {
  page: number;
  limit: number;
}

const meta = ({ page, limit }: Page, total: number) => ({ page, limit, total });

async function requireExisting(kind: string, id: string | undefined, find: (id: string) => Promise<unknown>): Promise<void> {
  if (!id) return;
  if (!(await find(id))) throw new NotFoundError(`${kind} not found`, { id });
}

const requireLocation = (id: string | undefined) => requireExisting('Location', id, (x) => locationRepository.findById(x));
const requireCategory = (id: string | undefined) => requireExisting('Category', id, (x) => categoryRepository.findById(x));
const requireBrand = (id: string | undefined) => requireExisting('Brand', id, (x) => brandRepository.findById(x));
const requireSupplier = (id: string | undefined) => requireExisting('Supplier', id, (x) => supplierRepository.findById(x));

export const reportsService = {
  async inventorySummary(query: InventorySummaryQuery) {
    await Promise.all([requireLocation(query.locationId), requireCategory(query.categoryId), requireBrand(query.brandId)]);
    const { skip, take } = toSkipTake(query);
    const { rows, total, totals } = await reportsRepository.inventorySummary(query.groupBy, query, skip, take);
    return { data: { groupBy: query.groupBy, groups: rows, totals }, meta: meta(query, total) };
  },

  async lowStock(query: LowStockQuery) {
    await Promise.all([requireLocation(query.locationId), requireCategory(query.categoryId), requireBrand(query.brandId)]);
    const { skip, take } = toSkipTake(query);
    const { rows, total } = await reportsRepository.lowStock(query, skip, take);
    return { data: rows, meta: meta(query, total) };
  },

  async stockValuation(query: StockValuationQuery) {
    await Promise.all([requireLocation(query.locationId), requireCategory(query.categoryId)]);
    const { skip, take } = toSkipTake(query);
    const { rows, total, totals } = await reportsRepository.stockValuation(query, skip, take);
    return { data: { method: query.method, groups: rows, totals }, meta: meta(query, total) };
  },

  async inTransit(query: InTransitQuery) {
    await Promise.all([requireLocation(query.sourceLocationId), requireLocation(query.destinationLocationId)]);
    const { skip, take } = toSkipTake(query);
    const { rows, total, totals } = await reportsRepository.inTransit(query, skip, take);
    return { data: { transfers: rows, totals }, meta: meta(query, total) };
  },

  async salesSummary(query: SalesSummaryQuery) {
    await requireLocation(query.locationId);
    const { skip, take } = toSkipTake(query);
    const { rows, total, totals, cancelledCount, topProducts } = await reportsRepository.salesSummary(
      query,
      query.groupBy,
      skip,
      take,
    );
    return {
      data: { groupBy: query.groupBy, groups: rows, totals, cancelledCount, topProducts },
      meta: meta(query, total),
    };
  },

  async productMovement(query: ProductMovementQuery) {
    const product = await productRepository.findById(query.productId);
    if (!product) throw new NotFoundError('Product not found', { id: query.productId });
    await requireLocation(query.locationId);

    const { skip, take } = toSkipTake(query);
    const { locations, byType, transactions, total } = await reportsRepository.productMovement(query, skip, take);
    const totals = locations.reduce(
      (sum, l) => ({
        openingBalance: sum.openingBalance + l.openingBalance,
        inbound: sum.inbound + l.inbound,
        outbound: sum.outbound + l.outbound,
        closingBalance: sum.closingBalance + l.closingBalance,
      }),
      { openingBalance: 0, inbound: 0, outbound: 0, closingBalance: 0 },
    );
    return {
      data: {
        product: { id: product.id, sku: product.sku, name: product.name },
        from: query.from ?? null,
        to: query.to ?? null,
        locations, // bounded by the number of locations that hold ledger rows for this product
        totals,
        byType,
        transactions,
      },
      meta: meta(query, total),
    };
  },

  async purchases(query: PurchasesQuery) {
    await requireSupplier(query.supplierId);
    const { skip, take } = toSkipTake(query);
    const { rows, total, totals } = await reportsRepository.purchases(query, query.groupBy, skip, take);
    return { data: { groupBy: query.groupBy, groups: rows, totals }, meta: meta(query, total) };
  },
};
