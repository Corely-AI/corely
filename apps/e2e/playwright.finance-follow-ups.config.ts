import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.FINANCE_FOLLOW_UP_WEB_URL ?? "http://127.0.0.1:5957";

export default defineConfig({
  testDir: "./tests/finance-follow-ups",
  outputDir: "test-results/finance-follow-ups",
  workers: 1,
  reporter: "list",
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL, screenshot: "only-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" } },
  ],
  webServer: process.env.FINANCE_FOLLOW_UP_WEB_URL
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5957 --strictPort",
        url: baseURL,
        timeout: 60000,
      },
});
