import type { TaxLineResultDto } from "../tax/tax.types";
import { VietnameseVatSnapshotSchema } from "../tax/vietnamese-vat.schema";

export function invoiceDocumentAmountScale(invoice: {
  currency: string;
  documentAmountScale?: number | null;
  taxSnapshot?: unknown;
  lines: Array<{ unitPriceMinor?: bigint | number | null; unitPriceCents: number }>;
}): 0 | 2 {
  if (invoice.currency !== "VND") {
    return 2;
  }
  const snapshot = invoice.taxSnapshot as { vietnamVat?: unknown } | null | undefined;
  const hasWholeDongBasis =
    invoice.documentAmountScale === 0 ||
    VietnameseVatSnapshotSchema.safeParse(snapshot?.vietnamVat).success ||
    invoice.lines.some(({ unitPriceMinor }) => unitPriceMinor != null);
  return hasWholeDongBasis ? 0 : 2;
}

const secondsPerHour = 3600;

export function invoiceTimeLineNetCents(durationSeconds: number, hourlyRateCents: number): number {
  const centsTimesSeconds = BigInt(durationSeconds) * BigInt(hourlyRateCents);
  return Number((centsTimesSeconds + 1800n) / 3600n);
}

export function invoiceLineNetCents(
  quantity: number,
  unitPriceCents: number,
  sourceType?: string | null
): number {
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isSafeInteger(unitPriceCents) ||
    unitPriceCents < 0
  ) {
    return 0;
  }
  if (Number.isInteger(quantity)) {
    return quantity * unitPriceCents;
  }
  if (sourceType === "time_billing") {
    // The database round-trip can lose the last digits of the stored hour quantity.
    // Recover whole seconds within that precision and preserve other legacy decimals.
    const storedSeconds = quantity * secondsPerHour;
    const seconds = Math.round(storedSeconds);
    const tolerance = Math.min(0.1, storedSeconds * 1e-14);
    if (Number.isSafeInteger(seconds) && Math.abs(storedSeconds - seconds) <= tolerance) {
      return invoiceTimeLineNetCents(seconds, unitPriceCents);
    }
  }

  // Round the line to the nearest currency minor unit, rounding half up.
  const [significand, exponent = "0"] = quantity.toString().split("e");
  const [integer, fraction = ""] = significand.split(".");
  const scale = fraction.length - Number(exponent);
  const divisor = 10n ** BigInt(scale);
  const cents = BigInt(integer + fraction) * BigInt(unitPriceCents);
  return Number((cents + divisor / 2n) / divisor);
}

export function invoiceDocumentLineNetCents(
  invoice: { sourceType?: string | null; taxSnapshot?: unknown },
  line: { id?: string; qty?: number; draftQuantity?: number | null; unitPriceCents?: number }
): number {
  if (invoice.sourceType === "time_billing" && line.id) {
    // Keep amounts that were already committed under an earlier rounding policy.
    const snapshot = invoice.taxSnapshot as { lines?: TaxLineResultDto[] } | null | undefined;
    const committed = Array.isArray(snapshot?.lines)
      ? snapshot.lines.find((item) => item.lineId === line.id)?.netAmountCents
      : undefined;
    if (typeof committed === "number" && Number.isSafeInteger(committed)) {
      return committed;
    }
  }
  return invoiceLineNetCents(
    line.draftQuantity ?? line.qty ?? 0,
    line.unitPriceCents ?? 0,
    invoice.sourceType
  );
}
