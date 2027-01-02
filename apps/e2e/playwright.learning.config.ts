import { defineConfig, devices } from "@playwright/test";

/**
 * Learning across the Backoffice, a running API and its disposable PostgreSQL database.
 * Start the API with the test harness enabled and set `API_URL` and `DATABASE_URL` to that API
 * and database. `LEARNING_WEB_URL` points at an already running Backoffice whose `/api` proxy
 * targets that API; without it the built `apps/web` is previewed.
 */
const webUrl = process.env.LEARNING_WEB_URL ?? "http://127.0.0.1:5227";

export default defineConfig({
  testDir: "./tests/learning",
  outputDir: "test-results/learning",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 420_000,
  expect: { timeout: 30_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: webUrl,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    actionTimeout: 30_000,
    screenshot: "only-on-failure",
  },
  webServer: process.env.LEARNING_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5227 --strictPort",
        url: webUrl,
        env: { CORELY_DEV_API_TARGET: process.env.API_URL ?? "http://localhost:3000" },
        timeout: 60_000,
        reuseExistingServer: false,
      },
});
