import { PrismaSourceTaxSnapshotWriter } from "@/modules/tax/public";
import { randomUUID } from "node:crypto";
import { EMAILED_EXPENSE_PREFIX, type ExpenseMcpDraftCommand } from "@corely/contracts";
import {
  CustomFieldDefinitionRepository,
  CustomFieldIndexRepository,
  PrismaAuditAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import type { ExpenseStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PrismaMembershipRepository } from "../../identity/infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../../identity/infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { MockIdempotencyStoragePort } from "../../../shared/testkit/mocks/mock-idempotency-port";
import { CreateExpenseUseCase } from "../application/use-cases/create-expense.usecase";
import { ExpenseMcpUseCase } from "../application/use-cases/expense-mcp.usecase";
import { ListExpensesUseCase } from "../application/use-cases/list-expenses.usecase";
import { UpdateExpenseUseCase } from "../application/use-cases/update-expense.usecase";
import { PrismaExpenseRepository } from "../infrastructure/adapters/prisma-expense-repository.adapter";
import { PrismaGiftThresholdQueryAdapter } from "../infrastructure/adapters/prisma-gift-threshold-query.adapter";

const database = process.env.EXPENSE_MCP_TEST_DATABASE_URL;
const createInput = {
  merchantName: "Synthetic vendor",
  expenseDate: "2026-11-12",
  totalAmountCents: 1_337,
  currency: "EUR",
  category: "OFFICE_SUPPLIES",
};
const unexpected = () => {
  throw new Error("Unexpected custom attribute access in an MCP draft command");
};

describe.skipIf(!database)("Expenses-owned MCP operations in disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let uow: PrismaUnitOfWork;
  let tools: ExpenseMcpUseCase;
  const now = new Date("2026-11-29T10:00:00Z");
  const isAppEnabled = vi.fn(async () => true);

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !/^\/expense_mcp_test_[a-z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error("Use a local disposable expense_mcp_test_* database");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    uow = new PrismaUnitOfWork(prisma);
    const repo = new PrismaExpenseRepository(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const outbox = new PrismaOutboxAdapter(prisma);
    const clock = { now: () => now };
    const definitions = new CustomFieldDefinitionRepository(prisma);
    const indexes = new CustomFieldIndexRepository(prisma);
    const gifts = new PrismaGiftThresholdQueryAdapter(prisma);
    const dims = { setEntityAssignments: unexpected, deleteEntityAssignments: unexpected };
    const customs = { setEntityValues: unexpected, deleteEntityValues: unexpected };
    tools = new ExpenseMcpUseCase(
      new GetWorkspacePermissionsUseCase(
        new PrismaRolePermissionGrantRepository(prisma),
        new PrismaMembershipRepository(prisma),
        new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(prisma))
      ),
      { isAppEnabled },
      new ListExpensesUseCase(repo, { execute: unexpected }, { execute: unexpected }),
      new CreateExpenseUseCase(
        repo,
        outbox,
        audit,
        new MockIdempotencyStoragePort(),
        { newId: randomUUID },
        clock,
        definitions,
        indexes,
        dims,
        customs,
        new PrismaSourceTaxSnapshotWriter(prisma),
        gifts
      ),
      new UpdateExpenseUseCase(
        repo,
        audit,
        clock,
        new PrismaSourceTaxSnapshotWriter(prisma),
        definitions,
        indexes,
        dims,
        customs,
        gifts
      ),
      clock,
      { WEB_BASE_URL: "https://backoffice.test", WEB_PORT: 8080 }
    );
  });

  afterAll(async () => {
    await prisma?.onModuleDestroy();
  });

  async function fixture() {
    const tenant = await prisma.tenant.create({
      data: { name: "Synthetic fixture", slug: randomUUID(), status: "ACTIVE" },
    });
    const user = await prisma.user.create({
      data: {
        name: "Synthetic entrant",
        email: `${randomUUID()}@example.invalid`,
        status: "ACTIVE",
        passwordHash: "synthetic-non-login-user",
      },
    });
    const legal = await prisma.legalEntity.create({
      data: {
        tenantId: tenant.id,
        kind: "COMPANY",
        legalName: "Synthetic fixture",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    const [workspace, otherWorkspace] = await Promise.all(
      ["Synthetic expenses", "Other workspace"].map((name) =>
        prisma.workspace.create({ data: { tenantId: tenant.id, name, legalEntityId: legal.id } })
      )
    );
    const role = await prisma.role.create({
      data: { tenantId: tenant.id, name: "Synthetic member" },
    });
    await prisma.membership.create({
      data: { tenantId: tenant.id, userId: user.id, roleId: role.id },
    });
    await prisma.workspaceMembership.createMany({
      data: [workspace, otherWorkspace].map(({ id }) => ({
        userId: user.id,
        workspaceId: id,
        role: "MEMBER",
        status: "ACTIVE",
      })),
    });
    await prisma.rolePermissionGrant.createMany({
      data: ["expenses.read", "expenses.write"].map((permissionKey) => ({
        tenantId: tenant.id,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW",
      })),
    });
    return {
      ctx: { tenantId: tenant.id, workspaceId: workspace.id, userId: user.id },
      otherWorkspaceId: otherWorkspace.id,
      roleId: role.id,
    };
  }

  function seed(
    workspaceId: string,
    opts: {
      id?: string;
      date?: string;
      status?: ExpenseStatus;
      currency?: string;
      archived?: boolean;
    } = {}
  ) {
    return prisma.expense.create({
      data: {
        id: opts.id ?? randomUUID(),
        tenantId: workspaceId,
        status: opts.status ?? "DRAFT",
        expenseDate: new Date(opts.date ?? "2026-11-15"),
        createdAt: now,
        totalAmountCents: 4_123,
        currency: opts.currency ?? "EUR",
        archivedAt: opts.archived ? now : null,
        merchantName: "Private synthetic merchant",
        notes: "Private synthetic note",
        category: "Private synthetic category",
        custom: { hidden: "Private synthetic value" },
      },
    });
  }

  const create = (input = createInput): ExpenseMcpDraftCommand => ({
    operation: "expense.createDraft",
    input,
  });

  const update = (expenseId: string, totalAmountCents: number): ExpenseMcpDraftCommand => ({
    operation: "expense.updateDraft",
    input: { expenseId, totalAmountCents },
  });

  it("returns an allowlisted bounded projection including visible emailed expenses, ordered stably", async () => {
    const { ctx, otherWorkspaceId } = await fixture();
    const foreign = await fixture();
    await expect(tools.lookup({}, ctx)).resolves.toMatchObject({ expenses: [], truncated: false });
    const draftIds = Array.from(
      { length: 11 },
      (_, index) => `expense-${ctx.workspaceId}-${index + 10}`
    );
    await Promise.all(draftIds.map((id) => seed(ctx.workspaceId, { id })));
    const emailed = await seed(ctx.workspaceId, {
      id: `${EMAILED_EXPENSE_PREFIX}${randomUUID()}`,
      date: "2026-11-18",
      status: "SUBMITTED",
      currency: "USD",
    });
    await seed(ctx.workspaceId, { date: "2026-11-20", archived: true });
    await seed(otherWorkspaceId, { date: "2026-11-21" });
    await seed(foreign.ctx.workspaceId, { date: "2026-11-22" });

    const first = await tools.lookup({}, ctx);
    expect(first.expenses.map(({ id }) => id)).toEqual([
      emailed.id,
      ...[...draftIds].reverse().slice(0, 9),
    ]);
    expect(first.retrievedAt).toBe(now.toISOString());
    expect(first.truncated).toBe(true);
    expect(first.expenses[0]).toEqual({
      id: emailed.id,
      status: "SUBMITTED",
      currency: "USD",
      expenseDate: "2026-11-18",
      totalAmountCents: 4_123,
      sourceUrl: `https://backoffice.test/expenses/${emailed.id}?workspaceId=${ctx.workspaceId}`,
    });
    expect(first.expenses[1].currency).toBe("EUR");
    expect(JSON.stringify(first)).not.toContain("Private synthetic");
    expect(
      await tools.lookup({ status: "SUBMITTED", fromDate: "2026-11-18", toDate: "2026-11-18" }, ctx)
    ).toMatchObject({ expenses: [first.expenses[0]], truncated: false });
    expect(await tools.lookup({ toDate: "2026-11-14" }, ctx)).toMatchObject({ expenses: [] });
  });

  it("requires current membership, explicit read/write permissions and the app entitlement", async () => {
    const { ctx, roleId } = await fixture();
    const foreign = await fixture();
    await expect(
      tools.lookup({}, { ...ctx, workspaceId: foreign.ctx.workspaceId })
    ).rejects.toMatchObject({ status: 403 });
    await expect(tools.lookup({}, { ...ctx, tenantAdminRoleId: roleId })).rejects.toMatchObject({
      status: 403,
    });
    isAppEnabled.mockResolvedValueOnce(false);
    await expect(tools.lookup({}, ctx)).rejects.toMatchObject({ status: 403 });
    await prisma.rolePermissionGrant.deleteMany({
      where: { roleId, permissionKey: "expenses.write" },
    });
    await expect(tools.lookup({}, ctx)).resolves.toMatchObject({ expenses: [] });
    await expect(tools.previewDraft(create(), ctx)).rejects.toMatchObject({ status: 403 });
    await prisma.rolePermissionGrant.deleteMany({
      where: { roleId, permissionKey: "expenses.read" },
    });
    await expect(tools.lookup({}, ctx)).rejects.toMatchObject({ status: 403 });
  });

  it("validates narrow input schemas and returns only the protected saved draft link", async () => {
    const { ctx } = await fixture();
    for (const input of [
      { tenantId: "injected" },
      { fromDate: "2026-02-30" },
      { fromDate: "2026-11-20", toDate: "2026-11-19" },
    ]) {
      await expect(tools.lookup(input, ctx)).rejects.toMatchObject({ status: 400 });
    }
    await expect(
      tools.previewDraft({ ...create(), workspaceId: "external" }, ctx)
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      tools.previewDraft(create({ ...createInput, totalAmountCents: 2_147_483_648 }), ctx)
    ).rejects.toMatchObject({ status: 400 });
    const command = create({
      ...createInput,
      currency: " eur ",
      merchantName: " Synthetic vendor ",
    });
    await expect(tools.previewDraft(command, ctx)).resolves.toEqual({ preview: createInput });
    expect(await prisma.expense.count({ where: { tenantId: ctx.workspaceId } })).toBe(0);

    const saved = await uow.withinTransaction((tx) => tools.applyDraft(command, ctx, tx));
    expect(saved).toEqual({
      id: saved.id,
      sourceUrl: `https://backoffice.test/expenses/${saved.id}?workspaceId=${ctx.workspaceId}`,
    });
    expect(await prisma.expense.findUniqueOrThrow({ where: { id: saved.id } })).toMatchObject({
      ...createInput,
      expenseDate: new Date(createInput.expenseDate),
      status: "DRAFT",
    });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: saved.id } });
    expect(audit).toMatchObject({
      actorUserId: ctx.userId,
      tenantId: ctx.tenantId,
      action: "expense.created",
    });
    expect(JSON.parse(audit.details ?? "{}")).toEqual({
      workspaceId: ctx.workspaceId,
      source: "mcp",
    });
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: ctx.workspaceId, eventType: "expense.created" },
      })
    ).toBe(1);
  });

  it("binds update preview to the locked row revision and accepts at most one concurrent edit", async () => {
    const { ctx } = await fixture();
    const existing = await seed(ctx.workspaceId);
    const left = update(existing.id, 9_000);
    const right = update(existing.id, 9_100);
    const approval = await tools.previewDraft(left, ctx);
    const otherApproval = await tools.previewDraft(right, ctx);
    expect(approval.preview).toEqual({
      before: {
        expenseId: existing.id,
        merchantName: existing.merchantName,
        currency: existing.currency,
        totalAmountCents: existing.totalAmountCents,
      },
      after: {
        expenseId: existing.id,
        merchantName: existing.merchantName,
        currency: existing.currency,
        totalAmountCents: 9_000,
      },
    });
    await expect(
      tools.previewDraft(
        { operation: "expense.updateDraft", input: { expenseId: existing.id, currency: "JPY" } },
        ctx
      )
    ).resolves.toMatchObject({
      preview: {
        before: { currency: existing.currency, totalAmountCents: existing.totalAmountCents },
        after: { currency: "JPY", totalAmountCents: existing.totalAmountCents },
      },
    });
    expect(approval.precondition).toBe(otherApproval.precondition);
    const changes = await Promise.allSettled([
      uow.withinTransaction((tx) => tools.applyDraft(left, ctx, tx, approval.precondition)),
      uow.withinTransaction((tx) => tools.applyDraft(right, ctx, tx, otherApproval.precondition)),
    ]);
    expect(changes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(changes).toContainEqual(
      expect.objectContaining({
        status: "rejected",
        reason: expect.objectContaining({ status: 409 }),
      })
    );
    const saved = await prisma.expense.findUniqueOrThrow({ where: { id: existing.id } });
    expect([9_000, 9_100]).toContain(saved.totalAmountCents);
    expect(saved).toMatchObject({
      custom: existing.custom,
      merchantName: existing.merchantName,
      notes: existing.notes,
    });
    expect(
      await prisma.auditLog.count({ where: { entityId: saved.id, action: "expense.updated" } })
    ).toBe(1);
  });

  it("rejects unavailable drafts, lost permissions, stale state and rolled-back creation", async () => {
    const { ctx, otherWorkspaceId, roleId } = await fixture();
    const foreign = await fixture();
    const targets = await Promise.all([
      seed(otherWorkspaceId),
      seed(foreign.ctx.workspaceId),
      seed(ctx.workspaceId, { archived: true }),
      seed(ctx.workspaceId, { status: "SUBMITTED" }),
      seed(ctx.workspaceId, { id: `${EMAILED_EXPENSE_PREFIX}${randomUUID()}` }),
    ]);
    for (const { id } of targets) {
      await expect(tools.previewDraft(update(id, 100), ctx)).rejects.toMatchObject({
        status: 404,
        message: "Manual expense draft unavailable",
      });
    }
    const draft = await seed(ctx.workspaceId);
    const command = update(draft.id, 1_500);
    const { precondition } = await tools.previewDraft(command, ctx);
    await prisma.expense.update({
      where: { id: draft.id },
      data: { expenseDate: new Date("2026-11-22") },
    });
    await expect(
      uow.withinTransaction((tx) => tools.applyDraft(command, ctx, tx, precondition))
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      uow.withinTransaction(async (tx) => {
        await tools.applyDraft(create(), ctx, tx);
        throw new Error("Approval persistence failed");
      })
    ).rejects.toThrow("Approval persistence failed");
    expect(
      await prisma.expense.count({
        where: { tenantId: ctx.workspaceId, merchantName: createInput.merchantName },
      })
    ).toBe(0);
    expect(await prisma.auditLog.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await prisma.outboxEvent.count({ where: { tenantId: ctx.workspaceId } })).toBe(0);

    await prisma.rolePermissionGrant.deleteMany({
      where: { roleId, permissionKey: "expenses.write" },
    });
    await expect(
      uow.withinTransaction((tx) => tools.applyDraft(create(), ctx, tx))
    ).rejects.toMatchObject({ status: 403 });
  });
});
