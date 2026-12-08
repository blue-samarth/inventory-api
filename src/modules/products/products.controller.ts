import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type { ConvertQuery, CreateProductInput, CreateUomInput, ListProductsQuery, UpdateProductInput } from './products.schema';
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

  async getByBarcode(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await productService.getByBarcode(String(req.params['code'])) });
  },

  async listUoms(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await productService.listUoms(String(req.params['id'])) });
  },

  async addUom(req: Request, res: Response): Promise<void> {
    res.status(201).json({ success: true, data: await productService.addUom(String(req.params['id']), req.body as CreateUomInput) });
  },

  async removeUom(req: Request, res: Response): Promise<void> {
    await productService.removeUom(String(req.params['id']), String(req.params['unit']));
    res.json({ success: true, data: { removed: true } });
  },

  async convert(req: Request, res: Response): Promise<void> {
    res.json({ success: true, data: await productService.convert(String(req.params['id']), req.query as unknown as ConvertQuery) });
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
