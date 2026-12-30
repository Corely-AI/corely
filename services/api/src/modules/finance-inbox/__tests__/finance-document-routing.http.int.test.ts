import { randomUUID } from "node:crypto";
import {
  FinanceDocumentRoutingPreviewSchema,
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  type FinanceDocumentFields,
} from "@corely/contracts";
import type { EnvService } from "@corely/config";
import { PrismaAuditAdapter, PrismaExtKvAdapter, PrismaUnitOfWork } from "@corely/data";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import { ExpenseReceiptEmail } from "../../expenses/application/expense-receipt-email";
import { PrismaExpenseReceiptDraftStore } from "../../expenses/infrastructure/adapters/prisma-expense-receipt-draft-store";
import { ExpenseReceiptDocumentsAdapter } from "../../documents/infrastructure/prisma/expense-receipt-documents.adapter";
import { PrivateEmailOriginalsAdapter } from "../../documents/infrastructure/prisma/private-email-originals.adapter";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { PrismaService } from "@corely/data";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const database = process.env.FINANCE_ROUTING_TEST_DATABASE_URL;
const api = process.env.FINANCE_ROUTING_TEST_API_URL;
const title = "finance document routing with actual authorization and PostgreSQL";
const createdAt = new Date("2026-03-20T14:00:00.000Z");

