import { defineConfig, devices } from '@playwright/test';

const name = process.env.FORGE_NAME;

export default defineConfig({
  testDir: 'specs',
  testMatch: [`${process.env.FORGE_KIND || 'gitea'}.spec.ts`, ...(process.env.EXTENSION ? ['extension.spec.ts'] : [])],
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: 'line',
  globalSetup: './sign-in.ts',
  use: { baseURL: process.env.FORGE_URL, storageState: `test-results/forges/${name}-login.json` },
  projects: (['Desktop Chrome', 'Desktop Firefox', 'Desktop Safari'] as const).map((device, i) => ({
    name: ['chromium', 'firefox', 'webkit'][i]!,
    use: { ...devices[device]!, viewport: { width: 1400, height: 1000 } },
  })),
});
