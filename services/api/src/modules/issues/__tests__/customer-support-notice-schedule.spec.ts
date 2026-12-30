import { describe, expect, it } from "vitest";
import { nextCustomerDigest } from "../application/support/customer-support-notice-schedule";

describe("customer support digest civil clock", () => {
  it("keeps the configured wall time across spring-forward and fall-back", () => {
    const schedule = { enabled: true, digestTime: "09:00", timeZone: "Europe/Berlin" };
    expect(nextCustomerDigest(new Date("2026-03-28T08:00:00Z"), schedule).toISOString()).toBe(
      "2026-03-29T07:00:00.000Z"
    );
    expect(nextCustomerDigest(new Date("2026-10-24T07:00:00Z"), schedule).toISOString()).toBe(
      "2026-10-25T08:00:00.000Z"
    );
  });

  it("uses the next real minute when local clock time is skipped", () => {
    expect(
      nextCustomerDigest(new Date("2026-03-29T00:00:00Z"), {
        enabled: true,
        digestTime: "02:30",
        timeZone: "Europe/Berlin",
      }).toISOString()
    ).toBe("2026-03-29T01:00:00.000Z");
  });

  it("does not schedule the same local digest time twice during a repeated hour", () => {
    const schedule = { enabled: true, digestTime: "02:30", timeZone: "Europe/Berlin" };
    const first = nextCustomerDigest(new Date("2026-10-24T23:00:00Z"), schedule);
    expect(nextCustomerDigest(first, schedule).toISOString()).toBe("2026-10-26T01:30:00.000Z");
  });
});
