import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/payment-batches",
  outputDir: "test-results/payment-batches",
  workers: 1,
  retries: 0,
  reporter: "line",
  timeout: 120_000,
  use: {
    baseURL: process.env.PAYMENT_BATCHES_WEB_ORIGIN ?? "http://127.0.0.1:5951",
    channel: process.env.PLAYWRIGHT_CHANNEL,
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } },
  ],
});
