import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateCustomerInput, ListCustomersQuery, UpdateCustomerInput } from './customers.schema';
import { customerService } from './customers.service';

export const customerController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await customerService.create(req.body as CreateCustomerInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListCustomersQuery;
    res.json(paginatedBody(await customerService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await customerService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await customerService.update(String(req.params['id']), req.body as UpdateCustomerInput);
    res.json({ success: true, data });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const data = await customerService.remove(String(req.params['id']));
    res.json({ success: true, data });
  },
};
