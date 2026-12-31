// Browser tests for the panel in ui/, run against the built page:
// npx playwright test -c playwright.panel.config.mjs
import { defineConfig, devices } from '@playwright/test';

const PORT = 5181;

export default defineConfig({
  testDir: 'tests/panel',
  outputDir: 'test-results/panel',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['line'], ['github']] : 'line',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    // Mocked answers must reach the page; offline.spec.mjs turns workers back on.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], colorScheme: 'light' } },
    { name: 'phone', use: { ...devices['Pixel 7'], colorScheme: 'dark' } },
  ],
  webServer: {
    command: 'npm --prefix ui run build && npm --prefix ui run preview -- --strictPort',
    url: `http://localhost:${PORT}/`,
    // An older server would serve an older build.
    reuseExistingServer: false,
  },
});
