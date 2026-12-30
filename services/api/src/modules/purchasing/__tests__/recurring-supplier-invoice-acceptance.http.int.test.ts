import { randomUUID } from "node:crypto";
import {
  ListFinanceRegisterOutputSchema,
  PaymentBatchDetailSchema,
  PaymentBatchHandoffPreviewSchema,
  PaymentBatchPreviewSchema,
  PaymentBatchReconciliationSchema,
  SpendSafetyReviewSchema,
  SupplierInvoiceRequestStatusSchema,
  SupplierInvoiceReviewSchema,
  VendorBillReviewSchema,
} from "@corely/contracts";
import { PrismaService } from "@corely/data";
import { EMAIL_SENDER_PORT, type SendEmailRequest } from "@corely/kernel";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import { JwtTokenService } from "../../identity/infrastructure/security/jwt.token-service";
import { GENERATE_RECURRING_PURCHASE_ORDER } from "../application/recurring-purchase-orders";

const database = process.env.RECURRING_SUPPLIER_ACCEPTANCE_DATABASE_URL;
const day = "2026-03-19";
const dueDate = "2026-03-21";
const amountMinor = 13_480;
const schedulePath = "/purchasing/purchase-order-schedules";
const supplierForm = "/public/supplier-invoice-requests";
const batchesPath = "/finance/payment-batches";
const handoffPath = "/finance/payment-batch-handoff";

