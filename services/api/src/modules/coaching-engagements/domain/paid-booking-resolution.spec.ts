import { describe, expect, it } from "vitest";
import { resolvePaidBooking } from "./paid-booking-resolution";

const signatureDeadline = new Date("2030-07-14T08:30:00Z");
const expiresAt = new Date("2030-07-14T08:45:00Z");
const activeHold = { status: "ACTIVE" as const, expiresAt };
const acceptedAt = new Date("2030-07-14T08:29:00Z");
const artifactSha256 = "a".repeat(64);

describe("resolvePaidBooking", () => {
  it("releases an unsigned hold at the signature deadline", () => {
    expect(
      resolvePaidBooking({
        now: signatureDeadline,
        signatureDeadline,
        hold: activeHold,
        agreement: null,
      })
    ).toBe("release");
  });

  it("reserves the slot for an on-time signer while the PDF is sealed", () => {
    const state = {
      now: signatureDeadline,
      signatureDeadline,
      hold: activeHold,
      agreement: { acceptedAt, artifactSha256: null },
    };
    expect(resolvePaidBooking(state)).toBe("wait");
    expect(
      resolvePaidBooking({
        ...state,
        agreement: { acceptedAt, artifactSha256 },
      })
    ).toBe("confirm");
  });

  it("never revives a released or expired slot and rejects a signature at the cutoff", () => {
    const state = {
      now: signatureDeadline,
      signatureDeadline,
      hold: activeHold,
      agreement: { acceptedAt, artifactSha256 },
    };
    expect(resolvePaidBooking({ ...state, hold: { ...activeHold, status: "CANCELLED" } })).toBe(
      "release"
    );
    expect(resolvePaidBooking({ ...state, now: expiresAt })).toBe("release");
    expect(
      resolvePaidBooking({
        ...state,
        agreement: { acceptedAt: signatureDeadline, artifactSha256 },
      })
    ).toBe("release");
  });
});
