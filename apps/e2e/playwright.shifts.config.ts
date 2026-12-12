import { defineConfig, devices } from "@playwright/test";

/**
 * Shifts across the built Backoffice, a running API and its disposable PostgreSQL database.
 * Build `apps/web` with `VITE_API_BASE_URL=/api`, start the API with the test harness enabled,
 * and set `API_URL` and `DATABASE_URL` to that API and database.
 */
export default defineConfig({
  testDir: "./tests/shifts",
  outputDir: "test-results/shifts",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:5225",
    channel: process.env.PLAYWRIGHT_CHANNEL,
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
  },
  webServer: {
    cwd: "../web",
    command: "pnpm exec vite preview --host 127.0.0.1 --port 5225 --strictPort",
    url: "http://127.0.0.1:5225",
    env: { CORELY_DEV_API_TARGET: process.env.API_URL ?? "http://localhost:3000" },
    timeout: 60_000,
    reuseExistingServer: false,
  },
});
