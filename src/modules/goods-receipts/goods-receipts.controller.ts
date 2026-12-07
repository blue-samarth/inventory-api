import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateReceiptInput, ListReceiptsQuery } from './goods-receipts.schema';
import { goodsReceiptService } from './goods-receipts.service';

export const goodsReceiptController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await goodsReceiptService.create(String(req.params['id']), req.body as CreateReceiptInput);
    res.status(201).json({ success: true, data });
  },

  async listForPurchaseOrder(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListReceiptsQuery;
    res.json(paginatedBody(await goodsReceiptService.listForPurchaseOrder(String(req.params['id']), query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await goodsReceiptService.getById(String(req.params['id'])) });
  },
};
