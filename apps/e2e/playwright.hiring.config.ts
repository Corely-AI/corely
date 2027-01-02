import { defineConfig, devices } from "@playwright/test";

// Use a local Backoffice pointed at /api. All API traffic is handled by browser fixtures.
const port = Number(process.env.HIRING_WEB_PORT ?? 5951);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/hiring",
  outputDir: "test-results/hiring",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1280, height: 900 },
    timezoneId: "Europe/Berlin",
    contextOptions: { reducedMotion: "reduce" },
    channel: process.env.PLAYWRIGHT_CHANNEL,
    screenshot: "only-on-failure",
  },
  webServer: {
    cwd: "../web",
    command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    env: { VITE_API_BASE_URL: "/api" },
    reuseExistingServer: !!process.env.HIRING_WEB_PORT,
    timeout: 60_000,
  },
});
