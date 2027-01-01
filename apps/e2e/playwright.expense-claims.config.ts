import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.EXPENSE_CLAIMS_WEB_PORT ?? 5226);
const webOrigin = process.env.EXPENSE_CLAIMS_WEB_URL ?? process.env.EXPENSE_CLAIMS_WEB_ORIGIN;
const baseURL = webOrigin ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/expense-claims",
  outputDir: "test-results/expense-claims",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: webOrigin ? 180_000 : 60_000,
  expect: { timeout: webOrigin ? 85_000 : 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 720 },
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    contextOptions: { reducedMotion: "reduce" },
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
  },
  webServer: webOrigin
    ? undefined
    : {
        cwd: "../web",
        command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
        url: baseURL,
        timeout: 60_000,
        reuseExistingServer: false,
      },
});
