import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { Test, type TestingModule } from "@nestjs/testing";
import { FINANCE_MANUAL_EXPENSE_PREFIX, type BillPaymentDto } from "@corely/contracts";
import { EnvService, validateEnv } from "@corely/config";
import { mock } from "vitest-mock-extended";
import { PrismaService } from "@corely/data";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX, VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import { UNIT_OF_WORK, ok, type UnitOfWorkPort } from "@corely/kernel";
import { GcsObjectStorageAdapter } from "@corely/storage";
import { createTestDb, stopSharedContainer, type PostgresTestDb } from "@corely/testkit";
import { PDFDocument, PDFPage } from "pdf-lib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { FINANCE_OBJECT_STORAGE } from "../../../shared/infrastructure/document-object-storage";
import { invoicePdfObjectKey } from "../../../shared/infrastructure/invoice-pdf-object-key";
import { InvoicePdfStorage } from "../../../shared/infrastructure/invoice-pdf-storage.module";
import { HEADER_WORKSPACE_ID } from "../../../shared/request-context";
import {
  TOKEN_SERVICE_TOKEN,
  type TokenServicePort,
} from "../../identity/application/ports/token-service.port";
import { SignUpUseCase } from "../../identity/application/use-cases/sign-up.usecase";
import { buildSignUpInput } from "../../identity/testkit/builders/build-signup-input";
import { ExpenseClaimsUseCase } from "../../expenses/public";
import { FinanceInboxModule } from "../../finance-inbox/finance-inbox.module";
import { SSO_CRYPTO, type SsoCryptoPort } from "../../identity/application/ports/sso-crypto.port";
import { SSO_EMAIL, type SsoEmailPort } from "../../identity/application/ports/sso-email.port";
import { SsoRegistrationService } from "../../identity/application/services/sso-registration.service";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { InvoicesApplication } from "../../invoices/public";
import { TenantEntitlementService } from "../../platform/public";
import { PurchasingApplication, VendorBillLinkAccess } from "../../purchasing/public";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  type ExpenseReceiptDocumentsPort,
} from "../application/ports/expense-receipt-documents.port";
import {
  FINANCE_EVIDENCE_DOCUMENTS,
  type FinanceEvidenceDocumentsPort,
} from "../application/ports/finance-evidence-documents.port";
import {
  FINANCE_ORIGINALS,
  type FinanceOriginalsPort,
} from "../application/ports/finance-originals.port";
import {
  INVOICE_PDF_PUBLICATION,
  type InvoicePdfPublicationPort,
} from "../application/ports/invoice-pdf-publication.port";
import {
  VENDOR_BILL_DOCUMENTS,
  type VendorBillDocumentsPort,
} from "../application/ports/vendor-bill-documents.port";
import { FinancePaymentPdf } from "../application/finance-payment-pdf";
import { PrivateEmailOriginalsAdapter } from "../infrastructure/prisma/private-email-originals.adapter";
import { FinanceDocumentsModule } from "../finance-documents.module";
import { FakeObjectStoragePort } from "../testkit/fakes/fake-object-storage";
import { packedFinanceCli } from "./packed-finance-cli-fixture";

vi.setConfig({ hookTimeout: 240_000, testTimeout: 60_000 });
const base = "/finance/documents";
const bytes = Buffer.from("%PDF-1.7\nSynthetic invoice\n%%EOF");
const stamp = "2026-12-19T10:00:00.000Z";
const runId = randomUUID();
const email = `finance-docs-${runId}@example.invalid`;
const packedBin = process.env.FINANCE_CLI_TEST_PACKED_BIN;
const cliOrigin = `https://cli-${runId}.example.invalid`;
const cliProxyKey = "synthetic-finance-963-ingress-key-only";
const bill = {
  id: `synthetic-bill-${runId}`,
  tenantId: "unused-test-field",
  sourceFilename: "supplier-original.pdf",
  billNumber: "INV-DOC-2026",
  status: "APPROVED",
  supplierPartyId: "synthetic-supplier",
  supplierName: "Example Supplies",
  billDate: "2026-12-19",
  currency: "EUR",
  amountScale: 2,
  createdAt: stamp,
  updatedAt: stamp,
};
const payment = {
  id: "payment-1",
  vendorBillId: bill.id,
  paymentDate: "2026-12-22",
  amountCents: 16099,
  currency: "EUR",
  reference: "SYNTHETIC-TRANSFER",
  method: "BANK_TRANSFER",
  recordedAt: stamp,
} satisfies BillPaymentDto;
const paymentOnlyBill = {
  ...bill,
  id: `payment-only-bill-${runId}`,
  sourceFilename: null,
  billNumber: "PAYMENT-ONLY-2026",
};
const supportingOnlyBill = {
  ...bill,
  id: `supporting-only-bill-${runId}`,
  sourceFilename: null,
  billNumber: "SUPPORTING-ONLY-2026",
};
const invoice = {
  id: `synthetic-invoice-${runId}`,
  number: "SALES-2026-1",
  billToName: "Example Customer",
  invoiceDate: "2026-12-19",
  createdAt: stamp,
};

