import type { CrmEmailPermissionBasis } from "@corely/contracts";

export type AudienceOutcome = "EMAILABLE" | "NO_EMAIL" | "NOT_PERMITTED" | "SUPPRESSED";

/**
 * Whether one contact may receive batch email. Suppression wins over permission, and a
 * contact needs a recorded basis other than NONE.
 */
export const classifyAudienceMember = (member: {
  email: string | null;
  basis: CrmEmailPermissionBasis;
  suppressed: boolean;
}): AudienceOutcome => {
  if (!member.email) {
    return "NO_EMAIL";
  }
  if (member.suppressed) {
    return "SUPPRESSED";
  }
  return member.basis === "NONE" ? "NOT_PERMITTED" : "EMAILABLE";
};

/** Reads a filter value typed as text into the stored type of its custom field. */
export const coerceCustomFieldValue = (type: string, value: string): string | number | boolean => {
  if (type === "NUMBER" || type === "MONEY") {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new TypeError(`Expected a number, got ${value}`);
    }
    return number;
  }
  if (type === "BOOLEAN") {
    const lowered = value.trim().toLowerCase();
    if (lowered !== "true" && lowered !== "false") {
      throw new TypeError(`Expected true or false, got ${value}`);
    }
    return lowered === "true";
  }
  return value;
};
