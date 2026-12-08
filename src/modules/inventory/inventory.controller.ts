import type { Request, Response } from 'express';
import { cursorBody } from '../../shared/utils/cursor';
import { paginatedBody } from '../../shared/utils/pagination';
import type { AdjustInput, AvailabilityQuery, HistoryQuery, ReceiveInput, ReconciliationQueryInput } from './inventory.schema';
import { inventoryService } from './inventory.service';
import { reconciliationService } from './reconciliation.service';

export const inventoryController = {
  async receive(req: Request, res: Response): Promise<void> {
    const data = await inventoryService.receive(req.body as ReceiveInput);
    res.status(201).json({ success: true, data });
  },

  async adjust(req: Request, res: Response): Promise<void> {
    const data = await inventoryService.adjust(req.body as AdjustInput);
    res.status(201).json({ success: true, data });
  },

  async availability(req: Request, res: Response): Promise<void> {
    const data = await inventoryService.getAvailability(req.query as unknown as AvailabilityQuery);
    res.json({ success: true, data });
  },

  async reconciliation(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ReconciliationQueryInput;
    const result = await reconciliationService.run(query);
    res.json({ success: true, data: result.items, meta: { page: query.page, limit: query.limit, total: result.total } });
  },

  async history(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as HistoryQuery;
    if (query.cursor !== undefined || query.mode === 'cursor') {
      res.json(cursorBody(await inventoryService.getHistoryCursor(query), query.limit));
      return;
    }
    res.json(paginatedBody(await inventoryService.getHistory(query), query));
  },
};
