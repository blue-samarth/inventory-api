import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { CreateCategoryInput, ListCategoriesQuery, UpdateCategoryInput } from './categories.schema';
import { categoryService } from './categories.service';

export const categoryController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await categoryService.create(req.body as CreateCategoryInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListCategoriesQuery;
    res.json(paginatedBody(await categoryService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await categoryService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await categoryService.update(String(req.params['id']), req.body as UpdateCategoryInput);
    res.json({ success: true, data });
  },

  async remove(req: Request, res: Response): Promise<void> {
    const data = await categoryService.remove(String(req.params['id']));
    res.json({ success: true, data });
  },
};
