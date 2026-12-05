import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import type {
  SourceTaxSnapshotInput,
  SourceTaxSnapshotWriter,
} from "../../application/ports/source-tax-snapshot-writer.port";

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
    const { tenantId, sourceType, sourceId, breakdownJson = "{}", ...amounts } = input;
    await getPrismaClient(this.prisma, tx).taxSnapshot.upsert({
      where: { tenantId_sourceType_sourceId: { tenantId, sourceType, sourceId } },
      update: amounts,
      create: {
        tenantId,
        sourceType,
        sourceId,
        ...amounts,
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
      const values = batch.map(
        (snapshot) => Prisma.sql`(
        ${randomUUID()}, ${snapshot.tenantId}, ${snapshot.sourceType}::billing."TaxSourceType",
        ${snapshot.sourceId}, ${snapshotDefaults.jurisdiction},
        ${snapshotDefaults.regime}::billing."TaxRegime",
        ${snapshotDefaults.roundingMode}::billing."TaxRoundingMode",
        ${snapshot.currency}, ${snapshot.calculatedAt}, ${snapshot.subtotalAmountCents},
        ${snapshot.taxTotalAmountCents}, ${snapshot.totalAmountCents},
        ${snapshot.breakdownJson ?? "{}"}, ${snapshotDefaults.version}, CURRENT_TIMESTAMP
      )`
      );

      await client.$executeRaw`
        INSERT INTO billing."TaxSnapshot" (
          "id", "tenantId", "sourceType", "sourceId", "jurisdiction", "regime", "roundingMode",
          "currency", "calculatedAt", "subtotalAmountCents", "taxTotalAmountCents", "totalAmountCents",
          "breakdownJson", "version", "updatedAt"
        ) VALUES ${Prisma.join(values)}
        ON CONFLICT ("tenantId", "sourceType", "sourceId") DO UPDATE SET
          "currency" = EXCLUDED."currency",
          "calculatedAt" = EXCLUDED."calculatedAt",
          "subtotalAmountCents" = EXCLUDED."subtotalAmountCents",
          "taxTotalAmountCents" = EXCLUDED."taxTotalAmountCents",
          "totalAmountCents" = EXCLUDED."totalAmountCents",
          "updatedAt" = EXCLUDED."updatedAt"
      `;
    }
  }
}
