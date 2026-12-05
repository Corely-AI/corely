import { expandedMoneyColumns } from "@corely/data";
import type { TaxSnapshotEntity } from "../../domain/entities";

type Totals = Pick<
  TaxSnapshotEntity,
  "subtotalAmountCents" | "taxTotalAmountCents" | "totalAmountCents"
>;

export function taxSnapshotMoneyColumns(totals: Totals, encode = expandedMoneyColumns) {
  const subtotal = encode(totals.subtotalAmountCents);
  const tax = encode(totals.taxTotalAmountCents);
  const total = encode(totals.totalAmountCents);
  return {
    subtotalAmountCents: subtotal.legacy,
    taxTotalAmountCents: tax.legacy,
    totalAmountCents: total.legacy,
    subtotalAmountMinor: subtotal.expanded,
    taxTotalAmountMinor: tax.expanded,
    totalAmountMinor: total.expanded,
  };
}
