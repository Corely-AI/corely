import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:5256";

export default defineConfig({
  testDir: "./tests/backoffice-webmcp",
  outputDir: "test-results/backoffice-webmcp",
  reporter: "list",
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 25_000 },
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 900 },
    baseURL,
    channel: "chrome",
    launchOptions: { args: ["--enable-blink-features=WebMCP,WebMCPTesting"] },
    reducedMotion: "reduce",
  },
  webServer:
    process.env.WEBMCP_E2E_USE_DOCKER === "true"
      ? undefined
      : {
          cwd: "../web",
          command: "pnpm exec vite --host 127.0.0.1 --port 5256 --strictPort",
          url: baseURL,
          timeout: 90_000,
          reuseExistingServer: false,
          env: { VITE_API_BASE_URL: "/api", VITE_BACKOFFICE_WEBMCP_ENABLED: "true" },
        },
});
