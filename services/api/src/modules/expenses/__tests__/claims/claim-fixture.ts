import { randomUUID } from "node:crypto";
import type { EnvService } from "@corely/config";
import type {
  DimensionTypeDto,
  DimensionValueDto,
  ExpenseClaimDraft,
  ExpenseClaimReviewSettingsInput,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  WorkflowDefinitionRepository,
} from "@corely/data";
import type { OutboxPort, UseCaseContext } from "@corely/kernel";
import { ApprovalPolicyService } from "../../../approvals/public";
import { PrismaApprovalPolicyRepository } from "../../../approvals/infrastructure/repositories/prisma-approval-policy-repository";
import type { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import type { TenantEntitlementService } from "../../../platform/public";
import type { SpendSafetyService } from "../../../spend-safety/public";
import type { DimensionsReadPort } from "../../../platform-custom-attributes";
import { ExpenseReceiptDocumentsAdapter } from "../../../documents/infrastructure/prisma/expense-receipt-documents.adapter";
import { PrivateEmailOriginalsAdapter } from "../../../documents/infrastructure/prisma/private-email-originals.adapter";
import { FakeObjectStoragePort } from "../../../documents/testkit/fakes/fake-object-storage";
import { ClaimAccessService } from "../../application/claims/claim-access.service";
import { ClaimAllocationService } from "../../application/claims/claim-allocation.service";
import { ClaimCommandsService } from "../../application/claims/claim-commands.service";
import { ClaimDuplicatesUseCase } from "../../application/claims/claim-duplicates.usecase";
import { ClaimExportsUseCase } from "../../application/claims/claim-exports.usecase";
import { ClaimReceiptReadingUseCase } from "../../application/claims/claim-receipt-reading.usecase";
import { ClaimReimbursementUseCase } from "../../application/claims/claim-reimbursement.usecase";
import { ClaimReviewSettingsUseCase } from "../../application/claims/claim-review-settings.usecase";
import { ClaimReviewUseCase } from "../../application/claims/claim-review.usecase";
import { ClaimRoutingService } from "../../application/claims/claim-routing.service";
import { ExpenseClaimsUseCase } from "../../application/claims/expense-claims.usecase";
import { MealCustomerService } from "../../application/meal-customer.service";
import type {
  ReceiptReaderPort,
  ReceiptReaderSource,
} from "../../application/claims/receipt-reader.port";
import type { RawReceiptReading } from "../../domain/claims/receipt-reading";
import { ExtExpenseClaimRepository } from "../../infrastructure/claims/ext-expense-claim-repository";

export const claimDatabase = process.env.EXPENSE_CLAIM_TEST_DATABASE_URL;
export const NOW = "2026-12-10T09:00:00.000Z";
export const pngBytes = (text = "receipt") =>
  Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(text)]);

export const claimDraft = (overrides: Partial<ExpenseClaimDraft> = {}): ExpenseClaimDraft => ({
  merchant: "Deutsche Bahn",
  expenseDate: "2026-12-08",
  amountCents: 12345,
  currency: "EUR",
  category: "travel",
  purpose: "Customer visit in Leipzig",
  allocation: [],
  paidPersonally: true,
  missingReceiptReason: null,
  overLimitReason: null,
  ...overrides,
});

export const claimReviewSettings = (
  overrides: Partial<ExpenseClaimReviewSettingsInput> = {}
): ExpenseClaimReviewSettingsInput => ({
  version: 0,
  reviewerUserId: "rita",
  alternateReviewerUserId: "max",
  thresholds: [],
  limits: [],
  ...overrides,
});

/** Stands in for the AI provider. `next` is what the model returns or the error it fails with. */
export class FakeReceiptReader implements ReceiptReaderPort {
  source: ReceiptReaderSource | null = { provider: "fake", model: "fake", promptVersion: "v1" };
  next: RawReceiptReading | Error = new Error("No reading prepared");
  calls: Array<Parameters<ReceiptReaderPort["read"]>[0]> = [];
  async read(input: Parameters<ReceiptReaderPort["read"]>[0]) {
    this.calls.push(input);
    if (this.next instanceof Error) {
      throw this.next;
    }
    return this.next;
  }
}

