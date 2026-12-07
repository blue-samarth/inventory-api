import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateProductInput, ListProductsQuery, UpdateProductInput } from './products.schema';
import { productService } from './products.service';

export const productController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await productService.create(req.body as CreateProductInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListProductsQuery;
    res.json(paginatedBody(await productService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await productService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await productService.update(String(req.params['id']), req.body as UpdateProductInput);
    res.json({ success: true, data });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const data = await productService.remove(String(req.params['id']));
    res.json({ success: true, data });
  },
};
