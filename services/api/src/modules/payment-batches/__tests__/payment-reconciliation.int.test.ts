import { randomUUID } from "node:crypto";
import {
  ForbiddenException,
  type ExecutionContext,
  type INestApplication,
  UnauthorizedException,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PrismaUnitOfWork } from "@corely/data";
import { NoopLogger, parseLocalDate } from "@corely/kernel";
import { FinanceDocumentFileSchema, type PaymentReconciliationAction } from "@corely/contracts";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mock, mockDeep } from "vitest-mock-extended";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import type { ContextAwareRequest } from "../../../shared/request-context";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";
import type { FinanceEvidenceDocumentsPort, FinanceEvidenceOwner } from "../../documents/public";
import {
  claimDatabase,
  claimDraft,
  claimReviewSettings,
  createClaimFixture,
  pngBytes,
  type ClaimFixture,
} from "../../expenses/__tests__/claims/claim-fixture";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { getSsoSessionPrincipal } from "../../identity/adapters/http/sso-session-principal";
import { SsoSessionService } from "../../identity/application/services/sso-session.service";
import { SsoHttpSecurity } from "../../identity/adapters/http/sso-http-security";
import type { SsoRegistrationService } from "../../identity/application/services/sso-registration.service";
import type { SsoCryptoPort } from "../../identity/application/ports/sso-crypto.port";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { WorkspaceExperienceResolverService } from "../../platform/public/workspace-experience";
import {
  PurchasingApplication,
  VendorBillReviewService,
} from "../../purchasing/payment-reconciliation.public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import { RecordBillPaymentUseCase } from "../../purchasing/application/use-cases/record-bill-payment.usecase";
import { ReverseBillPaymentUseCase } from "../../purchasing/application/use-cases/reverse-bill-payment.usecase";
import type { PaymentDeps } from "../../purchasing/application/use-cases/purchasing-payment.deps";
import { VendorBillAggregate } from "../../purchasing/domain/vendor-bill.aggregate";
import { PrismaBillPaymentRepository } from "../../purchasing/infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { PrismaVendorBillRepository } from "../../purchasing/infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { VendorBillReviewStoreAdapter } from "../../purchasing/infrastructure/adapters/vendor-bill-review-store.adapter";
import { SpendSafetyService } from "../../spend-safety/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PaymentBatchService } from "../application/payment-batch.service";
import { ExtPaymentBatchStore } from "../infrastructure/ext-payment-batch.store";
import { CliPaymentBatchController } from "../adapters/http/cli-payment-batch.controller";
import {
  CLI_PAYMENT_HANDOFF_READER,
  type CliPaymentHandoffReader,
} from "../application/cli-payment-handoff-reader.token";
import { PaymentReconciliationController } from "../reconciliation/payment-reconciliation.controller";
import { PaymentReconciliationService } from "../reconciliation/payment-reconciliation.service";
import { PaymentBatchHandoffDeliveredHandler } from "../reconciliation/payment-batch-handoff-delivered.handler";
import { PaymentReconciliationStore } from "../infrastructure/payment-reconciliation.store";

const date = "2026-12-10";
const supplierId = randomUUID();
const outsider = "outside-role";
const cliHandle = "a".repeat(43);
const proxyKey = "synthetic-trusted-finance-cli-ingress";
const cliOrigin = "https://app.corely.one";

function confirmation(
  source: PaymentReconciliationAction["source"],
  revision: string,
  amountMinor: number,
  currency = "EUR",
  reference = randomUUID()
): Extract<PaymentReconciliationAction, { action: "CONFIRM" }> {
  return { action: "CONFIRM", source, revision, date, reference, amountMinor, currency };
}

