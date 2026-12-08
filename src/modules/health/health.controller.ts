import type { Request, Response } from 'express';
import { healthService } from './health.service';

export const healthController = {
  live(_req: Request, res: Response): void {
    res.status(200).json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
  },

  async check(_req: Request, res: Response): Promise<void> {
    const result = await healthService.check();
    res.status(result.database === 'up' ? 200 : 503).json(result);
  },
};
