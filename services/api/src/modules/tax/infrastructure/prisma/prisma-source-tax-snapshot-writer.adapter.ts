import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { getPrismaClient, moneyStorageColumns, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import type {
  SourceTaxSnapshotInput,
  SourceTaxSnapshotWriter,
} from "../../application/ports/source-tax-snapshot-writer.port";

import { taxSnapshotMoneyColumns } from "./tax-snapshot-money";

const filingBatchSize = 500;
const snapshotDefaults = {
  jurisdiction: "DE",
  regime: "STANDARD_VAT",
  roundingMode: "PER_DOCUMENT",
  version: 1,
} as const;

@Injectable()
export class PrismaSourceTaxSnapshotWriter implements SourceTaxSnapshotWriter {
  constructor(private readonly prisma: PrismaService) {}

  async upsert(input: SourceTaxSnapshotInput, tx?: TransactionContext): Promise<void> {
    const { tenantId, sourceType, sourceId, currency, calculatedAt, breakdownJson = "{}" } = input;
    // These snapshots are derived from already stored source documents.
    const values = {
      currency,
      calculatedAt,
      ...taxSnapshotMoneyColumns(input, moneyStorageColumns),
    };
    await getPrismaClient(this.prisma, tx).taxSnapshot.upsert({
      where: { tenantId_sourceType_sourceId: { tenantId, sourceType, sourceId } },
      update: values,
      create: {
        tenantId,
        sourceType,
        sourceId,
        ...values,
        breakdownJson,
        ...snapshotDefaults,
      },
    });
  }

  async upsertMany(
    inputs: readonly SourceTaxSnapshotInput[],
    tx: TransactionContext
  ): Promise<void> {
    const client = getPrismaClient(this.prisma, tx);
    // Keep source locks in the same order when filings overlap.
    const ordered = [...inputs].sort(
      (left, right) =>
        left.tenantId.localeCompare(right.tenantId) ||
        left.sourceType.localeCompare(right.sourceType) ||
        left.sourceId.localeCompare(right.sourceId)
    );
    for (let offset = 0; offset < ordered.length; offset += filingBatchSize) {
      const batch = ordered.slice(offset, offset + filingBatchSize);
      const values = batch.map((snapshot) => {
        const amounts = taxSnapshotMoneyColumns(snapshot, moneyStorageColumns);
        return Prisma.sql`(
          ${randomUUID()}, ${snapshot.tenantId}, ${snapshot.sourceType}::billing."TaxSourceType",
          ${snapshot.sourceId}, ${snapshotDefaults.jurisdiction},
          ${snapshotDefaults.regime}::billing."TaxRegime",
          ${snapshotDefaults.roundingMode}::billing."TaxRoundingMode",
          ${snapshot.currency}, ${snapshot.calculatedAt}, ${amounts.subtotalAmountCents},
          ${amounts.taxTotalAmountCents}, ${amounts.totalAmountCents},
          ${amounts.subtotalAmountMinor}, ${amounts.taxTotalAmountMinor}, ${amounts.totalAmountMinor},
          ${snapshot.breakdownJson ?? "{}"}, ${snapshotDefaults.version}, CURRENT_TIMESTAMP
        )`;
      });

      await client.$executeRaw`
        INSERT INTO billing."TaxSnapshot" (
          "id", "tenantId", "sourceType", "sourceId", "jurisdiction", "regime", "roundingMode",
          "currency", "calculatedAt", "subtotalAmountCents", "taxTotalAmountCents", "totalAmountCents",
          "subtotalAmountMinor", "taxTotalAmountMinor", "totalAmountMinor",
          "breakdownJson", "version", "updatedAt"
        ) VALUES ${Prisma.join(values)}
        ON CONFLICT ("tenantId", "sourceType", "sourceId") DO UPDATE SET
          "currency" = EXCLUDED."currency",
          "calculatedAt" = EXCLUDED."calculatedAt",
          "subtotalAmountCents" = EXCLUDED."subtotalAmountCents",
          "taxTotalAmountCents" = EXCLUDED."taxTotalAmountCents",
          "totalAmountCents" = EXCLUDED."totalAmountCents",
          "subtotalAmountMinor" = EXCLUDED."subtotalAmountMinor",
          "taxTotalAmountMinor" = EXCLUDED."taxTotalAmountMinor",
          "totalAmountMinor" = EXCLUDED."totalAmountMinor",
          "updatedAt" = EXCLUDED."updatedAt"
      `;
    }
  }
}
