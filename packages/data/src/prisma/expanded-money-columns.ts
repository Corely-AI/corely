import { ValidationError } from "@corely/kernel";

const signedInt32Minimum = -2_147_483_648;
const signedInt32Maximum = 2_147_483_647;

export function moneyStorageColumns(amount: number): { legacy: number; expanded: number | null } {
  if (!Number.isSafeInteger(amount)) {
    throw new ValidationError(
      "The amount must be a whole number in the supported minor-unit range."
    );
  }
  if (amount >= signedInt32Minimum && amount <= signedInt32Maximum) {
    return { legacy: amount, expanded: null };
  }
  return { legacy: 0, expanded: amount };
}

/**
 * Keep existing readers and writers compatible while the additive money columns roll out.
 * Enable wider writes only after the deployment has replaced readers of the old columns.
 */
export function expandedMoneyColumns(amount: number): { legacy: number; expanded: number | null } {
  const columns = moneyStorageColumns(amount);
  if (columns.expanded !== null && process.env.CORELY_ENABLE_WIDE_MONEY !== "true") {
    throw new ValidationError(
      "The deployment has not enabled amounts above the legacy storage range."
    );
  }
  return columns;
}
