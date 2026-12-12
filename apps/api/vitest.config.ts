import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@amigo/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  test: { name: 'api', testTimeout: 20_000, hookTimeout: 20_000, env: { BASE_URL: 'http://localhost:3000' }, include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
});
