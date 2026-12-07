import type { Request, Response } from 'express';
import { paginatedBody } from '../../shared/utils/pagination';
import type {
  CreateLocationInput,
  ListLocationInventoryQuery,
  ListLocationsQuery,
  UpdateLocationInput,
} from './locations.schema';
import { locationService } from './locations.service';

export const locationController = {
  async create(req: Request, res: Response): Promise<void> {
    const data = await locationService.create(req.body as CreateLocationInput);
    res.status(201).json({ success: true, data });
  },

  async list(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListLocationsQuery;
    res.json(paginatedBody(await locationService.list(query), query));
  },

  async getById(req: Request, res: Response): Promise<void> {
    const data = await locationService.getById(String(req.params['id']));
    res.json({ success: true, data });
  },

  async update(req: Request, res: Response): Promise<void> {
    const data = await locationService.update(String(req.params['id']), req.body as UpdateLocationInput);
    res.json({ success: true, data });
  },

  async setActive(req: Request, res: Response, isActive: boolean): Promise<void> {
    const data = await locationService.setActive(String(req.params['id']), isActive);
    res.json({ success: true, data });
  },

  async inventory(req: Request, res: Response): Promise<void> {
    const query = req.query as unknown as ListLocationInventoryQuery;
    const result = await locationService.getInventory(String(req.params['id']), query);
    res.json(paginatedBody(result, query));
  },
};
