import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  HiringOpeningSchema,
  HiringCandidateSchema,
  type HiringOpening,
  type HiringCandidate,
} from "@corely/contracts";
import { z } from "zod";
import type { HiringScope, HiringStore, Receipt } from "../application/hiring-store";

const partition = (
  { tenantId, workspaceId }: HiringScope,
  kind: "openings" | "candidates" | "receipts" | "staged"
) => ({
  tenantId,
  moduleId: "hiring",
  scope: `workspace:${workspaceId}:${kind}`,
});

@Injectable()
export class ExtHiringStore implements HiringStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}
  transaction<T>(scope: HiringScope, work: (tx: TransactionContext) => Promise<T>) {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        // Serialize the assignment check, duplicate detection, version and receipt in this workspace.
        await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["hiring", scope.tenantId, scope.workspaceId])}, 0))::text`;
        return work(tx);
      },
      { timeout: 20000 }
    );
  }
  async staged(scope: HiringScope, key: string, tx: TransactionContext) {
    return Boolean(await this.kv.get({ ...partition(scope, "staged"), key }, tx));
  }
  async stageFile(
    scope: HiringScope,
    candidateId: string,
    key: string,
    expiresAt: number,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...partition(scope, "staged"), key, value: { candidateId, expiresAt } },
      tx
    );
  }
  async clearStagedFile(scope: HiringScope, key: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: { ...partition(scope, "staged"), key },
    });
  }
  async load(scope: HiringScope, tx: TransactionContext) {
    const read = (kind: "openings" | "candidates") =>
      getPrismaClient(this.prisma, tx).extKv.findMany({
        where: partition(scope, kind),
        select: { value: true },
        orderBy: { key: "asc" },
      });
    return {
      openings: (await read("openings")).map((r) => HiringOpeningSchema.parse(r.value)),
      candidates: (await read("candidates")).map((r) => HiringCandidateSchema.parse(r.value)),
    };
  }
  async save(scope: HiringScope, record: HiringOpening | HiringCandidate, tx: TransactionContext) {
    const candidate = "openingId" in record;
    await this.kv.set(
      {
        ...partition(scope, candidate ? "candidates" : "openings"),
        key: record.id,
        value: (candidate ? HiringCandidateSchema : HiringOpeningSchema).parse(record),
      },
      tx
    );
  }
  async replay(scope: HiringScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...partition(scope, "receipts"), key }, tx);
    if (!row) {
      return null;
    }
    const { fingerprint, id } = z
      .object({ fingerprint: z.string(), id: z.string() })
      .parse(row.value);
    return { fingerprint, id };
  }
  async remember(scope: HiringScope, key: string, value: Receipt, tx: TransactionContext) {
    await this.kv.set({ ...partition(scope, "receipts"), key, value }, tx);
  }
}
