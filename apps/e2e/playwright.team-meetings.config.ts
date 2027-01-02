import { defineConfig, devices } from "@playwright/test";

/**
 * Meetings across the Backoffice, a running API and its disposable PostgreSQL database.
 * Start the API with the test harness enabled and set `API_URL` and `DATABASE_URL` to that API
 * and database. `TEAM_MEETINGS_WEB_URL` points at an already running Backoffice whose `/api`
 * proxy targets that API; without it the built `apps/web` is previewed.
 */
const webUrl = process.env.TEAM_MEETINGS_WEB_URL ?? "http://127.0.0.1:5259";

export default defineConfig({
  testDir: "./tests/team-meetings",
  outputDir: "test-results/team-meetings",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 420_000,
  expect: { timeout: 30_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: webUrl,
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
    actionTimeout: 30_000,
    screenshot: "only-on-failure",
  },
  ...(process.env.TEAM_MEETINGS_WEB_URL
    ? {}
    : {
        webServer: {
          cwd: "../web",
          command: "pnpm exec vite preview --host 127.0.0.1 --port 5259 --strictPort",
          url: webUrl,
          env: { CORELY_DEV_API_TARGET: process.env.API_URL ?? "http://localhost:3000" },
          timeout: 60_000,
          reuseExistingServer: false,
        },
      }),
});
