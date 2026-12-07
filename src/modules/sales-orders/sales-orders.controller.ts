import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type {
  CancelSalesOrderInput,
  CreateSalesOrderInput,
  ListSalesOrdersQuery,
  PaySalesOrderInput,
} from './sales-orders.schema';
import { salesOrderService } from './sales-orders.service';

const idOf = (req: Request): string => String(req.params['id']);

export const salesOrderController = {
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await salesOrderService.create(req.body as CreateSalesOrderInput) });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListSalesOrdersQuery;
    res.json(paginatedBody(await salesOrderService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await salesOrderService.getById(idOf(req)) });
  },

  async confirm(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await salesOrderService.confirm(idOf(req)) });
  },

  async pay(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await salesOrderService.pay(idOf(req), req.body as PaySalesOrderInput) });
  },

  async fulfil(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await salesOrderService.fulfil(idOf(req)) });
  },

  async cancel(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await salesOrderService.cancel(idOf(req), req.body as CancelSalesOrderInput) });
  },
};
