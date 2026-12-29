import { defineConfig, devices } from "@playwright/test";
const baseURL = process.env.PAYMENT_HANDOFF_WEB_URL ?? "http://127.0.0.1:5952";
export default defineConfig({
  testDir: "./tests/payment-batch-handoff",
  outputDir: "test-results/payment-batch-handoff",
  workers: 1,
  reporter: "list",
  timeout: 60000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    screenshot: "only-on-failure",
  },
  webServer: process.env.PAYMENT_HANDOFF_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5952 --strictPort",
        url: baseURL,
        timeout: 60000,
      },
});
