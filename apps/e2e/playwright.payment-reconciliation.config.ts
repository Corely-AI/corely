import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/payment-reconciliation",
  outputDir: "test-results/payment-reconciliation",
  workers: 1,
  timeout: 180_000,
  reporter: "line",
  use: {
    baseURL: process.env.PAYMENT_RECONCILIATION_WEB_ORIGIN ?? "http://127.0.0.1:5955",
    reducedMotion: "reduce",
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } },
  ],
});
