import { defineConfig, devices } from "@playwright/test";

const baseURL =
  process.env.CORELY_SCHEDULES_DOCKER_WEB === "1"
    ? (process.env.CORELY_SCHEDULES_WEB_URL ?? "http://127.0.0.1:8080")
    : "http://127.0.0.1:5950";
export default defineConfig({
  testDir: "./tests/purchase-order-schedules",
  outputDir: "test-results/purchase-order-schedules",
  reporter: "list",
  workers: 1,
  timeout: 60_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    screenshot: "only-on-failure",
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer:
    process.env.CORELY_SCHEDULES_DOCKER_WEB === "1"
      ? undefined
      : {
          cwd: "../web",
          command: "pnpm exec vite preview --host 127.0.0.1 --port 5950 --strictPort",
          url: baseURL,
          timeout: 60_000,
          reuseExistingServer: false,
        },
});
