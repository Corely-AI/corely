import { defineConfig, devices } from "@playwright/test";

const external = process.env.FINANCE_DOCUMENTS_WEB_URL;
const baseURL = external ?? "http://127.0.0.1:5953";
export default defineConfig({
  testDir: "./tests/finance-documents",
  outputDir: "test-results/finance-documents",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    viewport: { width: 1440, height: 900 },
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
  },
  webServer: external
    ? undefined
    : {
        cwd: "../web",
        command: "pnpm exec vite preview --host 127.0.0.1 --port 5953 --strictPort",
        url: baseURL,
        timeout: 60_000,
        reuseExistingServer: false,
      },
});
