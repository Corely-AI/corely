import { SUPPORT_EMAIL_DOMAIN } from "@corely/contracts";

export function areAllowedSupportRecipients(
  addresses: readonly string[],
  excluded: readonly string[]
) {
  const excludedAddresses = new Set(excluded.map((address) => address.toLowerCase()));
  return addresses.every((address) => {
    const canonical = address.toLowerCase();
    return !canonical.endsWith("@" + SUPPORT_EMAIL_DOMAIN) && !excludedAddresses.has(canonical);
  });
}
