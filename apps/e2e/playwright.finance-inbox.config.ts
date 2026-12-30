import { defineConfig, devices } from "@playwright/test";

const port = process.env.FINANCE_INBOX_WEB_PORT ?? "5945";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/finance-inbox",
  outputDir: "test-results/finance-inbox",
  reporter: "list",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 40_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    reducedMotion: "reduce",
    screenshot: "only-on-failure",
  },
  webServer: {
    cwd: "../web",
    command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
