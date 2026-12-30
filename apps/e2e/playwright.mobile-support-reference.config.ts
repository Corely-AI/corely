import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/mobile-support-reference",
  workers: 1,
  retries: 0,
  reporter: "line",
  timeout: 120_000,
});