describe("Native finance documents through HTTP and PostgreSQL", () => {
  let db: PostgresTestDb | undefined;
  let prisma: PrismaService;
  let module: TestingModule;
  let app: INestApplication;
  let tenantId: string;
  let ownerId: string;
  let primary: string;
  let secondary: string;
  const storage = new FakeObjectStoragePort();
  const activeStorage = new FakeObjectStoragePort("s3");
  const legacyStorage = new FakeObjectStoragePort();
  activeStorage.bucketName = "synthetic-current-s3-bucket";
  legacyStorage.bucketName = "synthetic-historical-gcs-bucket";
  const api = () => request(app.getHttpServer());

  function headers(userId: string, workspaceId: string, userEmail = email) {
    const access = module
      .get<TokenServicePort>(TOKEN_SERVICE_TOKEN, { strict: false })
      .generateAccessToken({
        userId,
        email: userEmail,
        tenantId,
        roleIds: [],
      });
    return { authorization: `Bearer ${access}`, [HEADER_WORKSPACE_ID]: workspaceId };
  }

  beforeAll(async () => {
    const local = process.env.FINANCE_DOCUMENTS_TEST_DATABASE_URL;
    if (local) {
      const url = new URL(local);
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.port) {
        throw new Error("Use a disposable local PostgreSQL database for this test.");
      }
      vi.stubEnv("DATABASE_URL", local);
      prisma = new PrismaService();
    } else {
      db = await createTestDb();
      prisma = db.client;
    }
    const purchasing = {
      listVendorBills: {
        execute: async (
          query: { search?: string; cursor?: string },
          ctx: { workspaceId: string }
        ) => {
          if (ctx.workspaceId !== primary) return ok({ items: [], nextCursor: null });
          if (!query.cursor) return ok({ items: [], nextCursor: "older-bill-page" });
          const numberMatches = !query.search || bill.billNumber.includes(query.search);
          return ok({
            items: numberMatches ? [bill, paymentOnlyBill, supportingOnlyBill] : [],
            nextCursor: null,
          });
        },
      },
      getVendorBill: {
        execute: async ({ vendorBillId }: { vendorBillId: string }) =>
          ok({
            vendorBill:
              vendorBillId === paymentOnlyBill.id
                ? { ...paymentOnlyBill, payments: [{ ...payment, vendorBillId }] }
                : vendorBillId === supportingOnlyBill.id
                  ? supportingOnlyBill
                  : bill,
          }),
      },
      listBillPayments: { execute: async () => ok({ payments: [payment] }) },
    };
    const testing = Test.createTestingModule({
      imports: [FinanceDocumentsModule, ...(packedBin ? [FinanceInboxModule] : [])],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(GcsObjectStorageAdapter)
      .useValue(storage)
      .overrideProvider(FINANCE_OBJECT_STORAGE)
      .useValue(activeStorage)
      .overrideProvider(InvoicePdfStorage)
      .useValue(
        new InvoicePdfStorage(storage, undefined, false, activeStorage, (bucket) => {
          expect(bucket).toBe(legacyStorage.bucket());
          return legacyStorage;
        })
      )
      .overrideProvider(TenantEntitlementService)
      .useValue({
        isAppEnabled: async () => true,
        getTenantEntitlement: async () => ({ isAppEnabled: () => true, hasCapability: () => true }),
      })
      .overrideProvider(PurchasingApplication)
      .useValue(purchasing)
      .overrideProvider(InvoicesApplication)
      .useValue({
        listInvoices: {
          execute: async (_query: unknown, ctx: { workspaceId: string }) =>
            ok({ items: ctx.workspaceId === primary ? [invoice] : [], nextCursor: null }),
        },
        getInvoiceById: { execute: async () => ok({ invoice }) },
      })
      .overrideProvider(VendorBillLinkAccess)
      .useValue({
        find: async (id: string, ctx: { workspaceId: string }) =>
          [bill.id, paymentOnlyBill.id, supportingOnlyBill.id].includes(id) &&
          ctx.workspaceId === primary
            ? { vendorBillId: id }
            : null,
      });
    if (packedBin) {
      const config = validateEnv({
        ...process.env,
        CORELY_SSO_ENABLED: "true",
        CORELY_CLI_AUTH_ENABLED: "true",
        CORELY_SSO_SECRET: "ab".repeat(32),
        CORELY_SSO_PROXY_KEY: cliProxyKey,
        CORELY_SSO_REGISTRATIONS: JSON.stringify({ loginOrigin: cliOrigin, apps: [] }),
      });
      testing.overrideProvider(EnvService).useValue(new EnvService(config));
      testing.overrideProvider(SSO_EMAIL).useValue({
        sendCode: async () => {
          throw new Error("The packed CLI test must not send email");
        },
      } satisfies SsoEmailPort);
    }
    module = await testing.compile();

    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.listen(0, "127.0.0.1");
    const owner = await module
      .get(SignUpUseCase)
      .execute(buildSignUpInput({ email, idempotencyKey: email }));
    ({ tenantId, userId: ownerId } = owner);
    const create = module.get(CreateWorkspaceUseCase, { strict: false });
    const workspace = async (name: string) =>
      (await create.execute({ tenantId, userId: ownerId, kind: "COMPANY", name })).workspace.id;
    primary = await workspace("Synthetic original workspace");
    secondary = await workspace("Synthetic separate workspace");

    const documents = module.get<VendorBillDocumentsPort>(VENDOR_BILL_DOCUMENTS);
    const uow = module.get<UnitOfWorkPort>(UNIT_OF_WORK);
    const scope = { tenantId, workspaceId: primary, billId: bill.id };
    const source = await documents.stage(scope, {
      filename: bill.sourceFilename,
      contentType: "application/pdf",
      bytes,
    });
    await uow.withinTransaction((tx) => documents.register(scope, source, tx));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    await db?.down();
    await stopSharedContainer();
  });

  it("finds authorized originals, signs the exact object, and refuses another workspace", async () => {
    const owner = headers(ownerId, primary);
    const outside = headers(ownerId, secondary);
    await api().get(base).expect(401);
    await api().get(base).set(owner).query({ source: "supplier", from: "2026-02-30" }).expect(400);
    const list = await api()
      .get(base)
      .set(owner)
      .query({ source: "supplier", search: "supplier-original.pdf", from: "2026-12-01" })
      .expect(200);
    expect(list.body.items).toMatchObject([
      { id: bill.id, reference: bill.billNumber, counterparty: bill.supplierName },
    ]);
    expect(
      (await api().get(base).set(outside).query({ source: "supplier" }).expect(200)).body.items
    ).toEqual([]);
    const detail = await api().get(`${base}/supplier/${bill.id}`).set(owner).expect(200);
    expect(detail.body.files[0]).toMatchObject({
      title: "supplier-original.pdf",
      kind: "original",
      revision: 1,
    });
    const file = detail.body.files[0].id;
    const url = await api().get(`${base}/supplier/${bill.id}/files/${file}`).set(owner).expect(200);
    expect(url.headers["cache-control"]).toBe("no-store");
    expect(url.body.url).toContain("bill-originals");
    await api().get(`${base}/supplier/${bill.id}/files/${file}`).set(outside).expect(404);
  });

  it("finds payments on saved bills even when the supplier list omits payment rows and originals", async () => {
    const list = await api()
      .get(base)
      .set(headers(ownerId, primary))
      .query({ source: "supplier", search: paymentOnlyBill.billNumber })
      .expect(200);
    expect(list.body.items).toMatchObject([
      { id: paymentOnlyBill.id, reference: paymentOnlyBill.billNumber },
    ]);
  });

  it("keeps receipts visible to their claimant while excluding redacted spend review rows", async () => {
    const ownReceiptId = `claimant-receipt-${runId}`;
    const reviewedReceiptId = `other-review-receipt-${runId}`;
    const receipt = {
      receivedAt: "2026-12-19T10:00:00.000Z",
      submittedExpenseId: null,
      spendReviewRequested: true,
      merchant: null,
      expenseDate: null,
      amountCents: null,
      currency: null,
      category: null,
    };
    await prisma.extKv.createMany({
      data: [
        { id: ownReceiptId, claimantUserId: ownerId, filename: "my-receipt.pdf" },
        {
          id: reviewedReceiptId,
          claimantUserId: `other-claimant-${runId}`,
          filename: "private.pdf",
        },
      ].map((draft) => ({
        tenantId,
        moduleId: "expenses.receipt-email",
        scope: `drafts:${primary}`,
        key: draft.id,
        value: { ...receipt, ...draft },
      })),
    });
    try {
      const owner = headers(ownerId, primary);
      const reviewQueue = await api().get("/expense-receipts").set(owner).expect(200);
      expect(reviewQueue.body.items).toContainEqual(
        expect.objectContaining({ id: reviewedReceiptId, filename: "", spendReviewRequested: true })
      );
      const list = await api().get(base).set(owner).query({ source: "expense" }).expect(200);
      expect(list.body.items).toContainEqual(expect.objectContaining({ id: ownReceiptId }));
      expect(list.body.items).not.toContainEqual(
        expect.objectContaining({ id: reviewedReceiptId })
      );
    } finally {
      await prisma.extKv.deleteMany({
        where: {
          tenantId,
          moduleId: "expenses.receipt-email",
          scope: `drafts:${primary}`,
          key: { in: [ownReceiptId, reviewedReceiptId] },
        },
      });
    }
  });

  it("keeps the existing storage backend for attachments outside the finance owners", async () => {
    const originals = module.get(PrivateEmailOriginalsAdapter);
    const owner = { tenantId, workspaceId: primary, id: "synthetic-task-attachment" };
    const staged = await originals.stage(
      owner,
      { filename: "task.pdf", contentType: "application/pdf", bytes },
      "task-attachments"
    );
    expect(storage.objects.has(staged.objectKey)).toBe(true);
    expect(activeStorage.objects.has(staged.objectKey)).toBe(false);
  });

  it("wraps wide payment references and renders the status on a visible page", async () => {
    const generate = module.get(FinancePaymentPdf);
    const reference = "W".repeat(4_000);
    const drawText = vi.spyOn(PDFPage.prototype, "drawText");
    try {
      await generate.generate(
        {
          tenantId,
          workspaceId: primary,
          id: "long-reference-payment",
          kind: "VENDOR_BILL_PAYMENT",
        },
        {
          sourceReference: "INV-LONG-REFERENCE",
          amountMinor: 1234,
          currency: "EUR",
          scale: 2,
          paidOn: "2026-12-19",
          reference,
          reversed: true,
        },
        ownerId
      );
      const generated = [...activeStorage.objects.values()].at(-1)?.bytes;
      expect(generated).toBeDefined();
      const pdf = await PDFDocument.load(generated!);
      expect(pdf.getPageCount()).toBeGreaterThan(1);
      expect(drawText.mock.calls.some(([line]) => line === "Status in Corely: Reversed")).toBe(
        true
      );
      for (const [line, options] of drawText.mock.calls) {
        expect(options?.y).toBeGreaterThanOrEqual(48);
        expect(options!.font!.widthOfTextAtSize(line, options!.size!)).toBeLessThanOrEqual(
          pdf.getPage(0).getWidth() - 96
        );
      }
    } finally {
      drawText.mockRestore();
    }
  });

  it("discovers and signs an ordinary expense upload using separate expense-workspace and document-tenant scopes", async () => {
    const owner = headers(ownerId, primary);
    const outside = headers(ownerId, secondary);
    const expense = await api()
      .post("/expenses")
      .set(owner)
      .send({
        merchant: "Synthetic manual receipt",
        totalAmountCents: 500,
        currency: "EUR",
        expenseDate: "2026-12-19",
        idempotencyKey: "manual-expense-" + runId,
      })
      .expect(201);
    expect(expense.body.expense.tenantId).toBe(primary);
    const expenseId: string = expense.body.expense.id;
    const upload = await api()
      .post("/documents/upload-base64")
      .set(owner)
      .send({
        filename: "ordinary-receipt.pdf",
        contentType: "application/pdf",
        base64: bytes.toString("base64"),
        purpose: "expense-receipt",
      })
      .expect(201);
    const uploadId: string = upload.body.document.id;
    const fileId: string = upload.body.file.id;
    expect(upload.body.document.tenantId).toBe(tenantId);
    await api()
      .post(`/documents/${uploadId}/link`)
      .set(owner)
      .send({
        entityType: "EXPENSE",
        entityId: expenseId,
      })
      .expect(201);
    const intent = await api()
      .post("/documents/upload-intent")
      .set(owner)
      .send({
        filename: "unfinished-receipt.pdf",
        contentType: "application/pdf",
        sizeBytes: bytes.length,
      })
      .expect(201);
    await api()
      .post(`/documents/${intent.body.document.id}/link`)
      .set(owner)
      .send({ entityType: "EXPENSE", entityId: expenseId })
      .expect(201);
    const sourceId = FINANCE_MANUAL_EXPENSE_PREFIX + expenseId;
    const list = await api()
      .get(base)
      .set(owner)
      .query({ source: "expense", search: "ordinary-receipt.pdf", pageSize: 1 })
      .expect(200);
    expect(list.body.items).toMatchObject([
      { id: sourceId, recordId: expenseId, title: "ordinary-receipt.pdf" },
    ]);
    const endpoint = `${base}/expense/${sourceId}`;
    const detail = await api().get(endpoint).set(owner).expect(200);
    expect(detail.body.files).toMatchObject([{ id: fileId, kind: "original" }]);
    await api().get(`${endpoint}/files/${intent.body.file.id}`).set(owner).expect(404);
    const signed = await api().get(`${endpoint}/files/${fileId}`).set(owner).expect(200);
    expect(signed.body.url).toContain(`tenant/${tenantId}/documents/${uploadId}/files/${fileId}`);
    await api().get(`${endpoint}/files/${fileId}`).set(outside).expect(404);
    const foreign = await api().get(base).set(outside).query({ source: "expense" }).expect(200);
    expect(foreign.body.items).toEqual([]);

    const permissions = vi.spyOn(module.get(GetWorkspacePermissionsUseCase), "execute");
    permissions.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["expenses.read"], denied: ["documents.read"] },
    });
    try {
      await api().get(endpoint).set(owner).expect(403);
      await api().get(`${endpoint}/files/${fileId}`).set(owner).expect(403);
    } finally {
      permissions.mockRestore();
    }
  });

  it("binds a confirmed supporting upload and its replay to the selected expense workspace", async () => {
    const owner = headers(ownerId, primary);
    const otherWorkspace = headers(ownerId, secondary);
    const expense = await api()
      .post("/expenses")
      .set(owner)
      .send({
        merchant: "CLI supporting documents",
        totalAmountCents: 500,
        currency: "EUR",
        expenseDate: "2026-12-19",
        idempotencyKey: "supporting-expense-" + runId,
      })
      .expect(201);
    const expenseId: string = expense.body.expense.id;
    const route = `${base}/expense/${FINANCE_MANUAL_EXPENSE_PREFIX}${expenseId}`;
    const input = {
      fileName: "supporting.pdf",
      contentType: "application/pdf",
      base64: bytes.toString("base64"),
      idempotencyKey: "finance-support-" + runId,
      confirmed: true,
    };
    await api()
      .post(`${route}/supporting-files`)
      .set(owner)
      .send({
        ...input,
        confirmed: false,
      })
      .expect(400);
    await api().post(`${route}/supporting-files`).set(otherWorkspace).send(input).expect(404);
    const [first, replay] = await Promise.all([
      api().post(`${route}/supporting-files`).set(owner).send(input).expect(201),
      api().post(`${route}/supporting-files`).set(owner).send(input).expect(201),
    ]);
    expect(replay.body).toEqual(first.body);
    expect(first.body).toMatchObject({ title: "supporting.pdf", kind: "evidence" });
    expect(first.body).not.toHaveProperty("url");
    const detail = await api().get(route).set(owner).expect(200);
    expect(detail.body.files).toEqual([first.body]);
    await api().get(`${route}/files/${first.body.id}`).set(owner).expect(200);
    await api().get(`${route}/files/${first.body.id}`).set(otherWorkspace).expect(404);
    const query = {
      source: "expense",
      search: "SUPPORTING.PDF",
      from: "2026-12-19",
      to: "2026-12-19",
    };
    const found = await api().get(base).set(owner).query(query).expect(200);
    expect(found.body.items).toMatchObject([
      {
        id: FINANCE_MANUAL_EXPENSE_PREFIX + expenseId,
        recordId: expenseId,
        title: "supporting.pdf",
      },
    ]);
    const outside = await api().get(base).set(otherWorkspace).query(query).expect(200);
    expect(outside.body.items).toEqual([]);
    const permissions = vi.spyOn(module.get(GetWorkspacePermissionsUseCase), "execute");
    permissions.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["expenses.read"], denied: ["documents.read"] },
    });
    try {
      const denied = await api().get(base).set(owner).query(query).expect(200);
      expect(denied.body.items).toEqual([]);
      await api()
        .get(base)
        .set(owner)
        .query({ ...query, cursor: "manual:1" })
        .expect(403);
    } finally {
      permissions.mockRestore();
    }

    await api()
      .post(`${route}/supporting-files`)
      .set(owner)
      .send({ ...input, fileName: "different.pdf" })
      .expect(409);
  });

  it("lists a supplier bill with only native supporting evidence for authorized document readers", async () => {
    const owner = headers(ownerId, primary);
    await api()
      .post(`${base}/supplier/${supportingOnlyBill.id}/supporting-files`)
      .set(owner)
      .send({
        fileName: "supplement_963.pdf",
        contentType: "application/pdf",
        base64: bytes.toString("base64"),
        idempotencyKey: "supporting-only-bill-" + runId,
        confirmed: true,
      })
      .expect(201);
    const query = { source: "supplier", search: "SUPPLEMENT_963" };
    const found = await api().get(base).set(owner).query(query).expect(200);
    expect(found.body.items).toMatchObject([
      { recordId: supportingOnlyBill.id, title: "supplement_963.pdf" },
    ]);
    const literal = await api()
      .get(base)
      .set(owner)
      .query({ ...query, search: "SUPPLEMENT%963" })
      .expect(200);
    expect(literal.body.items).toEqual([]);
    const permissions = vi.spyOn(module.get(GetWorkspacePermissionsUseCase), "execute");
    permissions.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["purchasing.read"], denied: ["documents.read"] },
    });
    try {
      const denied = await api().get(base).set(owner).query(query).expect(200);
      expect(denied.body.items).toEqual([]);
    } finally {
      permissions.mockRestore();
    }
  });

  it.skipIf(!packedBin)(
    "uses the locally packed finance CLI against two PostgreSQL workspaces",
    async () => {
      const crypto = module.get<SsoCryptoPort>(SSO_CRYPTO, { strict: false });
      const registration = module.get(SsoRegistrationService, { strict: false });
      const token = crypto.secret();
      const familyId = randomUUID();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60_000);
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: ownerId },
        select: { passwordHash: true },
      });
      await prisma.ssoCentralSession.create({
        data: {
          id: familyId,
          userId: ownerId,
          environment: registration.environment,
          handleHash: crypto.hash(crypto.secret()),
          credentialHash: createHash("sha256").update(user.passwordHash).digest("hex"),
          createdAt: now,
          idleExpiresAt: expiresAt,
          expiresAt,
          appSessions: {
            create: {
              id: randomUUID(),
              appKey: "cli",
              userId: ownerId,
              environment: registration.environment,
              handleHash: crypto.hash(token),
              idleExpiresAt: expiresAt,
              expiresAt,
            },
          },
        },
      });
      const cli = await packedFinanceCli({
        bin: packedBin!,
        origin: cliOrigin,
        api: await app.getUrl(),
        token,
        proxyKey: cliProxyKey,
        bytes,
      });
      try {
        const owner = headers(ownerId, primary);
        const expenseResponse = await api()
          .post("/expenses")
          .set(owner)
          .send({
            merchant: "Packed CLI expense",
            totalAmountCents: 500,
            currency: "EUR",
            expenseDate: "2026-12-19",
            idempotencyKey: "packed-expense-" + runId,
          })
          .expect(201);
        const expenseId: string = expenseResponse.body.expense.id;
        const expenseTarget = `expense:${FINANCE_MANUAL_EXPENSE_PREFIX}${expenseId}`;
        await prisma.vendorBill.create({
          data: {
            id: bill.id,
            tenantId,
            workspaceId: primary,
            billNumber: bill.billNumber,
            supplierPartyId: bill.supplierPartyId,
            sourceFilename: bill.sourceFilename,
            currency: "EUR",
            status: "APPROVED",
            subtotalCents: 16099,
            taxCents: 0,
            totalCents: 16099,
            dueCents: 16099,
            paidCents: 0,
            billDate: new Date("2026-12-19"),
            dueDate: new Date(now.getTime() - 3 * 24 * 60 * 60_000),
          },
        });

        expect(
          await cli.run(
            "finance",
            "register",
            "list",
            "--source",
            "expense",
            "--workspace",
            primary
          )
        ).toMatchObject({
          ok: true,
          data: { items: expect.arrayContaining([expect.objectContaining({ id: expenseId })]) },
        });
        expect(
          await cli.run(
            "finance",
            "register",
            "list",
            "--source",
            "expense",
            "--workspace",
            secondary
          )
        ).toMatchObject({ ok: true, data: { items: [] } });
        expect(
          await cli.run(
            "finance",
            "register",
            "list",
            "--source",
            "vendor-bill",
            "--overdue",
            "--workspace",
            primary
          )
        ).toMatchObject({
          ok: true,
          data: { items: [expect.objectContaining({ id: bill.id, overdue: true })] },
        });
        await api().get(`${base}/supplier/${bill.id}/history`).set(owner).expect(200);
        expect(
          await cli.run(
            "finance",
            "register",
            "get",
            `vendor-bill:${bill.id}`,
            "--workspace",
            primary
          )
        ).toMatchObject({
          ok: true,
          data: {
            record: { id: bill.id },
            history: {
              source: "supplier",
              review: { history: [] },
              payments: [expect.objectContaining({ method: "BANK_TRANSFER" })],
            },
          },
        });

        expect(
          await cli.run("finance", "inbox", "list", "--source", "expense", "--workspace", primary)
        ).toMatchObject({
          ok: true,
          data: {
            items: expect.arrayContaining([
              expect.objectContaining({ ref: `expense:${expenseId}` }),
            ]),
          },
        });

        const supplierTarget = `supplier:${bill.id}`;
        const source = (await cli.run(
          "finance",
          "documents",
          "show",
          supplierTarget,
          "--workspace",
          primary
        )) as { data: { files: Array<{ id: string }> } };
        expect(source).toMatchObject({
          ok: true,
          data: {
            files: [expect.objectContaining({ title: bill.sourceFilename, kind: "original" })],
          },
        });
        const sourcePath = join(cli.directory, "supplier-original.pdf");
        const originalDownload = [
          "finance",
          "documents",
          "download",
          supplierTarget,
          source.data.files[0].id,
          "--output",
          sourcePath,
          "--workspace",
        ];
        expect(await cli.run(...originalDownload, secondary)).toMatchObject({ ok: false });
        expect(await cli.run(...originalDownload, primary)).toMatchObject({
          ok: true,
          data: { bytes: bytes.length },
        });
        expect(await readFile(sourcePath)).toEqual(bytes);
        console.info(
          "Packed CLI: primary register, secondary isolation, overdue bill, owner history, Inbox and original PDF verified."
        );

        const inputPath = join(cli.directory, "support.pdf");
        await writeFile(inputPath, bytes, { flag: "wx" });
        const upload = [
          "finance",
          "documents",
          "upload",
          expenseTarget,
          inputPath,
          "--upload-key",
          "packed-support",
        ];
        expect(await cli.run(...upload, "--workspace", primary)).toMatchObject({
          ok: false,
          error: { code: "CONFIRMATION_REQUIRED" },
        });
        expect(await cli.run(...upload, "--workspace", secondary, "--yes")).toMatchObject({
          ok: false,
        });
        const stored = (await cli.run(...upload, "--workspace", primary, "--yes")) as {
          ok: boolean;
          data: { file: { id: string } };
        };
        expect(stored).toMatchObject({
          ok: true,
          data: { file: { title: "support.pdf", kind: "evidence" } },
        });
        expect(await cli.run(...upload, "--workspace", primary, "--yes")).toEqual(stored);
        expect(
          await cli.run(
            "finance",
            "documents",
            "list",
            "--source",
            "expense",
            "--q",
            "support.pdf",
            "--workspace",
            primary
          )
        ).toMatchObject({
          ok: true,
          data: { items: [{ recordId: expenseId, title: "support.pdf" }] },
        });

        const output = join(cli.directory, "retrieved.pdf");
        const download = [
          "finance",
          "documents",
          "download",
          expenseTarget,
          stored.data.file.id,
          "--output",
          output,
        ];
        expect(await cli.run(...download, "--workspace", secondary)).toMatchObject({ ok: false });
        expect(await cli.run(...download, "--workspace", primary)).toMatchObject({
          ok: true,
          data: { bytes: bytes.length },
        });
        expect(await readFile(output)).toEqual(bytes);

        const archive = join(cli.directory, "accounting.zip");
        expect(
          await cli.run(
            "finance",
            "register",
            "export",
            bill.id,
            "--workspace",
            primary,
            "--output",
            archive,
            "--idempotency-key",
            "packed-export",
            "--yes"
          )
        ).toMatchObject({ ok: true, data: { skipped: [], file: archive } });
        expect((await readFile(archive)).subarray(0, 2).toString()).toBe("PK");
        console.info(
          "Packed CLI: upload confirmation, exact replay, foreign workspace denial, supporting PDF and accounting ZIP verified."
        );
      } finally {
        await cli.close();
        await prisma.ssoCentralSession.delete({ where: { id: familyId } });
      }
    },
    180_000
  );

  it("uses the reimbursement currency scale for the recorded payment PDF", async () => {
    const claimId = "synthetic-vnd-claim";
    const paymentId = "synthetic-vnd-payment";
    const claims = vi.spyOn(module.get(ExpenseClaimsUseCase), "detail");
    claims.mockResolvedValue(
      mock({
        id: claimId,
        bookkeeping: mock({
          reimbursements: [
            mock({
              id: paymentId,
              currency: "VND",
              amountCents: 125000,
              paidOn: "2026-12-19",
              reference: "synthetic-reference",
              voided: null,
            }),
          ],
        }),
      })
    );
    const generate = vi.spyOn(module.get(FinancePaymentPdf), "generate");
    try {
      await api()
        .post(`${base}/claim/${claimId}/payments/${paymentId}/pdf`)
        .set(headers(ownerId, primary))
        .expect(201);
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ id: paymentId }),
        expect.objectContaining({ amountMinor: 125000, currency: "VND", scale: 0 }),
        ownerId
      );
    } finally {
      generate.mockRestore();
      claims.mockRestore();
    }
  });

  it("reads legacy GCS originals from their saved bucket while writing new originals to S3", async () => {
    const vendor = module.get<VendorBillDocumentsPort>(VENDOR_BILL_DOCUMENTS);
    const expense = module.get<ExpenseReceiptDocumentsPort>(EXPENSE_RECEIPT_DOCUMENTS);
    const scope = { tenantId, workspaceId: primary };
    const legacyBillId = `legacy-supplier-file-${runId}`;
    const legacyReceiptId = `legacy-receipt-file-${runId}`;
    const earlierBill = `tenant/${tenantId}/workspaces/${primary}/bill-originals/${legacyBillId}/previous.pdf`;
    const earlierReceipt = `tenant/${tenantId}/workspaces/${primary}/receipt-originals/${legacyReceiptId}/previous.pdf`;
    const fixtures = [
      { documentId: VENDOR_BILL_DOCUMENT_PREFIX + legacyBillId, objectKey: earlierBill },
      { documentId: EXPENSE_RECEIPT_DOCUMENT_PREFIX + legacyReceiptId, objectKey: earlierReceipt },
    ];
    for (const { documentId, objectKey } of fixtures) {
      await legacyStorage.putObject({ tenantId, objectKey, contentType: "application/pdf", bytes });
      await prisma.document.create({
        data: {
          id: documentId,
          tenantId,
          title: "Previous private original",
          type: "UPLOAD",
          status: "READY",
          files: {
            create: {
              id: `${documentId}-original`,
              tenantId,
              kind: "ORIGINAL",
              storageProvider: "gcs",
              bucket: legacyStorage.bucket(),
              objectKey,
              contentType: "application/pdf",
              sizeBytes: bytes.length,
              isPublic: false,
            },
          },
        },
      });
    }
    const signLegacy = vi.spyOn(legacyStorage, "createSignedDownloadUrl");
    const signActive = vi.spyOn(activeStorage, "createSignedDownloadUrl");
    try {
      const legacyVendor = { ...scope, billId: legacyBillId };
      const legacyReceipt = { ...scope, receiptId: legacyReceiptId };
      await expect(vendor.read(legacyVendor, 1024)).resolves.toMatchObject({ bytes });
      await expect(expense.read(legacyReceipt)).resolves.toEqual(bytes);
      await vendor.downloadUrl(legacyVendor);
      await expense.downloadUrl(legacyReceipt);
      const routingOriginals = module.get<FinanceOriginalsPort>(FINANCE_ORIGINALS);
      const legacySource = { kind: "VENDOR_BILL", id: legacyBillId } as const;
      await expect(routingOriginals.downloadSource(scope, legacySource)).resolves.toMatchObject({
        url: expect.stringContaining(earlierBill),
      });
      await expect(
        routingOriginals.downloadSource({ ...scope, workspaceId: secondary }, legacySource)
      ).resolves.toBeNull();
      expect(signLegacy.mock.calls.map(([args]) => args.objectKey)).toEqual([
        earlierBill,
        earlierReceipt,
        earlierBill,
      ]);
      await vendor.downloadUrl({ ...scope, billId: bill.id });
      expect(signActive.mock.calls[0]?.[0].objectKey).toContain(`/bill-originals/${bill.id}/`);
      expect(
        await prisma.file.findFirst({
          where: { documentId: VENDOR_BILL_DOCUMENT_PREFIX + bill.id, tenantId },
          select: { storageProvider: true, bucket: true },
        })
      ).toEqual({ storageProvider: "s3", bucket: activeStorage.bucket() });
    } finally {
      signActive.mockRestore();
      signLegacy.mockRestore();
    }
  });

  it("rejects private documents and PDF generation for a role without purchasing access", async () => {
    const permissions = vi.spyOn(module.get(GetWorkspacePermissionsUseCase), "execute");
    permissions.mockResolvedValue({
      permissions: { allowAll: false, allowed: ["expenses.read"], denied: ["purchasing.read"] },
    });
    try {
      const actor = headers(ownerId, primary);
      await api().get(base).set(actor).query({ source: "supplier" }).expect(403);
      await api().get(`${base}/supplier/${bill.id}`).set(actor).expect(403);
      await api()
        .post(`${base}/supplier/${bill.id}/payments/${payment.id}/pdf`)
        .set(actor)
        .expect(403);
    } finally {
      permissions.mockRestore();
    }
  });

  it("associates ready originals without a duplicate upload and returns one generated PDF on replay", async () => {
    const evidence = module.get<FinanceEvidenceDocumentsPort>(FINANCE_EVIDENCE_DOCUMENTS);
    const uow = module.get<UnitOfWorkPort>(UNIT_OF_WORK);
    const owner = {
      tenantId,
      workspaceId: primary,
      kind: "VENDOR_BILL_PAYMENT" as const,
      id: payment.id,
    };
    const scope = { ...owner, workspaceId: secondary };
    const documentId = "vendor-bill-private-" + bill.id;
    expect(
      await uow.withinTransaction((tx) => evidence.attachExisting(scope, documentId, tx))
    ).toBe(false);
    expect(
      await uow.withinTransaction((tx) => evidence.attachExisting(owner, documentId, tx))
    ).toBe(true);
    expect(await evidence.list(owner)).toHaveLength(1);
    const path = `${base}/supplier/${bill.id}/payments/${payment.id}/pdf`;
    await api().post(path).set(headers(ownerId, secondary)).expect(404);
    await api().post(path).set(headers(ownerId, primary)).expect(201);
    await api().post(path).set(headers(ownerId, primary)).expect(201);
    const files = await evidence.list(owner);
    expect(files).toHaveLength(2);
    expect(files.find(({ kind }) => kind === "generated")).toMatchObject({
      contentType: "application/pdf",
      revision: 1,
    });
    expect(await evidence.list(scope)).toEqual([]);
  });

  it("cleans a losing or rolled-back staging attempt without deleting an already saved copy", async () => {
    const evidence = module.get<FinanceEvidenceDocumentsPort>(FINANCE_EVIDENCE_DOCUMENTS);
    const uow = module.get<UnitOfWorkPort>(UNIT_OF_WORK);
    const scope = { tenantId, workspaceId: primary };
    const uploadId = "one-logical-evidence-upload";
    const file = { filename: "evidence.pdf", contentType: "application/pdf", bytes };
    const first = await evidence.stage(scope, uploadId, file);
    const replay = await evidence.stage(scope, uploadId, file);
    expect(first.objectKey).not.toBe(replay.objectKey);
    const register = (staged: typeof first) =>
      uow.withinTransaction((tx) => evidence.register(scope, uploadId, staged, tx));
    const [documentId, replayId] = await Promise.all([register(first), register(replay)]);
    expect(replayId).toBe(documentId);
    const saved = await prisma.file.findFirstOrThrow({
      where: { tenantId, documentId },
      select: { objectKey: true },
    });
    const conflict = await evidence.stage(scope, uploadId, {
      ...file,
      bytes: Buffer.from("%PDF-1.7\nDifferent invoice bytes\n%%EOF"),
    });
    await expect(register(conflict)).rejects.toThrow("different file");
    for (const staged of [first, replay, conflict]) {
      await evidence.discardStaged?.(scope, uploadId, staged);
    }
    const survivingAttempts = [first, replay]
      .map(({ objectKey }) => objectKey)
      .filter((key) => activeStorage.objects.has(key));
    expect(survivingAttempts).toEqual([saved.objectKey]);
    expect(activeStorage.objects.has(conflict.objectKey)).toBe(false);
  });

  it("keeps earlier invoice PDF objects linked to their authorized invoice", async () => {
    const issued = new Date(stamp);
    const baseKey = `tenant/${primary}/invoices/${invoice.id}/invoice.pdf`;
    const issuance = { number: invoice.number, issuedAt: issued };
    const getKey = (sha256: string) =>
      invoicePdfObjectKey({ objectKey: baseKey, invoiceId: invoice.id, issuance, sha256 });
    const earlierKey = getKey("1".repeat(64));
    const laterKey = getKey("2".repeat(64));
    const documentId = `synthetic-invoice-pdf-${runId}`;
    const fileId = `synthetic-invoice-pdf-current-${runId}`;
    await prisma.document.create({
      data: {
        id: documentId,
        tenantId: primary,
        type: "INVOICE_PDF",
        status: "PENDING",
        updatedAt: issued,
        files: {
          create: {
            id: fileId,
            tenantId: primary,
            kind: "GENERATED",
            storageProvider: "gcs",
            bucket: storage.bucket(),
            objectKey: earlierKey,
            sizeBytes: bytes.length,
            contentType: "application/pdf",
            sha256: "1".repeat(64),
            isPublic: false,
          },
        },
        links: { create: { tenantId: primary, entityType: "INVOICE", entityId: invoice.id } },
      },
    });
    const publication = module.get<InvoicePdfPublicationPort>(INVOICE_PDF_PUBLICATION);
    expect(
      await publication.publish(
        { tenantId: primary, documentId, invoiceId: invoice.id, fileId, documentUpdatedAt: issued },
        {
          objectKey: laterKey,
          sizeBytes: bytes.length,
          sha256: "2".repeat(64),
        }
      )
    ).toBe(true);
    const actor = headers(ownerId, primary);
    const endpoint = `${base}/invoice/${invoice.id}`;
    const result = await api().get(endpoint).set(actor).expect(200);
    expect(result.body.files).toMatchObject([
      { revision: 2, current: true },
      { revision: 1, current: false },
    ]);
    const older = await api()
      .get(`${endpoint}/files/${result.body.files[1].id}`)
      .set(actor)
      .expect(200);
    expect(older.body.url).toContain(earlierKey);
    const failedAttempt = new Date("2026-12-20T13:00:00.000Z");
    await prisma.document.update({
      where: { id: documentId },
      data: { status: "PENDING", updatedAt: failedAttempt },
    });
    const checkLastGoodVersion = async () => {
      const history = await api().get(endpoint).set(actor).expect(200);
      expect(history.body.files).toMatchObject([
        { revision: 2, current: false },
        { revision: 1, current: false },
      ]);
      const lastGood = await api().get(`${endpoint}/files/${fileId}`).set(actor).expect(200);
      expect(lastGood.body.url).toContain(laterKey);
    };
    await checkLastGoodVersion();
    await publication.fail(
      {
        tenantId: primary,
        documentId,
        invoiceId: invoice.id,
        fileId,
        documentUpdatedAt: failedAttempt,
      },
      "Synthetic render failure"
    );
    expect(await prisma.document.findUnique({ where: { id: documentId } })).toMatchObject({
      status: "FAILED",
    });
    await checkLastGoodVersion();
    const outside = headers(ownerId, secondary);
    const foreign = await api().get(endpoint).set(outside).expect(200);
    expect(foreign.body.files).toEqual([]);
    await api().get(`${endpoint}/files/${result.body.files[1].id}`).set(outside).expect(404);
  });
});
