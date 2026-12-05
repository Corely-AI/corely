import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type {
  SourceTaxSnapshotInput,
  SourceTaxSnapshotWriter,
} from "../../application/ports/source-tax-snapshot-writer.port";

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
        jurisdiction: "DE",
        regime: "STANDARD_VAT",
        roundingMode: "PER_DOCUMENT",
        version: 1,
      },
    });
  }
}
