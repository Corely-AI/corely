import { randomUUID } from "node:crypto";
import {
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  VIETNAMESE_VAT_RULE_VERSION,
  type VietnameseVatProfileSetupInput,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import type { AccountingApplication } from "../../accounting";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { VietnameseVatProfilesService } from "../application/services/vietnamese-vat-profiles.service";
import { PrismaTaxProfileRepoAdapter } from "../infrastructure/prisma/prisma-tax-profile-repo.adapter";
import { PrismaVietnameseVatProfileAdapter } from "../infrastructure/prisma/prisma-vietnamese-vat-profile.adapter";

const database = process.env.INVOICE_TEST_DATABASE_URL;
const enabled = Boolean(
  database && /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(database)
);

describe.skipIf(!enabled)("reviewed Vietnamese VAT profiles in PostgreSQL", () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const siblingWorkspaceId = randomUUID();
  const userId = randomUUID();
  const legalEntityId = randomUUID();
  const activation = new Date("2026-10-31T17:00:00Z");
  const earlier = new Date("2026-01-01T00:00:00Z");
  const reviewedAt = new Date("2026-11-18T07:00:00Z");
  const input: VietnameseVatProfileSetupInput = {
    legalEntityId,
    accountantConfirmed: true,
    classifications: [
      {
        id: "domestic-service",
        label: "Domestic service",
        legalBasis: "Synthetic accountant review",
        treatment: "STANDARD",
      },
    ],
  };
  let prisma: PrismaService;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.tenant.create({ data: { id: tenantId, slug: tenantId, name: "Fixture tenant" } });
    await prisma.legalEntity.create({
      data: {
        id: legalEntityId,
        tenantId,
        legalName: "Synthetic Vietnamese service company",
        kind: "COMPANY",
        countryCode: "VN",
        currency: "VND",
      },
    });
    await prisma.workspace.createMany({
      data: [workspaceId, siblingWorkspaceId].map((id) => ({
        id,
        tenantId,
        legalEntityId,
        name: `Fixture workspace ${id}`,
        slug: id,
      })),
    });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        const scopes = { in: [tenantId, workspaceId, siblingWorkspaceId] };
        await prisma.$transaction([
          prisma.idempotencyKey.deleteMany({ where: { key: { contains: tenantId } } }),
          prisma.auditLog.deleteMany({ where: { tenantId } }),
          prisma.taxProfile.deleteMany({ where: { tenantId: scopes } }),
          prisma.workspace.deleteMany({ where: { tenantId } }),
          prisma.legalEntity.deleteMany({ where: { tenantId } }),
          prisma.tenant.deleteMany({ where: { id: tenantId } }),
        ]);
      }
    } finally {
      await prisma?.onModuleDestroy();
      vi.unstubAllEnvs();
    }
  });

  it("adopts a compatible legacy profile once and keeps the tenant's German profile out of the VN workspace", async () => {
    const records = new PrismaVietnameseVatProfileAdapter(prisma);
    const generic = new PrismaTaxProfileRepoAdapter(prisma);
    const accounting = mockDeep<AccountingApplication>();
    const date = reviewedAt.toISOString();
    accounting.getSetupStatus.getStatus.mockResolvedValue({
      isSetup: true,
      settings: {
        id: randomUUID(),
        tenantId,
        baseCurrency: "VND",
        fiscalYearStartMonthDay: "01-01",
        periodLockingEnabled: true,
        entryNumberPrefix: "JV",
        nextEntryNumber: 1,
        reportingProfile: {
          legalEntityId,
          jurisdiction: "VN",
          regime: "TT133",
          fiscalYear: 2026,
          profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
          confirmedBy: userId,
          confirmedAt: date,
        },
        createdAt: date,
        updatedAt: date,
      },
    });
    const service = new VietnameseVatProfilesService(
      new PrismaWorkspaceRepository(prisma),
      records,
      accounting,
      new PrismaUnitOfWork(prisma),
      new PrismaAuditAdapter(prisma),
      { now: () => reviewedAt },
      new PrismaIdempotencyAdapter(prisma)
    );
    const german = await prisma.taxProfile.create({
      data: {
        tenantId,
        country: "DE",
        currency: "EUR",
        regime: "STANDARD_VAT",
        filingFrequency: "QUARTERLY",
        effectiveFrom: earlier,
      },
    });
    const legacy = await prisma.taxProfile.create({
      data: {
        tenantId: workspaceId,
        country: "VN",
        currency: "VND",
        vatId: "Synthetic historical registration",
        regime: "STANDARD_VAT",
        filingFrequency: "MONTHLY",
        effectiveFrom: activation,
      },
    });

    await expect(generic.getActive(workspaceId, reviewedAt)).resolves.toBeNull();
    await expect(generic.getActive(siblingWorkspaceId, reviewedAt)).resolves.toMatchObject({
      id: german.id,
      currency: "EUR",
    });
    await expect(records.getActive(workspaceId, reviewedAt)).resolves.toBeNull();

    const approve = (key: string, setup = input) =>
      service.configure(tenantId, workspaceId, userId, setup, key);
    const [approved, repeated] = await Promise.all([
      approve("confirmation"),
      approve("confirmation"),
    ]);
    expect(approved).toEqual(repeated);
    expect(approved).toMatchObject({
      id: legacy.id,
      profile: { legalEntityId, ruleVersion: VIETNAMESE_VAT_RULE_VERSION, reviewedAt: date },
    });
    const different: VietnameseVatProfileSetupInput = {
      ...input,
      classifications: [{ ...input.classifications[0], treatment: "EXEMPT" }],
    };
    await expect(approve("confirmation", different)).rejects.toThrow(/different request/);
    await expect(approve("new-decision", different)).rejects.toThrow(/profile already exists/);
    await expect(records.getActive(workspaceId, reviewedAt)).resolves.toEqual(approved);
    await expect(records.getActive(workspaceId, new Date("2027-01-01"))).resolves.toBeNull();
    await expect(
      prisma.taxProfile.findUniqueOrThrow({ where: { id: legacy.id } })
    ).resolves.toMatchObject({
      effectiveTo: null,
      vatId: legacy.vatId,
      createdAt: legacy.createdAt,
    });
    await expect(
      prisma.auditLog.count({ where: { tenantId, action: "tax.vietnamese-vat.profile-approved" } })
    ).resolves.toBe(1);

    const changeover = new Date("2026-12-01T10:00:00Z");
    const later = await generic.upsert({
      tenantId: workspaceId,
      country: "DE",
      currency: "EUR",
      regime: "STANDARD_VAT",
      vatEnabled: true,
      vatId: null,
      filingFrequency: "QUARTERLY",
      effectiveFrom: changeover,
      effectiveTo: null,
      euB2BSales: false,
      hasEmployees: false,
      usesTaxAdvisor: false,
    });
    await expect(generic.getActive(workspaceId, changeover)).resolves.toMatchObject({
      id: later.id,
      currency: "EUR",
    });
    await expect(records.getActive(workspaceId, changeover)).resolves.toBeNull();
    await expect(records.getActive(workspaceId, reviewedAt)).resolves.toEqual(approved);
  });
});
