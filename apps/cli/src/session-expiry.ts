import { HttpError } from "@corely/api-client";
import { CliSsoSessionStatusSchema } from "@corely/contracts/identity/sso";

/**
 * The expiry is extra information, so a failed lookup or an older server without the endpoint
 * returns null. Only a rejected session (401) is thrown.
 */
export async function readSessionExpiry(load: () => Promise<unknown>): Promise<string | null> {
  try {
    return CliSsoSessionStatusSchema.parse(await load()).expiresAt;
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      throw error;
    }
    return null;
  }
}

/** Local time plus the time left, for example "2 Jan 2027, 08:15 (in 11h 59m)". */
export function describeSessionExpiry(expiresAt: string, now = new Date(), timeZone?: string) {
  const expiry = new Date(expiresAt);
  const minutes = Math.max(0, Math.floor((expiry.getTime() - now.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  const left = hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
  const local = expiry.toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return `${local} (in ${left})`;
}
