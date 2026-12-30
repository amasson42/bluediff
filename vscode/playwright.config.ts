import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  outputDir: 'dist/test-results',
  // One server for all: the tests only read its repository.
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  globalTimeout: 100_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 900 }, baseURL: 'http://localhost:8443', screenshot: 'only-on-failure' },
});
