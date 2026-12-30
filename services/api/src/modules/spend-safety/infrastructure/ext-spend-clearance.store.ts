import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { SpendSafetyReview } from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { SpendScope, SpendSourceRef } from "../../../shared/spend-safety/facts";
import { SpendClearanceStore } from "../application/spend-safety.service";

const schema = z.object({
  revision: z.string(),
  clearance: z.object({ actorId: z.string(), reason: z.string(), at: z.string() }),
});

const owner = (scope: SpendScope, source: SpendSourceRef) => ({
  tenantId: scope.tenantId,
  moduleId:
    source.kind === "BILL"
      ? "purchasing"
      : source.kind === "CLAIM"
        ? "expenses.claims"
        : "expenses.receipt-email",
  scope: `workspace:${scope.workspaceId}:spend-holds`,
  key: source.id,
});

@Injectable()
export class ExtSpendClearanceStore implements SpendClearanceStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {}

  async lock(scope: SpendScope, tx: TransactionContext) {
    const key = JSON.stringify(["spend-safety", scope.tenantId, scope.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

  async find(scope: SpendScope, source: SpendSourceRef, tx?: TransactionContext) {
    const row = await this.kv.get(owner(scope, source), tx);
    if (!row) {
      return null;
    }
    const { revision, clearance } = schema.parse(row.value);
    return { revision, clearance };
  }

  async save(
    scope: SpendScope,
    source: SpendSourceRef,
    revision: string,
    clearance: NonNullable<SpendSafetyReview["clearance"]>,
    tx: TransactionContext,
    beneficiaryEvidence?: string
  ) {
    await this.kv.set(
      {
        ...owner(scope, source),
        value: { revision, clearance, ...(beneficiaryEvidence ? { beneficiaryEvidence } : {}) },
      },
      tx
    );
  }
}
