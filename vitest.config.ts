import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Vitest transpiles TypeScript with esbuild by default, and esbuild does NOT emit
// decorator metadata (`design:paramtypes`). Without that metadata Nest's DI cannot
// see constructor parameter types and every injected dependency is `undefined`.
// unplugin-swc swaps in SWC, which does emit the metadata.
export default defineConfig({
  test: {
    globals: false,
    include: ['test/**/*.spec.ts'],
    setupFiles: ['test/setup-env.ts'],
    globalSetup: ['test/global-setup.ts'], // fresh test DB: migrate + seed once per run
    // e2e tests boot a whole Nest app each; run files one at a time for clean logs.
    fileParallelism: false,
    passWithNoTests: true, // early tags have no tests yet
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
