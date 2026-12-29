type InvoiceLine = {
  description: string;
  quantity: number;
  unitCostCents: number;
  unitPriceUnset?: boolean;
};

const normalizeDescription = (description: string) =>
  description.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

export function compareRecurringInvoiceLines(
  expected: InvoiceLine[],
  submitted: InvoiceLine[],
  toleranceMinor: number
) {
  const available = [...expected];
  const differences = new Set<
    "EXTRA_LINE" | "MISSING_LINE" | "QUANTITY_CHANGED" | "PRICE_CHANGED"
  >();
  for (const line of submitted) {
    const matchesDescription = (candidate: InvoiceLine) =>
      normalizeDescription(candidate.description) === normalizeDescription(line.description);
    const matchesPrice = (candidate: InvoiceLine) =>
      candidate.unitPriceUnset ||
      Math.abs(candidate.unitCostCents - line.unitCostCents) <= toleranceMinor;
    let index = available.findIndex(
      (candidate) =>
        matchesDescription(candidate) &&
        !candidate.unitPriceUnset &&
        candidate.quantity === line.quantity &&
        matchesPrice(candidate)
    );
    if (index === -1) {
      index = available.findIndex(
        (candidate) =>
          matchesDescription(candidate) &&
          candidate.quantity === line.quantity &&
          candidate.unitPriceUnset
      );
    }
    if (index === -1) {
      index = available.findIndex(matchesDescription);
    }
    if (index === -1) {
      differences.add("EXTRA_LINE");
      continue;
    }
    const [matched] = available.splice(index, 1);
    if (matched.quantity !== line.quantity) {
      differences.add("QUANTITY_CHANGED");
    }
    if (!matchesPrice(matched)) {
      differences.add("PRICE_CHANGED");
    }
  }
  if (available.length) {
    differences.add("MISSING_LINE");
  }
  return [...differences];
}
