import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "landing-*.spec.ts",
  fullyParallel: true,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.BASE_URL || "http://127.0.0.1:4181",
    trace: "retain-on-failure",
  },
});
