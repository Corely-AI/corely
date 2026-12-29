import { randomUUID } from "node:crypto";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { ConflictError, NotFoundError } from "@corely/kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mock, mockDeep } from "vitest-mock-extended";
import type { Prisma } from "@prisma/client";
import { SpendOriginalFingerprints } from "../../documents/spend-originals.public";
import {
  ExpenseClaimDraftSchema,
  ExpenseClaimSubmissionSchema,
  ExpenseReceiptDraftSchema,
} from "@corely/contracts";
import { ExpenseReceiptEmail } from "../../expenses/application/expense-receipt-email";
import { ReceiptSpendSafetyReader } from "../../expenses/infrastructure/adapters/receipt-spend-safety.reader";
import { PrismaExpenseReceiptDraftStore } from "../../expenses/infrastructure/adapters/prisma-expense-receipt-draft-store";
import type { ExpenseClaimRecord } from "../../expenses/domain/claims/expense-claim";
import { ClaimSpendSafetyReader } from "../../expenses/infrastructure/claims/claim-spend-safety.reader";
import { ExtExpenseClaimRepository } from "../../expenses/infrastructure/claims/ext-expense-claim-repository";
import { PrismaSupplierQueryAdapter } from "../../purchasing/infrastructure/adapters/prisma-supplier-query.adapter";
import { VendorBillReviewStoreAdapter } from "../../purchasing/infrastructure/adapters/vendor-bill-review-store.adapter";
import { VendorBillSpendSafetyReader } from "../../purchasing/infrastructure/adapters/vendor-bill-spend-safety.reader";
import { PrismaVendorBillRepository } from "../../purchasing/infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PostVendorBillUseCase } from "../../purchasing/application/use-cases/post-vendor-bill.usecase";
import { RecordBillPaymentUseCase } from "../../purchasing/application/use-cases/record-bill-payment.usecase";
import type { VendorBillDeps } from "../../purchasing/application/use-cases/purchasing-bill.deps";
import type { PaymentDeps } from "../../purchasing/application/use-cases/purchasing-payment.deps";
import type { PurchasingSettingsAggregate } from "../../purchasing/domain/settings.aggregate";
import { SpendSafetyService } from "../application/spend-safety.service";
import { ExtSpendClearanceStore } from "../infrastructure/ext-spend-clearance.store";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";

const database = process.env.SPEND_SAFETY_TEST_DATABASE_URL;
const tenantId = randomUUID();
const actor = { tenantId, workspaceId: randomUUID(), userId: "reviewer" };
const outside = { ...actor, workspaceId: randomUUID() };
const day = new Date("2026-12-01T00:00:00.000Z");

