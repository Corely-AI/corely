import { createHash } from "node:crypto";
import type { PreviewOpeningBalancesInput } from "@corely/contracts";
import { ValidationError } from "@corely/kernel";

export function calculateOpeningBalanceTotals(lines: PreviewOpeningBalancesInput["lines"]) {
  const keys = new Set<string>();
  let debit = 0n;
  let credit = 0n;
  let outstandingCount = 0;

  for (const line of lines) {
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0) {
      throw new ValidationError("Opening balance amounts must be positive whole đồng.");
    }
    const item = line.outstandingItem;
    const key = item
      ? JSON.stringify([line.accountId, item.kind, item.partyId, item.documentRef])
      : line.accountId;
    if (keys.has(key)) {
      throw new ValidationError("An opening balance account or outstanding item was repeated.");
    }
    keys.add(key);
    outstandingCount += item ? 1 : 0;
    const amount = BigInt(line.amountMinor);
    if (line.direction === "Debit") {
      debit += amount;
    } else {
      credit += amount;
    }
  }

  if (debit !== credit || debit === 0n) {
    throw new ValidationError("Opening balance debits and credits must balance.");
  }
  if (debit > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ValidationError(
      "The opening balance total exceeds the supported exact amount range."
    );
  }

  return { debitMinor: Number(debit), creditMinor: Number(credit), outstandingCount };
}

export function approvedOpeningBalanceEntryId(
  tenantId: string,
  legalEntityId: string,
  fiscalYear: number
): string {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([tenantId, legalEntityId, fiscalYear]))
    .digest("hex");
  return `opening-${fingerprint}`;
}
