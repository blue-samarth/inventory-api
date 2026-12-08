import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateStockCountInput, ListStockCountsQuery, RecordCountsInput } from './stock-counts.schema';
import { stockCountService } from './stock-counts.service';

const idOf = (req: Request): string => String(req.params['id']);

export const stockCountController = {
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await stockCountService.create(req.body as CreateStockCountInput) });
  },
  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListStockCountsQuery;
    res.json(paginatedBody(await stockCountService.list(query), query));
  },
  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await stockCountService.getById(idOf(req)) });
  },
  async record(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await stockCountService.record(idOf(req), req.body as RecordCountsInput) });
  },
  async post(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await stockCountService.post(idOf(req)) });
  },
  async cancel(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await stockCountService.cancel(idOf(req)) });
  },
};