/** Real PostgreSQL adapters with synthetic identities, one tenant and two workspaces per fixture. */
export async function createClaimFixture(
  safety?: Pick<SpendSafetyService, "assertClear">,
  reviewSafety?: SpendSafetyService
) {
  const url = new URL(claimDatabase!);
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !/^\/corely_claims_test(?:_\w+)?$/.test(url.pathname)
  ) {
    throw new Error("Use a disposable local corely_claims_test database");
  }
  process.env.DATABASE_URL = claimDatabase;
  const prisma = new PrismaService();
  await prisma.$connect();

  const tenantId = `tenant-${randomUUID()}`;
  const workspaceId = `workspace-${randomUUID()}`;
  const grants = new Map<string, string[]>([
    ["anna", ["expenses.claims.submit"]],
    ["ben", ["expenses.claims.submit"]],
    ["rita", ["expenses.claims.submit", "expenses.claims.review"]],
    ["max", ["expenses.claims.review"]],
    ["vera", ["expenses.claims.review"]],
    ["root", ["expenses.claims.settings"]],
    ["bea", ["expenses.claims.submit", "expenses.claims.bookkeeping"]],
    ["outsider", ["expenses.read", "expenses.write"]],
  ]);
  const apps = new Set(["expenses", "people", "ai-copilot"]);
  const profiles = new Map<string, string>(
    [...grants.keys()].map((userId) => [userId, `staff-${userId}`])
  );
  const dimensionTypes: Array<DimensionTypeDto & { tenantId: string }> = [];
  const dimensionValues: Array<DimensionValueDto & { tenantId: string }> = [];
  const customerReferences = new Set<string>();
  let now = NOW;
  let failEvent: string | null = null;

  const kv = new PrismaExtKvAdapter(prisma);
  const repo = new ExtExpenseClaimRepository(prisma, kv);
  const permissions = {
    execute: async (context: UseCaseContext) => ({
      permissions: {
        allowAll: false,
        allowed: grants.get(context.userId ?? "") ?? [],
        denied: [],
      },
    }),
  } as unknown as GetWorkspacePermissionsUseCase;
  const entitlements = {
    getTenantEntitlement: async () => ({ isAppEnabled: (appId: string) => apps.has(appId) }),
  } as unknown as TenantEntitlementService;
  const access = new ClaimAccessService(permissions, entitlements);
  const mealCustomers = new MealCustomerService(permissions, entitlements, {
    getCustomerBillingSnapshot: async (scope, partyId) =>
      scope === tenantId && customerReferences.has(partyId)
        ? { partyId, displayName: "Synthetic customer" }
        : null,
  });
  const allocations = new ClaimAllocationService({
    listTypes: async (scope: string) => dimensionTypes.filter((type) => type.tenantId === scope),
    listValues: async (scope: string, typeId: string) =>
      dimensionValues.filter((value) => value.tenantId === scope && value.typeId === typeId),
  } as Pick<DimensionsReadPort, "listTypes" | "listValues">);
  const staff = {
    forAccount: async (_: unknown, userId: string) => {
      const id = profiles.get(userId);
      return id ? { id, displayName: `${userId} Example`, archivedAt: null } : null;
    },
  };
  const storage = new FakeObjectStoragePort();
  const documents = new ExpenseReceiptDocumentsAdapter(
    new PrivateEmailOriginalsAdapter(prisma, storage, {} as EnvService),
    prisma,
    storage
  );
  const audit = new PrismaAuditAdapter(prisma);
  const databaseOutbox = new PrismaOutboxAdapter(prisma);
  const outbox: OutboxPort = {
    async enqueue(event, tx) {
      if (event.eventType === failEvent) {
        throw new Error("Synthetic outbox failure");
      }
      await databaseOutbox.enqueue(event, tx);
    },
  };
  const clock = { now: () => new Date(now) };
  const policies = new ApprovalPolicyService(
    new PrismaApprovalPolicyRepository(new WorkflowDefinitionRepository(prisma))
  );
  const routing = new ClaimRoutingService(repo, access, policies);
  const commands = new ClaimCommandsService(repo, access, staff, audit, outbox, clock);
  const reader = new FakeReceiptReader();
  const claims = new ExpenseClaimsUseCase(
    repo,
    access,
    allocations,
    staff,
    documents,
    commands,
    routing,
    reader,
    clock,
    mealCustomers
  );
  const readings = new ClaimReceiptReadingUseCase(repo, access, reader, documents, audit, clock);
  const duplicates = new ClaimDuplicatesUseCase(repo, access);
  const reviews = new ClaimReviewUseCase(repo, commands, staff, reviewSafety, access);
  const payments = new ClaimReimbursementUseCase(repo, commands, staff, safety);
  const exports = new ClaimExportsUseCase(repo, access, staff, audit, outbox, clock);
  const settings = new ClaimReviewSettingsUseCase(repo, access, routing, policies, audit, clock);

  const ctx = (userId: string, workspace = workspaceId): UseCaseContext => ({
    tenantId,
    workspaceId: workspace,
    userId,
    roles: [],
    correlationId: "claims-test",
  });

  const configure = async (overrides: Partial<ExpenseClaimReviewSettingsInput> = {}) => {
    const { version } = await settings.get(ctx("root"));
    return settings.save(claimReviewSettings({ version, ...overrides }), randomUUID(), ctx("root"));
  };
  await configure();

  return {
    prisma,
    claims,
    reviews,
    payments,
    exports,
    reader,
    readings,
    duplicates,
    settings,
    policies,
    configure,
    repo,
    access,
    allocations,
    staff,
    documents,
    storage,
    audit,
    outbox,
    clock,
    kv,
    grants,
    apps,
    profiles,
    dimensionTypes,
    dimensionValues,
    customerReferences,
    tenantId,
    workspaceId,
    ctx,
    setNow: (value: string) => {
      now = value;
    },
    failNext: (eventType: string | null) => {
      failEvent = eventType;
    },
    async createDraft(userId = "anna", overrides: Partial<ExpenseClaimDraft> = {}) {
      return claims.create({ draft: claimDraft(overrides) }, randomUUID(), ctx(userId));
    },
    async attach(id: string, version: number, userId = "anna", bytes = pngBytes(randomUUID())) {
      return claims.addReceipt(
        id,
        {
          version,
          name: "receipt.png",
          mediaType: "image/png",
          base64: bytes.toString("base64"),
        },
        randomUUID(),
        ctx(userId)
      );
    },
    async submitted(userId = "anna", overrides: Partial<ExpenseClaimDraft> = {}, bytes?: Buffer) {
      const draft = await this.createDraft(userId, overrides);
      const attached = await this.attach(draft.id, draft.version, userId, bytes);
      return claims.submit(attached.id, { version: attached.version }, randomUUID(), ctx(userId));
    },
    async approve(claim: { id: string; version: number }) {
      const { version } = claim;
      return reviews.decide(claim.id, { version, decision: "APPROVE" }, randomUUID(), ctx("rita"));
    },
    async events(claimId: string) {
      const rows = await prisma.outboxEvent.findMany({
        where: { tenantId, payloadJson: { contains: claimId } },
        orderBy: { createdAt: "asc" },
      });
      return rows.map(({ eventType }) => eventType);
    },
    async audits(claimId: string) {
      const rows = await prisma.auditLog.findMany({
        where: { tenantId, entityId: claimId },
        orderBy: { createdAt: "asc" },
      });
      return rows.map(({ action }) => action);
    },
    async close() {
      await prisma.file.deleteMany({ where: { tenantId } });
      await prisma.document.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.workflowDefinition.deleteMany({ where: { tenantId } });
      await prisma.$disconnect();
    },
  };
}

export type ClaimFixture = Awaited<ReturnType<typeof createClaimFixture>>;
