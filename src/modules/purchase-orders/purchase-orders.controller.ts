import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type {
  CancelPurchaseOrderInput,
  CreatePurchaseOrderInput,
  ListPurchaseOrdersQuery,
  UpdatePurchaseOrderInput,
} from './purchase-orders.schema';
import { purchaseOrderService } from './purchase-orders.service';

const idOf = (req: Request): string => String(req.params['id']);

export const purchaseOrderController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await purchaseOrderService.create(req.body as CreatePurchaseOrderInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListPurchaseOrdersQuery;
    res.json(paginatedBody(await purchaseOrderService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseOrderService.getById(idOf(req)) });
  },

  async update(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseOrderService.update(idOf(req), req.body as UpdatePurchaseOrderInput) });
  },

  async submit(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseOrderService.submit(idOf(req)) });
  },

  async cancel(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseOrderService.cancel(idOf(req), req.body as CancelPurchaseOrderInput) });
  },

  async close(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await purchaseOrderService.close(idOf(req)) });
  },
};
