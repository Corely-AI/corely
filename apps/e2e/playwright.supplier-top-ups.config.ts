import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:5949";
export default defineConfig({
  testDir: "./tests/supplier-top-ups",
  outputDir: "test-results/supplier-top-ups",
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
    process.env.CORELY_TOP_UP_DOCKER_WEB === "1"
      ? undefined
      : {
          cwd: "../web",
          command: "pnpm exec vite preview --host 127.0.0.1 --port 5949 --strictPort",
          url: baseURL,
          timeout: 60_000,
          reuseExistingServer: false,
        },
});
