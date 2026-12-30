import { randomUUID } from "node:crypto";
import { getPrismaClient, PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { ConflictError, ForbiddenError, NotFoundError } from "@corely/kernel";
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
import { VendorBillReviewService } from "../../purchasing/application/vendor-bill-review";
import { VendorBillSpendSafetyReader } from "../../purchasing/infrastructure/adapters/vendor-bill-spend-safety.reader";
import { PrismaVendorBillRepository } from "../../purchasing/infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PostVendorBillUseCase } from "../../purchasing/application/use-cases/post-vendor-bill.usecase";
import { RecordBillPaymentUseCase } from "../../purchasing/application/use-cases/record-bill-payment.usecase";
import type { VendorBillDeps } from "../../purchasing/application/use-cases/purchasing-bill.deps";
import type { PaymentDeps } from "../../purchasing/application/use-cases/purchasing-payment.deps";
import type { PurchasingSettingsAggregate } from "../../purchasing/domain/settings.aggregate";
import { SpendSafetyService } from "../application/spend-safety.service";
import { duplicateSpendReason, type SpendFacts } from "../../../shared/spend-safety/facts";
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
    await expect(service.requestSafetyReview(reviewer, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.requestSafetyReview(user, id)).resolves.toMatchObject({
      spendReviewRequested: true,
      submittedExpenseId: null,
    });
    await expect(service.requestSafetyReview(user, id)).resolves.toMatchObject({
      spendReviewRequested: true,
    });
    expect(audit.log).toHaveBeenCalledTimes(1);
    await expect(service.update(user, id, fields, true)).rejects.toBeInstanceOf(ConflictError);
    expect(submit).not.toHaveBeenCalled();
    const { items } = await service.list(reviewer);
    expect(items).toContainEqual(
      expect.objectContaining({ id, filename: "", merchant: null, claimantUserId: null })
    );
    expect((await service.list(user)).items).toContainEqual(
      expect.objectContaining({ id, claimantUserId: user.userId, filename: "private-receipt.pdf" })
    );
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
    await expect(service.requestSafetyReview(user, id)).rejects.toBeInstanceOf(ConflictError);
    expect(submit).not.toHaveBeenCalled();
    const submitted = await service.update(user, id, fields, true);
    expect(submitted.submittedExpenseId).toBe(id);
    expect(submit).toHaveBeenCalledTimes(1);
    await expect(service.requestSafetyReview(user, id)).rejects.toBeInstanceOf(ConflictError);
    expect((await service.list(reviewer)).items.some((item) => item.id === id)).toBe(false);
  });

  it("keeps a reopened, reimbursed claim in the comparison beyond the first history page", async () => {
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
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      claimantUserId: "owner",
      staffId: "staff",
      employeeName: "Synthetic claimant",
      status: "RETURNED",
      version: 5,
      draft,
      receipts: [],
      submissions: [submission, { ...submission, number: 2, version: 4 }],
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
        {
          id: randomUUID(),
          submissionNumber: 2,
          amountCents: 500,
          currency: "EUR",
          paidOn: submission.facts.expenseDate,
          reference: "Synthetic evidence 2",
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
    await claims.transaction(outside, (tx) =>
      claims.save(outside, { ...claim, status: "APPROVED" }, tx)
    );
    await prisma.extKv.createMany({
      data: Array.from({ length: 101 }, (_, index) => {
        const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
        return {
          tenantId,
          moduleId: "expenses.claims",
          scope: `workspace:${outside.workspaceId}:records`,
          key: id,
          value: {
            ...claim,
            id,
            status: "APPROVED",
            submissions: [{ ...submission, receipts: [] }],
            reimbursements: [],
          },
        };
      }),
    });
    const source = { kind: "BILL" as const, id: record.id };
    const approvedInspection = await safety.inspect(source, outside);
    expect(approvedInspection).toMatchObject({
      status: "HELD",
      reasons: ["SAME_DOCUMENT"],
      canClear: false,
    });
    await claims.transaction(outside, (tx) => claims.save(outside, claim, tx));
    await expect(safety.inspect(source, outside)).resolves.toMatchObject({
      revision: approvedInspection.revision,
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

  it("keeps historical reviewer authorization after removing the route and shows holds on inactive policies", async () => {
    const repository = new PrismaVendorBillRepository(prisma);
    const store = new VendorBillReviewStoreAdapter(new PrismaExtKvAdapter(prisma));
    const deps = mockDeep<ConstructorParameters<typeof VendorBillReviewService>[0]>();
    deps.permissions.execute.mockResolvedValue({
      permissions: { allowAll: true, allowed: [], denied: [] },
    });
    const policy: Awaited<ReturnType<typeof deps.policies.getPolicy>> = {
      id: "historical-policy",
      tenantId,
      key: "approval.synthetic",
      version: 1,
      name: "Synthetic policy",
      description: null,
      createdBy: "manager",
      createdAt: day,
      updatedAt: day,
      type: "APPROVAL",
      status: "ACTIVE",
      spec: JSON.stringify({
        meta: { policy: { steps: [{ name: "Review", assigneeUserId: actor.userId }] } },
      }),
    };
    deps.policies.getPolicy.mockResolvedValue(policy);
    const service = new VendorBillReviewService({
      ...deps,
      bills: repository,
      store,
      safety,
      unitOfWork,
      topUps: deps.topUps,
    });
    const record = await bill(outside, {
      supplierInvoiceDetails: {
        supplierPartyId: "synthetic",
        currency: "EUR",
        netCents: 500,
        details: {
          legalName: "Synthetic Vendor",
          billingAddress: "Synthetic address",
          billingEmail: "supplier@example.invalid",
          payment: { method: "OTHER", instructions: "Verify destination" },
        },
      },
    });
    const unrelatedDraft = await bill(outside);
    const direct = (await repository.findById(tenantId, unrelatedDraft.id, outside.workspaceId))!;
    await expect(service.assertDirectApprovalAllowed(direct)).rejects.toThrow("safety transaction");
    const submissionId = randomUUID();
    await unitOfWork.withinTransaction((tx) =>
      store.save(
        outside,
        record.id,
        {
          schedule: null,
          history: [
            {
              id: submissionId,
              submissionId,
              policyId: "historical-policy",
              reviewerUserId: outside.userId,
              userId: "submitter",
              billRevision: record.updatedAt.toISOString(),
              at: record.updatedAt.toISOString(),
              action: "SUBMIT",
            },
          ],
        },
        tx
      )
    );
    const held = await service.safety(outside, record.id);
    expect(held).toMatchObject({ status: "HELD", canClear: true });
    const command = { revision: held!.revision, reason: "Synthetic attempted clearance" };
    await expect(
      service.clearSafety({ ...outside, userId: "writer" }, record.id, command)
    ).rejects.toBeInstanceOf(ForbiddenError);
    await unitOfWork.withinTransaction(async (tx) => {
      const historical = await store.get(outside, record.id, tx);
      historical.history.push({
        ...historical.history[0],
        id: randomUUID(),
        action: "RETURN",
        userId: outside.userId,
        reason: "Synthetic correction",
      });
      await store.save(outside, record.id, historical, tx);
    });
    await expect(service.safety(outside, record.id)).resolves.toMatchObject({
      status: "HELD",
      canClear: true,
    });
    deps.policies.getPolicy.mockResolvedValue({ ...policy, status: "INACTIVE" });
    await expect(service.safety(outside, record.id)).resolves.toMatchObject({
      status: "HELD",
      canClear: false,
    });
    await expect(service.clearSafety(outside, record.id, command)).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });

  it("trusts only beneficiary clearances for the prior bill's current evidence", async () => {
    const supplierPartyId = randomUUID();
    const details = {
      supplierPartyId,
      currency: "EUR",
      netCents: 500,
      details: {
        legalName: "Synthetic Vendor",
        billingAddress: "Synthetic address",
        billingEmail: "supplier@example.invalid",
        payment: { method: "OTHER", instructions: "Verified destination" },
      },
    };
    const prior = await bill(outside, { supplierPartyId, supplierInvoiceDetails: details });
    const future = await bill(outside, {
      supplierPartyId,
      billDate: new Date("2026-12-20"),
      supplierInvoiceDetails: details,
    });
    const subject = { kind: "BILL" as const, id: future.id };
    const priorSource = { kind: "BILL" as const, id: prior.id };
    const priorHold = await safety.inspect(priorSource, outside);
    const store = new ExtSpendClearanceStore(new PrismaExtKvAdapter(prisma), prisma);
    const legacy = { actorId: actor.userId, reason: "Duplicate check only", at: day.toISOString() };
    await unitOfWork.withinTransaction((tx) =>
      store.save(outside, priorSource, priorHold.revision, legacy, tx)
    );
    await prisma.vendorBill.update({ where: { id: prior.id }, data: { status: "APPROVED" } });
    await expect(safety.inspect(subject, outside)).resolves.toMatchObject({
      reasons: ["VERIFY_BENEFICIARY"],
    });
    await prisma.vendorBill.update({ where: { id: prior.id }, data: { status: "DRAFT" } });
    await expect(store.find(outside, priorSource)).resolves.toMatchObject({ clearance: legacy });
    await prisma.extKv.deleteMany({
      where: {
        tenantId,
        moduleId: "purchasing",
        scope: `workspace:${outside.workspaceId}:spend-holds`,
        key: prior.id,
      },
    });
    await unitOfWork.withinTransaction((tx) =>
      safety.clear(
        priorSource,
        outside,
        {
          revision: priorHold.revision,
          reason: "Synthetic beneficiary confirmation",
        },
        tx
      )
    );
    await prisma.vendorBill.update({ where: { id: prior.id }, data: { status: "APPROVED" } });
    await expect(safety.inspect(subject, outside)).resolves.toMatchObject({ status: "CLEAR" });
    await prisma.vendorBill.update({
      where: { id: prior.id },
      data: {
        supplierInvoiceDetails: {
          ...details,
          details: {
            ...details.details,
            payment: { method: "OTHER", instructions: "Changed destination" },
          },
        },
      },
    });
    await expect(safety.inspect(subject, outside)).resolves.toMatchObject({
      reasons: ["VERIFY_BENEFICIARY"],
    });
  });

  it("finds both legacy and ISO VND receipts from a whole-unit bill amount", async () => {
    const draft = ExpenseReceiptDraftSchema.parse({
      id: randomUUID(),
      filename: "synthetic-vnd.pdf",
      claimantUserId: "operator",
      receivedAt: day.toISOString(),
      submittedExpenseId: randomUUID(),
      merchant: "Synthetic ferry",
      expenseDate: "2026-12-01",
      amountCents: 150_000,
      currency: "VND",
      category: "TRAVEL",
    });
    const isoDraft = { ...draft, id: randomUUID(), amountCents: 1500, amountScale: 0 };
    const legacyOpen = { ...draft, id: randomUUID(), submittedExpenseId: null };
    const isoOpen = { ...isoDraft, id: randomUUID(), submittedExpenseId: null };
    await unitOfWork.withinTransaction(async (tx) => {
      await receipts.create(outside, draft, tx);
      await receipts.create(outside, isoDraft, tx);
      await receipts.create(outside, legacyOpen, tx);
      await receipts.create(outside, isoOpen, tx);
    });
    const subject: SpendFacts = {
      source: { kind: "BILL", id: randomUUID() },
      basis: null,
      partyId: null,
      partyName: draft.merchant,
      invoiceNumber: null,
      date: draft.expenseDate,
      amount: 1_500,
      scale: 0,
      currency: "VND",
      hashes: [],
      reasons: [],
    };
    const candidates = await receiptReader.candidates(outside, subject);
    const legacy = candidates.find(({ source }) => source.id === draft.id)!;
    const current = candidates.find(({ source }) => source.id === isoDraft.id)!;
    expect(legacy).toMatchObject({ amount: 150_000, scale: 2 });
    expect(current).toMatchObject({ amount: 1500, scale: 0 });
    expect(duplicateSpendReason(subject, legacy)).toBe("POSSIBLE_DUPLICATE");
    expect(duplicateSpendReason(subject, current)).toBe("POSSIBLE_DUPLICATE");
    const page = await receipts.listFinanceInboxReceipts(
      { ...outside, userId: draft.claimantUserId!, canReview: false },
      { snapshotAt: new Date(), take: 25 }
    );
    expect(page).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          item: expect.objectContaining({ id: isoOpen.id, amountScale: 0 }),
        }),
        expect.objectContaining({
          item: expect.objectContaining({ id: legacyOpen.id, amountScale: 2 }),
        }),
      ])
    );
  });

  it.each([
    ["SYN-8000", "syn 8000"],
    ["SYN-É8000", "ＳＹＮ é8000"],
  ])("matches invoice references %s and %s across supplier records", async (previous, current) => {
    const invoice = (supplierPartyId: string) => ({
      supplierPartyId,
      currency: "EUR",
      netCents: 500,
      details: {
        legalName: "Synthetic General Supply",
        billingAddress: "Synthetic address",
        billingEmail: "supplier@example.invalid",
        payment: { method: "OTHER", instructions: "Synthetic destination" },
      },
    });
    const priorSupplier = randomUUID();
    const newSupplier = randomUUID();
    await bill(outside, {
      supplierPartyId: priorSupplier,
      billNumber: previous,
      status: "APPROVED",
      supplierInvoiceDetails: invoice(priorSupplier),
    });
    const next = await bill(outside, {
      supplierPartyId: newSupplier,
      billDate: new Date("2026-12-28"),
      billNumber: current,
      supplierInvoiceDetails: invoice(newSupplier),
    });
    await expect(safety.inspect({ kind: "BILL", id: next.id }, outside)).resolves.toMatchObject({
      reasons: ["POSSIBLE_DUPLICATE", "VERIFY_BENEFICIARY"],
    });
  });
});
