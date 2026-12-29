import { defineConfig, devices } from "@playwright/test";

const externalBase = process.env.GOOGLE_SHEETS_TEST_BASE_URL;
const baseURL = externalBase ?? "http://127.0.0.1:5954";

export default defineConfig({
  testDir: "./tests/google-sheets-register",
  outputDir: "test-results/google-sheets-register",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    contextOptions: { reducedMotion: "reduce" },
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
  },
  ...(externalBase
    ? {}
    : {
        webServer: {
          cwd: "../web",
          command: "pnpm exec vite preview --host 127.0.0.1 --port 5954 --strictPort",
          url: baseURL,
          timeout: 60_000,
          reuseExistingServer: false,
        },
      }),
});
