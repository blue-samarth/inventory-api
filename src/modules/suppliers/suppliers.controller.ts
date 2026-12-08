import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateSupplierInput, ListSuppliersQuery, UpdateSupplierInput } from './suppliers.schema';
import { supplierService } from './suppliers.service';

export const supplierController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await supplierService.create(req.body as CreateSupplierInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListSuppliersQuery;
    res.json(paginatedBody(await supplierService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await supplierService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await supplierService.update(String(req.params['id']), req.body as UpdateSupplierInput);
    res.json({ success: true, data });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const data = await supplierService.remove(String(req.params['id']));
    res.json({ success: true, data });
  },
};
