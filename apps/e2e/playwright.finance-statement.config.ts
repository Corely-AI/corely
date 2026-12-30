import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.FINANCE_STATEMENT_WEB_URL ?? "http://127.0.0.1:5958";
export default defineConfig({
  testDir: "./tests/finance-statement",
  outputDir: "test-results/finance-statement",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    screenshot: "only-on-failure",
  },
  webServer: process.env.FINANCE_STATEMENT_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5958 --strictPort",
        url: baseURL,
        timeout: 60000,
      },
});
