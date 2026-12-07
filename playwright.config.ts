import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 4173);
const HOST = '127.0.0.1';
const baseURL = `http://${HOST}:${PORT}`;

/**
 * The suite runs against the local Express server in E2E_MODE, which exposes
 * the deterministic session endpoints the tests need. The browser bundle is
 * served by the Vite middleware inside the same process, so a single server
 * covers the API and the app.
 */
export default defineConfig({
  testDir: './tests/e2e',
  // hostinger-smoke.spec.ts targets the PHP router in
  // playwright.hostinger.config.ts; it must not run against Express.
  testIgnore: '**/hostinger-smoke.spec.ts',
  outputDir: './test-results/playwright',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/playwright-results.json' }]
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 20_000,
    navigationTimeout: 60_000
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: {
    command: 'tsx server.ts',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      E2E_MODE: '1',
      E2E_MAIL_CAPTURE: '1',
      ALLOW_INSECURE_AUTH: '1',
      E2E_OWNER_EMAIL: 'owner@e2e.nilelink.test',
      E2E_OWNER_PASSWORD: 'e2e-only-password-not-for-production',
      BOOTSTRAP_ADMIN_EMAIL: 'admin@e2e.nilelink.test',
      BOOTSTRAP_ADMIN_TOKEN: 'e2e-only-bootstrap-token-not-for-production',
      SUPER_ADMIN_PIN: '426850',
      EMPLOYEE_PIN_PEPPER: 'e2e-only-pin-pepper-that-is-at-least-32-characters',
      // Real Turnstile cannot be solved in the browser suite; local dev auth
      // bypass covers registration and the wizard still tests its own gating.
      TURNSTILE_SITE_KEY: '',
      TURNSTILE_SECRET_KEY: '',
      PORT: String(PORT),
      NODE_ENV: 'development'
    }
  }
});
