import {
  InvoiceMcpDraftPreviewSchema,
  InvoiceMcpLookupOutputSchema,
  type CreateInvoiceInput,
  type InvoiceMcpDraftCommand,
} from "@corely/contracts";
import { randomUUID } from "node:crypto";
import { PrismaAuditAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { FixedClock, NoopLogger, TimeService, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaCustomerQueryAdapter } from "../../party/infrastructure/prisma/prisma-customer-query.adapter";
import { InvoiceMcpUseCase } from "../public";
import { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { CreateInvoiceUseCase } from "../application/use-cases/create-invoice/create-invoice.usecase";
import { ListInvoicesUseCase } from "../application/use-cases/list-invoices/list-invoices.usecase";
import { RecordPaymentUseCase } from "../application/use-cases/record-payment/record-payment.usecase";
import { UpdateInvoiceUseCase } from "../application/use-cases/update-invoice/update-invoice.usecase";

const databaseUrl = process.env.INVOICE_TEST_DATABASE_URL;
const enabled =
  !!databaseUrl &&
  /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl);

describe.skipIf(!enabled)("Invoice MCP with PostgreSQL", () => {
  const ctx = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: randomUUID() };
  const customerPartyId = randomUUID();
  const foreignCustomerId = randomUUID();
  const otherWorkspaceId = randomUUID();
  const clock = new FixedClock(new Date("2026-11-28T12:00:00Z"));
  const time = new TimeService(clock, { getTenantTimeZone: async () => "UTC" });
  const logger = new NoopLogger();
  let prisma: PrismaService;
  let repo: PrismaInvoiceRepoAdapter;
  let create: CreateInvoiceUseCase;
  let update: UpdateInvoiceUseCase;
  let payment: RecordPaymentUseCase;
  let uow: PrismaUnitOfWork;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", databaseUrl);
    prisma = new PrismaService();
    repo = new PrismaInvoiceRepoAdapter(prisma);
    uow = new PrismaUnitOfWork(prisma);
    const invoiceDeps = { logger, invoiceRepo: repo, clock, idGenerator: { newId: randomUUID } };
    const draftDeps = {
      ...invoiceDeps,
      customerQuery: new PrismaCustomerQueryAdapter(prisma),
      legalEntityQuery: { getIssuerSnapshot: async () => null },
      paymentMethodQuery: { getPaymentMethodSnapshot: async () => null },
    };
    create = new CreateInvoiceUseCase({
      ...draftDeps,
      timeService: time,
      accounting: { assertCorrectionAllowed: async () => undefined },
    });
    update = new UpdateInvoiceUseCase(draftDeps);
    payment = new RecordPaymentUseCase({
      ...invoiceDeps,
      audit: new PrismaAuditAdapter(prisma),
      unitOfWork: uow,
    });
    for (const [id, tenantId] of [
      [customerPartyId, ctx.tenantId],
      [foreignCustomerId, randomUUID()],
    ]) {
      await prisma.party.create({
        data: {
          id,
          tenantId,
          displayName: "Synthetic customer",
          roles: { create: { tenantId, role: "CUSTOMER" } },
        },
      });
    }
  });

  afterAll(async () => {
    if (!prisma) {
      return;
    }
    const scope = { tenantId: { in: [ctx.workspaceId, otherWorkspaceId] } };
    const invoices = await prisma.invoice.findMany({ where: scope, select: { id: true } });
    const lineScope = { invoiceId: { in: invoices.map(({ id }) => id) } };
    await prisma.invoicePayment.deleteMany({ where: lineScope });
    await prisma.invoiceLine.deleteMany({ where: lineScope });
    await prisma.invoice.deleteMany({ where: scope });
    await prisma.auditLog.deleteMany({ where: { tenantId: ctx.tenantId } });
    await prisma.party.deleteMany({ where: { id: { in: [customerPartyId, foreignCustomerId] } } });
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  async function issueInvoice(invoiceId: string) {
    const invoice = await repo.findById(ctx.workspaceId, invoiceId);
    if (!invoice) {
      throw new Error("Expected a synthetic invoice");
    }
    const now = clock.now();
    invoice.finalize(`TEST-${invoiceId}`, now, now, { name: "Synthetic customer" });
    await repo.save(ctx.workspaceId, invoice, { expectedRevision: invoice.revision });
    return invoice;
  }

  function setup() {
    let enabled = true;
    let canRead = true;
    let canWrite = true;
    const mcp = new InvoiceMcpUseCase({
      repo,
      clock,
      invoices: {
        createInvoice: create,
        updateInvoice: update,
        listInvoices: new ListInvoicesUseCase({
          invoiceRepo: repo,
          timeService: time,
          logger,
        }),
      },
      permissions: {
        async execute() {
          return {
            permissions: {
              allowAll: false,
              denied: [],
              allowed: [
                ...(canRead ? ["sales.invoices.read"] : []),
                ...(canWrite ? ["sales.invoices.manage"] : []),
              ],
            },
          };
        },
      },
      entitlements: { isAppEnabled: async () => enabled },
    });
    return {
      mcp,
      disableApp: () => (enabled = false),
      loseRead: () => (canRead = false),
      loseWrite: () => (canWrite = false),
    };
  }

  describe("finance MCP invoice operations", () => {
    it("projects workspace invoices in a stable bounded order with canonical money and dates", async () => {
      const { mcp, disableApp, loseRead } = setup();
      const source = {
        customerPartyId,
        currency: "USD",
        lineItems: [{ description: "Private description", qty: 1, unitPriceCents: 100 }],
      };
      const empty = await mcp.lookup({}, ctx);
      expect(empty).toMatchObject({ invoices: [], truncated: false });
      expect(() => InvoiceMcpLookupOutputSchema.parse(empty)).not.toThrow();
      const rows = [];
      for (let index = 0; index < 11; index += 1) {
        rows.push(unwrap(await create.execute(source, ctx)).invoice.id);
      }
      const outside = unwrap(
        await create.execute(source, { ...ctx, workspaceId: otherWorkspaceId })
      ).invoice.id;
      const bounded = InvoiceMcpLookupOutputSchema.parse(
        await mcp.lookup({ status: "DRAFT" }, ctx)
      );
      expect(bounded.invoices.map(({ id }) => id)).toEqual(rows.sort().slice(0, 10));
      expect(bounded.truncated).toBe(true);
      expect(bounded.invoices[0]).toEqual({
        id: rows[0],
        number: null,
        status: "DRAFT",
        dueDate: null,
        currency: "USD",
        amountDueCents: 100,
        sourceUrl: `/invoices/${rows[0]}?workspaceId=${ctx.workspaceId}`,
      });
      expect(bounded.invoices.map(({ id }) => id)).not.toContain(outside);

      const dueDate = "2026-12-09";
      const draft = unwrap(
        await create.execute({ ...source, dueDate, currency: "EUR" }, ctx)
      ).invoice;
      const issued = await issueInvoice(draft.id);
      const partial = unwrap(
        await payment.execute({ invoiceId: draft.id, amountCents: 9 }, ctx)
      ).invoice;
      const usd = unwrap(await create.execute({ ...source, dueDate }, ctx)).invoice;
      const filtered = await mcp.lookup({ dueFrom: dueDate, dueTo: dueDate }, ctx);
      expect(filtered.invoices).toEqual(
        expect.arrayContaining([
          {
            id: draft.id,
            number: issued.number,
            status: partial.status,
            dueDate,
            currency: "EUR",
            amountDueCents: partial.totals.dueCents,
            sourceUrl: `/invoices/${draft.id}?workspaceId=${ctx.workspaceId}`,
          },
          expect.objectContaining({ id: usd.id, currency: "USD", amountDueCents: 100 }),
        ])
      );
      expect(filtered.invoices).toHaveLength(2);
      expect(filtered.truncated).toBe(false);
      await expect(mcp.lookup({ workspaceId: otherWorkspaceId }, ctx)).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        mcp.lookup({ dueFrom: "2026-12-10", dueTo: dueDate }, ctx)
      ).rejects.toMatchObject({ status: 400 });
      loseRead();
      await expect(mcp.lookup({}, ctx)).rejects.toMatchObject({ status: 403 });
      disableApp();
      await expect(mcp.authorize("write", ctx)).rejects.toMatchObject({ status: 403 });
    });

    it("previews without persistence, checks the exact proposal and saves only an unchanged draft in the approval transaction", async () => {
      const { mcp, loseWrite } = setup();
      const command = {
        operation: "invoice.createDraft",
        input: {
          customerPartyId,
          currency: "EUR",
          invoiceDate: "2026-11-29",
          dueDate: "2026-12-01",
          lineItems: [{ description: "Synthetic service", qty: 1.5, unitPriceCents: 400 }],
        },
      } satisfies InvoiceMcpDraftCommand;
      const before = await mcp.lookup({ status: "DRAFT" }, ctx);
      const createReview = await mcp.previewDraft(command, ctx);
      expect(InvoiceMcpDraftPreviewSchema.parse(createReview.preview)).toMatchObject({
        before: null,
        after: { customerPartyId, totals: { totalCents: 600 }, lineItems: command.input.lineItems },
      });
      expect(await mcp.lookup({ status: "DRAFT" }, ctx)).toEqual(before);
      await expect(
        mcp.previewDraft(
          {
            operation: "invoice.createDraft",
            input: { ...command.input, customerPartyId: foreignCustomerId },
          },
          ctx
        )
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        mcp.previewDraft(
          {
            operation: "invoice.createDraft",
            input: { ...command.input, sourceId: "unsupported" } as CreateInvoiceInput,
          },
          ctx
        )
      ).rejects.toMatchObject({ status: 400 });
      let rolledBackId: string | undefined;
      await expect(
        uow.withinTransaction(async (tx) => {
          rolledBackId = (await mcp.applyDraft(command, ctx, tx, createReview.precondition)).id;
          throw new Error("Simulated approval transaction failure");
        })
      ).rejects.toThrow("Simulated approval transaction failure");
      expect(await repo.findById(ctx.workspaceId, rolledBackId!)).toBeNull();
      const created = await uow.withinTransaction((tx) =>
        mcp.applyDraft(command, ctx, tx, createReview.precondition)
      );
      expect(created.sourceUrl).toBe(`/invoices/${created.id}?workspaceId=${ctx.workspaceId}`);
      expect(await repo.findById(ctx.workspaceId, created.id)).toMatchObject({
        status: "DRAFT",
        dueDate: "2026-12-01",
        totals: { totalCents: 600 },
      });
      await expect(
        mcp.previewDraft(
          {
            operation: "invoice.updateDraft",
            input: { invoiceId: created.id, headerPatch: { dueDate: "2026-12-03" } },
          },
          { ...ctx, workspaceId: otherWorkspaceId }
        )
      ).rejects.toMatchObject({ status: 404 });

      const edit = {
        operation: "invoice.updateDraft",
        input: {
          invoiceId: created.id,
          headerPatch: { dueDate: "2026-12-02" },
          lineItems: [{ description: "Revised synthetic service", qty: 2, unitPriceCents: 700 }],
        },
      } satisfies InvoiceMcpDraftCommand;
      const updateReview = await mcp.previewDraft(edit, ctx);
      expect(updateReview.preview).toMatchObject({
        before: { dueDate: "2026-12-01" },
        after: { dueDate: "2026-12-02", totals: { totalCents: 1400 } },
      });
      await expect(
        uow.withinTransaction((tx) =>
          mcp.applyDraft(
            {
              ...edit,
              input: { ...edit.input, headerPatch: { dueDate: "2026-12-04" } },
            },
            ctx,
            tx,
            updateReview.precondition
          )
        )
      ).rejects.toMatchObject({ status: 409 });
      unwrap(
        await update.execute({ invoiceId: created.id, headerPatch: { dueDate: "2026-12-03" } }, ctx)
      );
      await expect(
        uow.withinTransaction((tx) => mcp.applyDraft(edit, ctx, tx, updateReview.precondition))
      ).rejects.toMatchObject({ status: 409 });
      const fresh = await mcp.previewDraft(edit, ctx);
      await uow.withinTransaction((tx) => mcp.applyDraft(edit, ctx, tx, fresh.precondition));
      expect(await repo.findById(ctx.workspaceId, created.id)).toMatchObject({
        dueDate: "2026-12-02",
        lineItems: edit.input.lineItems.map((line) => expect.objectContaining(line)),
        totals: { totalCents: 1400 },
      });

      const issue = await issueInvoice(unwrap(await create.execute(command.input, ctx)).invoice.id);
      await expect(
        mcp.previewDraft({ ...edit, input: { ...edit.input, invoiceId: issue.id } }, ctx)
      ).rejects.toMatchObject({ status: 409 });
      loseWrite();
      await expect(
        uow.withinTransaction((tx) => mcp.applyDraft(command, ctx, tx, createReview.precondition))
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});