describe.skipIf(!claimDatabase)("payment reconciliation with real PostgreSQL owners", () => {
  let f: ClaimFixture;
  let actor: PaymentBatchActor;
  let other: PaymentBatchActor;
  let bills: PrismaVendorBillRepository;
  let app: INestApplication;
  let service: PaymentReconciliationService;
  let nativeOnly: PaymentReconciliationService;
  let rejectAttachment: boolean;
  let evidenceSteps: string[];
  let batchService: PaymentBatchService;
  let delivery: PaymentBatchHandoffDeliveredHandler;
  let record: RecordBillPaymentUseCase;
  let handoff: ReturnType<typeof mock<CliPaymentHandoffReader>>;

  beforeEach(async () => {
    f = await createClaimFixture();
    actor = { tenantId: f.tenantId, workspaceId: f.workspaceId, userId: "bea" };
    other = { ...actor, workspaceId: `workspace-${randomUUID()}` };
    const permissions = mock<GetWorkspacePermissionsUseCase>();
    permissions.execute.mockImplementation(async ({ userId, workspaceId }) => ({
      permissions: {
        allowAll: userId === "bea" && workspaceId === actor.workspaceId,
        allowed: [],
        denied: [],
      },
    }));
    const entitlement = mock<TenantEntitlementService>();
    entitlement.isAppEnabled.mockResolvedValue(true);
    const experience = mock<WorkspaceExperienceResolverService>();
    experience.resolve.mockImplementation(
      async ({ workspaceId }) =>
        ({
          capabilities: { "purchasing.purchaseOrders": workspaceId === actor.workspaceId },
        }) as Awaited<ReturnType<WorkspaceExperienceResolverService["resolve"]>>
    );
    const supplier = {
      getSupplierNames: async () => new Map([[supplierId, "Example supplier"]]),
      getSupplierById: vi.fn(async () => ({
        id: supplierId,
        tenantId: f.tenantId,
        kind: "ORGANIZATION" as const,
        displayName: "Example supplier",
        lifecycleStatus: "ACTIVE" as const,
        roles: ["SUPPLIER" as const],
        vatId: null,
        notes: null,
        tags: [],
        archivedAt: null,
        createdAt: f.clock.now().toISOString(),
        updatedAt: f.clock.now().toISOString(),
      })),
    };
    const tx = new PrismaUnitOfWork(f.prisma);
    const idem = new PrismaIdempotencyStorageAdapter(f.prisma);
    const safety = mock<SpendSafetyService>();
    const clear = {
      status: "CLEAR" as const,
      reasons: [],
      matches: [],
      revision: "synthetic",
      clearance: null,
    };
    safety.inspect.mockImplementation(async (source) => ({ ...clear, source }));
    safety.inspectLocked.mockImplementation(async (source) => ({ ...clear, source }));
    safety.assertClear.mockResolvedValue();
    bills = new PrismaVendorBillRepository(f.prisma);
    const billSource = new VendorBillPaymentSource(
      bills,
      supplier,
      permissions,
      entitlement,
      experience
    );
    const claimSource = new ClaimPaymentSource(f.repo, f.access, {
      hasRegisteredOriginal: async () => false,
    });
    const deps = Object.assign(mock<PaymentDeps>(), {
      logger: new NoopLogger(),
      billRepo: bills,
      paymentRepo: new PrismaBillPaymentRepository(f.prisma),
      idempotency: idem,
      unitOfWork: tx,
      idGenerator: { newId: randomUUID },
      audit: f.audit,
      outbox: f.outbox,
      clock: f.clock,
      safety,
      accounting: mockDeep<PaymentDeps["accounting"]>(),
    });
    record = new RecordBillPaymentUseCase(deps);
    const owner = Object.assign(mock<PurchasingApplication>(), {
      recordBillPayment: record,
      reverseBillPayment: new ReverseBillPaymentUseCase(deps),
    });
    const reviews = new VendorBillReviewService({
      bills,
      suppliers: supplier,
      store: new VendorBillReviewStoreAdapter(f.kv),
      policies: f.policies,
      permissions,
      idempotency: idem,
      unitOfWork: tx,
      audit: f.audit,
      outbox: f.outbox,
      clock: f.clock,
      safety,
      topUps: {
        assertForApproval: async () => {},
        reserveApprovedBillNumber: async () => {},
      },
    });
    batchService = new PaymentBatchService(
      new ExtPaymentBatchStore(f.kv, f.prisma),
      safety,
      { BILL: billSource, CLAIM: claimSource },
      tx,
      idem,
      f.clock,
      f.audit,
      f.outbox
    );
    const progress = new PaymentReconciliationStore(f.kv, f.prisma);
    rejectAttachment = false;
    evidenceSteps = [];
    const fileKey = (owner: FinanceEvidenceOwner) => ({
      tenantId: owner.tenantId,
      moduleId: "test.payment-evidence",
      scope: owner.workspaceId,
      key: `${owner.kind}:${owner.id}`,
    });
    const documents: FinanceEvidenceDocumentsPort = {
      async stage(scope, id, { filename, contentType, bytes }) {
        evidenceSteps.push("stage");
        return {
          filename,
          contentType,
          sizeBytes: bytes.length,
          objectKey: `${scope.workspaceId}/${id}`,
        };
      },
      async discardStaged(scope, id, staged) {
        const registered = await f.kv.get({
          tenantId: scope.tenantId,
          moduleId: "test.payment-evidence",
          scope: scope.workspaceId,
          key: id,
        });
        evidenceSteps.push(
          staged.objectKey === `${scope.workspaceId}/${id}`
            ? `discard:${registered ? "committed" : "rolled back"}`
            : "discard:wrong attempt"
        );
        throw new Error("Synthetic cleanup failure");
      },
      async register(scope, id, { filename }, tx) {
        evidenceSteps.push("register");
        await f.kv.set(
          {
            tenantId: scope.tenantId,
            moduleId: "test.payment-evidence",
            scope: scope.workspaceId,
            key: id,
            value: { filename },
          },
          tx
        );
        return id;
      },
      async attachExisting(owner, id, tx) {
        evidenceSteps.push("attach");
        if (rejectAttachment) {
          return false;
        }
        const found = await f.kv.get({ ...fileKey(owner), key: id }, tx);
        if (!found) {
          return false;
        }
        await f.kv.set(
          {
            ...fileKey(owner),
            value: {
              id,
              title: "Synthetic confirmation.pdf",
              contentType: "application/pdf",
              sizeBytes: 32,
              kind: "evidence",
              recordedAt: f.clock.now().toISOString(),
              revision: 1,
              current: true,
            },
          },
          tx
        );
        return true;
      },
      async list(owner) {
        const file = await f.kv.get(fileKey(owner));
        return file ? [FinanceDocumentFileSchema.parse(file.value)] : [];
      },
      async downloadUrl(owner, id) {
        return (await this.list(owner)).some((file) => file.id === id)
          ? { url: "https://example.invalid/synthetic-payment-proof" }
          : null;
      },
    };
    const buildService = (evidence?: FinanceEvidenceDocumentsPort) =>
      new PaymentReconciliationService(
        batchService,
        progress,
        billSource,
        claimSource,
        owner,
        reviews,
        f.payments,
        safety,
        tx,
        idem,
        f.audit,
        f.outbox,
        f.clock,
        { read: async () => "MATCHED" },
        evidence
      );
    nativeOnly = buildService();
    service = buildService(documents);
    delivery = new PaymentBatchHandoffDeliveredHandler(progress, tx);
    const registrations = mock<SsoRegistrationService>({ loginOrigin: cliOrigin, proxyKey });
    const crypto = mock<SsoCryptoPort>();
    crypto.equal.mockImplementation((left, right) => left === right);
    const sessions = mock<SsoSessionService>();
    handoff = mock<CliPaymentHandoffReader>();
    handoff.read.mockResolvedValue(null);
    sessions.authenticateCli.mockImplementation(async (handle) => {
      if (handle !== cliHandle) {
        throw new UnauthorizedException();
      }
      return actor.userId;
    });
    sessions.principal.mockImplementation(async (userId, tenantId, workspaceId) => {
      if (
        tenantId !== actor.tenantId ||
        ![actor.workspaceId, other.workspaceId].includes(workspaceId)
      ) {
        throw new ForbiddenException("No workspace access");
      }
      return { userId, tenantId, workspaceId };
    });
    const module = await Test.createTestingModule({
      controllers: [PaymentReconciliationController, CliPaymentBatchController],
      providers: [
        { provide: PaymentReconciliationService, useValue: service },
        { provide: PaymentBatchService, useValue: batchService },
        { provide: CLI_PAYMENT_HANDOFF_READER, useValue: handoff },
        { provide: SsoSessionService, useValue: sessions },
        { provide: SsoHttpSecurity, useValue: new SsoHttpSecurity(registrations, crypto) },
        {
          provide: AuthorizeWorkspaceUseCase,
          useValue: {
            execute: async ({ workspaceId }: { workspaceId: string }) => {
              if (![actor.workspaceId, other.workspaceId].includes(workspaceId)) {
                throw new ForbiddenException("No workspace access");
              }
            },
          },
        },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<ContextAwareRequest>();
          const cli = getSsoSessionPrincipal(req);
          if (cli) {
            req.user = cli;
            return true;
          }
          const user = req.headers["x-test-user"];
          const scope = req.headers["x-workspace-id"];
          if (typeof user !== "string") {
            throw new UnauthorizedException();
          }
          if (typeof scope !== "string") {
            throw new ForbiddenException();
          }
          req.user = { tenantId: f.tenantId, userId: user };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    if (f) {
      await f.prisma.billPayment.deleteMany({ where: { tenantId: f.tenantId } });
      await f.prisma.vendorBill.deleteMany({ where: { tenantId: f.tenantId } });
      await f.prisma.idempotencyKey.deleteMany({ where: { tenantId: f.tenantId } });
      await f.close();
    }
  });

  async function createBill() {
    const bill = VendorBillAggregate.createDraft({
      ...actor,
      id: randomUUID(),
      supplierPartyId: supplierId,
      currency: "EUR",
      billNumber: `TEST-${randomUUID()}`,
      internalBillRef: null,
      billDate: parseLocalDate(date),
      dueDate: parseLocalDate(date),
      lineItems: [
        { id: randomUUID(), description: "Synthetic purchase", quantity: 1, unitCostCents: 5000 },
      ],
      now: f.clock.now(),
    });
    bill.approve(f.clock.now(), f.clock.now());
    await bills.create(actor.tenantId, bill);
    return { kind: "BILL" as const, id: bill.id };
  }

  async function batch(sources: PaymentReconciliationAction["source"][], scope = actor) {
    const preview = await batchService.preview(sources, undefined, scope);
    const selections = preview.lines.map(({ source, revision }) => {
      if (!revision) {
        throw new Error("Synthetic source unavailable");
      }
      return { source, revision };
    });
    return (await batchService.create(selections, randomUUID(), scope)).manifest;
  }

  const supportingFile = {
    fileName: "Synthetic confirmation.pdf",
    contentType: "application/pdf" as const,
    base64: Buffer.from("%PDF-1.7\nSynthetic proof\n%%EOF\n").toString("base64"),
  };

  it("keeps manual confirmation available without Documents and never drops submitted proof", async () => {
    const source = await createBill();
    const draft = await batch([source]);
    const detail = await nativeOnly.get(draft.id, actor);
    expect(detail.evidenceDocumentsAvailable).toBe(false);
    const proof = {
      ...confirmation(source, detail.lines[0].revision, 1200),
      action: "CONFIRM" as const,
      method: "CARD" as const,
      note: "Synthetic card confirmation",
    };
    const unavailable = await nativeOnly.reconcile(
      draft.id,
      { version: draft.version, actions: [{ ...proof, supportingFile }] },
      "manual-proof",
      actor
    );
    expect(unavailable.results[0]).toMatchObject({
      outcome: "REJECTED",
      error: expect.stringContaining("unavailable"),
    });
    expect((await nativeOnly.get(draft.id, actor)).lines[0]).toMatchObject({
      state: "OPEN",
      outstandingMinor: 5000,
      evidence: [],
    });
    const recorded = await nativeOnly.reconcile(
      draft.id,
      { version: draft.version, actions: [proof] },
      "manual-proof",
      actor
    );
    expect(recorded.results[0].outcome).toBe("RECORDED");
    expect((await nativeOnly.get(draft.id, actor)).lines[0]).toMatchObject({
      outstandingMinor: 3800,
      state: "PARTIAL",
      evidence: [
        {
          method: "CARD",
          note: proof.note,
          reference: proof.reference,
          recordedAt: f.clock.now().toISOString(),
          recordedByUserId: actor.userId,
        },
      ],
    });
  });

  it("links private proof atomically to the reimbursing owner and authorizes downloads by its immutable evidence ID", async () => {
    const approved = await f.approve(await f.submitted("anna", { amountCents: 5000 }));
    const source = { kind: "CLAIM" as const, id: approved.id };
    const draft = await batch([source]);
    const [line] = (await service.get(draft.id, actor)).lines;
    const action = {
      ...confirmation(source, line.revision, 2500),
      action: "CONFIRM" as const,
      method: "BANK_TRANSFER" as const,
      note: "Synthetic transfer receipt",
      supportingFile,
    };
    rejectAttachment = true;
    expect(
      (
        await service.reconcile(
          draft.id,
          { version: draft.version, actions: [action] },
          "proof",
          actor
        )
      ).results[0]
    ).toMatchObject({
      outcome: "REJECTED",
      error: "Could not link the supporting document to the payment.",
    });
    expect(evidenceSteps).toEqual(["stage", "register", "attach", "discard:rolled back"]);
    expect((await service.get(draft.id, actor)).lines[0]).toMatchObject({
      outstandingMinor: 5000,
      evidence: [],
    });
    expect(
      await f.prisma.extKv.count({
        where: { tenantId: actor.tenantId, moduleId: "test.payment-evidence" },
      })
    ).toBe(0);
    rejectAttachment = false;
    expect(
      (
        await service.reconcile(
          draft.id,
          { version: draft.version, actions: [action] },
          "proof",
          actor
        )
      ).results[0].outcome
    ).toBe("RECORDED");
    expect(
      (
        await service.reconcile(
          draft.id,
          { version: draft.version, actions: [action] },
          "proof",
          actor
        )
      ).results[0].outcome
    ).toBe("REPLAYED");
    expect(evidenceSteps).toEqual([
      "stage",
      "register",
      "attach",
      "discard:rolled back",
      "stage",
      "register",
      "attach",
      "discard:committed",
    ]);
    const [reimbursement] = (await service.get(draft.id, actor)).lines[0].evidence;
    expect(reimbursement).toMatchObject({
      method: "BANK_TRANSFER",
      note: action.note,
      recordedByName: "bea Example",
      recordedByUserId: "bea",
    });
    const file = reimbursement.documents?.[0];
    if (!file) {
      throw new Error("Expected linked payment evidence");
    }
    const url = `/finance/payment-batches/${draft.id}/reconciliation/CLAIM/${source.id}/evidence/${reimbursement.id}/files/${file.id}`;
    const server = request(app.getHttpServer());
    expect((await server.get(url)).status).toBe(401);
    expect(
      (await server.get(url).set("x-workspace-id", actor.workspaceId).set("x-test-user", "anna"))
        .status
    ).toBe(403);
    expect(
      (
        await server
          .get(url)
          .set("x-workspace-id", other.workspaceId)
          .set("x-test-user", actor.userId)
      ).status
    ).toBe(404);
    expect(
      (
        await server
          .get(`${url}-unknown`)
          .set("x-workspace-id", actor.workspaceId)
          .set("x-test-user", actor.userId)
      ).status
    ).toBe(404);
    const download = await server
      .get(url)
      .set("x-workspace-id", actor.workspaceId)
      .set("x-test-user", actor.userId);
    expect(download.headers["cache-control"]).toContain("no-store");
    expect(download.body).toEqual({ url: "https://example.invalid/synthetic-payment-proof" });
    const audit = await f.prisma.auditLog.findFirst({
      where: {
        tenantId: actor.tenantId,
        entityId: draft.id,
        action: "finance.payment-reconciliation.confirm",
      },
    });
    expect(audit).toBeTruthy();
    expect(
      (await f.claims.detail(approved.id, f.ctx("anna"))).bookkeeping?.reimbursements[0]
    ).not.toHaveProperty("recordedByUserId");
  });

  it("keeps a voided source distinct from a cancelled batch and blocks further confirmation", async () => {
    const source = await createBill();
    const draft = await batch([source]);
    const owner = await bills.findById(actor.tenantId, source.id, actor.workspaceId);
    if (!owner) {
      throw new Error("Missing synthetic bill");
    }
    owner.void(f.clock.now(), f.clock.now());
    await bills.save(actor.tenantId, owner);
    const open = await service.get(draft.id, actor);
    expect(open.lines[0]).toMatchObject({
      state: "CLOSED",
      ownerClosure: "VOIDED",
      outstandingMinor: 0,
      canConfirm: false,
    });
    const cancelReason = "Synthetic duplicate payment request";
    await batchService.cancel(
      draft.id,
      { version: draft.version, reason: cancelReason },
      "cancel",
      actor
    );
    const cancelled = await service.get(draft.id, actor);
    expect(cancelled).toMatchObject({ cancelled: true, cancellationReason: cancelReason });
    const result = await service.reconcile(
      draft.id,
      {
        version: cancelled.version,
        actions: [confirmation(source, cancelled.lines[0].revision, 1)],
      },
      "closed",
      actor
    );
    expect(result.results[0].outcome).toBe("REJECTED");
  });

  it("keeps mixed results, scopes HTTP access and replays successful items only", async () => {
    const bill = await createBill();
    const claim = {
      kind: "CLAIM" as const,
      id: (await f.approve(await f.submitted("anna", { currency: "JPY", amountCents: 3000 }))).id,
    };
    const draft = await batch([bill, claim]);
    const url = `/finance/payment-batches/${draft.id}/reconciliation`;
    const server = request(app.getHttpServer());
    const get = (workspace: string, user = actor.userId) =>
      server.get(url).set("x-workspace-id", workspace).set("x-test-user", user);
    expect((await server.get(url)).status).toBe(401);
    expect((await get("outside-workspace")).status).toBe(403);
    expect((await get(actor.workspaceId, outsider)).status).toBe(403);
    expect((await get(other.workspaceId)).status).toBe(404);
    const view = await service.get(draft.id, actor);
    expect(view.lines.map(({ state }) => state)).toEqual(["OPEN", "OPEN"]);
    expect(view.lines.find(({ source }) => source.kind === "BILL")).toMatchObject({
      payee: "Example supplier",
      canConfirm: true,
      creditVerification: "MATCHED",
    });
    const actions = view.lines.map((line) => confirmation(line.source, line.revision, 1500, "JPY"));
    const send = () =>
      server
        .post(url)
        .set("x-workspace-id", actor.workspaceId)
        .set("x-test-user", actor.userId)
        .set("x-idempotency-key", "first-confirmation")
        .send({ version: draft.version, actions });
    const response = await send();
    expect(response.status).toBe(201);
    expect(response.body.results.map((item: { outcome: string }) => item.outcome)).toEqual([
      "REJECTED",
      "RECORDED",
    ]);
    expect((await send()).body.results.map((item: { outcome: string }) => item.outcome)).toEqual([
      "REJECTED",
      "REPLAYED",
    ]);
    expect(
      (await service.get(draft.id, actor)).lines.find(({ source }) => source.kind === "CLAIM")
    ).toMatchObject({ state: "PARTIAL", settledMinor: 1500, outstandingMinor: 1500 });
    await expect(
      f.payments.record(
        claim.id,
        { version: 99, amountCents: 1500, paidOn: date, reference: "SELF" },
        "self",
        f.ctx("anna")
      )
    ).rejects.toMatchObject({ status: 403 });
  });

  it("serializes a simultaneous owner payment and batch confirmation, then reverses through the owner", async () => {
    const source = await createBill();
    const draft = await batch([source]);
    const view = await service.get(draft.id, actor);
    const [direct, fromBatch] = await Promise.all([
      record.execute(
        {
          vendorBillId: source.id,
          amountCents: 2500,
          currency: "EUR",
          paymentDate: date,
          method: "OTHER",
          confirmedExternally: true,
          reference: "DIRECT",
          idempotencyKey: "direct",
        },
        actor
      ),
      service.reconcile(
        draft.id,
        { version: draft.version, actions: [confirmation(source, view.lines[0].revision, 3500)] },
        "batch",
        actor
      ),
    ]);
    expect(Number("value" in direct) + Number(fromBatch.results[0].outcome === "RECORDED")).toBe(1);
    const [partial] = (await service.get(draft.id, actor)).lines;
    expect(partial.state).toBe("PARTIAL");
    expect(partial.evidence).toHaveLength(1);
    const paid = await service.reconcile(
      draft.id,
      {
        version: draft.version,
        actions: [
          confirmation(source, partial.revision, partial.outstandingMinor, "EUR", "CLOSING"),
        ],
      },
      "closing",
      actor
    );
    expect(paid.results[0].outcome).toBe("RECORDED");
    const [settled] = (await service.get(draft.id, actor)).lines;
    expect(settled).toMatchObject({ state: "SETTLED", outstandingMinor: 0 });
    for (const payment of settled.evidence) {
      const [current] = (await service.get(draft.id, actor)).lines;
      const reversed = await service.reconcile(
        draft.id,
        {
          version: draft.version,
          actions: [
            {
              action: "REVERSE",
              source,
              revision: current.revision,
              evidenceId: payment.id,
              reason: "Synthetic correction",
            },
          ],
        },
        randomUUID(),
        actor
      );
      expect(reversed.results[0].outcome).toBe("RECORDED");
    }
    expect((await service.get(draft.id, actor)).lines[0]).toMatchObject({
      state: "REVERSED",
      outstandingMinor: 5000,
      evidence: expect.arrayContaining([
        expect.objectContaining({ reversalReason: "Synthetic correction" }),
      ]),
    });
  });

  it("scopes the opt-in CLI routes, reserves once and distinguishes replay from a stale owner revision", async () => {
    const source = await createBill();
    const server = request(app.getHttpServer());
    const cli = "/finance/cli/payment-batches";
    const headers = {
      authorization: `Bearer ${cliHandle}`,
      "x-corely-sso-origin": cliOrigin,
      "x-corely-sso-proxy-key": proxyKey,
      "x-tenant-id": actor.tenantId,
      "x-workspace-id": actor.workspaceId,
    };
    expect((await server.get(cli)).status).toBe(401);
    expect(
      (await server.get(cli).set({ ...headers, "x-corely-sso-proxy-key": "wrong" })).status
    ).toBe(401);
    expect(
      (await server.get(cli).set({ ...headers, "x-workspace-id": "unassigned-workspace" })).status
    ).toBe(403);
    const preview = await server
      .post(`${cli}/preview`)
      .set(headers)
      .send({ sources: [source] });
    expect(preview.status).toBe(201);
    expect(preview.body.lines[0]).toMatchObject({ state: "READY", amountMinor: 5000 });
    expect(preview.body.lines[0]).not.toHaveProperty("payee");
    expect((await server.get(cli).set(headers)).body.items).toEqual([]);
    const selections = [{ source, revision: preview.body.lines[0].revision }];
    const create = (key: string) =>
      server.post(cli).set(headers).set("x-idempotency-key", key).send({ lines: selections });
    const competed = await Promise.all([create("first"), create("second")]);
    expect(competed.map(({ status }) => status).sort()).toEqual([201, 409]);
    const created = competed.find(({ status }) => status === 201);
    if (!created) {
      throw new Error("No batch was reserved");
    }
    const { id, version } = created.body.manifest as { id: string; version: number };
    const detail = await server.get(`${cli}/${id}`).set(headers);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      review: { status: "UNAVAILABLE" },
      delivery: { status: "UNAVAILABLE", deliveredAt: null },
      latestConfirmationDate: f.clock.now().toISOString().slice(0, 10),
    });
    const privateHandoff = {
      review: { status: "APPROVED" as const, reviewer: "PRIVATE-REVIEWER" },
      delivery: { status: "FAILED" as const, deliveredAt: null, recipient: "PRIVATE-RECIPIENT" },
    };
    handoff.read.mockResolvedValueOnce(privateHandoff);
    const projected = await server.get(`${cli}/${id}`).set(headers);
    expect(projected.status).toBe(200);
    expect(projected.body.review).toEqual({ status: "APPROVED" });
    expect(projected.body.delivery).toEqual({ status: "FAILED", deliveredAt: null });
    expect(handoff.read).toHaveBeenLastCalledWith(id, version, expect.objectContaining(actor));
    expect(
      (await server.get(`${cli}/${id}`).set({ ...headers, "x-workspace-id": other.workspaceId }))
        .status
    ).toBe(404);
    const revision = detail.body.reconciliation.lines[0].revision;
    const confirm = (key: string, actions: PaymentReconciliationAction[]) =>
      server
        .post(`${cli}/${id}/reconciliation/confirm`)
        .set(headers)
        .set("x-idempotency-key", key)
        .send({ version, actions });
    expect(
      (
        await confirm("declined-initiation", [
          { source, revision, action: "INITIATE", date, reference: "SYNTHETIC" },
        ])
      ).status
    ).toBe(400);
    const evidence = [confirmation(source, revision, 1500, "EUR", "PRIVATE-TEST-EVIDENCE")];
    const accepted = await confirm("exact-proof", evidence);
    expect(accepted.body).toEqual({ results: [{ source, outcome: "RECORDED", reason: null }] });
    expect((await confirm("exact-proof", evidence)).body).toEqual({
      results: [{ source, outcome: "REPLAYED", reason: null }],
    });
    expect((await confirm("stale-revision", evidence)).body).toEqual({
      results: [{ source, outcome: "REJECTED", reason: "STALE" }],
    });
    expect(
      (await server.get(`${cli}/${id}`).set(headers)).body.reconciliation.lines[0]
    ).toMatchObject({ state: "PARTIAL", outstandingMinor: 3500 });
    expect(
      (
        await server
          .post(`/finance/payment-batches/${id}/reconciliation`)
          .set(headers)
          .send({ version, actions: evidence })
      ).status
    ).toBe(401);
  });

  it("reconciles an independent Expenses-only workspace and rejects self-reimbursement", async () => {
    const context = (userId: string) => f.ctx(userId, other.workspaceId);
    await f.settings.save(claimReviewSettings(), randomUUID(), context("root"));
    const created = await f.claims.create(
      { draft: claimDraft({ amountCents: 5000 }) },
      randomUUID(),
      context("bea")
    );
    const attached = await f.claims.addReceipt(
      created.id,
      {
        version: created.version,
        name: "synthetic.png",
        mediaType: "image/png",
        base64: pngBytes().toString("base64"),
      },
      randomUUID(),
      context("bea")
    );
    const submitted = await f.claims.submit(
      created.id,
      { version: attached.version },
      randomUUID(),
      context("bea")
    );
    await f.reviews.decide(
      created.id,
      { version: submitted.version, decision: "APPROVE" },
      randomUUID(),
      context("rita")
    );
    f.grants.set("ben", ["expenses.claims.submit", "expenses.claims.bookkeeping"]);
    const operator = { ...other, userId: "ben" };
    const source = { kind: "CLAIM" as const, id: created.id };
    const draft = await batch([source], operator);
    const [line] = (await service.get(draft.id, operator)).lines;
    expect(line).toMatchObject({ state: "OPEN", outstandingMinor: 5000 });
    expect((await service.get(draft.id, other)).lines).toEqual([]);
    const actions = [confirmation(source, line.revision, 1000, "EUR", "EXPENSES-ONLY")];
    const owned = await service.reconcile(
      draft.id,
      { version: draft.version, actions },
      "self",
      other
    );
    expect(owned.results[0].outcome).toBe("REJECTED");
    const paid = await service.reconcile(
      draft.id,
      { version: draft.version, actions },
      "ben",
      operator
    );
    expect(paid.results[0].outcome).toBe("RECORDED");
    const [updated] = (await service.get(draft.id, operator)).lines;
    const duplicate = await service.reconcile(
      draft.id,
      {
        version: draft.version,
        actions: [confirmation(source, updated.revision, 1000, "EUR", "EXPENSES-ONLY")],
      },
      "new-key-same-evidence",
      operator
    );
    expect(duplicate.results[0].outcome).toBe("REJECTED");
    expect(updated).toMatchObject({
      state: "PARTIAL",
      outstandingMinor: 4000,
      evidence: [expect.any(Object)],
    });
  });

  it("distinguishes delivered, scheduled, initiated, failed, and reopened without changing balances", async () => {
    const bill = await createBill();
    const claim = await f.approve(await f.submitted());
    const draft = await batch([bill, { kind: "CLAIM", id: claim.id }]);
    const event = {
      tenantId: f.tenantId,
      eventType: delivery.eventType,
      payload: {
        workspaceId: actor.workspaceId,
        batchId: draft.id,
        version: draft.version,
        deliveredAt: f.clock.now().toISOString(),
        deliveryId: "synthetic-delivery",
      },
    };
    await delivery.handle(event);
    await delivery.handle(event);
    const [sent] = (await service.get(draft.id, actor)).lines;
    expect(sent.state).toBe("SENT");
    const schedule = await service.reconcile(
      draft.id,
      {
        version: draft.version,
        actions: [
          {
            action: "SCHEDULE",
            source: bill,
            revision: sent.revision,
            date,
            reference: "schedule",
          },
        ],
      },
      "schedule",
      actor
    );
    expect(schedule.results[0]).toMatchObject({ outcome: "RECORDED", error: null });
    const [scheduled] = (await service.get(draft.id, actor)).lines;
    expect(scheduled).toMatchObject({ state: "SCHEDULED", outstandingMinor: 5000 });
    const initiate = await service.reconcile(
      draft.id,
      {
        version: draft.version,
        actions: [
          {
            action: "INITIATE",
            source: bill,
            revision: scheduled.revision,
            date,
            reference: "initiated",
          },
        ],
      },
      "initiated",
      actor
    );
    expect(initiate.results[0].outcome).toBe("RECORDED");
    const [initiated] = (await service.get(draft.id, actor)).lines;
    expect(initiated).toMatchObject({ state: "INITIATED", outstandingMinor: 5000 });
    await service.reconcile(
      draft.id,
      {
        version: draft.version,
        actions: [
          {
            action: "FAIL",
            source: bill,
            revision: initiated.revision,
            reason: "Synthetic rejection",
          },
        ],
      },
      "failure",
      actor
    );
    await f.payments.reopen(
      claim.id,
      { version: claim.version, reason: "Correction requested" },
      "reopen-owner-claim",
      actor
    );
    expect((await service.get(draft.id, actor)).lines.map(({ state }) => state)).toEqual([
      "FAILED",
      "REOPENED",
    ]);
    expect(
      (await bills.findById(actor.tenantId, bill.id, actor.workspaceId))?.totals.dueCents
    ).toBe(5000);
  });
});
