import type { Request, Response } from 'express';
import type {
  InTransitQuery,
  InventorySummaryQuery,
  LowStockQuery,
  ProductMovementQuery,
  PurchasesQuery,
  SalesSummaryQuery,
  StockValuationQuery,
} from './reports.schema';
import { reportsService } from './reports.service';

export const reportsController = {
  async inventorySummary(req: Request, res: Response): Promise<void> {
    const result = await reportsService.inventorySummary(req.query as unknown as InventorySummaryQuery);
    res.json({ success: true, ...result });
  },

  async lowStock(req: Request, res: Response): Promise<void> {
    const result = await reportsService.lowStock(req.query as unknown as LowStockQuery);
    res.json({ success: true, ...result });
  },

  async stockValuation(req: Request, res: Response): Promise<void> {
    const result = await reportsService.stockValuation(req.query as unknown as StockValuationQuery);
    res.json({ success: true, ...result });
  },

  async inTransit(req: Request, res: Response): Promise<void> {
    const result = await reportsService.inTransit(req.query as unknown as InTransitQuery);
    res.json({ success: true, ...result });
  },

  async salesSummary(req: Request, res: Response): Promise<void> {
    const result = await reportsService.salesSummary(req.query as unknown as SalesSummaryQuery);
    res.json({ success: true, ...result });
  },

  async productMovement(req: Request, res: Response): Promise<void> {
    const result = await reportsService.productMovement(req.query as unknown as ProductMovementQuery);
    res.json({ success: true, ...result });
  },

  async purchases(req: Request, res: Response): Promise<void> {
    const result = await reportsService.purchases(req.query as unknown as PurchasesQuery);
    res.json({ success: true, ...result });
  },
};
