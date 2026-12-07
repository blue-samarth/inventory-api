import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateBrandInput, ListBrandsQuery, UpdateBrandInput } from './brands.schema';
import { brandService } from './brands.service';

export const brandController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await brandService.create(req.body as CreateBrandInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListBrandsQuery;
    res.json(paginatedBody(await brandService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await brandService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await brandService.update(String(req.params['id']), req.body as UpdateBrandInput);
    res.json({ success: true, data });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const data = await brandService.remove(String(req.params['id']));
    res.json({ success: true, data });
  },
};