describe.skipIf(!database)("spend safety on disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let unitOfWork: PrismaUnitOfWork;
  let receipts: PrismaExpenseReceiptDraftStore;
  let receiptReader: ReceiptSpendSafetyReader;
  let claims: ExtExpenseClaimRepository;
  let safety: SpendSafetyService;
  const audit = { log: vi.fn(async () => {}) };

  beforeEach(() => audit.log.mockClear());

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.pathname !== "/corely_948_test"
    ) {
      throw new Error("Use a disposable local corely_948_test database");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    unitOfWork = new PrismaUnitOfWork(prisma);
    const kv = new PrismaExtKvAdapter(prisma);
    const documents = new SpendOriginalFingerprints(prisma);
    receipts = new PrismaExpenseReceiptDraftStore(prisma, kv);
    receiptReader = new ReceiptSpendSafetyReader(prisma, receipts, documents);
    claims = new ExtExpenseClaimRepository(prisma, kv);
    safety = new SpendSafetyService(
      {
        BILL: new VendorBillSpendSafetyReader(
          prisma,
          documents,
          new PrismaSupplierQueryAdapter(prisma),
          kv,
          new VendorBillReviewStoreAdapter(kv)
        ),
        CLAIM: new ClaimSpendSafetyReader(claims, documents),
        RECEIPT: receiptReader,
      },
      new ExtSpendClearanceStore(kv, prisma),
      audit
    );
  });

  afterAll(async () => {
    if (prisma) {
      const where = { tenantId };
      await prisma.file.deleteMany({ where });
      await prisma.document.deleteMany({ where });
      await prisma.vendorBill.deleteMany({ where });
      await prisma.extKv.deleteMany({ where });
      await prisma.$disconnect();
    }
  });

  async function bill(
    scope: typeof actor,
    patch: Partial<Prisma.VendorBillUncheckedCreateInput> = {}
  ) {
    return prisma.vendorBill.create({
      data: {
        id: randomUUID(),
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        billDate: day,
        currency: "EUR",
        subtotalCents: 500,
        taxCents: 0,
        totalCents: 500,
        paidCents: 0,
        dueCents: 500,
        ...patch,
      },
    });
  }

  async function original(
    scope: typeof actor,
    kind: "BILL" | "RECEIPT",
    id: string,
    hash: string,
    legacy = false
  ) {
    const prefix = kind === "BILL" ? VENDOR_BILL_DOCUMENT_PREFIX : EXPENSE_RECEIPT_DOCUMENT_PREFIX;
    const directory = kind === "BILL" ? "bill-originals" : "receipt-originals";
    await prisma.document.create({
      data: {
        id: prefix + id,
        tenantId,
        type: "UPLOAD",
        status: "READY",
        files: {
          create: {
            tenantId,
            kind: "ORIGINAL",
            storageProvider: "gcs",
            bucket: "test",
            objectKey: `tenant/${tenantId}/workspaces/${scope.workspaceId}/${directory}/${id}/${hash}`,
            sha256: legacy ? null : hash,
          },
        },
      },
    });
  }

  it("blocks direct posting, ledger settlement and external confirmation on held bills", async () => {
    const repository = new PrismaVendorBillRepository(prisma);
    const approved = await bill(actor, {
      status: "APPROVED",
      sourceFilename: "unavailable-original.pdf",
      supplierPartyId: randomUUID(),
    });
    const posted = await bill(actor, {
      status: "POSTED",
      sourceFilename: "unavailable-original.pdf",
    });
    const accounts = mock<PurchasingSettingsAggregate>({
      defaultAccountsPayableAccountId: "AP",
      defaultBankAccountId: "Bank",
    });
    const posting = mockDeep<VendorBillDeps>();
    posting.clock.now.mockReturnValue(day);
    posting.settingsRepo.findByTenant.mockResolvedValue(accounts);
    posting.accounting.getSetupStatus.getStatus.mockResolvedValue({
      isSetup: true,
      settings: null,
    });
    const payment = mockDeep<PaymentDeps>();
    payment.clock.now.mockReturnValue(day);
    payment.idGenerator.newId.mockImplementation(randomUUID);
    payment.idempotency.get.mockResolvedValue(null);
    payment.paymentRepo.create.mockResolvedValue(undefined);
    payment.settingsRepo.findByTenant.mockResolvedValue(accounts);
    payment.accounting.getSetupStatus.getStatus.mockResolvedValue({
      isSetup: true,
      settings: null,
    });
    const post = new PostVendorBillUseCase({ ...posting, repo: repository, safety, unitOfWork });
    const pay = new RecordBillPaymentUseCase({
      ...payment,
      billRepo: repository,
      safety,
      unitOfWork,
    });
    const held = {
      ok: false,
      error: { code: "CONFLICT", message: "Resolve the spend hold before proceeding." },
    };
    await expect(post.execute({ vendorBillId: approved.id }, actor)).resolves.toMatchObject(held);
    const evidence = {
      vendorBillId: posted.id,
      amountCents: 500,
      currency: "EUR",
      method: "CASH" as const,
      paymentDate: "2026-12-01",
      reference: "Synthetic payment",
    };
    await expect(pay.execute(evidence, actor)).resolves.toMatchObject(held);
    await expect(
      pay.execute(
        {
          ...evidence,
          vendorBillId: approved.id,
          confirmedExternally: true,
          idempotencyKey: randomUUID(),
        },
        actor
      )
    ).resolves.toMatchObject(held);
    expect(posting.accounting.createJournalEntry.execute).not.toHaveBeenCalled();
    expect(payment.accounting.createJournalEntry.execute).not.toHaveBeenCalled();
    expect(payment.paymentRepo.create).not.toHaveBeenCalled();
  });

  it("serializes exact file reuse across bill approval and receipt submission, including a legacy hash", async () => {
    const digest = "a".repeat(64);
    const record = await bill(actor, { sourceFilename: "supplier.pdf" });
    const draft = ExpenseReceiptDraftSchema.parse({
      id: randomUUID(),
      filename: "receipt.pdf",
      receivedAt: day.toISOString(),
      claimantUserId: "member",
      submittedExpenseId: null,
      merchant: "Other merchant",
      amountCents: 800,
      currency: "EUR",
      expenseDate: "2026-12-01",
      category: "other",
    });
    await Promise.all([
      original(actor, "BILL", record.id, digest, true),
      original(actor, "RECEIPT", draft.id, digest),
      unitOfWork.withinTransaction((tx) => receipts.create(actor, draft, tx)),
    ]);
    const result = await Promise.allSettled([
      unitOfWork.withinTransaction(async (tx) => {
        await safety.assertClear({ kind: "BILL", id: record.id }, actor, tx);
        await getPrismaClient(prisma, tx).vendorBill.update({
          where: { id: record.id },
          data: { status: "APPROVED" },
        });
      }),
      unitOfWork.withinTransaction(async (tx) => {
        const facts = await receiptReader.forSubmission(actor, draft, tx);
        await safety.assertClear(facts.source, actor, tx, facts);
        await receipts.save(actor, { ...draft, submittedExpenseId: draft.id }, tx);
      }),
    ]);
    expect(result.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(result.find(({ status }) => status === "rejected")).toMatchObject({
      reason: expect.any(ConflictError),
    });

    const review = await safety.inspect({ kind: "RECEIPT", id: draft.id }, actor);
    const billReview = await safety.inspect({ kind: "BILL", id: record.id }, actor);
    const blocked = [review, billReview].filter(({ status }) => status === "HELD");
    expect(blocked).toEqual([
      expect.objectContaining({ reasons: ["SAME_DOCUMENT"], canClear: false }),
    ]);
    expect(JSON.stringify(blocked)).not.toContain("Other merchant");
    const elsewhere = await bill(outside, { sourceFilename: "same.pdf" });
    await original(outside, "BILL", elsewhere.id, digest);
    await expect(
      safety.inspect({ kind: "BILL", id: elsewhere.id }, outside)
    ).resolves.toMatchObject({ status: "CLEAR" });
    await expect(safety.inspect({ kind: "BILL", id: record.id }, outside)).rejects.toBeInstanceOf(
      NotFoundError
    );
  });

  it("lets a reviewer clear a submitted-for-review draft without exposing private drafts", async () => {
    const user = { ...actor, userId: "claimant", canReview: false, canWrite: true };
    const reviewer = { ...actor, canReview: true, canWrite: true };
    const fields = {
      merchant: "Synthetic Rail",
      expenseDate: "2026-12-29",
      amountCents: 1666,
      currency: "EUR",
      category: "TRAVEL",
    };
    const create = async (label: string, hash: string, submittedExpenseId: string | null) => {
      const draft = ExpenseReceiptDraftSchema.parse({
        ...fields,
        id: randomUUID(),
        filename: label,
        claimantUserId: user.userId,
        receivedAt: day.toISOString(),
        submittedExpenseId,
      });
      await unitOfWork.withinTransaction((tx) => receipts.create(actor, draft, tx));
      await original(actor, "RECEIPT", draft.id, hash.repeat(64));
      return draft.id;
    };
    await create("previous.pdf", "b", randomUUID());
    const id = await create("private-receipt.pdf", "c", null);
    const otherId = await create("unshared.pdf", "d", null);
    const submit = vi.fn(async () => {});
    const service = new ExpenseReceiptEmail({
      safety,
      spendReceipts: receiptReader,
      store: receipts,
      unitOfWork,
      audit,
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      documents: {
        stage: vi.fn(),
        register: vi.fn(),
        read: vi.fn(),
        discardUnregistered: vi.fn(),
        discardUnregisteredAttempt: vi.fn(),
        downloadUrl: vi.fn(),
      },
      tenantForWorkspace: async () => tenantId,
      workspaceForSlug: async () => null,
      canClaim: async () => true,
      download: async () => null,
      submit,
    });
    await expect(service.safety(reviewer, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.update(user, id, fields, true)).rejects.toBeInstanceOf(ConflictError);
    expect(submit).not.toHaveBeenCalled();
    const { items } = await service.list(reviewer);
    expect(items).toContainEqual(expect.objectContaining({ id, filename: "", merchant: null }));
    expect(items.some((item) => item.id === otherId)).toBe(false);
    await expect(service.get(reviewer, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.safety({ ...reviewer, ...outside }, id)).rejects.toBeInstanceOf(
      NotFoundError
    );
    const review = await service.safety(reviewer, id);
    expect(review).toMatchObject({ status: "HELD", canClear: true });
    await service.clearSafety(reviewer, id, {
      revision: review.revision,
      reason: "Separate journeys",
    });
    const submitted = await service.update(user, id, fields, true);
    expect(submitted.submittedExpenseId).toBe(id);
    expect(submit).toHaveBeenCalledTimes(1);
    expect((await service.list(reviewer)).items.some((item) => item.id === id)).toBe(false);
  });

  it("keeps a reimbursed claim in the comparison while it is reopened for correction", async () => {
    const hash = "b".repeat(64);
    const instant = day.toISOString();
    const draft = ExpenseClaimDraftSchema.parse({
      merchant: "Synthetic company",
      expenseDate: "2026-12-01",
      amountCents: 500,
      currency: "EUR",
      category: "other",
      purpose: "Synthetic test",
      paidPersonally: true,
    });
    const submission = ExpenseClaimSubmissionSchema.parse({
      number: 1,
      version: 2,
      submittedAt: instant,
      facts: draft,
      allocationLabels: [],
      receipts: [
        {
          id: randomUUID(),
          name: "original.pdf",
          mediaType: "application/pdf",
          size: 25,
          addedAt: instant,
          sha256: hash,
        },
      ],
    });
    const claim: ExpenseClaimRecord = {
      id: randomUUID(),
      claimantUserId: "owner",
      staffId: "staff",
      employeeName: "Synthetic claimant",
      status: "RETURNED",
      version: 5,
      draft,
      receipts: [],
      submissions: [submission],
      history: [
        {
          action: "APPROVE",
          version: 3,
          at: instant,
          note: null,
          actorName: null,
          acceptedExceptions: [],
        },
        {
          action: "REOPEN",
          version: 5,
          at: instant,
          note: "Correction",
          actorName: null,
          acceptedExceptions: [],
        },
      ],
      approval: null,
      reimbursements: [
        {
          id: randomUUID(),
          submissionNumber: 1,
          amountCents: 500,
          currency: "EUR",
          paidOn: submission.facts.expenseDate,
          reference: "Synthetic evidence",
          note: null,
          recordedAt: instant,
          recordedByName: null,
          voided: null,
        },
      ],
      exportedLines: [],
      createdAt: instant,
      updatedAt: instant,
    };
    const record = await bill(outside, { sourceFilename: "supplier.pdf" });
    await original(outside, "BILL", record.id, hash);
    await claims.transaction(outside, (tx) => claims.save(outside, claim, tx));
    const source = { kind: "BILL" as const, id: record.id };
    await expect(safety.inspect(source, outside)).resolves.toMatchObject({
      status: "HELD",
      reasons: ["SAME_DOCUMENT"],
      canClear: false,
    });
    const reimbursements = claim.reimbursements.map((payment) => ({
      ...payment,
      voided: { at: instant, reason: "Synthetic correction", byName: null },
    }));
    await claims.transaction(outside, (tx) =>
      claims.save(outside, { ...claim, reimbursements }, tx)
    );
    await expect(safety.inspect(source, outside)).resolves.toMatchObject({ status: "CLEAR" });
  });

  it("requires a fresh clearance after the evidence changes and safely replays the same decision", async () => {
    const record = await bill(actor, {
      supplierInvoiceDetails: {
        supplierPartyId: "synthetic",
        currency: "EUR",
        netCents: 500,
        details: {
          legalName: "Example",
          billingAddress: "Synthetic address",
          billingEmail: "supplier@example.invalid",
          payment: { method: "OTHER", instructions: "Verified through a test callback" },
        },
      },
    });
    const source = { kind: "BILL" as const, id: record.id };
    const first = await safety.inspect(source, actor);
    expect(first).toMatchObject({
      status: "HELD",
      reasons: ["VERIFY_BENEFICIARY"],
      canClear: true,
    });
    const confirmation = { revision: first.revision, reason: "Synthetic verification" };
    await unitOfWork.withinTransaction((tx) => safety.clear(source, actor, confirmation, tx));
    await unitOfWork.withinTransaction((tx) => safety.clear(source, actor, confirmation, tx));
    expect(audit.log).toHaveBeenCalledTimes(1);
    await unitOfWork.withinTransaction((tx) => safety.assertClear(source, actor, tx));

    const details = record.supplierInvoiceDetails as Prisma.InputJsonObject;
    await prisma.vendorBill.update({
      where: { id: record.id },
      data: {
        supplierInvoiceDetails: {
          ...details,
          details: {
            ...(details.details as Prisma.InputJsonObject),
            payment: { method: "OTHER", instructions: "Changed beneficiary" },
          },
        },
      },
    });
    const changed = await safety.inspect(source, actor);
    expect(changed).toMatchObject({
      status: "HELD",
      reasons: ["VERIFY_BENEFICIARY"],
      clearance: null,
    });
    expect(changed.revision).not.toEqual(first.revision);
    await expect(
      unitOfWork.withinTransaction((tx) => safety.clear(source, actor, confirmation, tx))
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
