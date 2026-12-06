type HoldStatus = "ACTIVE" | "CONFIRMED" | "EXPIRED" | "CANCELLED";

interface PaidBookingResolution {
  now: Date;
  signatureDeadline: Date;
  hold: { status: HoldStatus; expiresAt: Date };
  agreement: {
    acceptedAt: Date | null;
    artifactSha256: string | null;
  } | null;
}

/**
 * The existing Booking hold remains the authority for occupancy. The extra hold
 * time after the signature deadline is reserved for verifying an on-time signature.
 */
export function resolvePaidBooking({
  now,
  signatureDeadline,
  hold,
  agreement,
}: PaidBookingResolution): "wait" | "confirm" | "release" | "confirmed" {
  if (hold.status === "CONFIRMED") {
    return "confirmed";
  }
  if (hold.status !== "ACTIVE" || hold.expiresAt <= now) {
    return "release";
  }

  const timelyAcceptance = agreement?.acceptedAt && agreement.acceptedAt < signatureDeadline;
  if (timelyAcceptance && agreement?.artifactSha256) {
    return "confirm";
  }
  if (timelyAcceptance || now < signatureDeadline) {
    return "wait";
  }
  return "release";
}
