import { Injectable } from "@nestjs/common";
import {
  withOutboxDispatch,
  getPrismaClient,
  PrismaExtKvAdapter,
  PrismaService,
} from "@corely/data";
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
  kind: "openings" | "candidates" | "receipts" | "staged" | "policy"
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
    return withOutboxDispatch<T>(
      (run) =>
        this.prisma.$transaction(
          async (client) => {
            const tx = client as unknown as TransactionContext;
            // Serialize the assignment check, duplicate detection, version and receipt in this workspace.
            await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["hiring", scope.tenantId, scope.workspaceId])}, 0))::text`;
            return run(tx);
          },
          { timeout: 20000 }
        ),
      work
    );
  }
  async candidate(scope: HiringScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...partition(scope, "candidates"), key }, tx);
    return row ? HiringCandidateSchema.parse(row.value) : null;
  }
  private async policy(scope: HiringScope, tx: TransactionContext) {
    const row = await this.kv.get({ ...partition(scope, "policy"), key: "retention" }, tx);
    return row
      ? z
          .object({ days: z.number().int().min(1).max(3650), version: z.number().int().positive() })
          .parse(row.value)
      : { days: 30, version: 0 };
  }
  async days(scope: HiringScope, tx: TransactionContext) {
    return (await this.policy(scope, tx)).days;
  }
  async configure(scope: HiringScope, days: number, tx: TransactionContext) {
    const version = (await this.policy(scope, tx)).version + 1;
    await this.kv.set(
      { ...partition(scope, "policy"), key: "retention", value: { days, version } },
      tx
    );
    return version;
  }
  async erase(scope: HiringScope, id: string, documents: string[], tx: TransactionContext) {
    const db = getPrismaClient(this.prisma, tx);
    await db.extKv.deleteMany({ where: { ...partition(scope, "candidates"), key: id } });
    await db.extKv.updateMany({
      where: { ...partition(scope, "receipts"), value: { path: ["id"], equals: id } },
      data: { value: { id, fingerprint: "erased" } },
    });
    for (const key of documents) {
      await this.kv.set({ ...partition(scope, "staged"), key, value: { candidateId: id } }, tx);
    }
  }
  async pending(scope: HiringScope, id: string, now: number, tx: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { ...partition(scope, "staged"), value: { path: ["candidateId"], equals: id } },
      select: { key: true, value: true },
    });
    // A previous cleanup job for this candidate must not take an in-flight upload.
    return rows
      .filter((row) => {
        const { expiresAt } = z.object({ expiresAt: z.number().optional() }).parse(row.value);
        return expiresAt === undefined || expiresAt <= now;
      })
      .map((row) => row.key);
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
