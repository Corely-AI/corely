import { Inject, Injectable, Optional } from "@nestjs/common";
import type { CalculateTaxInput, TaxBreakdownDto } from "@corely/contracts";
import { TaxProfileMissingError } from "@corely/domain";
import { ValidationError } from "@corely/kernel";
import { TaxProfileRepoPort } from "../../domain/ports";
import { TaxProfile } from "../../domain/entities";
import { JurisdictionPackRegistryPort } from "../../domain/ports/jurisdiction-pack-registry.port";
import {
  VIETNAMESE_VAT_PROFILE_READ_PORT,
  type VietnameseVatProfileReadPort,
} from "../ports/vietnamese-vat-profile.port";

type TaxCalculationOptions = {
  invoiceIssuance?: true;
  tenantId?: string;
  vietnamVatInvoiceDate?: string;
};
const vietnamDateFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function localVietnamDate(at: Date): string {
  const values = Object.fromEntries(
    vietnamDateFormatter.formatToParts(at).map(({ type, value }) => [type, value])
  );
  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Tax Engine Service
 *
 * Routes tax calculations through the jurisdiction pack registry.
 */
@Injectable()
export class TaxEngineService {
  constructor(
    private readonly taxProfileRepo: TaxProfileRepoPort,
    private readonly packRegistry: JurisdictionPackRegistryPort,
    @Optional()
    @Inject(VIETNAMESE_VAT_PROFILE_READ_PORT)
    private readonly vietnameseProfiles?: VietnameseVatProfileReadPort
  ) {}

  /**
   * Calculate tax breakdown for a document (invoice/expense draft).
   *
   * @throws {TaxProfileMissingError} when no active profile exists.
   * @throws {TaxJurisdictionUnsupportedError} when the jurisdiction has no pack.
   */
  async calculate(
    input: CalculateTaxInput,
    tenantId: string,
    options?: TaxCalculationOptions
  ): Promise<TaxBreakdownDto & { packId: string }> {
    const documentDate = new Date(input.documentDate);
    if (input.currency === "VND") {
      return this.calculateVietnameseVat(input, tenantId, documentDate, options);
    }

    // Get active tax profile
    const profile = await this.taxProfileRepo.getActive(tenantId, documentDate);
    if (!profile) {
      throw new TaxProfileMissingError(tenantId);
    }

    if (!TaxProfile.canCalculate(profile, documentDate)) {
      throw new TaxProfileMissingError(tenantId);
    }

    // Resolve jurisdiction pack (throws TaxJurisdictionUnsupportedError if not found)
    const jurisdiction = input.jurisdiction || profile.country;
    const pack = this.packRegistry.resolvePack({ jurisdiction });

    if (options?.invoiceIssuance) {
      if (jurisdiction !== profile.country || input.currency !== profile.currency) {
        throw new ValidationError(
          "Invoice issuer country and currency must match the active tax profile."
        );
      }
      if (
        profile.regime === "VAT_EXEMPT" ||
        (profile.regime === "STANDARD_VAT" && !profile.vatEnabled)
      ) {
        throw new ValidationError(
          "The configured VAT treatment is unsupported for invoice issuance."
        );
      }
      if (input.customer && input.customer.country !== jurisdiction) {
        throw new ValidationError("Cross-border invoice tax treatment requires specialist review.");
      }
    }

    // Apply rules
    const breakdown = await pack.applyRules({
      regime: profile.regime,
      documentDate,
      currency: input.currency || profile.currency,
      customer: input.customer,
      lines: input.lines,
      tenantId,
    });

    if (
      options?.invoiceIssuance &&
      profile.regime === "STANDARD_VAT" &&
      breakdown.lines.some((line) => line.kind === "STANDARD" && line.rateBps <= 0)
    ) {
      throw new ValidationError("An effective standard VAT rate is required for this invoice.");
    }
    return { ...breakdown, packId: pack.packId };
  }

  private async calculateVietnameseVat(
    input: CalculateTaxInput,
    workspaceId: string,
    documentDate: Date,
    options?: TaxCalculationOptions
  ): Promise<TaxBreakdownDto & { packId: string }> {
    if (
      !this.vietnameseProfiles ||
      !options?.tenantId ||
      input.jurisdiction !== "VN" ||
      !input.legalEntityId ||
      !Number.isFinite(documentDate.getTime())
    ) {
      throw new ValidationError("VND invoice issuance requires Vietnamese tax configuration.");
    }
    const taxDate = localVietnamDate(documentDate);
    if (options.invoiceIssuance && options.vietnamVatInvoiceDate !== taxDate) {
      throw new ValidationError("An explicit Vietnamese tax date on the invoice is required.");
    }
    const profile = await this.vietnameseProfiles.getProfile(
      options.tenantId,
      workspaceId,
      documentDate
    );
    if (!profile || profile.profile.legalEntityId !== input.legalEntityId) {
      throw new ValidationError(
        "No reviewed Vietnamese VAT configuration covers this entity and tax date."
      );
    }
    const pack = this.packRegistry.resolvePack({
      jurisdiction: "VN",
      packId: profile.profile.ruleVersion,
    });
    const breakdown = await pack.applyRules({
      regime: "STANDARD_VAT",
      documentDate,
      currency: input.currency,
      customer: input.customer,
      lines: input.lines,
      tenantId: workspaceId,
      vietnamVat: { ...profile, taxDate },
    });
    return { ...breakdown, packId: pack.packId };
  }

  /**
   * List all supported jurisdiction codes.
   */
  getSupportedJurisdictions(): string[] {
    return this.packRegistry
      .listRegisteredPacks()
      .map((p) => p.jurisdiction)
      .filter((v, i, arr) => arr.indexOf(v) === i); // unique
  }
}
