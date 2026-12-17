import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts', 'scripts/__tests__/**/*.spec.mjs'],
    exclude: ['dist/**', 'node_modules/**'], // sem isso cada teste roda duas vezes (T-1)
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
