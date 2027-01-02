import { defineConfig, devices } from "@playwright/test";

/**
 * Initiatives across the Backoffice, a running API and its disposable PostgreSQL database.
 * Start the API with the test harness enabled and set `API_URL` and `DATABASE_URL` to that API
 * and database. `INITIATIVES_WEB_URL` points at an already running Backoffice whose `/api` proxy
 * targets that API; without it the built `apps/web` is previewed.
 */
const webUrl = process.env.INITIATIVES_WEB_URL ?? "http://127.0.0.1:5233";

export default defineConfig({
  testDir: "./tests/initiatives",
  outputDir: "test-results/initiatives",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: webUrl,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    actionTimeout: 30_000,
    screenshot: "only-on-failure",
  },
  webServer: process.env.INITIATIVES_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5233 --strictPort",
        url: webUrl,
        env: { CORELY_DEV_API_TARGET: process.env.API_URL ?? "http://localhost:3000" },
        timeout: 60_000,
        reuseExistingServer: false,
      },
});
