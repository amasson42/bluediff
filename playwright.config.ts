import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  // Its own folder: Playwright empties it, and the forge tests keep their data next to it.
  outputDir: 'test-results/page',
  testIgnore: 'forges/**',
  fullyParallel: true,
  workers: 4,
  reporter: 'line',
  use: { baseURL: 'http://localhost:4173' },
  webServer: [
    { command: 'node tests/server.mjs', port: 4173 },
    { command: 'npx vite --port 4174 --strictPort', port: 4174 },
  ],
  projects: [
    { name: 'unit', testDir: 'tests/unit' },
    ...(['Desktop Chrome', 'Desktop Firefox', 'Desktop Safari'] as const).map((device, i) => ({
      name: ['chromium', 'firefox', 'webkit'][i]!,
      testIgnore: ['unit/**', 'forges/**'],
      use: devices[device]!,
    })),
  ],
});
