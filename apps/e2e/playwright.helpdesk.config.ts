import { defineConfig, devices } from "@playwright/test";

const externalWebOrigin = process.env.HELPDESK_E2E_WEB_ORIGIN ?? process.env.HELPDESK_E2E_WEB_URL;
const previewOrigin = "http://127.0.0.1:5226";

/**
 * Helpdesk across the built Backoffice, a running API and its disposable PostgreSQL database.
 * Build `apps/web` with `VITE_API_BASE_URL=/api`, start the API with the test harness enabled,
 * and set `API_URL` and `DATABASE_URL` to that API and database.
 * Set `HELPDESK_E2E_WEB_ORIGIN` or `HELPDESK_E2E_WEB_URL` to use an already running isolated Backoffice.
 * Set `HELPDESK_E2E_STORAGE_URL` to the API's local GCS emulator to verify image retry and readback.
 */
export default defineConfig({
  testDir: "./tests/helpdesk",
  outputDir: "test-results/helpdesk",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: externalWebOrigin ?? previewOrigin,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
  },
  ...(externalWebOrigin
    ? {}
    : {
        webServer: {
          cwd: "../web",
          command: "pnpm exec vite preview --host 127.0.0.1 --port 5226 --strictPort",
          url: previewOrigin,
          env: { CORELY_DEV_API_TARGET: process.env.API_URL ?? "http://localhost:3000" },
          timeout: 60_000,
          reuseExistingServer: false,
        },
      }),
});
