import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreatePurchaseReturnInput, ListPurchaseReturnsQuery } from './purchase-returns.schema';
import { purchaseReturnService } from './purchase-returns.service';

const idOf = (req: Request): string => String(req.params['id']);

export const purchaseReturnController = {
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await purchaseReturnService.create(idOf(req), req.body as CreatePurchaseReturnInput) });
  },
  async listForOrder(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListPurchaseReturnsQuery;
    res.json(paginatedBody(await purchaseReturnService.listForOrder(idOf(req), query), query));
  },
  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListPurchaseReturnsQuery;
    res.json(paginatedBody(await purchaseReturnService.list(query), query));
  },
  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseReturnService.getById(idOf(req)) });
  },
  async ship(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseReturnService.ship(idOf(req)) });
  },
  async credit(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseReturnService.credit(idOf(req)) });
  },
  async cancel(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseReturnService.cancel(idOf(req)) });
  },
};
