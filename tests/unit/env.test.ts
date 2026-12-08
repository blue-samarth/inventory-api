import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/envSchema';

const valid = { DATABASE_URL: 'postgresql://u:p@localhost:5433/db' };

describe('environment schema', () => {
  it('applies defaults', () => {
    const result = parseEnv(valid);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: valid.DATABASE_URL,
      LOG_LEVEL: 'info',
      RATE_LIMIT_MAX: 300,
      RATE_LIMIT_WINDOW_MS: 60000,
      DB_POOL_MAX: 10,
      DB_STATEMENT_TIMEOUT_MS: 30000,
      ENABLE_DOCS: false,
      REQUEST_TIMEOUT_MS: 30000,
      JOBS_ENABLED: true,
    });
  });

  it('coerces PORT from a string and accepts all declared values', () => {
    const result = parseEnv({ ...valid, NODE_ENV: 'production', PORT: '8080', LOG_LEVEL: 'silent', DATABASE_URL_TEST: 'postgresql://t', CORS_ORIGINS: 'https://a.example.com' });
    expect(result.data).toMatchObject({ NODE_ENV: 'production', PORT: 8080, LOG_LEVEL: 'silent', DATABASE_URL_TEST: 'postgresql://t' });
  });

  it('requires DATABASE_URL', () => {
    const result = parseEnv({});
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['DATABASE_URL']);
    expect(parseEnv({ DATABASE_URL: '' }).success).toBe(false);
  });

  it('rejects invalid values and reports every problem', () => {
    const result = parseEnv({ DATABASE_URL: 'x', NODE_ENV: 'staging', PORT: '-1', LOG_LEVEL: 'loud' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.')).sort()).toEqual(['LOG_LEVEL', 'NODE_ENV', 'PORT']);
    expect(parseEnv({ ...valid, PORT: 'abc' }).success).toBe(false);
    expect(parseEnv({ ...valid, PORT: '3000.5' }).success).toBe(false);
  });
});
