import {
  PaymentBatchHandoffDeliveredSchema,
  type PaymentBatchHandoffDelivered,
} from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import { Injectable } from "@nestjs/common";
import { type TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";

const progressSchema = z.object({
  scheduledOn: z.string().nullable(),
  initiatedOn: z.string().nullable(),
  initiationRefDigest: z.string().nullable(),
  failureReason: z.string().nullable(),
});
export type PaymentReconciliationProgress = z.infer<typeof progressSchema>;
const emptyProgress: PaymentReconciliationProgress = {
  scheduledOn: null,
  initiatedOn: null,
  initiationRefDigest: null,
  failureReason: null,
};
const key = (scope: Pick<PaymentBatchActor, "tenantId" | "workspaceId">, key: string) => ({
  tenantId: scope.tenantId,
  scope: `workspace:${scope.workspaceId}`,
  moduleId: "finance.payment-reconciliation",
  key,
});

@Injectable()
export class PaymentReconciliationStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {}

  async progress(
    actor: PaymentBatchActor,
    batchId: string,
    source: string,
    tx?: TransactionContext
  ) {
    const stored = await this.kv.get(key(actor, `${batchId}:${source}`), tx);
    return stored ? progressSchema.parse(stored.value) : emptyProgress;
  }

  async save(
    actor: PaymentBatchActor,
    batchId: string,
    source: string,
    value: PaymentReconciliationProgress,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...key(actor, `${batchId}:${source}`), value }, tx);
  }

  async delivery(
    tenantId: string,
    workspaceId: string,
    batchId: string,
    version: number,
    tx?: TransactionContext
  ) {
    const stored = await this.kv.get(
      key({ tenantId, workspaceId }, `delivery:${batchId}:${version}`),
      tx
    );
    return stored ? PaymentBatchHandoffDeliveredSchema.parse(stored.value) : null;
  }

  async saveDelivery(tenantId: string, data: PaymentBatchHandoffDelivered, tx: TransactionContext) {
    await this.kv.set(
      {
        ...key(
          { tenantId, workspaceId: data.workspaceId },
          `delivery:${data.batchId}:${data.version}`
        ),
        value: data,
      },
      tx
    );
  }
  async lockDelivery(tenantId: string, data: PaymentBatchHandoffDelivered, tx: TransactionContext) {
    const lock = JSON.stringify([
      "finance.payment-batch.handoff-delivered",
      tenantId,
      data.workspaceId,
      data.batchId,
      data.version,
    ]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
  }
}
