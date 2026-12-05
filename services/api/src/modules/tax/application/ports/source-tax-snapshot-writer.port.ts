import type { TransactionContext } from "@corely/kernel";

export type SourceTaxSnapshotInput = {
  tenantId: string;
  sourceType: "EXPENSE" | "INVOICE";
  sourceId: string;
  subtotalAmountCents: number;
  taxTotalAmountCents: number;
  totalAmountCents: number;
  currency: string;
  calculatedAt: Date;
  breakdownJson?: string;
};

export abstract class SourceTaxSnapshotWriter {
  abstract upsert(input: SourceTaxSnapshotInput, tx?: TransactionContext): Promise<void>;
  abstract upsertMany(
    inputs: readonly SourceTaxSnapshotInput[],
    tx: TransactionContext
  ): Promise<void>;
}
