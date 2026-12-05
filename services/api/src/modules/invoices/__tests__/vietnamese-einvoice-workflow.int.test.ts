import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "@corely/config";
import { VIETNAMESE_VAT_RULE_VERSION } from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, parseLocalDate } from "@corely/kernel";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { InvoiceAggregate } from "../domain/invoice.aggregate";
import { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { PrismaVietnameseEInvoiceRecordsAdapter } from "../infrastructure/adapters/prisma-vietnamese-einvoice-records.adapter";
import { VietnameseEInvoiceSettingsService } from "../application/services/vietnamese-einvoice-settings.service";
import {
  VIETNAMESE_EINVOICE_JOB,
  VietnameseEInvoiceWorkflowService,
} from "../application/services/vietnamese-einvoice-workflow.service";

const database = process.env.VIETNAMESE_EINVOICE_TEST_DATABASE_URL;
const run =
  !!database && /^postgres(?:ql)?:\/\/[^/]+\/corely_vietnam_einvoice_test(?:\?.*)?$/.test(database);

describe.skipIf(!run)("Vietnamese e-invoice review and outbox in PostgreSQL", () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const legalEntityId = randomUUID();
  const invoiceId = randomUUID();
  const customerPartyId = randomUUID();
  const userId = randomUUID();
  const scope = { tenantId, workspaceId, invoiceId };
  const today = new Date("2026-11-28T07:00:00Z");
  const date = "2026-11-28";
  const classifications = [
    {
      id: "synthetic-service",
      label: "Synthetic service",
      treatment: "TEMPORARY_REDUCED" as const,
      legalBasis: "Synthetic reviewed evidence",
    },
  ];
  let prisma: PrismaService;
  let workflow: VietnameseEInvoiceWorkflowService;
  let records: PrismaVietnameseEInvoiceRecordsAdapter;
  let transactions: PrismaUnitOfWork;
  const callbackSecret = "synthetic-callback-secret-with-adequate-length";

  beforeAll(async () => {
    const target = new URL(database!);
    if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.searchParams.has("host")) {
      throw new Error("VIETNAMESE_EINVOICE_TEST_DATABASE_URL must be a dedicated local test DB");
    }
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.tenant.create({ data: { id: tenantId, name: "Fixture tenant", slug: tenantId } });
    const workspaces = new PrismaWorkspaceRepository(prisma);
    await workspaces.createLegalEntity({
      id: legalEntityId,
      tenantId,
      kind: "COMPANY",
      legalName: "Synthetic issuer",
      countryCode: "VN",
      currency: "VND",
      taxId: "0000000000",
    });
    await workspaces.createWorkspace({
      id: workspaceId,
      tenantId,
      legalEntityId,
      name: "Fixture workspace",
    });
    await prisma.party.create({
      data: { id: customerPartyId, tenantId, displayName: "Synthetic buyer" },
    });
    const invoices = new PrismaInvoiceRepoAdapter(prisma);
    const taxProfile = {
      legalEntityId,
      reviewedBy: userId,
      reviewedAt: today.toISOString(),
      ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
      method: "DEDUCTION" as const,
      classifications,
    };
    const lineId = randomUUID();
    const invoice = new InvoiceAggregate({
      id: invoiceId,
      tenantId: workspaceId,
      currency: "VND",
      status: "DRAFT",
      customerPartyId,
      legalEntityId,
      createdAt: today,
      updatedAt: today,
      invoiceDate: parseLocalDate(date),
      lineItems: [
        {
          id: lineId,
          description: "Synthetic service",
          qty: 1,
          unitPriceCents: 2_500_001,
          vietnamVatClassificationId: classifications[0].id,
        },
      ],
      payments: [],
      billToName: "Synthetic buyer",
      billToAddressLine1: "Synthetic Hue office",
      billToCountry: "VN",
      billToVatId: "0000000001",
      issuerSnapshot: {
        name: "Synthetic issuer",
        taxId: "0000000000",
        address: { country: "VN", line1: "Synthetic Hanoi office" },
      },
      taxSnapshot: {
        subtotalAmountCents: 2_500_001,
        taxTotalAmountCents: 200_000,
        totalAmountCents: 2_700_001,
        roundingMode: "PER_LINE",
        flags: { needsReverseChargeNote: false, isSmallBusinessNoVatCharged: false },
        lines: [
          {
            lineId,
            vietnamVatClassificationId: classifications[0].id,
            kind: "REDUCED",
            rateBps: 800,
            netAmountCents: 2_500_001,
            taxAmountCents: 200_000,
            grossAmountCents: 2_700_001,
          },
        ],
        totalsByKind: {
          REDUCED: {
            rateBps: 800,
            netAmountCents: 2_500_001,
            taxAmountCents: 200_000,
            grossAmountCents: 2_700_001,
          },
        },
        vietnamVat: { ...taxProfile, taxDate: date, profileId: "synthetic-vat-profile" },
      },
    });
    await invoices.create(workspaceId, invoice);
    const expectedRevision = invoice.revision;
    invoice.finalize("SYNTHETIC-01", today, today, {
      name: "Synthetic buyer",
      vatId: "0000000001",
      address: { line1: "Synthetic Hue office", country: "VN" },
    });
    await invoices.save(workspaceId, invoice, { expectedRevision });
    const provider = { available: true, submit: vi.fn(), lookup: vi.fn(), downloadXml: vi.fn() };
    const sandbox: Partial<Env> = {
      MISA_EINVOICE_SANDBOX_TENANT_ID: tenantId,
      MISA_EINVOICE_SANDBOX_WORKSPACE_ID: workspaceId,
      MISA_EINVOICE_SANDBOX_TOKEN: "synthetic",
      MISA_EINVOICE_SANDBOX_TAX_CODE: "0000000000",
      MISA_EINVOICE_SANDBOX_CALLBACK_SECRET: callbackSecret,
    };
    const settings = new VietnameseEInvoiceSettingsService(
      workspaces,
      {
        getProfile: async (targetTenant, targetWorkspace) =>
          targetTenant === tenantId && targetWorkspace === workspaceId
            ? { id: "synthetic-vat-profile", profile: taxProfile }
            : null,
      },
      provider,
      { getValue: (key) => sandbox[key] as Env[typeof key] }
    );
    records = new PrismaVietnameseEInvoiceRecordsAdapter(prisma, new PrismaExtKvAdapter(prisma));
    transactions = new PrismaUnitOfWork(prisma);
    workflow = new VietnameseEInvoiceWorkflowService(
      invoices,
      records,
      settings,
      { stage: vi.fn(), register: vi.fn(), read: vi.fn() },
      transactions,
      new PrismaAuditAdapter(prisma),
      new PrismaOutboxAdapter(prisma),
      new FixedClock(today)
    );
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.invoice.deleteMany({ where: { tenantId: workspaceId } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
      await prisma.onModuleDestroy();
    }
    vi.unstubAllEnvs();
  });

  it("scopes the reviewed invoice and queues a concurrent submission once", async () => {
    await expect(
      workflow.configure(scope, userId, {
        enabled: true,
        series: "1C26TXX",
        legalEntityId: "wrong-entity",
      })
    ).rejects.toThrow("authorized legal entity");
    await workflow.configure(scope, userId, { enabled: true, series: "1C26TXX", legalEntityId });
    await expect(workflow.getView({ ...scope, workspaceId: randomUUID() }, true)).rejects.toThrow(
      "unavailable for this workspace"
    );
    const initial = await workflow.getView(scope, true);
    expect(initial.review?.eligible).toBe(true);
    const request = {
      fingerprint: initial.review!.fingerprint,
      confirmed: true as const,
      paymentMethod: "BANK_TRANSFER" as const,
    };
    await expect(
      workflow.review(scope, userId, { ...request, fingerprint: "a".repeat(64) }, true)
    ).rejects.toThrow("changed");
    await Promise.all([
      workflow.review(scope, userId, request, true),
      workflow.review(scope, userId, request, true),
    ]);
    expect(
      await prisma.auditLog.count({ where: { tenantId, action: "invoice.vn-einvoice.reviewed" } })
    ).toBe(1);
    await workflow.configure(scope, userId, { enabled: true, series: "1C26TXY", legalEntityId });
    await expect(workflow.dispatch(scope, userId, "submit", true)).rejects.toThrow(
      "changed after review"
    );
    const updated = await workflow.getView(scope, true);
    expect(updated.record?.refId).toBe(invoiceId);
    expect(updated.review?.eligible).toBe(true);
    expect(updated.review?.fingerprint).not.toBe(request.fingerprint);
    const refreshedRequest = { ...request, fingerprint: updated.review!.fingerprint };
    await Promise.all([
      workflow.review(scope, userId, refreshedRequest, true),
      workflow.review(scope, userId, refreshedRequest, true),
    ]);
    const results = await Promise.all([
      workflow.dispatch(scope, userId, "submit", true),
      workflow.dispatch(scope, userId, "submit", true),
    ]);
    expect(results.map((result) => result.record?.status)).toEqual(["SUBMITTED", "SUBMITTED"]);
    expect(results[0].record?.refId).toBe(invoiceId);
    await expect(
      workflow.review(scope, userId, { ...refreshedRequest, paymentMethod: "CASH" }, true)
    ).rejects.toThrow("already has a reviewed electronic document");
    expect(
      await prisma.auditLog.count({ where: { tenantId, action: "invoice.vn-einvoice.reviewed" } })
    ).toBe(2);
    expect(
      await prisma.outboxEvent.count({ where: { tenantId, eventType: VIETNAMESE_EINVOICE_JOB } })
    ).toBe(1);
    expect(results[0].canResume).toBe(true);
    await workflow.dispatch(scope, userId, "retry", true);
    const queued = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: VIETNAMESE_EINVOICE_JOB },
    });
    expect(queued.map(({ payloadJson }) => JSON.parse(payloadJson))).toEqual([
      expect.objectContaining({ action: "submit" }),
      expect.objectContaining({ action: "submit" }),
    ]);
    await transactions.withinTransaction(async (tx) => {
      await records.lock(scope, tx);
      const submitted = await records.get(scope, tx);
      if (!submitted) {
        throw new Error("Missing test submission record");
      }
      await records.save(
        scope,
        { ...submitted, attemptCount: 1, lastAttemptAt: today.toISOString() },
        tx
      );
    });
    await workflow.notification(`Bearer ${callbackSecret}`, invoiceId.toUpperCase());
    const reconciled = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: VIETNAMESE_EINVOICE_JOB },
    });
    expect(reconciled.map(({ payloadJson }) => JSON.parse(payloadJson))).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: "reconcile" })])
    );
  });
});
