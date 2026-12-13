import { defineConfig, devices } from "@playwright/test";

const webUrl = process.env.BUDGETS_WEB_URL ?? "http://127.0.0.1:5187";

export default defineConfig({
  testDir: "./tests/budgets",
  outputDir: "test-results/budgets",
  workers: 1,
  timeout: 90000,
  expect: { timeout: 15000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: webUrl,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: process.env.BUDGETS_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5187 --strictPort",
        url: webUrl,
        timeout: 60000,
        reuseExistingServer: false,
      },
});