describe.skipIf(!database)("recurring supplier invoice through native settlement", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sendEmail = vi.fn(async (_email: SendEmailRequest) => ({
    provider: "test",
    providerMessageId: randomUUID(),
  }));

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      target.hostname !== "127.0.0.1" ||
      target.port !== "6959" ||
      target.pathname !== "/corely_944_recurring_test"
    ) {
      throw new Error("Use only the disposable recurring supplier acceptance database");
    }
    vi.stubEnv("DATABASE_URL", database!);
    vi.stubEnv("RESEND_API_KEY", "synthetic-recurring-acceptance-key");
    vi.stubEnv("WEB_BASE_URL", "https://backoffice.example.invalid");
    const { AppModule } = await import("../../../app.module");
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EMAIL_SENDER_PORT)
      .useValue({ sendEmail })
      .overrideProvider(CLOCK_PORT_TOKEN)
      .useValue({ now: () => new Date(`${day}T16:00:00Z`) })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    prisma = app.get(PrismaService);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it("generates one order, receives one linked invoice and settles that payable exactly once", async () => {
    const http = request(app.getHttpServer());
    const { id: tenantId } = await prisma.tenant.create({
      data: { name: "Synthetic recurring supplier acceptance", slug: randomUUID() },
    });
    const { id: legalEntityId } = await prisma.legalEntity.create({
      data: {
        tenantId,
        kind: "COMPANY",
        legalName: "Synthetic buyer",
        countryCode: "DE",
        currency: "EUR",
      },
    });
    const workspace = async (name: string) =>
      (
        await prisma.workspace.create({
          data: { tenantId, legalEntityId, name, onboardingStatus: "DONE" },
        })
      ).id;
    const workspaceId = await workspace("Synthetic regular purchasing");
    const otherWorkspaceId = await workspace("Synthetic unrelated purchasing");
    await prisma.tenantAppInstall.create({
      data: { tenantId, appId: "purchasing", enabled: true, installedVersion: "1.0.0" },
    });
    await prisma.tenantFeatureOverride.create({
      data: { tenantId, featureKey: "app.purchasing.enabled", valueJson: "true" },
    });
    const { id: roleId } = await prisma.role.create({
      data: { tenantId, name: "Synthetic purchasing acceptance role" },
    });
    await prisma.rolePermissionGrant.createMany({
      data: ["purchasing.read", "purchasing.write"].map((permissionKey) => ({
        tenantId,
        roleId,
        permissionKey,
        effect: "ALLOW",
      })),
    });
    async function member(role: "OWNER" | "MEMBER", scopes: string[]) {
      const email = `${randomUUID()}@example.invalid`;
      const { id: userId } = await prisma.user.create({
        data: { email, status: "ACTIVE", passwordHash: "fixture-no-password-login" },
      });
      await prisma.membership.create({ data: { tenantId, userId, roleId } });
      await prisma.workspaceMembership.createMany({
        data: scopes.map((scope) => ({ workspaceId: scope, userId, role })),
      });
      const bearer = new JwtTokenService().generateAccessToken({
        userId,
        tenantId,
        email,
        roleIds: [roleId],
      });
      return {
        userId,
        headers: (scope: string = workspaceId) => ({
          authorization: `Bearer ${bearer}`,
          "x-tenant-id": tenantId,
          "x-workspace-id": scope,
        }),
      };
    }
    const buyer = await member("OWNER", [workspaceId, otherWorkspaceId]);
    const reviewer = await member("MEMBER", [workspaceId]);
    const auth = buyer.headers();
    const outside = buyer.headers(otherWorkspaceId);
    const supplierEmail = `supplier-${randomUUID()}@example.invalid`;
    const financeEmail = `finance-${randomUUID()}@example.invalid`;
    const { id: supplierPartyId } = await prisma.party.create({
      data: {
        tenantId,
        kind: "ORGANIZATION",
        displayName: "Synthetic maintenance supplier",
        roles: { create: { tenantId, role: "SUPPLIER" } },
        contactPoints: {
          create: { tenantId, type: "EMAIL", value: supplierEmail, isPrimary: true },
        },
      },
    });
    const drain = () =>
      http
        .post("/internal/background/outbox/run")
        .set("x-service-token", process.env.WORKER_API_SERVICE_TOKEN ?? "")
        .set("x-worker-key", process.env.INTERNAL_WORKER_KEY ?? "")
        .send({ limit: 50 })
        .expect(201);

    const orderLine = {
      description: "Monthly maintenance",
      quantity: 2,
      expectedUnitPriceMinor: amountMinor / 2,
    };
    const plan = {
      commandId: randomUUID(),
      settings: {
        name: "Monthly maintenance purchasing",
        supplierPartyId,
        startDate: day,
        endDate: day,
        frequency: "MONTHLY",
        timeZone: "UTC",
        dueDays: 2,
        currency: "EUR",
        priceToleranceMinor: 0,
        lines: [orderLine],
        reminder: null,
      },
    };
    await http.post(schedulePath).send(plan).expect(401);
    const { body: schedule } = await http.post(schedulePath).set(auth).send(plan).expect(201);
    expect(schedule).toMatchObject({ id: plan.commandId, nextDate: day, lastOrderId: null });
    await drain();
    const originalJob = await prisma.outboxEvent.findFirstOrThrow({
      where: { tenantId, eventType: GENERATE_RECURRING_PURCHASE_ORDER, status: "SENT" },
    });
    const replayJob = await prisma.outboxEvent.create({
      data: { tenantId, eventType: originalJob.eventType, payloadJson: originalJob.payloadJson },
    });
    await drain();
    expect(
      await prisma.outboxEvent.findUniqueOrThrow({ where: { id: replayJob.id } })
    ).toMatchObject({
      status: "SENT",
    });
    const { body: generated } = await http.get(schedulePath).set(auth).expect(200);
    const orderId: string = generated.schedules[0].lastOrderId;
    expect(orderId).toBeTruthy();
    await http.get(schedulePath).set(outside).expect(200, { schedules: [] });
    expect(await prisma.purchaseOrder.count({ where: { tenantId, workspaceId } })).toBe(1);
    expect(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      workspaceId,
      supplierPartyId,
      status: "DRAFT",
      totalCents: amountMinor,
      orderDate: new Date(day),
      expectedDeliveryDate: new Date(dueDate),
    });

    const orderPath = `/purchasing/purchase-orders/${orderId}`;
    const requestPath = `${orderPath}/invoice-request`;
    await http.get(requestPath).set(outside).expect(404);
    await http.post(`${orderPath}/approve`).set(auth).expect(201);
    await http
      .post(`${requestPath}/send`)
      .set(auth)
      .send({
        recipient: supplierEmail,
        subject: "Synthetic invoice invitation",
        message: "Please submit the invoice for the scheduled maintenance.",
      })
      .expect(201);
    await drain();
    const supplierMessages = sendEmail.mock.calls
      .map(([message]) => message)
      .filter(({ to }) => to.includes(supplierEmail));
    expect(supplierMessages).toHaveLength(1);
    const link = supplierMessages[0].text?.match(/^https?:\/\/[^\s]+$/m)?.[0];
    expect(link).toBeDefined();
    const token = new URL(link!).hash.slice(1);
    const form = SupplierInvoiceReviewSchema.parse(
      (await http.post(`${supplierForm}/review`).send({ token }).expect(201)).body
    );
    expect(form).toMatchObject({
      submitted: false,
      currency: "EUR",
      lineItems: [
        {
          description: orderLine.description,
          quantity: orderLine.quantity,
          unitCostCents: orderLine.expectedUnitPriceMinor,
        },
      ],
    });
    const billNumber = `SYN-${randomUUID()}`;
    const invoice = {
      token,
      billNumber,
      billDate: day,
      dueDate,
      details: {
        legalName: "Synthetic maintenance supplier",
        billingAddress: "1 Example Street, Berlin",
        billingEmail: supplierEmail,
        serviceFrom: day,
        serviceTo: day,
        payment: { method: "OTHER", instructions: "Synthetic offline payment confirmation" },
      },
      lineItems: [
        {
          description: orderLine.description,
          quantity: orderLine.quantity,
          unitCostCents: orderLine.expectedUnitPriceMinor,
        },
      ],
    };
    const submit = () =>
      http.post(`${supplierForm}/submit`).field("invoice", JSON.stringify(invoice)).expect(201);
    const submission = (await submit()).body;
    expect(submission).toEqual({ submitted: true });
    expect((await submit()).body).toEqual(submission);
    const status = SupplierInvoiceRequestStatusSchema.parse(
      (await http.get(requestPath).set(auth).expect(200)).body
    );
    expect(status.request).toMatchObject({ state: "SUBMITTED", vendorBillId: expect.any(String) });
    const billId = status.request!.vendorBillId!;
    const billPath = `/purchasing/vendor-bills/${billId}`;
    expect(await prisma.vendorBill.count({ where: { tenantId, purchaseOrderId: orderId } })).toBe(
      1
    );
    expect(await prisma.vendorBill.findUniqueOrThrow({ where: { id: billId } })).toMatchObject({
      workspaceId,
      purchaseOrderId: orderId,
      billNumber,
      supplierPartyId,
      status: "DRAFT",
      currency: "EUR",
      totalCents: amountMinor,
      dueCents: amountMinor,
      sourceFilename: null,
    });
    await http.post(`${billPath}/approve`).set(auth).expect(409);
    const policy = (
      await http
        .post("/approvals/policies")
        .set(auth)
        .send({
          key: `acceptance-supplier-${randomUUID()}`,
          name: "Synthetic supplier invoice review",
          steps: [{ name: "Verify supplier invoice", assigneeUserId: reviewer.userId }],
        })
        .expect(201)
    ).body;
    await http
      .patch("/purchasing/vendor-bill-review-route")
      .set(auth)
      .send({ policyId: policy.id })
      .expect(200);
    const reviewPath = `${billPath}/review`;
    const reviewDraft = VendorBillReviewSchema.parse(
      (await http.get(reviewPath).set(auth).expect(200)).body
    );
    const submissionReview = VendorBillReviewSchema.parse(
      (
        await http
          .post(reviewPath)
          .set(auth)
          .set("x-idempotency-key", randomUUID())
          .send({ action: "SUBMIT", billRevision: reviewDraft.billRevision })
          .expect(201)
      ).body
    );
    const submittedReview = submissionReview.history.at(-1)!;
    expect(submittedReview).toMatchObject({ action: "SUBMIT", reviewerUserId: reviewer.userId });
    const safetyPath = `${billPath}/spend-safety`;
    const hold = SpendSafetyReviewSchema.parse(
      (await http.get(safetyPath).set(reviewer.headers()).expect(200)).body
    );
    expect(hold).toMatchObject({ status: "HELD", reasons: ["VERIFY_BENEFICIARY"], canClear: true });
    const verification = {
      revision: hold.revision,
      reason: "Synthetic payment instructions confirmed with the supplier",
    };
    await http.post(`${safetyPath}/clear`).set(auth).send(verification).expect(403);
    expect(
      (
        await http
          .post(`${safetyPath}/clear`)
          .set(reviewer.headers())
          .send(verification)
          .expect(201)
      ).body
    ).toMatchObject({ status: "CLEARED", clearance: { actorId: reviewer.userId } });
    const approvedBill = VendorBillReviewSchema.parse(
      (
        await http
          .post(reviewPath)
          .set(reviewer.headers())
          .set("x-idempotency-key", randomUUID())
          .send({
            action: "APPROVE",
            billRevision: submissionReview.billRevision,
            submissionId: submittedReview.submissionId,
          })
          .expect(201)
      ).body
    );
    expect(approvedBill.history.at(-1)).toMatchObject({
      action: "APPROVE",
      userId: reviewer.userId,
    });

    const source = { kind: "BILL", id: billId };
    const proposed = PaymentBatchPreviewSchema.parse(
      (
        await http
          .post(`${batchesPath}/preview`)
          .set(auth)
          .send({ sources: [source] })
          .expect(201)
      ).body
    );
    expect(proposed.lines).toMatchObject([
      { source, state: "READY", amountMinor, currency: "EUR", scale: 2 },
    ]);
    const selection = proposed.lines[0];
    const draft = PaymentBatchDetailSchema.parse(
      (
        await http
          .post(batchesPath)
          .set(auth)
          .set("x-idempotency-key", randomUUID())
          .send({ lines: [{ source, revision: selection.revision }] })
          .expect(201)
      ).body
    );
    const { id: batchId, version } = draft.manifest;
    await http
      .put(`${handoffPath}/settings`)
      .set(auth)
      .send({
        reviewerId: reviewer.userId,
        alternateId: null,
        senderIds: [buyer.userId],
        recipients: [financeEmail],
        language: "en",
        template: "SUMMARY",
        sendingEnabled: true,
        requireOriginals: false,
      })
      .expect(200);
    const handoff = `${handoffPath}/${batchId}`;
    const pending = (
      await http
        .post(`${handoff}/decision`)
        .set(auth)
        .send({ action: "SUBMIT", version })
        .expect(201)
    ).body;
    expect(pending.review).toMatchObject({ status: "PENDING" });
    const reviewed = (
      await http
        .post(`${handoff}/decision`)
        .set(reviewer.headers())
        .send({
          action: "APPROVE",
          version,
          reviewId: pending.review.id,
        })
        .expect(201)
    ).body;
    expect(reviewed.review).toMatchObject({ status: "APPROVED" });
    const preview = PaymentBatchHandoffPreviewSchema.parse(
      (await http.get(`${handoff}/preview`).set(auth).query({ version }).expect(200)).body
    );
    expect(preview).toMatchObject({ canSend: true, recipients: [financeEmail] });
    await http
      .post(`${handoff}/send`)
      .set(auth)
      .set("x-idempotency-key", randomUUID())
      .send({
        version,
        previewRevision: preview.revision,
        confirm: true,
      })
      .expect(201);
    await drain();
    expect((await http.get(handoff).set(auth).expect(200)).body.delivery).toMatchObject({
      status: "DELIVERED",
    });
    await drain();
    expect(
      sendEmail.mock.calls.map(([message]) => message).filter(({ to }) => to.includes(financeEmail))
    ).toHaveLength(1);

    const reconciliation = `${batchesPath}/${batchId}/reconciliation`;
    await http.get(reconciliation).set(outside).expect(404);
    const before = PaymentBatchReconciliationSchema.parse(
      (await http.get(reconciliation).set(auth).expect(200)).body
    );
    expect(before.lines).toMatchObject([
      { source, state: "SENT", outstandingMinor: amountMinor, canConfirm: true },
    ]);
    const key = randomUUID();
    const reference = `SYN-PAY-${randomUUID()}`;
    const confirm = () =>
      http
        .post(reconciliation)
        .set(auth)
        .set("x-idempotency-key", key)
        .send({
          version,
          actions: [
            {
              action: "CONFIRM",
              source,
              revision: before.lines[0].revision,
              amountMinor,
              currency: "EUR",
              date: day,
              reference,
              method: "OTHER",
            },
          ],
        })
        .expect(201);
    expect((await confirm()).body.results).toMatchObject([{ source, outcome: "RECORDED" }]);
    expect((await confirm()).body.results).toMatchObject([{ source, outcome: "REPLAYED" }]);
    const settled = PaymentBatchReconciliationSchema.parse(
      (await http.get(reconciliation).set(auth).expect(200)).body
    );
    expect(settled.lines).toMatchObject([
      {
        source,
        state: "SETTLED",
        settledMinor: amountMinor,
        outstandingMinor: 0,
        canConfirm: false,
      },
    ]);
    expect(await prisma.vendorBill.findUniqueOrThrow({ where: { id: billId } })).toMatchObject({
      purchaseOrderId: orderId,
      status: "PAID",
      paidCents: amountMinor,
      dueCents: 0,
    });
    expect(
      await prisma.billPayment.findMany({ where: { tenantId, vendorBillId: billId } })
    ).toMatchObject([{ amountCents: amountMinor, currency: "EUR", reference }]);
    const register = ListFinanceRegisterOutputSchema.parse(
      (await http.get("/finance-inbox/register").set(auth).query({ q: billNumber }).expect(200))
        .body
    );
    expect(register.items).toMatchObject([
      {
        id: billId,
        source: "VENDOR_BILL",
        paymentStatus: "SETTLED",
        register: { outstandingMinor: 0, paymentReference: reference },
      },
    ]);
  }, 120_000);
});
