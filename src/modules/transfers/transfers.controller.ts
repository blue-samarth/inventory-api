import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type {
  CancelTransferInput,
  CreateTransferInput,
  ListTransfersQuery,
  ReceiveTransferInput,
  RejectTransferInput,
} from './transfers.schema';
import { transferService } from './transfers.service';

const idOf = (req: Request): string => String(req.params['id']);

export const transferController = {
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await transferService.create(req.body as CreateTransferInput) });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListTransfersQuery;
    res.json(paginatedBody(await transferService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.getById(idOf(req)) });
  },

  async approve(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.approve(idOf(req)) });
  },

  async reject(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.reject(idOf(req), req.body as RejectTransferInput) });
  },

  async cancel(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.cancel(idOf(req), req.body as CancelTransferInput) });
  },

  async dispatch(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.dispatch(idOf(req)) });
  },

  async receive(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await transferService.receive(idOf(req), req.body as ReceiveTransferInput) });
  },
};
