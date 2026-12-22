import { defineConfig } from 'vitest/config';

// Two projects: `unit` (core, tools, server unit tests; no services, fast) and `server`
// (integration tests against the real test Postgres / Redis, run one file at a time).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: [
            'packages/*/test/**/*.test.ts',
            'tools/test/**/*.test.ts',
            'apps/server/test/unit/**/*.test.ts',
          ],
        },
      },
      {
        test: {
          name: 'server',
          include: ['apps/server/test/integration/**/*.test.ts'],
          globalSetup: ['apps/server/test/integration/globalSetup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
