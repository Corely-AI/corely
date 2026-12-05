import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { ConflictError } from "@corely/kernel";
import { TaxProfileRepoPort } from "../../domain/ports";
import type { TaxProfileEntity } from "../../domain/entities";

@Injectable()
export class PrismaTaxProfileRepoAdapter extends TaxProfileRepoPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async getActive(tenantId: string, at: Date): Promise<TaxProfileEntity | null> {
    const profile = await this.findActiveByScope(tenantId, at);
    if (profile) {
      return profile.country === "VN" ? null : this.toDomain(profile);
    }

    // Backward-compatibility fallback:
    // some legacy tenants stored tax profiles under tenantId instead of workspaceId.
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: tenantId },
      select: { tenantId: true },
    });

    if (!workspace || workspace.tenantId === tenantId) {
      return null;
    }

    const legacyProfile = await this.findActiveByScope(workspace.tenantId, at);
    if (!legacyProfile || legacyProfile.country === "VN") {
      return null;
    }

    return this.toDomain(legacyProfile);
  }

  private async findActiveByScope(tenantId: string, at: Date) {
    const profiles = await this.prisma.taxProfile.findMany({
      where: {
        tenantId,
        effectiveFrom: { lte: at },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }],
      },
      orderBy: { effectiveFrom: "desc" },
    });
    return profiles.find(({ country }) => country === "VN") ?? profiles[0];
  }

  async upsert(
    profile: Omit<TaxProfileEntity, "id" | "createdAt" | "updatedAt">
  ): Promise<TaxProfileEntity> {
    // Check if profile exists for this tenant and effective date
    const existing = await this.prisma.taxProfile.findFirst({
      where: {
        tenantId: profile.tenantId,
        effectiveFrom: profile.effectiveFrom,
      },
    });

    if (existing?.country === "VN") {
      throw new ConflictError(
        "Use the Vietnamese VAT profile workflow to manage this configuration."
      );
    }
    if (existing) {
      // Update existing
      const updated = await this.prisma.taxProfile.update({
        where: { id: existing.id },
        data: {
          country: profile.country,
          regime: profile.regime,
          vatEnabled: profile.vatEnabled,
          vatId: profile.vatId,
          currency: profile.currency,
          filingFrequency: profile.filingFrequency,
          taxYearStartMonth: profile.taxYearStartMonth,
          localTaxOfficeName: profile.localTaxOfficeName,
          vatAccountingMethod: profile.vatAccountingMethod,
          vatExemptionParagraph: profile.vatExemptionParagraph,
          euB2BSales: profile.euB2BSales,
          hasEmployees: profile.hasEmployees,
          usesTaxAdvisor: profile.usesTaxAdvisor,
          effectiveTo: profile.effectiveTo,
        },
      });
      return this.toDomain(updated);
    }

    // Create new
    const created = await this.prisma.taxProfile.create({
      data: {
        tenantId: profile.tenantId,
        country: profile.country,
        regime: profile.regime,
        vatEnabled: profile.vatEnabled,
        vatId: profile.vatId,
        currency: profile.currency,
        filingFrequency: profile.filingFrequency,
        taxYearStartMonth: profile.taxYearStartMonth,
        localTaxOfficeName: profile.localTaxOfficeName,
        vatAccountingMethod: profile.vatAccountingMethod,
        vatExemptionParagraph: profile.vatExemptionParagraph,
        // Flags
        euB2BSales: profile.euB2BSales,
        hasEmployees: profile.hasEmployees,
        usesTaxAdvisor: profile.usesTaxAdvisor,

        effectiveFrom: profile.effectiveFrom,
        effectiveTo: profile.effectiveTo,
      },
    });

    return this.toDomain(created);
  }

  async findById(id: string, tenantId: string): Promise<TaxProfileEntity | null> {
    const profile = await this.prisma.taxProfile.findUnique({
      where: { id, tenantId, country: { not: "VN" } },
    });

    return profile ? this.toDomain(profile) : null;
  }

  private toDomain(model: any): TaxProfileEntity {
    return {
      id: model.id,
      tenantId: model.tenantId,
      country: model.country,
      regime: model.regime,
      vatEnabled: model.vatEnabled,
      vatId: model.vatId,
      currency: model.currency,
      filingFrequency: model.filingFrequency,
      taxYearStartMonth: model.taxYearStartMonth,
      localTaxOfficeName: model.localTaxOfficeName,
      vatAccountingMethod: model.vatAccountingMethod,
      vatExemptionParagraph: model.vatExemptionParagraph,
      euB2BSales: model.euB2BSales ?? false,
      hasEmployees: model.hasEmployees ?? false,
      usesTaxAdvisor: model.usesTaxAdvisor ?? false,
      effectiveFrom: model.effectiveFrom,
      effectiveTo: model.effectiveTo,
      createdAt: model.createdAt,
      updatedAt: model.updatedAt,
    };
  }
}
