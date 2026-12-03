import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.HOSTINGER_E2E_PORT || 8788);
const HOST = '127.0.0.1';
const baseURL = `http://${HOST}:${PORT}`;
const php = process.env.PHP_BINARY || 'php';

export default defineConfig({
  testDir: './tests/e2e',
  // Keep every spec discoverable; the gate commands select the exact files to run.
  testMatch: ['*.spec.ts'],
  outputDir: './test-results/playwright-hostinger',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000
  },
  projects: [
    {
      name: 'mobile-360',
      use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 720 } }
    },
    {
      name: 'desktop-1280',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }
    }
  ],
  webServer: {
    command: `${php} -S ${HOST}:${PORT} -t dist hostinger/bin/dev-router.php`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      HOSTINGER_ENV: 'local',
      HOSTINGER_E2E_MODE: '1'
    }
  }
});
