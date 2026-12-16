import { defineConfig } from '@playwright/test';

// Each test launches its own Chromium with the built extension (see tests/e2e/harness.ts).
// Run `pnpm build` first: the tests load dist/.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results/playwright',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // One worker: the probe tests merge their findings into test-results/capture-proof.json.
  workers: 1,
  retries: 0,
  reporter: [['list']],
  webServer: [
    {
      command: 'pnpm fixture:dev',
      url: 'http://localhost:5173/',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm fixture:build && pnpm fixture:preview',
      url: 'http://localhost:4173/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
