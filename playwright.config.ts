import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testIgnore: 'forges/**',
  fullyParallel: true,
  workers: 4,
  reporter: 'line',
  use: { baseURL: 'http://localhost:4173' },
  webServer: { command: 'node tests/server.mjs', port: 4173 },
  projects: [
    { name: 'unit', testDir: 'tests/unit' },
    ...(['Desktop Chrome', 'Desktop Firefox', 'Desktop Safari'] as const).map((device, i) => ({
      name: ['chromium', 'firefox', 'webkit'][i]!,
      testIgnore: ['unit/**', 'forges/**'],
      use: devices[device]!,
    })),
  ],
});
