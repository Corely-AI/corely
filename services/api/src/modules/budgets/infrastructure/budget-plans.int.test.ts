import { randomUUID } from "node:crypto";
import { BudgetPermissions } from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import type { UseCaseContext } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { ExtBudgetPlansAdapter } from "./ext-budget-plans.adapter";
import { BudgetPlansUseCase } from "../application/budget-plans.usecase";
import { BudgetsAccessService } from "../application/budgets-access.service";

const database = process.env.BUDGETS_TEST_DATABASE_URL;

describe.skipIf(!database)("budget plans with PostgreSQL", () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const actor = { tenantId, workspaceId, userId: "planner" };
  const allocations = [{ category: "Supplies", dimension: "workspace", amountCents: 5000 }];
  const mayRead = Object.values(BudgetPermissions);
  let prisma: PrismaService;
  let useCase: BudgetPlansUseCase;

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.pathname !== "/corely_budgets_test"
    ) {
      throw new Error(
        "BUDGETS_TEST_DATABASE_URL must point to a local corely_budgets_test database."
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    const permissions = {
      execute: async ({ userId }: UseCaseContext) => ({
        permissions: userId === actor.userId ? { allowed: mayRead } : { allowed: [] },
      }),
    } as GetWorkspacePermissionsUseCase;
    const entitlements = {
      getTenantEntitlement: async () => ({ isAppEnabled: () => true }),
    } as unknown as TenantEntitlementService;
    useCase = new BudgetPlansUseCase(
      new BudgetsAccessService(permissions, entitlements),
      new ExtBudgetPlansAdapter(
        new PrismaExtKvAdapter(prisma),
        prisma,
        new PrismaUnitOfWork(prisma)
      ),
      new PrismaAuditAdapter(prisma),
      new PrismaOutboxAdapter(prisma),
      { now: () => new Date("2026-04-04T10:00:00Z") }
    );
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.onModuleDestroy();
  });

  it("serializes retries, publishes immutable versions and isolates workspace and tenant history", async () => {
    const period = "2026-04";
    const draft = { expectedVersion: 0, allocations, reason: "Initial plan" };
    const results = await Promise.all(
      Array.from({ length: 3 }, () => useCase.write("draft", period, draft, "create", actor))
    );
    expect(results.map(({ version }) => version)).toEqual([1, 1, 1]);
    await expect(
      useCase.write("draft", period, { ...draft, reason: "Different" }, "create", actor)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      useCase.write(
        "publish",
        period,
        { expectedVersion: 1, effectiveFrom: "2026-05-01", reason: "Outside period" },
        "invalid",
        actor
      )
    ).rejects.toMatchObject({ status: 400 });
    await useCase.write(
      "publish",
      period,
      { expectedVersion: 1, effectiveFrom: "2026-04-04", reason: "Approved" },
      "publish",
      actor
    );
    const change = {
      expectedVersion: 2,
      allocations: [{ ...allocations[0], amountCents: 5200 }],
      reason: "Revised",
    };
    const competing = await Promise.allSettled(
      ["change-one", "change-two"].map((key) => useCase.write("draft", period, change, key, actor))
    );
    expect(competing.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(competing.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
    const { versions } = await useCase.detail(period, actor);
    expect(
      versions.map(({ version, status, allocations }) => [
        version,
        status,
        allocations[0].amountCents,
      ])
    ).toEqual([
      [3, "draft", 5200],
      [2, "published", 5000],
      [1, "draft", 5000],
    ]);
    expect(versions[1]).toMatchObject({
      actorId: actor.userId,
      effectiveFrom: "2026-04-04",
      reason: "Approved",
    });
    expect(
      (await useCase.detail(period, { ...actor, workspaceId: randomUUID() })).versions
    ).toEqual([]);
    expect((await useCase.detail(period, { ...actor, tenantId: randomUUID() })).versions).toEqual(
      []
    );
    await expect(useCase.detail(period, { ...actor, userId: "ungranted" })).rejects.toMatchObject({
      status: 403,
    });
    expect(await prisma.outboxEvent.count({ where: { tenantId } })).toBe(3);
  });

  it("rolls back the plan and the replay if an audit write fails", async () => {
    const audit = new PrismaAuditAdapter(prisma);
    const failure = vi.spyOn(audit, "log").mockRejectedValue(new Error("audit unavailable"));
    const permissions = {
      execute: async () => ({ permissions: { allowed: mayRead } }),
    } as GetWorkspacePermissionsUseCase;
    const entitlements = {
      getTenantEntitlement: async () => ({ isAppEnabled: () => true }),
    } as unknown as TenantEntitlementService;
    const failing = new BudgetPlansUseCase(
      new BudgetsAccessService(permissions, entitlements),
      new ExtBudgetPlansAdapter(
        new PrismaExtKvAdapter(prisma),
        prisma,
        new PrismaUnitOfWork(prisma)
      ),
      audit,
      new PrismaOutboxAdapter(prisma),
      { now: () => new Date("2026-04-04T10:00:00Z") }
    );
    const input = { expectedVersion: 0, allocations, reason: "Initial" };
    await expect(failing.write("draft", "2026-06", input, "audit-retry", actor)).rejects.toThrow(
      "audit unavailable"
    );
    expect((await useCase.detail("2026-06", actor)).versions).toEqual([]);
    failure.mockRestore();
    await expect(
      failing.write("draft", "2026-06", input, "audit-retry", actor)
    ).resolves.toMatchObject({ version: 1 });
  });
});
