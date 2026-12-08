import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateSalesReturnInput, ListSalesReturnsQuery } from './sales-returns.schema';
import { salesReturnService } from './sales-returns.service';

export const salesReturnController = {
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await salesReturnService.create(String(req.params['id']), req.body as CreateSalesReturnInput) });
  },
  async listForOrder(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListSalesReturnsQuery;
    res.json(paginatedBody(await salesReturnService.listForOrder(String(req.params['id']), query), query));
  },
  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await salesReturnService.getById(String(req.params['id'])) });
  },
};
