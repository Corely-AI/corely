import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:4186";
const offURL = process.env.LANDING_ANALYTICS_OFF_URL || "http://127.0.0.1:4181";
for (const value of [baseURL, offURL]) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
    throw new Error("The PostHog browser tests require loopback-only synthetic builds.");
  }
}

export default defineConfig({
  testDir: "./tests/landing-analytics",
  fullyParallel: true,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
});
