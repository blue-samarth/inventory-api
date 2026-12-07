import { healthRepository } from './health.repository';

export interface HealthStatus {
  status: 'ok' | 'error';
  uptime: number;
  timestamp: string;
  database: 'up' | 'down';
}

export const healthService = {
  async check(): Promise<HealthStatus> {
    let database: HealthStatus['database'] = 'up';
    try {
      await healthRepository.pingDatabase();
    } catch {
      database = 'down';
    }
    return {
      status: database === 'up' ? 'ok' : 'error',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      database,
    };
  },
};
