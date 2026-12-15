import { Inject, Injectable } from "@nestjs/common";
import {
  BudgetPeriodSchema,
  BudgetVersionSchema,
  type BudgetPeriod,
  type BudgetVersion,
} from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { z } from "zod";
import type { BudgetPlansPort, BudgetReplay, BudgetScope } from "../application/budget-plans.port";

const ReplaySchema = z.object({ fingerprint: z.string(), version: z.number().int().positive() });

@Injectable()
export class ExtBudgetPlansAdapter implements BudgetPlansPort {
  constructor(
    private readonly kv: PrismaExtKvAdapter,
    private readonly prisma: PrismaService,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {}

  private scope(scope: BudgetScope, group: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "budgets",
      scope: `workspace:${scope.workspaceId}:${group}`,
    };
  }

  transaction<T>(scope: BudgetScope, month: string, work: (tx: TransactionContext) => Promise<T>) {
    return this.unitOfWork.withinTransaction(async (tx) => {
      await getPrismaClient(this.prisma, tx)
        .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["budgets", scope.tenantId, scope.workspaceId, month])}, 0))::text`;
      return work(tx);
    });
  }

  async list(scope: BudgetScope) {
    const rows = await this.kv.list(this.scope(scope, "periods"));
    return rows.map(({ value }) => BudgetPeriodSchema.parse(value)).reverse();
  }

  async history(scope: BudgetScope, month: string) {
    const rows = await this.kv.list(this.scope(scope, `history:${month}`));
    return rows
      .map(({ value }) => BudgetVersionSchema.parse(value))
      .sort((a, b) => b.version - a.version);
  }

  async period(scope: BudgetScope, month: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...this.scope(scope, "periods"), key: month }, tx);
    return row ? BudgetPeriodSchema.parse(row.value) : null;
  }

  async version(scope: BudgetScope, month: string, version: number, tx: TransactionContext) {
    const row = await this.kv.get(
      { ...this.scope(scope, `history:${month}`), key: String(version) },
      tx
    );
    return BudgetVersionSchema.parse(row?.value);
  }

  async replay(scope: BudgetScope, month: string, key: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...this.scope(scope, `replays:${month}`), key }, tx);
    if (!row) {
      return null;
    }
    const { fingerprint, version } = ReplaySchema.parse(row.value);
    return { fingerprint, version };
  }

  async save(
    scope: BudgetScope,
    version: BudgetVersion,
    period: BudgetPeriod,
    replay: BudgetReplay & { key: string },
    tx: TransactionContext
  ) {
    const storage = getPrismaClient(this.prisma, tx).extKv;
    await storage.create({
      data: {
        ...this.scope(scope, `history:${period.month}`),
        key: String(version.version),
        value: BudgetVersionSchema.parse(version),
      },
    });
    await this.kv.set({ ...this.scope(scope, "periods"), key: period.month, value: period }, tx);
    await storage.create({
      data: {
        ...this.scope(scope, `replays:${period.month}`),
        key: replay.key,
        value: ReplaySchema.parse(replay),
      },
    });
  }
}
