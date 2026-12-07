import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { AdjustInput, AvailabilityQuery, HistoryQuery, ReceiveInput } from './inventory.schema';
import { inventoryService } from './inventory.service';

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

  async history(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as HistoryQuery;
    res.json(paginatedBody(await inventoryService.getHistory(query), query));
  },
};
