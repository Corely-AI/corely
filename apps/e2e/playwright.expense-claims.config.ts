import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.EXPENSE_CLAIMS_WEB_PORT ?? 5226);
const externalUrl = process.env.EXPENSE_CLAIMS_WEB_URL;
const baseURL = externalUrl ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/expense-claims",
  outputDir: "test-results/expense-claims",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 720 },
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    contextOptions: { reducedMotion: "reduce" },
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
  },
  webServer: externalUrl
    ? undefined
    : {
        cwd: "../web",
        command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
        url: baseURL,
        timeout: 60_000,
        reuseExistingServer: false,
      },
});
