import { moneyAmountFromStorage } from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createLegacyStockLot,
  vietnameseSalesLedgerFixture,
} from "./vietnamese-sales-ledger.fixture";

const databaseUrl = process.env.INVOICE_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl &&
  /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

describe.skipIf(!enabled)("Vietnamese invoice and journal transactions", () => {
  let prisma: PrismaService;
  const tenantIds: string[] = [];
  const workspaceIds: string[] = [];

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    prisma = new PrismaService();
  });

  afterAll(async () => {
    const tenantId = { in: tenantIds };
    try {
      await prisma.idempotencyKey.deleteMany({
        where: { OR: tenantIds.map((id) => ({ key: { contains: id } })) },
      });
      await prisma.taxProfile.deleteMany({
        where: { tenantId: { in: [...tenantIds, ...workspaceIds] } },
      });
      await prisma.invoice.deleteMany({ where: { tenantId: { in: workspaceIds } } });
      await prisma.journalEntry.deleteMany({ where: { tenantId } });
      await prisma.ledgerAccount.deleteMany({ where: { tenantId } });
      await prisma.accountingPeriod.deleteMany({ where: { tenantId } });
      await prisma.accountingSettings.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.inventoryLot.deleteMany({ where: { tenantId } });
      await prisma.catalogItem.deleteMany({ where: { tenantId } });
      await prisma.catalogUom.deleteMany({ where: { tenantId } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    } finally {
      await prisma.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  });

  const fixture = (setup = true, accountingEnabled = true) =>
    vietnameseSalesLedgerFixture(prisma, tenantIds, workspaceIds, setup, accountingEnabled);

  it("posts the frozen VND sale, one cash receipt and one bank receipt with exact traces", async () => {
    const f = await fixture();
    const draft = await f.draft();
    const [issued, reissued] = await Promise.all([f.issue(draft.id), f.issue(draft.id)]);
    expect(issued.number).toBe(reissued.number);
    expect(issued.totals).toMatchObject({
      subtotalCents: 2_500_000_001,
      taxCents: 250_000_000,
      dueCents: 2_750_000_001,
    });
    const receipt = {
      invoiceId: draft.id,
      amountCents: 2_500_000_001,
      paidAt: "2026-12-03T18:05:00Z",
      receiptChannel: "cash" as const,
      idempotencyKey: "synthetic-cash-1",
    };
    const [partiallyPaid, replay] = (
      await Promise.all([f.payment.execute(receipt, f.ctx), f.payment.execute(receipt, f.ctx)])
    ).map((result) => unwrap(result).invoice);
    expect(partiallyPaid.totals.dueCents).toBe(250_000_000);
    expect(replay.payments).toEqual(partiallyPaid.payments);
    const differentChannel = await f.payment.execute({ ...receipt, receiptChannel: "bank" }, f.ctx);
    expect(differentChannel).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("different details") },
    });

    let paid: typeof partiallyPaid;
    const previousWideWrites = process.env.CORELY_ENABLE_WIDE_MONEY;
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    try {
      paid = unwrap(
        await f.payment.execute(
          {
            ...receipt,
            amountCents: 250_000_000,
            receiptChannel: "bank",
            idempotencyKey: "synthetic-bank-2",
            paidAt: "2026-12-03T18:06:00Z",
          },
          f.ctx
        )
      ).invoice;
      const replayAfterPause = unwrap(await f.payment.execute(receipt, f.ctx)).invoice;
      expect(replayAfterPause.payments).toEqual(paid.payments);
      expect(replayAfterPause.payments).toMatchObject([
        { amountCents: 2_500_000_001, receiptChannel: "cash" },
        { amountCents: 250_000_000, receiptChannel: "bank" },
      ]);
    } finally {
      vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", previousWideWrites);
    }
    expect(paid).toMatchObject({
      status: "PAID",
      totals: { dueCents: 0, paidCents: 2_750_000_001 },
    });
    const journal = await f.entries();
    expect(journal.map(({ sourceType, sourceId }) => [sourceType, sourceId])).toEqual([
      ["Invoice", issued.id],
      ["Payment", paid.payments?.[0]?.id],
      ["Payment", paid.payments?.[1]?.id],
    ]);
    const [sale, cash, bank] = journal;
    function lines(entry: typeof sale) {
      return Object.fromEntries(
        entry.lines.map((line) => [
          line.ledgerAccount.code,
          [line.direction, (line.amountMinor ?? line.amountCents).toString()],
        ])
      );
    }
    expect(lines(sale)).toEqual({
      131: ["Debit", "2750000001"],
      5113: ["Credit", "2500000001"],
      33311: ["Credit", "250000000"],
    });
    expect(lines(cash)).toEqual({ 1111: ["Debit", "2500000001"], 131: ["Credit", "2500000001"] });
    expect(lines(bank)).toEqual({ 1121: ["Debit", "250000000"], 131: ["Credit", "250000000"] });
    expect(sale.lines.every(({ tags }) => tags?.includes(`customer:${f.customerPartyId}`))).toBe(
      true
    );
    const { invoice } = unwrap(await f.detail.execute({ invoiceId: issued.id }, f.ctx));
    expect(invoice.accountingTrace).toMatchObject({
      invoice: { id: sale.id, postingDate: "2026-11-28" },
      receipts: [
        { journal: { id: cash.id, postingDate: "2026-12-04" } },
        { journal: { id: bank.id, postingDate: "2026-12-04" } },
      ],
    });
    const other = await fixture();
    expect(await f.detail.execute({ invoiceId: draft.id }, other.ctx)).toMatchObject({ ok: false });
    expect(
      await f.payment.execute({ ...receipt, idempotencyKey: "other-scope" }, other.ctx)
    ).toMatchObject({ ok: false });
  });

  it("rejects catalog goods without lots and accepts catalog services in the sales pilot", async () => {
    const f = await fixture();
    const { tenantId, workspaceId } = f.ctx;
    const uom = await prisma.catalogUom.create({
      data: { tenantId, workspaceId, code: "fixture", name: "Fixture unit" },
    });
    const product = await prisma.catalogItem.create({
      data: {
        tenantId,
        workspaceId,
        code: "PRODUCT",
        name: "Untracked good",
        type: "PRODUCT",
        defaultUomId: uom.id,
        requiresLotTracking: false,
      },
    });
    const service = await prisma.catalogItem.create({
      data: {
        tenantId,
        workspaceId,
        code: "SERVICE",
        name: "Consulting",
        type: "SERVICE",
        defaultUomId: uom.id,
      },
    });
    const draftFor = (item: typeof product) =>
      f.draft({
        lineItems: [
          {
            description: `${item.name} [product:${item.id}]`,
            qty: 1,
            unitPriceCents: 100_000,
            vietnamVatClassificationId: "domestic-service",
          },
        ],
      });
    const goodsInvoice = await draftFor(product);
    await expect(f.issue(goodsInvoice.id)).rejects.toThrow("supports service invoices only");
    expect(await f.invoiceRepo.findById(workspaceId, goodsInvoice.id)).toMatchObject({
      status: "DRAFT",
    });
    expect(await f.entries()).toHaveLength(0);

    const serviceInvoice = await draftFor(service);
    expect(await f.issue(serviceInvoice.id)).toMatchObject({ status: "ISSUED" });
    expect(await f.entries()).toMatchObject([
      { sourceType: "Invoice", sourceId: serviceInvoice.id },
    ]);
  });

  it("keeps existing stock consumption for an invoice outside the VND sales pilot", async () => {
    const f = await vietnameseSalesLedgerFixture(prisma, tenantIds, workspaceIds, true, true, "DE");
    const { tenantId } = f.ctx;
    const lot = await createLegacyStockLot(prisma, tenantId);
    const draft = await f.draft({
      currency: "EUR",
      lineItems: [{ description: `Stock [product:${lot.productId}]`, qty: 2, unitPriceCents: 100 }],
    });
    expect(await f.issue(draft.id)).toMatchObject({ status: "ISSUED", currency: "EUR" });
    expect(await prisma.inventoryLot.findUnique({ where: { id: lot.id } })).toMatchObject({
      qtyOnHand: 3,
    });
    expect(await f.entries()).toHaveLength(0);
  });

  it("rolls back a failed audit and blocks a closed-period receipt and a manual source reversal", async () => {
    const f = await fixture();
    const draft = await f.draft();
    const log = f.audit.log.bind(f.audit);
    const auditFailure = vi.spyOn(f.audit, "log").mockImplementation(async (event, tx) => {
      if (event.action === "invoice.issued") {
        throw new Error("Synthetic invoice audit failure");
      }
      await log(event, tx);
    });
    await expect(f.issue(draft.id)).rejects.toThrow("Synthetic invoice audit failure");
    expect((await f.invoiceRepo.findById(f.ctx.workspaceId, draft.id))?.status).toBe("DRAFT");
    expect(await f.entries()).toHaveLength(0);
    expect(
      await prisma.auditLog.count({
        where: { tenantId: f.ctx.tenantId, action: { startsWith: "accounting.journal." } },
      })
    ).toBe(0);
    expect((await f.settingsRepo.findByTenant(f.ctx.tenantId))?.nextEntryNumber).toBe(1);
    auditFailure.mockRestore();
    await f.issue(draft.id);
    const [sale] = await f.entries();
    expect(
      await f.accounting.createJournalEntry.execute(
        {
          postingDate: "2026-12-04",
          memo: "Synthetic attempted source override",
          sourceType: "Invoice",
          sourceId: draft.id,
          lines: sale.lines.map(
            ({ ledgerAccountId, direction, amountCents, amountMinor, currency }) => ({
              ledgerAccountId,
              direction,
              amountCents: moneyAmountFromStorage(amountMinor ?? amountCents),
              currency,
            })
          ),
        },
        f.accountingCtx
      )
    ).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("managed by Invoices") },
    });
    expect(
      await f.accounting.reverseJournalEntry.execute(
        {
          entryId: sale.id,
          reversalDate: "2026-12-04",
        },
        f.accountingCtx
      )
    ).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("managed by Invoices") },
    });
    await f.closePeriod("2026-12-04");
    const failed = await f.payment.execute(
      {
        invoiceId: draft.id,
        amountCents: 100,
        paidAt: "2026-12-04T01:00:00Z",
        receiptChannel: "bank",
        idempotencyKey: "closed-december",
      },
      f.ctx
    );
    expect(failed).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("period is closed") },
    });
    expect((await f.invoiceRepo.findById(f.ctx.workspaceId, draft.id))?.payments).toHaveLength(0);
    expect(await f.entries()).toHaveLength(1);
  });

  it("reverses an unpaid sale on the approved open date and posts its linked replacement", async () => {
    const f = await fixture();
    const draft = await f.draft();
    const issued = await f.issue(draft.id);
    await f.closePeriod("2026-11-28");
    const correction = { invoiceId: issued.id, reason: "Approved service amount correction" };
    expect(
      await f.cancel.execute(
        {
          ...correction,
          accountingCorrectionDate: "2026-11-29",
        },
        f.ctx
      )
    ).toMatchObject({ ok: false, error: { message: expect.stringContaining("period is closed") } });
    expect((await f.invoiceRepo.findById(f.ctx.workspaceId, draft.id))?.status).toBe("ISSUED");
    const approvedCorrection = { ...correction, accountingCorrectionDate: "2026-12-04" };
    unwrap(await f.cancel.execute(approvedCorrection, f.ctx));
    unwrap(await f.cancel.execute(approvedCorrection, f.ctx));
    const replacement = await f.draft({ invoiceDate: "2026-12-04", correctsInvoiceId: issued.id });
    const replaced = await f.issue(replacement.id);
    expect(replaced).toMatchObject({ sourceType: "invoice_correction", sourceId: issued.id });
    const [original, reversal, newSale] = await f.entries();
    expect(original).toMatchObject({
      status: "Reversed",
      sourceId: issued.id,
      reversedByEntryId: reversal.id,
    });
    expect(reversal).toMatchObject({ status: "Posted", reversesEntryId: original.id });
    expect(reversal.lines.map(({ direction }) => direction).sort()).toEqual([
      "Credit",
      "Debit",
      "Debit",
    ]);
    expect(newSale).toMatchObject({ status: "Posted", sourceId: replaced.id });
    const { invoice } = unwrap(await f.detail.execute({ invoiceId: issued.id }, f.ctx));
    expect(invoice.accountingTrace).toMatchObject({
      invoice: { id: original.id },
      reversal: { id: reversal.id, postingDate: "2026-12-04" },
    });
    expect(invoice.taxSnapshot).toEqual(issued.taxSnapshot);
  });

  it("keeps accepted electronic evidence and reverses the sale together on the approved date", async () => {
    const f = await fixture();
    const invoice = await f.issue((await f.draft()).id);
    const owner = { ...f.ctx, invoiceId: invoice.id };
    const party = { name: "Synthetic company", taxCode: "0000000000", address: "Fixture" };
    const series = "1C26TXX";
    const issueDate = "2026-11-28";
    const acceptance = {
      transactionId: "SYNTHETIC-ELECTRONIC",
      authorityCode: "SYNTHETIC-CODE",
      series,
      issueDate,
      number: "00000001",
    };
    const xml = { sha256: "a".repeat(64), sizeBytes: 120, capturedAt: "2026-11-28T07:00:00Z" };
    await f.unitOfWork.withinTransaction(async (tx) => {
      await f.eInvoices.lock(owner, tx);
      await f.eInvoices.save(
        owner,
        {
          legalEntityId: f.legalEntityId,
          fingerprint: "synthetic-electronic-review",
          reviewedBy: f.ctx.userId,
          attemptCount: 1,
          status: {
            provider: "MISA_MEINVOICE",
            status: "ACCEPTED",
            reviewedAt: xml.capturedAt,
            invoiceId: invoice.id,
            refId: invoice.id,
            authority: acceptance,
            xml,
          },
          payload: {
            refId: invoice.id,
            issueDate,
            series,
            seller: party,
            buyer: { ...party, name: "Synthetic buyer", taxCode: "0000000001" },
            paymentMethod: "BANK_TRANSFER",
            subtotal: invoice.totals.subtotalCents,
            tax: invoice.totals.taxCents,
            total: invoice.totals.totalCents,
            totalAmountInWords: "Fixture",
            lines: [],
          },
        },
        tx
      );
    });
    const reason = "Correct buyer details on the accepted invoice";
    const proof = { legalEntityId: f.legalEntityId, xmlSha256: xml.sha256 };
    const prepare = (reversalDate: string) =>
      f.cancel.prepareElectronicReplacement(invoice.id, { reason, reversalDate }, proof, f.ctx);

    expect(await f.cancel.execute({ invoiceId: invoice.id, reason }, f.ctx)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("electronic correction workflow") },
    });
    await f.closePeriod(issueDate);
    await expect(prepare(issueDate)).rejects.toThrow("The posting period is closed.");
    expect((await f.eInvoices.get(owner))?.replacementPreparation).toBeUndefined();
    expect((await f.invoiceRepo.findById(f.ctx.workspaceId, invoice.id))?.status).toBe("ISSUED");
    expect(await f.entries()).toHaveLength(1);

    const reversedOn = "2026-12-03";
    const approvals = await Promise.all([prepare(reversedOn), prepare(reversedOn)]);
    expect(approvals.map((approval) => unwrap(approval).invoice.status)).toEqual([
      "CANCELED",
      "CANCELED",
    ]);
    const detail = unwrap(await f.detail.execute({ invoiceId: invoice.id }, f.ctx)).invoice;
    expect(detail.accountingTrace?.reversal?.postingDate).toBe(reversedOn);
    expect(await f.entries()).toHaveLength(2);
    expect(await f.eInvoices.get(owner)).toMatchObject({
      status: { status: "ACCEPTED", authority: acceptance, xml },
      replacementPreparation: { reason, reversalDate: reversedOn },
    });
    const correction = { correctsInvoiceId: invoice.id, invoiceDate: "2026-12-04" };
    const rejected = await f.issue((await f.draft(correction)).id);
    const rejectedOwner = { ...owner, invoiceId: rejected.id };
    const next = await f.draft(correction);
    await expect(f.issue(next.id)).rejects.toThrow("A correction has already been issued");
    const originalRecord = (await f.eInvoices.get(owner))!;
    await f.unitOfWork.withinTransaction(async (tx) => {
      await f.eInvoices.lock(owner, tx);
      await f.eInvoices.save(
        rejectedOwner,
        {
          ...originalRecord,
          replacementPreparation: undefined,
          status: {
            ...originalRecord.status,
            authority: undefined,
            xml: undefined,
            invoiceId: rejected.id,
            refId: rejected.id,
            originalInvoiceId: invoice.id,
            status: "REJECTED",
            lastProviderCode: "InvalidTaxCode",
          },
          payload: {
            ...originalRecord.payload,
            refId: rejected.id,
            issueDate: "2026-12-04",
            replaces: { series, issueDate, number: acceptance.number, reason },
          },
        },
        tx
      );
    });
    const rejectedProof = { legalEntityId: f.legalEntityId, originalInvoiceId: invoice.id };
    const recovery = { reason, reversalDate: "2026-12-04", recoverRejected: true } as const;
    const recover = () =>
      f.cancel.prepareElectronicReplacement(rejected.id, recovery, rejectedProof, f.ctx);
    const attempts = await Promise.all([recover(), recover()]);
    expect(attempts.map((attempt) => unwrap(attempt).invoice.status)).toEqual([
      "CANCELED",
      "CANCELED",
    ]);
    const rejectedDetail = unwrap(await f.detail.execute({ invoiceId: rejected.id }, f.ctx));
    expect(rejectedDetail.invoice.accountingTrace?.reversal?.postingDate).toBe("2026-12-04");
    expect(await f.eInvoices.get(rejectedOwner)).toMatchObject({
      status: {
        status: "REJECTED",
        lastProviderCode: "InvalidTaxCode",
        originalInvoiceId: invoice.id,
      },
    });
    expect(await f.eInvoices.get(owner)).toEqual(originalRecord);
    expect(await f.issue(next.id)).toMatchObject({ status: "ISSUED" });
    expect(await f.entries()).toHaveLength(5);
  });

  it("issues and settles with a stored Vietnamese VAT approval and no Accounting ledger", async () => {
    const f = await fixture(false);
    const draft = await f.draft();
    const issued = await f.issue(draft.id);
    expect(issued.taxSnapshot?.vietnamVat).toMatchObject({ legalEntityId: f.legalEntityId });
    const { invoice } = unwrap(
      await f.payment.execute({ invoiceId: issued.id, amountCents: 100 }, f.ctx)
    );
    expect(invoice.totals.dueCents).toBe(2_749_999_901);
    expect(await f.entries()).toEqual([]);
  });

  it("leaves a configured pilot invoice unissued while Accounting is disabled", async () => {
    const f = await fixture(true, false);
    const draft = await f.draft();
    await expect(f.issue(draft.id)).rejects.toThrow("enabled Vietnamese ledger");
    expect(await f.invoiceRepo.findById(f.ctx.workspaceId, draft.id)).toMatchObject({
      status: "DRAFT",
      number: null,
    });
    expect(await f.entries()).toEqual([]);
  });
});
