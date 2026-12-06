import { validSigningExpiry } from "../../sign/public/signing-expiry";

const checkoutWindowMs = 10 * 60_000;

export function resolvePaidCoachingWindow(startAt: Date, signatureLeadMinutes: number, now: Date) {
  const checkoutExpiresAt = new Date(now.getTime() + checkoutWindowMs);
  const signatureDeadline = new Date(startAt.getTime() - signatureLeadMinutes * 60_000);
  if (checkoutExpiresAt >= signatureDeadline || !validSigningExpiry(signatureDeadline, now)) {
    return null;
  }
  return { checkoutExpiresAt, signatureDeadline };
}