describe.skipIf(!database || !api)(title, { timeout: 180_000 }, () => {
  let prisma: PrismaService;
  let previousDatabase: string | undefined;

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.port !== "6946" ||
      url.pathname !== "/corely"
    ) {
      throw new Error("Use the dedicated disposable Finance Routing PostgreSQL on port 6946");
    }
    const origin = new URL(api!);
    if (
      !["127.0.0.1", "localhost"].includes(origin.hostname) ||
      origin.protocol !== "http:" ||
      origin.port !== "3946"
    ) {
      throw new Error("Provide the API origin for the disposable local stack");
    }
    previousDatabase = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    if (previousDatabase === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabase;
    }
  });

  async function seedTenant(apps: string[], countryCode: string, currency: string) {
    return prisma.$transaction(async (tx) => {
      const suffix = randomUUID();
      const tenant = await tx.tenant.create({ data: { name: "Synthetic routing", slug: suffix } });
      const tenantId = tenant.id;
      const entity = await tx.legalEntity.create({
        data: { tenantId, kind: "COMPANY", legalName: "Synthetic routing", countryCode, currency },
      });
      const workspace = await tx.workspace.create({
        data: {
          tenantId,
          legalEntityId: entity.id,
          name: "Synthetic workspace",
          onboardingStatus: "DONE",
        },
      });
      await tx.tenantAppInstall.createMany({
        data: apps.map((appId) => ({ tenantId, appId, enabled: true, installedVersion: "1.0.0" })),
      });
      await tx.tenantFeatureOverride.createMany({
        data: apps.map((appId) => ({
          tenantId,
          featureKey: `app.${appId}.enabled`,
          valueJson: "true",
        })),
      });
      return { tenantId, workspaceId: workspace.id, legalEntityId: entity.id };
    });
  }

  async function member(
    { tenantId, workspaceId }: { tenantId: string; workspaceId: string },
    permissions: string[],
    workspaceRole: "OWNER" | "MEMBER" = "MEMBER"
  ) {
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          status: "ACTIVE",
          email: `${randomUUID()}@example.invalid`,
          passwordHash: "fixture-no-password-login",
        },
      });
      const role = await tx.role.create({
        data: { tenantId, name: `Synthetic operator ${user.id}` },
      });
      await tx.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
      await tx.workspaceMembership.create({
        data: { workspaceId, userId: user.id, role: workspaceRole },
      });
      await tx.rolePermissionGrant.createMany({
        data: permissions.map((permissionKey) => ({
          tenantId,
          roleId: role.id,
          permissionKey,
          effect: "ALLOW",
        })),
      });
      return { "x-tenant-id": tenantId, "x-workspace-id": workspaceId, "x-user-id": user.id };
    });
  }

  it("holds, retries an atomic handoff, reclassifies a draft and protects the restricted original", async () => {
    const http = request(api!);
    const mixed = await seedTenant(["expenses", "people", "purchasing"], "DE", "EUR");
    const purchases = await seedTenant(["purchasing"], "VN", "VND");
    const operator = await member(
      mixed,
      [
        "expenses.read",
        "expenses.write",
        "expenses.claims.submit",
        "purchasing.read",
        "purchasing.write",
        "documents.read",
      ],
      "OWNER"
    );
    const observer = await member(mixed, ["expenses.read", "purchasing.read", "documents.read"]);
    const purchaser = await member(purchases, [
      "purchasing.read",
      "purchasing.write",
      "expenses.read",
      "expenses.write",
    ]);
    const actor = { ...mixed, userId: operator["x-user-id"], canReview: true, canWrite: true };
    const staffId = randomUUID();
    await prisma.extKv.create({
      data: {
        tenantId: mixed.tenantId,
        moduleId: "people",
        scope: "workspace:" + mixed.workspaceId + ":profiles",
        key: staffId,
        value: {
          id: staffId,
          displayName: "Synthetic Staff",
          workspaceId: mixed.workspaceId,
          accountId: actor.userId,
          version: 1,
          archivedAt: null,
          createdAt: createdAt.toISOString(),
          updatedAt: createdAt.toISOString(),
        },
      },
    });

    const store = new PrismaExpenseReceiptDraftStore(prisma, new PrismaExtKvAdapter(prisma));
    const work = new PrismaUnitOfWork(prisma);
    const storage = new FakeObjectStoragePort();
    const env = {} as EnvService;
    const receiptOriginals = new PrivateEmailOriginalsAdapter(prisma, storage, env);
    const intake = new ExpenseReceiptEmail({
      store,
      unitOfWork: work,
      documents: new ExpenseReceiptDocumentsAdapter(receiptOriginals, prisma, storage),
      audit: new PrismaAuditAdapter(prisma),
      log: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      domain: "synthetic.example.invalid",
      secret: "synthetic-test-secret",
      workspaceForSlug: async (slug) => (slug === "synthetic" ? mixed : null),
      tenantForWorkspace: async () => null,
      canClaim: async () => true,
      download: async () => Buffer.from("%PDF-1.7\n"),
      submit: async () => {
        throw new Error("Intake must not submit an expense");
      },
    });

    await intake.setEnabled(actor, "synthetic", true);
    const forwarded = {
      id: randomUUID(),
      to: ["synthetic@synthetic.example.invalid"],
      attachments: [
        { id: "attachment", filename: "Forwarded.pdf", content_type: "application/pdf" },
      ],
    };
    expect(await intake.receive(forwarded)).toBe(true);
    expect(await intake.receive(forwarded)).toBe(true);
    const upload = {
      fileName: "Mobile.png",
      contentType: "image/png",
      bytes: Buffer.from("89504e470d0a1a0a", "hex"),
      idempotencyKey: "synthetic-mobile-upload",
    };
    const image = await intake.upload(actor, upload);
    expect((await intake.upload(actor, upload)).id).toBe(image.id);
    expect(storage.objects.size).toBe(2);

    const draft = (await intake.list(actor)).items.find(
      ({ filename }) => filename === "Forwarded.pdf"
    )!;
    expect(draft).toBeDefined();
    const receiptPath = "/finance-inbox/documents/RECEIPT_DRAFT/" + draft.id;
    const imagePath = "/finance-inbox/documents/RECEIPT_DRAFT/" + image.id;
    const imageOriginalId = EXPENSE_RECEIPT_DOCUMENT_PREFIX + image.id;
    await http.get(receiptPath + "/routing").expect(401);
    await http
      .get(receiptPath + "/routing")
      .set(purchaser)
      .expect(403);
    await http
      .get(receiptPath + "/original")
      .set(observer)
      .expect(404);
    await http
      .get("/documents/" + imageOriginalId + "/download-url")
      .set(operator)
      .expect(404);
    await http
      .post("/expense-receipts/" + draft.id + "/assignment")
      .set(operator)
      .send({ userId: actor.userId })
      .expect(201);

    const preview = async (path: string, headers = operator) =>
      FinanceDocumentRoutingPreviewSchema.parse(
        (
          await http
            .get(path + "/routing")
            .set(headers)
            .expect(200)
        ).body
      );
    const first = await preview(receiptPath);
    expect(first.evidence).toMatchObject({
      filename: "Forwarded.pdf",
      mediaType: "application/pdf",
    });
    expect(first.availableRoutes).toEqual(
      expect.arrayContaining(["SUPPLIER_UNPAID", "COMPANY_PAID", "PERSONAL_PAID"])
    );
    expect((await preview(imagePath)).evidence.mediaType).toBe("image/png");
    const receiptOwnerFields = { merchant: "m".repeat(201), category: "c".repeat(81) };
    await http
      .patch("/expense-receipts/" + image.id)
      .set(operator)
      .send({ ...receiptOwnerFields, expenseDate: null, amountCents: null, currency: null })
      .expect(200);
    expect((await preview(imagePath)).suggested).toMatchObject(receiptOwnerFields);
    const fields: FinanceDocumentFields = {
      merchant: "Synthetic rail",
      expenseDate: "2026-03-20",
      amountCents: 7400,
      currency: "EUR",
      category: "travel",
      supplierPartyId: null,
    };
    const command = (path: string, body: object, headers = operator) =>
      http
        .post(path + "/routing")
        .set(headers)
        .send(body);
    await command(receiptPath, {
      revision: first.revision,
      idempotencyKey: "unknown-currency",
      payer: "COMPANY_PAID",
      fields: { ...fields, currency: "ZZZ" },
    }).expect(400);
    const held = await command(receiptPath, {
      revision: first.revision,
      idempotencyKey: "hold",
      payer: "MIXED",
      fields,
    }).expect(201);
    expect(held.body).toEqual({ state: "HELD", payer: "MIXED", target: null });
    await http
      .patch("/expense-receipts/" + draft.id)
      .set(operator)
      .send({
        merchant: fields.merchant,
        expenseDate: fields.expenseDate,
        amountCents: fields.amountCents,
        currency: fields.currency,
        category: fields.category,
        submit: true,
      })
      .expect(409);
    expect((await preview(receiptPath)).suggested.merchant).toBe(fields.merchant);

    const heldPreview = await preview(receiptPath);
    const retry = {
      revision: heldPreview.revision,
      idempotencyKey: "company",
      payer: "COMPANY_PAID",
      fields,
    };
    // Hold the original's foreign-key row until the handoff's transaction expires.
    // The Expense draft has already been inserted when registration of the link blocks.
    let locked!: () => void;
    const lockReady = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const guard = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM platform."Document"
        WHERE id = ${EXPENSE_RECEIPT_DOCUMENT_PREFIX + draft.id} FOR UPDATE`;
        locked();
        await tx.$queryRaw`SELECT pg_sleep(7)::text`;
      },
      { timeout: 15_000 }
    );
    await lockReady;
    await Promise.all([command(receiptPath, retry).expect(500), guard]);
    expect(await prisma.expense.count({ where: { tenantId: mixed.workspaceId } })).toBe(0);
    expect(await preview(receiptPath)).toMatchObject({
      state: "HELD",
      revision: heldPreview.revision,
    });
    const outcomes = await Promise.all([
      command(receiptPath, retry).expect(201),
      command(receiptPath, retry).expect(201),
    ]);
    expect(outcomes[0].body).toEqual(outcomes[1].body);
    const expenseId: string = outcomes[0].body.target.id;
    expect(outcomes[0].body.target.kind).toBe("EXPENSE");
    await http
      .post("/expenses/" + expenseId + "/archive")
      .set(operator)
      .expect(409);
    expect(
      await prisma.expense.count({ where: { tenantId: mixed.workspaceId, archivedAt: null } })
    ).toBe(1);
    expect(
      await prisma.extKv.count({
        where: {
          tenantId: mixed.tenantId,
          moduleId: "expenses.claims",
          scope: "workspace:" + mixed.workspaceId + ":records",
        },
      })
    ).toBe(0);
    await http
      .get("/finance-inbox/documents/target/EXPENSE/" + expenseId + "/source")
      .set(operator)
      .expect(200, {
        kind: "RECEIPT_DRAFT",
        id: draft.id,
      });
    const inbox = await http.get("/finance-inbox").set(operator).expect(200);
    expect(inbox.body.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "EXPENSE", id: expenseId })])
    );
    expect(inbox.body.items).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "RECEIPT_DRAFT", id: draft.id })])
    );
    await command(receiptPath, { ...retry, payer: "UNKNOWN" }).expect(409);
    await command(receiptPath, { ...retry, idempotencyKey: "stale" }).expect(409);

    const next = await preview(receiptPath);
    const claimResponse = await command(receiptPath, {
      ...retry,
      revision: next.revision,
      idempotencyKey: "personal",
      payer: "PERSONAL_PAID",
    }).expect(201);
    expect(claimResponse.body.target.kind).toBe("CLAIM");
    expect(
      (await prisma.expense.findUnique({ where: { id: expenseId } }))?.archivedAt
    ).toBeTruthy();
    const cleanupEvents = await prisma.outboxEvent.findMany({
      where: { tenantId: mixed.workspaceId, eventType: "platform.entity.deleted" },
    });
    expect(cleanupEvents.map(({ payloadJson }) => JSON.parse(payloadJson))).toContainEqual({
      tenantId: mixed.workspaceId,
      entityType: "expense",
      entityId: expenseId,
    });
    expect(
      await prisma.expense.count({ where: { tenantId: mixed.workspaceId, archivedAt: null } })
    ).toBe(0);
    const claimId: string = claimResponse.body.target.id;
    const claim = await http
      .get("/expense-claims/" + claimId)
      .set(operator)
      .expect(200);
    expect(claim.body).toMatchObject({ status: "DRAFT", receipts: [{ name: "Forwarded.pdf" }] });
    await http
      .get("/finance-inbox/documents/target/CLAIM/" + claimId + "/source")
      .set(observer)
      .expect(403);
    expect(await prisma.document.count({ where: { tenantId: mixed.tenantId } })).toBe(2);

    const claimPreview = await preview(receiptPath);
    const vendor = await command(receiptPath, {
      revision: claimPreview.revision,
      idempotencyKey: "unpaid",
      payer: "SUPPLIER_UNPAID",
      fields,
    }).expect(201);
    expect(vendor.body.target.kind).toBe("VENDOR_BILL");
    const vendorId: string = vendor.body.target.id;
    const routedBill = await prisma.vendorBill.findUnique({
      where: { id: vendorId },
      include: { lines: true },
    });
    expect(routedBill).toMatchObject({
      status: "DRAFT",
      currency: "EUR",
      lines: [{ description: "Synthetic rail", unitCostCents: 7400 }],
    });
    await http
      .get("/finance-inbox/documents/VENDOR_BILL/" + vendorId + "/routing")
      .set(operator)
      .expect(404);
    await http
      .get("/finance-inbox/documents/target/VENDOR_BILL/" + vendorId + "/source")
      .set(operator)
      .expect(200, {
        kind: "RECEIPT_DRAFT",
        id: draft.id,
      });
    const withdrawn = await http
      .get("/expense-claims/" + claimId)
      .set(operator)
      .expect(200);
    expect(withdrawn.body.status).toBe("WITHDRAWN");

    const mobilePreview = await preview(imagePath);
    const mobileCompany = await command(imagePath, {
      revision: mobilePreview.revision,
      idempotencyKey: "mobile-company",
      payer: "COMPANY_PAID",
      fields: { ...fields, ...receiptOwnerFields },
    }).expect(201);
    const companyExpenseId: string = mobileCompany.body.target.id;
    const companyExpensePath = "/expenses/" + companyExpenseId;
    const transition = (to: string) =>
      http
        .post(companyExpensePath + "/transition")
        .set(operator)
        .send({ to })
        .expect(201);
    await transition("SUBMITTED");
    await transition("REJECTED");
    const rejected = await http.get(companyExpensePath).set(operator).expect(200);
    expect(rejected.body.capabilities.transitions).toContainEqual(
      expect.objectContaining({ to: "SUBMITTED", enabled: true })
    );
    expect(rejected.body.capabilities.actions).not.toContainEqual(
      expect.objectContaining({ key: "delete" })
    );
    await transition("SUBMITTED");
    await transition("APPROVED");
    const companyQueue = await http.get("/finance-inbox").set(operator).expect(200);
    expect(companyQueue.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: companyExpenseId,
          nextAction: "RECONCILE",
          paymentStatus: null,
        }),
      ])
    );
    const companyRegister = await http
      .get("/finance-inbox/register")
      .set(operator)
      .query({ source: "EXPENSE", recordId: companyExpenseId })
      .expect(200);
    expect(companyRegister.body.items).toMatchObject([
      {
        id: companyExpenseId,
        nextAction: "RECONCILE",
        paymentStatus: "NOT_DUE",
        register: { hasDocuments: true, outstandingMinor: null },
      },
    ]);
    expect((await preview(imagePath)).state).toBe("CORRECTION_REQUIRED");

    const supplierBill = await prisma.vendorBill.create({
      data: {
        tenantId: purchases.tenantId,
        workspaceId: purchases.workspaceId,
        status: "APPROVED",
        sourceFilename: "Submitted.pdf",
        currency: "VND",
        subtotalCents: 10000,
        taxCents: 0,
        totalCents: 10000,
        paidCents: 0,
        dueCents: 10000,
      },
    });
    const billDocument = { ...purchases, id: supplierBill.id };
    const staged = await receiptOriginals.stage(
      billDocument,
      {
        filename: "Submitted.pdf",
        contentType: "application/pdf",
        bytes: Buffer.from("%PDF-1.7\n"),
      },
      "bill-originals"
    );
    await work.withinTransaction((tx) =>
      receiptOriginals.register(
        billDocument,
        staged,
        tx,
        VENDOR_BILL_DOCUMENT_PREFIX + supplierBill.id
      )
    );
    const billPath = "/finance-inbox/documents/VENDOR_BILL/" + supplierBill.id;
    const readOnly = await preview(billPath, purchaser);
    expect(readOnly).toMatchObject({
      state: "CORRECTION_REQUIRED",
      availableRoutes: [],
      target: { kind: "VENDOR_BILL", id: supplierBill.id },
    });
    await command(billPath, { ...retry, revision: readOnly.revision }, purchaser).expect(201, {
      state: "CORRECTION_REQUIRED",
      payer: null,
      target: { kind: "VENDOR_BILL", id: supplierBill.id },
    });
    await http
      .get(billPath + "/original")
      .set(operator)
      .expect(404);

    const vietnam = await seedTenant(["purchasing", "expenses", "accounting"], "VN", "VND");
    const vietnamBuyer = await member(vietnam, [
      "purchasing.read",
      "purchasing.write",
      "expenses.read",
      "expenses.write",
    ]);
    await prisma.accountingSettings.create({
      data: {
        tenantId: vietnam.tenantId,
        baseCurrency: "VND",
        fiscalYearStartMonthDay: "01-01",
        reportingProfile: {
          jurisdiction: "VN",
          regime: "TT133",
          legalEntityId: vietnam.legalEntityId,
          fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
          profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
          confirmedBy: vietnamBuyer["x-user-id"],
          confirmedAt: createdAt.toISOString(),
        },
      },
    });
    const emptyBill = await prisma.vendorBill.create({
      data: {
        tenantId: vietnam.tenantId,
        workspaceId: vietnam.workspaceId,
        sourceFilename: "Whole dong.pdf",
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
        paidCents: 0,
        dueCents: 0,
      },
    });
    const draftBillDocument = { ...vietnam, id: emptyBill.id };
    const stagedDraftBill = await receiptOriginals.stage(
      draftBillDocument,
      {
        filename: "Whole dong.pdf",
        contentType: "application/pdf",
        bytes: Buffer.from("%PDF-1.7\n"),
      },
      "bill-originals"
    );
    await work.withinTransaction((tx) =>
      receiptOriginals.register(
        draftBillDocument,
        stagedDraftBill,
        tx,
        VENDOR_BILL_DOCUMENT_PREFIX + emptyBill.id
      )
    );
    const existingBillPath = "/finance-inbox/documents/VENDOR_BILL/" + emptyBill.id;
    const dongFields = { ...fields, currency: "VND", amountCents: 71_119 };
    await command(
      existingBillPath,
      {
        fields: dongFields,
        payer: "UNKNOWN",
        idempotencyKey: "hold-vnd",
        revision: (await preview(existingBillPath, vietnamBuyer)).revision,
      },
      vietnamBuyer
    ).expect(201);
    expect((await preview(existingBillPath, vietnamBuyer)).suggested).toEqual(dongFields);
    await http
      .patch("/purchasing/vendor-bills/" + emptyBill.id)
      .set(vietnamBuyer)
      .send({ headerPatch: { billDate: "2026-03-21", currency: "EUR" } })
      .expect(200);
    const revised = await preview(existingBillPath, vietnamBuyer);
    expect(revised.suggested.expenseDate).toBe("2026-03-21");
    await command(
      existingBillPath,
      {
        fields: { ...dongFields, expenseDate: revised.suggested.expenseDate, currency: null },
        payer: "SUPPLIER_UNPAID",
        idempotencyKey: "clear-bill-currency",
        revision: revised.revision,
      },
      vietnamBuyer
    ).expect(201);
    const cleared = await preview(existingBillPath, vietnamBuyer);
    expect(cleared.suggested.currency).toBeNull();
    await command(
      existingBillPath,
      {
        fields: { ...dongFields, expenseDate: cleared.suggested.expenseDate },
        payer: "SUPPLIER_UNPAID",
        idempotencyKey: "confirm-vnd",
        revision: cleared.revision,
      },
      vietnamBuyer
    ).expect(201);

    const vndReceipt = await intake.upload(
      { ...vietnam, userId: vietnamBuyer["x-user-id"], canReview: true, canWrite: true },
      upload
    );
    const vndReceiptPath = "/finance-inbox/documents/RECEIPT_DRAFT/" + vndReceipt.id;
    await http
      .patch("/expense-receipts/" + vndReceipt.id)
      .set(vietnamBuyer)
      .send({ ...dongFields, amountScale: 0 })
      .expect(200);
    const vndPreview = await preview(vndReceiptPath, vietnamBuyer);
    expect(vndPreview.suggested).toEqual(dongFields);
    const vndBill = await command(
      vndReceiptPath,
      {
        fields: vndPreview.suggested,
        payer: "SUPPLIER_UNPAID",
        idempotencyKey: "create-vnd",
        revision: vndPreview.revision,
      },
      vietnamBuyer
    ).expect(201);
    for (const id of [emptyBill.id, vndBill.body.target.id as string]) {
      const bill = await prisma.vendorBill.findUniqueOrThrow({
        where: { id },
        include: { lines: true },
      });
      expect(bill.amountScale).toBe(0);
      expect(bill.totalCents).toBe(dongFields.amountCents);
      expect(bill.lines[0]?.unitCostCents).toBe(dongFields.amountCents);
    }
  });
});
