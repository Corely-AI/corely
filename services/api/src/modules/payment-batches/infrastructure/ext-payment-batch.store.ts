import {
  PaymentBatchManifestSchema,
  type PaymentBatchManifest,
  type PaymentBatchSource,
  type PaymentBatchSourceKind,
} from "@corely/contracts";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";
import { PaymentBatchStore } from "../application/payment-batch-store";

const moduleId = "finance.payment-batches";
const PAGE_SIZE = 25;
const reserved = z.object({ batchId: z.string().uuid().nullable() });
const keyFor = (actor: PaymentBatchActor, group: string, key: string) => ({
  tenantId: actor.tenantId,
  moduleId,
  scope: `workspace:${actor.workspaceId}:${group}`,
  key,
});

@Injectable()
export class ExtPaymentBatchStore implements PaymentBatchStore {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService
  ) {}

  async lock(actor: PaymentBatchActor, tx: TransactionContext) {
    const key = JSON.stringify([moduleId, actor.tenantId, actor.workspaceId]);
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }

  async find(actor: PaymentBatchActor, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(actor, "manifests", id), tx);
    return row ? PaymentBatchManifestSchema.parse(row.value) : null;
  }

  async list(actor: PaymentBatchActor, available: PaymentBatchSourceKind[], cursor?: string) {
    const { tenantId, scope } = keyFor(actor, "manifests", "");
    const excluded = (["BILL", "CLAIM"] as const).filter((kind) => !available.includes(kind));
    const rows = await this.prisma.extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope,
        ...(excluded.length
          ? {
              NOT: excluded.map((kind) => ({
                value: { path: ["sourceKinds"], array_contains: [kind] },
              })),
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { key: "desc" }],
      select: { key: true, value: true },
      take: PAGE_SIZE + 1,
      ...(cursor
        ? {
            cursor: { tenantId_moduleId_scope_key: { tenantId, moduleId, scope, key: cursor } },
            skip: 1,
          }
        : {}),
    });
    const page = rows.slice(0, PAGE_SIZE);
    return {
      items: page.map(({ value }) => PaymentBatchManifestSchema.parse(value)),
      nextCursor: rows.length > PAGE_SIZE ? (page.at(-1)?.key ?? null) : null,
    };
  }

  async save(actor: PaymentBatchActor, manifest: PaymentBatchManifest, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(actor, "manifests", manifest.id), value: manifest }, tx);
  }

  async reservation(actor: PaymentBatchActor, source: PaymentBatchSource, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(actor, "reservations", `${source.kind}:${source.id}`), tx);
    return row ? reserved.parse(row.value).batchId : null;
  }

  async reserve(
    actor: PaymentBatchActor,
    source: PaymentBatchSource,
    batchId: string | null,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...keyFor(actor, "reservations", `${source.kind}:${source.id}`), value: { batchId } },
      tx
    );
  }
}
