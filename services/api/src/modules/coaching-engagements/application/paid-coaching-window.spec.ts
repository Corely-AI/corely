import { describe, expect, it } from "vitest";
import { resolvePaidCoachingWindow } from "./paid-coaching-window";

describe("paid coaching signing window", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const leadMinutes = 60;
  const startAtFor = (offset: number) => new Date(now.getTime() + leadMinutes * 60_000 + offset);

  it("leaves a full checkout window before the signature deadline", () => {
    expect(resolvePaidCoachingWindow(startAtFor(10 * 60_000), leadMinutes, now)).toBeNull();
    expect(resolvePaidCoachingWindow(startAtFor(10 * 60_000 + 1), leadMinutes, now)).not.toBeNull();
  });

  it("caps the deadline instead of the appointment at the limit from Corely Sign", () => {
    const maxSigningWindow = 90 * 24 * 60 * 60_000;
    expect(resolvePaidCoachingWindow(startAtFor(maxSigningWindow), leadMinutes, now)).toEqual({
      checkoutExpiresAt: new Date("2026-01-01T00:10:00Z"),
      signatureDeadline: new Date("2026-04-01T00:00:00Z"),
    });
    expect(
      resolvePaidCoachingWindow(startAtFor(maxSigningWindow + 1), leadMinutes, now)
    ).toBeNull();
  });
});
