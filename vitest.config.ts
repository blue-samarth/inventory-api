import { defineConfig } from 'vitest/config';

const serialDatabaseProject = (name: string, include: string) => ({
  test: {
    name,
    include: [include],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});

export default defineConfig({
  test: {
    pool: 'forks',
    // Database-backed projects share one database, so nothing may run in parallel.
    fileParallelism: false,
    maxWorkers: 1,
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], setupFiles: ['tests/unit/env.ts'] } },
      serialDatabaseProject('integration', 'tests/integration/**/*.test.ts'),
      serialDatabaseProject('e2e', 'tests/e2e/**/*.test.ts'),
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/server.ts'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
    },
  },
});
