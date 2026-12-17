import { expect, it } from "vitest";
import { SignupMetricSchema } from "./signup-metrics";

it("accepts only known anonymous counters", () => {
  const event = { stage: "form_view", surface: "web" };
  expect(SignupMetricSchema.safeParse(event).success).toBe(true);
  for (const extra of [
    { email: "test@example.invalid" },
    { url: "/" },
    { stage: "unknown" },
    { surface: "?" },
  ]) {
    expect(SignupMetricSchema.safeParse({ ...event, ...extra }).success).toBe(false);
  }
});
