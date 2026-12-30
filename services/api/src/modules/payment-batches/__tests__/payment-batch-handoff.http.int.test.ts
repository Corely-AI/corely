import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX } from "@corely/domain";
import {
  CreateVendorBillOutputSchema,
  ListBillPaymentsOutputSchema,
  ListFinanceRegisterOutputSchema,
  PaymentBatchDetailSchema,
  PaymentBatchHandoffViewSchema,
  PaymentBatchPreviewSchema,
  RecordBillPaymentOutputSchema,
  ReverseBillPaymentOutputSchema,
  VendorBillReviewSchema,
} from "@corely/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

const database = process.env.PAYMENT_HANDOFF_TEST_DATABASE_URL;
const api = process.env.PAYMENT_HANDOFF_TEST_API_URL;
const storagePrefix = process.env.PAYMENT_HANDOFF_TEST_STORAGE_KEY_PREFIX;

describe.skipIf(!database || !api)("native Finance handoff on the packaged local API", () => {
  let prisma: PrismaService;
  beforeAll(async () => {
    const db = new URL(database!);
    const endpoint = new URL(api!);
    if (
      db.hostname !== "127.0.0.1" ||
      db.pathname !== "/corely_952_test" ||
      endpoint.origin !== "http://127.0.0.1:3952"
    ) {
      throw new Error("Use only the disposable local #952 Docker stack");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => prisma?.$disconnect());

  it.each([
    { name: "Synthetic maintenance", language: "en", reviewerIsOwner: true },
    { name: "Synthetic cleaning", language: "de", reviewerIsOwner: false },
  ])("settles a supplier bill without mail in $name", async (scenario) => {
    const http = request(api!);
    await http.get("/finance/payment-batch-handoff/settings").expect(401);
    const id = randomUUID();
    const tenant = await prisma.tenant.create({ data: { name: "Synthetic handoff", slug: id } });
    const tenantId = tenant.id;
    const entity = await prisma.legalEntity.create({
      data: {
        tenantId,
        kind: "COMPANY",
        legalName: "Synthetic handoff",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    const workspace = await prisma.workspace.create({
      data: {
        tenantId,
        legalEntityId: entity.id,
        name: scenario.name,
        onboardingStatus: "DONE",
      },
    });
    const workspaceId = workspace.id;
    const apps = ["purchasing", "expenses", "people"];
    await prisma.tenantAppInstall.createMany({
      data: apps.map((appId) => ({ tenantId, appId, enabled: true, installedVersion: "1.0.0" })),
    });
    await prisma.tenantFeatureOverride.createMany({
      data: apps.map((appId) => ({
        tenantId,
        featureKey: `app.${appId}.enabled`,
        valueJson: "true",
      })),
    });
    async function member(workspaceRole: "OWNER" | "MEMBER") {
      const { id: userId } = await prisma.user.create({
        data: {
          status: "ACTIVE",
          email: `${randomUUID()}@example.invalid`,
          passwordHash: "fixture-no-password-login",
        },
      });
      const { id: roleId } = await prisma.role.create({
        data: { tenantId, name: `Synthetic member ${userId}` },
      });
      await prisma.membership.create({ data: { tenantId, userId, roleId } });
      await prisma.workspaceMembership.create({
        data: { workspaceId, userId, role: workspaceRole },
      });
      await prisma.rolePermissionGrant.createMany({
        data: ["purchasing.read", "purchasing.write", "expenses.claims.bookkeeping"].map(
          (permissionKey) => ({
            tenantId,
            roleId,
            permissionKey,
            effect: "ALLOW",
          })
        ),
      });
      return {
        userId,
        headers: { "x-tenant-id": tenantId, "x-workspace-id": workspaceId, "x-user-id": userId },
      };
    }
    const buyer = await member("OWNER");
    const reviewer = await member("MEMBER");
    const finance = await member("MEMBER");
    const claimant = await member("MEMBER");
    const settings = "/finance/payment-batch-handoff/settings";
    const empty = await http.get(settings).set(buyer.headers).expect(200);
    expect(empty.body).toEqual({ settings: null });
    await http.get(settings).set(reviewer.headers).expect(403);
    const configure = (senderIds: string[]) =>
      http
        .put(settings)
        .set(buyer.headers)
        .send({
          reviewerId: scenario.reviewerIsOwner ? buyer.userId : reviewer.userId,
          alternateId: scenario.reviewerIsOwner ? reviewer.userId : buyer.userId,
          senderIds,
          recipients: [],
          language: scenario.language,
          template: "SUMMARY",
          sendingEnabled: false,
          requireOriginals: false,
        })
        .expect(200);
    await configure([claimant.userId]);
    const supplier = await prisma.party.create({
      data: {
        tenantId,
        kind: "ORGANIZATION",
        displayName: scenario.name + " supplier",
        roles: { create: { tenantId, role: "SUPPLIER" } },
      },
    });
    const { id: policyId } = (
      await http
        .post("/approvals/policies")
        .set(buyer.headers)
        .send({
          key: "synthetic-bill-review-" + id,
          name: scenario.name + " review",
          steps: [{ name: "Review", assigneeUserId: reviewer.userId }],
        })
        .expect(201)
    ).body;
    await http
      .patch("/purchasing/vendor-bill-review-route")
      .set(buyer.headers)
      .send({ policyId })
      .expect(200);
    const bill = CreateVendorBillOutputSchema.parse(
      (
        await http
          .post("/purchasing/vendor-bills")
          .set(buyer.headers)
          .set("x-idempotency-key", randomUUID())
          .send({
            supplierPartyId: supplier.id,
            billNumber: "SYN-HANDOFF",
            billDate: "2026-03-19",
            dueDate: "2026-03-31",
            currency: "EUR",
            lineItems: [{ description: scenario.name, quantity: 1, unitCostCents: 5000 }],
          })
          .expect(201)
      ).body
    ).vendorBill;
    expect(bill.status).toBe("DRAFT");
    const billPath = "/purchasing/vendor-bills/" + bill.id;
    const reviewPath = billPath + "/review";
    const billReview = VendorBillReviewSchema.parse(
      (await http.get(reviewPath).set(buyer.headers).expect(200)).body
    );
    const submission = VendorBillReviewSchema.parse(
      (
        await http
          .post(reviewPath)
          .set(buyer.headers)
          .set("x-idempotency-key", randomUUID())
          .send({ action: "SUBMIT", billRevision: billReview.billRevision })
          .expect(201)
      ).body
    );
    await http
      .post(reviewPath)
      .set(reviewer.headers)
      .set("x-idempotency-key", randomUUID())
      .send({
        action: "APPROVE",
        billRevision: submission.billRevision,
        submissionId: submission.history.at(-1)?.submissionId,
      })
      .expect(201);
    const claimId = randomUUID();
    const today = new Date("2026-03-19T13:00:00Z").toISOString();
    const originalReceipt = {
      id: randomUUID(),
      name: "synthetic-receipt.pdf",
      mediaType: "application/pdf",
      size: 150,
      sha256: "a".repeat(64),
      addedAt: today,
    };
    const facts = {
      merchant: "Synthetic restaurant",
      expenseDate: "2026-03-19",
      amountCents: 3200,
      currency: "EUR",
      category: "meals",
      purpose: "Synthetic meeting",
      allocation: [],
      missingReceiptReason: "Synthetic test",
    };
    await prisma.extKv.create({
      data: {
        tenantId,
        moduleId: "expenses.claims",
        scope: `workspace:${workspaceId}:records`,
        key: claimId,
        value: {
          id: claimId,
          claimantUserId: claimant.userId,
          staffId: "synthetic-staff",
          employeeName: "Synthetic claimant",
          status: "APPROVED",
          version: 3,
          draft: { ...facts, paidPersonally: true },
          receipts: [originalReceipt],
          submissions: [
            {
              number: 1,
              version: 2,
              submittedAt: today,
              facts,
              allocationLabels: [],
              receipts: [originalReceipt],
            },
          ],
          approval: { policyId: "synthetic-policy", reviewerUserId: buyer.userId },
          history: [{ action: "APPROVE", version: 3, at: today, note: null }],
          reimbursements: [],
          exportedLines: [],
          createdAt: today,
          updatedAt: today,
        },
      },
    });
    const sources = [
      { kind: "BILL", id: bill.id },
      { kind: "CLAIM", id: claimId },
    ];
    const preview = async () =>
      PaymentBatchPreviewSchema.parse(
        (
          await http
            .post("/finance/payment-batches/preview")
            .set(buyer.headers)
            .send({ sources })
            .expect(201)
        ).body
      );
    expect((await preview()).lines[1]).toMatchObject({
      state: "HELD",
      spendReasons: ["MISSING_EVIDENCE"],
    });
    const receiptOwner = `claim-${claimId}-${originalReceipt.id}`;
    const objectKey = [
      storagePrefix,
      `tenant/${tenantId}/workspaces/${workspaceId}/receipt-originals/${receiptOwner}/${originalReceipt.sha256}`,
    ]
      .filter(Boolean)
      .join("/");
    const registered = await prisma.document.create({
      data: {
        id: EXPENSE_RECEIPT_DOCUMENT_PREFIX + receiptOwner,
        tenantId,
        type: "UPLOAD",
        status: "PENDING",
        title: originalReceipt.name,
        files: {
          create: {
            tenantId,
            kind: "ORIGINAL",
            storageProvider: "gcs",
            bucket: "synthetic-receipts",
            objectKey,
            isPublic: false,
            contentType: originalReceipt.mediaType,
            sizeBytes: originalReceipt.size,
            sha256: originalReceipt.sha256,
          },
        },
      },
    });
    const setReceiptStatus = (status: "PENDING" | "READY") =>
      prisma.document.update({ where: { id: registered.id }, data: { status } });
    expect((await preview()).lines[1].state).toBe("HELD");
    await setReceiptStatus("READY");
    const { lines } = await preview();
    expect(lines.map(({ state }) => state)).toEqual(["READY", "READY"]);
    const saved = await http
      .post("/finance/payment-batches")
      .set(buyer.headers)
      .set("x-idempotency-key", randomUUID())
      .send({ lines: lines.map(({ source, revision }) => ({ source, revision })) })
      .expect(201);
    const { manifest } = PaymentBatchDetailSchema.parse(saved.body);
    const handoff = `/finance/payment-batch-handoff/${manifest.id}`;
    const command = (actor: { headers: Record<string, string> }, action: string, fields = {}) =>
      http
        .post(`${handoff}/decision`)
        .set(actor.headers)
        .send({ action, version: manifest.version, ...fields });
    const initial = PaymentBatchHandoffViewSchema.parse(
      (await command(buyer, "SUBMIT").expect(201)).body
    );
    const oldReviewId = initial.review?.id;
    expect(oldReviewId).toBeDefined();
    await command(buyer, "APPROVE", { reviewId: oldReviewId }).expect(403);
    await command(reviewer, "RETURN", {
      reviewId: oldReviewId,
      reason: "Check the payment advice",
    }).expect(201);
    const reopened = PaymentBatchHandoffViewSchema.parse(
      (await command(buyer, "SUBMIT").expect(201)).body
    );
    const reviewId = reopened.review?.id;
    expect(reviewId).not.toBe(oldReviewId);
    await command(reviewer, "APPROVE", { reviewId: oldReviewId }).expect(409);
    await command(reviewer, "APPROVE", { reviewId }).expect(409);
    const pending = PaymentBatchHandoffViewSchema.parse(
      (await http.get(handoff).set(reviewer.headers).expect(200)).body
    );
    expect(pending.review).toMatchObject({ id: reviewId, status: "PENDING" });
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId, eventType: "notifications.intent", correlationId: manifest.id },
      })
    ).toBe(0);
    const partial = PaymentBatchDetailSchema.parse(
      (await http.get(`/finance/payment-batches/${manifest.id}`).set(claimant.headers).expect(200))
        .body
    );
    expect(partial.lines.find(({ source }) => source.id === claimId)).toMatchObject({
      holdReason: "SOURCE_UNAVAILABLE",
      payee: null,
      amountMinor: null,
    });
    await configure([finance.userId, claimant.userId]);
    await command(reviewer, "APPROVE", { reviewId }).expect(201);
    await command(reviewer, "APPROVE", { reviewId }).expect(201);
    const view = await http.get(handoff).set(finance.headers).expect(200);
    expect(PaymentBatchHandoffViewSchema.parse(view.body)).toMatchObject({
      review: { status: "APPROVED" },
      delivery: null,
      canPreview: true,
    });
    const previewDelivery = (status: number) =>
      http
        .get(`${handoff}/preview`)
        .set(finance.headers)
        .query({ version: manifest.version })
        .expect(status);
    const deliveryPreview = await previewDelivery(200);
    expect(deliveryPreview.body).toMatchObject({ recipients: [], canSend: false });
    const claimSource = { kind: "CLAIM", id: claimId };
    expect(deliveryPreview.body.evidence).toContainEqual(
      expect.objectContaining({ source: claimSource, available: true })
    );
    await setReceiptStatus("PENDING");
    await previewDelivery(409);
    await setReceiptStatus("READY");
    expect((await previewDelivery(200)).body.evidence).toContainEqual(
      expect.objectContaining({ source: claimSource, available: true })
    );
    await http.get(handoff).set(claimant.headers).expect(403);
    await http
      .get(`${handoff}/preview`)
      .set(claimant.headers)
      .query({ version: manifest.version })
      .expect(409);
    const notifications = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: "notifications.intent", correlationId: manifest.id },
    });
    expect(notifications).toHaveLength(1);
    expect(JSON.parse(notifications[0].payloadJson)).toMatchObject({
      recipientUserIds: [finance.userId],
      resource: {
        url: `/finance/payment-batches/${manifest.id}/handoff?version=${manifest.version}`,
      },
    });
    await http
      .post(`/finance/payment-batches/${manifest.id}/reopen`)
      .set(buyer.headers)
      .set("x-idempotency-key", randomUUID())
      .send({ version: manifest.version })
      .expect(201);
    const historical = await http
      .get(handoff)
      .set(finance.headers)
      .query({ version: manifest.version })
      .expect(200);
    expect(PaymentBatchHandoffViewSchema.parse(historical.body)).toMatchObject({
      review: { id: reviewId, version: manifest.version, status: "APPROVED" },
      canSubmit: false,
      canDecide: false,
      canWithdraw: false,
      canPreview: false,
    });
    const latest = await http.get(handoff).set(finance.headers).expect(200);
    expect(PaymentBatchHandoffViewSchema.parse(latest.body)).toMatchObject({ review: null });
    const balance = async () => {
      const { items } = ListFinanceRegisterOutputSchema.parse(
        (await http.get("/finance-inbox/register").set(finance.headers).expect(200)).body
      );
      return items.find((item) => item.source === "VENDOR_BILL" && item.id === bill.id)
        ?.outstandingMinor;
    };
    expect(await balance()).toBe(5000);
    const paymentPath = billPath + "/payments";
    const record = (amountCents: number, reference: string, key: string) =>
      http
        .post(paymentPath)
        .set(finance.headers)
        .set("x-idempotency-key", key)
        .send({
          amountCents,
          currency: "EUR",
          paymentDate: "2026-03-31",
          method: "OTHER",
          reference,
          confirmedExternally: true,
        })
        .expect(201);
    const firstKey = randomUUID();
    const partialPayment = await record(2000, "SYN-PARTIAL", firstKey);
    expect(RecordBillPaymentOutputSchema.parse(partialPayment.body).vendorBill).toMatchObject({
      status: "PARTIALLY_PAID",
      totals: { dueCents: 3000, paidCents: 2000 },
    });
    await record(2000, "SYN-PARTIAL", firstKey);
    expect(await balance()).toBe(3000);
    const finalPayment = await record(3000, "SYN-FINAL", randomUUID());
    expect(RecordBillPaymentOutputSchema.parse(finalPayment.body).vendorBill).toMatchObject({
      status: "PAID",
      totals: { dueCents: 0, paidCents: 5000 },
    });
    expect(await balance()).toBe(0);
    const history = await http.get(paymentPath).set(finance.headers).expect(200);
    const { payments } = ListBillPaymentsOutputSchema.parse(history.body);
    expect(payments).toHaveLength(2);
    const closing = payments.find(({ reference }) => reference === "SYN-FINAL");
    expect(closing).toBeDefined();
    const reversed = await http
      .post(paymentPath + "/" + closing!.id + "/reverse")
      .set(finance.headers)
      .set("x-idempotency-key", randomUUID())
      .send({ reason: "Synthetic correction" })
      .expect(201);
    expect(ReverseBillPaymentOutputSchema.parse(reversed.body).vendorBill).toMatchObject({
      totals: { dueCents: 3000, paidCents: 2000 },
    });
    expect(await balance()).toBe(3000);
  });
});
